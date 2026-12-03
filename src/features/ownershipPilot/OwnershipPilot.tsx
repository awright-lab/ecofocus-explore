import { useEffect, useState } from "react";
import type { DashboardWorkspace, ImportedDatasetRecord } from "../../../shared/types/dashboard";
import { importDatasetFile } from "../data/datasetImportModel";
import { upsertWorkspaceImportedDataset } from "../document/workspacePersistence";
import { workspaceSaveSession } from "../document/workspaceSaveSession";
import { advancePilotGeneration, clearPilotWorkspaces, pilotGenerationKey, pilotSession, pilotSessionKey, samePilotSession, type PilotAccount } from "./pilotEnvironment";

const endpoint = "/.netlify/functions/owned-studies";
type SavedStudy = { id: string; title: string };
type Props = { workspace: DashboardWorkspace | null; onWorkspaceChange: (workspace: DashboardWorkspace) => unknown };

export function OwnershipPilot({ workspace, onWorkspaceChange }: Props) {
  const session = pilotSession();
  const [studies, setStudies] = useState<SavedStudy[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  function assertSession() {
    if (!samePilotSession(session)) throw new Error("The pilot session changed. Sign in again.");
  }
  async function request(path = "", method = "GET", body?: unknown) {
    assertSession();
    const response = await fetch(endpoint + path, { method, headers: { Authorization: `Bearer ${session!.token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assertSession();
    const data = await response.json();
    assertSession();
    if (!response.ok) throw new Error(data.error || "Study request failed.");
    return data;
  }
  async function refresh() { const result = await request(); assertSession(); setStudies(result.studies); }
  useEffect(() => { if (session) void refresh().catch(error => setMessage(error.message)); }, []);
  async function signIn(account: "a" | "b") {
    setBusy(true); setMessage("");
    try {
      if (session) assertSession();
      const started = window.localStorage.getItem(pilotGenerationKey);
      const response = await fetch("/__ownership-pilot/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account }) });
      if (!response.ok) throw new Error("Synthetic sign-in failed.");
      const result = await response.json() as { token: string; accountId: PilotAccount };
      if (window.localStorage.getItem(pilotGenerationKey) !== started) throw new Error("The pilot session changed. Sign in again.");
      const expected = account === "a" ? "synthetic-account-a" : "synthetic-account-b";
      if (result.accountId !== expected || typeof result.token !== "string" || !result.token) throw new Error("Invalid synthetic session.");
      // Flush every pilot copy before changing identity; reload resets the app's
      // in-memory save, recovery and import state as well as mounted views.
      const generation = advancePilotGeneration();
      clearPilotWorkspaces(); window.sessionStorage.setItem(pilotSessionKey, JSON.stringify({ ...result, generation }));
      window.location.replace(window.location.pathname + window.location.search + "#/"); window.location.reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Synthetic sign-in failed."); setBusy(false); }
  }
  function signOut() {
    try {
      assertSession();
      advancePilotGeneration(); clearPilotWorkspaces(); window.sessionStorage.removeItem(pilotSessionKey);
      window.location.replace(window.location.pathname + window.location.search + "#/"); window.location.reload();
    } catch { setMessage("Unable to end the pilot session safely. Try again."); }
  }
  async function attach(dataset: ImportedDatasetRecord) {
    assertSession();
    if (!workspace) throw new Error("Workspace is unavailable.");
    const next = upsertWorkspaceImportedDataset(workspace, dataset);
    if (!await workspaceSaveSession.saveAsync(next)) throw new Error("The study could not be saved to the pilot browser workspace.");
    assertSession();
    onWorkspaceChange(next);
  }
  async function saveStudy() {
    if (!file || !workspace) return;
    setBusy(true); setMessage("");
    try {
      if (file.size < 1 || file.size > 64 * 1024 || !file.name.toLowerCase().endsWith(".csv")) throw new Error("Select a CSV of at most 64 KiB.");
      const parsed = await importDatasetFile(file);
      if (!parsed.dataset || parsed.error) throw new Error(parsed.error || "CSV import failed.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let raw = ""; for (const byte of bytes) raw += String.fromCharCode(byte);
      await request("", "POST", { title: parsed.dataset.title, study: { dataset: parsed.dataset }, fileName: file.name, contentBase64: btoa(raw) });
      await attach(parsed.dataset);
      await refresh(); setMessage(`Study saved: ${parsed.dataset.title}`); setFile(null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save study."); }
    finally { setBusy(false); }
  }
  async function openStudy(id: string) {
    setBusy(true); setMessage("");
    try {
      const saved = await request(`?id=${encodeURIComponent(id)}`);
      const dataset = saved.study?.dataset as ImportedDatasetRecord | undefined;
      if (!dataset || typeof dataset.id !== "string" || !Array.isArray(dataset.rows) || !Array.isArray(dataset.fields)) throw new Error("Invalid saved study.");
      await attach(dataset); assertSession(); setMessage(`Study opened: ${dataset.title}`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to open study."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Local ownership pilot" style={{ padding: "1rem", background: "#eef7ef", borderBottom: "1px solid #8cba94" }}>
    <h2>Local ownership pilot</h2>
    {!session ? <>
      <p>Signed out</p>
      <button disabled={busy} onClick={() => void signIn("a")}>Sign in as account A</button>{" "}
      <button disabled={busy} onClick={() => void signIn("b")}>Sign in as account B</button>
    </> : <>
      <p>Signed in as {session.accountId === "synthetic-account-a" ? "account A" : "account B"}</p>
      <button disabled={busy} onClick={signOut}>Sign out</button>{" "}
      <button disabled={busy} onClick={() => void signIn(session.accountId === "synthetic-account-a" ? "b" : "a")}>Switch to account {session.accountId === "synthetic-account-a" ? "B" : "A"}</button>
      <div><label>Synthetic CSV <input aria-label="Synthetic CSV" type="file" accept=".csv,text/csv" onChange={event => setFile(event.currentTarget.files?.[0] ?? null)} /></label>{" "}
      <button disabled={!file || busy || !workspace} onClick={() => void saveStudy()}>Save study</button></div>
      <div role="region" aria-label="Saved studies"><h3>Saved studies</h3>{studies.length ? studies.map(study => <div key={study.id}><span>{study.title}</span>{" "}<button disabled={busy} onClick={() => void openStudy(study.id)}>Open {study.title}</button></div>) : <p>No saved studies</p>}</div>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
