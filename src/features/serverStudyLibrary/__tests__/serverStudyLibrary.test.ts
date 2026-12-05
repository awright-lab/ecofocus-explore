// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionAdapter, SessionIdentity } from "../../sessionAdapter/sessionAdapter";

let current: SessionIdentity | null;
let token: () => Promise<string>;
const adapter: SessionAdapter = { getSnapshot: () => current, subscribe: () => () => {}, signIn: async () => {}, signOut: async () => {}, getAccessToken: () => token() };
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.resetModules(); current = { issuer: "synthetic", subject: "A", revision: "1" }; token = async () => "synthetic-token"; window.__EXPLORE_LOCAL_SESSION_ADAPTER__ = adapter; });
afterEach(() => { vi.unstubAllGlobals(); delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__; localStorage.clear(); sessionStorage.clear(); });

describe.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER !== "1" || process.env.VITE_SERVER_STUDY_LIBRARY !== "1")("local server study library", () => {
  it.skipIf(process.env.VITE_RESUMABLE_LOCAL !== "1")("validates compact whole-study summaries",async()=>{
    const session=await import("../../sessionAdapter/sessionAdapter");
    const library=await import("../serverStudyLibrary"); session.bindIdentity(current);
    const data={id:"synthetic-id",column:1,total:200,populated:125,blank:75,frequencies:{status:'available',entries:[{label:'synthetic',count:100}],other:25}};
    const fetchSpy=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>data}); vi.stubGlobal("fetch",fetchSpy);
    expect(await library.summarizeServerStudy("synthetic-id",1,200)).toEqual(data);
    expect(fetchSpy.mock.calls[0][0]).toContain("summary=1&column=1");
    data.blank=74;
    await expect(library.summarizeServerStudy("synthetic-id",1,200)).rejects.toThrow("Invalid summary response");
  });
  it("keeps a page separate from complete datasets and rejects extra rows", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const library = await import("../serverStudyLibrary"); session.bindIdentity(current);
    const page = {kind:"paged",id:"synthetic-id",title:"Synthetic",rowCount:101,headers:["value"],page:1,pageCount:2,start:100,rows:[["last"]]};
    const fetchSpy=vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>page}); vi.stubGlobal("fetch",fetchSpy);
    expect(await library.openServerStudy("synthetic-id",1)).toEqual(page);
    expect(fetchSpy.mock.calls[0][0]).toContain("page=1");
    page.rows=Array.from({length:101},()=>["extra"]);
    await expect(library.openServerStudy("synthetic-id",1)).rejects.toThrow("Invalid study page");
  });
  it("does not read or write a scoped workspace copy", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const workspace = await import("../../document/workspacePersistence");
    session.bindIdentity(current);
    const key = session.scopedWorkspaceKey(current!);
    localStorage.setItem(key, "synthetic-untouched-workspace");
    expect(workspace.readStoredWorkspaceSource()).toBeNull();
    expect(workspace.writeDashboardWorkspaceVersion(workspace.normalizeDashboardWorkspace(null))).toBe(false);
    expect(localStorage.getItem(key)).toBe("synthetic-untouched-workspace");
  });
  it("does not send a stale account's request after a delayed token", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const library = await import("../serverStudyLibrary");
    session.bindIdentity(current);
    let resolve!: (value: string) => void;
    token = () => new Promise(done => { resolve = done; });
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const result = library.listServerStudies();
    current = { issuer: "synthetic", subject: "B", revision: "2" }; resolve("synthetic-token");
    await expect(result).rejects.toThrow("account session changed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("rejects a late response after the account changes", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const library = await import("../serverStudyLibrary"); session.bindIdentity(current);
    let release!: (value: { ok: boolean; json: () => Promise<unknown> }) => void;
    const fetchSpy = vi.fn(() => new Promise(done => { release = done; })); vi.stubGlobal("fetch", fetchSpy);
    const result = library.listServerStudies();
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    current = null; release({ ok: true, json: async () => ({ studies: [{ id: "id", title: "synthetic" }] }) });
    await expect(result).rejects.toThrow("account session changed");
  });
  it("surfaces a failed save without creating a browser-storage fallback", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const library = await import("../serverStudyLibrary"); session.bindIdentity(current);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: "Synthetic save failure" }) })));
    const file = { name: "synthetic.csv", size: 4, arrayBuffer: async () => new TextEncoder().encode("a\n1\n").buffer } as File;
    const data = { title: "synthetic", fileName: file.name } as import("../../../../shared/types/dashboard").ImportedDatasetRecord;
    await expect(library.saveServerStudy(data, file, "c7e7e399-2788-40d7-87e6-cf0fd1682222")).rejects.toThrow("Save confirmation was not received");
    expect(localStorage.length).toBe(0);
  });
  it("does not send a save if its recovery handle cannot be stored", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const library = await import("../serverStudyLibrary"); session.bindIdentity(current);
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage unavailable"); });
    const file = { name: "synthetic.csv", size: 4, arrayBuffer: async () => new TextEncoder().encode("a\n1\n").buffer } as File;
    const data = { title: "synthetic", fileName: file.name } as import("../../../../shared/types/dashboard").ImportedDatasetRecord;
    try {
      await expect(library.saveServerStudy(data, file, "c7e7e399-2788-40d7-87e6-cf0fd1682222")).rejects.toThrow("not sent");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { storage.mockRestore(); }
  });
  it("reuses the same key and payload after an uncertain acknowledgement", async () => {
    const session = await import("../../sessionAdapter/sessionAdapter");
    const library = await import("../serverStudyLibrary"); session.bindIdentity(current);
    const fetchSpy = vi.fn().mockRejectedValueOnce(new TypeError("Synthetic network loss"))
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ id: "synthetic-id" }) });
    vi.stubGlobal("fetch", fetchSpy);
    const file = { name: "synthetic.csv", size: 4, arrayBuffer: async () => new TextEncoder().encode("a\n1\n").buffer } as File;
    const data = { title: "synthetic", fileName: file.name } as import("../../../../shared/types/dashboard").ImportedDatasetRecord;
    const key = "c7e7e399-2788-40d7-87e6-cf0fd1682222";
    await expect(library.saveServerStudy(data, file, key)).rejects.toBeInstanceOf(library.SaveConfirmationPending);
    await expect(library.saveServerStudy(data, file, key)).resolves.toBe("synthetic-id");
    expect(fetchSpy.mock.calls[0][1].headers["Idempotency-Key"]).toBe(key);
    expect(fetchSpy.mock.calls[1][1].headers["Idempotency-Key"]).toBe(key);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body).saveRequestKey).toBe(key);
    expect(fetchSpy.mock.calls[0][1].body).toBe(fetchSpy.mock.calls[1][1].body);
    expect(localStorage.length).toBe(0);
  });
});
