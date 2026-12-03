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
