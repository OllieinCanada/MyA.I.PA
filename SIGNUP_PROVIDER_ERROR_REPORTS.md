# Readable signup provider failures

The signup tracker now expands recorded provisioning errors into a provider/action summary, exact recorded application or provider code, HTTP status, redacted original detail, request and evidence IDs, input-field check results, and a stable error-pattern signature. It reads the existing execution observations; it does not create a second journal or rewrite historical captures.

For example, an independently captured Vapi HTTP400 response saying a number is already in use by another organization is displayed as:

> Vapi · Connect existing Twilio number · HTTP400
>
> Vapi says this number is already registered to another Vapi organization.

The next step is to inspect that association and ownership history with Vapi. The report does not infer who owns the other organization, claim a recycled-number cause, release a number, buy a replacement or automatically retry. Existing successful HTTP replies are shown separately and do not prove completed setup or delivery.

## Evidence and matching

- Fields are names and validation/presence results; credentials, proofs, raw request values and complete phone numbers are excluded from the error export.
- Provider requests, responses and variables are joined only within the exact signup, business, signed-context proof, session and request UUID. A backend wrapper can supply its recorded application code only when the same backend trace has one unambiguous failed provider request. Database failures and Make reports remain distinct.
- Header/body observations of the same failed provider request count once. The `spf1_` signature excludes run, request and customer identifiers. It groups the same recorded error pattern; it is not proof of the same complete root cause. Counts apply only to the current bounded evidence read.
- Unknown codes get a bounded opaque reference. Their original arbitrary values remain hidden. Missing IDs, field comparisons, persistence and truncated/unavailable reads remain explicitly unknown or partial.
- Current linked provider capture covers Twilio number purchase and Vapi assistant creation/number import. Unobserved providers are not blamed by guessing from a signup stage. Google/Cloudflare widget tracking remains a separate browser-reported evidence source.

## Protected exports

Inside a signup’s detailed tracker, **Download one-page PDF** provides an ELI10 summary of the most relevant recorded provider failure, earlier successful provider replies and next steps. **Download full safe error record** retains every projected error and input check in that bounded read. The workbook also includes an **Error signatures** tab.

Both exports are admin-authenticated GETs on the exact signup:

```
/api/admin/signup-tracker/:attemptId/execution-evidence/errors.pdf
/api/admin/signup-tracker/:attemptId/execution-evidence/errors.json
```

They use no-store responses and require an unambiguous saved signup identity. They do not poll providers or run signup, billing, notification, recovery or support-outreach actions. Existing Telegram lifecycle alerts and call-report delivery are not changed by this tracker feature; its new exports are downloaded from the tracker.

## Validation

Use `npm run test:signup-execution-evidence`, `npm run test:backend`, the frontend suite and production build. The existing `node scripts/preview-admin-signup-tracker.js --test --execution-evidence-proof-only` browser proof exercises the real panel, safe synthetic refusal, PDF download, 1440/390/320px layouts, reflow and accessibility with no production requests. Runtime provenance pins bind the new candidate source for the existing exact-head sealed CI; changing pins is not release authorization or live-provider proof.
