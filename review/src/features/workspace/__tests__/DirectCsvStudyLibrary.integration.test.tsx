// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {File} from 'node:buffer';
import {webcrypto,randomUUID} from 'node:crypto';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import { LocalCsvImportDialog } from '../LocalCsvImportDialog';
import { ServerStudyLibrary } from '../../serverStudyLibrary/ServerStudyLibrary';
const flags=vi.hoisted(()=>({preview:false}));
vi.mock('../../sessionAdapter/DirectCsvPreviewPanel',async get=>{
  const actual=await get<typeof import('../../sessionAdapter/DirectCsvPreviewPanel')>();
  return {...actual,isDirectCsvPreviewMode:()=>flags.preview};
});
vi.mock('../../sessionAdapter/sessionAdapter',async get=>{
  const actual=await get<typeof import('../../sessionAdapter/sessionAdapter')>();
  const owner={issuer:'https://abcdefghijklmnopqrst.supabase.co/auth/v1',subject:'efabfb99-a2bc-4657-a269-73a0b56172ac',revision:'fixture'};
  return {...actual,activeIdentity:()=>owner,injectedSessionAdapter:()=>({getAccessToken:async()=>'fixture-token'})};
});
vi.mock('../../serverStudyLibrary/StudyLibraryDiscovery',()=>({StudyLibraryDiscovery:()=> <p>Existing saved studies</p>}));
vi.mock('../../data/localCsvImportJob',()=>({runLocalCsvImport:vi.fn(async()=>{
  const {importDatasetBuffer}=await import('../../data/datasetImportModel');
  const {dataset}=await importDatasetBuffer(new TextEncoder().encode('score\n8\n').buffer,'small.csv');
  if(!dataset)throw Error('Invalid small fixture');return dataset;
}),runLocalSavImport:vi.fn()}));
let node:HTMLDivElement,root:Root;
beforeEach(()=>{flags.preview=false;vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('crypto',{subtle:webcrypto.subtle,randomUUID});node=document.createElement('div');document.body.append(node);root=createRoot(node);});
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
  await choose(new File(['score\n8\n'],'small.csv'));
  await until(()=>document.body.textContent!.includes('small'));
  await press('Save study');
  expect(add).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});
test('one CSV chooser routes a larger file into resume-ready save and the same library lists and reopens it',async()=>{
  flags.preview=true;const file=big();
  const created=vi.fn();const legacy=vi.fn(async()=>true);
  let savedId='';
  const storage='https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/upload/resumable';
  const handler=vi.fn(async(input:RequestInfo|URL,options?:RequestInit)=>{
    const url=String(input);
    if(url===storage)return new Response(null,{status:201,headers:{Location:storage+'/fixture1234'}});
    if(url.startsWith(storage+'/')&&options?.method==='HEAD')return new Response(null,{status:200,headers:{'Upload-Offset':'0','Upload-Length':String(file.size)}});
    if(url.startsWith(storage+'/')&&options?.method==='PATCH')return new Response(null,{status:204,headers:{'Upload-Offset':String(file.size)}});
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
  await until(()=>document.body.textContent!.includes('The study was saved to your study library.'));
  expect(legacy).not.toHaveBeenCalled();expect(created).toHaveBeenCalledOnce();
  await act(async()=>root.render(<ServerStudyLibrary refresh={1}/>));
  await until(()=>node.textContent!.includes('Open scores'));
  expect(node.textContent).toContain('Existing saved studies');
  await press('Open scores');
  await until(()=>node.querySelector('table')?.textContent?.includes('12345')??false);
  expect(node.textContent).toContain('11,000 rows. Page 1 of 110.');
});
