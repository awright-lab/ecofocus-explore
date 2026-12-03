import type { SessionIdentity } from '../sessionAdapter/sessionAdapter';

// Only a single upload UUID, expiry and random-salted owner digest are stored.
// Source bytes, names, manifests, paths and credentials stay out of storage.
const key = 'ecofocus:pending-batched-upload';
const oldKey = 'ecofocus:local-resumable-upload';
const ttl = 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type RecordValue = {raw:string; id:string; salt:string; binding:string};
function read(): RecordValue | null {
  try {
    // Prior versions stored an unbound handle. It cannot safely survive an
    // account switch/reload because its owner and age cannot be established.
    sessionStorage.removeItem(oldKey);
    const raw=sessionStorage.getItem(key);
    if (!raw) return null;
    const match=/^(\d{13}):([0-9a-f-]+):([0-9a-f]{32}):([0-9a-f]{64})$/i.exec(raw);
    if (!match || !uuid.test(match[2]) || Number(match[1])<=Date.now() || Number(match[1])>Date.now()+ttl) { sessionStorage.removeItem(key); return null; }
    return {raw,id:match[2],salt:match[3],binding:match[4]};
  } catch { return null; }
}
const hex=(bytes:Uint8Array)=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
async function binding(owner:SessionIdentity,salt:string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([salt,owner.issuer,owner.subject])))));
}
export function pendingBatchedUpload():string|null { return read()?.id ?? null; }
export function clearBatchedUpload(id?:string):void {
  try { const current=read(); if(current && (!id || current.id===id)) sessionStorage.removeItem(key); } catch { /* No accessible record can be resumed. */ }
}
/** Called before workspace access on initial/reloaded or changed identity. */
export async function verifyBatchedUploadOwner(owner:SessionIdentity):Promise<void> {
  const current=read(); if(!current)return;
  let matches=false; try { matches=await binding(owner,current.salt)===current.binding; } catch { /* Fail closed. */ }
  try { if(!matches && sessionStorage.getItem(key)===current.raw) sessionStorage.removeItem(key); } catch { /* Unavailable storage cannot be resumed. */ }
}
export async function rememberBatchedUpload(id:string,owner:SessionIdentity):Promise<void> {
  if(!uuid.test(id)) throw new Error('Invalid upload recovery handle.');
  const previous=read();
  if(previous) {
    if(previous.id===id && await binding(owner,previous.salt)===previous.binding)return;
    throw new Error('Check or cancel the previous interrupted upload before starting another.');
  }
  try {
    const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
    const value=`${Date.now()+ttl}:${id}:${salt}:${await binding(owner,salt)}`;
    sessionStorage.setItem(key,value);
  } catch { throw new Error('Upload recovery is unavailable in this tab. No file data was sent.'); }
}
