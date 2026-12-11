import type { Context, HandlerEvent } from "@netlify/functions";
import { serveOwnedStudies } from "../study/owned-studies-core";

const path = "/.netlify/functions/owned-studies";
const maxBody = 192 * 1024;
const error = (status: number, message: string) => Response.json({ error: message }, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

async function boundedBody(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total).toString("utf8");
      total += value.byteLength;
      if (total > maxBody) return null;
      chunks.push(value);
    }
  } finally {
    // Cancel an unread remainder without waiting for the client.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export default async function ownedStudies(request: Request, context: Context & { user?: { id?: string } }): Promise<Response> {
  // Dedicated alpha is separately opted in, on one exact published site/origin.
  // Existing preview access continues to require Netlify team authentication.
  const url = new URL(request.url);
  const preview = process.env.EXPLORE_OWNED_STUDIES_ENABLED === "1" &&
      context.site?.name === "ecofocus-explore" && context.deploy?.context === "deploy-preview" &&
      context.deploy.published === false && !!context.user?.id;
  const alphaSite = process.env.EXPLORE_ALPHA_SITE_NAME;
  const alphaOrigin = process.env.EXPLORE_ALPHA_ORIGIN;
  let validAlphaOrigin = false;
  try { const configured = new URL(alphaOrigin || ""); validAlphaOrigin = configured.protocol === "https:" && configured.origin === alphaOrigin && url.origin === alphaOrigin; } catch { /* fail closed */ }
  const alpha = process.env.EXPLORE_ALPHA_ENABLED === "1" && !!alphaSite && alphaSite !== "ecofocus-explore" &&
      context.site?.name === alphaSite && context.deploy?.context === "production" &&
      context.deploy.published === true && validAlphaOrigin;
  if (!preview && !alpha) return error(404, "Not found.");
  if (url.protocol !== "https:" || url.pathname !== path) return error(404, "Not found.");
  if (!["GET", "POST", "PUT"].includes(request.method)) return error(405, "Method not allowed.");
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ") || auth.length <= 7 || auth.length > 8199) return error(401, "Sign in required.");
  const connection = process.env.EXPLORE_PR25_STUDY_DATABASE_URL;
  if (!connection || process.env.EXPLORE_PR25_AUTH_PROVIDER !== "insightcanvas-supabase")
    return error(503, "Study service unavailable.");

  let body: string | null = null;
  if (request.method !== "GET") {
    try { body = await boundedBody(request); }
    catch { return error(400, "Invalid study request."); }
    if (body === null) return error(413, "Study exceeds the save limit.");
  }
  const event = {
    httpMethod: request.method, headers: Object.fromEntries(request.headers),
    queryStringParameters: Object.fromEntries(url.searchParams), body, isBase64Encoded: false,
  } as HandlerEvent;
  const result = alpha ? await serveOwnedStudies(event, true, connection, true) : await serveOwnedStudies(event, true, connection);
  return new Response(result.body, { status: result.statusCode, headers: result.headers });
}
