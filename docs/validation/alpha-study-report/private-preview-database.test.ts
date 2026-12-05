import { rootCertificates } from "node:tls";
import { describe, expect, it } from "vitest";
import { privatePreviewPoolConfig, validPreviewSubject } from "../../../shared/server/privatePreviewDatabase";

const project = "abcdefghijklmnopqrst";
const host = "aws-1-ca-central-1.pooler.supabase.com";
const issuer = "https://" + project + ".supabase.co/auth/v1";
const role = "explore_pr25_study_service" as const;
const previewUri = "postgresql://" + role + "." + project + ":test-password@" + host + ":6543/postgres?sslmode=verify-full";
const a = "6212ec57-03de-4e86-9e42-55d1398ee8e9";
const b = "aea43f70-3737-42a8-83a1-ba375e3c07f9";
const c = "a9fd04be-f22f-409f-a4b0-a65bb9e92308";

describe("private preview database boundary", () => {
  it("requires verified TLS with the configured project CA", () => {
    const config = privatePreviewPoolConfig(previewUri, issuer, host, role, rootCertificates[0]);
    expect(config.ssl).toEqual({ca:rootCertificates[0].trim(),rejectUnauthorized:true});
    expect(new URL(config.connectionString).search).toBe("");
    expect(() => privatePreviewPoolConfig(previewUri, issuer, host, role, "")).toThrow();
  });

  it("rejects broad roles, other hosts, session pooling and option overrides", () => {
    for (const connection of [
      previewUri.replace(role, "postgres"),
      previewUri.replace(role, "explore_study_service"),
      previewUri.replace(host, "example.com"),
      previewUri.replace("6543", "5432"),
      previewUri.replace("verify-full", "disable"),
      previewUri + "&sslrootcert=other",
    ]) {
      expect(() => privatePreviewPoolConfig(connection, issuer, host, role, rootCertificates[0])).toThrow();
    }
  });

  it("rejects missing, malformed, duplicate and out-of-scope synthetic users", () => {
    expect(validPreviewSubject(a+","+b,a)).toBe(true);
    expect(validPreviewSubject(a+","+b,b)).toBe(true);
    for (const subjects of [undefined,a,a+","+a,"bad,"+a,a+","+b+","+c]) {
      expect(validPreviewSubject(subjects,a)).toBe(false);
    }
    expect(validPreviewSubject(a+","+b,c)).toBe(false);
  });
});
