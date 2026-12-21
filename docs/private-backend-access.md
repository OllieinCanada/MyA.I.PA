# Private backend access from a phone

This is a manual read-only connection check, not an SMS repair or activation.
The PR job uses synthetic credentials and does not contact Render.

1. Revoke any Render key that was posted in a chat. Create a replacement at
   https://dashboard.render.com/u/settings?add-api-key for **My Workspace**.
   Grant **Services: Read**. This check needs no other permissions.
2. In a mobile browser, open
   https://github.com/OllieinCanada/MyA.I.PA/settings/secrets/actions/new
   while signed in as a repository administrator.
3. Enter `RENDER_DIAGNOSTICS_API_KEY` as the name. Paste the replacement key
   into GitHub's **Secret** field, then select **Add secret**. Never paste the
   key into a chat, PR, issue, workflow input, or repository file.
4. The connected coding agent can test the prepared branch before merging or
   deploying anything, using the existing **Read post-release verification
   evidence** workflow. Its additional job accepts only a manual dispatch in
   this repository on `codex/private-backend-access-check-20261202`; its normal
   main-only evidence job is unchanged and skips on that branch. Verify the
   run's full head SHA before accepting its result. No local computer is needed.
   After review and merging, the standalone **Private backend access check**
   workflow can be dispatched on `main` instead.

The default probe uses one GET request to the fixed `myaipa-api` service and verifies
the service and workspace IDs. It prints only authentication/identity check
results and HTTP status, never raw responses, names, keys, private settings or
secret values. Denied reads are blocked, not proof of readiness. This public
repository's workflow logs must never contain private operational evidence.

The bootstrap also passes `--check-control-access` to probe read permission
for the named non-secret `SMS_AUTOMATIC_NOTIFICATION_ENABLED` control. It
reports HTTP status only and never consumes the value or an error body. This
optional probe requires **Environment variables and secret files: Read**; a
403 records denied control access while preserving the verified service check.
If the named control returns404, the probe checks the environment collection's
HTTP status without consuming its body. A readable collection does not prove
that the named control exists or that notifications are enabled.

Authenticated access does not establish that the assistant, active gate,
account eligibility, caller confirmation or text delivery is correct. Installing
the automatic tool, enabling sending and running a live test remain distinct
operations. This workflow does not perform them or create Render resources.
