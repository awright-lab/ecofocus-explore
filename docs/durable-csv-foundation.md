# Durable CSV foundation (draft)

This change adds a bounded UTF-8 CSV record reader only. It does not connect the reader to an import flow, introduce accounts or enable larger uploads. The caller must supply bounded chunks, consume records incrementally, and roll back partial writes when reading fails. Limits cover chunk bytes, field characters, columns and records. The reader preserves quoted commas, escaped quotes and embedded newlines across chunk boundaries and rejects malformed or invalid UTF-8 input.

## Findings on main

The current Netlify CSV path parses and retains the full file and rows in the browser, then base64-encodes the file for a function that decodes and persists it. The existing Supabase path uses an anonymous bearer and ownerless object paths. Netlify's imported dataset tables and read/write endpoints have no authenticated owner binding. Workspace persistence is browser-local and has no signed-in study registry. These paths do not establish private account isolation and cannot support the requested durable private import safely.

No TUS implementation or 64 KiB durable-import cap was found in tracked main. The separate uncommitted private-import work in the original checkout is not part of this branch: it uses a custom resumable chunk protocol with a 64 MiB limit, but currently fingerprints the entire file and assembles and parses it in memory. It is not TUS and has not been copied into this branch.

## Release blockers and acceptance

Before enabling a durable import, establish authenticated, server-derived identity and enforce owner checks on creation, upload status/resume, completion, study lookup, metadata and queries, including against direct IDs. Add an account-scoped saved-study registry and an authenticated resumable storage protocol with bounded source slices, strong file identity and bounded transactional row writes. Review storage and database policies and protect existing ownerless data. Authentication or access checks in the browser alone are insufficient.

The isolated synthetic acceptance must interrupt a 6 MiB upload after a confirmed chunk, reload, resume with the same file, reopen the saved study as its owner, and verify row count and representative values. A different file must be rejected. A second account and an anonymous caller must fail both discovery and direct read, resume, overwrite and query attempts; also check account switching in one browser. These end-to-end checks have **not** passed: this branch contains neither the required account boundary nor the upload/storage pipeline. The reader's synthetic 6 MiB test only validates incremental decoding and does not demonstrate a durable upload, saved study or account isolation.
