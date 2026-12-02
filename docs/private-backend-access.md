# Private backend access from a phone

This is a manual read-only connection check, not an SMS repair or activation.
It requires the workflow to be reviewed and merged before its first dispatch.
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
4. After the workflow is reviewed and merged, dispatch **Private backend
   access check** from **Actions**, using `main`. The connected coding agent
   can dispatch and inspect this run; no local computer is required.

The probe uses one GET request to the fixed `myaipa-api` service and verifies
the service and workspace IDs. It prints only authentication/identity check
results and HTTP status, never raw responses, names, keys, private settings or
secret values. Denied reads are blocked, not proof of readiness. This public
repository's workflow logs must never contain private operational evidence.

Authenticated access does not establish that the assistant, active gate,
account eligibility, caller confirmation or text delivery is correct. Installing
the automatic tool, enabling sending and running a live test remain distinct
operations. This workflow does not perform them or create Render resources.
