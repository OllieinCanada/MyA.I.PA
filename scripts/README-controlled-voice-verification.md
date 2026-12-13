# Controlled assistant setup and live-call evidence

`npm run test:controlled-voice` exercises intake, transcript timing, the
assistant-request response contract, the HTTP bridge and read-only verification.
The contract fixture is a focused snapshot of Vapi's public OpenAPI DTOs, with
its retrieval date and source SHA256. It validates emitted field names, primitive
constraints, server-event enums and the native endCall shape; it is not a full
validator for every referenced provider configuration or proof of live acceptance.

The controlled response omits the unsupported `endCallFunctionEnabled` override,
including when inherited from an older response. Its existing native endCall
tool and one blocking goodbye remain. Saved assistant settings are not rewritten.
Explicit empty `toolIds` and `toolRefs` prevent a saved legacy endCall reference
from being combined with that native tool on the controlled call.

After an approved deployment, inspect a new inbound call with:

```sh
node scripts/verify-controlled-voice-call.js \
  --call-id=EXACT_PROVIDER_CALL_UUID --phone-id=EXACT_PROVIDER_PHONE_UUID \
  --business-id=EXACT_BUSINESS_ID --release=FULL_DEPLOYED_COMMIT_SHA \
  --after=DEPLOYMENT_FINISHED_UTC \
  --require-notifications=true --require-report=true
```

Use the supported authenticated operator environment; never paste credentials
into arguments or output. This helper only reads evidence. It cannot create a
call, resend a message, or repair a record. A server-selected call may omit an
assistant ID only when the exact phone and one saved call prove the signup's
business binding. Conversation start, positive duration, normal ending and a
truthful saved completion remain required.

Notifications require call-linked message IDs, exact recipient/sender tails,
one message per role and carrier delivery evidence. Signup setup tests are not
call-summary proof. Report verification requires separate acknowledged PDF and
full-record documents on this call; the PDF marker must declare one page.
Telegram acknowledgement does not prove human download or reading. Review the
actual transcript, saved fields and PDF separately before accepting spoken
behavior. Do not infer success from a generic carrier-completed reason.

Call306's retained evidence proves an assistant-request failure followed by the
phone's six-second Say fallback. The unsupported field was introduced by PR326,
but the original provider rejection detail is unavailable. This repair removes
that concrete contract defect; a post-deployment real call is still required to
establish that it resolves the observed setup failure.

The audit also retains valid dotted provider ending codes and reports known
assistant-request failures as setup failures in its one-page PDF. A later generic
carrier-completion update cannot erase an earlier observed setup failure. Missing
speech remains explicitly unavailable; no transcript is reconstructed. These are
passive reporting changes and never replay a call, text or Telegram attachment.

A connected call ending with
`call.in-progress.error-providerfault-custom-llm-llm-failed` is a failed reply,
not an all-clear because no tool ran. The one-page report flags that failure,
shows the last retained agent/caller exchange in time order, and separates the
known ending from an unavailable backend cause. Existing queue deduplication
still governs the PDF and full record; this change never replays old alerts.

The protected exact-call log reader also projects bounded controller error codes
and request identity-presence checks from the linked provider log. It excludes
headers, credentials, caller words and system prompts, and does not turn a
provider-side log into independent proof of backend receipt. Controller rejections
log the code and a hashed call reference without raw identifiers or answers.
These diagnostics do not relax admission, authorize a resend, or establish the
precise cause until the actual call-linked error is observed.

The decision tracker stores the controller's current step, selected next step,
fixed rule code, changed field names, input/value hashes and rule/app versions
in the same transaction as each accepted state revision. The audit then takes
a separate scoped read. A tracker row requires matching revisions, input hash,
value hash and callback state; an older transcript never supplies a guessed
reason. The one-page PDF highlights a pause/stop and related progress in simple
words. The companion full record keeps every retained step, source identifiers,
observed times, hashes and versions. These records describe explicit backend
rules, not private model thoughts or independently reviewed audio.

Generate a local example with no real calls or texts:

```sh
node scripts/replay-controlled-voice.js --scenario=decision-tracker --out=/tmp/decision-report
```

The example includes one unclear city answer followed by Welland and the
callback assent “Yes, you may.” It is visibly labeled as an example.


## Final answer updates and missing completion

A strictly longer final answer can revise the original intake field only when
an authenticated provider conversation proves the same answer start, prior
history and nondecreasing end time. Exact final fragments may corroborate that
conversation; invented, retimed, clipped or merely similar words do not. The
controller restores the original step's draft before interpreting the completed
answer. It cannot reuse this path for text permission or a submitted request.
If the next question has already started speaking, its pending identity stays
and the update does not speak the question again. An observed interruption
after that question was selected instead permits one complete retry. Hazard and stop rules still
run before ordinary intake.

An unverified final answer returns a valid silent completion while waiting,
rather than an HTTP error that a voice provider may treat as fatal. Three
unresolved attempts for the same input return a polite native endCall. Neither
waiting nor stopping authorizes a save or a send. This is a bounded recovery
contract, not proof of provider scheduling or a successful real call.

Generate the full HTTP rehearsal and one-page PDF without calls or texts:

```sh
node scripts/replay-controlled-voice.js --scenario=answer-refinement --out=/tmp/answer-refinement
```

The private QA caller's proposed timing patch lives in
`scripts/qa-caller-timing.js`: wait for the other party, a two-second speech-start
delay, and a three-second endpoint wait for a recording notice that does not yet
contain the opening help question. `assess()` rejects a test when the greeting
is incomplete, timestamps show overlap, or the inbound first answer lacks the
ceiling-fan request. Provider timestamps are not independent audio review.
These settings mitigate the observed greeting overlap; they cannot guarantee
all pauses. Verify their live readback and the next authorized test separately.
The helper never changes settings or launches a call by itself.

Timing reference: https://docs.vapi.ai/observability/simulations-configure-ai-tester#configure-the-ai-tester
API shapes: https://api.vapi.ai/api-json (`StartSpeakingPlan`,
`CustomerCustomEndpointingRule`, `RegexOption`).
