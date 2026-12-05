import type { SessionIdentity } from '../sessionAdapter/sessionAdapter';
// One tab-scoped, expiring operation UUID and salted owner binding only.
// No title, study ID, file data, paths or credentials are stored here.
const key='ecofocus:pending-batched-copy';
const ttl=15*60*1000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Pending={raw:string;id:string;salt:string;digest:string};
let expiryTimer:ReturnType<typeof setTimeout>|undefined;
let expiredNotice=false;
function scheduleExpiry(raw:string,expires:number) {
 if(expiryTimer)clearTimeout(expiryTimer);
 expiryTimer=setTimeout(()=>{try {if(sessionStorage.getItem(key)===raw){sessionStorage.removeItem(key);expiredNotice=true;window.dispatchEvent(new Event('ecofocus-copy-recovery-expired'));}}catch{/* Inaccessible storage cannot be used. */} expiryTimer=undefined;},Math.max(0,expires-Date.now()));
}
function read():Pending|null {
 try {
  const raw=sessionStorage.getItem(key);if(!raw)return null;
  const match=/^(\d{13}):([0-9a-f-]+):([0-9a-f]{32}):([0-9a-f]{64})$/i.exec(raw);
  if(!match || !uuid.test(match[2]) || Number(match[1])<=Date.now() || Number(match[1])>Date.now()+ttl) {if(match && uuid.test(match[2]))expiredNotice=true;sessionStorage.removeItem(key);return null;}
  scheduleExpiry(raw,Number(match[1]));return {raw,id:match[2],salt:match[3],digest:match[4]};
 } catch {return null;}
}
const hex=(bytes:Uint8Array)=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
async function binding(owner:SessionIdentity,salt:string) {return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([salt,owner.issuer,owner.subject])))));}
export function pendingBatchedCopy():string|null {return read()?.id??null;}
export function hasExpiredBatchedCopyNotice():boolean {return expiredNotice;}
export async function verifyBatchedCopyOwner(owner:SessionIdentity):Promise<void> {
 const p=read();if(!p)return;let matches=false;
 try {matches=await binding(owner,p.salt)===p.digest;}catch{/* Fail closed. */}
 try {if(!matches&&sessionStorage.getItem(key)===p.raw)sessionStorage.removeItem(key);}catch{/* Storage unavailable. */}
}
export async function rememberBatchedCopy(id:string,owner:SessionIdentity):Promise<void> {
 if(!uuid.test(id))throw new Error('Invalid copy request key.');
 const p=read();
 if(p){if(p.id===id && await binding(owner,p.salt)===p.digest && read()?.raw===p.raw)return;throw new Error('Check the previous pending copy before creating another.');}
 let value:string;
 try {const salt=hex(crypto.getRandomValues(new Uint8Array(16)));value=`${Date.now()+ttl}:${id}:${salt}:${await binding(owner,salt)}`;}
 catch {throw new Error('Copy recovery is unavailable in this tab. The copy was not sent.');}
 // Another operation can arrive while hashing; never replace its handle.
 const afterHash=read();
 if(afterHash) {
  if(afterHash.id===id && await binding(owner,afterHash.salt)===afterHash.digest && read()?.raw===afterHash.raw)return;
  throw new Error('Check the previous pending copy before creating another.');
 }
 try {sessionStorage.setItem(key,value);if(sessionStorage.getItem(key)!==value)throw Error('Storage verification failed.');scheduleExpiry(value,Number(value.slice(0,13)));}
 catch {try{sessionStorage.removeItem(key);}catch{/* The write was not sent. */}throw new Error('Copy recovery is unavailable in this tab. The copy was not sent.');}
}
export function clearBatchedCopy(id?:string):void {
 try {const p=read();if(p&&(!id||p.id===id)){sessionStorage.removeItem(key);if(expiryTimer)clearTimeout(expiryTimer);expiryTimer=undefined;}}catch{/* Storage unavailable. */}
 if(!id)expiredNotice=false;
}
