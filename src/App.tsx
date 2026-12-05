import { RetainedFailedWorkspaceRecovery } from "./features/document/RetainedFailedWorkspaceRecovery";
import { DeferredWorkspaceHistoryRecovery } from "./features/document/DeferredWorkspaceHistoryRecovery";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { parseWorkspaceRoute } from "./features/document/workspacePersistence";
import { workspaceSaveSession } from "./features/document/workspaceSaveSession";
import { WorkspaceLoadRecovery, WorkspaceSaveRecovery } from "./features/document/WorkspaceSaveRecovery";
import type { DashboardWorkspace } from "../shared/types/dashboard";
import { DeferredWorkspaceImportRecovery } from "./features/document/DeferredWorkspaceImportRecovery";
import { WorkspaceRouteRecovery, workspaceRouteIssue } from "./features/document/WorkspaceRouteRecovery";
import { isOwnershipPilot, pilotGenerationKey, pilotSession, pilotSessionKey, samePilotSession } from "./features/ownershipPilot/pilotEnvironment";
import { OwnershipPilot } from "./features/ownershipPilot/OwnershipPilot";
import { isLocalSessionAdapterMode, isScopedSessionMode, isSessionAdapterConfigured, isSupabaseStudyMode } from "./features/sessionAdapter/sessionAdapter";
import { SessionAdapterBoundary } from "./features/sessionAdapter/SessionAdapterBoundary";

function loadWorkspaceSafely(): DashboardWorkspace | null {
  try { return workspaceSaveSession.load(); } catch { return null; }
}

const SupabaseStudyGate = lazy(() => import("./features/sessionAdapter/SupabaseStudyGate"));
const BuilderApp = lazy(() => import("./features/builder/BuilderApp"));
const WorkspaceHome = lazy(() =>
  import("./features/workspace/WorkspaceHome").then((module) => ({ default: module.WorkspaceHome }))
);

function AppCore() {
  const [route, setRoute] = useState(() => parseWorkspaceRoute());
  const [workspace, setWorkspace] = useState(loadWorkspaceSafely);
  const [pilotInvalidated, setPilotInvalidated] = useState(false);
  const mountedPilotSession = useRef(pilotSession());
  const workspaceRevision = useRef(0);
  function commitWorkspace(next: DashboardWorkspace | null) {
    const revision = ++workspaceRevision.current;
    setWorkspace(next);
    return revision;
  }
  function getWorkspaceRevision() { return workspaceRevision.current; }

  useEffect(() => {
    function handleRouteChange() {
      // Let the editor flush its debounce before reading the next route's data.
      queueMicrotask(() => {
        setRoute(parseWorkspaceRoute());
        commitWorkspace(loadWorkspaceSafely());
      });
    }

    window.addEventListener("hashchange", handleRouteChange);
    window.addEventListener("popstate", handleRouteChange);
    return () => {
      window.removeEventListener("hashchange", handleRouteChange);
      window.removeEventListener("popstate", handleRouteChange);
    };
  }, []);

  useLayoutEffect(() => {
    if (!isOwnershipPilot()) return;
    function invalidate(sync: boolean) {
      window.sessionStorage.removeItem(pilotSessionKey);
      const hide = () => { setPilotInvalidated(true); commitWorkspace(null); };
      if (sync) flushSync(hide); else hide();
      window.location.replace(window.location.pathname + window.location.search + "#/");
      window.location.reload();
    }
    function handleSessionChange(event: StorageEvent) {
      if (event.storageArea !== window.localStorage || (event.key !== pilotGenerationKey && event.key !== null) || !mountedPilotSession.current || samePilotSession(mountedPilotSession.current)) return;
      // Hide the old workspace before navigation, including any pending view or
      // route state. The reload also discards in-memory recovery/session state.
      invalidate(true);
    }
    window.addEventListener("storage", handleSessionChange);
    // A transition can occur between render and listener registration. Recheck
    // after subscribing and before paint so it cannot leave a stale view open.
    if (mountedPilotSession.current && !samePilotSession(mountedPilotSession.current)) invalidate(false);
    return () => window.removeEventListener("storage", handleSessionChange);
  }, []);

  const pilot = isOwnershipPilot();
  const pilotControls = pilot ? <OwnershipPilot workspace={workspace} onWorkspaceChange={commitWorkspace} /> : null;
  if (pilot && (pilotInvalidated || !pilotSession())) return pilotControls;
  const recoveryDock = pilot || isScopedSessionMode() ? null : <div className="workspace-recovery-dock">
    <WorkspaceSaveRecovery />
    <RetainedFailedWorkspaceRecovery />
    <DeferredWorkspaceImportRecovery workspace={route.mode === "home" ? workspace : null} onWorkspaceChange={commitWorkspace} getWorkspaceRevision={getWorkspaceRevision} />
    <DeferredWorkspaceHistoryRecovery workspace={route.mode === "home" ? workspace : null} onWorkspaceChange={commitWorkspace} getWorkspaceRevision={getWorkspaceRevision} />
  </div>;
  if (!workspace) return isScopedSessionMode()
    ? <main role="alert">This account workspace could not be opened. Its stored copy was not changed.</main>
    : <>{pilotControls}{recoveryDock}<WorkspaceLoadRecovery /></>;
  const routeIssue = workspaceRouteIssue(route, workspace);
  return (
    <>
      {pilotControls}
      {recoveryDock}
      {routeIssue ? <WorkspaceRouteRecovery reason={routeIssue} /> : route.mode === "home" ? (
        <Suspense fallback={<div className="app-route-loading">Loading workspace...</div>}>
          <WorkspaceHome workspace={workspace} onWorkspaceChange={commitWorkspace} />
        </Suspense>
      ) : (
        <Suspense fallback={<div className="app-route-loading">Loading report...</div>}>
          <BuilderApp key={`${route.mode}:${route.reportId ?? "active"}`} />
        </Suspense>
      )}
    </>
  );
}

export default function App() {
  if (!isSessionAdapterConfigured()) return <AppCore />;
  if (isSupabaseStudyMode()) return <Suspense fallback={<p>Loading session…</p>}><SupabaseStudyGate><AppCore /></SupabaseStudyGate></Suspense>;
  if (!isLocalSessionAdapterMode()) return <p role="alert">Session adapter unavailable. No workspace was opened.</p>;
  return <SessionAdapterBoundary><AppCore /></SessionAdapterBoundary>;
}
