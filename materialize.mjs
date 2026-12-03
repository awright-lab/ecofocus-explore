import {readFile,writeFile,mkdir} from "node:fs/promises";
import {dirname} from "node:path";
import {gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
const {CONTEXT,HEAD,PULL_REQUEST,INTEGRATED_CSV_BUILD_PUBLIC}=process.env;
if(CONTEXT!=="deploy-preview"||PULL_REQUEST!=="true"||HEAD!=="test/private-integrated-direct-csv-preview")throw Error("Not the designated private QA preview.");
const cfg=/^([a-z]{20}):(sb_publishable_[A-Za-z0-9_-]{12,})$/.exec(INTEGRATED_CSV_BUILD_PUBLIC??"");
if(!cfg)throw Error("Missing branch-local public test configuration.");
const [,ref,key]=cfg;
const sha=(bytes)=>createHash("sha256").update(bytes).digest("hex");
const lock=JSON.parse(await readFile("payload/manifest.json","utf8"));
const shards=await Promise.all(lock.parts.map(async (part,i)=>{
  const bytes=await readFile("payload/part-"+i+".gzpart");
  if(sha(bytes)!==part)throw Error("Payload part did not match the reviewed hash.");
  return bytes;
}));
const archive=gunzipSync(Buffer.concat(shards),{maxOutputLength:8*1024*1024});
if(sha(archive)!==lock.sha256)throw Error("Preview archive did not match its reviewed hash.");
const assets=JSON.parse(archive.toString("utf8"));
const seen=new Set();
for(const [path,source] of assets){
  if(!/^(?:dist\/(?:index\.html|assets\/[A-Za-z0-9_.-]+\.(?:js|css))|functions\/(?:alpha-frequency-report|owned-studies)\/(?:index\.mjs|service\.cjs))$/.test(path)||seen.has(path))throw Error("Unexpected asset.");
  seen.add(path);
  const target="preview-output/"+path;
  await mkdir(dirname(target),{recursive:true});
  let rendered=source.replaceAll("__ALPHA_PUBLIC_PROJECT_REF__",ref).replaceAll("__ALPHA_PUBLIC_PROJECT_KEY__",key);
  if(path.endsWith("/service.cjs")) {
    // Normalize the reviewed snapshot to the complete SHA-256 pin.
    const original="80:70:25:AD:50:D4:ED:21:9D:2C:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA";
    if(rendered.split(original).length!==2)throw Error("Unexpected certificate pin.");
    rendered=rendered.replace(original,"80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
  }
  await writeFile(target,rendered,{flag:"wx"});
}
console.log("Prepared "+seen.size+" QA assets. No live app or migrations in this tree.");
