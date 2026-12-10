# Testone city and fixture recovery

The latest reviewed call supplied a street, received two city-spelling questions,
and ended before permission or a notification send. Its provider transcript also
retained only “ceiling fixed” and an unclear “batch”; the assistant inferred
“Ceiling patch repair.” Those non-identifying phrases are regression fixtures.
They are transcript excerpts, not an exact historical webhook replay or proof of
the caller's intended words. Private audio and receipt evidence stay outside Git.

The backend adapts only the existing verified Testone v5 protected inline
assistant. Route, business, consent, record/timing markers, one system message,
and expected source instruction layout must match. Other assistants, older
snapshots and changed layouts retain their existing path. The original snapshot
and stored provider assistant are not overwritten; a stored assistant republish
is unnecessary for this inline response. Normal release review is still required.

The revised instructions reuse a clear repair intent, preserve a stated fan or
fixture, clarify ambiguous ceiling wording before routine pricing, and avoid
offering electrical repair prices for a known ceiling-patching request. Missing
city gets an ordinary city question. Clear cities, including unfamiliar names,
do not require spelling. Existing safety, price sentences, tools, voice, timing,
recap, explicit two-text permission and dispatch guards remain in force.

The existing authenticated, call-bound request record retains bounded clarification
counters, caller-turn ordinals and answer hashes. It returns one normal city
question, at most one spelling question, then one postal-code clarification,
followed by a pause. A postal code never fills a city automatically. Inspections,
idempotent operations and shortened/late assistant history cannot issue the same
question again. Verified ceiling-work evidence is hash-bound to the recorded job
detail and survives shortened history; changed job details need new evidence.
Ambiguous ceiling work prevents preparation, and existing guards prevent sending
an unprepared request. A caller can resolve a paused field or explicitly choose a
general message. No new provider client, message retry or schema migration exists.

`npm run test:testone-phrases` includes prompt-boundary checks and real record/
sender behavior with synthetic transports, delayed-history cases and zero-send
negative controls. The existing disposable PostgreSQL workflow exercises a
concurrent city clarification update against the actual RuntimeStore schema.
The full backend suite and exact-head hosted checks remain required.

The model must use the returned questions and perform the instructed quiet record
updates. Offline tests prove record/dispatch behavior and instruction preservation;
they cannot guarantee a live model's dialogue compliance. A fresh controlled call
after release must verify natural city collection, fixture clarification and both
delivery receipts. No real calls or messages are initiated by these tests.
