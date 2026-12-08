# Testone call regression checklist

Run `npm run test:testone-phrases`. These are offline receiver/record tests with synthetic databases and transports. They never call Vapi, Twilio, Render or a production database.

The fixture selects non-identifying phrases from four final provider transcripts. Call aliases A/B/C/D are mapped to retained evidence privately, outside this repository. Addresses, caller names and phone numbers are synthetic. Added controls are explicitly labelled. Final transcripts are **not** proof of what a historical webhook received. The live audit for call B proved clear approval and an unrecognized question; it did not retain the original question text. These tests do not establish that call's exact root cause or a cellular diagnosis.

| Pattern / phrase | Origin | Expected outcome | Automated coverage |
| --- | --- | --- | --- |
| “Yes, please.”, “Sure. Yeah.”, “Yes. That's correct.” | Calls A/B | Accept a complete current permission pair; accept affirmative intake/recap answers; one submission only | Corpus + prepared record + automatic sender + duplicate fence |
| “Yes.”, “Yeah.” | Calls A/B/C | Context determines meaning; a recap or number yes never authorizes texts | Corpus + sender guard |
| “Sorry. What?” | Call B | Clarify; never submit | Corpus + zero-effects sender rejection |
| “No. I want you to call me back around 6 PM, and I want the work date to start around next week.” | Call B | Update both preferences separately; never treat the correction as permission | Record + guard |
| “As soon as possible.” | Call A | A work-start answer cannot silently populate callback timing | Existing record regression + guard |
| “I'd like to get a price. I'd like to know how much it's going to cost.” | Call A | A pricing question is not permission | Corpus guard |
| “Yeah. It's not, uh, working when I turn it on.” | Call B | Preserve job details; not an approval token | Corpus guard |
| “Yes. I want a ceiling fan fixed.” / garage-wiring request | Calls A/B | An initial yes plus a new request is not permission | Corpus guard |
| “I'll look”, “No. Ceiling pan.” | Call C transcript | Do not manufacture permission from partial or ambiguous transcription | Corpus guard; semantic clarification still needs voice review |
| Duplicate “Yes.” events with positive overlapping provider intervals | Call A, relative timing preserved | Count an identical repeated provider event once in Testone; retain original evidence indexes | Normalizer + automatic sender + intake history |
| Two genuinely spoken “Yes.” replies after the same complete text question | Call D, protected incoming history and caller confirmation | Accept at most two plain Yes replies; preserve indexes, reject a third reply or intervening correction/assistant speech; caller identity and raw-source consistency remain required | Prepared sender, zero-effects controls, dispatch fence |
| “Yeah. That works.” | Call D, retained provider transcript | Accept as recap only; do not treat it as text permission or number confirmation | Prepared sender + separate permission controls |
| Malformed timing, source conflicts, refusal/correction, three genuine Yes turns | Synthetic controls | Do not manufacture consent; overlap deduplication remains separate from accepting two genuine affirmative turns | Negative normalizer controls |
| Rejected recap | Call D, exact tool result | Return recap-specific recovery; ask for recap confirmation before asking text permission again | Structured recovery assertions |
| “Go ahead.” | Synthetic control | Valid after a complete send question; not a number-suitability answer | Corpus + automatic sender |
| “Yes, but change the address.”, “Don't text me.”, “Wait.” | Synthetic controls | No capture or provider action | Guard + automatic sender |
| “No preference.”, “Whenever.”, “I don't know.” | Synthetic controls | Optional preference declined only in its own question context | Timing record |
| “No preference, except call me after six.” | Synthetic control | Keep the time constraint; do not replace it with Not provided | Timing record |
| “I don't know the exact time, but call me after six.” | Synthetic control | Preserve a supplied time constraint despite uncertainty | Timing record |
| Missing work date / callback preference | Existing v5 controls | Preparation blocks until each applicable question is answered or explicitly declined | Existing v5 record + actual-schema PostgreSQL CI |
| Interrupted answer, early preferences, later timing correction | Existing v5 controls | Do not restart answered questions; keep work and callback preferences separate | Existing v5 record |
| “One moment” / “hang on” chatter | Existing v5 configuration | Empty request-start messages suppress Vapi's default filler; do not discard arbitrary later speech to force permission | Quiet-tool configuration + post-approval speech guards |
| Changed address argument after preparation | Existing record controls | Reject stale/mismatched prepared arguments; require corrected preparation and recap | Existing record controls |

## Release and live-call checks

- [ ] Exact-head CI passes, including actual-schema PostgreSQL tests and all receiver regression tests.
- [ ] Backend release and Testone snapshot/configuration verified after any authorized publication.
- [ ] A post-release live call confirms questions are asked once and routine progress speech is absent.
- [ ] For any consent rejection, inspect the protected incoming history alongside the final transcript. Preserve unavailable evidence as unavailable.
- [ ] Review recordings for spoken name/address accuracy, interruptions, recognition errors, pricing delivery and implied availability. Text/receiver tests do not validate those audible behaviors or media quality.

This is a growing regression corpus, not an exhaustive blacklist or a guarantee that every natural-language response will succeed. Add a minimized, privacy-reviewed case whenever a real failure is established. Never change a refusal test to “send” merely to improve a pass count.
# Live transcript timing (call E)

- Preserve the observed incomplete permission boundary, “May I text the business these details and send,” followed by Yes.
- Keep the sender idle while an authenticated spoken-history update is pending; a matching full question arriving 155 milliseconds later may release the same invocation.
- Preserve the same question start, caller answer, answer timing, earlier intake and recap. Require the completed question to finish before the caller answer starts.
- Refuse on a missing final clause, timeout, mismatched history, refusal/correction, added speech, overlapping answer, disconnect or call termination. Generated text and partial transcript events cannot supply permission.
- Recheck the latest spoken history after asynchronous admission reads. Verify duplicate invocations still produce exactly one business text and one caller text using synthetic transports.
- This is a privacy-minimized reconstruction using the protected receiver text boundary and final provider intervals, not a byte-for-byte webhook replay or live speech proof.
