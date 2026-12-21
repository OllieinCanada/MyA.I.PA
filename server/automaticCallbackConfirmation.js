'use strict';

// A narrow contradiction check, not a general transcript-to-request parser.
// Never rewrite the caller's preference or turn work urgency into callback time.
function callbackCorrectionConflict(messages, args) {
  const immediate = /\b(?:right away|immediately|as soon as possible|asap)\b/i;
  let explicitImmediate = false;
  for (const row of messages) {
    if (row.role !== 'user' || !/\bcall me back\b/i.test(row.content)) continue;
    // A later explicit callback instruction supersedes the earlier one.
    explicitImmediate = /\bcall me back\s+(?:right away|immediately|as soon as possible|asap)\b/i.test(row.content)
      && !/\b(?:not|don't|don’t|unless|if)\b/i.test(row.content);
  }
  if (!explicitImmediate) return false;
  const value = String(args.bestCallbackTime || '');
  if (!immediate.test(value) || /\b(?:business hours|between|tomorrow|next|after|before)\b|\d/i.test(value)) return true;
  // The latest callback read-back must also reflect the correction. A changed
  // payload alone cannot make an older recap into consent to changed details.
  const readback = messages.filter(row => row.role === 'assistant')
    .flatMap(row => row.content.split(/[.!?;\n]/))
    .filter(clause => /\b(?:callback|call you back|call back)\b/i.test(clause)).at(-1) || '';
  const confirmed = readback.match(/\b(?:callback(?: preference| time)?(?: is|:)?|call you back|call back)\s+(?:is\s+)?(?:right away|immediately|as soon as possible|asap)\b(.*)/i);
  return !confirmed || /^\s+(?:during|after|before|between|tomorrow|next|on|at)\b/i.test(confirmed[1]);
}

// Pilot is bound to the managed assistant and receiving line, never to a
// business name, a caller-supplied number or a suffix.
const MONDAY = Object.freeze({
  businessId: 78,
  assistantId: '89e714c2-190e-475b-934a-5001be544057',
  phoneNumberId: 'fd8272ac-4bb5-463b-a6aa-d2326713bd77',
});
const matchesMondayLine = call => call?.assistantId === MONDAY.assistantId &&
  call.phoneNumberId === MONDAY.phoneNumberId;
const CALLBACK_TIME = 'When is the best time for our team to call you back?';

// A callback number, a work date and an assistant recap are not evidence
// of a callback window. Only use an answer before the permission turn.
function callbackTimeConfirmed(rows, raw, value) {
  const { spokenQuestionKey } = require('./spokenQuestionMatch');
  const permission = rows.findLastIndex(row => row.role === 'assistant');
  const key = spokenQuestionKey(value);
  if (!key || permission < 1 || /^(yes|yep|yeah|sure|ok|okay|no|it is|uh|um|not provided)$/.test(key)) return false;
  for (let i = permission - 1; i >= 0; --i) {
    const row = rows[i];
    const question = row.role === 'assistant' && /\b(?:when|what time|best time|good time)\b.*\b(?:call you|call back|callback)\b/i.test(row.content)
      && !/\b(?:number|work|job|start|begin)\b/i.test(row.content);
    const volunteered = row.role === 'user' && /\b(?:call me(?: back)?|call back|callback)\s+(?!number\b)/i.test(row.content);
    if (!question && !volunteered) continue;
    const answer = question ? i + 1 : i;
    const timing = raw[answer];
    if (answer >= permission || rows[answer].role !== 'user' ||
        !(timing.time > 0 && timing.time < timing.endTime && timing.endTime <= raw[permission].time) ||
        (question && !(raw[i].time < raw[i].endTime && raw[i].endTime <= timing.time))) return false;
    const text = rows[answer].content;
    if (/\?|\b(?:never call|do not call|don['’]t call|no callback)\b/i.test(text)) return false;
    const preference = text.replace(/^.*\b(?:call me(?: back)?|call back|callback)\s+/i, '');
    return key === spokenQuestionKey(text) || key === spokenQuestionKey(preference);
  }
  return false;
}

module.exports = { callbackCorrectionConflict, MONDAY, matchesMondayLine, CALLBACK_TIME, callbackTimeConfirmed };
