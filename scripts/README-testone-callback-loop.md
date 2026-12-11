# Testone callback-loop recovery

The reviewed call contains real `manage_testone_request` failures, not merely
spoken claims of failure. The model submitted `callbackNumber`, then
`rawPhoneNumber`, neither of which is a writable intake field. Both returned
`notification_record_arguments_invalid`. A callback preference update returned
`notification_record_timing_answer_unproven`; preparation subsequently returned
`notification_record_intake_required`. Pricing bookkeeping was also missing.
Private call identities, transcripts and provider results stay outside Git.

This agrees with the electrician playbook's one-question, truthful-result and
preserved-handoff rules, and the earlier v3/v4/v5 studies of repeated callback
questions, optional preferences and durable intake. The immediate problem is the
contract between model, tool schema and speech history. Rule count alone does
not explain these concrete failures. Two tools expose different field sets;
ordinary number suitability is not a writable recipient or SMS authorization.

The recorded call contains the v5 callback rule and lacks the v6 inline marker.
The saved-assistant/full-allowance path previously bypassed that adapter. Known
Testone snapshots now supply the known prompt/history adapter through Vapi's
per-call assistantOverrides on full-allowance trial and paid calls. The saved
assistant ID stays intact, as do voice, call duration and webhook server settings.
Trial reservation and blocking still run first; paid calls acquire no trial lease.
Other businesses and unknown layouts retain their saved-assistant response.
The model/provider and known system prompt come from the owned snapshot; tools
are not replaced. No provider read or stored-assistant update occurs.
Vapi's documented inbound override and merge contract is at
https://docs.vapi.ai/assistants/assistant-overrides .

The known Testone v5 inline snapshot now receives one replacement callback
contract in the existing natural-intake adapter. It specifies empty-field
updates for number suitability, correction of schema mistakes without demanding
another phone number, one bounded recovery cycle, and pricing bookkeeping that
must not be asked as a caller question. Ordinary “of course” and “use this number”
answers are recognized only by the callback checker, never by the SMS guard.
The timing classifier examines the final question rather than an earlier
callback-error preamble before a work-start question.

A Testone timing update sent before its final answer exists can wait at most five
seconds outside the database transaction. Completion requires matching verified
call/assistant/phone/caller identity, unchanged spoken prefix, a completed
non-overlapping next user turn, and the same authenticated final-user transcript.
Only pending requests hold speech in memory: 16 calls and two waiters per call.
Timeout, missing/cross-process events, changed history or exhausted bounds keep
the existing refusal. All original access, revision, preparation, context and
send checks run afterward. This mechanism cannot authorize or send texts.

The provider timeline places the rejected callback tool completion before the
caller's final transcript. That supports the timing-race hypothesis, but the
exact original backend request history was not retained; the final call artifact
is not an exact historical webhook replay. Synthetic tests prove the narrow
missing-final-answer recovery, not every possible provider transcription race.

Run `npm run test:testone-phrases` and the full backend suite. The regressions cover
real intake execution, unsupported fields, separate callback/work timing, late
final history, negative identity/history cases, bounded resources, and denial of
sending without separate explicit text permission. Exact-head SQL/browser/CI
and review remain necessary. This source change does not republish a stored
assistant, replay a historical call or send a test message.
