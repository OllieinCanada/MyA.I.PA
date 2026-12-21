# One permission for both call summaries

After a short recap, managed automatic signup assistants ask:

> May I text the team and send your confirmation to [the full caller number]?

One clear answer approves both existing notification legs. There is no separate
recap approval or caller-text question. Pricing agreement and intake answers are
not sending permission. Refusals, corrections and incomplete questions still
require clarification; unknown or accepted send outcomes never permit a resend.

The tool requires `jobDetails` from the actual intake/recap. Message-only calls
use their actual message in that field. The backend retains its request-field,
recipient, eligibility, suppression and durable duplicate checks.

| Conversation | Expected backend result |
| --- | --- |
| Complete two-text question, “Yes. You may.” | Admit both legs once |
| Complete question, refusal or conditional approval | Refuse |
| Truncated question without a matching completed speech event | Refuse |
| Matching authenticated final history arrives during the bounded wait | Verify that same question/answer; no second question |
| Wrong call, number, assistant, phone, changed recap or overlapping answer | Refuse |
| Later withdrawal, including an authenticated final caller transcript | Revoke the held approval |
| Missing job description | Refuse before provider effects |

Signup final-clause reconciliation uses a separate bounded process-local cache:
16 call slots, two held invocations per call, 60-second history lifetime and a
maximum five-second wait. It retains hashes, not transcript text, and requires
the existing server-verified signup enrollment and call identities. Missing
events, cross-process delivery or cache exhaustion remain refusals. A completed
provider transcript is conversational evidence, not independent audible-playback
proof.

New signup provisioning subscribes to final speech/history events and disables
generated model output in those messages. Existing exact managed automatic
trial snapshots receive the prompt/schema/subscription refresh when the backend
returns a transient assistant. Unknown custom policies/schemas and draft-only
assistants are preserved. Existing paid calls that return a provider assistant
ID require their normal separately scoped configuration refresh. The special
Testone request-record workflow retains its own preparation rules.

Validation is synthetic: `tests/signup-single-permission.test.js` exercises the
real permission/admission and summary-building code with an in-memory store and
fake transport. It establishes neither live deployment nor handset delivery.

## Sunday Electrical V1.4 R4

Only Sunday's authenticated inbound route with the reviewed business, line,
assistant, prompt fingerprint and tool configuration can receive R4. The
per-call GPT-4o override leaves the saved assistant, signup defaults, prices,
trial reservation and call duration policy intact. Prompt edits in the route
snapshot cause a fallback to the saved configuration. Set
`SUNDAY_R4_ENABLED=false` for the API to disable the override and its matching
consent reader together. A deployment rollback also restores the previous route.

After the safety check and applicable price explanation, ask for the first
missing detail in form order. Skip answers already supplied. Confirm the
incoming line for callbacks separately. After the short recap ask once:

> May I text the team and send a confirmation text to this number?

Only the authenticated inbound customer number can be the caller destination.
Caller ID alone proves neither identity nor permission. A fresh affirmative
reply must follow the completed question. A refusal ends the offer. Missing
or conflicting evidence, safety concerns and interrupted permission block
dispatch. Withheld numbers receive safety and general information only.

Offline checks use synthetic dispatch and de-identified replays. Run
`node scripts/check-v14.js`, `node scripts/replay-sunday-408.js`,
`node scripts/replay-sunday-office.js` and
`node --test tests/sunday-*.test.js tests/conversation-v14.test.js tests/voice-route-api.test.js`.
They do not establish live audio quality or carrier delivery.
