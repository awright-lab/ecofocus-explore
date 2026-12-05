# Alpha report acceptance and release gates

This draft is a **source review**, not a deployment. The report route is
mounted only by the explicit loopback Vite configuration for local rehearsals.
The normal build does not mount it. No production migration is included.

## What passed in the separate private preview

Two synthetic accounts each imported a fresh small CSV through the standard
import dialog, saved a Brand frequency report, signed out and back in, then
reopened and downloaded the report. Both exports matched the source counts,
nonblank base, blank counts and percentages; neither account could see the
other's study in its Study Library. One owner-matching report per new study
was verified, and temporary test access was removed.

The earlier 10 MiB test verified upload, pause/resume and paged reopen. It
did **not** verify large-study reporting. One loaded page is never used as
the basis for whole-study totals.

The evidence is from [test-only PR #24](https://github.com/awright-lab/ecofocus-explore/pull/24)
at `5feb26f5c552393c5f4ee1f96cd54f0465657944`. That QA replacement tree
must not be merged. Its fixture write handlers, preview-host routing and
temporary access are not part of this report source review.

## Before enabling this outside local review

- Review the stacked Study Library foundation before any merge to a branch
  that can publish automatically.
- Define and review the normal report database migration, dedicated runtime
  permissions, rollback and disabled-by-default release controls. Do not
  deploy the disposable fixture schema.
- Run a release-equivalent verification of sign-in, owner scope, revision
  matching, rollback and export. Keep large reports out of scope until
  exact totals can be computed across every persisted batch.

## Main comparison and default behavior

Retargeting #25 to main would include the inherited foundation, not just the
report changes. The current normal Netlify build packages the Functions
directory. The legacy remote import, field and query routes return 410 even
when the Study Library UI is off. New imports default to browser storage; the
release preview must leave `VITE_DATASET_IMPORT_PROVIDER` unset or set to `local`.
Rehearse signed-out import, analysis, save and reopen on the release preview.
Older Netlify references stay visible but no longer count as ready to analyze.
Reimport adds the source file as a separate study without claiming ownership,
replacing references, or relinking existing reports. If the source file is
unavailable, keep the browser reference and make no recovery claim. Do not
restore unauthenticated data access to pass this gate.

The local report rehearsal checks summary availability against the complete
stored CSV before confirming a report. It pins the checked source revision at
insertion. A paged-study view does not offer saving or exporting a frequency
report and must not send any report API requests. The hosted adapter, dedicated
database privileges and private release-equivalent acceptance remain separate
release gates. No live migration is part of this checkpoint.

## Account-backed report preview adapter (local candidate only)

The protected adapter may serve only the `ecofocus-explore` site's unpublished
Deploy Preview, and only with a Netlify team user, a valid Supabase authenticated
session, and `EXPLORE_FREQUENCY_REPORT_PREVIEW=1`. Production and ordinary
deploy builds must not set either report flag. The preview frontend needs
`VITE_EXPLORE_FREQUENCY_REPORT_PREVIEW=1` and the existing Supabase Study
Library flag; keep both scoped to this one approved test, not all deploys.

The dedicated report connection uses verified TLS over the configured Supabase
transaction pooler and the `explore_frequency_report_service` role. The
review-only `private-report-schema.sql` proposes a scoped read view over
complete small CSVs and an owner-scoped, insert/select-only report table. It is
not a Netlify migration. It creates no login or password; the service cannot
read source files or alter studies. Production must never be the target of a
test enablement. Use explicit runtime configuration and separate credentials
from the Study Library service, without adding a second database.

While enabled, rehearse two synthetic accounts using the release preview, not a
QA snapshot. Confirm save, lost-receipt retry, fresh-session reopen, and export.
If the test needs to stop, turn off the two report flags and remove only the
temporary login access. Saved report definitions are retained; do not drop
tables or modify existing studies as part of rollback. Verify the off state
before ending the hosted rehearsal. No live change is made by this candidate.

## Study Library release switch

Normal builds use browser-local import. The hosted owner-scoped Study Library
is off unless `EXPLORE_OWNED_STUDIES_ENABLED=1` is explicitly configured in
Functions scope on the private candidate preview, alongside
`VITE_EXPLORE_OWNED_STUDIES_ENABLED=1` and `VITE_SUPABASE_STUDY_LIBRARY=1`
in Builds scope. Keep both absent or off on
production. Outside the exact Netlify PR #25 build, the hosted UI flag is
forced off. The server checks unpublished Deploy Preview metadata and a
Netlify team session before processing authentication or touching a database.
Enabled requests still require the preview Supabase issuer, one of the two
synthetic subjects, and the dedicated, TLS-verified preview database URL.
The report flag does not enable Studies and the Studies flag does not enable reports.
The hosted service never falls back to Netlify Database. Study and report
Functions bundle the public Supabase Root 2021 CA and check its fingerprint.
Do not set `EXPLORE_PR25_POOLER_CA`; large certificates consume the shared
Functions environment budget. This does not change the separately scoped
direct CSV preview settings.

Verify the exact new preview with both switches off (signed-out preview
blocked, signed-in team member gets 404 on Studies, browser-local journey still
works), then repeat the opt-in acceptance with temporary scoped credentials
before considering it ready for the alpha. Do not reopen retired ownerless
routes in a rollback.
