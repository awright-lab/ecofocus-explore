const env = (import.meta as ImportMeta & { env?: { DEV?: boolean; VITE_OWNERSHIP_PILOT?: string } }).env;
const accounts = ["synthetic-account-a", "synthetic-account-b"] as const;
export type PilotAccount = typeof accounts[number];
export const pilotSessionKey = "ecofocus:ownership-pilot:session";
export const pilotGenerationKey = "ecofocus:ownership-pilot:generation";
const prefix = "ecofocus:ownership-pilot:workspace:";
export type PilotSession = { accountId: PilotAccount; token: string; generation: string };
export function isOwnershipPilot() {
  return Boolean(env?.DEV && env.VITE_OWNERSHIP_PILOT === "1" && typeof window !== "undefined" && ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname));
}
export function pilotSession(): PilotSession | null {
  if (!isOwnershipPilot()) return null;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(pilotSessionKey) || "null");
    return parsed && accounts.includes(parsed.accountId) && typeof parsed.token === "string" && parsed.token.length > 0 && parsed.token.length < 8192 &&
      typeof parsed.generation === "string" && parsed.generation.length > 0 && parsed.generation === window.localStorage.getItem(pilotGenerationKey) ? parsed : null;
  } catch { return null; }
}
export function pilotWorkspaceKey() {
  const session = pilotSession();
  return session ? `${prefix}${session.accountId}:${session.generation}` : null;
}
export function samePilotSession(session: PilotSession | null) {
  const current = pilotSession();
  return Boolean(session && current && session.accountId === current.accountId && session.token === current.token && session.generation === current.generation);
}
// Update this fence before clearing any workspace. Other tabs synchronously
// reject their old generation even before their storage event is delivered.
export function advancePilotGeneration() {
  const generation = crypto.randomUUID();
  window.localStorage.setItem(pilotGenerationKey, generation);
  return generation;
}
export function clearPilotWorkspaces() {
  for (let i = window.localStorage.length - 1; i >= 0; i--) {
    const key = window.localStorage.key(i);
    if (key?.startsWith(prefix)) window.localStorage.removeItem(key);
  }
}
