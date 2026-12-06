# Testone structured request v4

The reviewed call's callback answers reached the receiver, but the agent repeated
the question and omitted callback timing from the send arguments. The prompt
called timing optional while the request saver required it. This revision adds
a Testone-only durable intake record and preflight using the actual capture
validator. It is not a global notification or voice rollout.

`manage_testone_request` updates facts incrementally, returns saved facts and the
next missing field, and prepares a frozen snapshot before recap/permission. No
provider client is used by this tool. RuntimeStore records are call/route/caller
bound, guarded by PostgreSQL advisory locks, revision checked, idempotent by tool
ID and argument hash, and expire after one hour. They store request fields plus
history hashes (not copied transcript text). Existing runtime-store retention
still applies; expiry denies reuse and is not deletion of the stored record.

The verified protected Testone snapshot must contain the new marker before this
mode can activate. Other agents and v1-v3 snapshots keep their existing path.
Optional work-start/callback preferences default to explicit `Not provided`;
nonempty placeholders satisfy the existing capture contract without inventing a
time. Callback timing updates need their own caller statement/question context.
Overlapping identical provider transcript events are deduplicated only for the
request record; distinct replies remain distinct. A confirmed callback-number
answer is returned to the agent so it can move on. Prompt behavior still needs
controlled live-call verification; no guarantee of perfect model compliance.

Preparation uses the shared durable-request validator. Submission uses the
prepared fields, rejects mismatching supplied fields, checks unchanged history,
requires a fresh confirmed recap and the existing explicit text-permission guard,
and rechecks the revision before capture/dispatch. Any record correction clears
preparation. Provider claims, suppression, eligibility, authority and uncertain-
outcome fencing remain unchanged; this tool cannot send or authorize messages.

Release with the exact deployed main SHA: run `testone-conversation-v4.yml`
preview, privately review the candidate/digest, then apply that unchanged digest.
The source hash is the verified v3 prompt. Publication reuses ownership/lifecycle,
idle-call, encrypted backup, exact tool-schema and provider/protected-snapshot
readback checks. The extra tool is allowed only with the v4 marker and exact
schema. No routes, voice, speech timing, prices or recipients are changed.

Validation: focused record/sender/publisher tests, full backend suite and full
exact-head CI. The confirmed-request PostgreSQL workflow additionally verifies
real concurrent revision fencing and rollback on context drift in an empty,
execution-owned CI database. No historical call is replayed or text resent.
