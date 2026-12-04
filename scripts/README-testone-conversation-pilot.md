# Scoped Testone conversation pilot

This operator workflow changes only the existing Testone lampshade-design
assistant's managed conversation blocks and its inline notification function's
description. It preserves the business facts, saved prices, model, voice,
recording opening, function schema, saved end-call tool, phone and recipients.
It publishes the protected trial snapshot through the existing guarded admin
endpoint so subsequent inbound calls use the verified candidate.

The pilot separates callback timing from mobile-number confirmation, applies
corrections to the working request, and uses a short separate permission turn.
Three existing receiver-supported permission variants allow a shorter re-ask.
The business/caller text disclosure precedes permission; recap approval alone
does not grant permission. An unfinished question or reply stays unfinished.
No relaxed approval recognizer, new recipient selection or send retry exists.

This is a conversational pilot with existing deterministic send protections,
not a new backend intake-state engine. Prompt instructions cannot prove audible
playback or guarantee that the model will fill every field correctly. Local
tests prove publication boundaries and actual receiver compatibility, not live
model behaviour. A fresh operator-controlled call is needed after read-back.

## Operator sequence

1. Run `Scoped Testone conversation pilot` on main with action `preview`, the
   exact healthy backend SHA and an operator-owned RSA3072/4096 public key.
2. Retrieve the encrypted artifact and privately review original/candidate
   prompts and the plan digest. Keep the private key local and unlogged.
3. Run action `apply` with that same deployed SHA, reviewed digest and public
   key. A changed prompt, ownership, phone, active call, lifecycle, policy shape
   or tool layout blocks publication. An encrypted original model is saved
   before the sole provider PATCH. No calls or messages are initiated.
4. Inspect the encrypted result: `status: applied`, exact prompt hash and
   protected snapshot publication must all verify before calling it ready to
   try. Provider PATCH acceptance alone is insufficient. If publication fails,
   inspect provider and protected snapshot before any further write; do not
   blindly rerun apply or overwrite a concurrent edit with the backup.

The workflow uses the established private operator bridge; credentials remain
in runner memory and never enter an artifact, console output or tool response.
Only encrypted prompt/backup evidence is uploaded with one-day retention.
No Render configuration, backend deployment, enrollment, provisioning, billing,
phone routing, other assistant, historical request or SMS receipt is changed.

## Focused validation

`node --test tests/testone-conversation-pilot.test.js tests/automatic-call-notifications.test.js tests/combined-call-confirmation.test.js tests/call-confirmation.test.js tests/trial-snapshot-publication.test.js`

For the controlled call, exercise a callback correction, an interruption before
permission finishes, the complete short re-ask and a clear fresh answer. Check
receiver diagnostics, actual request fields and per-recipient outcomes. Never
infer delivery from a completed call or provider acceptance.
