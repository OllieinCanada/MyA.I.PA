# Clarification and transcript timing repair

Explanation requests such as “Like what?” now explain the pending step without consuming an unclear-answer attempt or saving the question as caller data. Safety examples preserve the safety gate. A repeated clear negative such as “No. No. There's no” is accepted only as a safety answer; text permission still uses its existing explicit-consent parser. Positive hazard handling retains priority.

The original controller counted every unchanged-field turn as a failed answer. At the name, street, city and timing steps, an explanation request could also be mistaken for a literal value. Focused regression coverage now exercises explanation requests across the installation intake flow, preserved values, no failed-attempt increments, no sends and retained hazard stopping.

The earlier custom-LLM failures have a separate confirmed transport trigger: retained logs show controlled_final_transcript_pending responses with HTTP409 immediately before the provider ended the call. The pending guard now retains rejection evidence but returns an empty HTTP200 completion (SSE or JSON) without a save, send or endCall. Only an authentic runtime-issued pending rejection receives this treatment; other errors remain errors. This does not fabricate a final transcript or bypass corroboration. A deployed call must still verify how Vapi handles delayed events after an empty completion; automatic recovery without a subsequent request is not established by local tests.

PDF decision wording now identifies the system's inability to confirm an answer and its clarification limit instead of blaming “two answers.” Existing historical reports retain their original recorded decisions; new reports explain the new rule.

Remaining gaps: explanation recognition is a finite phrase set; unfamiliar wording still needs bounded clarification. Hazard interpretation is a finite pattern set and should receive a separate comprehensive negation/contradiction review. Final-transcript corroboration and permission freshness remain required. Local tests do not prove live speech timing, carrier text delivery or Telegram device receipt.

No provider settings, deployed release, customer calls, texts, historical exclusions or incident acknowledgements are changed by this branch.

Earlier call comparison: the garage call #317 and pool-heater call #315 logged controlled_final_transcript_pending HTTP409 immediately before failure. The pool-pump call #316 instead logged controlled_answer_question_mismatch HTTP409 after a clipped/repeated clarification. This branch deliberately preserves the question-binding refusal; a complete recovery design for mismatched spoken questions remains a separate unresolved gap. The new explanation/no-answer fix does not establish that every earlier hangup is repaired.
