# Firstry V2.4 isolated audio lab

Run `node --test *.test.js` from this folder. No network, model key or deployment is needed for the tests.

The signed `backend24` profile creates transient Vapi WebSocket calls only. The custom endpoint emits an empty completion and accepts no state changes. Vapi starts with the manager's greeting. Every subsequent line comes from the per-call manager through a WebSocket say command. There is no independent model prompt, assistant tool, phone, booking or message delivery path in this profile. The language parser uses the electrical vocabulary and deterministic rules. It cannot cover arbitrary requests.

1. The session compares server and WebSocket events for the current prompt. Hazards can preempt on partial speech. A pending turn is cancelled when the caller resumes speaking. The manager ignores an already consumed prompt ID.
2. The original greeting asks how the team can help. When the opening answer clearly identifies one known item and the work needed, the bot acknowledges it once. It skips unclear requests and never promises availability. It then says “If this is an emergency, please hang up and call 911.” It asks for callback confirmation in the same turn. The notice requires no answer and never marks the caller safe. Hazard detection can interrupt at any point. Charges, free quote and SMS prompts use the existing reviewed audio library and playback verification. A matching transcript by itself cannot approve a recording. Changing the job invalidates intake.
3. Ordinary answers can fill several labeled fields. An unclear detail gets one targeted follow-up. The electrician's simulated note keeps partial facts and flags missing fields. An unconfirmed callback number cannot create a note. An incomplete job or town prevents selecting a price. Unknown address components are omitted from readback.
4. A recap edit or repeat is a new question. Confirmation cannot grant text permission. Even explicit text permission only produces a simulated result with zero deliveries.

The caller module is separate from the manager. Scenario names select synthetic test input and expected outcomes only. Signed operator actions load the exact hashed recordings before a run, reserve at most ten distinct scenarios, bind playback to the current turn, and retrieve evidence. Close the run and retire its temporary authorization when finished. Never include private signing material, audio captures or session headers in this repository.

### Retry policy

Each question has one retry, shared across missing playback proof, recognition conflicts and missing answers. A retry creates a new prompt, audio buffer window, timer and transcript history. After nine seconds without a complete answer the pending turn fails without authorizing anything. Old responses cannot approve a new question. Hazard reports and refusals take priority.

The first callback confirmation requires playback evidence for the full notice and question. If playback is incomplete, repeat both once. After verified playback, clarify just the callback question. Two failed attempts end intake without a callback note. A failed price or recap check stops progression. Refusing texts ends the offer, and ambiguous permission can never create a preview. Only a verified offer can lead to the shorter clarification. A missing ordinary detail is marked for follow-up and omitted from readback.

For a job clarification, an evolving partial transcript may differ from the final. The ordinary-answer check still requires a single timely answer, matching finals on both channels and no disputed input or conflicting correction. Recovery requires an independent, unambiguous description of the same equipment and the requested work. An acknowledgement alone is insufficient. This path has no authority over safety, contact confirmation, pricing, recap or text permission.
