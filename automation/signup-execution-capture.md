# Signup execution capture rollout

This is a diagnostic improvement, not proof that the customer signup failure is fixed.
Do not replay a signup, purchase a number, send a message, or apply recovery to
validate this release.

## What is proven

- Isolated Make runs on 2026-11-30 showed that `error.message` contains the generic
  validation failure while `error.detail` names the failed parameter.
- The framed text from `server/makeExecutionError.js` was evaluated in Make and
  preserves the type, detail and message without serializing an error collection.
- Local authenticated HTTP, tracker and workbook tests consume that observed
  text. CI separately exercises disposable PostgreSQL persistence and browser UI.
- The isolated Make test scenario remains inactive. These tests do not establish
  a historical customer's cause or prove live Make-to-backend reporting.

## Controlled enablement

1. Complete exact-source CI and release the backend plus its tested website build.
   Capture defaults OFF (`SIGNUP_EXECUTION_EVIDENCE_ENABLED=false`). No schema
   change is required. Release approval is not permission for a customer retry.
2. Obtain a fresh live blueprint privately. Never commit its credentials. Use
   `scripts/prepare-make-execution-capture.js` with the exact source checksum.
   Stop if the live shape differs; do not overwrite newer transport fixes.
3. In an isolated provider-disabled scenario, validate the generated reporting
   modules and logger-only Resume handlers. The original purchase/assistant
   failure responses must remain terminal. The existing Tools canary proves the
   error text, not this HTTP/Resume path.
4. Ensure Parse JSON module 21 exposes `observation.id`, `observation.issuedAt`
   and `observation.token`. Keep original signed authorization and duplicate
   protection unchanged. Reports are observations, never provider authorization.
5. Enable the backend flag and apply only the reviewed reporting changes to Make
   in an authorized maintenance window. Verify capture with a provider-disabled
   synthetic request, then verify the tracker reads a durably saved exact-run
   event. A missing or failed observation must remain unknown, not green.
6. Monitor evidence-writer drops and database load. The writer admits at most
   12 pending observations and never retries; reads allow at most two outstanding
   queries. Storage currently has no automatic retention deletion, so audit its
   growth before leaving capture enabled indefinitely. Disable capture if it
   adds unacceptable load. Do not extend signup/provider timeouts to hide it.

## Rollback and limits

- Disable the backend flag and restore only the verified original Make reporting
  wiring. Do not change provider resources, signed context or signup receipts.
- Evidence can be absent before authentication/context binding, during process
  loss, or when the database/reporting path is unavailable. Coverage gaps are
  displayed explicitly. Non-echoed provider fields are not independently proven.
- The workbook export endpoint returns redacted rows; it is not a Google Sheets
  automatic writer. The private demo workbook is not a connected live monitor.
  Do not widen its sharing or label synthetic rows as customer results.
- Never print credentials, tokens, customer contact values or full request bodies
  when checking a live configuration.
