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
