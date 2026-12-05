import { readCsvRows } from '../../../shared/durableCsv/readCsvRows';
import { quotedJsonLength } from '../../../shared/jsonSizeBudget';
import { normalizeMatrix } from './datasetImportModel';
import { localCsvLimits } from './localCsvImportProtocol';

export const resumablePreviewChunkBytes = 16 * 1024;
export const resumablePreviewMaxRows = 20;
export const resumablePreviewMaxBytes = 64 * 1024;
export type ResumableCsvPreview = { kind:'resumable-preview'; title:string; rowCount:number; headers:string[]; sampleRows:string[][] };

/** Validate the whole file twice while retaining only a bounded prefix sample. */
export async function createResumableCsvPreview(file:Blob, name:string):Promise<ResumableCsvPreview> {
 if (!name.toLowerCase().endsWith('.csv') || !name.slice(0,-4).trim() || name.length>200 || file.size<=64*1024 || file.size>512*1024) throw new Error('Choose a CSV over 64 KiB and up to 512 KiB.');
 async function* chunks() {
  for(let offset=0;offset<file.size;offset+=resumablePreviewChunkBytes) {
   const part=new Uint8Array(await file.slice(offset,offset+resumablePreviewChunkBytes).arrayBuffer());
   if(part.length!==Math.min(resumablePreviewChunkBytes,file.size-offset) || part.includes(0)) throw new Error('CSV text could not be decoded safely. Export the source file as UTF-8 CSV.');
   yield part;
  }
 }
 const limits={maxChunkBytes:resumablePreviewChunkBytes,maxFieldChars:localCsvLimits.maxValueChars,maxColumns:localCsvLimits.maxFields,maxRows:localCsvLimits.maxRows+1};
 let header:string[]|undefined, width=0, count=0;
 for await(const row of readCsvRows(chunks(),limits)) {
  if(!header) header=row; else count++;
  width=Math.max(width,row.length);
  if(count>localCsvLimits.maxRows || count>Math.floor(localCsvLimits.maxCells/width)) throw new Error('This study exceeds the local import row, field or cell budget. No partial study was imported.');
 }
 if(!header || !count) throw new Error('CSV import needs a header row and at least one data row.');
 const normalized=normalizeMatrix([header,Array(width).fill('')]);
 if(!normalized) throw new Error('Invalid CSV.');
 const maximum=localCsvLimits.maxExpandedRowJsonChars!;
 const base=2+Math.max(0,width-1)+normalized.headers.reduce((sum,h)=>sum+quotedJsonLength(h,maximum)+1,0);
 let expanded=2+Math.max(0,count-1), seen=0, sampleBytes=2, sampling=true;
 const sampleRows:string[][]=[], encoder=new TextEncoder();
 for await(const row of readCsvRows(chunks(),limits)) {
  if(seen++===0) continue;
  expanded+=base;
  for(let column=0;column<width;column++) expanded+=quotedJsonLength(row[column] ?? '',maximum-expanded);
  if(expanded>maximum) throw new Error('Expanded study rows exceed the local import limit.');
  // Both byte limits use the same compact JSON encoding as server batches.
  const bytes=encoder.encode(JSON.stringify(row)).byteLength;
  if(bytes+2>256*1024) throw new Error('CSV row exceeds the server batch limit.');
  if(sampling && sampleRows.length<resumablePreviewMaxRows && sampleBytes+bytes+1<=resumablePreviewMaxBytes) {
   sampleRows.push(row); sampleBytes+=bytes+1;
  } else sampling=false;
 }
 if(seen!==count+1) throw new Error('CSV changed during preview.');
 return {kind:'resumable-preview',title:name.replace(/\.[^.]+$/,''),rowCount:count,headers:normalized.headers,sampleRows};
}
