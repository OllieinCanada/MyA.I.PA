# One-page transcript review and full record

When the existing end-of-call audit needs attention, it queues three items for the configured Telegram recipient: the existing metadata notice, a one-page PDF, and a readable `call-N-record.txt` companion. A successful call without report flags keeps the existing metadata-only behavior. Late failed carrier receipts can create a bounded updated PDF/record pair under the existing receipt-specific keys.

The PDF shows the two strongest findings, linked timestamped caller/agent quotes, the reason each needs attention, separately observed versus merely submitted values, current carrier-receipt states, evidence coverage and one next action. Additional findings stay in the companion and protected call details. The companion includes the complete retained transcript, original captured tool histories, tool requests/results, saved-value observations, evidence limits and any alternate provider envelope. It excludes system prompts, credentials and internal model reasoning, and honors the existing retention expiry. A file exceeding the record size limit is refused explicitly rather than silently shortened.

Review checks cover repeated questions even when the original question followed a recap, managed-call waiting narration, a submitted city absent from the last recap, and an availability question submitted as ASAP without explicit ASAP wording. These are bounded review flags, not a general understanding of arbitrary speech. Corrections, interruptions, transcription differences and audio still require context. A matched caller/recap/submitted city is transcript agreement, not proof of a database save.

A correlated successful native Vapi `endCall` with empty arguments remains provider evidence and does not require an application-backend capture. Missing or malformed application requests remain explicitly unknown with their exact evidence IDs. Missing backend evidence never means the transcript itself is missing.

Each attachment has its own call/business-bound durable marker, outbox claim, digest and delivery receipt. A lost or ambiguous delivery acknowledgement is not retried automatically. A definite refusal follows existing backoff. Replayed terminal events cannot backfill historical full transcripts or resend completed/uncertain attachments. No extra calls, SMS, provider configuration or account changes are involved.

Use the existing offline evaluator to review a protected JSON export and generate the one-page PDF without external requests:

```
npm run audit:call -- --input /private/call-audit.json --output /private/assessment.json --pdf-output /private/call-review.pdf
```

`npm run test:call-audit` exercises the audit, layout, retention and synthetic Telegram transport; GitHub's full backend, security and PostgreSQL gates remain required. A generated preview is not live Telegram acceptance or human audio verification. Merge/deployment and any production resend require their current task authorization.
