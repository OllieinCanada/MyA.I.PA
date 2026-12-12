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

Notifications require call-linked message IDs, exact recipient/sender tails,
one message per role and carrier delivery evidence. Signup setup tests are not
call-summary proof. Report verification requires separate acknowledged PDF and
full-record documents on this call; the PDF marker must declare one page.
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
