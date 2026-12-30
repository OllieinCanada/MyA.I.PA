# Firstry V2.4 isolated audio lab

## Repeat inbound phone testing

The separate `repeat24` profile keeps one diagnostic line open for sequential calls from one registered caller ID. There is no keypad prompt, expiry of the phone route, or automatic redial. Each call is recorded and uses a new V2.4 manager and media session. Callback details are simulated. The assistant cannot place phone calls. Voice and messaging usage can incur charges.

With the optional `repeat24.grimsbyTest` flag, Grimsby follows the regular lab price and recap steps. The registered handset can consent to one generic test receipt regardless of town or missing ordinary details. The handset must match the enrolled caller and the diagnostic line must support SMS. The lab checks inbound opt-outs before the offer and again just before submission. The separate single-message recording requires the same playback evidence as other protected questions.

The server waits for a confirmed callback number, applicable price approval or installation disclosure, verified recap, fresh explicit permission and a matching final call record. A refusal, interrupted answer, hazard or missing proof holds the text. Each eligible call can submit one fixed test message to the enrolled handset. It contains no intake details and creates no booking or callback. The server never retries an uncertain submission. Carrier acceptance alone does not prove delivery. Remove the flag and redeploy the isolated branch to return to simulation.

Unknown town, job, name, street address, preferred work time and callback time each receive an `Unverified` label. The recap omits missing information. When all details are missing, the caller can confirm the callback number alone. A yes to that recap leaves the unknowns unverified. Signed status retains just the missing field labels for the last call until another call or restart. No customer details are sent to the business.

A failed or declined price decision, a missing required quote disclosure or a job change that invalidates a quote cannot use the unpriced path. The sender verifies the recorded single-text offer and fresh permission even for partial requests.

Enrollment requires a signed, time-limited operator request for this deployment. It verifies two specified completed lab streams from the same number against carrier records before setting the diagnostic voice URL. The carrier retains a keyed digest in that URL. The phone number and carrier credentials stay out of the repository. The running server checks carrier signatures, caller and line binding, forwarding and failed attestation flags, live call status and age, and a one-time media session. Caller ID can be spoofed, so use fictional details only.

Restarting the server never writes a route. The same profile and carrier credentials allow new calls after a restart or operator key expiry. A free instance can sleep. Open `/wake` before calling after a long idle period. This page wakes the server without activating a route or initiating a call.

Use signed `release` while the operator session is valid to disconnect this exact route. After expiry, remove only the registered diagnostic number’s matching incoming voice URL in the carrier console. Do this before retiring the profile or rotating its binding. A control session closing or expiring does not clear a persistent route.

## Scripted and single-use profiles

Run `node --test *.test.js` from this folder. No network, model key or deployment is needed for the tests.

The signed `backend24` profile creates transient Vapi WebSocket calls only. The custom endpoint emits an empty completion and accepts no state changes. Vapi starts with the manager's greeting, with automatic first-message interruptions disabled. Silence or a line check such as “Hello?” keeps the opening question active. The manager allows one recovery for silence and one for a line check before ending without a callback. Every subsequent line comes from the per-call manager through a WebSocket say command. There is no independent model prompt, assistant tool, phone, booking or message delivery path in this profile. The language parser uses the electrical vocabulary and deterministic rules. It cannot cover arbitrary requests.

1. The session checks speech confidence first for ordinary answers to the current prompt. Hazards can preempt on partial speech. A pending turn is cancelled when the caller resumes speaking. The manager ignores an already consumed prompt ID.
2. The original greeting asks how the team can help. When the opening answer clearly identifies one known item and the work needed, the bot acknowledges it once. It skips unclear requests and never promises availability. It asks for callback confirmation directly after the acknowledgement. A reported hazard interrupts intake and cancels the note and any text preview. The assistant ends the call with a brief statement that no work was booked. Charges, free quote and SMS prompts use the existing reviewed audio library and playback verification. A matching transcript by itself cannot approve a recording. Changing the job invalidates prior pricing approval.
3. Ordinary answers can fill several labeled fields. An unclear detail on the fallback path gets one targeted follow-up. The electrician's simulated note keeps partial facts and flags missing fields. An unconfirmed callback number cannot create a note. An incomplete job or town prevents selecting a price. Unknown address components are omitted from readback.
4. A recap edit or repeat is a new question. Confirmation cannot grant text permission. Even explicit text permission only produces a simulated result with zero deliveries.

The caller module is separate from the manager. Scenario names select synthetic test input and expected outcomes only. Signed operator actions load the exact hashed recordings before a run, reserve at most ten distinct scenarios, bind playback to the current turn, and retrieve evidence. Close the run and retire its temporary authorization when finished. Never include private signing material, audio captures or session headers in this repository.

### Confidence first for ordinary answers

The opening request, equipment, job type, town, name, address and time preferences use the confidence reported with the final user transcript. This includes ordinary clarification prompts. A score **above 0.75** from the provider or derived from word scores passes without requiring feed agreement, speech timing, stable partials, prompt playback or an expected answer format. The manager keeps the 1.2 second pause to collect split speech. It uses the server feed when both qualify, or the socket alone when that is the qualifying feed. Each fragment of a split answer must clear the threshold on the same feed. A cumulative revision replaces the earlier prefix.

The shared ordinary-answer interpreter processes the opening, job clarification, town, name, address and both time preferences. It can resolve word breaks in equipment and place names, join split house digits, and preserve the caller’s approximate clock time when they add a relative explanation. The clock time is a preference for the recap. It never schedules work. Only the registered Grimsby test profile enables the extra Grimsby speech alias. The existing coverage check still applies.

The manager continues with the next missing detail. It keeps unfamiliar wording in the simulated note for the electrician and omits unparsed details from spoken readback. If the job or town is unknown or the location needs a service area check, the manager skips pricing and continues through recap and the separate SMS question. The recorded installation offer has separate playback proof for its price disclosure. A name can pass even if that proof is missing, with the quote left unverified for callback.

Hazards and cancellations still take priority. Pricing, recap verification and SMS consent keep their separate checks. A measured ordinary score of 0.75 or below gets one fresh attempt. A second low score leaves the field for owner follow-up. An invalid, missing or untrusted score uses the existing playback and agreement checks. Evidence events distinguish ordinary `confidence`, `callback-confidence` and fallback `checks` decisions. A null playback result means the manager skipped that check.

### Town and service area

The V2.4 manager uses the same 12 Niagara municipalities and 12 local communities as the Nova-3 vocabulary. It accepts a clear location in a job description or a direct town reply. A trusted score above 75% uses the ordinary fast path. Otherwise the normal playback and transcript checks apply. An unclear fallback answer gets one clarification. If still unclear, the town is marked for the owner to confirm and the caller can finish providing callback details. There is no general nearest-town fallback. Mixed or unrecognized locations cannot establish coverage.

By default, only Fort Erie and Port Colborne can proceed to the recorded rate or installation quote prompts. For a recognized location outside that list, the assistant acknowledges the place and explains that the team must check coverage. The simulated note keeps the town and flags service coverage for review. The test receipt on this path cannot authorize a quote or a booking.

### Callback confirmation

A final answer above 75% can confirm the callback number when the full reply is affirmative, including “Yep”, “Yeah”, “Absolutely” and “Of course”. One scored final after verified playback is enough. If another feed reports a reply it must also be affirmative. A negative or conflicting answer, a different number, a question, or an interrupted or split turn cannot use this path. The trace records `callback-confidence` and the measured score. A lower or untrusted score uses the original callback checks. This decision only verifies the callback number.

### Fallback checks and retry policy

Each question has one retry, shared across missing playback proof, recognition conflicts and missing answers. A retry creates a new prompt, audio buffer window, timer and transcript history. After nine seconds without a complete answer the pending turn fails without authorizing anything. Old responses cannot approve a new question. Hazard reports and refusals take priority.

The first callback confirmation requires playback evidence for the full callback question on both channels. The optional acknowledgement may lose words in transcription. The remaining prefix must preserve the order of the issued words without substitutions or additions. If playback is incomplete, repeat the original question once without the acknowledgement. After verified playback, clarify just the callback question. Two failed attempts end intake without a callback note. A failed price or recap check stops progression. Refusing texts ends the offer, and ambiguous permission can never create a preview. Only a verified offer can lead to the shorter clarification. A missing ordinary detail is marked for follow-up and omitted from readback.

On the fallback path, ordinary answers can span up to four bursts within 15 seconds, with pauses of at most 900 ms. Both channels must agree on the words and show ordered speech after the assistant stops. One final may cover the answer, or each burst may have its own distinct final. Corrections, disputed fragments and interruptions block grouping. A split answer never verifies the callback number, accepts rates, confirms a recap or grants SMS permission. Hazard detection also checks adjacent fragments immediately.

For an explicit equipment check, a revised affirmative can identify the item when both channels have a single timely matching final and playback is verified. A correction, competing device, question, interruption or refusal blocks recovery. The device answer does not choose a job type. The strict confirmation checks for callback, rates, recap and SMS remain separate.

For a job clarification, an evolving partial transcript may differ from the final. The ordinary-answer check still requires a single timely answer, matching finals on both channels and no disputed input or conflicting correction. Recovery requires an independent, unambiguous description of the same equipment and the requested work. An acknowledgement alone is insufficient. This path has no authority over safety, contact confirmation, pricing, recap or text permission.

### Address and readback verification

On the fallback path, a single ordinary address can use agreeing, timely final words after an interim revision. A competing number, completed street, correction, question, refusal, disputed channel or unverified prompt still requires clarification. Partial addresses still need the missing component. A revised address cannot provide extra fields or grant any approval.

The live V2.4 recap uses the current manager turn, uninterrupted speech start and stop events on both channels, and audio timing. It does not require a word-for-word transcript. The conflict check compares available readings, including original versions, with the issued details. Split house digits and common street abbreviations can refer to the same address. A conflicting number, street, job, town or time blocks confirmation. A missing transcript needs audio evidence from that turn. The caller must still explicitly confirm the recap after playback. Text permission requires a separate recorded question and a fresh answer.

For a scripted simulation with an independent review, the signed lab operator can request `recapAudio` for the current call and turn before the caller speaks. Use `firstryRecapReader24.py /path/to/local/model` with faster-whisper and numpy on the operator machine. It takes one base64 PCM clip per line, returns a JSON string and never receives an expected script. Use `firstryCaller24.reviewRecap` to compare this independent reading against the caller's request. Only attach its returned review to the signed `play` action for a separate spoken recap confirmation.

The manager binds the review to the current assistant audio, call and turn. It checks the whole reading against its own recap. Both original transcripts must agree and can only omit up to two words at fragment boundaries. Substitutions, interruptions, failed recognition or missing evidence leave the original retry and hold rules in effect. This fallback cannot approve a recap itself and cannot be used for prices, contact permission or texts.

When a burst of WebSocket packets moves the recording cursor ahead of the speech events, ordinary detail prompts and the recap can use the original packet arrival times. This requires a valid packet sequence and audio onset and end within 500 ms of both channels' speech edges. The applicable transcript and conflict checks still apply. Contact, pricing, free quote and text permission playback keep their existing verification paths.

If the server stop event is late, the current turn's provider duration can corroborate the end of the audio. The socket and packet times must still agree, and both the webhook delay and the projected end must stay within the 500 ms bounds. This check applies only to the packet fallback above.

### Private inbound phone test

The optional signed incoming24 profile accepts one carrier call. Preflight checks the isolated diagnostic label, route, activity and voice capability again before arming. It cannot use reserve lines. By default the diagnostic line must have no previous activity. The signed recovery paths below are limited to the same caller. Arming temporarily sets only the diagnostic voice URL. The carrier must sign both HTTP requests and the media upgrade. A six-digit challenge binds one call to one audio stream. The voice URL is cleared after a correct code, four wrong attempts, explicit release or twelve minutes. Only the matching temporary URL can be removed.

The handset provides live audio in place of test clips. The existing manager still uses a fictional callback number. No dial, SMS or booking action is available. Use fictional details on recorded calls. The human caller must listen to the recap and correct errors. Signed status reports the route, session state and step without the caller's details.

A signed retry for a timed-out PIN challenge can instead bind to the same caller ID. This is limited to a single inbound record from the previous hour whose only event was this lab's PIN prompt. A fresh signed inbound request from that number can start one call. No keypad input is required. The lab rejects other caller IDs, replayed call IDs, forwarded calls and failed carrier attestations. The signed diagnostics expose only call timing, error codes and connection stages.

A signed follow-up can allow one more inbound test after that recovery. It requires exactly two completed incoming calls within the original one-hour window. The lab verifies the original PIN challenge and the recovered media connection against carrier records, the signed test times, the previous lab URL and the same caller. It rechecks the records before arming a fresh URL, requires a new call ID, and rejects extra calls or message history. The one-call limit, carrier signatures and automatic route removal still apply.

A newly signed invitation can reopen the line for one call from the same phone. If there were additional lab calls, the invitation must include the exact time and distinct lab route of every previous connection. The carrier must confirm each stream before the line opens. The operator must arm it within 12 minutes of renewal. All previous call times must match exactly, the original challenge must be less than two hours old, and all other carrier history and route checks still apply.

After the two-hour PIN-free period expires, a newly signed `freshPin` invitation can require a new six-digit challenge on the same phone. The original challenge must be less than a day old and the latest verified connection less than an hour old. All history checks still apply. The carrier must present the same caller and a fresh call ID on both requests. Call history alone cannot connect the stream.
