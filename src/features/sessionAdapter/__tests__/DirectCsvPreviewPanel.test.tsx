// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {File} from 'node:buffer';
import {webcrypto,randomUUID} from 'node:crypto';
import {expect,it,vi} from 'vitest';
import {DirectCsvPreviewPanel,isDirectCsvPreviewMode} from '../DirectCsvPreviewPanel';

vi.mock('../sessionAdapter',()=>{
  const owner={issuer:'https://abcdefghijklmnopqrst.supabase.co/auth/v1',subject:'efabfb99-a2bc-4657-a269-73a0b56172ac',revision:'local-ui-fixture'};
  return {
    activeIdentity:()=>owner,
    injectedSessionAdapter:()=>({getAccessToken:async()=>'fixture-token'}),
    sameIdentity:(a:unknown,b:unknown)=>a===b,
  };
});
it('keeps the UI off by default and resumes a lost acknowledgement before saving metadata',async()=>{
  expect(isDirectCsvPreviewMode()).toBe(false);
  const control=vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('crypto',{subtle:webcrypto.subtle,randomUUID});
  const rootElement=document.createElement('div');document.body.append(rootElement);
  const root=createRoot(rootElement);
  const csv=new File(['brand,value\nCafé,Yes\n'],'example.csv');
  let received=0, patches=0, id='',saved=false;
  const storage='https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/upload/resumable';
  const fetcher=vi.fn(async(input:RequestInfo|URL,request?:RequestInit)=>{
    const url=String(input), h=new Headers(request?.headers);
    expect(h.get('Authorization')).toBe('Bearer fixture-token');
    if(url===storage&&request?.method==='POST'){
      expect(request.body).toBeUndefined();
      return new Response(null,{status:201,headers:{Location:storage+'/localfixture123'}});
    }
    if(url.startsWith(storage+'/')&&request?.method==='HEAD')return new Response(null,{status:200,headers:{'Upload-Length':String(csv.size),'Upload-Offset':String(received)}});
    if(url.startsWith(storage+'/')&&request?.method==='PATCH'){patches++;received=csv.size;throw new Error('Fixture interrupted after commit');}
    if(url==='/.netlify/functions/direct-csv'&&request?.method==='POST'){
      const value=JSON.parse(String(request.body));
      expect(Object.keys(value).sort()).toEqual(['fileSize','importId','title']);
      expect(value.fileSize).toBe(csv.size);id=value.importId;saved=true;
      return Response.json({id});
    }
    if(url.endsWith('?list=1'))return Response.json({studies:saved?[{id,title:'example',row_count:1}]:[]});
    if(url.endsWith('?id='+id+'&page=0'))return Response.json({id,title:'example',row_count:1,header:['brand','value'],rows:[['Café','Yes']],width:2,page:0,page_count:1});
    throw new Error('Unexpected fixture request');
  });
  vi.stubGlobal('fetch',fetcher);
  const click=async(label:string)=>act(async()=>{
    const btn=Array.from(rootElement.querySelectorAll('button')).find(b=>b.textContent===label);
    if(!btn)throw Error('Missing '+label);btn.click();
  });
  try{
    await act(async()=>root.render(<DirectCsvPreviewPanel/>));
    await act(async()=>{const input=rootElement.querySelector('input[type=file]')!;Object.defineProperty(input,'files',{value:[csv]});input.dispatchEvent(new Event('change',{bubbles:true}));});
    await click('Upload and save study');
    await vi.waitFor(async()=>{await act(async()=>{await new Promise<void>(r=>setTimeout(r,10));});expect(rootElement.querySelector('[role=alert]')?.textContent).toContain('did not finish');});
    expect(saved).toBe(false);
    await click('Resume or retry save');
    await vi.waitFor(async()=>{await act(async()=>{await new Promise<void>(r=>setTimeout(r,10));});expect(rootElement.querySelector('table')?.textContent).toContain('Café');});
    expect(patches).toBe(1);
    expect(rootElement.textContent).toContain('Study saved.');
  } finally {
    await act(async()=>root.unmount());rootElement.remove();control.unstubAllGlobals();
  }
});
