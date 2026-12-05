import { createHash } from 'node:crypto';

/** Opt-in, metadata-only keyset listing. The caller has authenticated the owner. */
type Owner = { issuer:string; subject:string };
type Options = { search?:string; cursor?:string; limit?:number; includeBatched:boolean; usePrivate:boolean };
type Pool = { query:(sql:string,args:unknown[])=>Promise<{rows:Array<{id:string;title:string;cursor_time:string;kind:string;collision:boolean}>}> };
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
export const studyPageLimits={defaultSize:50,maxSize:100,searchUtf8Bytes:128,cursorChars:512} as const;
export class InvalidStudyPage extends Error {}
function invalid():never { throw new InvalidStudyPage('Invalid study list request.'); }
function binding(owner:Owner,search:string,includeBatched:boolean,usePrivate:boolean) {
 return createHash('sha256').update(JSON.stringify([owner.issuer,owner.subject,search,includeBatched,usePrivate])).digest('base64url').slice(0,22);
}
type Cursor={v:number;t:string;i:string;k:string;b:string};
function decode(raw:string, expected:string):Cursor {
 if(raw.length>studyPageLimits.cursorChars || !/^[A-Za-z0-9_-]+$/.test(raw))return invalid();
 let parsed:unknown;
 try {const bytes=Buffer.from(raw,'base64url');if(bytes.toString('base64url')!==raw) return invalid();parsed=JSON.parse(bytes.toString('utf8'));} catch {return invalid();}
 if(!parsed || typeof parsed!=='object' || Array.isArray(parsed))return invalid();
 const c=parsed as Cursor;
 if(Object.keys(c).sort().join(',')!=='b,i,k,t,v' || c.v!==1 || typeof c.t!=='string' || !timestamp.test(c.t) || !Number.isFinite(Date.parse(c.t)) || new Date(c.t).toISOString().slice(0,19)!==c.t.slice(0,19) || typeof c.i!=='string' || !uuid.test(c.i) || (c.k!=='owned' && c.k!=='batched') || c.b!==expected) return invalid();
 return c;
}
export async function listSavedStudiesPage(pool:Pool,owner:Owner,options:Options) {
 if(typeof options.search!=='undefined' && typeof options.search!=='string') return invalid();
 if(options.search!==undefined && (Buffer.byteLength(options.search,'utf8')>studyPageLimits.searchUtf8Bytes || options.search.includes('\0')))return invalid();
 const search=options.search===undefined?'':options.search.trim();
 const limit=options.limit===undefined?studyPageLimits.defaultSize:options.limit;
 if(!Number.isSafeInteger(limit)||limit<1||limit>studyPageLimits.maxSize)return invalid();
 if(options.cursor!==undefined && (typeof options.cursor!=='string' || !options.cursor)) return invalid();
 const bound=binding(owner,search,options.includeBatched,options.usePrivate);
 const cursor=options.cursor ? decode(options.cursor,bound) : null;
 if(cursor?.k==='batched' && !options.includeBatched)return invalid();
 // Table names are selected from constants only; all user input is bound.
 const owned=options.usePrivate?'explore_study_private.owned_studies':'owned_studies';
 const batched=options.includeBatched?` union all select id,title,updated_at,'batched'::text as kind from explore_study_private.resumable_studies where owner_issuer=$1 and owner_subject=$2`:'';
 // Existing open-by-ID resolves the owned table first. If an ID collides
 // across sources, fail closed rather than show an item that opens another.
 const collision=options.includeBatched?`case when items.kind='owned' then exists(select 1 from explore_study_private.resumable_studies b where b.id=items.id and b.owner_issuer=$1 and b.owner_subject=$2) else exists(select 1 from ${owned} o where o.id=items.id and o.owner_issuer=$1 and o.owner_subject=$2) end`:'false';
 const sql=`with items as (select id,title,updated_at,'owned'::text as kind from ${owned} where owner_issuer=$1 and owner_subject=$2${batched})
 select id::text as id,left(title,201) as title,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_time,kind,${collision} as collision from items
 where ($3::text='' or strpos(lower(title),lower($3::text))>0)
 and ($4::timestamptz is null or (items.updated_at,items.id,items.kind)<($4::timestamptz,$5::uuid,$6::text))
 order by items.updated_at desc,items.id desc,items.kind desc limit $7`;
 const result=await pool.query(sql,[owner.issuer,owner.subject,search,cursor?.t??null,cursor?.i??null,cursor?.k??null,limit+1]);
 if(result.rows.length>limit+1)throw new Error('Invalid study list response.');
 if(result.rows.some(x=>x.collision!==false))throw new Error('Study IDs are ambiguous.');
 const page=result.rows.slice(0,limit);
 if(!page.every(x=>typeof x.id==='string' && uuid.test(x.id) && typeof x.title==='string' && x.title.length<=200 && typeof x.cursor_time==='string' && timestamp.test(x.cursor_time) && (x.kind==='owned'||x.kind==='batched')))throw new Error('Invalid study list response.');
 const last=page.at(-1);
 const nextCursor=result.rows.length>limit && last ? Buffer.from(JSON.stringify({v:1,t:last.cursor_time,i:last.id,k:last.kind,b:bound})).toString('base64url') : null;
 return {studies:page.map(({id,title})=>({id,title})),nextCursor};
}
