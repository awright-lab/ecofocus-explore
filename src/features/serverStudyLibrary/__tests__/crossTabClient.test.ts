// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionIdentity, SessionAdapter } from '../../sessionAdapter/sessionAdapter';
const identity:SessionIdentity={issuer:'synthetic',subject:'a',revision:'1'};
const adapter:SessionAdapter={getSnapshot:()=>identity,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{},getAccessToken:async()=>'synthetic'};
beforeEach(()=>{vi.resetModules();window.__EXPLORE_LOCAL_SESSION_ADAPTER__=adapter;});
afterEach(()=>{delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__;vi.unstubAllGlobals();});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER!=='1'||process.env.VITE_SERVER_STUDY_LIBRARY!=='1'||process.env.VITE_RESUMABLE_LOCAL!=='1')('accepts exact bounded matrices and rejects incomplete or malformed summaries',async()=>{
 const session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity(identity);
 const {crossTabServerStudy}=await import('../serverStudyLibrary');
 const value={id:'synthetic',rowColumn:0,columnColumn:1,total:5,valid:3,missing:2,crosstab:{status:'available',rows:['A','B'],columns:['X','Y'],counts:[[2,0],[0,1]]}};
 const fetchSpy=vi.fn().mockResolvedValue({ok:true,json:async()=>value});vi.stubGlobal('fetch',fetchSpy);
 expect(await crossTabServerStudy('synthetic',0,1,5)).toEqual(value);expect(fetchSpy.mock.calls[0][0]).toContain('crosstab=1&row=0&column=1');
 value.crosstab.counts[0][0]=1;
 await expect(crossTabServerStudy('synthetic',0,1,5)).rejects.toThrow('Invalid cross-tab response');
 await expect(crossTabServerStudy('synthetic',0,0,5)).rejects.toThrow('Invalid cross-tab request');
});
