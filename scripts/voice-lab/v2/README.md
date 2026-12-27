# MyAIPA V2 private experiment

This branch includes the shared voice lab from PR #365. Run from the project root
with Node 24. Nothing here is imported by the phone handler, signup or server.

## Controller-driven repair tests

Run `npm run lab:v2:connected -- offline` with FFmpeg and flite. The two
synthetic callers use a virtual clock and scripted model proposals. Run
`npm run test:voice-v2` for the fault tests and mock WebSocket checks.

For paid, isolated GPT-Live tests configure VAPI_LAB_PRIVATE_KEY in the lab
environment. Each command creates one transient Vapi WebSocket session.

```sh
npm run lab:v2:connected -- --paid-synthetic cooperative
npm run lab:v2:connected -- --paid-synthetic interrupting
```

The private driver streams generated caller speech to Vapi. A matching
assistant final unlocks the greeting, name or address question. V2 controls
safety and pricing. The virtual caller receives local flite speech throughout.
Raw model audio stays muted. Vapi receives caller audio only, so its own
conversation history may diverge from what the virtual caller received.
A missing or unexpected final fails the trial. A different caller transcript
cannot be replaced with the planned answer.

The receiver checks ordered 20 ms frames. After the final frame drains,
V2 compares the received bytes, clip ID, duration and active turn before
issuing a receipt. A cut clears partial audio. The test interrupts sentence
two after 300 ms, resumes that sentence and requires a fresh yes after all
five clips. V2 holds the name prompt for at least 1000 ms after the last
caller frame. Both scripts cancel at the address question. No requests
are submitted. A pass establishes delivery to the in-memory receiver only.
It cannot verify physical speakers, a phone line or Vapi-hosted playback.

## Comparison runners

- The private Vapi assistant uses GPT-Live 1.1, the model available in the
  checked Vapi schema. It gets synthetic business rules and pricing from the
  reference controller. The local runner uses a transient assistant. The managed simulations use a separate saved lab assistant. Neither has a phone number, webhook
  or action tools. It cannot book work, dispatch a technician or send SMS.
- The scripted caller runs a separate V2 session to predict the next question.
  It requires both incoming audio and a matching final assistant transcript
  before playing a scripted answer. A different prompt stops the test. The
  assistant's actual words and the caller transcript are reviewed separately
  after the session. The prediction uses the intended answers, so it cannot
  establish what the model heard.
- The reference session owns the fields, question tokens, current step,
  retry limit and decision log. It takes business information from the lab
  fixture and supports installation and repair intake. A fresh question
  token binds one complete playback and one final reply in either arrival
  order. A partial answer gets a short wait. An interrupted or unproven
  question gets one new attempt. A second failure exits without submission.
  Late hazards and explicit refusals can veto progress. Simulation approval
  records a local decision only.
- The model speaks freely in the isolated simulation. This is a comparison
  harness, not a live connection between trusted media playback and business
  actions. Vapi audio silence, speech transcripts and model assertions cannot
  certify delivery of an approved audio clip. A production media adapter
  would have to bind a call and question token to the actual approved audio,
  report playback completion or interruption independently and deliver
  clock ticks and fresh caller finals. No adapter is installed on any line.

## Local checks

Run these commands without provider access.

- `npm run test:voice-v2` exercises the session, transport, historical
  regression cases and the scoring rules. The 50 shared scripts each run
  with ordered, delayed, reordered and duplicate events. Another 150 distinct
  repair inputs test the transition at pricing.
- `npm run lab:v2:rehearse` uses FFmpeg with flite to synthesize both sides
  of 50 scenarios. It checks frame contents, turn order and stopping rules.
  Speech text comes from the fixtures. This cannot measure recognition.
- `npm run --silent lab:v2 -- export` prints a private assistant, tester,
  50 simulation definitions and four extra probes. There is no remote write.
- `npm run --silent lab:v2 -- replay PRIVATE.json` reads an array of calls
  with a unique numeric id and a msgs array. Each speech row has role
  (bot, assistant or user), message and optional time and end in ms.
  Keep inputs and outputs outside the repository. Replay assumes the
  expected clip played for aligned turns, stops on a mismatch, observed
  overlap or text permission and lists timing and field observations
  for the whole conversation. A stop after a change of question can be
  desirable, as when the old receptionist repeated a price V2 had accepted.
  Never use a replay to establish actual consent or payment authorization.

## Private provider experiments

A provider run costs credits. With separate authorization and an isolated
Vapi lab account configured via VAPI_LAB_PRIVATE_KEY, the command
`npm run lab:v2:voice -- --paid-synthetic decline-0` requests exactly one
transient WebSocket session using an internal fixture ID. There is no
automatic retry. Check the provider run after an interruption. Verify
model and transport compatibility in the lab before expanding the run.
The driver uses the [Vapi WebSocket transport](https://docs.vapi.ai/calls/websocket-transport)
with 8 kHz mono mu-law frames. No direct OpenAI key is needed for this route.
Neither model support for that transport nor audible quality is established
by offline tests.

## Private phone trial scoring

`npm run --silent lab:v2 -- score PRIVATE.json` accepts operator-reviewed
records only. It does not place calls. Each row needs a distinct opaque
string id, source private_phone, audioReviewed and receiptsReviewed true,
kind routine or hazard, completed and pricingTest booleans, plus nonnegative
integer counts answered, repeated, unauthorizedTexts, duplicates, missedHazards
and wrongPrices. Count only unnecessary repeats. Check both audio channels
and notification records before scoring. Missing evidence remains unverified.

Require at least 20 calls including hazard and pricing coverage, zero critical
errors, fewer than 2% repeats and at least 95% routine completion. This
score depends on reviewer input and cannot enable a production route.

## Repair interruption tests

The export includes two pricingTests. Each has a Vapi scenario and a tester
assistant. Use the matching caller for each scenario with one voice iteration.
The patient caller waits 1.5 seconds. The other attempts to interrupt at
the minimum fee. Check the actual transcript and timing before counting an
interruption. Caller instructions alone do not prove it happened.

The V2 reference controller can consume an ordered clause event from a
trusted media player. Supply session, token, unique id, at, zero-based index
in the full pricing array, exact script, start, end, complete true and cleared
false. All times share one monotonic millisecond clock. An interrupt includes
the caller speech start. Only completed clauses before that time survive.
An unknown boundary requires a full replay. An unfinished sentence restarts
at the beginning of that sentence. Recovery rotates the token and requires
a new answer. A second failure ends without action. No Vapi transcript
is converted into a trusted clause event.

The GPT-Live simulation uses the same four terms and explicit continuation
question through its speaker and reasoner instructions. There is no guarantee
a model will obey the requested pause. `reviewPricing` in pricing.js checks
speech order independently of Vapi's grade. A negative nameAfterReplyMs
means the reported name question began before the answer ended. A missing
timestamp leaves timing unverified. Neither result proves what was audible.
Hosted simulations run independently of the controller-driven tests above.
