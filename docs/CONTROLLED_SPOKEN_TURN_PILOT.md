# Controlled spoken turn pilot

Status: offline executable prototype. It is not mounted in the application,
enabled on a phone number, or integrated with Vapi playback events.

The current model receives a backend instruction and composes the spoken reply.
This pilot replaces that last composition step with a literal sentence selected
by code after a successful backend save:

`final caller event -> limited interpretation -> existing record validator/save -> approved sentence -> completion payload`

No second model rewrites that sentence. The pilot reuses
`server/testoneRequestRecord.js` with a synthetic transaction store rather than
creating another production intake database or bypassing its schema.

## Run and review

```
npm run test:controlled-spoken-turn
npm run --silent rehearse:controlled-spoken-turn > /tmp/controlled-turn-report.json
```

The rehearsal prints synthetic JSON, with each user input, proposed patch,
previous/saved fields, decision reason, chosen sentence and simulated playback
result. A separate observation list captures partial, duplicate, deferred and
refused inputs without advancing intake. Capture is bounded at 500 observations;
`omittedObservations` explicitly counts further observations.
Seeded facts represent previously completed intake and are identified
separately. They are not claimed as extracted from the first replayed sentence.
No provider calls, text messages, Telegram messages or PDF changes occur.

Examples covered by the executable rehearsal:

| Input | Literal response / saved result |
| --- | --- |
| I'm looking to get a ceiling fan fixed. | Got it—a ceiling fan repair. Is there an electrical safety concern right now? Saves repair and the original work description. |
| I need a ceiling fan installed. | Got it—a ceiling fan installation. Is there an electrical safety concern right now? |
| Ceiling fan. | What would you like done to the ceiling fan? |
| Welland, in the city step | Saves Welland; moves to the callback step without requesting spelling. This is caller wording, not geographical verification. |
| Of course, after the callback question | Existing backend confirms callback suitability; moves to work timing. It does not grant SMS permission. |
| Hi, in the city step | Does not save Hi as a city. One bounded clarification, then pause. |

## Output and ordering contract

- One final event has an ID, monotonic sequence and the ID of the output it
  answers. The future provider adapter must supply trustworthy correlation;
  this cannot be guessed from a late transcript's arrival time.
- Partial transcripts cannot write or produce speech. Repeated final events
  cannot write or emit twice; conflicting ID reuse and stale correlations fail.
- Inputs have no writable `speech`, `callbackNumber`, `nextField` or policy keys.
- An accepted backend save precedes output selection. Backend errors pause;
  arbitrary instruction strings and internal field names are never voiced.
- Planning text or serializing an OpenAI-compatible completion does not prove
  that Vapi/TTS played it. Output starts with playback `unknown`.
- The replay must explicitly supply a matching simulated playback receipt
  before another answer can advance. Interrupted/failed playback pauses; the
  controller does not replay a question automatically.
- The in-memory queue serializes concurrent replay events. It is not durable
  idempotency or evidence of crash recovery. A lost response requires review;
  suppressing a duplicate is not proof the first response was heard.
- Confidence is `not_measured`, never an invented model confidence percentage.

## Deliberate boundaries and remaining integration

This demonstrates controlled text selection and backend writes, not a complete
telephone receptionist. The limited interpreter is not a general language model.
Corrections and unsupported language require another validated interpretation
adapter. Hazards stop the rehearsal; it does not implement the complete emergency
playbook. Repair stops before approved pricing; complete intake stops before the
existing recap/permission/send workflow. Those stops do not claim a failed save.
An unclear callback approval pauses because the existing backend only recognizes
its original exact callback question; a new wording must not bypass that guard.

The controller accepts Testone and signup profile bindings, but the rehearsal's
real backend adapter remains Testone-only. A signup profile replay proves only
reuse of the controller; it does not test new-agent provisioning or signup rollout.

Before live use, implement and test:

1. A durable, scoped output outbox and recovery protocol alongside the intake
   record, with atomic event correlation and bounded retention.
2. An authenticated Vapi custom-response endpoint and trusted final-transcript /
   playback adapter. Verify which playback evidence Vapi actually exposes; use
   `unknown` when it cannot establish completion. The completion serializer here
   proves wire shape only, not provider compatibility, latency or audio behavior.
3. Approved business-specific opening/recording consent, emergency and pricing
   adapters, corrections, recap, the existing single two-text permission rule,
   dispatch and closing. Do not replace backend consent with a model's boolean.
4. Signup record integration plus the same controller for newly provisioned
   assistants, with verified business/phone/assistant bindings.
5. Real audio tests for interruptions, late ASR, hangups, retries and pronunciation;
   independent checks of SMS delivery and Telegram/PDF reporting. Actual heard
   words remain unknown unless the provider supplies sufficient evidence.

The next feasibility test is the Vapi response/playback adapter. If it cannot
provide exclusive output and adequate turn correlation, a direct-speech transport
such as LiveKit or Pipecat can reuse the controller boundary; its behavior must
also be tested. Neither adding a workflow diagram nor passing this rehearsal is
proof of a repaired production call.
