import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../owned-studies";

const serve = vi.hoisted(() => vi.fn(async () => ({
  statusCode: 200, body: '{"studies":[]}', headers: { "Cache-Control": "no-store" },
})));
vi.mock("../../study/owned-studies-core", () => ({ serveOwnedStudies: serve }));

const url = "https://deploy-preview-25--ecofocus-explore.netlify.app/.netlify/functions/owned-studies";
const preview = {
  site: { name: "ecofocus-explore" },
  deploy: { context: "deploy-preview", published: false },
  user: { id: "synthetic-team-member" },
} as unknown as Context;
const auth = { Authorization: "Bearer synthetic" };
const connection = "synthetic-preview-config";
const invoke = (context: Context = preview, init = { headers: auth }, target = url) =>
  handler(new Request(target, init), context);

beforeEach(() => {
  serve.mockClear();
  vi.stubEnv("EXPLORE_OWNED_STUDIES_ENABLED", "1");
  vi.stubEnv("EXPLORE_PR25_AUTH_PROVIDER", "insightcanvas-supabase");
  vi.stubEnv("EXPLORE_PR25_STUDY_DATABASE_URL", connection);
});
afterEach(() => vi.unstubAllEnvs());

describe("hosted Study Library release switch", () => {
  it.each([undefined, "", "0", "true"])("stays off with switch %s, regardless of report settings", async (value) => {
    vi.stubEnv("EXPLORE_OWNED_STUDIES_ENABLED", value);
    vi.stubEnv("EXPLORE_FREQUENCY_REPORT_PREVIEW", "1");
    const response = await invoke();
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(serve).not.toHaveBeenCalled();
  });
  it("rejects the wrong site, a published deployment, a non-preview, and a missing team session", async () => {
    for (const context of [
      { ...preview, site: { name: "other-site" } },
      { ...preview, deploy: { context: "deploy-preview", published: true } },
      { ...preview, deploy: { context: "production", published: false } },
      { ...preview, user: undefined },
      { ...preview, deploy: undefined },
    ]) expect((await invoke(context as Context)).status).toBe(404);
    expect((await invoke(preview, { headers: auth }, url.replace("https:", "http:"))).status).toBe(404);
    expect(serve).not.toHaveBeenCalled();
  });
  it("requires a bearer token and does not fall back to any other provider or database", async () => {
    expect((await invoke(preview, { headers: { Authorization: "" } })).status).toBe(401);
    vi.stubEnv("NETLIFY_DB_URL", "postgresql://invalid.example/synthetic");
    vi.stubEnv("STUDY_DATABASE_URL", "postgresql://invalid.example/synthetic");
    vi.stubEnv("EXPLORE_PR25_STUDY_DATABASE_URL", "");
    expect((await invoke()).status).toBe(503);
    vi.stubEnv("EXPLORE_PR25_STUDY_DATABASE_URL", connection);
    vi.stubEnv("EXPLORE_PR25_AUTH_PROVIDER", "");
    expect((await invoke()).status).toBe(503);
    expect(serve).not.toHaveBeenCalled();
  });
  it("hands an explicitly enabled private request to the dedicated core independently of the report switch", async () => {
    vi.stubEnv("EXPLORE_FREQUENCY_REPORT_PREVIEW", "0");
    const response = await invoke(preview, { headers: auth }, url + "?list=1");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ studies: [] });
    expect(serve).toHaveBeenCalledWith(expect.objectContaining({
      httpMethod: "GET", headers: { authorization: "Bearer synthetic" }, queryStringParameters: { list: "1" },
    }), true, connection);
  });
  it("keeps save payloads bounded and preserves JSON and idempotency headers", async () => {
    const request = (body: string) => new Request(url, {
      method: "POST", body, headers: { ...auth, "Idempotency-Key": "synthetic-key", "Content-Type": "application/json" },
    });
    expect((await handler(request("x".repeat(192 * 1024 + 1)), preview)).status).toBe(413);
    expect(serve).not.toHaveBeenCalled();
    const body = '{"title":"Synthetic"}';
    expect((await handler(request(body), preview)).status).toBe(200);
    expect(serve).toHaveBeenCalledWith(expect.objectContaining({
      httpMethod: "POST", body, headers: expect.objectContaining({ "idempotency-key": "synthetic-key" }),
    }), true, connection);
  });
});


describe("dedicated invite-only alpha", () => {
  const alpha = {site:{name:"synthetic-alpha"}, deploy:{context:"production",published:true}} as unknown as Context;
  const target = "https://synthetic-alpha.netlify.app/.netlify/functions/owned-studies";
  beforeEach(() => {
    vi.stubEnv("EXPLORE_ALPHA_ENABLED", "1");
    vi.stubEnv("EXPLORE_ALPHA_SITE_NAME", "synthetic-alpha");
    vi.stubEnv("EXPLORE_ALPHA_ORIGIN", "https://synthetic-alpha.netlify.app");
  });
  it("accepts the exact dedicated published site without a team account", async () => {
    expect((await invoke(alpha, {headers:auth}, target)).status).toBe(200);
    expect(serve).toHaveBeenCalledWith(expect.anything(), true, connection, true);
  });
  it("fails closed for an incorrect origin, site, context, or disabled switch", async () => {
    expect((await invoke(alpha, {headers:auth}, target.replace("synthetic-alpha.netlify.app", "other.netlify.app"))).status).toBe(404);
    expect((await invoke({...alpha, site:{name:"other"}} as Context, {headers:auth}, target)).status).toBe(404);
    expect((await invoke({...alpha, deploy:{context:"deploy-preview",published:false}} as Context, {headers:auth}, target)).status).toBe(404);
    vi.stubEnv("EXPLORE_ALPHA_ENABLED", "0");
    expect((await invoke(alpha, {headers:auth}, target)).status).toBe(404);
    expect(serve).not.toHaveBeenCalled();
  });
});
