/// <reference types="vite/client" />
import type { StudyFrequency } from "./studyFrequency";
import type { Definition } from "./reportConfirmation";
import { activeIdentity, injectedSessionAdapter, isSupabaseStudyMode, sameIdentity, type SessionIdentity } from "../sessionAdapter/sessionAdapter";
const endpoint="/.netlify/functions/alpha-frequency-report";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const bytes=(value:string)=>new TextEncoder().encode(value).length;
export const isLocalFrequencyReportMode=()=>typeof window!=="undefined" && Boolean(
  import.meta.env.DEV && import.meta.env.VITE_ALPHA_FREQUENCY_REPORTS==="1" && window.location.protocol==="http:"
    && ["127.0.0.1","localhost","[::1]"].includes(window.location.hostname)
);

const isProtectedReportPreview=()=>typeof window!=="undefined" && Boolean(
  import.meta.env.VITE_EXPLORE_FREQUENCY_REPORT_PREVIEW==="1" && isSupabaseStudyMode() &&
    window.location.protocol==="https:" &&
    /^(?:deploy-preview-[0-9]+|[a-f0-9]{24})--ecofocus-explore\.netlify\.app$/.test(window.location.hostname)
);
export const isFrequencyReportMode=()=>isLocalFrequencyReportMode() || isProtectedReportPreview();

export type FrequencyReportView={report:Definition;fieldLabel:string;summary:StudyFrequency};
export function validDefinition(value:unknown, studyId:string):value is Definition {
  const v=value as Partial<Definition>|null;
  return !!v && typeof v==="object" && Object.keys(v).length===4 && typeof v.id==="string" && uuid.test(v.id) &&
    v.studyId===studyId && Number.isSafeInteger(v.fieldIndex) && Number(v.fieldIndex)>=0 && Number(v.fieldIndex)<5000 &&
    typeof v.fieldId==="string" && !!v.fieldId.trim() && bytes(v.fieldId)<=256;
}
export function validFrequencyView(value:unknown, expected:Definition):value is FrequencyReportView {
  const v=value as FrequencyReportView|null;
  if(!v || !validDefinition(v.report,expected.studyId) || v.report.id!==expected.id ||
     v.report.fieldIndex!==expected.fieldIndex || v.report.fieldId!==expected.fieldId ||
     typeof v.fieldLabel!=="string" || !v.fieldLabel.trim() || bytes(v.fieldLabel)>256 || !v.summary) return false;
  const {total,answered,blank,distribution:d}=v.summary;
  if(![total,answered,blank].every(x=>Number.isSafeInteger(x)&&x>=0) || total<1 || total>50000 ||
     total!==answered+blank || !d || d.available!==true || !Array.isArray(d.entries) || d.entries.length>10 ||
     !Number.isSafeInteger(d.other) || d.other<0) return false;
  return d.entries.every(e=>!!e && e.kind==="category" && typeof e.label==="string" && !!e.label.trim() &&
    bytes(e.label)<=256 && Number.isSafeInteger(e.count) && e.count>0) &&
    new Set(d.entries.map(e=>e.label)).size===d.entries.length &&
    d.entries.reduce((sum,e)=>sum+e.count,0)+d.other===answered;
}

export async function frequencyReportRequest(owner:SessionIdentity, query:string, signal:AbortSignal, body?:Definition) {
  const current=()=>sameIdentity(owner,activeIdentity())&&!signal.aborted;
  if(!isFrequencyReportMode() || !current()) throw Error("Report preview is unavailable.");
  const token=await injectedSessionAdapter()?.getAccessToken?.();
  if(!token || token.length>8192 || !current()) throw Error("The account session changed.");
  const response=await fetch(endpoint+query,{signal,method:body?"POST":"GET",redirect:"error",cache:"no-store",
    headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  if(!current()) throw Error("The account session changed.");
  return response;
}
