// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import type { SessionAdapter, SessionIdentity } from '../../sessionAdapter/sessionAdapter';
const id='c7e7e399-2788-40d7-87e6-cf0fd1682222', study='c7e7e399-2788-40d7-87e6-cf0fd1683333';
const a:SessionIdentity={issuer:'synthetic',subject:'owner-a',revision:'1'};
let current:SessionIdentity|null;
const adapter:SessionAdapter={getSnapshot:()=>current,subscribe:()=>()=>{},signIn:async()=>{},signOut:async()=>{},getAccessToken:async()=>'synthetic-token'};
beforeEach(()=>{sessionStorage.clear();vi.resetModules();current=a;window.__EXPLORE_LOCAL_SESSION_ADAPTER__=adapter;});
afterEach(()=>{sessionStorage.clear();vi.unstubAllGlobals();vi.useRealTimers();delete window.__EXPLORE_LOCAL_SESSION_ADAPTER__;});
it('stores only bounded opaque expiring account-bound metadata and clears on a different owner',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-01-01'));
 const p=await import('../pendingBatchedUpload');await p.rememberBatchedUpload(id,a);
 const stored=sessionStorage.getItem('ecofocus:pending-batched-upload')!;
 expect(stored).toMatch(/^\d{13}:[0-9a-f-]{36}:[0-9a-f]{32}:[0-9a-f]{64}$/i);
 expect(stored).not.toContain('owner-a');await p.verifyBatchedUploadOwner({...a,revision:'new'});expect(p.pendingBatchedUpload()).toBe(id);
 await p.verifyBatchedUploadOwner({...a,subject:'owner-b'});expect(p.pendingBatchedUpload()).toBeNull();
 await p.rememberBatchedUpload(id,a);vi.advanceTimersByTime(24*60*60*1000);expect(p.pendingBatchedUpload()).toBeNull();
 sessionStorage.setItem('ecofocus:local-resumable-upload',id);expect(p.pendingBatchedUpload()).toBeNull();expect(sessionStorage.getItem('ecofocus:local-resumable-upload')).toBeNull();
});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER!=='1'||process.env.VITE_SERVER_STUDY_LIBRARY!=='1'||process.env.VITE_RESUMABLE_LOCAL!=='1')('after reload rejects changed file without uploading and resumes only confirmed chunks of the same file',async()=>{
 const bytes=new Uint8Array(65537).fill(65);const makeFile=(input:Uint8Array)=>({name:'synthetic.csv',size:input.length,slice:(start:number,end:number)=>({arrayBuffer:async()=>input.slice(start,end).buffer})}) as unknown as File;
 const source=makeFile(bytes);const manifest:string[]=[];for(let start=0;start<bytes.length;start+=16384){const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.slice(start,start+16384)));manifest.push(Array.from(hash,x=>x.toString(16).padStart(2,'0')).join(''));}
 const requests:{action:string;position?:number}[]=[];let interrupted=false;
 const fetchSpy=vi.fn(async (_url:string, options:{body:string})=>{
  const body=JSON.parse(options.body);requests.push(body);
  if(body.action==='start')return {ok:true,json:async()=>({id,received:0})};
  if(body.action==='status')return {ok:true,json:async()=>({name:'synthetic.csv',size:bytes.length,received:16384,manifest})};
  if(body.action==='chunk'){if(body.position===16384&&!interrupted){interrupted=true;return {ok:false,status:503,json:async()=>({error:'Synthetic interrupted upload'})};}return {ok:true,json:async()=>({received:body.position+Math.min(16384,bytes.length-body.position)})};}
  if(body.action==='finalize')return {ok:true,json:async()=>({id:study})};throw Error('Unexpected request');
 });vi.stubGlobal('fetch',fetchSpy);
 let session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity(a);let service=await import('../serverStudyLibrary');
 await expect(service.saveResumableLocal(source)).rejects.toThrow('Synthetic interrupted upload');
 expect((await import('../pendingBatchedUpload')).pendingBatchedUpload()).toBe(id);
 vi.resetModules();session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity({...a,revision:'2'});current={...a,revision:'2'};service=await import('../serverStudyLibrary');
 const requestCount=requests.length;
 const changed=bytes.slice();changed[changed.length-1]=66;
 await expect(service.saveResumableLocal(makeFile(changed))).rejects.toThrow('does not match');expect(requests.slice(requestCount).map(x=>x.action)).toEqual(['status']);
 const before=requests.length;await expect(service.saveResumableLocal(source)).resolves.toBe(study);
 const resumed=requests.slice(before);expect(resumed[0].action).toBe('status');expect(resumed.filter(x=>x.action==='chunk').map(x=>x.position)).toEqual([16384,32768,49152,65536]);expect(resumed.at(-1)?.action).toBe('finalize');
 expect((await import('../pendingBatchedUpload')).pendingBatchedUpload()).toBeNull();expect((await import('../batchedFinalizeRecovery')).pendingBatchedFinalize()).toBeNull();
});
it.skipIf(process.env.VITE_STAGING_SESSION_ADAPTER!=='1'||process.env.VITE_SERVER_STUDY_LIBRARY!=='1'||process.env.VITE_RESUMABLE_LOCAL!=='1')('does not send an upload request when the account changes while a token is pending',async()=>{
 const session=await import('../../sessionAdapter/sessionAdapter');session.bindIdentity(a);
 const pending=await import('../pendingBatchedUpload');await pending.rememberBatchedUpload(id,a);
 let release!:(token:string)=>void;
 window.__EXPLORE_LOCAL_SESSION_ADAPTER__={...adapter,getAccessToken:()=>new Promise(resolve=>{release=resolve;})};
 const service=await import('../serverStudyLibrary');const fetchSpy=vi.fn();vi.stubGlobal('fetch',fetchSpy);
 const bytes=new Uint8Array(65537).fill(65);const file={name:'synthetic.csv',size:bytes.length,slice:(start:number,end:number)=>({arrayBuffer:async()=>bytes.slice(start,end).buffer})} as unknown as File;
 const result=service.saveResumableLocal(file);await vi.waitFor(()=>expect(release).toBeDefined());current={...a,subject:'b'};release('synthetic-token');
 await expect(result).rejects.toThrow('account session changed');expect(fetchSpy).not.toHaveBeenCalled();
});
