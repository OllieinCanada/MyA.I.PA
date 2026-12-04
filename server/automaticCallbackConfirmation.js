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

module.exports = { callbackCorrectionConflict };
