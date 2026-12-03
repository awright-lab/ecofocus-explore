import { createHash } from "node:crypto";
import { importDatasetBuffer } from "../../../src/features/data/datasetImportModel";
import { freshStudyFixtures } from "./fresh-study-fixtures";

type Owner = { issuer: string; subject: string };
type Db = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(discard?: boolean): void;
};
type Pool = { connect(): Promise<Db> };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const table = "explore_study_private.owned_studies";
const reply = (status: number, value: unknown) => Response.json(value, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const notFound = () => reply(404, { error: "Not found." });
const unavailable = () => reply(503, { error: "Private alpha test unavailable." });

export function alphaStudyPreviewApi({ pool, getIdentity, subjectOrder, allowFreshImport }: {
  pool: Pool;
  getIdentity(token: string): Promise<Owner | null>;
  subjectOrder: readonly string[];
  allowFreshImport: boolean;
}) {
  return async (request: Request) => {
    if (request.method !== "GET" && request.method !== "POST") return reply(405, { error: "Method not allowed." });
    const auth = request.headers.get("Authorization");
    const owner = auth?.startsWith("Bearer ") && auth.length <= 8199 ? await getIdentity(auth.slice(7)) : null;
    const fixture = owner && freshStudyFixtures[subjectOrder.indexOf(owner.subject)];
    if (!owner || !fixture) return reply(401, { error: "Sign in as a synthetic test account." });
    const q = new URL(request.url).searchParams;
    const id = q.get("id"), search = q.get("search") ?? "", recovery = q.get("recovery");
    const list = q.get("list") === "1";
    let pick: { key: string; title: string; bytes: Buffer; digest: string; study: string } | undefined;
    if (request.method === "POST") {
      if (!allowFreshImport) return reply(405, { error: "Fresh import is disabled for this run." });
      if (q.size || !request.headers.get("content-type")?.startsWith("application/json")) return notFound();
      const reader = request.body?.getReader();
      if (!reader) return reply(400, { error: "Choose the assigned synthetic CSV." });
      const chunks: Uint8Array[] = [];
      let bytesRead = 0;
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytesRead += chunk.value.byteLength;
        if (bytesRead > 8192) { void reader.cancel().catch(() => {}); return reply(413, { error: "Synthetic import is limited to 8 KiB." }); }
        chunks.push(chunk.value);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
      catch { return reply(400, { error: "Invalid synthetic CSV request." }); }
      const key = request.headers.get("Idempotency-Key");
      const bytes = Buffer.from(fixture.csv, "utf8");
      const title = fixture.fileName.slice(0, -4);
      if (!key || !uuid.test(key) || body?.saveRequestKey !== key || body.fileName !== fixture.fileName ||
        body.title !== title || body.contentBase64 !== bytes.toString("base64")) {
        return reply(400, { error: "Choose the assigned synthetic CSV without changing its name or contents." });
      }
      // Save server-derived rows, never client-supplied JSON or arbitrary files.
      const { dataset } = await importDatasetBuffer(new TextEncoder().encode(fixture.csv).buffer, fixture.fileName, "csv");
      if (!dataset) return unavailable();
      pick = { key, title, bytes, digest: createHash("sha256").update(bytes).digest("hex"), study: JSON.stringify({ dataset }) };
    } else if (recovery !== null) {
      if (!allowFreshImport || q.size !== 1 || !uuid.test(recovery)) return notFound();
    } else if (list) {
      if (q.getAll("list").length !== 1 || [...q].some(([key]) => !["list","search","limit"].includes(key)) || Buffer.byteLength(search) > 128) return notFound();
    } else if (!id || !uuid.test(id) || q.size !== 1) return notFound();

    const db = await pool.connect();
    let discard = false;
    try {
      await db.query("begin");
      await db.query("select set_config('explore.report_issuer',$1,true),set_config('explore.report_subject',$2,true)", [owner.issuer, owner.subject]);
      const args = [owner.issuer, owner.subject];
      let result;
      if (pick) {
        result = await db.query(`insert into ${table}
          (owner_issuer,owner_subject,id,title,study,file_name,file_bytes,save_request_key,save_request_hash)
          values ($1,$2,$3::uuid,$4,$5::jsonb,$6,decode($7,'hex'),$8::uuid,$9)
          on conflict (id) do nothing returning id`,
          [...args,fixture.id,pick.title,pick.study,fixture.fileName,pick.bytes.toString("hex"),pick.key,pick.digest]);
        if (!result.rows.length) result = await db.query(`select id from ${table}
          where owner_issuer=$1 and owner_subject=$2 and id=$3::uuid and file_name=$4 and file_bytes=decode($5,'hex') and save_request_hash=$6 and save_request_key=$7::uuid`,
          [...args,fixture.id,fixture.fileName,pick.bytes.toString("hex"),pick.digest,pick.key]);
      } else if (recovery !== null) {
        result = await db.query(`select id from ${table} where owner_issuer=$1 and owner_subject=$2
          and id=$3::uuid and save_request_key=$4::uuid and created_at>=now()-interval '15 minutes'`, [...args,fixture.id,recovery]);
      } else if (list) {
        result = await db.query(`select id,title from ${table} where owner_issuer=$1 and owner_subject=$2
          and strpos(lower(title),lower($3))>0 order by updated_at desc,id limit 20`, [...args,search]);
      } else {
        result = await db.query(`select id,study from ${table} where owner_issuer=$1 and owner_subject=$2
          and id=$3::uuid and lower(file_name) like '%.csv' and octet_length(study::text)<=262144`, [...args,id]);
      }
      await db.query("commit");
      if (pick) return result.rows[0] ? reply(201,result.rows[0]) : reply(409,{error:"This fixture no longer matches the saved rehearsal."});
      if (recovery !== null) return reply(200,{id:result.rows[0]?.id ?? null});
      if (list) return reply(200,{studies:result.rows,nextCursor:null});
      return result.rows[0] ? reply(200,result.rows[0]) : notFound();
    } catch {
      try { await db.query("rollback"); } catch { discard = true; }
      return unavailable();
    } finally { db.release(discard); }
  };
}
