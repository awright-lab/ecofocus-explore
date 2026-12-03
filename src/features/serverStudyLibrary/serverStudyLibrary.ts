import { activeIdentity, injectedSessionAdapter, isServerStudyLibraryMode, isLocalResumableMode, sameIdentity } from "../sessionAdapter/sessionAdapter";
import { readSavedStudies } from "../document/workspaceStorageValidation";
import type { ImportedDatasetRecord } from "../../../shared/types/dashboard";
import { forgetPendingSave, rememberPendingSave } from "./pendingSaveRecovery";
import { clearBatchedFinalize, pendingBatchedFinalize, rememberBatchedFinalize } from "./batchedFinalizeRecovery";
import { clearBatchedUpload, pendingBatchedUpload, rememberBatchedUpload, verifyBatchedUploadOwner } from "./pendingBatchedUpload";
import { clearBatchedCopy, pendingBatchedCopy, rememberBatchedCopy, verifyBatchedCopyOwner } from "./pendingBatchedCopy";
import type { CrossTabSummary } from "./CrossTabPanel";
import type { StudyHistoryResult } from "./StudyHistory";

export type ServerStudySummary = { id: string; title: string };
export type ServerStudyPage = { studies: ServerStudySummary[]; nextCursor: string | null };
export async function loadStudyHistory(studyId:string):Promise<StudyHistoryResult> {
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(!isLocalResumableMode() || !uuid.test(studyId)) throw new Error('History is unavailable.');
  const value=await request(`?history=1&id=${encodeURIComponent(studyId)}`);
  if(!value || typeof value!=='object' || Object.keys(value).sort().join(',')!=='revisions,status,studyId' || new TextEncoder().encode(JSON.stringify(value)).length>2048 || value.studyId!==studyId || !Array.isArray(value.revisions) || value.revisions.length>1 || !((value.status==='not_recorded' && value.revisions.length===0)||(value.status==='available' && value.revisions.length===1))) throw new Error('Invalid history response.');
  if(value.revisions.length) {
    const revision=value.revisions[0];
    if(!revision || typeof revision!=='object' || Object.keys(revision).sort().join(',')!=='createdAt,id,label,rowCount' || typeof revision.id!=='string' || !uuid.test(revision.id) || revision.label!=='Initial revision' || typeof revision.createdAt!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(revision.createdAt) || !Number.isFinite(Date.parse(revision.createdAt)) || !Number.isSafeInteger(revision.rowCount) || revision.rowCount<1 || revision.rowCount>1_000_000) throw new Error('Invalid history response.');
  }
  return value as StudyHistoryResult;
}
export async function listServerStudiesPage(search:string,cursor:string|null):Promise<ServerStudyPage> {
  if(typeof search!=='string' || new TextEncoder().encode(search.trim()).length>128 || (cursor!==null && (typeof cursor!=='string' || !cursor || cursor.length>512))) throw new Error('Invalid study search.');
  const params=new URLSearchParams({list:'1',search:search.trim(),limit:'50'}); if(cursor!==null) params.set('cursor',cursor);
  const data=await request(`?${params}`);
  if(!data || !Array.isArray(data.studies) || data.studies.length>50 || !data.studies.every((item:unknown)=>!!item && typeof item==='object' && typeof (item as ServerStudySummary).id==='string' && typeof (item as ServerStudySummary).title==='string') || !(data.nextCursor===null || typeof data.nextCursor==='string' && data.nextCursor.length>0 && data.nextCursor.length<=512)) throw new Error('Invalid study page.');
  return {studies:data.studies.map(({id,title}:ServerStudySummary)=>({id,title})),nextCursor:data.nextCursor};
}
export type PagedStudy = { kind: "paged"; id: string; title: string; rowCount: number; headers: string[]; page: number; pageCount: number; start: number; rows: string[][] };
export type OpenedStudy = ImportedDatasetRecord | PagedStudy;
export function isPagedStudy(study: OpenedStudy): study is PagedStudy { return "kind" in study && study.kind === "paged"; }
export type FrequencyResult = {status:'available';entries:{label:string;count:number}[];other:number} | {status:'unavailable';reason:'label_limit'|'cardinality_limit'|'distinct_bytes_limit'|'response_limit'|'processing_error'};
export type ColumnSummary = { id:string; column:number; total:number; populated:number; blank:number; frequencies:FrequencyResult };
export async function restoreBatchedCopy(sourceId:string, title:string, operationKey:string):Promise<{id:string}> {
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!isLocalResumableMode() || !uuid.test(sourceId) || !uuid.test(operationKey) || typeof title!=='string' || !title.trim() || title.trim().length>200) throw new Error('Invalid copy request.');
  const owner=activeIdentity(); if(!owner) throw new Error('A study session is required.');
  await rememberBatchedCopy(operationKey,owner);
  if(!sameIdentity(owner,activeIdentity())) { clearBatchedCopy(operationKey); throw new Error('The account session changed.'); }
  const result=await request('?copy=1',{sourceId,operationKey,title:title.trim()});
  if(typeof result?.id!=='string' || !uuid.test(result.id)) throw new Error('Copy confirmation was not received. Retry the same request.');
  clearBatchedCopy(operationKey);
  return {id:result.id};
}
/** Explicit, read-only reconciliation of an uncertain copy operation. */
export async function checkBatchedCopy():Promise<string|null> {
  if(!isLocalResumableMode()) throw new Error('Local copy recovery is unavailable.');
  const owner=activeIdentity(); if(!owner) throw new Error('A study session is required.');
  await verifyBatchedCopyOwner(owner);
  if(!sameIdentity(owner,activeIdentity())) throw new Error('The account session changed.');
  const key=pendingBatchedCopy(); if(!key) return null;
  const result=await request(`?copyRecovery=${encodeURIComponent(key)}`);
  if(pendingBatchedCopy()!==key) throw new Error('The copy recovery window expired or changed. Check the library before starting another copy.');
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(result?.id!==null && (typeof result?.id!=='string'||!uuid.test(result.id))) throw new Error('Invalid copy recovery response.');
  if(result.id) clearBatchedCopy(key);
  return result.id;
}
export async function crossTabServerStudy(id:string, rowColumn:number, columnColumn:number, expectedTotal:number):Promise<CrossTabSummary> {
  if (!isLocalResumableMode() || ![rowColumn,columnColumn].every(n=>Number.isSafeInteger(n) && n>=0 && n<5000) || rowColumn===columnColumn || !Number.isSafeInteger(expectedTotal) || expectedTotal<1) throw new Error("Invalid cross-tab request.");
  const data=await request(`?id=${encodeURIComponent(id)}&crosstab=1&row=${rowColumn}&column=${columnColumn}`);
  if (!data || new TextEncoder().encode(JSON.stringify(data)).length>16*1024 || data.id!==id || data.rowColumn!==rowColumn || data.columnColumn!==columnColumn || data.total!==expectedTotal || !Number.isSafeInteger(data.valid) || !Number.isSafeInteger(data.missing) || data.valid<0 || data.missing<0 || data.valid+data.missing!==data.total || !data.crosstab) throw new Error("Invalid cross-tab response.");
  const tab=data.crosstab;
  if (tab.status==='unavailable') {
    if (!['label_limit','category_limit','cell_limit','response_limit','processing_error'].includes(tab.reason)) throw new Error("Invalid cross-tab response.");
  } else {
    const labels=(v:unknown):v is string[]=>Array.isArray(v) && v.length<=12 && v.every(x=>typeof x==='string' && x.length>0 && new TextEncoder().encode(x).length<=256) && new Set(v).size===v.length;
    if(tab.status!=='available' || !labels(tab.rows) || !labels(tab.columns) || tab.rows.length*tab.columns.length>144 || !Array.isArray(tab.counts) || tab.counts.length!==tab.rows.length || !tab.counts.every((r:unknown)=>Array.isArray(r) && r.length===tab.columns.length && r.every((v:unknown)=>Number.isSafeInteger(v) && Number(v)>=0)) || tab.counts.flat().reduce((a:number,b:number)=>a+b,0)!==data.valid || (data.valid>0 && (!tab.rows.length || !tab.columns.length))) throw new Error("Invalid cross-tab response.");
  }
  return data as CrossTabSummary;
}
export async function summarizeServerStudy(id:string, column:number, expectedTotal:number):Promise<ColumnSummary> {
  if (!isLocalResumableMode() || !Number.isSafeInteger(column) || column<0 || column>=5000 || !Number.isSafeInteger(expectedTotal) || expectedTotal<1) throw new Error("Invalid summary request.");
  const data=await request(`?id=${encodeURIComponent(id)}&summary=1&column=${column}`);
  if(data?.id!==id || data.column!==column || data.total!==expectedTotal || !Number.isSafeInteger(data.populated) || !Number.isSafeInteger(data.blank) || data.populated<0 || data.blank<0 || data.populated+data.blank!==data.total) throw new Error("Invalid summary response.");
  const frequencies=data.frequencies;
  if(new TextEncoder().encode(JSON.stringify(data)).length>16*1024 || !frequencies || (frequencies.status==='unavailable' ? !['label_limit','cardinality_limit','distinct_bytes_limit','response_limit','processing_error'].includes(frequencies.reason) : frequencies.status!=='available' || !Array.isArray(frequencies.entries) || frequencies.entries.length>10 || !Number.isSafeInteger(frequencies.other) || frequencies.other<0 || !frequencies.entries.every((entry:unknown)=>!!entry && typeof entry==='object' && typeof (entry as {label:unknown}).label==='string' && !!(entry as {label:string}).label && new TextEncoder().encode((entry as {label:string}).label).length<=256 && Number.isSafeInteger((entry as {count:unknown}).count) && Number((entry as {count:number}).count)>0) || new Set(frequencies.entries.map((entry:{label:string})=>entry.label)).size!==frequencies.entries.length || frequencies.entries.reduce((sum:number,entry:{count:number})=>sum+entry.count,0)+frequencies.other!==data.populated)) throw new Error("Invalid frequency response.");
  return {id,column,total:data.total,populated:data.populated,blank:data.blank,frequencies};
}
export class SaveConfirmationPending extends Error {
  constructor() { super("Save confirmation was not received. The study may already be saved. Retry here, or check recent saves in the study library after closing or reloading."); }
}
const endpoint = "/.netlify/functions/owned-studies";
async function request(path = "", body?: unknown, saveKey?: string) {
  const identity = activeIdentity(), adapter = injectedSessionAdapter();
  if (!isServerStudyLibraryMode() || !identity || !adapter?.getAccessToken) throw new Error("A study session is required.");
  const assertCurrent = () => { if (!sameIdentity(identity, activeIdentity())) throw new Error("The account session changed."); };
  const token = await adapter.getAccessToken(); assertCurrent();
  if (typeof token !== "string" || !token || token.length > 8192) throw new Error("The study session is unavailable.");
  let response: Response;
  try {
    response = await fetch(endpoint + path, { method: body ? "POST" : "GET", cache: "no-store", headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}), ...(saveKey ? { "Idempotency-Key": saveKey } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch (error) { assertCurrent(); if (saveKey) throw new SaveConfirmationPending(); throw error; }
  assertCurrent();
  const data = await response.json().catch(() => null); assertCurrent();
  if (saveKey && (response.status >= 500 || response.status === 408 || response.status === 429 || (response.ok && typeof data?.id !== "string"))) throw new SaveConfirmationPending();
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "Study service unavailable.");
  return data;
}
export async function listServerStudies(): Promise<ServerStudySummary[]> {
  const data = await request();
  if (!Array.isArray(data?.studies) || data.studies.length > 100 || !data.studies.every((x: unknown) => x && typeof x === "object" && typeof (x as ServerStudySummary).id === "string" && typeof (x as ServerStudySummary).title === "string")) throw new Error("Invalid study list.");
  return data.studies.map(({ id, title }: ServerStudySummary) => ({ id, title }));
}
export async function saveServerStudy(dataset: ImportedDatasetRecord, file: File, saveKey: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saveKey)) throw new Error("Invalid save request key.");
  if (file.size > 64 * 1024 && isLocalResumableMode()) return saveResumableLocal(file);
  if (!file.name.toLowerCase().endsWith(".csv") || file.name !== dataset.fileName || file.size < 1 || file.size > 64 * 1024) throw new Error("Choose the original CSV, up to 64 KiB.");
  const identity = activeIdentity();
  if (!identity) throw new Error("A study session is required.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!sameIdentity(identity, activeIdentity())) throw new Error("The account session changed.");
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  rememberPendingSave(saveKey);
  const data = await request("", { title: dataset.title, study: { dataset }, fileName: file.name, contentBase64: btoa(binary), saveRequestKey: saveKey }, saveKey);
  if (typeof data?.id !== "string") throw new SaveConfirmationPending();
  forgetPendingSave(saveKey);
  return data.id as string;
}
export async function recoverServerSave(key: string): Promise<string | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) throw new Error("Invalid save request key.");
  const data = await request(`?recovery=${encodeURIComponent(key)}`);
  if (data?.id === null) return null;
  if (typeof data?.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.id)) throw new Error("Invalid recovery response.");
  return data.id;
}
export async function openServerStudy(id: string, page = 0): Promise<OpenedStudy> {
  if (!Number.isSafeInteger(page) || page < 0 || page > 9999999) throw new Error("Invalid study page.");
  const data = await request(`?id=${encodeURIComponent(id)}${page ? `&page=${page}` : ""}`);
  if (data?.id !== id) throw new Error("Invalid study response.");
  if (data.kind === "paged") {
    if (typeof data.title !== "string" || !Number.isSafeInteger(data.rowCount) || data.rowCount < 1 || !Array.isArray(data.headers) || !data.headers.length || data.headers.length > 5000 || !data.headers.every((h:unknown) => typeof h === "string") || data.page !== page || !Number.isSafeInteger(data.pageCount) || data.pageCount < 1 || page >= data.pageCount || !Number.isSafeInteger(data.start) || data.start < 0 || !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 100 || data.start + data.rows.length > data.rowCount || !data.rows.every((r:unknown) => Array.isArray(r) && r.length <= data.headers.length && r.every(cell => typeof cell === "string"))) throw new Error("Invalid study page.");
    return data as PagedStudy;
  }
  if (page) throw new Error("Invalid study page.");
  const checked = readSavedStudies([data?.study?.dataset], "v2");
  const dataset = checked[0];
  if (!dataset || dataset.rows.length !== dataset.rowCount || dataset.fields.length !== dataset.fieldCount) throw new Error("The saved study is incomplete.");
  return dataset;
}

/** Deliberate read-only lookup: never finalizes or resumes an unfinished upload. */
export async function recoverBatchedFinalize(): Promise<string | null> {
  if (!isLocalResumableMode()) throw new Error("Local upload is unavailable.");
  const handle = pendingBatchedFinalize();
  if (!handle) return null;
  const result = await request("?resumable=1", {action:"recover", id:handle});
  if (result?.id !== null && (typeof result?.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.id))) throw new Error("Invalid recovery response.");
  if (result.id) {
    clearBatchedUpload(handle);
    clearBatchedFinalize();
  }
  return result.id;
}
export async function cancelResumableLocal() {
  if (!isLocalResumableMode()) throw new Error("Local upload is unavailable.");
  const owner=activeIdentity();
  if (!owner) throw new Error("A study session is required.");
  await verifyBatchedUploadOwner(owner);
  if (!sameIdentity(owner,activeIdentity())) throw new Error("The account session changed.");
  const id = pendingBatchedUpload();
  let canceled = true;
  if (id) {
    try { await request("?resumable=1", { action:"cancel", id }); }
    catch (error) { if (!(error instanceof Error) || error.message !== "Upload not found.") throw error; canceled = false; }
    clearBatchedUpload(id);
    if (pendingBatchedFinalize() === id) clearBatchedFinalize();
  }
  return canceled;
}
export async function saveResumableLocal(file: File) {
  const owner=activeIdentity();
  const assertOwner=()=>{ if (!owner || !sameIdentity(owner,activeIdentity())) throw new Error("The account session changed."); };
  assertOwner();
  if (!isLocalResumableMode() || !file.name.toLowerCase().endsWith(".csv") || file.size <= 64 * 1024 || file.size > 512 * 1024) throw new Error("Choose a CSV over 64 KiB and up to 512 KiB.");
  // Hash every bounded slice before staging, so a later reselection must match
  // even in portions the server had not yet received.
  const manifest: string[] = [];
  for (let offset=0;offset<file.size;offset+=16384) {
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",await file.slice(offset,offset+16384).arrayBuffer()));
    manifest.push(Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join(""));
  }
  assertOwner();
  await verifyBatchedUploadOwner(owner!);
  assertOwner();
  let id = pendingBatchedUpload();
  let received = 0;
  if (id) {
    try { const status = await request("?resumable=1",{action:"status",id});
      if (status.name !== file.name || status.size !== file.size) throw new Error("Reselect the same CSV to resume, or cancel the interrupted upload.");
      if (!Number.isSafeInteger(status.received) || status.received < 0 || status.received > file.size || !Array.isArray(status.manifest)) throw new Error("Invalid upload status.");
      if (status.manifest.length !== manifest.length || manifest.some((hash,index)=>status.manifest[index] !== hash)) throw new Error("The selected file does not match the interrupted upload.");
      received=status.received;
    } catch (error) {
      if (error instanceof Error && error.message === "Upload not found.") { clearBatchedUpload(id); throw new Error("The interrupted upload is unavailable for this account or has expired. Check the library before re-importing."); }
      throw error;
    }
  }
  if (!id) { const started = await request("?resumable=1",{action:"start",name:file.name,size:file.size,manifest});
    if (typeof started?.id !== "string") throw new Error("Upload could not be started.");
    id=started.id;
    assertOwner();
    await rememberBatchedUpload(id!,owner!);
    try { assertOwner(); } catch (error) { clearBatchedUpload(id!); throw error; }
  }
  for (let offset=received;offset<file.size;offset+=16384) {
    const bytes=new Uint8Array(await file.slice(offset,offset+16384).arrayBuffer());
    assertOwner();
    let binary="";for (const byte of bytes) binary+=String.fromCharCode(byte);
    const result=await request("?resumable=1",{action:"chunk",id,position:offset,data:btoa(binary)});
    if (result.received !== offset+bytes.length) throw new Error("Unexpected confirmed upload position.");
    window.dispatchEvent(new CustomEvent("ecofocus-local-upload-progress",{detail:result.received}));
  }
  assertOwner();
  await rememberBatchedFinalize(id!,owner!);
  try { assertOwner(); } catch (error) { if (pendingBatchedFinalize() === id) clearBatchedFinalize(); throw error; }
  const complete=await request("?resumable=1",{action:"finalize",id});
  if(typeof complete?.id!=="string") throw new Error("Upload finalization was not confirmed. Reselect the same file to retry.");
  clearBatchedUpload(id!);clearBatchedFinalize();return complete.id as string;
}
