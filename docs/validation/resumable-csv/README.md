# Synthetic local CSV rehearsal

This optional test uses generated CSV rows, disposable loopback PostgreSQL and Auth services, and locally built artifacts. It is not a hosted deployment or a migration. The saved-study and resumable features remain disabled unless explicitly configured. No existing studies are read.

With installed dependencies, cached `postgres:17-alpine` and `supabase/gotrue:v2.197.0` images, a local Docker socket, Playwright, and Chromium, run `node docs/validation/preview-packaging/prepare-local.mjs --with-loopback-opt-in` in a clean checkout without dotenv files. Use the printed local artifact paths with `docs/validation/resumable-csv/verify.mjs` as `EXPLORE_REHEARSAL_ARTIFACT` and `EXPLORE_DEFAULT_ARTIFACT`; set `DOCKER_HOST=unix:///var/run/docker.sock`, `PLAYWRIGHT_MODULE` and `CHROMIUM_EXECUTABLE` to installed local tools. Run with a minimal environment. The fixture SQL files are for disposable local testing only.

The owner-scoped provider is off by default. When explicitly enabled, configure a canonical HTTPS `VITE_SUPABASE_URL` and matching server `STUDY_AUTH_ISSUER` ending in `/auth/v1`; neither value is inferred from incoming requests. The browser checks the verified token's exact issuer, and the server verifies its signature, exact configured issuer and authenticated audience. Missing or invalid configuration fails closed. No actual credentials belong in this repository.

Batched CSV uploads are limited to 512 KiB. History records initial metadata only, not retained historical rows; older studies and copies without a record are reported as unrecorded. Restore-as-copy is a local experiment, not historical revision recovery. Hosted authorization, migrations, storage and release readiness require separate review.
