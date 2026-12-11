import { privatePreviewPoolConfig, validPreviewSubject } from "../../shared/server/privatePreviewDatabase";
import { studyIssuer } from "../../shared/studyAuthConfig";
import { localResumable, reopenBatchedCsv, summarizeBatchedCsv } from "../functions/resumable-study-local";
import { crossTabBatchedCsv } from "../functions/batched-cross-tab";
import { copyBatchedStudy } from "../functions/batched-study-copy";
import { lookupBatchedCopy } from "../functions/batched-copy-recovery";
import { InvalidStudyPage, listSavedStudiesPage } from "../functions/owner-study-listing";
import { readBatchedHistory } from "../functions/batched-study-history";
import type { Handler, HandlerEvent } from "@netlify/functions";
import { createHash, randomUUID } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
// @ts-expect-error pg has no installed type declarations.
import pg from "pg";

const json = (statusCode: number, value: unknown) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, body: JSON.stringify(value) });
const unavailable = () => json(503, { error: "Study service unavailable." });
const notFound = () => json(404, { error: "Study not found." });
const maxBody = 192 * 1024, maxFile = 64 * 1024;
let keys: ReturnType<typeof createRemoteJWKSet> | undefined;
let keyUrl = "";
let previewPool: pg.Pool | undefined;
let alphaPool: pg.Pool | undefined;
let fixturePool: pg.Pool | undefined;

function studyProvider(privatePreview: boolean) {
  return privatePreview ? process.env.EXPLORE_PR25_AUTH_PROVIDER : process.env.STUDY_AUTH_PROVIDER;
}

async function identity(authorization: string | undefined, privatePreview: boolean) {
  const provider = studyProvider(privatePreview);
  if ((privatePreview && provider !== "insightcanvas-supabase") ||
      (provider && provider !== "insightcanvas-supabase")) throw new Error("Unsupported study authentication provider.");
  const supabase = provider === "insightcanvas-supabase";
  const configuredIssuer = privatePreview ? process.env.EXPLORE_PR25_AUTH_ISSUER : process.env.STUDY_AUTH_ISSUER;
  const issuer = supabase ? studyIssuer(configuredIssuer) : configuredIssuer;
  const audience = supabase ? "authenticated" : process.env.STUDY_AUTH_AUDIENCE;
  const jwks = supabase ? `${issuer}/.well-known/jwks.json` : process.env.STUDY_AUTH_JWKS_URL;
  if (!issuer || !audience || !jwks) throw new Error("Study authentication is not configured.");
  const url = new URL(jwks);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) throw new Error("Invalid JWKS URL.");
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice(7);
  if (!token || token.length > 8192) return null;
  if (!keys || keyUrl !== jwks) { keys = createRemoteJWKSet(url, { timeoutDuration: 5000 }); keyUrl = jwks; }
  try {
    const { payload } = await jwtVerify(token, keys, { issuer, audience, algorithms: supabase ? ["RS256", "ES256"] : ["RS256"], requiredClaims: ["sub", "exp", "iat"] });
    if (supabase && (payload.is_anonymous === true || (privatePreview && payload.role !== "authenticated"))) return null;
    if (typeof payload.sub !== "string" || !payload.sub.trim() || payload.sub.length > 255) return null;
    return { issuer, subject: payload.sub };
  } catch { return null; }
}

export function validAlphaSubject(setting: string | undefined, subject: string) {
  const subjects = setting?.split(",") ?? [];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  return subjects.length === 1 && uuid.test(subjects[0]) && subjects[0] === subject;
}

export async function serveOwnedStudies(event: HandlerEvent, privatePreview: boolean, connectionString: string, alpha = false) {
  if (!["GET", "POST", "PUT"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  let owner;
  try { owner = await identity(event.headers.authorization ?? event.headers.Authorization, privatePreview); }
  catch { return unavailable(); }
  if (!owner || (privatePreview && !(alpha ? validAlphaSubject(process.env.EXPLORE_ALPHA_SUBJECTS, owner.subject) : validPreviewSubject(process.env.EXPLORE_PR25_TEST_SUBJECTS, owner.subject))))
    return json(401, { error: "Sign in required." });
  const id = event.queryStringParameters?.id;
  const recovery = event.queryStringParameters?.recovery;
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return notFound();
  if (recovery !== undefined && (event.httpMethod !== "GET" || id || event.queryStringParameters?.file || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recovery))) return json(400, { error: "Invalid recovery request." });
  try {
    const supabase = studyProvider(privatePreview) === "insightcanvas-supabase";
    const previewConfig = () => privatePreviewPoolConfig(connectionString, owner.issuer,
      process.env.EXPLORE_PR25_POOLER_HOST ?? "", alpha ? "explore_alpha_study_service" : "explore_pr25_study_service");
    const table = supabase ? "explore_study_private.owned_studies" : "owned_studies";
    const pool = privatePreview
      ? (alpha ? (alphaPool ??= new pg.Pool(previewConfig())) : (previewPool ??= new pg.Pool(previewConfig())))
      : (fixturePool ??= new pg.Pool({ connectionString, max: 2 }));
    const localResumableEnabled = (() => {
      try { const url = new URL(connectionString || ""); return !privatePreview && process.env.EXPLORE_RESUMABLE_LOCAL === "1" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname); }
      catch { return false; }
    })();
    if (event.queryStringParameters?.history !== undefined) {
      const q=event.queryStringParameters;
      if (!localResumableEnabled || event.httpMethod!=='GET' || q.history!=='1' || !id || recovery!==undefined || q.list!==undefined || q.copy!==undefined || q.copyRecovery!==undefined || q.resumable!==undefined || q.summary!==undefined || q.crosstab!==undefined || q.page!==undefined || q.file!==undefined) return notFound();
      const history=await readBatchedHistory(pool,owner,id);
      return history ? json(200,history) : notFound();
    }
    if (event.queryStringParameters?.list !== undefined) {
      const q=event.queryStringParameters;
      if (event.httpMethod!=='GET' || q.list!=='1' || id || recovery!==undefined || q.copy!==undefined || q.copyRecovery!==undefined || q.resumable!==undefined || q.summary!==undefined || q.crosstab!==undefined || q.page!==undefined || q.file!==undefined || (q.limit!==undefined && !/^(?:[1-9]|[1-9][0-9]|100)$/.test(q.limit))) return json(400,{error:'Invalid study list request.'});
      try { return json(200,await listSavedStudiesPage(pool,owner,{search:q.search,cursor:q.cursor,limit:q.limit===undefined?undefined:Number(q.limit),includeBatched:localResumableEnabled,usePrivate:supabase})); }
      catch(error) { if(error instanceof InvalidStudyPage) return json(400,{error:error.message}); throw error; }
    }
    if (event.queryStringParameters?.copyRecovery !== undefined) {
      const q=event.queryStringParameters;
      if (!localResumableEnabled || event.httpMethod !== 'GET' || id || recovery !== undefined || q.copy !== undefined || q.resumable !== undefined || q.summary !== undefined || q.crosstab !== undefined || q.page !== undefined || q.file !== undefined) return notFound();
      try { return json(200,await lookupBatchedCopy(pool,owner,q.copyRecovery!)); }
      catch (error) { if(error instanceof RangeError) return json(400,{error:'Invalid copy recovery request.'}); throw error; }
    }
    if (event.queryStringParameters?.copy !== undefined) {
      const q=event.queryStringParameters;
      if (!localResumableEnabled || event.httpMethod !== 'POST' || q.copy !== '1' || id || recovery !== undefined || q.resumable !== undefined || q.summary !== undefined || q.crosstab !== undefined || q.page !== undefined || q.file !== undefined || !event.body || event.isBase64Encoded || Buffer.byteLength(event.body)>4096) return notFound();
      let body:unknown; try { body=JSON.parse(event.body); } catch { return json(400,{error:'Invalid copy request.'}); }
      return await copyBatchedStudy(pool,owner,body);
    }
    if (event.queryStringParameters?.resumable === "1") {
      if (!localResumableEnabled || event.httpMethod !== "POST" || !event.body || Buffer.byteLength(event.body) > 32 * 1024 || event.isBase64Encoded) return notFound();
      return await localResumable(pool, owner, event);
    }
    if (event.queryStringParameters?.crosstab !== undefined) {
      const q=event.queryStringParameters, row=q.row, column=q.column;
      if (!localResumableEnabled || event.httpMethod !== 'GET' || !id || q.crosstab !== '1' || q.page !== undefined || q.file !== undefined || q.summary !== undefined || recovery !== undefined || typeof row !== 'string' || typeof column !== 'string' || !/^(0|[1-9][0-9]{0,3})$/.test(row) || !/^(0|[1-9][0-9]{0,3})$/.test(column) || Number(row)>=5000 || Number(column)>=5000 || row===column) return notFound();
      const found=await pool.query(`select id,study from explore_study_private.resumable_studies where id=$1 and owner_issuer=$2 and owner_subject=$3`,[id,owner.issuer,owner.subject]);
      if(!found.rows.length || found.rows[0].study?.batchedCsv!==true) return notFound();
      try { return json(200,await crossTabBatchedCsv(pool,owner,id,found.rows[0],Number(row),Number(column))); }
      catch(error) { if(error instanceof RangeError) return json(400,{error:'Invalid study columns.'}); throw error; }
    }
    if (event.queryStringParameters?.summary !== undefined) {
      const column=event.queryStringParameters?.column;
      if (!localResumableEnabled || event.httpMethod !== 'GET' || !id || event.queryStringParameters.summary !== '1' || event.queryStringParameters?.page !== undefined || event.queryStringParameters?.file !== undefined || recovery !== undefined || typeof column !== 'string' || !/^(0|[1-9][0-9]{0,3})$/.test(column) || Number(column)>=5000) return notFound();
      const found=await pool.query(`select id,study from explore_study_private.resumable_studies where id=$1 and owner_issuer=$2 and owner_subject=$3`,[id,owner.issuer,owner.subject]);
      if(!found.rows.length || found.rows[0].study?.batchedCsv!==true) return notFound();
      try { return json(200,await summarizeBatchedCsv(pool,owner,id,found.rows[0],Number(column))); }
      catch(error) { if(error instanceof RangeError) return json(400,{error:'Invalid study column.'}); throw error; }
    }
    if (event.httpMethod === "GET") {
      if (recovery) {
        // The owner-scoped unique key identifies at most one committed save.
        // Expired, absent and other-owner keys all return the same result.
        const result = await pool.query(`select id from ${table} where owner_issuer=$1 and owner_subject=$2 and save_request_key=$3::uuid and created_at >= now() - interval '15 minutes' limit 2`, [owner.issuer, owner.subject, recovery]);
        if (result.rows.length > 1) return unavailable();
        return json(200, { id: result.rows[0]?.id ?? null });
      }
      if (!id) {
        const result = await pool.query(`select id, title, updated_at from ${table} where owner_issuer=$1 and owner_subject=$2 order by updated_at desc, id limit 100`, [owner.issuer, owner.subject]);
        if (localResumableEnabled) {
          const extra = await pool.query(`select id,title,updated_at from explore_study_private.resumable_studies where owner_issuer=$1 and owner_subject=$2 order by updated_at desc,id limit 100`, [owner.issuer,owner.subject]);
          return json(200,{studies:[...result.rows,...extra.rows].sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))).slice(0,100)});
        }
        return json(200, { studies: result.rows });
      }
      const result = await pool.query(`select id, title, study, file_name, file_bytes from ${table} where id=$1 and owner_issuer=$2 and owner_subject=$3`, [id, owner.issuer, owner.subject]);
      if (!result.rows.length && localResumableEnabled && event.queryStringParameters?.file !== "1") {
        const extra = await pool.query(`select id,title,study,file_name from explore_study_private.resumable_studies where id=$1 and owner_issuer=$2 and owner_subject=$3`,[id,owner.issuer,owner.subject]);
        if (extra.rows.length) {
          const saved=extra.rows[0];
          if (saved.study?.batchedCsv === true) {
            const rawPage=event.queryStringParameters?.page ?? '0';
            if(!/^(0|[1-9][0-9]{0,6})$/.test(rawPage)) return json(400,{error:'Invalid study page.'});
            try { const page=await reopenBatchedCsv(pool,owner,id,saved,Number(rawPage)); return json(200,page); }
            catch(error) { if(error instanceof RangeError) return json(400,{error:'Invalid study page.'}); throw error; }
          }
          return json(200,{id:saved.id,title:saved.title,study:saved.study,fileName:saved.file_name});
        }
      }
      if (!result.rows.length) return notFound();
      const row = result.rows[0];
      if (event.queryStringParameters?.file === "1") return json(200, { fileName: row.file_name, contentBase64: Buffer.from(row.file_bytes).toString("base64") });
      return json(200, { id: row.id, title: row.title, study: row.study, fileName: row.file_name });
    }
    if (event.httpMethod === "POST" && id || event.httpMethod === "PUT" && !id) return json(400, { error: "Invalid study request." });
    if (!event.body || Buffer.byteLength(event.body, "utf8") > maxBody || event.isBase64Encoded) return json(413, { error: "Study exceeds the save limit." });
    let body: Record<string, unknown>;
    try { body = JSON.parse(event.body); } catch { return json(400, { error: "Invalid study." }); }
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.title !== "string" || !body.title.trim() || body.title.length > 200 || typeof body.fileName !== "string" || !body.fileName.trim() || body.fileName.length > 255 || !body.study || typeof body.study !== "object" || Array.isArray(body.study) || typeof body.contentBase64 !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.contentBase64)) return json(400, { error: "Invalid study." });
    const bytes = Buffer.from(body.contentBase64, "base64");
    if (!bytes.length || bytes.length > maxFile || Buffer.byteLength(JSON.stringify(body.study), "utf8") > 64 * 1024) return json(413, { error: "Study exceeds the save limit." });
    if (event.httpMethod === "POST") {
      const newId = randomUUID();
      const headerKey = event.headers["idempotency-key"] ?? event.headers["Idempotency-Key"];
      const key = body.saveRequestKey;
      // A stripped or mismatched header must not silently become an unkeyed save.
      if (key !== undefined || headerKey !== undefined) {
        if (typeof key !== "string" || headerKey !== key || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) return json(400, { error: "Invalid save request key." });
        const fingerprint = createHash("sha256").update(JSON.stringify({ title: body.title.trim(), study: body.study, fileName: body.fileName, contentBase64: body.contentBase64 })).digest("hex");
        // The owner-scoped unique index serializes simultaneous retries. A key
        // reused for different content must never overwrite the original study.
        const result = await pool.query(`insert into ${table}
          (id,owner_issuer,owner_subject,title,study,file_name,file_bytes,save_request_key,save_request_hash)
          values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8::uuid,$9)
          on conflict (owner_issuer,owner_subject,save_request_key) where save_request_key is not null
          do update set save_request_key=owned_studies.save_request_key
          where owned_studies.save_request_hash=excluded.save_request_hash returning id`,
        [newId, owner.issuer, owner.subject, body.title.trim(), JSON.stringify(body.study), body.fileName, bytes, key, fingerprint]);
        return result.rows.length ? json(201, { id: result.rows[0].id }) : json(409, { error: "This save request key belongs to different study content." });
      }
      await pool.query(`insert into ${table} (id,owner_issuer,owner_subject,title,study,file_name,file_bytes) values ($1,$2,$3,$4,$5::jsonb,$6,$7)`, [newId, owner.issuer, owner.subject, body.title.trim(), JSON.stringify(body.study), body.fileName, bytes]);
      return json(201, { id: newId });
    }
    const result = await pool.query(`update ${table} set title=$4,study=$5::jsonb,file_name=$6,file_bytes=$7,updated_at=now() where id=$1 and owner_issuer=$2 and owner_subject=$3 returning id`, [id, owner.issuer, owner.subject, body.title.trim(), JSON.stringify(body.study), body.fileName, bytes]);
    return result.rows.length ? json(200, { id }) : notFound();
  } catch { return unavailable(); }
}

// A fixture-only entry point; Netlify exposes only the v2 wrapper in functions/.
export const localOwnedStudiesHandler: Handler = async event => {
  const connection = process.env.STUDY_DATABASE_URL ?? "";
  if (process.env.EXPLORE_REHEARSAL_LOCAL !== "1" || process.env.NETLIFY === "true") return notFound();
  try {
    const url = new URL(connection);
    if (url.protocol !== "postgresql:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
        url.pathname !== "/synthetic" || url.search || url.hash) return unavailable();
  } catch { return unavailable(); }
  return serveOwnedStudies(event, false, connection);
};
