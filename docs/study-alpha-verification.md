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

### Private operator delivery for a later rehearsal

This procedure is not authorization to generate or send an invite in the current
run. Before a future rehearsal, an authorized operator must verify the recipient
is a disposable outside-team inbox and confirm that a separately approved sender
is available. Keep shared SMTP settings unchanged; if no approved sender exists,
mark delivery blocked. No message has been delivered or accepted in this run.

1. In a trusted private operator environment, use Supabase Auth admin
   `generateLink` with type `invite`, the disposable recipient, and the exact
   `https://ecofocus-study-alpha.netlify.app/` redirect. This is an admin action
   that creates or manages an Auth user; never expose its admin key or create a
   public admin endpoint. Use a secret manager and a non-logging process. Never
   place the address, response, code, link, key or message in logs, terminal
   transcripts, screenshots, tickets, traces, or source control.
   Use the returned `email_otp` with `verifyOtp` type `invite` on the matching
   email address. This pairing was confirmed with a disposable local Supabase
   Auth instance and signup disabled; it has not been verified on InsightCanvas.
2. Obtain the generated user’s verified ID through the trusted admin interface.
   Configure exactly that one UUID in `EXPLORE_ALPHA_SUBJECTS` and the matching
   issuer/subject in `explore_alpha_private.approved_account`. Before activation,
   independently verify both values match the intended account, role scope, and
   exact redirect. Do not use the old QA policy or broader role. Provision the
   dedicated role and TLS pooler secret only through approved admin channels.
3. Deliver only the one-time code, privately, to the verified intended inbox
   using the approved sender. Give the recipient the exact alpha URL separately.
   Never send a password. The recipient enters the matching address and code on
   the alpha's code-acceptance screen, sets a password while signed in, then
   signs out and signs back in. Codes expire and must not be reused; do not
   print or store them. Delivery and acceptance pass only after observing both
   on the outside inbox and the hosted application.

The sender, admin access, role activation, deployed build, outside-inbox delivery
and hosted acceptance are not verified. See
[Supabase generateLink](https://supabase.com/docs/reference/javascript/auth-admin-generatelink)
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
   well, and clear the approved singleton in `explore_alpha_private.approved_account`;
   do not alter the public site or preview restrictions. Disabling the role
   requires stopping its existing database sessions as described in the database
   rollback runbook.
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
lacked the required Study table privileges. The user now reports that the separate disabled alpha role migration is applied,
the exact redirect is saved, signups are closed, and nine dedicated-site settings
are staged with alpha off. Those statements were not independently verified in
this run; do not rerun the migration. Hosted provisioning, pooler connectivity,
and SMTP configuration remain unverified. No shared settings or grants were
changed. A disposable mailbox and headless browser were available, but neither
delivery nor acceptance could be tested without a configured hosted alpha and
Auth administration access.
