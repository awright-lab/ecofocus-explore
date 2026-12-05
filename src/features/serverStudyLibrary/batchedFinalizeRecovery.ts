import type { SessionIdentity } from '../sessionAdapter/sessionAdapter';
// Only opaque UUID, expiry, random salt and a salted one-way owner binding are
// persisted in this tab. No identity, filename, token, or CSV is stored.
const prefix = 'ecofocus:pending-batched-finalize:';
const ttl = 15 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function read(): {raw:string; id:string; salt:string; binding:string} | null {
  try {
    const raw = sessionStorage.getItem(prefix);
    if (!raw) return null;
    const match = /^(\d{13}):([0-9a-f-]+):([0-9a-f]{32}):([0-9a-f]{64})$/i.exec(raw);
    if (!match || !uuid.test(match[2]) || Number(match[1]) <= Date.now() || Number(match[1]) > Date.now() + ttl) {
      sessionStorage.removeItem(prefix); return null;
    }
    return {raw,id:match[2],salt:match[3],binding:match[4]};
  } catch { return null; }
}
const hex = (bytes: Uint8Array) => Array.from(bytes, byte=>byte.toString(16).padStart(2,'0')).join('');
async function ownerBinding(owner: SessionIdentity, salt: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([salt,owner.issuer,owner.subject]));
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
}
export function pendingBatchedFinalize(): string | null { return read()?.id ?? null; }
/** Clears a pending handle after a reload when a different owner signs in. */
export async function verifyBatchedFinalizeOwner(owner: SessionIdentity): Promise<void> {
  const pending=read(); if(!pending) return;
  let matches=false;
  try { matches = await ownerBinding(owner,pending.salt) === pending.binding; } catch { /* Fail closed if the binding cannot be checked. */ }
  try { if(!matches && sessionStorage.getItem(prefix) === pending.raw) sessionStorage.removeItem(prefix); } catch { /* Inaccessible storage cannot be used. */ }
}
export async function rememberBatchedFinalize(id: string, owner: SessionIdentity): Promise<void> {
  if (!uuid.test(id)) throw new Error('Invalid upload recovery handle.');
  const existing = read();
  if (existing) {
    if (existing.id === id && await ownerBinding(owner,existing.salt) === existing.binding) return;
    throw new Error('Check the previous pending save before finishing another upload.');
  }
  let value:string;
  try {
    const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
    value=`${Date.now() + ttl}:${id}:${salt}:${await ownerBinding(owner,salt)}`;
    sessionStorage.setItem(prefix,value);
  } catch { throw new Error('Save recovery is unavailable in this tab. Finalization was not sent.'); }
}
export function clearBatchedFinalize(): void {
  try { sessionStorage.removeItem(prefix); } catch { /* Inaccessible storage cannot be used for recovery. */ }
}
