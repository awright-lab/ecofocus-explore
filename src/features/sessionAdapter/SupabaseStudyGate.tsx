import { createClient } from "@supabase/supabase-js";
import { studyProjectOrigin } from "../../../shared/studyAuthConfig";
import { useEffect, useState, type ReactNode } from "react";
import { SessionAdapterBoundary } from "./SessionAdapterBoundary";
import { isLocalResumableMode, setSupabaseAdapter, type SessionAdapter } from "./sessionAdapter";
import { createVerifiedSessionAdapter } from "./verifiedSessionAdapter";

export const isDedicatedAlphaOrigin = () => typeof window !== "undefined" && window.location.origin === "https://ecofocus-study-alpha.netlify.app";

function createAdapter(key: string, project: string) {
  const issuer = `${project}/auth/v1`;
  if (!key.startsWith("sb_publishable_")) throw new Error("A publishable client key is required.");
  const client = createClient(project, key, isLocalResumableMode() ? { auth: { persistSession: false } } : undefined);
  let credentials: { email: string; password: string; kind: "password" } | { email: string; code: string; kind: "invite" } | null = null;
  let lastVerifiedToken: string | null = null;
  const verified = async () => {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session) { lastVerifiedToken = null; return null; }
    const token = data.session.access_token;
    const checked = await client.auth.getClaims(token);
    const c = checked.data?.claims;
    if (checked.error || !c || c.iss !== issuer || !(c.aud === "authenticated" || Array.isArray(c.aud) && c.aud.includes("authenticated")) || c.is_anonymous === true || typeof c.sub !== "string" || !c.sub) throw new Error("Invalid session.");
    lastVerifiedToken = token;
    return { token, issuer, subject: c.sub };
  };
  const adapter = createVerifiedSessionAdapter({
    getVerifiedIdentity: async () => { const v = await verified(); return v && { issuer: v.issuer, subject: v.subject }; },
    getAccessToken: async () => {
      const v = await verified(), current = adapter.getSnapshot();
      if (!v || !current || v.issuer !== current.issuer || v.subject !== current.subject) throw new Error("The session changed.");
      return v.token;
    },
    subscribe: listener => { const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
      const token = session?.access_token;
      setTimeout(() => { if (event !== "SIGNED_IN" || !token || token !== lastVerifiedToken) listener(); }, 0);
    }); return () => data.subscription.unsubscribe(); },
    signIn: async () => {
      const value = credentials; credentials = null;
      if (!value) throw new Error("Sign-in requires credentials.");
      if (value.kind === "invite") {
        if (!isDedicatedAlphaOrigin()) throw new Error("Invite acceptance unavailable.");
        const { error } = await client.auth.verifyOtp({ email: value.email, token: value.code, type: "invite" });
        if (error) throw error;
      } else {
        const { error } = await client.auth.signInWithPassword({ email: value.email, password: value.password });
        if (error) throw error;
      }
    },
    signOut: async () => { const { error } = await client.auth.signOut({ scope: "local" }); if (error) throw error; },
  });
  const dispose = adapter.dispose;
  const enhanced: SessionAdapter & { refresh(): Promise<void>; dispose(): void } = Object.assign(adapter, {
    setPassword: async (password: string) => { const { error } = await client.auth.updateUser({ password }); if (error) throw error; },
    signInWithPassword: async (email: string, password: string) => { credentials = { email, password, kind: "password" }; try { await adapter.signIn(); } finally { credentials = null; } },
    ...(isDedicatedAlphaOrigin() ? { acceptInviteWithCode: async (email: string, code: string) => { credentials = { email, code, kind: "invite" }; try { await adapter.signIn(); } finally { credentials = null; } } } : {}),
    dispose: () => { dispose(); void client.auth.dispose(); },
  });
  return enhanced;
}

export default function SupabaseStudyGate({ children }: { children: ReactNode }) {
  const [adapter, setAdapter] = useState<ReturnType<typeof createAdapter> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true, instance: ReturnType<typeof createAdapter> | undefined;
    try {
      const key = (import.meta as ImportMeta & { env: { VITE_SUPABASE_PUBLISHABLE_KEY?: string; VITE_SUPABASE_URL?: string } }).env.VITE_SUPABASE_PUBLISHABLE_KEY || "";
      const project = studyProjectOrigin((import.meta as ImportMeta & { env: { VITE_SUPABASE_URL?: string } }).env.VITE_SUPABASE_URL);
      instance = createAdapter(key, project);
      void instance.refresh().then(() => { if (active && instance) { setSupabaseAdapter(instance); setAdapter(instance); } });
    } catch { setFailed(true); }
    return () => { active = false; setSupabaseAdapter(null); instance?.dispose(); };
  }, []);
  if (failed) return <p role="alert">Session adapter unavailable. No workspace was opened.</p>;
  if (!adapter) return <p role="status">Loading session…</p>;
  return <SessionAdapterBoundary adapter={adapter}>{children}</SessionAdapterBoundary>;
}
