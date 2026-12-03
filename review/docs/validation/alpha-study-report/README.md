# Signed-in alpha reporting journey

The first checkpoint starts from a complete, owner-backed CSV study. Open the
study from the Study Library, pick a field, and check that one unweighted
frequency result drives both the table and the bar chart. Export is a CSV of
that result, not a raw-data download or a complete report export. Blank
responses are counted separately; the percentage denominator is the nonblank
base. Large reopened CSVs still show read-only pages in this checkpoint: a
single page must never be treated as the full study.

Local verification uses synthetic fixtures and does not contact a hosted
database. The full milestone additionally requires a saved report or report
definition that opens after a fresh session, and an export from that reopened
report. The current account-backed workspace deliberately declines browser
workspace saves; do not enable shared or browser-local storage as a shortcut.

## Next acceptance check

1. Create a small report definition referencing its exact saved study and
   selected field. Keep respondent rows out of the report record. Validate the
   selected field against the study on the server.
2. Bind save and reopen to the verified account. Test two independent
   synthetic accounts and reject a study that isn't in the active account.
3. Reopen the same report after a fresh sign-in, reproduce its table and chart
   from a known study revision, and verify that the export agrees. A failed or
   unconfirmed save must not be displayed as successful.
4. Verify a private hosted run after the local acceptance passes. Until then,
   do not claim alpha or production readiness. Any large-study reporting path
   must calculate exact totals from all persisted batches.

## Local report-definition rehearsal

The API is mounted only in the explicit alpha Vite dev configuration. No
standard Netlify Function or hosted migration is installed. The fixture database uses transaction-local identity plus explicit
owner predicates and row-level security. A report stores only a study reference,
selected field, and a fingerprint of the saved study JSON. A typed client must
verify the same report, study, and field came back in the current session before
showing a save as confirmed. It can retry the same operation identifier without
creating a duplicate. A changed source revision does not reopen silently.

With a disposable PGlite installation and `EXPLORE_PGLITE_ENTRY` set to its JS
entry under `/tmp`, run `npx vitest run docs/validation/alpha-study-report`.
The integration test closes the first database, reopens it from disk, checks
two synthetic owners and recomputes the export from the reopened study.
The signed-in Study Library now exposes Save, Retry, Load and Reopen in this
development rehearsal only. Saved views are computed on the server from the
same pinned source revision. The browser receives no raw rows from the report
endpoint, and the reopened table, chart and export share that response.

Run the DOM-to-database journey with the same disposable PGlite entry:

    VITE_ALPHA_FREQUENCY_REPORTS=1 npx vitest run docs/validation/alpha-study-report/alphaFrequencyJourney.test.tsx

For a manual local rehearsal with the existing synthetic Study Library sign-in,
supply the local issuer, JWKS and audience as `STUDY_AUTH_ISSUER`,
`STUDY_AUTH_JWKS_URL` and `STUDY_AUTH_AUDIENCE`. Use a disposable loopback
PostgreSQL fixture role named `alpha_fixture` in
`ALPHA_REPORT_LOCAL_DATABASE_URL`. Give it SELECT on the fixture studies and
SELECT/INSERT on the fixture reports under the transaction-scoped RLS policies
demonstrated in the test. Set `VITE_ALPHA_FREQUENCY_REPORTS=1` and use
`vite --config vite.alpha-report.config.ts` for the local Vite frontend. Set `ALPHA_REPORT_LOCAL_STUDY_ORIGIN` to the numeric HTTP loopback origin of the existing synthetic owned-studies service so that Vite can forward its study requests. This
is intentionally not the default Vite or Netlify configuration. Never point
it at InsightCanvas or install the fixture schema on a real database.

## Fresh import through report export

The new local rehearsal starts with no saved studies. Each of two synthetic
users picks its CSV in the normal import dialog, saves, opens the Study Library,
builds a frequency report, then reopens and exports the report after a new
session. It covers one dropped report-save acknowledgement and same-key retry;
the database is closed and reopened between sessions. The harness uses a local
DOM and replaces only the import worker transport and authentication; parsing,
app controls, preview handlers, and SQL are exercised.

The candidate private preview adds one server-reparsed, byte-matched CSV per
test account and requires a separate `freshImport: true` in its temporary
branch-only settings. The filenames and row IDs are reserved in
`fresh-study-fixtures.ts`. The other account's file and arbitrary files are
not accepted. A retry with the original save key returns the same row;
a different key cannot overwrite or add a second fixture. The path does not
accept client-selected ownership or persist client-provided dataset JSON.

Before hosting, verify the two reserved row IDs are not in use and both the
friendly and immutable preview URLs require Netlify team access. Temporarily
allow INSERT only for the preview role, with a row policy that matches the
active test issuer/subject, exact reserved row ID, name, title and file bytes
for each fixture. Revoke INSERT, drop that insert policy, remove the temporary
branch setting, and disable the preview role on completion. Do not grant
UPDATE, DELETE, or TRUNCATE. Do not apply this as a production migration.
