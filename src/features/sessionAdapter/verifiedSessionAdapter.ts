import type { SessionAdapter, SessionIdentity } from "./sessionAdapter";

/** The provider implementation must verify claims and make signIn/signOut provider operations. */
export interface VerifiedSessionSource {
  getVerifiedIdentity(): Promise<{ issuer: string; subject: string } | null>;
  getAccessToken(): Promise<string>;
  subscribe(listener: () => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
}

/** Provider-neutral lifecycle fencing. This factory is not wired into hosted builds. */
export function createVerifiedSessionAdapter(source: VerifiedSessionSource) {
  let identity: SessionIdentity | null = null;
  let generation = 0;
  let disposed = false;
  let changing = false;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  const invalidate = () => { generation++; if (identity !== null) { identity = null; notify(); } };
  const refresh = async () => {
    invalidate();
    if (disposed || changing) return;
    const pending = generation;
    try {
      const value = await source.getVerifiedIdentity();
      if (disposed || pending !== generation || !value) return;
      if (![value.issuer, value.subject].every(v => typeof v === "string" && v.length > 0 && v.length <= 255)) return;
      // A fresh revision fences any work started under a previous session.
      identity = { issuer: value.issuer, subject: value.subject, revision: crypto.randomUUID() };
      notify();
    } catch { /* Fail closed until a later provider event or explicit refresh. */ }
  };
  const unsubscribe = source.subscribe(() => { void refresh(); });
  const change = async (action: () => Promise<void>) => {
    if (disposed || changing) throw new Error("A session change is already in progress.");
    changing = true;
    invalidate();
    try { await action(); } catch (error) { changing = false; invalidate(); throw error; }
    changing = false;
    await refresh();
  };
  const adapter: SessionAdapter & { refresh(): Promise<void>; dispose(): void } = {
    getSnapshot: () => identity && { ...identity },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    signIn: () => change(() => source.signIn()),
    signOut: () => change(() => source.signOut()),
    getAccessToken: async () => {
      const captured = identity, pending = generation;
      if (!captured || disposed) throw new Error("A verified session is required.");
      const token = await source.getAccessToken();
      if (disposed || pending !== generation || identity !== captured || typeof token !== "string" || !token || token.length > 8192) throw new Error("The verified session changed.");
      return token;
    },
    refresh,
    dispose: () => { disposed = true; invalidate(); unsubscribe(); listeners.clear(); },
  };
  return adapter;
}
