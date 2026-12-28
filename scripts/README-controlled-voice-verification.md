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

Notifications require distinct call-linked message IDs, matching sender and
recipient suffixes, one message per role and carrier delivery evidence.
Suffixes alone cannot prove the entire number or who read the text. Signup setup tests are not
call-summary proof. Report verification requires separate acknowledged PDF and
full-record documents on this call. The PDF marker must record one to three pages.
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
not an all-clear because no tool ran. The call report flags that failure,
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
reason. The call PDF highlights a pause or stop and related progress in simple
words. The companion full record keeps every retained step, source identifiers,
observed times, hashes and versions. These records describe explicit backend
rules, not private model thoughts or independently reviewed audio.

Generate a local example with no real calls or texts:

```sh
node scripts/replay-controlled-voice.js --scenario=decision-tracker --out=/tmp/decision-report
```

The example includes one unclear city answer followed by Welland and the
callback assent “Yes, you may.” It is visibly labeled as an example.

## Offline voice QA

Run these from the repository root with the locked dependencies installed.
Use a new private output directory for each rehearsal.

```sh
npm run test:voice-matrix
npm run test:voice-qa
node --test tests/voice-release-checks.test.js tests/voice-turn-evidence.test.js
npm run rehearse:controlled-voice -- --scenario=clipped-name --out="$(mktemp -d)"
npm run rehearse:controlled-voice -- --scenario=call-334 --out="$(mktemp -d)"
npm run test:controlled-voice
npm run test:backend
```

The matrix runs 100 scripted cases. The wider voice QA suite includes all
100, so count each case once. Both rehearsals use the local HTTP route with
a simulated caller, provider events, in-memory storage and a fake message
sender. They need no provider or AI key. They cannot verify how a conversation
sounds, how long a real caller waits or whether a text reaches a phone.

The clipped-name example recreates the missing name question from call 331
with a new, clear answer. Check row 3 for the quote in the transcript, Michael
in the saved record and the address question next. The call-334 example
needs a fresh safety reply and a corrected city before requesting permission.
Both rehearsals verify zero sends before consent, then exactly one test send
for the caller and one for the business.

The controller uses the current call's open question only for ordinary
details. A matching fragment needs a timed, uninterrupted segment, a stop
and a single final reply that fits the field. A wholly missing question
needs a complete, timed copy from the same conversation update with matching
history and reply. A conflicting detail stays open. A repeated uncertain
name gets a spelling option. Safety, prices, callback confirmation and
permission for texts cannot be supplied by this recovery path.

### How to check a clipped question

The two turn tests above also run in the voice QA and backend suites. The
release file holds the 20 stress cases. The evidence file includes the
call 335 timing pattern and a full simulated intake.

- A question may arrive in growing pieces. Check that each piece builds
  on the last in one turn, ends with the whole question and has a matching
  stop. A timestamp offset alone does not prove the caller heard anything.
- For a clipped safety question, look for the completed assistant turn
  followed by one fresh caller answer. A report of danger takes priority.
- If the inbound request joins a safety reply to the job, check the saved
  job, full safety question, separate timed reply and single matching final.
  When the speech stop precedes the word timing, require both records to
  put the reply after playback and the final inside the spoken "No".
- The inbound price disclosure can wait up to 2 seconds for missing evidence.
  A complete turn returns immediately. If the caller stop precedes the first
  word by more than 50 ms, a verified disclosure and a single affirmative
  reply can trigger only the short pricing question. Require a fresh answer
  before advancing. Other steps retain their own timing checks.
- The usual wait for matching live evidence is 1.2 seconds.
  A missing final or unverifiable clipped prompt gets one repeat, then a
  choice to try again or stop. Unrelated question mismatches have a separate
  limit of three re-asks. A duplicate request does not use another attempt.
- For texts, require the full consent question and fresh agreement. Verify
  timing with a matching live history or separate caller speech boundaries.
  An interruption, correction or refusal cancels the approval. The sender
  checks again immediately before dispatch. A transcript produced after the
  call cannot approve a text.

Inspect `call-check.pdf`, `full-record.txt` and `full-record.json` together.
Compare builds using the same scenario version and caller script. Record the
runtime hash, rule version, every attempt, any incomplete run, correction count,
final fields, fresh permission and separate customer and owner send counts.

| ID | What to check |
|---|---|
| QA-01 | Save every required detail before asking for permission. |
| QA-02 | Recover a verified safety turn or retry for a fresh answer. |
| QA-03 | Distinguish partial and full word progress from missing text. |
| QA-04 | Read back a changed city and get new consent. Reject old assent. |
| QA-05 | Ask about competing cities without guessing. |
| QA-06 | Keep the pending question through a pause, greeting and split name. |
| QA-07 | No messages on a refusal or incomplete permission. |
| QA-08 | Duplicate and late events cannot create a second send. |
| QA-09 | Keep other businesses, calls and stale events out of the decision. |
| QA-10 | Follow the safety path for a reported danger. |
| QA-11 | Identify an early test caller exit as incomplete. |
| QA-12 | Preserve closing decisions and count omitted rows in long reports. |

### Read the evidence

Use the scoped attempt and revision links in the full record. Compare the
expected question, received words, evidence source, rule and version, result,
saved fields and next step. Blocked attempts can keep the same revision.
Handler arrival and provider time describe different events. Unmatched
transcript rows may repeat existing speech. Leave any missing proof unknown.
Provider speech markers cannot establish what a person heard. Keep raw records
in the existing protected audit. Use only synthetic data in regression tests.

### Release order

Review reporting and evidence capture independently from changes to the
conversation. Update the private review worker to understand the new signals
before enabling their producer. Confirm a known case in the report, then
compare the candidate against the original rules. Hold a release for any
unexpected send, tenant mismatch, safety regression or unexplained failure.
If needed, restore the prior matched worker and app versions without replaying
notifications. Preserve historical rule versions in the audit.

After offline verification, use an isolated voice simulation with actions
mocked. A real test needs separate authorization. Check the designated test
numbers, saved answers, end reason, final permission and separate carrier
receipts. A test caller who exits early cannot prove the full call works.
