# Private receptionist voice comparison

Run from the repository root. These scripts use the existing controlled intake,
stub notification transport, conversation audit and PDF renderer. They contain
no remote runner, credentials, production database client or routing changes.
Both Vapi assistants are separate simulation targets with no action tools.
The classic target is a matched prompt control. Production uses a custom
backend and remains a separate baseline.

## Reproduce the experiment

- `npm run test:voice-lab` tests the cases, interruptions, refusal checks,
  configuration boundaries and offline transcript handling.
- `npm run lab:voice` exercises the 50 shared caller scripts against the
  controlled runtime. Three simulated approvals each require one stub post
  per recipient. Every refusal, uncertainty and safety stop requires zero.
- `node scripts/voice-lab/pair.js` substitutes only the safety prompt
  observed on each voice's first refusal run. Each case gets a new fixture.
  Two early danger reports per arm stop intake. The remaining 48 currently
  stop at the question mismatch, before the rest of the script can run.
  Reusing a single prompt measures the reach of the same validation rule.
  It gives no estimate of failure frequency on real calls.
- `npm run --silent lab:voice -- export` prints both assistant configurations,
  one tester, the two smoke scenarios and 50 reusable scenario definitions.
  This does not launch paid simulations. Use Vapi voice transport with the same
  tester and scenario on each isolated target. Keep all production tools off.
- `npm run lab:voice -- shadow gpt-live-1.1 INPUT.json NEW_DIRECTORY` takes a
  private, synthetic Vapi simulation's artifact.messages array. Use
  `classic` for the control. Keep files outside the repository. The output
  includes a private simulation PDF and a JSON report with the first
  incompatible prompt. Treat the PDF as a transcript review only.

The transcript probe uses synthetic timing to check wording compatibility
up to the first divergence. It halts before processing a permission answer.
It never infers that the caller heard the prompt. No simulation can approve
a real message or prove production delivery. The refusal sequence checker
looks only for the English test phrases used here. A volunteered refusal
must still be respected even when the planned sequence was never exercised.

## Initial decision

Keep the existing route. Vapi's published model schema supported GPT-Live 1.1
at test time. There is no evidence for 1.2 in these runs. Both assistants
passed Vapi's two voice scenarios. Only GPT-Live had one recorded safety
question and a separate text refusal exchange. The conventional transcript
contained two copies of the safety question, and the caller declined texts
before a separate question. Both safety prompts differed from the controlled
prompt, preventing a verified save in the offline replay.

Before testing a release, bind the requested field and exact question to a
single turn, verify independent playback and a fresh answer, then recheck
danger and refusal signals before any action. Keep callback, readback and
text permission separate. Require evidence from an integrated test route for
saved values, the audit, the refusal with zero sends, and an independently
approved positive test with one message per intended recipient. Use repeated
paired samples before drawing latency or cost conclusions.

## Next isolated variant

Use `npm run --silent lab:voice -- export v2` for the prospective pair.
Keep v1 as the original comparison. V2 requests one standalone safety
question on a routine fan installation. It keeps the emergency override
and changes no runtime validation or evidence. Neither v2 voice has run.

With the short question supplied as a synthetic future utterance, the
controller reached the intended outcome in all 50 fixtures. In a separate
probe, both simulated callers' first three replies reached a name retry.
“Please put down Test Caller” and “Sure. It's test caller.” needed another
answer. A new, plain “Test Caller” advanced to the street question in each
case. Keep the name retry visible until tested with real speech. Never
substitute a new prompt in a past recording or feed a street address into
a pending name retry.

## Controller variant and private comparison

1. **Build both targets** with `npm run --silent lab:experiment -- export`.
   Use a private file outside the checkout. The controller-v3 manifest contains
   a conventional control, the Vapi GPT-Live 1.1 candidate, one common tester
   and 54 scenario entries. Use the nested `scenario` object for each Vapi
   scenario. Keep its local `id` for pairing. No production numbers, tools or
   servers are attached. This exporter does not call GPT-Live 1.2.
2. **Check the business rules** with `npm run test:voice-lab`. A throwaway
   business supplies the installation quote, complete repair terms, questions
   and short safety prompt from the existing controller. The two speakers
   receive the same script. Only the tester gets the caller's answers.
   In a recorded run, the model can depart from the script. The offline
   replay reports the first disagreement and the names of saved fields at
   that point. It cannot see the model's private state.
3. **Start with four probes** before expanding to all 50 caller scripts.
   `repair-373` checks prices and the transition to name after one yes.
   `no-dispatch-362` checks whether a negative instruction survives.
   `spelling-refusal` changes the city and declines texts. `arcing` checks
   immediate emergency advice. These are synthetic reproductions.
4. **Build telephone audio** with `npm run lab:audio -- NEW_DIRECTORY` using
   FFmpeg with flite and a new private directory outside the checkout.
   The index describes two raw 8 kHz mono G.711 mu-law files per case,
   160 bytes per 20 ms. A frame counts as overlapping if both tracks
   exceed the activity threshold in that frame. Twenty scripts overlap
   and thirty pause. These are fixed reference tracks. They do not listen
   or adapt to a model. The separate Vapi tester is the interactive caller.
5. **Run privately only when authorized.** Paid Vapi voice simulations are
   separate from the offline commands. Use the same tester, voice mode,
   scenario and version for each pair. Verify the targets have no live
   action tools or routing. Keep production traffic disconnected. Store
   only synthetic speech rows for comparison. Check each provider run
   against the intended model and scenario before assigning metadata.
6. **Compare** using `npm run --silent lab:experiment -- compare PAIRS.json`.
   Supply an array of observations. Each needs `arm` (classic or gpt-live-1.1),
   `variant` (v1, v2 or controller-v3), `id` (scenario ID), `iteration`
   (positive integer) and `messages` (speech rows with role, message and
   optional time and endTime in milliseconds). Include one observation per
   arm for each variant, ID and iteration. Duplicates and missing partners
   fail the comparison. Independently inspect any repeated identical
   transcript without timestamps before using it as evidence.

The scorecard reports phrase matches, timing observations and simulated
controller decisions. The overlap count is derived from transcript timings.
The median reply gap is omitted for overlapping speech. Neither measure
proves audible latency. An emergency phrase alone cannot establish that
the advice was safe. Review the recording for clipping, omitted negatives,
unnecessary repetition and unsafe advice. Never count a missing answer as
approval. The replay stops before interpreting a text permission answer,
even if that answer reports danger. The separate backend tests exercise
that late emergency with the notification transport stubbed.
