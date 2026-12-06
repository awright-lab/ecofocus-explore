# Alpha rehearsal prerequisites

These are checks for a future hosted rehearsal, not authorization to deploy or change shared project settings. This change does not apply the migration, configure a site, invite a user, or establish that outside email works.

## Database and Netlify

- An administrator must review the migration and rollback, confirm the existing InsightCanvas Study table and RLS are compatible, choose exactly one synthetic Supabase Auth subject and its exact issuer, and provision the dedicated alpha role and its credentials using the migration's instructions. Confirm the role is restricted as intended; never reuse the broader `explore_study_service` role or restore the old QA policy.
- Use only `ecofocus-study-alpha`, on a specific reviewed PR commit. Set production build variables `VITE_SUPABASE_STUDY_LIBRARY=1`, `VITE_SUPABASE_URL` to the existing InsightCanvas project origin, and `VITE_SUPABASE_PUBLISHABLE_KEY` to its publishable key.
- Set production function variables `EXPLORE_ALPHA_ENABLED=1`, `EXPLORE_ALPHA_SITE_NAME=ecofocus-study-alpha`, `EXPLORE_ALPHA_ORIGIN=https://ecofocus-study-alpha.netlify.app`, and `EXPLORE_ALPHA_SUBJECTS` to exactly the approved synthetic subject. Set `EXPLORE_PR25_AUTH_PROVIDER=insightcanvas-supabase`, `EXPLORE_PR25_AUTH_ISSUER` to that project's exact issuer, `EXPLORE_PR25_POOLER_HOST` to its verified pooler host, and `EXPLORE_PR25_STUDY_DATABASE_URL` to the dedicated role's TLS-verified connection using secure environment settings. Do not expose credentials to the browser or logs. Build and deploy the reviewed commit only after the administrator confirms these prerequisites; do not enable the preview switch or change the public site or existing preview settings.

## Supabase Auth and email

- An authorized administrator must confirm that `https://ecofocus-study-alpha.netlify.app/` is on the existing project's redirect allowlist exactly, with no wildcard dependency; if it is not, report that a shared Auth change is required rather than making it implicitly.
- Confirm public sign-ups remain closed, the synthetic recipient is not a project-team member, the approved subject is the same subject configured in the database and Netlify, and an authorized operator can invite and revoke this synthetic user. Do not add the recipient to a team.
- Inspect whether the existing project uses custom SMTP without disclosing credentials. If the built-in sender cannot deliver to the outside inbox and no approved trusted sender with a compatible verified code-acceptance flow is available, email delivery and acceptance are blocked. Do not change shared mail settings or treat an API response or mocked message as proof of delivery.
- Run the outside-inbox invitation and browser acceptance sequence in `study-alpha-verification.md`, including a separate unapproved identity, fresh browser session, and disable/revoke rehearsal. Do not send a real invite until the full synthetic rehearsal has passed.

## Repeat the disposable Postgres check

Run `netlify/functions/__tests__/alpha-local-postgres.integration.test.ts` only against a new empty local Postgres database named `synthetic`; the suite creates cluster roles and schema objects, so use an isolated disposable Postgres instance, not a shared cluster or InsightCanvas. Supply its localhost connection as `ALPHA_LOCAL_DATABASE_URL` and run `npm test -- netlify/functions/__tests__/alpha-local-postgres.integration.test.ts`. Destroy the disposable instance afterward. The test uses local synthetic accounts and signed tokens, routes the real Study client to the real handler, and uses Postgres RLS. It substitutes a local JWT key and local database connection for the production JWKS and Supabase pooler, and simulates Netlify deployment metadata; it does not test hosted TLS, Supabase Auth, invitation delivery, or a browser.
