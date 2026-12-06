# Study Library alpha: verification and rollback

This is an operational checklist, not evidence that the alpha is ready. Use the
existing InsightCanvas Supabase project and a dedicated alpha site. Keep the
public site browser-local and existing deployment previews private. Never put
passwords, one-time codes, service credentials, message bodies, or invite URLs in
logs, screenshots, tickets, or this file.

## Delivery prerequisite and fallback

As of this review the InsightCanvas project is active, but the available
Supabase connector does not expose its Auth SMTP settings. **Whether custom SMTP
is configured is unknown.** An authorized project administrator can inspect
Authentication > Emails > SMTP Settings without changing them or disclosing
credentials. The [Supabase SMTP documentation](https://supabase.com/docs/guides/auth/auth-smtp)
states that its built-in sender only delivers to addresses belonging to the
project team. Do not add the tester to the team or change shared mail settings.

If custom SMTP is absent, or an actual outside-inbox test fails, an operator
can use a separately controlled, trusted sender to deliver a Supabase-generated
one-time code. An authorized backend operator generates an invite or magic-link
code using the Auth admin `generateLink` API, sends the code privately to the
verified intended address through the trusted sender, and the recipient enters
it in an alpha-only code acceptance flow that calls Supabase `verifyOtp` with
the matching email and token type. Use the existing project and the exact alpha
redirect. Admin credentials and generated codes stay server-side and out of
logs; codes are short-lived and single-use. Never deliver a password this way.
This fallback requires a trusted sender and a compatible code-entry flow; it is
not a claim that either exists or has been tested. Do not send the real invite
until the outside-inbox acceptance and repeat sign-in path have actually passed.
See [Supabase generateLink](https://supabase.com/docs/reference/javascript/auth-admin-generatelink)
and [verifyOtp](https://supabase.com/docs/reference/javascript/auth-verifyotp).

## Acceptance checks

Record date, deployed commit, environment, and pass/fail for each check without
recording secrets or actual message contents. Use synthetic CSV rows and a
disposable inbox that is not a member of the Supabase organization. A mock,
local inbox, successful request, or provider log is not proof of delivery.

1. Confirm the dedicated alpha URL is the exact allowed Auth redirect, signup is
   still closed, the allowlist contains only intended test subjects, and the
   production and preview settings have not changed.
2. Invite the disposable outside address. Observe the message arrive in that
   inbox, accept it, and complete the alpha account setup. Mark delivery and
   acceptance separately. A request accepted by an API alone is not a pass.
3. Sign in through the alpha, import a small synthetic CSV, and reopen the saved
   study with its expected title, fields, and rows. Sign out, sign back in,
   and reopen the same study again. Verify it is account-backed rather than
   browser-local; use a fresh browser context if needed.
4. Sign in as a valid but uninvited identity and attempt the normal Study
   Library flow. Confirm account-backed study listing and access are denied,
   including direct API attempts. Confirm the browser-local public experience
   still works and existing previews remain private.
5. Revoke the disposable account and repeat the access attempt. Check that the
   account cannot establish a new session or access the alpha, including with a
   previously issued token, subject to the token revocation limitation below.

## Disable and revoke

1. Set `EXPLORE_ALPHA_ENABLED` to `0` on the dedicated alpha site and deploy the
   changed configuration. Verify that requests using an existing authenticated
   session now fail closed. Remove the UUID from `EXPLORE_ALPHA_SUBJECTS` as
   well; do not alter the public site or preview restrictions.
2. In InsightCanvas Auth, identify the disposable test user by its verified
   subject ID and revoke its sessions/sign it out and disable or delete that
   user. Never delete an existing unrelated account. Retain or remove synthetic
   studies only after verifying their ownership; do not reset the database.
3. Verify denial of fresh sign-in and of access with an existing session. Supabase
   notes that deleting a user does not immediately invalidate already-issued
   access tokens; until expiry, the server-side deny switch and allowlist must
   remain in force. Do not rely on deleting the user alone as an immediate kill
   switch. Remove any synthetic artifacts through the app's scoped operations.

## Evidence as of this change

InsightCanvas project existence and healthy status were read through the
Supabase connector. SMTP configuration, outside-inbox delivery and acceptance,
the hosted alpha journey, uninvited-user denial on that deployment, and rollback
have **not** been verified. A local or mocked check must be reported separately
from these live checks.

On 2026-12-06, read-only inspection found the old QA role could not log in and
lacked the required Study table privileges. A separate alpha role and restrictive
policy are now proposed in [the unapplied migration](validation/study-alpha/README.md);
hosted provisioning and pooler connectivity remain unverified. The dedicated site
had no published deploy or production environment variables. The connector does
not expose the project's Auth redirect allowlist or SMTP configuration, and no
Supabase management credentials were available to inspect them. An authorized
administrator must check those settings; no shared settings or grants were
changed. A disposable mailbox and headless browser were available, but neither
delivery nor acceptance could be tested without a configured hosted alpha and
Auth administration access.
