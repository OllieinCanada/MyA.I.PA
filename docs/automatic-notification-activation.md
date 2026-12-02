# Activate confirmed-call notifications for one business

The admin-only POST `/api/admin/automatic-notifications/activation` supports
`preview`, `apply` and `inspect`. It does not send texts, replay old calls,
change billing, modify a phone route or enable global runtime flags.

Requests require the existing signed-in admin session, allowed Origin,
JSON Content-Type and `x-myaipa-editor: 1`. Provide an exact numeric
`businessId` and canonical `signupAttemptId`. The server reads all signup,
business ownership, assistant, isolated legacy tool, phone and active gate
evidence itself. Current account eligibility, owner bindings, authenticated
webhook and a complete idle-call check are required. Unknown custom prompt
content or pinned tools stop migration for review.

1. Deploy the reviewed implementation through the normal release process.
2. Inspect effective runtime settings. Enable automatic notifications and
   dispatch only with an explicitly reviewed business allowlist. Preserve
   other entries; if global enablement would activate other businesses,
   stop and resolve that scope separately. No endpoint edits these flags.
3. Submit `action: preview`. Check `runtimeReady`, the proposed callable name
   and the returned `planDigest`. Previews expire after60 seconds and are
   bound to the admin session, exact source and deployed release.
4. Submit `action: apply`, the same target and `planDigest`, plus
   `confirmation: ACTIVATE_CONFIRMED_TEXTS`. The endpoint rechecks source,
   runtime switches and authorization before publishing the merged model.
   It leaves the old reusable tool intact and preserves unrelated model
   fields and tools. The existing guarded publisher updates the active gate
   snapshot and verifies its fingerprint.
5. Treat `configured: true` as configuration readback only. A separately
   authorized new call and distinct owner/caller provider delivery receipts
   are needed to establish successful texting.

A durable intent is committed before the provider request. Any uncertain
response, partial publication, lost receipt or worker restart blocks repeat
publication. `inspect` reports the saved phase; it never clears an intent.
An uncertain operation can leave the assistant partly updated: inspect the
provider and gate before deciding a recovery. No automatic rollback or retry
is attempted. There is intentionally no claim of an atomic transaction
across Vapi and the database. A completed intent also blocks reapplication.

The operator client `scripts/activate-confirmed-notifications.js` uses the
existing authenticated admin client. Run it with `--business-id=N` and
`--attempt=signup_...` for preview. Applying also requires `--action=apply`,
the reviewed `--plan-digest=...` and exact deployed `--release=...`. It logs
in normally, verifies the release, obtains a fresh preview and refuses a
changed digest before posting apply. `--action=inspect` only reads the journal.
Keep private targets and preview output in the private operator environment;
never put credentials or raw operator output in public workflow inputs/logs.

Run `node --test tests/automatic-notification-activation.test.js` for modeled
failure and concurrency boundaries. These tests do not prove live delivery
or substitute for the existing real PostgreSQL notification admission suite.

## Private hosted operator

After the implementation is reviewed and deployed, the manual
`notification-activation.yml` workflow can consume the protected
`RENDER_DIAGNOSTICS_API_KEY` on main. It verifies the exact Render service
and workspace, keeps admin credentials in runner memory and never logs them.
It requires a single business in the configured automatic-notification
allowlist and exactly one active signup for that business. Broader allowlists
require a separately scoped operator procedure.

Dispatch preview with the exact deployed release and an RSA public key.
The downloadable result is encrypted; keep the private key off GitHub.
Inspect the decrypted target and preview before dispatching apply with its
reviewed digest. Apply obtains a fresh session-bound preview and refuses
changed source or release. Operations are serialized, never automatically
retried, and do not edit environment settings or initiate calls/messages.
The workflow is manual and main-only; pull requests cannot consume its secret.

## Webhook authentication evidence

Activation verifies that the one POST voice route mounts the normal webhook
authenticator first and that the backend has a configured expected secret.
Visible provider credentials must match it. Provider responses can omit
credential values; that omission is reported as `providerCredentialValueVerified:
false`, while backend authentication remains enforced. Existing phone routes
and credentials are preserved. This proves the authentication boundary is
enforced, not the value of an undisclosed provider credential or delivery.
The separately authorized fresh-call test remains necessary for end-to-end
verification. Missing guards, duplicate or misordered routes, missing backend
authority and visible mismatches refuse activation.
