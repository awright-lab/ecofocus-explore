import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { createRequire } from "node:module";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { getDatabase } from "@netlify/database";
import { localOwnedStudiesHandler as handler } from "../../study/owned-studies-core";
import { handler as oldImport } from "../dataset-import";
import { handler as oldFields } from "../imported-dataset-fields";
import { handler as oldQuery } from "../imported-dataset-query";

// Explicitly opt in with an isolated disposable PostgreSQL connection.
describe.skipIf(!process.env.OWNERSHIP_TEST_DATABASE_URL)("synthetic ownership over HTTP and PostgreSQL", () => {
  let server: Server, origin: string, a: string, b: string, invalid: string, studyId: string;
  const issuer = "https://synthetic-issuer.invalid", audience = "synthetic-test";
  const study = { rows: [{ id: "1", value: "oak" }, { id: "2", value: "elm" }] };
  const contentBase64 = Buffer.from("id,value\n1,oak\n2,elm\n").toString("base64");
  const payload = { title: "Synthetic study", study, fileName: "synthetic.csv", contentBase64 };
  beforeAll(async () => {
    const target = new URL(process.env.OWNERSHIP_TEST_DATABASE_URL!);
    if (target.hostname !== "127.0.0.1" || target.pathname !== "/synthetic") throw new Error("Ownership tests require the disposable local synthetic database.");
    process.env.EXPLORE_REHEARSAL_LOCAL = "1";
    process.env.STUDY_DATABASE_URL = process.env.OWNERSHIP_TEST_DATABASE_URL;
    process.env.NETLIFY_DB_URL = process.env.OWNERSHIP_TEST_DATABASE_URL;
    process.env.NETLIFY_DB_DRIVER = "server";
    process.env.STUDY_AUTH_ISSUER = issuer; process.env.STUDY_AUTH_AUDIENCE = audience;
    const db = getDatabase();
    await db.pool.query("drop table if exists owned_studies");
    await db.pool.query(await readFile("netlify/database/migrations/20260704000100_imported_datasets.sql", "utf8"));
    await db.pool.query(await readFile("docs/validation/ownership-sql/20261202000100_owned_studies.sql", "utf8"));
    await db.pool.query("truncate owned_studies");
    await db.pool.query("insert into imported_datasets(id,title,file_name,file_type,imported_at) values ('ownerless','legacy synthetic','legacy.csv','csv',now()) on conflict (id) do nothing");
    await db.pool.end();
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const publicJwk = { ...await exportJWK(publicKey), kid: "local-test", alg: "RS256", use: "sig" };
    const token = (sub: string, aud = audience) => new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "local-test" }).setIssuer(issuer).setAudience(aud).setSubject(sub).setIssuedAt().setExpirationTime("5m").sign(privateKey);
    [a, b, invalid] = await Promise.all([token("synthetic-account-a"), token("synthetic-account-b"), token("synthetic-account-a", "wrong-audience")]);
    server = createServer(async (req, res) => {
      const url = new URL(req.url!, origin || "http://127.0.0.1");
      if (url.pathname === "/jwks") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ keys: [publicJwk] })); return; }
      if (url.pathname === "/test-client") { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>Synthetic client</title>"); return; }
      const handlers: Record<string, typeof handler> = { "/owned": handler, "/dataset-import": oldImport, "/imported-dataset-fields": oldFields, "/imported-dataset-query": oldQuery };
      const selected = handlers[url.pathname]; if (!selected) { res.writeHead(404).end(); return; }
      const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const event = { httpMethod: req.method, headers: req.headers, queryStringParameters: Object.fromEntries(url.searchParams), body: Buffer.concat(chunks).toString("utf8"), isBase64Encoded: false };
      const reply = await selected(event as never, {} as never, undefined as never);
      res.writeHead(reply!.statusCode, reply!.headers as Record<string, string>); res.end(reply!.body);
    });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.STUDY_AUTH_JWKS_URL = `${origin}/jwks`;
  });
  afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); });
  const request = (path: string, token?: string, method = "GET", body?: unknown) => fetch(origin + path, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json", "X-User-Id": "synthetic-account-a" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {})
  });
  it("saves and reopens the exact study and file for the owner after a fresh request", async () => {
    const created = await request("/owned", a, "POST", { ...payload, owner: "synthetic-account-b", id: "caller-chosen" });
    expect(created.status).toBe(201); studyId = (await created.json()).id;
    const list = await (await request("/owned", a)).json(); expect(list.studies.map((entry: { id: string }) => entry.id)).toContain(studyId);
    expect((await request(`/owned?id=${studyId}`, a, "PUT", payload)).status).toBe(200);
    const reopened = await (await request(`/owned?id=${studyId}`, a)).json(); expect(reopened.study).toEqual(study); expect(reopened.fileName).toBe("synthetic.csv");
    const file = await (await request(`/owned?id=${studyId}&file=1`, a)).json(); expect(file.contentBase64).toBe(contentBase64);
  });
  it("isolates another identity and a signed-out request from list, direct reads, files and writes", async () => {
    expect((await (await request("/owned", b)).json()).studies).toEqual([]);
    expect((await request("/owned")).status).toBe(401);
    for (const token of [b, undefined]) {
      const denied = token ? 404 : 401;
      expect((await request(`/owned?id=${studyId}`, token)).status).toBe(denied);
      expect((await request(`/owned?id=${studyId}&file=1`, token)).status).toBe(denied);
      expect((await request(`/owned?id=${studyId}`, token, "PUT", payload)).status).toBe(denied);
      const collision = await request("/owned", token, "POST", { ...payload, id: studyId });
      expect(collision.status).toBe(token ? 201 : 401);
      if (token) expect((await collision.json()).id).not.toBe(studyId);
    }
    expect((await request("/owned", invalid)).status).toBe(401);
    expect((await request("/owned", a.slice(0, -5) + "xxxxx")).status).toBe(401);
    expect((await request("/owned", a, "POST", { ...payload, contentBase64: Buffer.alloc(65537).toString("base64") })).status).toBe(413);
    const reopened = await (await request(`/owned?id=${studyId}`, a)).json(); expect(reopened.study).toEqual(study);
    expect((await (await request(`/owned?id=${studyId}&file=1`, a)).json()).contentBase64).toBe(contentBase64);
  });
  it("fails closed on all legacy routes for both identities and anonymous callers", async () => {
    for (const token of [a, b, undefined]) for (const path of ["/dataset-import", "/imported-dataset-fields?datasetId=ownerless", "/imported-dataset-query"]) {
      expect((await request(path, token, path.includes("fields") ? "GET" : "POST", path.includes("fields") ? undefined : payload)).status).toBe(410);
    }
    const db = getDatabase();
    const legacy = await db.pool.query("select title from imported_datasets where id='ownerless'");
    expect(legacy.rows).toEqual([{ title: "legacy synthetic" }]); await db.pool.end();
  });
  it.skipIf(!process.env.OWNERSHIP_TEST_PLAYWRIGHT || !process.env.OWNERSHIP_TEST_CHROMIUM)("retains an owner session across a browser reload and separates two browser sessions", async () => {
    const { chromium } = createRequire(import.meta.url)(process.env.OWNERSHIP_TEST_PLAYWRIGHT!);
    const browser = await chromium.launch({ executablePath: process.env.OWNERSHIP_TEST_CHROMIUM, headless: true, args: ["--no-sandbox"] });
    try {
      const owner = await browser.newContext(), other = await browser.newContext(), signedOut = await browser.newContext();
      const ownerPage = await owner.newPage(), otherPage = await other.newPage(), anonymousPage = await signedOut.newPage();
      for (const page of [ownerPage, otherPage, anonymousPage]) await page.goto(`${origin}/test-client`);
      await ownerPage.evaluate((token: string) => sessionStorage.setItem("synthetic-token", token), a);
      await otherPage.evaluate((token: string) => sessionStorage.setItem("synthetic-token", token), b);
      await ownerPage.reload();
      const read = (page: typeof ownerPage, path: string) => page.evaluate(async (target: string) => {
        const token = sessionStorage.getItem("synthetic-token");
        const response = await fetch(target, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        return { status: response.status, body: await response.json() };
      }, path);
      expect((await read(ownerPage, `/owned?id=${studyId}`)).body.study).toEqual(study);
      expect((await read(ownerPage, `/owned?id=${studyId}&file=1`)).body.contentBase64).toBe(contentBase64);
      expect((await read(otherPage, `/owned?id=${studyId}`)).status).toBe(404);
      expect((await read(otherPage, `/owned?id=${studyId}&file=1`)).status).toBe(404);
      expect((await read(anonymousPage, `/owned?id=${studyId}`)).status).toBe(401);
      await ownerPage.evaluate((token: string) => sessionStorage.setItem("synthetic-token", token), b);
      expect((await read(ownerPage, `/owned?id=${studyId}`)).status).toBe(404);
      await Promise.all([owner.close(), other.close(), signedOut.close()]);
    } finally { await browser.close(); }
  });
});
