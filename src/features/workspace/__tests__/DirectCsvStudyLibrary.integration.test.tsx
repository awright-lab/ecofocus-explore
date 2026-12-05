// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {Blob as NodeBlob,File} from 'node:buffer';
import {webcrypto,randomUUID} from 'node:crypto';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import { LocalCsvImportDialog } from '../LocalCsvImportDialog';
import { ServerStudyLibrary } from '../../serverStudyLibrary/ServerStudyLibrary';
import { saveServerStudy } from '../../serverStudyLibrary/serverStudyLibrary';
const flags=vi.hoisted(()=>({preview:false, ownerRevision:'fixture'}));
const smallCsvText='brand,note\nAlpha,first\nAlpha,second\n"Beta, Inc",third\n,not answered\n';
vi.mock('../../sessionAdapter/DirectCsvPreviewPanel',async get=>{
  const actual=await get<typeof import('../../sessionAdapter/DirectCsvPreviewPanel')>();
  return {...actual,isDirectCsvPreviewMode:()=>flags.preview};
});
vi.mock('../../sessionAdapter/sessionAdapter',async get=>{
  const actual=await get<typeof import('../../sessionAdapter/sessionAdapter')>();
  const owner={issuer:'https://abcdefghijklmnopqrst.supabase.co/auth/v1',subject:'efabfb99-a2bc-4657-a269-73a0b56172ac',revision:'fixture'};
  return {...actual,isServerStudyLibraryMode:()=>true,activeIdentity:()=>({...owner,revision:flags.ownerRevision}),injectedSessionAdapter:()=>({getAccessToken:async()=>'fixture-token'})};
});
vi.mock('../../data/localCsvImportJob',()=>({runLocalCsvImport:vi.fn(async()=>{
  const {importDatasetBuffer}=await import('../../data/datasetImportModel');
  const {dataset}=await importDatasetBuffer(new TextEncoder().encode(smallCsvText).buffer,'small.csv');
  if(!dataset)throw Error('Invalid small fixture');return dataset;
}),runLocalSavImport:vi.fn()}));
let node:HTMLDivElement,root:Root;
beforeEach(()=>{flags.preview=false;flags.ownerRevision='fixture';vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('crypto',{subtle:webcrypto.subtle,randomUUID});node=document.createElement('div');document.body.append(node);root=createRoot(node);});
afterEach(async()=>{await act(async()=>root.unmount());node.remove();vi.unstubAllGlobals();});
async function choose(file:File) {
  await act(async()=>{const input=document.querySelector('input[type=file]')!;Object.defineProperty(input,'files',{value:[file]});input.dispatchEvent(new Event('change',{bubbles:true}));});
}
async function press(label:string) {await act(async()=>{const button=Array.from(document.querySelectorAll('button')).find(x=>x.textContent===label);if(!button)throw Error('Missing '+label);button.click();});}
async function until(check:()=>boolean) {await vi.waitFor(async()=>{await act(async()=>{await new Promise<void>(r=>setTimeout(r,10));});expect(check()).toBe(true);});}
const big=()=>new File(['score\n'+'12345\n'.repeat(11000)],'scores.csv');
test('without the preview flag, the normal import still caps at 64 KiB and makes no upload',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  await act(async()=>root.render(<LocalCsvImportDialog serverMode onClose={()=>{}} onAdd={async()=>true}/>));
  await choose(big());
  expect(document.querySelector('[role=alert]')?.textContent).toContain('at most 64 KiB');
  expect(document.querySelector('[aria-label="Resume-ready CSV"]')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
test('preview flag preserves the existing small CSV parser and save callback',async()=>{
  flags.preview=true;const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const add=vi.fn(async()=>true);
  await act(async()=>root.render(<LocalCsvImportDialog serverMode onClose={()=>{}} onAdd={add}/>));
  await choose(new File([smallCsvText],'small.csv'));
  await until(()=>document.body.textContent!.includes('small'));
  await press('Save study');
  expect(add).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});
test('one CSV chooser routes a larger file into resume-ready save and the same library lists and reopens it',async()=>{
  flags.preview=true;
  const sourceBytes=10485760, header='score,note\n', row='12345,'+'x'.repeat(1015)+'\n';
  const fullRows=Math.floor((sourceBytes-header.length-10)/row.length);
  const tail='99999,'+'z'.repeat(sourceBytes-header.length-fullRows*row.length-7)+'\n';
  const file=new File([header,row.repeat(fullRows),tail],'scores.csv');
  expect(file.size).toBe(sourceBytes);
  const chunkBytes=6*1024*1024;let serverOffset=0,firstChunkStored=false;
  const resumedAt:number[]=[],headOffsets:number[]=[];
  const created=vi.fn();const legacy=vi.fn(async()=>true);
  let savedId='';
  const smallId='8e7341e4-e288-4f53-911d-ab308db6763d';
  let small: Parameters<typeof saveServerStudy>[0] | undefined;
  const smallCsv=new File([smallCsvText],'small.csv');
  const storage='https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/upload/resumable';
  const handler=vi.fn(async(input:RequestInfo|URL,options?:RequestInit)=>{
    const url=String(input);
    const legacyEndpoint='/.netlify/functions/owned-studies';
    if(url===legacyEndpoint && options?.method==='POST'){
      const payload=JSON.parse(String(options.body));
      expect(payload.fileName).toBe(smallCsv.name);
      expect(atob(payload.contentBase64)).toBe(smallCsvText);
      expect(payload.saveRequestKey).toBe(new Headers(options.headers).get('Idempotency-Key'));
      expect(payload.study.dataset.rowCount).toBe(4);
      small=payload.study.dataset;
      return Response.json({id:smallId});
    }
    if(url.startsWith(legacyEndpoint+'?list=1&'))return Response.json({studies:small?[{id:smallId,title:small.title}]:[],nextCursor:null});
    if(url===legacyEndpoint+'?id='+smallId && small)return Response.json({id:smallId,study:{dataset:small}});
    if(url===storage)return new Response(null,{status:201,headers:{Location:storage+'/fixture1234'}});
    if(url.startsWith(storage+'/')&&options?.method==='HEAD'){
      headOffsets.push(serverOffset);
      return new Response(null,{status:200,headers:{'Upload-Offset':String(serverOffset),'Upload-Length':String(file.size)}});
    }
    if(url.startsWith(storage+'/')&&options?.method==='PATCH'){
      const offset=Number(new Headers(options.headers).get('Upload-Offset'));
      expect(offset).toBe(serverOffset);resumedAt.push(offset);
      const payload=options.body as NodeBlob;
      expect(payload.size).toBe(Math.min(chunkBytes,file.size-serverOffset));
      serverOffset+=payload.size;
      if(offset===0){
        firstChunkStored=true;
        await new Promise<void>((_,reject)=>options.signal!.addEventListener('abort',()=>reject(options.signal!.reason),{once:true}));
      }
      return new Response(null,{status:204,headers:{'Upload-Offset':String(serverOffset)}});
    }
    if(url==='/.netlify/functions/direct-csv'){
      const m=JSON.parse(String(options?.body));
      expect(Object.keys(m).sort()).toEqual(['fileSize','importId','title']);
      expect(m.fileSize).toBe(file.size);savedId=m.importId;return Response.json({id:savedId});
    }
    if(url.endsWith('?list=1'))return Response.json({studies:[{id:savedId,title:'scores',row_count:11000}]});
    if(url.endsWith('?id='+savedId+'&page=0'))return Response.json({id:savedId,title:'scores',row_count:11000,header:['score'],rows:[['12345']],width:1,page:0,page_count:110});
    throw new Error('unexpected fixture fetch');
  });
  vi.stubGlobal('fetch',handler);
  await act(async()=>root.render(<LocalCsvImportDialog serverMode onClose={()=>{}} onAdd={legacy} onSaveDirectCsv={created}/>));
  await choose(file);
  expect(document.querySelectorAll('input[type=file]')).toHaveLength(0);
  expect(document.querySelector('[aria-label="Resume-ready CSV"]')).not.toBeNull();
  expect(handler).not.toHaveBeenCalled();
  await press('Upload and save study');
  await until(()=>firstChunkStored);
  await press('Pause current request');
  await until(()=>document.body.textContent!.includes('Paused.'));
  expect(savedId).toBe('');
  await press('Resume or retry save');
  await until(()=>document.body.textContent!.includes('The study was saved to your study library.'));
  expect(headOffsets).toEqual([0,chunkBytes]);
  expect(resumedAt).toEqual([0,chunkBytes]);
  expect(legacy).not.toHaveBeenCalled();expect(created).toHaveBeenCalledOnce();
  await act(async()=>root.render(<ServerStudyLibrary refresh={1}/>));
  await until(()=>node.textContent!.includes('Open scores'));
  expect(node.querySelector('[aria-label="Find saved studies"]')).toBeTruthy();
  await press('Open scores');
  await until(()=>node.querySelector('table')?.textContent?.includes('12345')??false);
  expect(node.textContent).toContain('11,000 rows. Page 1 of 110.');
  expect(node.textContent).not.toMatch(/Save frequency report|Download frequency CSV/);
  expect(handler.mock.calls.some(([route])=>String(route).includes('alpha-frequency-report'))).toBe(false);

  // Use the real small-file save client, then mount a fresh library that lists
  // and reopens both studies without replacing the legacy endpoint.
  await act(async()=>root.render(<LocalCsvImportDialog serverMode onClose={()=>{}}
    onAdd={async(dataset,source,key)=>{
      if(!source || !key) throw Error('Original CSV and save key are required');
      await saveServerStudy(dataset,source,key);return true;
    }}/>) );
  await choose(smallCsv);
  await until(()=>document.body.textContent!.includes('small'));
  expect(node.querySelector('[aria-label="Resume-ready CSV"]')).toBeNull();
  await press('Save study');
  await until(()=>small!==undefined);
  const openSmall='Open '+small!.title;
  await act(async()=>root.render(<ServerStudyLibrary refresh={2}/>));
  await until(()=>node.textContent!.includes(openSmall)&&node.textContent!.includes('Open scores'));
  await press(openSmall);
  await until(()=>node.querySelector('[aria-label="Opened study"]')?.textContent?.includes('Beta, Inc')??false);
  const results=node.querySelector('[aria-label="Study frequency analysis"]')!;
  const select=results.querySelector('select')!;
  await act(async()=>{select.value='0';select.dispatchEvent(new Event('change',{bubbles:true}));});
  const rows=Array.from(results.querySelectorAll('tbody tr'),row=>Array.from(row.children,cell=>cell.textContent));
  expect(rows).toEqual([['Alpha','2','66.7%'],['Beta, Inc','1','33.3%'],['Blank responses','1','Not included']]);
  expect(Array.from(results.querySelectorAll('.frequency-chart-label'),element=>element.textContent)).toEqual(['Alpha','Beta, Inc']);
  const downloads:NodeBlob[]=[];
  const nativeURL=URL;
  const proxy=class extends nativeURL {
    static createObjectURL(blob:unknown) { if (!(blob instanceof NodeBlob)) throw Error('Expected synthetic CSV blob'); downloads.push(blob); return 'blob:local-test'; }
    static revokeObjectURL() { /* no object URL was created */ }
  };
  vi.stubGlobal('Blob',NodeBlob);vi.stubGlobal('URL',proxy);
  const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  try {
    await press('Download frequency CSV');
    expect(click).toHaveBeenCalledOnce();
    expect(await downloads[0].text()).toContain('"Beta, Inc",1,3,1,33.3');
    flags.ownerRevision='switched-fixture';
    await press('Download frequency CSV');
    expect(click).toHaveBeenCalledOnce();
    flags.ownerRevision='fixture';
  } finally { click.mockRestore(); }
  expect(node.textContent).not.toContain('Study service unavailable');
  await press('Open scores');
  await until(()=>node.querySelector('table[aria-label="scores"]')?.textContent?.includes('12345')??false);
});
