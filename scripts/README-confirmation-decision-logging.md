# Receiver confirmation diagnostics

The automatic notification receiver emits one `[voice:confirmation-check]` JSON
record per authenticated invocation. Logging runs in a best-effort side channel:
it cannot authorize a send, change a tool response, delay on an asynchronous
observer, or retry a failed/uncertain request. No new environment setting or
provider configuration is required after the backend release is deployed.

To inspect a fresh call, obtain its Vapi call ID and compute the existing opaque
reference locally:

```sh
node -e "console.log(require('node:crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" CALL_ID
```

Use the connected Render log reader to filter backend application logs by that
hash and `[voice:confirmation-check]`. `toolReference` hashes the tool invocation
ID to distinguish attempts within one call. Normal Render log availability and
retention apply; these are diagnostics, not durable delivery receipts.

Each record contains fixed enums, booleans and bounded counts only:

- `received` means the conversation guard was not evaluated. Artifact presence,
  content-type/conflicting-field counts and timestamp state help distinguish
  admission failures. Consult `resultCategory` for the outcome category.
- `conversation_guard` records the actual normalized history assessment.
  `inputMessageCount` versus `normalizedMessageCount` identifies normalization
  such as coalescing independently affirmative caller chunks.
- `boundQuestionCount` counts complete combined questions matching the trusted
  `call.customer.number`. Tool-argument phone numbers cannot supply that binding.
- `assistant_after_approval` means the pair was allowed before the last assistant
  turn, but the unchanged guard rejected the full history. Fixed acknowledgement
  categories distinguish `1 moment`, `one moment`, `give me a moment`,
  `just a moment` and `other` without exporting the utterance.
- `additional_user_turn`, `user_not_clear_approval`, `no_recognized_question` and
  `refusal_correction_or_uncertainty` describe structural reasons for refusal.
- `guardAllowed` describes only the conversation check. Later callback,
  eligibility, routing, pricing, suppression and dispatch checks still apply.
  `resultCategory: callback_correction_required` identifies that later refusal.
  Neither `guardAllowed` nor `actionAttempted` proves message delivery.

No caller number, name, address, job details, conversation text, system prompt,
headers, credentials or raw call/tool IDs are logged. Unsupported values are
excluded rather than stringified. Diagnostics never weaken the current consent
rules: for example, a numeric `1 moment.` still rejects today; logging merely
identifies that condition so a separately tested repair can be justified.

This captures future receiver decisions after deployment. It cannot reconstruct
an old missing snapshot. Use a fresh legitimate call with the caller's consent;
do not replay an old job, resend its texts, or initiate a test call without the
separate authorization those actions require.
