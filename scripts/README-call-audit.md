# Automatic call audit and word-testing records

Every saved end-of-call report includes a conversation audit. Call details show
its findings and provide authenticated JSON, Markdown and PDF downloads.
The configured Telegram channel gets the report-ready alert. Future controlled
calls also get a downloadable **PDF and companion full-record TXT**,
including calls whose recorded steps passed. Other calls get these attachments
when evidence shows a failure, review item or missing evidence. The PDF connects
the question, caller answer, acceptance/rejection and recorded rule, saved values,
next step and separate delivery outcomes. The TXT and protected JSON/Markdown
retain all available steps and exchanges.
It distinguishes a confirmed problem from a review item or an unknown outcome.
The attachment masks email addresses and phone numbers. The admin PDF can show
the last four digits of an accepted text destination. Other transcript details may still be
private, so send only to the existing configured owner operations chat.
Historical sync enriches evidence without sending another alert or replaying a
tool. No external model or provider is called to score a report.

The JSON contains provider speech and tool events, exact original backend tool
requests/results when captured, their received timestamps, input-history frame
references, returned revisions and separately read scoped intake snapshots.
Original provider `time` and `endTime` values survive alongside derived times.
Different `artifact.messages` and `messages` envelopes are retained separately.
System prompt contents, transport credentials and private model reasoning are
excluded; available prompt hashes, tool schema and backend release identify the
contract. A transcript remains provider evidence, not independent audio proof.

The file also reads the current canonical Call, Caller and Lead fields and
current messaging receipts. That snapshot has its own observation time. It must
not be mistaken for a historical database commit time or values at the exact
moment speech occurred. The report separates requested fields, acknowledged
fields, observed database values and changes between observations.

`wordTestCases` connects a caller input with tool arguments/result, following
assistant transcript, saved changes and objective checks. Provider-only history
can supply cases for old calls, but it is explicitly labelled as final-artifact
evidence rather than the original backend request. Missing original envelopes,
database observations, responses or delivered receipts remain unknown.

The versioned objectives are one question per turn, reuse of known answers,
correct field names and timing separation, ceiling-fan fixture/work preservation,
evidenced saves, fresh permission and honest delivery claims. Confirmed schema or
same-revision database discrepancies are failures. Question repetition, extra
fixture questions and unproven classifications are review flags: corrections,
safety priorities, transcript segmentation or missing evidence may justify them.
The exact tool error and its evidence references explain a rejection; the report
does not invent the model's hidden reason or decide that every rejection is bad.

## Offline word review

Run the focused suite with `npm run test:call-audit`. To reassess a downloaded JSON
file and extract reusable cases, run:

```sh
npm run audit:call -- --input call-11-audit.json --output assessment.json --cases-output word-cases.json
```

Add `--pdf-output call-11-issue.pdf` to generate the same brief offline.
The PDF uses up to three Letter pages with 10-point or larger body text.
Long records show a count of additional flags and point to the full audit. It
uses standard embedded PDF text commands, with no browser, extra dependency,
JavaScript, model request or network call to render it. Its only clickable link
is the existing authenticated exact-call record endpoint. Customer downloads
link to the customer route; operations reports link to the admin route. Signing
in and the existing tenant authorization are still required.

For synthetic success and rejection examples, use the existing loopback replay:

```sh
npm run rehearse:controlled-voice -- --scenario=timeline-rejection --out=/tmp/call-timeline-rejection
npm run rehearse:controlled-voice -- --scenario=timeline-success --out=/tmp/call-timeline-success
```

Each writes `call-check.pdf`, `full-record.txt` and `full-record.json`, clearly
marked as examples. No real call, SMS or Telegram transmission is made. Keep the
PDF and TXT beside one another so the example's relative record link works.

## Telegram PDF delivery

Live end-of-call ingestion queues the normal alert and selected attachments atomically
with permanent Call markers. It starts a background drain of only those new
outbox IDs, without waiting for the minute timer or delaying the saved call on a
Telegram network request. The existing scheduled outbox remains the recovery
path. A later authenticated failed/undelivered text receipt can queue one updated
PDF for that message, even if the initial PDF was already sent. Receipt alerts
require a matching saved notification SID and a prior live call-report marker;
historical calls do not become enrolled by old receipt replay. There are at most
two late-receipt PDFs per call, and receipt replay cannot duplicate them.

Delivery uses Telegram `sendDocument` with PDF bytes, not an unauthenticated file
URL. It re-reads the business-scoped Call and current messaging receipts. The Call
marker binds business, outbox ID and dedupe hash, and is fenced before transmission.
Acceptance requires a message ID, document file ID and the expected chat ID.
Explicit provider refusals can retry under normal backoff. A timeout, lost reply,
ambiguous response or interrupted transmission stays unconfirmed and is not
automatically repeated. A queued file is not proof it reached Telegram; a Telegram
acceptance is not proof the owner opened it. It remains downloadable in call details.

The existing protected exact-call verification GET can additionally report an
anonymous audit projection when `x-call-audit-verification: 1` is supplied. The
existing manual `verify-saved-call.yml` uses this to inspect live saved receipt
states and the PDF acknowledgement without retrieving provider/admin credentials
or opening database network access. It returns only bounded booleans, counts and
enums after exact canonical-call and business-reference checks, in the same
read-only transaction. No caller words, values, raw provider IDs, hashes, private
records or credentials are printed. PDF transmission records its page and byte
count/hash and whether Telegram acknowledged a document; the anonymous projection
does not reveal the hash. A PDF acknowledgement is not proof the owner opened it.

The command reads local files only. It does not replay a call, invoke an intake
tool, contact an AI model or send notifications. Outputs are private files. Real
call exports contain private caller information and belong outside source
control; use synthetic cases in committed regressions.

## Capture, access and retention

Capture follows execution outside existing intake/dispatch locks and uses the
already verified route context where available. It has a separate advisory lock,
300 ms transaction-wait bound and 1.5 second transaction timeout. It never changes
the tool response or retry authority. Wire-format refusals stay ahead of tenant
routing; if no capture scope was proven, later reports flag the missing input.
Unexpected handler failures retain an unknown outcome rather than fake success.
Four known pre-write controller guards additionally capture their verified
question/answer, rejection code, expected question and unchanged runtime snapshot
when available. This capture does not save the answer, retry, dispatch a text or
change the error response. Unverified authority and arbitrary exceptions cannot
create this rejection evidence. If capture fails, the report still says unknown.

The per-call journal holds at most 320 exchanges and 1 MiB, expires after 24 hours,
and is copied into the Call report at ingestion. Event/string/depth limits and
credential redaction are explicit; a reached limit flags incomplete coverage.
The archived report follows existing transcript retention. Values are hidden
immediately at expiry and removed by bounded cleanup; late data cannot restore
expired values. Admin downloads require the normal admin session, customer
downloads require a visible call and a tenant-bound database read, and attachment
responses use private/no-store caching. Normal call lists expose assessment
metadata rather than the raw conversation or tool payloads.

This collection code does not merge/deploy its PR, publish an assistant, initiate
a live call/message or repair a conversation automatically. Speech behavior and
carrier delivery remain separate verification steps.

### Connected timeline and uncertainty

`eventTimeline` connects retained original input histories to matching controller
decisions and independently observed saved revisions. A later transcript answer
without a matching backend attempt stays unlinked/unknown. A selected next line
is labelled planned until the matching subsequent agent transcript is present;
transcript words are not proof of audible playback. Reasons are recorded rules
and fixed guard explanations, not reconstructed private model reasoning.

For one or two entries the connected PDF shows the question, response and reason
in detail. Longer calls show the last live exchange, a map of saved state and
each check in order. Extra transcript rows have no matching live input and may
repeat earlier words. Up to 61 rows fit, with closing checks reserved on long
calls. The count and full record link make any omissions visible. Owner and
caller SMS acceptance, carrier delivery and Telegram document acknowledgements
remain separate. A PDF cannot include its own future Telegram receipt; inspect
the current download or Calls for that later outcome. Existing alert markers
prevent attachment backfills and duplicate sends for old calls.

For calls without a connected controller trace, the legacy brief reserves lines for recognition-confidence availability, the
uncertainty found by recorded rules, the latest recorded clarification counters
and pause state, a conservative rule-check verdict, and the expected bounded
clarification behaviour. Numeric speech confidence is not retained by this audit
schema, so the brief explicitly says it is unrecorded; it never manufactures a
score or treats missing evidence as success. Counters are saved state observations,
not proof that the spoken questions followed the intended script. Expired or
malformed observations remain unavailable. Existing transcript flags require
review; absence of flags does not verify a complete clarification sequence.

The legacy brief displays the two strongest issues, with the remaining count and full evidence in the existing audit download.
This reporting change does not enforce new conversation behaviour or replay
messages. Recognition confidence is not recorded by this audit; no numeric score
is manufactured in either layout. Truncation and retention expiry remain visible.

## Automatic engineering review

The existing configured report queue checks each new terminal audit and each
verified failed delivery receipt before committing its Telegram marker. It reads
the same structured evidence as the PDF, including turns that would be clipped
from one page. It also flags a single assistant utterance with no observed reply
or tool activity, even when there is no PDF. A missing reply alone cannot establish
a hangup cause. Replaying old webhooks does not start a new review.

For an eligible finding, the existing Telegram notice points to the admin
download. Where a companion TXT is already due, it includes local proposed fixes
and regression tests. No new Telegram destination or separate message is added.
The admin Calls JSON and Markdown downloads show the local plans and any available
AI draft. These are investigation suggestions. They cannot execute code, change
call handling, resume intake, send a text or release software.

The local review needs no AI key. For optional, billable model analysis, enable
`CALL_REPAIR_AI_ENABLED=true` on the backend with its server-side `OPENAI_API_KEY`.
The model uses `OPENAI_SUPPORT_MODEL` or defaults to `gpt-4o-mini`. Set the flag
to false to stop new requests. Only fixed descriptions selected by allowlisted
signals go to the Responses API with storage disabled. Audio, transcript text,
PDFs, IDs and raw errors stay out of the model request. The model cannot inspect
source code or verify a root cause. Review its suggestions before acting.

After commit the service attempts one asynchronous request per business, UTC day
and signal combination. RuntimeStore reserves the signature before the request.
Timeouts, invalid model output and interrupted attempts leave the local proposal
available. There is no automatic retry or backfill. Admin JSON reports `aiState`
as `no_draft`, `started`, `unavailable` or `ready`. The cleanup job removes AI
cache entries older than seven days. Expired audit downloads omit reviews.

Run the offline checks with
`node --test tests/call-repair-review.test.js tests/call-audit-pdf.test.js tests/call-audit-download.test.js`.

## Controlled call guardrails

The private review combines the 49 dashboard checks with seven regression
checks. Run `npm run test:voice-guardrails` for the focused tests, or
`npm run test:voice-qa` for the full voice QA suite. The backend runner
discovers the test files automatically. The 120-call matrix uses synthetic
provider events and an in-memory sender. It cannot measure audio quality,
carrier delivery or whether a person picked up a transfer.

In the private JSON, `memory` shows the last verified revision and field
states. A saved value can remain unconfirmed. A disputed value is held
until corrected. The decision tracker and event timeline keep rejected
answers separate from confirmed writes. Use the capture ID alongside the
revision to find the exact attempt. Missing evidence stays unknown.
`messageReview` separates callback approval, permission for the existing
pair of texts, provider submissions and delivery receipts. Counts are by
recipient role, even if both roles have the same number.

`guardrails.results` links each check ID to the applicable observations.
A pass describes the available evidence for that check. Review means
that a person needs to check the exchange. Unknown means that evidence
is missing or ambiguous. N/A means the scenario did not apply to the
recorded interaction. No review result can authorize a send, trigger
a booking or certify a human handoff.

Use the existing offline evaluator on an approved private JSON download
to recompute these projections for a retained call. It uses the current
review rules against the recorded decisions. It does not replay the
conversation through the live assistant. Keep exports in private storage
and follow the original retention limit.

The controlled route handles new warnings before ordinary questions and
preserves prior answers if a required detail is declined. A caller asking
for a person can choose to leave a message on this route. A transfer or
an emergency dispatch is never assumed. A danger report received after
submission starts cannot retract an already accepted message.
