import {directCsvLimit,directCsvObject} from '../../../../shared/durableCsv/directStorageTus';
import {finalizeDirectCsv} from '../../../../shared/durableCsv/finalizeDirectCsv';
import {listDirectCsvStudies,openDirectCsvTransaction,reopenDirectCsvPage} from './direct-csv-repository';

type Claims={issuer:string;subject:string};
type PreviewContext={site?:{name?:string};deploy?:{context?:string;published?:boolean};user?:{id?:string}};
const json=(status:number,value:unknown)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
type Deps={
  enabled:boolean;
  siteName:string;
  /** Trusted deployment value, not a browser-supplied origin. */
  projectOrigin:string;
  subjects:readonly string[];
  getIdentity:(token:string)=>Promise<Claims|null>;
  pool:Parameters<typeof openDirectCsvTransaction>[0];
  fetchStorage?:typeof fetch;
};
async function metadata(request:Request) {
  if(!request.body||!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')??''))return null;
  const reader=request.body.getReader();
  let count=0,text='';
  const decoder=new TextDecoder('utf-8',{fatal:true});
  try{
    for(;;){
      const next=await reader.read();if(next.done)break;
      count+=next.value.length;
      if(count>2048)return null;
      text+=decoder.decode(next.value,{stream:true});
    }
    const value=JSON.parse(text+decoder.decode());
    return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
  }catch{return null;}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
/** Only the private v2 preview package may expose this factory; no default handler. */
export function directCsvPreviewApi(deps:Deps) {
  if(!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(deps.projectOrigin))throw new Error('Invalid preview project.');
  const issuer=deps.projectOrigin+'/auth/v1';
  const subjects=new Set(deps.subjects);
  if(subjects.size!==2||deps.subjects.length!==2)throw new Error('This preview requires two test accounts.');
  for(const subject of subjects)directCsvObject({subject,importId:'00000000-0000-0000-0000-000000000000'});
  return async(request:Request,context:PreviewContext) => {
    if(!deps.enabled||context.site?.name!==deps.siteName||context.deploy?.context!=='deploy-preview'||context.deploy.published!==false||!context.user?.id)return json(404,{error:'Not found.'});
    if(request.method!=='GET'&&request.method!=='POST')return json(405,{error:'Method not allowed.'});
    const auth=request.headers.get('Authorization');
    if(!auth?.startsWith('Bearer ')||auth.length>8199)return json(401,{error:'Sign in required.'});
    const token=auth.slice(7);
    let owner:Claims|null=null;
    try{owner=await deps.getIdentity(token);}catch{/* don't disclose token validation errors */}
    if(!owner||owner.issuer!==issuer||!subjects.has(owner.subject))return json(401,{error:'Sign in required.'});
    try{
      if(request.method==='POST'){
        const input=await metadata(request);
        if(!input||typeof input.importId!=='string'||typeof input.title!=='string'||input.title.length>200||!input.title.trim()||
          !Number.isSafeInteger(input.fileSize)||input.fileSize<1||input.fileSize>directCsvLimit||
          Object.keys(input).sort().join(',')!=='fileSize,importId,title')return json(400,{error:'Invalid CSV metadata.'});
        const scope={subject:owner.subject,importId:input.importId};
        directCsvObject(scope);
        const tenant=owner;
        const id=await finalizeDirectCsv(deps.projectOrigin,scope,input.fileSize,token,
          actual=>openDirectCsvTransaction(deps.pool,tenant,actual,input.title,input.fileSize),
          deps.fetchStorage, AbortSignal.any([request.signal,AbortSignal.timeout(45_000)]));
        return json(200,{id});
      }
      const items=new URL(request.url).searchParams;
      if(items.get('list')==='1'&&Array.from(items).length===1)return json(200,{studies:await listDirectCsvStudies(deps.pool,owner)});
      const id=items.get('id');
      const page=items.get('page')??'0';
      if(!id||!/^(0|[1-9][0-9]{0,4})$/.test(page))return json(400,{error:'Invalid study page.'});
      const result=await reopenDirectCsvPage(deps.pool,owner,id,Number(page));
      return result?json(200,{id,page:Number(page),...result}):json(404,{error:'Study not found.'});
    }catch{
      return json(503,{error:'The study could not be opened or saved.'});
    }
  };
}
