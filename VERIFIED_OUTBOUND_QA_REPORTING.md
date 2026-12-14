# Exact outbound QA reporting evidence

Five historical outbound caller legs were matched by exact call ID to original controlled-test run records, then checked against provider call type, assistant ID and phone-record ID. Three other quarantined outbound calls were not established by those original records and remain unresolved. Similar assistant names, nearby timestamps, paired inbound calls and caller-supplied QA tags are not sufficient proof.

The reviewed source digests and opaque hashes of the five exact call/type/assistant/phone tuples are bound in `server/callSyncReporting.js`. The source files and identifiers remain in the private investigation. Digests document operator review; they are not cryptographic signatures from Vapi. Changes to the reviewed registry require source review and normal code release.

A matching outbound tester refusal may be reported as `verified_qa_caller`. It cannot create a business mapping, write a customer call, grant dispatch permission, issue a full-sync completion receipt, recover or acknowledge an incident, or exempt an inbound customer leg. A changed tuple, contradictory identity, different call type, forged serialized category, unknown source or unverified call remains refused. Mixed verified and unresolved calls still fail the sync health check.

The preceding diagnosis release can retain both the historical unknown incident and a newly classified routing-blocked record. They may describe the same unresolved workflow. Reclassification does not prove recovery and this change does not erase either record.

The one explicitly authorized Telegram photo test ran once through the approved notification envelope and Telegram accepted it. Its temporary workflow was removed after the run. API acceptance is not a handset read receipt; user confirmation remains the end-device check. No customer SMS was resent.

The November17 receipt contains a saved delivered callback. Its eight processing attempts exhausted during an agent-routing readiness failure, after the signup SMS submission had already completed. No receipt replay, provider-resource mutation or incident clearing is included in this change.
