# Shared controlled voice runtime

The implementation serves an authenticated OpenAI-compatible response endpoint at
`/api/integrations/vapi/controlled/v1/chat/completions`. Code selects literal speech;
no conversational model rewrites the response. This is the implementation successor
to the offline prototype in `CONTROLLED_SPOKEN_TURN_PILOT.md`.

## Enrollment and signup

New automatic-notification signup assistants receive the managed controller marker
inside their existing automatic-policy block. Their voice, business facts, phone
mapping and notification receipt remain unchanged. At assistant-request time the
backend selects the custom response endpoint, including the existing private
webhook authentication header. Paid, saved and duration-limited trial routes use
the same response adapter. The verified Testone route uses it too.

Eligibility still requires the exact active business/assistant/phone route, an open
paid or eligible trial signup, and the existing completed automatic-notification
provisioning receipt (or Testone's exact managed gate). A marker or model argument
alone cannot enable sending. Existing calls with no controller session retain their
original notification validation path. `CONTROLLED_VOICE_ENABLED=false` disables
new controller selection; it does not relax an existing controlled send claim.

## Conversation and saving

- Final caller speech must be corroborated by a fresh authenticated transcript
  event. Partial transcripts cannot advance intake.
- PostgreSQL runtime rows scope each call to the verified business, assistant,
  phone, caller and pricing policy. An advisory transaction lock serializes turns.
  The fields commit before the corresponding sentence is returned.
- A known ceiling-fan repair/installation gets its fixed acknowledgement and the
  next missing question. A bare fan gets one work question. Known details are kept.
- Missing city is asked normally; a clear city is accepted without mandatory
  spelling. Unknown replies receive one clarification and then a truthful stop.
- Safety precedes ordinary intake and pricing. A reported hazard receives safety
  direction and closes without promising dispatch or sending routine texts.
- Owner-selected visit/hourly prices are spoken in dollars and cents. Pricing
  agreement is distinct from callback suitability and text permission.
- Work-start and callback preferences remain separate. Explicit no preference is
  recorded for that preference only. Corrections replace the affected field and
  invalidate the old prepared request.
- Recording objections stop collection and close. There is one recap with one
  question authorizing the business and caller texts, followed by a fresh answer.
- The native endCall action speaks a blocking fixed goodbye. The same goodbye is
  omitted from model content, and old phrase-triggered hangups are disabled for
  controlled calls. Actual audio completion still requires a telephone test.

The interpreter is deliberately bounded. It handles the tested service vocabulary,
contextual field answers and explicit corrections; unclear language produces a
clarification rather than a guessed fact. It does not guarantee recognition of
every natural-language expression or validate geography from a city string.

## Permission and notifications

The controller invokes the existing protected automatic sender with empty model
arguments. That sender re-reads frozen canonical fields, verifies fresh permission,
checks the current route and suppression policy, captures the request and uses the
existing per-recipient durable dispatch claims. Unknown/accepted sends are never
automatically retried. A process lost after a sending claim leaves an inspection
case; a later request cannot send it again.

Permission needs matching provider history, positive ordered question/answer
intervals, the expected speech event and a same-turn speech stop, with no observed
interruption/failure or clipped capture. A generated sentence or stop alone is
insufficient. This is provider evidence, not independent proof of what was heard.
Late/corrected answers invalidate the prepared send during fresh sender checks.

The completion result distinguishes request capture, provider acceptance and carrier
delivery. An earlier setup text cannot be counted as a call-summary delivery.

## Reports and privacy

The existing call audit receives explicit `controlled_runtime` exchanges and a
separate scoped database read at the observed revision. Internal controller actions
are labeled; they are not represented as model/provider tool requests. The protected
send invocation/result is retained alongside them, including unknown outcomes.

The full record remains in call details for word testing. The one-page PDF includes
the uncertainty section from PR #325 and continues through the existing Telegram
document outbox. Missing confidence, audio verification or carrier receipts stay
unknown. No score is invented. Transcript/PDF tests do not establish actual spoken
audio, real carrier delivery or live Telegram receipt.

Runtime and event rows expire after two hours for admission. Captured call audit
values retain the existing audit retention policy. The existing report-retention
cleanup also removes expired controller/event rows in bounded batches.

## Verification and release

Run `npm run test:controlled-voice`, the existing phrase/notification/audit suites,
and `npm run test:backend`. Source changes are repinned for fresh sealed CI; a pin
is provenance, not release authorization. Tests exercise the actual HTTP response
route, real validators/sender and synthetic database/provider transports.

Commit/push prepares the implementation. It does not merge, deploy, modify current
provider settings or initiate paid calls/messages. After authorized deployment,
verify recorded telephone calls on Testone and a fresh signup, both carrier-delivered
texts linked to the call, and the actual one-page PDF accepted by Telegram before
claiming the live call experience repaired.
