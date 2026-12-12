# Automatic call audit and word-testing records

Every saved end-of-call report includes a conversation audit. Call details show
its findings and provide authenticated JSON and Markdown downloads. The existing
configured Telegram channel gets one metadata-only alert with the call ID,
assessment and flag codes. Caller words and values stay in protected call files.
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
