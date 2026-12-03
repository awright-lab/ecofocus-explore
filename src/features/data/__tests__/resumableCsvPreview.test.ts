import { expect, it, vi } from 'vitest';
import { createResumableCsvPreview, resumablePreviewChunkBytes, resumablePreviewMaxBytes, resumablePreviewMaxRows } from '../resumableCsvPreview';

const rows=Array.from({length:1607},(_,i)=>`${i+1},Synthetic${i+1},${'x'.repeat(48)}`);
const source=(tail='')=>new File([`id,value,padding\n${rows.join('\n')}\n${tail}`],'synthetic.csv');

it('counts the complete file using bounded slices while retaining only the first sample',async()=>{
 const file=source(), slice=vi.spyOn(file,'slice');
 const whole=vi.spyOn(file,'arrayBuffer').mockImplementation(()=>{throw new Error('whole-file read');});
 const preview=await createResumableCsvPreview(file,file.name);
 expect(preview.rowCount).toBe(1607); expect(preview.headers).toEqual(['id','value','padding']);
 expect(preview.sampleRows).toHaveLength(resumablePreviewMaxRows);
 expect(preview.sampleRows[0][1]).toBe('Synthetic1'); expect(preview.sampleRows.at(-1)?.[1]).toBe('Synthetic20');
 expect(new TextEncoder().encode(JSON.stringify(preview.sampleRows)).length).toBeLessThanOrEqual(resumablePreviewMaxBytes);
 expect(whole).not.toHaveBeenCalled();
 expect(slice.mock.calls.length).toBe(2*Math.ceil(file.size/resumablePreviewChunkBytes));
 expect(slice.mock.calls.every(([start,end])=>Number(end)-Number(start)<=resumablePreviewChunkBytes)).toBe(true);
});

it('rejects a malformed late record instead of returning a partial preview',async()=>{
 const file=source('1608,"unterminated');
 await expect(createResumableCsvPreview(file,file.name)).rejects.toThrow('Invalid CSV');
});

it('limits the sample by bytes even when a row fits the server batch',async()=>{
 const file=new File([`value\n${'x'.repeat(70*1024)}\n`],'wide.csv');
 const result=await createResumableCsvPreview(file,file.name);
 expect(result.rowCount).toBe(1); expect(result.sampleRows).toEqual([]);
});

it('includes columns introduced after the sample without retaining later rows',async()=>{
 const file=source('1608,Last,pad,extra\n');
 const result=await createResumableCsvPreview(file,file.name);
 expect(result.rowCount).toBe(1608); expect(result.headers).toEqual(['id','value','padding','Column 4']);
 expect(result.sampleRows).toHaveLength(20);
});
