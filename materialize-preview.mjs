import {cp, readFile, readdir, writeFile} from "node:fs/promises";
import {join} from "node:path";
const {CONTEXT, HEAD, PULL_REQUEST, EXPLORE_PREVIEW_PUBLIC_KEY:key, EXPLORE_PREVIEW_PROJECT_REF:ref} = process.env;
if (CONTEXT !== "deploy-preview" || PULL_REQUEST !== "true" || HEAD !== "test/private-insightcanvas-study-preview") {
  throw new Error("The prototype can only build for its designated Deploy Preview.");
}
if (!/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key??"") || !/^[a-z]{20}$/.test(ref??"")) {
  throw new Error("Set the preview's public Supabase configuration before building.");
}
const output = "preview-output";
await cp("template", output, {recursive:true,errorOnExist:true,force:false});
let refCount=0, keyCount=0;
async function replace(dir) {
  for (const x of await readdir(dir,{withFileTypes:true})) {
    const path = join(dir,x.name);
    if (x.isDirectory()) { await replace(path); continue; }
    if (!x.isFile()) throw new Error("Unexpected file in preview template.");
    const input = await readFile(path,"utf8");
    const result = input.replaceAll("__EXPLORE_PREVIEW_PROJECT_REF__",()=>{refCount++;return ref;})
      .replaceAll("__EXPLORE_PREVIEW_PUBLIC_KEY__",()=>{keyCount++;return key;});
    if (result !== input) await writeFile(path,result);
  }
}
await replace(output);
const servicePath = join(output, "functions/owned-studies/service.cjs");
let service = await readFile(servicePath, "utf8");
function once(from, to) {
  if (service.split(from).length !== 2) throw new Error("The reviewed preview service changed.");
  service = service.replace(from, to);
}
once("new esm_default.Pool({ connectionString, max: 2 })",
     'new esm_default.Pool(require("./preview-db-trust.cjs").poolOptions(connectionString))');
once("  } catch {\n    return unavailable();\n  }\n};\n// Annotate the CommonJS export names",
     '  } catch (error) {\n    console.warn("study preview: " + require("./preview-db-trust.cjs").classify(error));\n    return unavailable();\n  }\n};\n// Annotate the CommonJS export names');
await writeFile(servicePath, service);
if (refCount < 3 || keyCount < 1) throw new Error("Preview template is incomplete.");
console.log("Study Library preview bundle ready.");
