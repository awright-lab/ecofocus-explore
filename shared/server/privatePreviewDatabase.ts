import { X509Certificate } from "node:crypto";

type PreviewRole = "explore_pr25_study_service" | "explore_frequency_report_service";

export function privatePreviewPoolConfig(
  connection: string,
  issuer: string,
  hostname: string,
  role: PreviewRole,
  rootCert: string,
) {
  const project = /^https:\/\/([a-z]{20})\.supabase\.co\/auth\/v1$/.exec(issuer)?.[1];
  if (!project || !/^aws-[01]-[a-z]+-[a-z]+-[1-9]\.pooler\.supabase\.com$/.test(hostname)) {
    throw new Error("Unexpected preview database host or authentication issuer.");
  }
  const url = new URL(connection);
  if (url.protocol !== "postgresql:" || url.hostname !== hostname || url.port !== "6543" ||
      url.pathname !== "/postgres" || url.username !== role + "." + project ||
      !url.password || url.hash || url.search !== "?sslmode=verify-full") {
    throw new Error("A dedicated preview database connection is required.");
  }
  const ca = rootCert.trim().replace(/\\n/g, "\n");
  if (ca.length > 8192 || !new X509Certificate(ca).ca) {
    throw new Error("A valid preview database CA is required.");
  }
  // Do not allow the connection string to override the explicit TLS options.
  url.search = "";
  return { connectionString: url.href, max: 2, connectionTimeoutMillis: 5000,
    ssl: { ca, rejectUnauthorized: true } };
}

export function validPreviewSubject(setting: string | undefined, subject: string) {
  const subjects = setting?.split(",") ?? [];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  return subjects.length === 2 && new Set(subjects).size === 2 &&
    subjects.every(value => uuid.test(value)) && subjects.includes(subject);
}
