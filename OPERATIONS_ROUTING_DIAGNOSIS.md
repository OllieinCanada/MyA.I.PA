# Routing and monitor delivery diagnosis

Background call sync can reach Vapi successfully while refusing call records whose supplied assistant or phone identifiers have no verified business mapping. Keep these records quarantined. A routing refusal does not prove a failed conversation, missing text, provider outage, or permission to guess a customer.

`VAPI_CALL_SYNC_ROUTING_BLOCKED` in the background sync now receives explicit routing guidance rather than `UNKNOWN_OPERATIONAL_FAILURE`. This changes future diagnosis only: it does not repair mappings, relabel tests, replay calls/messages, or clear historical incidents. Automated caller names alone are not sufficient evidence for an exclusion.

The public monitor report now preserves finite aggregate HTTP-status and failure-category counts for lifecycle deliveries. It never publishes provider rejection descriptions, chat IDs, bot URLs, per-incident IDs or customer values. Missing historical delivery detail remains unknown; an aggregate null HTTP status is not proof of a network failure.

The isolated manual **Read-only monitor delivery diagnosis** workflow performs only Telegram `getMe`/`getChat` and the existing operations-health GET. A successful read does not prove sending permission, photo acceptance or delivery. No notification is sent. It runs only from `codex/operations-routing-diagnosis`; push registration uses no secrets or provider requests.

A failed “Preserve the production monitor result” workflow step deliberately carries the unhealthy probe result forward. It must not be described as a state-persistence defect without inspecting the preceding step.

Validation: production-monitor, classifier, call-sync health/routing and runtime provenance tests; read-only diagnostic mock. Production recovery requires separately verified mapping/test evidence and complete sync; infrastructure readiness alone is insufficient.
