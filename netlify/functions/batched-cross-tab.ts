// Local opt-in only. The caller has already checked the study's owner and type.
// Rows/columns contain every distinct nonblank value occurring in a valid pair;
// counts is the exact rectangular matrix in UTF-8 byte order, including zeros.
// `valid` is the base for all pair counts; `missing` includes any pair where
// either cell is blank or absent. Nothing is sampled, truncated or grouped.
import { localCsvLimits } from '../../src/features/data/localCsvImportProtocol';

type Owner = { issuer: string; subject: string };
type Saved = { study: { rowCount: number; width?: number; header: string[] } };
export const crossTabLimits = { categoriesPerAxis: 12, cells: 144, labelUtf8Bytes: 256, responseUtf8Bytes: 16 * 1024 } as const;
type Reason = 'label_limit' | 'category_limit' | 'cell_limit' | 'response_limit' | 'processing_error';

// These queries are constant SQL; selected column indices are bound values.
// The caller must independently authorize the saved study before invoking this.
const widthSql = `select coalesce(max(jsonb_array_length(r.value)),0)::int as width
 from explore_study_private.resumable_study_batches b
 join explore_study_private.resumable_studies s on s.id=b.study_id
 cross join lateral jsonb_array_elements(b.rows) r(value)
 where s.id=$1 and s.owner_issuer=$2 and s.owner_subject=$3`;
const totalsSql = `select count(*)::int as total,
 count(*) filter (where coalesce(r.value ->> $4::int,'') <> '' and coalesce(r.value ->> $5::int,'') <> '')::int as valid,
 count(*) filter (where (r.value -> $4::int is not null and jsonb_typeof(r.value -> $4::int) <> 'string') or (r.value -> $5::int is not null and jsonb_typeof(r.value -> $5::int) <> 'string'))::int as invalid
 from explore_study_private.resumable_study_batches b
 join explore_study_private.resumable_studies s on s.id=b.study_id
 cross join lateral jsonb_array_elements(b.rows) r(value)
 where s.id=$1 and s.owner_issuer=$2 and s.owner_subject=$3`;
const batchSql = `select
 case when r.value -> $4::int is null then '' when jsonb_typeof(r.value -> $4::int)='string' then r.value ->> $4::int else null end as row_value,
 case when r.value -> $5::int is null then '' when jsonb_typeof(r.value -> $5::int)='string' then r.value ->> $5::int else null end as column_value
 from explore_study_private.resumable_study_batches b
 join explore_study_private.resumable_studies s on s.id=b.study_id
 cross join lateral jsonb_array_elements(b.rows) with ordinality r(value,ord)
 where s.id=$1 and s.owner_issuer=$2 and s.owner_subject=$3 and b.batch_number=$6 order by r.ord`;

export async function crossTabBatchedCsv(pool: any, owner: Owner, id: string, saved: Saved, rowColumn: number, columnColumn: number) {
 const scope = [id, owner.issuer, owner.subject];
 let width=saved.study.width;
 if (!Number.isSafeInteger(width)) {
  const result=await pool.query(widthSql,scope);
  width=Math.max(saved.study.header.length,result.rows[0].width);
 }
 if (!Number.isSafeInteger(width) || width! < 1 || width! > localCsvLimits.maxFields) throw new Error('Invalid saved width.');
 if (![rowColumn,columnColumn].every(index=>Number.isSafeInteger(index) && index>=0 && index<width!) || rowColumn===columnColumn) throw new RangeError('Invalid study columns.');
 const totals=await pool.query(totalsSql,[...scope,rowColumn,columnColumn]);
 const {total,valid,invalid}=totals.rows[0];
 if (!Number.isSafeInteger(total) || total!==saved.study.rowCount || !Number.isSafeInteger(valid) || valid<0 || valid>total || invalid!==0) throw new Error('Invalid saved study.');
 const base={id,rowColumn,columnColumn,total,valid,missing:total-valid};
 const unavailable=(reason:Reason)=>({...base,crosstab:{status:'unavailable' as const,reason}});
 const matrix=new Map<string,Map<string,number>>(), columns=new Set<string>();
 let scanned=0, paired=0;
 try {
  for(let batch=0;scanned<total;batch++) {
   const result=await pool.query(batchSql,[...scope,rowColumn,columnColumn,batch]);
   if(!result.rows.length || result.rows.length>100 || scanned+result.rows.length>total) return unavailable('processing_error');
   scanned+=result.rows.length;
   for(const item of result.rows) {
    const row=item.row_value, column=item.column_value;
    if(typeof row!=='string' || typeof column!=='string') return unavailable('processing_error');
    if(!row || !column) continue;
    paired++;
    if(Buffer.byteLength(row,'utf8')>crossTabLimits.labelUtf8Bytes || Buffer.byteLength(column,'utf8')>crossTabLimits.labelUtf8Bytes) return unavailable('label_limit');
    if(!matrix.has(row)) {
     if(matrix.size>=crossTabLimits.categoriesPerAxis) return unavailable('category_limit');
     matrix.set(row,new Map());
    }
    if(!columns.has(column)) {
     if(columns.size>=crossTabLimits.categoriesPerAxis) return unavailable('category_limit');
     columns.add(column);
    }
    if(matrix.size*columns.size>crossTabLimits.cells) return unavailable('cell_limit');
    const group=matrix.get(row)!; group.set(column,(group.get(column)??0)+1);
   }
  }
  if(paired!==valid) return unavailable('processing_error');
  const sort=(a:string,b:string)=>Buffer.compare(Buffer.from(a,'utf8'),Buffer.from(b,'utf8'));
  const rows=[...matrix.keys()].sort(sort), cols=[...columns].sort(sort);
  const counts=rows.map(row=>cols.map(column=>matrix.get(row)!.get(column)??0));
  const complete={...base,crosstab:{status:'available' as const,rows,columns:cols,counts}};
  if(Buffer.byteLength(JSON.stringify(complete),'utf8')>crossTabLimits.responseUtf8Bytes) return unavailable('response_limit');
  return complete;
 } catch { return unavailable('processing_error'); }
}
