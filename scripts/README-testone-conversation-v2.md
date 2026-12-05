# Testone conversation v2

This revision replaces the verified v1 prompt, rather than appending another
override. It preserves the reviewed business context, selected $100 visit/$10
hourly rates, free-quote choice, safety section, greeting, model, voice, function
schema, end-call tool and recipients. The prompt has one pricing explanation,
direct repeat handling, bounded name/spelling/hearing recovery, side-conversation
handling, one additions question, a recap check and explicit permission for both
texts. A complete approved permission question must not be asked again.

The backend selects v2 only from the exact Testone business/assistant/phone and
the version marker in its verified, server-owned trial snapshot. Tool arguments,
caller utterances and another business cannot enable it. V1 remains compatible
until the v2 snapshot is published. Under v2, legacy generic send questions,
draft approval and incomplete two-text questions refuse. Missing job facts or
Yes-as-callback refuse before capture/dispatch. Existing refusal, correction,
freshness, suppression, eligibility, recipient, claim and duplicate rules stay
in force. Intake checks do not prove that every model-supplied fact was spoken.

## Release and publication

1. Validate and land the exact approved PR, including the backend. Deploy the
   merged source and verify Render live plus readiness's exact release SHA.
2. Run `Consolidated Testone conversation v2` on main with action `preview`,
   the deployed SHA equal to the workflow source SHA, and an operator-owned
   RSA3072/4096 public key. The source check prevents publishing the new wording
   over an old receiver that cannot recognise it.
3. Privately decrypt/review the candidate and digest. The original prompt must
   match the exact privately reviewed v1 hash. Changed facts, choices, tools,
   ownership, active calls or lifecycle refuse publication.
4. Apply that unchanged digest. The shared operator saves an encrypted original
   model, changes the existing model once, verifies it and publishes/read-backs
   the protected snapshot. No phone routes, other agents, credentials, calls or
   SMS are changed by this operator. An uncertain provider/snapshot result must
   be inspected, not blindly retried.
5. Run a fresh controlled call only with separate call/message authorisation.
   Verify actual speech, request fields, one invocation and recipient receipts.
   Unit/CI success and provider publication are not voice-behaviour proof.

## Timing investigation

The existing encrypted exact-call diagnostic now projects bounded provider
message timing and recording-availability/configuration flags after exact-call
ownership checks. It exports no media URLs, raw config or credentials. Missing
values remain unknown, and audio is never marked reviewed. This can help locate
interrupted turns without fabricating a TTS/transcriber/endpointing diagnosis.
Speech timing is intentionally unchanged until call-specific evidence supports
an adjustment; repeat the diagnostic on the two investigated calls after landing.

## Validation

Run `node --test tests/testone-conversation-v2.test.js tests/testone-conversation-pilot.test.js tests/automatic-call-notifications.test.js tests/call-confirmation.test.js tests/combined-call-confirmation.test.js tests/trial-snapshot-publication.test.js tests/call-forensics.test.js tests/call-speech-timing-evidence.test.js tests/call-log-confirmation-evidence.test.js` and `npm run test:backend`, followed by exact-head full CI.

The call scenarios are interrupted pricing, an explicit request to repeat just
the price, side conversation, a misheard name with failed spelling, unfinished
answers, callback correction, a refused permission question, one approved
permission without repetition, partial delivery and uncertain transport. Retain
historical calls as evidence; never replay their requests or resend their SMS.
