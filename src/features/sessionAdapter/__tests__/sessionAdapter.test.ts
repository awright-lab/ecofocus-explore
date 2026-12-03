// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionAdapter, SessionIdentity } from "../sessionAdapter";

let current: SessionIdentity | null;
const adapter: SessionAdapter = { getSnapshot: () => current, subscribe: () => () => {}, signIn: async () => {}, signOut: async () => {} };
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); current = null; vi.resetModules(); });
afterEach(() => { vi.unstubAllEnvs(); delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__; localStorage.clear(); sessionStorage.clear(); });

describe.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER !== "1")("local session adapter boundary", () => {
  it("scopes workspaces by adapter identity and fences stale writes without touching the legacy key", async () => {
    window.__EXPLORE_LOCAL_SESSION_ADAPTER__ = adapter;
    const session = await import("../sessionAdapter");
    const workspace = await import("../../document/workspacePersistence");
    expect(session.isLocalSessionAdapterMode()).toBe(true);
    const legacy = workspace.workspaceStorageKey; localStorage.setItem(legacy, "legacy-untouched");
    const a = { issuer: "local-issuer", subject: "A", revision: "1" };
    const b = { issuer: "local-issuer", subject: "B", revision: "2" };
    current = a; session.bindIdentity(a);
    const data = workspace.normalizeDashboardWorkspace(null);
    expect(workspace.writeDashboardWorkspaceVersion(data)).not.toBe(false);
    const aKey = session.scopedWorkspaceKey(a), bKey = session.scopedWorkspaceKey(b);
    expect(localStorage.getItem(aKey)).not.toBeNull();
    current = b;
    expect(session.activeIdentity()).toBeNull();
    expect(workspace.writeDashboardWorkspaceVersion(data)).toBe(false);
    expect(workspace.readStoredWorkspaceSource()).toBeNull();
    expect(localStorage.getItem(bKey)).toBeNull();
    expect(localStorage.getItem(legacy)).toBe("legacy-untouched");
    session.bindIdentity(b);
    expect(workspace.readStoredWorkspaceSource()).toBeNull();
    expect(workspace.writeDashboardWorkspaceVersion(data)).not.toBe(false);
    expect(localStorage.getItem(bKey)).not.toBeNull();
    expect(aKey).not.toBe(bKey);
    current = null;
    expect(session.activeIdentity()).toBeNull();
    expect(workspace.writeDashboardWorkspaceVersion(data)).toBe(false);
  });
});
