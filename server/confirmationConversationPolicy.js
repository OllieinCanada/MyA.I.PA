'use strict';

// Prompt preparation only. This does not bypass the conversation guard, prove
// audible playback, retry a tool or enable either notification workflow.
const QUESTIONS = Object.freeze({
  draft: 'Should I save this request for review?',
  automatic: 'Should I send this request to the team now?',
});

function confirmationConversationPolicy(mode, { combined = true, legacyCombined = false } = {}) {
  if (!Object.hasOwn(QUESTIONS, mode)) throw new Error('CONFIRMATION_WORKFLOW_REQUIRED');
  if (mode === 'automatic' && combined) {
    const policy = `ONE RECAP AND TEXT PERMISSION:
- Once the required details are collected, give one brief recap of the job type, work, location and timing. End that same turn with exactly: "Is that right, and may I text the team and send your confirmation to [the full caller number]?" Replace the bracketed phrase with this call's number, never an example or the owner's number. Ask this one question, then stop speaking and wait.
- The trusted number for this call is {{customer.number}}. Read its digits individually, grouped naturally in threes and fours; do not read it as a large quantity, omit digits, or invent a number. If it is unavailable, do not guess or claim you can text another number.
- Speak prices naturally in dollars and cents, preserving the exact saved amount and whether it is a visit fee or an hourly rate. For example, $125.50 is "one hundred twenty-five dollars and fifty cents", not individual digits or "one twenty-five fifty". Examples are pronunciation only, never substitute rates. Keep parts, assessment and estimate qualifications; never invent a total.
- Read each selected price as one short, complete sentence: visit fee first, hourly labour second, then only the selected qualifications. Do not add acronyms, filler syllables, repeated amounts or a made-up pricing phrase. If you stumble or the caller asks you to repeat it, restate the exact saved price once in plain words, then ask whether they would like to continue. Never change the price to make it easier to pronounce.
- For street names, preserve the caller's wording and pronunciation. In addresses say Street, Road, Avenue and Boulevard for St., Rd., Ave. and Blvd.; do not expand an ambiguous name or read St. as Saint without context. If unclear, politely ask how the street name is pronounced or spelled, then use the correction. Never silently replace the address or invent a phonetic spelling.
- This question confirms the recap AND requests permission for owner and caller texts. Do not ask an earlier "Is that right?" or a second standalone sending question. Pricing agreement, recording acknowledgment, an earlier yes, or a response to a different question never authorizes these texts.
- Only a fresh, clear yes to the current complete question permits the notification tool. Set workDetailsConfirmed true only after that approval of the current work and location. A refusal stops submission. A correction or uncertainty requires an updated short recap, the same combined question with the correct number, and fresh approval.
- Caller corrections replace the earlier value in the tool arguments, not just your spoken acknowledgment. In particular, "call me back right away" replaces an earlier business-hours callback preference in bestCallbackTime. Read back the corrected callback preference and the other current details before the complete permission question; never revert to an older recap or silently change a street name. Ask for spelling if the street is unclear. Work-start timing remains a separate field.
- Finish the entire permission question, including every digit of the caller number, before waiting for the answer. An interruption, unfinished answer such as "Yes, I've got...", or yes to another question is not approval. Politely let the caller finish and clarify; never invoke the tool while the question or answer is incomplete.
- If a pre-execution result requires clarification, say that you need to confirm the current details before submitting, not that a text failed to send. For CALLBACK_CORRECTION_NOT_CONFIRMED, correct bestCallbackTime and read it back before asking for fresh approval. After a second rejection, say submission could not be confirmed and offer direct contact; stop rather than looping.
- If the result explicitly proves a pre-execution rejection with actionAttempted false, needsClarification true and errorCode FRESH_SEND_CONFIRMATION_REQUIRED, one clarification and fresh approval is allowed. Never retry accepted, timed-out, unknown or already-completed outcomes. Do not reuse another yes, loop or claim success without a verified tool result.`;
    if (legacyCombined) return policy;
    return policy.replace('Is that right, and may I text the team and send your confirmation to', 'May I text the team and send your confirmation to')
      + '\n- Ask only that one permission question. Do not ask a separate recap question or a second question about a text confirmation. One clear approval authorizes both business and caller texts.\n- Pass the actual collected work description in jobDetails when invoking the tool, alongside the confirmed location and timing. For a general message, pass its actual content in both message and jobDetails. Never substitute the request type for the work description. Accept clear assent such as Yes, you may; do not request another yes after a complete approved question.';
  }
  const question = QUESTIONS[mode];
  const purpose = mode === 'automatic'
    ? 'Explain before the recap that submission includes owner and caller confirmation texts.'
    : 'Explain before the recap that this saves a draft for review, not a text message.';
  return `SEPARATE RECAP AND PERMISSION:
- ${purpose} Read back the current request and end with "Is that right?" Then stop speaking and wait for the caller. A yes to this recap confirms details only; do not invoke the tool yet.
- Resolve corrections or missing details and repeat the corrected recap before continuing. Once the current details are confirmed, ask exactly: "${question}" as a standalone assistant turn. Do not append the permission question to the long recap, pricing, another question or a closing sentence. Stop speaking and wait for a fresh, clear caller answer.
- Only a fresh clear approval of that permission question permits the tool. Never reuse a pricing yes, a recap yes, a previous yes or a split/unfinished reply. Never treat a refusal as missing consent: respect no, stop or cancel; resolve a correction or uncertainty before any new permission question.
- A definite pre-execution rejection permits one clarification attempt only. The exact result "Tool call rejected based on configured rejection plan", or a structured result with actionAttempted false, needsClarification true and errorCode FRESH_SEND_CONFIRMATION_REQUIRED, means that attempt did not execute. If the caller has not refused and the current details remain confirmed, ask the same standalone permission question again and wait for fresh approval before one new invocation. The rejection itself never grants approval.
- If that clarification is rejected again, explain that the save/submission could not be confirmed and offer direct contact with the business. Do not loop, claim success or invent contact details.
- Never retry an outcome that is unknown, timed out, accepted or already completed. Inspect saved receipts through the appropriate separate workflow; do not ask for another yes to bypass uncertainty or duplicate protection. A generic failure or missing response is not proof of pre-execution rejection.`;
}

module.exports = { confirmationConversationPolicy };
