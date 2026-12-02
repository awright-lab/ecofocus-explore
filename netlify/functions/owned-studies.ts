import { getDatabase } from "@netlify/database";
import type { Handler } from "@netlify/functions";
import { randomUUID } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const json = (statusCode: number, value: unknown) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, body: JSON.stringify(value) });
const unavailable = () => json(503, { error: "Study service unavailable." });
const notFound = () => json(404, { error: "Study not found." });
const maxBody = 192 * 1024, maxFile = 64 * 1024;
let keys: ReturnType<typeof createRemoteJWKSet> | undefined;
let keyUrl = "";
let database: ReturnType<typeof getDatabase> | undefined;

async function identity(authorization: string | undefined) {
  const issuer = process.env.STUDY_AUTH_ISSUER, audience = process.env.STUDY_AUTH_AUDIENCE, jwks = process.env.STUDY_AUTH_JWKS_URL;
  if (!issuer || !audience || !jwks) throw new Error("Study authentication is not configured.");
  const url = new URL(jwks);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) throw new Error("Invalid JWKS URL.");
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice(7);
  if (!token || token.length > 8192) return null;
  if (!keys || keyUrl !== jwks) { keys = createRemoteJWKSet(url, { timeoutDuration: 5000 }); keyUrl = jwks; }
  try {
    const { payload } = await jwtVerify(token, keys, { issuer, audience, algorithms: ["RS256"], requiredClaims: ["sub", "exp", "iat"] });
    if (typeof payload.sub !== "string" || !payload.sub.trim() || payload.sub.length > 255) return null;
    return { issuer, subject: payload.sub };
  } catch { return null; }
}

export const handler: Handler = async event => {
  if (!["GET", "POST", "PUT"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  let owner;
  try { owner = await identity(event.headers.authorization ?? event.headers.Authorization); }
  catch { return unavailable(); }
  if (!owner) return json(401, { error: "Sign in required." });
  const id = event.queryStringParameters?.id;
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return notFound();
  try {
    database ??= getDatabase();
    const pool = database.pool;
    if (event.httpMethod === "GET") {
      if (!id) {
        const result = await pool.query("select id, title, updated_at from owned_studies where owner_issuer=$1 and owner_subject=$2 order by updated_at desc, id limit 100", [owner.issuer, owner.subject]);
        return json(200, { studies: result.rows });
      }
      const result = await pool.query("select id, title, study, file_name, file_bytes from owned_studies where id=$1 and owner_issuer=$2 and owner_subject=$3", [id, owner.issuer, owner.subject]);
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
      await pool.query("insert into owned_studies (id,owner_issuer,owner_subject,title,study,file_name,file_bytes) values ($1,$2,$3,$4,$5::jsonb,$6,$7)", [newId, owner.issuer, owner.subject, body.title.trim(), JSON.stringify(body.study), body.fileName, bytes]);
      return json(201, { id: newId });
    }
    const result = await pool.query("update owned_studies set title=$4,study=$5::jsonb,file_name=$6,file_bytes=$7,updated_at=now() where id=$1 and owner_issuer=$2 and owner_subject=$3 returning id", [id, owner.issuer, owner.subject, body.title.trim(), JSON.stringify(body.study), body.fileName, bytes]);
    return result.rows.length ? json(200, { id }) : notFound();
  } catch { return unavailable(); }
};
