// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); vi.resetModules(); });
afterEach(() => { vi.unstubAllEnvs(); window.localStorage.clear(); window.sessionStorage.clear(); });

// The pilot is deliberately opt-in and remains disabled in the normal suite.
describe.skipIf(process.env.VITE_OWNERSHIP_PILOT !== "1")("local pilot generation fence", () => {
  it("rejects the old session and stale workspace writes before storage events are delivered", async () => {
    const pilot = await import("../pilotEnvironment");
    const workspace = await import("../../document/workspacePersistence");
    expect(pilot.isOwnershipPilot()).toBe(true);
    const generation = pilot.advancePilotGeneration();
    window.sessionStorage.setItem(pilot.pilotSessionKey, JSON.stringify({ accountId: "synthetic-account-a", token: "synthetic", generation }));
    const previousKey = pilot.pilotWorkspaceKey();
    expect(previousKey).toBeTruthy();
    expect(workspace.writeDashboardWorkspaceVersion(workspace.normalizeDashboardWorkspace(null))).not.toBe(false);
    expect(workspace.readStoredWorkspaceSource()).not.toBeNull();

    // Simulate a different tab changing the shared generation without dispatching
    // the storage event to this document yet.
    pilot.advancePilotGeneration();
    pilot.clearPilotWorkspaces();
    expect(pilot.pilotSession()).toBeNull();
    expect(workspace.readStoredWorkspaceSource()).toBeNull();
    expect(workspace.writeDashboardWorkspaceVersion(workspace.normalizeDashboardWorkspace(null))).toBe(false);
    expect(window.localStorage.getItem(previousKey!)).toBeNull();
  });
  it("keeps generations separate and clears only the pilot workspace namespace", async () => {
    const pilot = await import("../pilotEnvironment");
    window.localStorage.setItem("unrelated", "untouched");
    const generation = pilot.advancePilotGeneration();
    const session = { accountId: "synthetic-account-a" as const, token: "synthetic", generation };
    window.sessionStorage.setItem(pilot.pilotSessionKey, JSON.stringify(session));
    const previousKey = pilot.pilotWorkspaceKey()!;
    window.localStorage.setItem(previousKey, "old");
    expect(pilot.samePilotSession(session)).toBe(true);
    const next = pilot.advancePilotGeneration();
    expect(pilot.samePilotSession(session)).toBe(false);
    window.sessionStorage.setItem(pilot.pilotSessionKey, JSON.stringify({ ...session, generation: next }));
    expect(pilot.pilotWorkspaceKey()).not.toBe(previousKey);
    pilot.clearPilotWorkspaces();
    expect(window.localStorage.getItem(previousKey)).toBeNull();
    expect(window.localStorage.getItem("unrelated")).toBe("untouched");
  });
});
