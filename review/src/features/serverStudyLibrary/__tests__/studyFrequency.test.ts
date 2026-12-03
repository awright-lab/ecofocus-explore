import { expect, test } from "vitest";
import type { ImportedDatasetField, ImportedDatasetRecord } from "../../../../shared/types/dashboard";
import { frequencyRows, studyFrequency, studyFrequencyCsv } from "../studyFrequency";
const field:ImportedDatasetField={id:"brand",label:"Brand",sourceColumn:"brand",type:"text",nonEmptyCount:0,distinctCount:0,sampleValues:[],modelingRole:"raw_variable",eligibleForFilter:true,eligibleForBanner:false,eligibleForSegment:false};
const sample=(rows: Array<Record<string,string>>):ImportedDatasetRecord=>({
  id:"sample",title:"Synthetic",sourceType:"local_file",fileName:"sample.csv",fileType:"csv",
  importedAt:"2026-12-03T00:00:00.000Z",rowCount:rows.length,fieldCount:1,
  fields:[field],rows,previewRows:[],modelingStatus:"initial_model",notes:[],
});
test("uses the full study, separates blanks, and gives deterministic top ten plus Other",()=>{
  const study=sample([...Array.from({length:12},(_,i)=>({brand:"C"+String(i).padStart(2,"0")})),{brand:"C11"}, {brand:"   "}, {}]);
  const summary=studyFrequency(study,0)!;
  expect(summary).toMatchObject({total:15,answered:13,blank:2,distribution:{available:true,other:2}});
  expect(frequencyRows(summary).map(row=>row.label)).toEqual(["C11","C00","C01","C02","C03","C04","C05","C06","C07","C08","Other (remaining responses)"]);
  expect(frequencyRows(summary).reduce((v,row)=>v+row.count,0)).toBe(13);
});
test("declines partial input and reports exact completeness without using an incomplete category ranking",()=>{
  const bad=sample([{brand:"x"}]);
  expect(studyFrequency({...bad,rowCount:2},0)).toBeNull();
  expect(studyFrequency(bad,1)).toBeNull();
  const oversized=studyFrequency(sample([{brand:"é".repeat(129)},{brand:"yes"},{}]),0)!;
  expect(oversized).toMatchObject({answered:2,blank:1,distribution:{available:false}});
  expect(studyFrequencyCsv(oversized,"Brand")).toBeNull();
  const many=studyFrequency(sample(Array.from({length:514},(_,i)=>({brand:i===513?" ":String(i)}))),0)!;
  expect(many).toMatchObject({answered:513,blank:1,distribution:{available:false}});
});
test("exports aggregate CSV only, quotes labels and neutralizes leading spreadsheet formulas",()=>{
  const study=sample([{brand:" =1+1"},{brand:'Café, "A"'},{brand:""}]);
  const csv=studyFrequencyCsv(studyFrequency(study,0)!,"@Brand")!;
  expect(csv).toContain('"\'@Brand",category,"\'=1+1",1,2,1,50.0');
  expect(csv).toContain('"Café, ""A""",1,2,1,50.0');
  expect(csv).toContain('blank,"Blank responses",1,2,1,');
  expect(studyFrequencyCsv(studyFrequency(sample([{}]),0)!,"Brand")).not.toMatch(/NaN|Infinity/);
});
