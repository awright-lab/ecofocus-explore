/** Prototype transport only. The app must separately authorize and finalize the object. */
export const directCsvLimit = 10 * 1024 * 1024;
export const tusChunkBytes = 6 * 1024 * 1024;
const tusVersion = '1.0.0';
const endpointPath = '/storage/v1/upload/resumable';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const directCsvBucket = 'explore-private-csv';

export type DirectCsvScope = Readonly<{subject:string; importId:string}>;
export function directCsvObject({subject,importId}:DirectCsvScope) {
  if(!uuid.test(subject)||!uuid.test(importId)) throw new Error('Invalid study upload scope.');
  return subject + '/' + importId + '.csv';
}
export interface DirectTusOptions {
  /** Trusted deployment configuration, never request input. */
  storageOrigin: string;
  scope: DirectCsvScope;
  // Resolve again for each request to support standard Auth refresh; fence account switches.
  session: () => Promise<{subject:string; accessToken:string}|null>;
  transport?: typeof fetch;
  signal?: AbortSignal;
}
function checkedOrigin(input:string) {
  const url=new URL(input);
  if(url.origin!==input || url.protocol!=='https:' || !/^[a-z]{20}\.storage\.supabase\.co$/.test(url.hostname)||url.port) throw new Error('Invalid Storage origin.');
  return url.origin;
}
function sessionUrl(origin:string, input:string) {
  const url=new URL(input,origin);
  if(url.origin!==origin||url.username||url.password||url.search||url.hash||
    !/^\/storage\/v1\/upload\/resumable\/[A-Za-z0-9._~%-]{8,2048}$/.test(url.pathname)) throw new Error('Invalid upload session location.');
  return url.href;
}
function exactInt(raw:string|null, max:number) {
  if(raw===null || !/^(0|[1-9][0-9]{0,8})$/.test(raw)) throw new Error('Invalid Storage offset.');
  const n=Number(raw); if(n>max) throw new Error('Storage offset exceeds the file.');
  return n;
}
function b64(value:string) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}
function validSize(size:number) {
  if(!Number.isSafeInteger(size)||size<1||size>directCsvLimit) throw new Error('Choose a CSV up to 10 MiB.');
}
async function send(o:DirectTusOptions, url:string, request:RequestInit) {
  const session=await o.session();
  if(!session||session.subject!==o.scope.subject||!session.accessToken||/[\r\n]/.test(session.accessToken)) throw new Error('Study upload sign-in changed.');
  const headers=new Headers(request.headers);
  headers.set('authorization','Bearer '+session.accessToken);
  headers.set('Tus-Resumable',tusVersion);
  return (o.transport??fetch)(url,{...request,headers,signal:o.signal,redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
}
/** Keep this receipt private; don't put upload URLs in logs or shared browser storage. */
export type DirectTusReceipt = Readonly<{target:string;scope:DirectCsvScope;size:number;fingerprint:string}>;
async function fingerprint(file:Blob) {
  const hashes:string[]=[];
  for(let offset=0;offset<file.size;offset+=tusChunkBytes) {
    const digest=await crypto.subtle.digest('SHA-256',await file.slice(offset,offset+tusChunkBytes).arrayBuffer());
    hashes.push(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join(''));
  }
  return hashes.join(':');
}
export async function beginDirectCsv(o:DirectTusOptions, file:Blob):Promise<DirectTusReceipt> {
  const size=file.size;
  validSize(size);
  const fileFingerprint=await fingerprint(file);
  const origin=checkedOrigin(o.storageOrigin), object=directCsvObject(o.scope);
  const response=await send(o,origin+endpointPath,{method:'POST',headers:{
    'Upload-Length':String(size),
    'Upload-Metadata':[['bucketName',directCsvBucket],['objectName',object],['contentType','text/csv']].map(([k,v])=>k+' '+b64(v)).join(','),
  }});
  const location=response.headers.get('Location');
  if(response.status!==201||!location) throw new Error('Could not start the CSV upload.');
  return {target:sessionUrl(origin,location),scope:{...o.scope},size,fingerprint:fileFingerprint};
}
export async function continueDirectCsv(o:DirectTusOptions, receipt:DirectTusReceipt, file:Blob, progress?:(offset:number)=>void) {
  validSize(file.size);
  if(receipt.scope.subject!==o.scope.subject||receipt.scope.importId!==o.scope.importId||
    receipt.size!==file.size||receipt.fingerprint!==await fingerprint(file)) throw new Error('Select the original CSV to resume.');
  const url=sessionUrl(checkedOrigin(o.storageOrigin),receipt.target);
  const head=await send(o,url,{method:'HEAD'});
  if(head.status!==200&&head.status!==204) throw new Error('Could not recover the CSV upload.');
  if(exactInt(head.headers.get('Upload-Length'),directCsvLimit)!==file.size) throw new Error('The selected CSV has a different size.');
  let offset=exactInt(head.headers.get('Upload-Offset'),file.size);
  progress?.(offset);
  while(offset<file.size) {
    const end=Math.min(file.size,offset+tusChunkBytes);
    const response=await send(o,url,{method:'PATCH',headers:{'Content-Type':'application/offset+octet-stream','Upload-Offset':String(offset)},body:file.slice(offset,end)});
    const confirmed=response.headers.get('Upload-Offset');
    if(response.status!==204||exactInt(confirmed,file.size)!==end) throw new Error('Storage did not confirm the CSV chunk.');
    offset=end;
    progress?.(offset);
  }
  return offset;
}
