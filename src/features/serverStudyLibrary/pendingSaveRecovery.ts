// Only opaque random handles and their expiry are kept for this tab. No study,
// account identity, filename, token, or payload is written to browser storage.
const prefix = "ecofocus:pending-save:";
const ttl = 15 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const issued = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let expiredNotice = false;
function scheduleExpiry(storageKey: string, key: string, expires: number) {
  const previous = timers.get(storageKey); if (previous) clearTimeout(previous);
  timers.set(storageKey, setTimeout(() => {
    try { sessionStorage.removeItem(storageKey); } catch { /* Expired handles are never resolved. */ }
    timers.delete(storageKey); issued.set(key, 0); expiredNotice = true;
  }, Math.max(0, expires - Date.now())));
}

export function rememberPendingSave(key: string) {
  if (!uuid.test(key)) throw new Error("Invalid save request key.");
  const previousExpiry = issued.get(key);
  if (previousExpiry !== undefined && previousExpiry <= Date.now()) throw new Error("The recovery window expired. Check your library before re-importing the file.");
  // Preserve the original expiry when retrying the same request.
  if (pendingSaveHandles().some(handle => handle.key === key)) return;
  const expires = Date.now() + ttl;
  const storageKey = `${prefix}${expires}:${key}`;
  try { sessionStorage.setItem(storageKey, ""); issued.set(key, expires); scheduleExpiry(storageKey, key, expires); }
  catch { throw new Error("Save recovery is unavailable in this tab. The study was not sent."); }
}

export function pendingSaveHandles() {
  const handles: { storageKey: string; key: string }[] = [];
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const storageKey = sessionStorage.key(i);
      if (!storageKey?.startsWith(prefix)) continue;
      const match = /^(\d{13}):([0-9a-f-]+)$/i.exec(storageKey.slice(prefix.length));
      if (!match || !uuid.test(match[2]) || Number(match[1]) <= Date.now() || Number(match[1]) > Date.now() + ttl) {
        if (match && uuid.test(match[2])) issued.set(match[2], 0);
        const timer = timers.get(storageKey); if (timer) clearTimeout(timer); timers.delete(storageKey);
        sessionStorage.removeItem(storageKey); expiredNotice = true; continue;
      }
      issued.set(match[2], Number(match[1]));
      scheduleExpiry(storageKey, match[2], Number(match[1]));
      handles.push({ storageKey, key: match[2] });
    }
  } catch { /* The library remains usable without reading inaccessible storage. */ }
  return handles;
}

export function hasExpiredRecoveryNotice() { return expiredNotice; }

export function forgetPendingSave(key: string) {
  try { for (const handle of pendingSaveHandles()) if (handle.key === key) { sessionStorage.removeItem(handle.storageKey); const timer = timers.get(handle.storageKey); if (timer) clearTimeout(timer); timers.delete(handle.storageKey); } } catch { /* An expired handle is harmless. */ }
  issued.delete(key);
}
