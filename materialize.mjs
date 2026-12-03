import {cp,readFile,writeFile} from 'node:fs/promises';
const env=process.env;
if(env.CONTEXT!=='deploy-preview'||env.PULL_REQUEST!=='true'||env.HEAD!=='test/private-direct-csv-preview')throw Error('Restricted to the dedicated private Deploy Preview.');
const ref=env.DIRECT_CSV_PROJECT_REF,key=env.DIRECT_CSV_PUBLIC_KEY;
if(!/^[a-z]{20}$/.test(ref??'')||!/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key??''))throw Error('Public client configuration is missing.');
await cp('template','preview-output',{recursive:true,errorOnExist:true,force:false});
for(const p of ['preview-output/dist/app.js','preview-output/functions/direct-csv/service.cjs']){
  const source=await readFile(p,'utf8');
  if(!source.includes('__EXPLORE_DIRECT_PROJECT__'))throw Error('Project placeholder missing.');
  await writeFile(p,source.replaceAll('__EXPLORE_DIRECT_PROJECT__',ref).replaceAll('__EXPLORE_DIRECT_PUBLIC_KEY__',key));
}
