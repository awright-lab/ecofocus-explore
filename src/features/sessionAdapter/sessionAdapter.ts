/** A real adapter must verify identity, use a fresh revision per session and notify on every change. */
export interface SessionIdentity { issuer: string; subject: string; revision: string }
export interface SessionAdapter {
  getSnapshot(): SessionIdentity | null;
  subscribe(listener: () => void): () => void;
  signIn(): Promise<void>;
  signInWithPassword?(email: string, password: string): Promise<void>;
  acceptInviteWithCode?(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  setPassword?(password: string): Promise<void>;
  /** Required only by the local server-study experiment. Never embed a credential in an identity. */
  getAccessToken?(): Promise<string>;
}

declare global { interface Window { __EXPLORE_LOCAL_SESSION_ADAPTER__?: SessionAdapter } }
const env = (import.meta as ImportMeta & { env?: { DEV?: boolean; VITE_STAGING_SESSION_ADAPTER?: string; VITE_OWNERSHIP_PILOT?: string; VITE_SERVER_STUDY_LIBRARY?: string; VITE_SUPABASE_STUDY_LIBRARY?: string; VITE_RESUMABLE_LOCAL?: string } }).env;
let bound: SessionIdentity | null = null;
let realAdapter: SessionAdapter | null = null;
export const isSupabaseStudyMode = () => env?.VITE_SUPABASE_STUDY_LIBRARY === "1";
export function setSupabaseAdapter(value: SessionAdapter | null) { realAdapter = value; }

export function isSessionAdapterConfigured() { return env?.VITE_STAGING_SESSION_ADAPTER === "1" || isSupabaseStudyMode(); }
/** Local staging-adapter experiment only; builds and non-loopback hosts cannot enable the injected fixture. */
export function isLocalSessionAdapterMode() {
  return Boolean(env?.DEV && env?.VITE_STAGING_SESSION_ADAPTER === "1" && typeof window !== "undefined" && ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname));
}
export const isScopedSessionMode = () => isSupabaseStudyMode() || isLocalSessionAdapterMode();
/** Local-only opt-in; hosted builds cannot activate the synthetic path. */
export function isServerStudyLibraryMode() {
  return isSupabaseStudyMode() || isLocalSessionAdapterMode() && env?.VITE_SERVER_STUDY_LIBRARY === "1";
}
export function injectedSessionAdapter(): SessionAdapter | null {
  if (isSupabaseStudyMode()) return realAdapter;
  if (!isLocalSessionAdapterMode() || env?.VITE_OWNERSHIP_PILOT === "1") return null;
  const adapter = window.__EXPLORE_LOCAL_SESSION_ADAPTER__;
  return adapter && typeof adapter.getSnapshot === "function" && typeof adapter.subscribe === "function" && typeof adapter.signIn === "function" && typeof adapter.signOut === "function" ? adapter : null;
}
export function readIdentity(adapter: SessionAdapter): SessionIdentity | null {
  const value = adapter.getSnapshot();
  if (value === null) return null;
  if (!value || ![value.issuer, value.subject, value.revision].every(v => typeof v === "string" && v.length > 0 && v.length <= 255)) throw new Error("The session adapter returned an invalid identity.");
  try { encodeURIComponent(value.issuer); encodeURIComponent(value.subject); } catch { throw new Error("The session adapter returned an invalid identity."); }
  return { issuer: value.issuer, subject: value.subject, revision: value.revision };
}
export function sameIdentity(a: SessionIdentity | null, b: SessionIdentity | null) {
  return a === b || Boolean(a && b && a.issuer === b.issuer && a.subject === b.subject && a.revision === b.revision);
}
export function bindIdentity(value: SessionIdentity | null) { bound = value; }
export function activeIdentity(): SessionIdentity | null {
  if (!isScopedSessionMode() || !bound) return null;
  try { const adapter = injectedSessionAdapter(); return adapter && sameIdentity(bound, readIdentity(adapter)) ? bound : null; } catch { return null; }
}
export function scopedWorkspaceKey(identity: SessionIdentity) {
  return `ecofocus:staging-workspace:${encodeURIComponent(identity.issuer)}:${encodeURIComponent(identity.subject)}`;
}

/** Explicitly local-only resumable rehearsal, never active on hosted origins. */
export function isLocalResumableMode() {
  return Boolean(env?.VITE_RESUMABLE_LOCAL === "1" && typeof window !== "undefined" && window.location.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname) && isServerStudyLibraryMode());
}
