import {readFile as read,writeFile,mkdir,readdir} from "node:fs/promises";
import {dirname} from "node:path";
import {gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
const {CONTEXT,HEAD,PULL_REQUEST,INTEGRATED_CSV_BUILD_PUBLIC}=process.env;
if(CONTEXT!=="deploy-preview"||PULL_REQUEST!=="true"||HEAD!=="test/private-integrated-direct-csv-preview")throw Error("Only the designated private preview can build this tree.");
const m=/^([a-z]{20}):(sb_publishable_[A-Za-z0-9_-]{12,})$/.exec(INTEGRATED_CSV_BUILD_PUBLIC??"");
if(!m)throw Error("Missing branch-specific public configuration.");
const [,ref,key]=m;
const sha=(b)=>createHash("sha256").update(b).digest("hex");
const wanted=JSON.parse(await read("payload/manifest.json","utf8"));
const chunks=await Promise.all(wanted.parts.map(async (hash,i)=>{
  const b=await read("payload/part-"+i+".gzpart");
  if(sha(b)!==hash)throw Error("Unexpected payload part.");
  return b;
}));
const bytes=gunzipSync(Buffer.concat(chunks),{maxOutputLength:7*1024*1024});
if(sha(bytes)!==wanted.sha256)throw Error("Unexpected payload.");
const assets=JSON.parse(bytes.toString("utf8"));
const seen=new Set();
const ca=assets.find(([p])=>p==="functions/direct-csv/pooler-ca.pem")?.[1];
if(typeof ca!=="string"||!ca.startsWith("-----BEGIN CERTIFICATE-----"))throw Error("Missing public pooler CA.");
for(const [path,content] of assets) {
  if(!/^(?:dist\/(?:index\.html|assets\/[A-Za-z0-9_.-]+\.(?:js|css))|functions\/(?:direct-csv|owned-studies)\/[a-zA-Z0-9_-]+\.(?:mjs|cjs|pem))$/.test(path)||seen.has(path))throw Error("Unexpected asset.");
  seen.add(path);
  if(path==="functions/direct-csv/pooler-ca.pem")continue;
  let rendered=content.replaceAll("__INTEGRATED_SUPABASE_REF__",ref).replaceAll("__INTEGRATED_SUPABASE_KEY__",key);
  if(path==="functions/direct-csv/index.mjs"){
    const token="readFileSync(new URL('./pooler-ca.pem',import.meta.url),'utf8')";
    if(rendered.split(token).length!==2)throw Error("Missing CA substitution point.");
    rendered=rendered.replace(token,()=>JSON.stringify(ca)).replace("import {readFileSync} from 'node:fs';","");
  }
  const full="preview-output/"+path;
  await mkdir(dirname(full),{recursive:true});
  await writeFile(full,rendered,{flag:"wx"});
}
console.log("Prepared "+seen.size+" private-preview assets.");
