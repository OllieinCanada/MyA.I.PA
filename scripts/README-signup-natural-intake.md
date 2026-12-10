# Natural intake for signup assistants

Fresh signup assistants now inherit the fixture and city clarification rules
from the shared service-intake template. A clear repair intent is reused. On an
electrical call, an ambiguous ceiling description is clarified before routine
pricing instead of being turned into ceiling patching. Other businesses retain
their saved trade, services, prices, voice and opening.

Missing city gets an ordinary question. Clear unfamiliar cities do not require
spelling. Uncertain city collection permits one spelling fallback, one postal
clarification, then a pause without inventing a city. These are model instructions;
the Testone-specific persistent request-record tool is not enrolled for other
businesses. Offline tests do not prove live model compliance.

The same template reaches draft-only provisioning and the automatic notification
setup step. Their respective permission and dispatch guards remain separate.
Fixture or location clarification never grants notification consent. Automatic
setup remains idempotent and still requires its existing authenticated receipt,
assistant/number binding, current caller permission and duplicate-send checks.

Existing assistants are not rewritten by this change. Completed automatic setup
receipts can verify the exact previous combined or separate-permission template,
reconstructed from current business facts and the frozen prior intake prefix.
Unknown edits, changed business facts, changed voice and incomplete or mismatched
receipts do not gain this compatibility path. No arbitrary stored prompt is trusted.

Use `npm run test:vapi-signup-policy` and the backend suite. Tests use synthetic
transports and do not initiate real calls, texts, purchases or provider updates.
A released new signup and controlled call remain necessary to verify live wording
and actual delivery receipts.
