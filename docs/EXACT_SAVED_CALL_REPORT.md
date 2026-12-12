# Retrieve a saved call report without opening the database

Use the existing `Verify one saved call record` workflow for anonymous saved-state and PDF acknowledgement checks. Its nonzero exit can mean the call was not completed; inspect the returned checks rather than treating that as an authentication failure.

Use `Inspect encrypted exact-call evidence` (`call-forensics.yml`) to retrieve retained evidence for one exact call. It uses the existing operator credentials inside the runner, requires a call-bound business reference, and encrypts its output with the operator's RSA public key. The private key stays on the operator's computer. Do not put credentials, private keys or plaintext call evidence in workflow inputs, logs or commits.

Saved-assistant calls still require matching assistant and phone identities. Server-selected calls can omit the saved assistant ID; those require the exact phone, a unique signup with the call-bound business reference, and an exact persisted provider-call/business match. Missing identity, duplicate ownership, a foreign audit URL or a mismatched exported call fails closed.

The encrypted evidence contains `savedRecord` (including the PDF acknowledgement and Telegram message ID when retained), `savedAudit`, and `savedAuditStatus`. The exporter follows only the existing protected audit path for the proven local call ID. Provider transcript evidence remains separate: an empty provider transcript does not discard a retained backend audit, and neither source is invented when missing. Expired backend evidence remains expired.

After decrypting the evidence locally, save `savedAudit` as a private JSON file and use the existing offline evaluator:

```sh
npm run audit:call -- --input /private/saved-audit.json --output /private/assessment.json --pdf-output /private/call-review.pdf
```

The evaluator generates a new PDF from the retained evidence; it does not download the original Telegram bytes or resend any message. Inspect `savedAuditStatus` first. A missing or expired transcript must be described as missing or expired, not as a successful conversation. The existing `callConversationAudit.markdown` export produces the separate readable full record.

This workflow does not change database networking, account permissions, provider routing or notification state. No new call, SMS or Telegram send is part of retrieval. No backend deployment is needed for this script-only change.

## Carrier-side failures and delayed reports

The encrypted inspector also preserves the current provider ending reason and the saved application's ending reason as separate metadata, including valid dotted codes. `updatedAt` is an observation/update time, not a call-end timestamp. A later provider reason does not prove what an earlier setup event reported, and a saved `FAILED` state is not repaired by this read.

Carrier reads require the saved and provider Call SIDs to agree, any provider account ID to match the configured account, and the returned call's account, caller and called number to match the proven scope. Only then does the inspector read that exact call's Twilio Events and Notifications subresources and one bounded page of direct child call legs. Every child must prove the same account and exact parent; there is no recursive or arbitrary call lookup. It returns separate status, duration and timestamps for each proven leg, numeric error/HTTP codes, request host and bounded TwiML tag names. It omits URL paths/queries, request parameters, raw XML/text, credentials and arbitrary provider messages. Pagination and clipped tag lists are explicit; unavailable reads remain unknown. These records alone do not prove who initiated a hangup or that missing transcript evidence means no speech occurred.

References: [Twilio Call resource](https://www.twilio.com/docs/voice/api/call-resource), [Twilio Events subresource](https://www.twilio.com/docs/voice/api/call-event-resource), and [Vapi end-of-call reporting](https://docs.vapi.ai/server-url/end-of-call-report). Vapi documents that a Twilio-side completion report can arrive up to ten minutes after the call ends. An empty provider transcript is separate from whether a report was received and saved.
