# Firstry V2.5 isolated Niagara lab

The registered inbound repeat line uses the V2.4 manager and voice transport with the V2.5 location check. Other profiles retain their original flow. This version keeps the Nova-3 vocabulary, conditional ceiling fan disclosure, callback check, safety stops and separate SMS decision.

1. The manager asks which town the work is in, then collects the street before asking for a name. A town volunteered with the job can fill the first step. A clear, exact town with a trusted score above 75% carries forward with its own score. A later street answer cannot supply that score.
2. It compares the name with the 24 supported Niagara place names using normalized spelling, edit distance and English consonant groups. A qualifying answer can resolve a unique local spelling. An uncertain reading can suggest a question.
3. The manager checks the exact civic number and normalized street, including type and direction. An unlisted street, a directory outage or multiple compatible entries leave a confident town in place. An entry only in another municipality goes to internal review. An exact, confident spoken town is kept, and automatic pricing for the disputed location stays off. An uncertain town still gets one clarification. For an unscored answer a unique Grimsby match can corroborate Grimsby. A Lincoln match alone cannot establish Beamsville.
4. An uncertain town gets one clarification. A single proposed town permits an affirmative. When Firstry asks about Beamsville and Grimsby, a caller can name the town, use the previous Bravo or Golf cue, or refer to its position. A trusted score above 75% lets “the first one” and “the second one” follow the order in that question. Conflicting civic evidence cannot grant coverage. An unresolved town alone stays unverified. If the directory is unavailable or the address is unlisted, the manager retains the caller’s street for readback and flags it for follow-up. The caller sees the supplied street without the directory warning. Missing or disputed details use `To confirm`.
5. Service eligibility remains separate. The lookup never approves pricing, authorizes texts, schedules work or verifies a unit.

## How V2.5 uses confidence

The registered lab uses a trusted final score above 75% for ordinary answers, price replies, callback confirmation and the recap. The text offer has its own inclusive 70% threshold. Scores come from the provider or a derived reading, must be finite and within 0–1, and apply only to the current question. A split ordinary answer uses the weakest fragment on the selected feed.

| Question | What the manager does with a qualifying answer |
| --- | --- |
| Job category and equipment | Keep the category while asking for the item. Use a more specific equipment name only when a version of that same reply contains it. Keep an unfamiliar description in the recap and leave pricing open. |
| Rates or installation quote | Advance after the full disclosure on a clear reply. “Yes” and “Yeah” can agree. If the wording gives no clear approval, flag pricing for follow-up and omit the price and free-quote claim from the text. |
| Callback number | Compare the intent of the replies about the calling number. A refusal or a request to use another number cannot verify this one. |
| Town and street | Keep a directly stated town and address. Check geographic eligibility separately. |
| Name, address and preferences | A trusted retry replaces the low-score candidate without a correction phrase. Only a reply to the current name confirmation can reuse a proposed name. |
| Recap | Apply explicit corrections to a new recap. A confident unfamiliar reply can advance with the recap marked unverified. |
| SMS | Require separate affirmative consent after the complete offer. Apply the same interpretation in the final sender check. |

The score never authorizes an action from an old turn. Hazard reports, withdrawal, incomplete disclosures, questions and contradictory permission decisions retain their own checks.

## Recap and speech

With a trusted final above 75%, a reply to the current recap advances even if the bot's own transcript differs, playback evidence is missing or a second feed disagrees. A clear affirmative confirms the recap. Otherwise the manager leaves it unconfirmed and asks separately for text permission. A specific correction generates an updated recap. Withdrawal still stops the flow.

The sender verifies that the score belongs to the matching recap turn. It checks separate evidence for pricing, the callback number and permission for one text. At or below 75%, or without a trusted score, the original recap checks apply.

V2.5 plays the standard service rate recording immediately after a ceiling fan repair request, starting with the minimum visit fee. Accepting these rates still requires a separate callback number check and service area decision before they apply. The single-text question and earlier lab profiles keep their original audio.

## Context during intake

The manager generates replies from the current question and parsed facts on this call. It can recognize a clear first-name introduction with a repair or maintenance request, take the town and street together, and separate a preferred work date from an explicitly labelled callback time. It can answer one relevant question at an ordinary step and resume that step. It never treats this exchange as agreement. A price reminder uses the completed disclosure only. A recorded installation quote, price approval, callback verification, recap and the single-text offer retain their own checks.

After both feeds finish a clean ordinary answer above 75%, the manager waits 950 ms, including the full 900 ms pause allowance. Other ordinary answers retain the 1,200 ms wait. Speech resuming after a final suspends advancement until the new fragment arrives or the turn deadline expires.

## Permission for a test text

Only the registered V2.5 line uses a trusted score of 70% or higher to recognize flexible affirmative wording after the full text offer. Below 70% or without a score, the stricter phrase checks still apply. A refusal, conflicting answers or a cut-off offer blocks the text. The team handoff is simulated. The lab can send one caller summary and does not book a callback.

## Ordinary answers above 75%

For a trusted final above 75%, the manager uses familiar formats to clean up the answer. When a format misses, it can keep the caller’s own words for a job description, town, street, name, preferred start or callback. The recap and receipt use those same saved details. For example, “6 PM today would be nice” becomes “6 PM today”. A trusted correction gets a new recap.

The manager saves the original answer in the private call note before formatting. Only safe, short values go into speech and text. An alternate transcript, a format miss, a prior candidate or the bot’s playback check cannot force another ordinary verification. An answer that supplies only part of an address can still leave the other part to collect.

At 75% or lower the existing retry rules apply. After a low score on equipment the manager can ask once about a close match. Only the caller can confirm the suggestion. An unfamiliar job description can appear on the receipt while its pricing category remains unresolved. Service eligibility, safety, phone number confirmation, rate approval and text permission remain separate decisions.

Run `node --test firstryAnswers25.test.js firstryRates25.test.js` to test ordinary answers and the speech queue offline.

## Customer receipt and internal review

The V2.5 caller can receive one test summary after explicit permission and the final checks. It uses a first name when available. With confirmed service pricing and recap it includes the $500 minimum visit charge and $50 hourly rate. Installation quotes and unpriced requests stay separate. The goodbye describes a test summary and makes no promise of delivery, forwarding, booking or callback.

The structured lab note retains job details, preferences and outstanding checks. A restricted log entry exposes only a hashed call reference, field labels, directory result and submission status. No separate owner text is sent. Customer values, credentials and raw call or message IDs must stay out of the log.

## Delivery lookup

Each new authorized V2.5 submission includes a Twilio status callback on this lab host. The endpoint checks the provider signature, account and diagnostic sender. It works after a restart independently of expired operator controls. If the carrier has not provided a terminal state yet, the running process makes up to three GET requests for that message. It never submits the message again.

For a Vapi call, compute the log filter with `node -e "console.log(require('./firstryDelivery25').ref(process.argv[1]))" "$CALL_ID"` from this directory. Search the isolated Render service's private application logs over the call and delivery window for that reference. Pass the parsed JSON event objects to `require('./firstryDelivery25').report(callId, events)`. Use only the authenticated service's application logs. No public phone or receipt lookup is provided.

`queued` and `sent` leave delivery open. Only `delivered` confirms a carrier delivery report. `undelivered`, `failed` and `canceled` indicate unsuccessful delivery. Missing or inconsistent records require review. A delivery report cannot prove a person read the text. The carrier record and service logs are subject to their respective retention periods. Calls before this update have no reference in these logs.

## One retry for an unclear detail

After a category such as repair, a low-scoring two-word device can produce a single sound-alike question in place of the general retry. Only one nearby item in the device list can be suggested. A clear scored confirmation of the spoken question or a directly named device can lead to a separate pricing prompt. If the second reading exceeds 75% but names an unknown item, the summary keeps the category and the caller’s words. No price is inferred.

A caller can say “No, you’re right” after a single town suggestion. This applies only to that town question above 75% and never grants any permission. A bare “no” cannot confirm the proposed town. A competing town or conflicting address can block pricing without removing the caller’s stated town. A tentative preference such as “maybe tomorrow” retains its qualifier when there is one recognizable date or time.

A clean, low-confidence name, address or time can supply a candidate for the next question about that detail on this call. Firstry can ask the caller to confirm a single plausible first name. A repeated answer can corroborate the first one. A trusted, usable retry replaces the earlier candidate even when the caller omits words such as “actually”. After one unsuccessful retry Firstry flags that detail for follow-up, leaves it out of the spoken recap and continues.

A separate deadline starts when each prompt is issued. It allows 15 seconds for ordinary prompts and 22 for recordings and the recap. It covers missing speech-stop events and repeated partial transcripts. A timeout supplies no answer. It cannot authorize pricing, a callback or a text. The timer is cleared on the next question or when the call ends.

## Recorded rates

On the registered V2.5 line, both the conditional ceiling fan rates and the standard service rates use the complete audio stream for the current question. Firstry checks the captured packets against the approved recording and verifies start and stop timing on both feeds. Missing or inaccurate transcripts of the bot's own rate recording no longer cause a repeat. An interruption, incomplete playback or unclear caller response still blocks approval. The caller must agree after playback. For an unrecognized but clear high-confidence price response, the manager retains the disclosure ID and records pricing as unverified. The sender checks that ID, the score, the playback evidence and the absence of any approved price before it allows an unpriced summary. SMS consent remains a separate question.

Run `node --test firstryRates25.test.js firstryLocation25.test.js` to replay these checks offline.

## Directory

The lab reads the [Niagara Region Address Points](https://www.arcgis.com/home/item.html?id=574a111cfe26426a90f1266cb5803d53) public layer at startup. It fetches active records in fixed pages independent of calls. It checks the source count, unique IDs and all 12 municipalities before publishing a single in-memory index. Each call uses its starting snapshot. The public health response exposes version, loading status and record count. During warm-up or an outage the lab can still request spoken confirmation. Caller data never enters the public queries. Refresh on restart.

Run `node --test firstryLocation25.test.js repeatPhone24.test.js` from this directory for offline tests. The tests use synthetic records. Keep downloaded indexes and call transcripts outside Git.
