// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://deploy-preview-25--ecofocus-explore.netlify.app/"}
import {afterEach,expect,it,vi} from "vitest";
import {frequencyReportRequest,isFrequencyReportMode} from "../localFrequencyReports";

const state=vi.hoisted(()=>({
  owner:{issuer:"https://synthetic.example.invalid/auth/v1",subject:"synthetic-user",revision:"first"},
  getToken:vi.fn(async()=>"synthetic-no-network-token"),
  studyMode:false,
}));
vi.mock("../../sessionAdapter/sessionAdapter",async load=>{
  const real=await load<typeof import("../../sessionAdapter/sessionAdapter")>();
  return {...real,activeIdentity:()=>state.owner,injectedSessionAdapter:()=>({getAccessToken:state.getToken}),
    isSupabaseStudyMode:()=>state.studyMode};
});
afterEach(()=>{state.studyMode=false;state.owner={...state.owner,revision:"first"};vi.unstubAllEnvs();vi.unstubAllGlobals();vi.clearAllMocks();});

it("requires both preview flags and does not fetch when reports are disabled",async()=>{
  state.studyMode=true;
  vi.stubEnv("VITE_EXPLORE_FREQUENCY_REPORT_PREVIEW","");
  const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  expect(isFrequencyReportMode()).toBe(false);
  await expect(frequencyReportRequest(state.owner,"",new AbortController().signal)).rejects.toThrow("unavailable");
  expect(state.getToken).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv("VITE_EXPLORE_FREQUENCY_REPORT_PREVIEW","1");
  state.studyMode=false;expect(isFrequencyReportMode()).toBe(false);
  state.studyMode=true;expect(isFrequencyReportMode()).toBe(true);
});

it("uses the same-origin route, disallows redirects, and ignores results from a superseded session",async()=>{
  vi.stubEnv("VITE_EXPLORE_FREQUENCY_REPORT_PREVIEW","1");state.studyMode=true;
  const fetcher=vi.fn(async()=>{
    state.owner={...state.owner,revision:"second"};
    return new Response(null,{status:200});
  });
  vi.stubGlobal("fetch",fetcher);
  await expect(frequencyReportRequest(state.owner,"?study=synthetic",new AbortController().signal)).rejects.toThrow("session changed");
  expect(fetcher).toHaveBeenCalledExactlyOnceWith("/.netlify/functions/alpha-frequency-report?study=synthetic",expect.objectContaining({
    redirect:"error",cache:"no-store",headers:{Authorization:"Bearer synthetic-no-network-token"}
  }));
});
