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

## Origin of the invalid-field failure

The specific status/input mismatch first appears in
[PR #314](https://github.com/OllieinCanada/MyA.I.PA/pull/314), commit
`303873e8d74d7e0f18130e5810fbe13c9d205921` (December 6, 2026).
That change introduced the private intake tool. Its `missingFields` included
`callbackNumber`, while its writable schema deliberately excluded that name:
number suitability was computed from the conversation and the trusted incoming
number. The prompt mentioned an empty update, but the generic reply said to ask
the next missing item without separating writable fields from server checks.
The send tool visible to the same assistant inherited `callbackNumber` and
`rawPhoneNumber` from the composite notification schema. Those names were valid
there but not in the newly added intake tool. The observed model requests used
`callbackNumber` and then `rawPhoneNumber` as intake write fields; both correctly
failed validation. This is a cross-tool contract mismatch, not a database
storing a phone number in the wrong column. This establishes the conflicting
contract and the requests it produced, not the model's hidden reasoning.

[PR #316](https://github.com/OllieinCanada/MyA.I.PA/pull/316), commit
`65e67233ce726a79d97acc07a92b579b16191430`, introduced the v5 timing-state
validator that returned the observed `notification_record_timing_answer_unproven`.
The original v4 module also rejected absent callback speech evidence, using
`notification_record_callback_preference_unproven`; therefore this is not proof
that transcription races first began in v5. The v4 README already documents
repeated callback questions before v4. Do not attribute every earlier loop to
PR #314 or claim the first-ever occurrence is known.

Original record modules from both commits were exercised with synthetic bound
calls and isolated test dependencies. Both exposed a non-writable
`callbackNumber` missing item, rejected an attempted write to it, and failed to
recognize ordinary "Of course." Number-field rejection is intentional; accepting
model-supplied phone-number aliases would change recipient authority and is not
the repair.

The repaired reply keeps legacy status labels for compatibility and supplies an
exact `nextUpdate` envelope instead. For callback suitability it contains empty
fields and the current revision. For a completed timing answer it contains the
caller's wording, checked by the same timing validator used on save. This is a
proposed update, not a write or SMS authorization. Once a callback question has
been asked, `nextQuestion` is null; the assistant must use the completed answer,
not ask the same question again. The bounded final-history wait now handles
ordinary callback-number answers as well as timing answers, outside the database
transaction. Replay of the same operation does not advance the saved revision. Stale and
replayed updates do not receive a new write proposal from their old history; an
explicit fresh inspect is required to construct the next revision-bound update.

## Follow-up audit: one submission question and one saved source

The December 12 follow-up audit reproduced three remaining defects: ordinary
callback suitability rejected "Yes, you may", the custom Testone v5 path still
required a separate recap answer before text permission, and an unrelated later
tool update could reclassify already proven ceiling-fan work. The notification
tool also still advertised phone aliases that were invalid in the intake tool.

The verified recovery route now recaps prepared facts and ends that same turn
with "May I text the business these details and send you a confirmation?"
There is one submission question and one approval for both recipients. The
prepared-history guard accepts this new sequence and retains the old separate
sequence for already-running calls. A missing recap, incomplete question,
correction, refusal, changed prepared prefix or conflicting copied field still
blocks sending. Recovery replies and inspection of a prepared record use the
same single-question instructions.

For exact known Testone tool schemas, the transient notification tool accepts
empty arguments only. The backend reads the frozen prepared record, preserving
job description, location, work-start and callback preference instead of asking
the model to reconstruct them. This removes both phone aliases from the visible
submission schema. Unknown custom schemas remain unchanged. Both full-duration
saved routes (trial and paid) receive the same verified prompt and tool overrides.
No stored provider configuration is republished by this change.

Ordinary callback assent accepts "Yes, you may", "Yes, of course" and "You may"
without granting SMS permission. Saved fan work survives unrelated name/address/
timing answers and older shortened histories; a repeated bare fixture retains
its symptom. Explicit new work/corrections continue through the existing intake
path. This is bounded protection for the fixture controller, not a general
semantic proof for every caller phrase or every model-generated patch.

The bounded permission-history wait also supports the known delayed final clause
after a byte-bound recap. A changed recap or a final caller withdrawal cannot
release that wait. Synthetic end-to-end tests run the real record and sender,
validate the captured request, and admit exactly one stub message per recipient.
These prove backend decisions and admission, not audible phrasing or carrier
delivery. Speech still comes from the model: exact wording and one-question
behavior require a post-release call check. No live call or SMS was made.

## Transcript-only permission edge cases

A release test exposed two pre-send refusals after otherwise completed intake:
one utterance appeared as overlapping "Yeah." and "Yes, please." provider
transcripts, and another full permission question was joined to its recap by
a comma. Both retain the complete two-text question; neither should require
a different phone number or a second confirmation question.

The candidate projection retains the latest of exactly two affirmative
versions only when their matching provider intervals overlap, both begin after
the complete question ends, their raw words/roles match the normalized source,
and there is no later caller turn. Separate answers, refusals, corrections,
uncertainty, missing timing and incomplete questions retain their refusal.
The original transcript and diagnostic indexes are preserved. A comma may
delimit the existing final permission clause, including during the existing
byte-bound late-clause reconciliation; it cannot rewrite the recap.

Invalid-argument guidance now explicitly names expectedRevision for every
action, including inspect. The required schema, read/write validation and
revision fences stay intact. A model can still submit invalid arguments; the
server rejects them and the report records that outcome.

Run npm run test:testone-phrases. The added regressions exercise real prepared
intake and the sender with synthetic transports: one capture and one message
per role after valid approval, no duplicate send, and zero request/provider
effects for rejected evidence. Private offline replay of captured provider
artifacts is diagnostic evidence, not a replayed webhook or delivery proof.
Fresh exact-head CI/review and a separately authorized corrective release
remain necessary before claiming the new edge cases work live.
