# Automatic texts for newly provisioned signup assistants

Assistants first created by the backend after this release receive the server-owned
`new_signup_confirmed_texts_v1` creation marker. Their completed `vapi-assistant`
provisioning receipt records `automatic_after_caller_approval`, the exact assistant
ID and assigned phone. Reconciliation preserves that choice after a lost creation
response. Reusing an older assistant never adds the marker or enrolls it.

The normal Make assistant-creation and phone-import endpoints remain the entry
points. Make does not need a second text tool or a per-business allowlist edit.
The import routing step resolves the exact signup attempt/assistant/phone, reads
its completed receipt, installs one backend function tool, and verifies provider
readback. Its callback uses the existing authenticated voice endpoint. Provider
credential omission is qualified separately from a visible credential mismatch.
Failed or uncertain configuration readback never counts as healthy routing.

New assistants explain that submission includes owner and caller confirmation
texts, read back the request, wait for confirmation of the details, and then ask
"Should I send this request to the team now?" in a separate turn. Only fresh
approval permits submission. They do not ask for manual operator approval.

At execution the backend rereads the exact open signup's receipt and its business
identity, active voice gate, normal trial/paid eligibility, and owner routing.
The generated function name must match that assistant and number. Recipients come
from that trusted context and authenticated caller identity. The existing saved
request, suppression checks, per-call durable dispatch claims, and uncertain
outcome handling still apply. Old drafts and calls are never replayed.

Both `SMS_AUTOMATIC_NOTIFICATION_ENABLED=true` and
`SMS_NOTIFICATION_DISPATCH_ENABLED=true` are required. They remain global stop
controls. `SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS` must remain a valid JSON array;
its existing entries continue to govern separately activated older businesses.
Receipt-enrolled new signup assistants do not require another allowlist entry.
Do not expand the allowlist to bulk-enroll existing agents.

Signup content verification uses the receipt-bound automatic prompt variant and
continues to check the customer's business facts, prices, greeting, and speech
configuration. The normal pre-delivery practice-text and readiness checks remain
in place. A healthy configuration, provider acceptance, or successful practice
text does not establish delivery of a real caller's notification.

No existing assistant migration, deployment, live signup, call, or SMS is executed
by the implementation or its synthetic tests. After release, verify a fresh
signup and a separately authorized test call with actual delivery receipts before
claiming end-to-end delivery.
