# 10 MiB direct Storage study prototype

The large-CSV workflow passed a private hosted rehearsal in draft #24. That disposable snapshot is not this source branch and must not be merged. Explore's existing small-CSV route remains unchanged. The tab-only preview panel is disabled unless explicitly built with VITE_EXPLORE_DIRECT_CSV_PREVIEW=1 and opened on the EcoFocus Explore Netlify Deploy Preview hostname. The API factory, repository, and private QA entry point are all outside the configured Functions directory. A normal deployment gains no new route.

Use Node 24. Run your dependency install without changing the existing checkout. For the disposable PostgreSQL-engine check, install @electric-sql/pglite@0.6.1 into a private directory under /tmp, then point EXPLORE_PGLITE_ENTRY at its dist/index.js. With no override, the exact-size real HTTP TUS fixture still runs against SQLite; PostgreSQL-engine-specific checks skip. Run:

    npx vitest run --disableConsoleIntercept docs/validation/direct-csv shared/durableCsv/readCsvRows.test.ts src/features/sessionAdapter/__tests__/DirectCsvPreviewPanel.test.tsx
    npx tsc -p tsconfig.node.json --incremental false --composite false
    npx vite build

The local storage fixture accepts byte streams over real loopback HTTP and drops the first PATCH reply after storing 6,291,456 bytes. The next caller revalidates the chosen file fingerprint, reads HEAD at 6,291,456, and sends the remaining 4,194,304 bytes. Finalization fetches the original private object, processes bounded batches, commits an owner-scoped study transaction, and reopens it from a fresh persistent PostgreSQL-engine instance. Another fixture account cannot reopen it. The UI test exercises resume and metadata-only save; it is not live browser or hosted provider acceptance.

## Required before a private hosted run

- Stage a separate private bucket on the existing InsightCanvas project, only after the scope is approved. Use a 10 MiB file cap and authenticated non-overwriting inserts restricted to the two designated synthetic subjects, bucket, and authenticated subject folder. Grant SELECT only to each object's owner to read it with that user's JWT. No public access and no broad update/delete or service-key access. Verify grants and owner policies in normal account flows. Define cleanup/retention for abandoned uploads and objects before any public use.
- Create the isolated direct CSV tables and policies through a reviewed, scoped migration. Use a dedicated login with exact fixture-only privileges, no bypass, and the transaction-local identity settings enforced by separate RLS policies for both tables. The candidate schema is local only and grants no hosted access. Keep existing study schema and access unchanged.
- Bundle the API factory as its own Netlify v2 Function only in the unpublished private preview. Use server-verified ES256/RS256 Supabase user tokens, exact issuer/audience, non-anonymous subjects and exact allowed test subjects. Scope Runtime Functions secrets to this preview branch, keep verified PostgreSQL TLS using the project CA and temporary credential, and verify signed-out access is blocked before enabling. Deploy-preview project settings must independently enforce team authentication. Keep the old 64 KiB hosted study path unchanged.
- Verify from normal signed-in UI with an exact 10,485,760-byte synthetic file. Record the authoritative nonzero offset and resumed byte count, durable save and fresh reopen, second-account separation, and actual finalize time. Do not equate the local mock with Supabase behavior. The endpoint only receives a small JSON save; the file does not pass through Netlify on upload.

## Normal Studio integration

On a flagged Netlify Deploy Preview, the existing Study Library **Import CSV** picker sends files at or below 64 KiB through the original preview/save. Only larger CSVs (through 10 MiB) use the direct resumable workflow. Selecting either file does not begin a transfer. The imported larger studies appear in a dedicated, read-only section of the normal Study Library, with bounded pages. The section and larger-file route remain off in all other contexts. Same-tab pause/resume only: do not rely on it to survive closing the import dialog or reloading the tab. A lost final save acknowledgement can be retried with the same reference while the dialog is open.

Package `netlify-preview-entry.ts` only into the exact test preview with the site Team Login protection enabled. The private v2 entry requires the approved project ref and pooler host, a verified CA PEM and matching SHA-256 certificate fingerprint, a short-lived test-role credential, and exactly two allowed fixture subjects. This entry is deliberately outside the default deployed Function directory. Automated retention is out of scope and remains a release requirement.

Do not merge the isolated throwaway proof previews. Validate this integrated branch separately in a private preview before deciding what to include in a release.
