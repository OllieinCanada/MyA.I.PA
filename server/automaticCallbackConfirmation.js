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

// Reduce authenticated speech in order. A field belongs to the caller's answer,
// never to the assistant's recap or to a model-provided confirmation flag.
const { spokenQuestionKey } = require('./spokenQuestionMatch');
const { isSundayAssent } = require('./voicePhrasesV12');

function asksForBothTexts(key) {
  const clauses = key.split(' and ');
  if (clauses.length !== 2) return false;
  const [request, confirmation] = clauses;
  const opening = /^(?:may i|can i|shall i|would you like me to) /;
  const team = /^(?:text (?:the|our) team(?: these details)?|send (?:the|our) team (?:a text|these details by text))$/;
  const caller = /^(?:send (?:you )?a confirmation text|text (?:you )?(?:a |your )?confirmation) /;
  const incomingLine = /^(?:to|at|on) (?:this number|the number you're calling from)$/;
  return opening.test(request) && team.test(request.replace(opening, '')) &&
    caller.test(confirmation) && incomingLine.test(confirmation.replace(caller, ''));
}

function asksForIncomingNumber(q) {
  const subject = /^(?:is (?:this|the number you're calling from) (?:still )?)/;
  const suitability = /^(?:the best|a good|the right) (?:callback number|number (?:to|for (?:us|the team) to) (?:reach you|call you(?: back)?))$/;
  const useLine = /^(?:can|may|should) (?:i|we|the team|our team) (?:reach you|call you(?: back)?) (?:on|at) this number$/;
  const body = q.replace(/ for you$/, '');
  return useLine.test(body) || (subject.test(body) && suitability.test(body.replace(subject, '')));
}

function mondayQuestion(text) {
  const clean = text.trim();
  if (!clean || clean.length > 1500 || clean.slice(0,-1).includes('?')) return null;
  // The consent turn must be standalone. Both recipients, the text channel,
  // and the incoming line must be explicit, with no extra clauses.
  const key = spokenQuestionKey(clean) || '';
  if (asksForBothTexts(key)) return 'texts';

  // Only the final sentence can ask for a field. "Your callback is at 6.
  // Anything else?" must not consume the next answer as a new preference.
  const last = clean.split(/[.!]\s+/).at(-1);
  const q = spokenQuestionKey(last) || '';
  if (/^(?:before we proceed )?is there an electrical safety concern right now$/.test(q)) return 'safety';
  if (asksForIncomingNumber(q)) return 'number';
  if (/^(?:when|what time|what's (?:a good|the best) time|what is (?:a good|the best) time)\b/.test(q) &&
      /\b(?:call you(?: back)?|call back|callback|reach you)\b/.test(q) &&
      !/\b(?:number|work|job|start|begin|or|and|text|repair|appointment)\b/.test(q)) return 'callback';
  return null;
}

// Consume the whole reply. Chained affirmations are common in speech. An
// interjection, politeness, a conditional or an unmatched word cannot grant
// permission by itself. Never discard a negative or a correction as filler.
function mondayAffirmative(text, field) {
  if (typeof text !== 'string' || !text.trim() || text.length > 160 ||
      /[?…]|\.{3}|[-–—]\s*$/.test(text)) return false;
  let rest = text.toLowerCase().replaceAll('’', "'").replace(/[,.!\s]+/g, ' ').trim();
  const interjection = /^(?:(?:oh )?boy|wow|gosh) /;
  const noisy = interjection.test(rest);
  rest = rest.replace(interjection, '').replace(/^(?:oh|well|um+|uh+) /, '');
  if (!noisy && field === 'texts' && isSundayAssent(rest)) return true;
  const affirmative = field === 'number'
    ? /^(?:yes|yeah|yep|yup|sure|absolutely|correct|it is|that's right|that's correct|that works|of course|use this number)\b/
    : /^(?:yes|yeah|yep|yup|sure(?: thing)?|absolutely|certainly|of course|go ahead|please do|you (?:sure )?(?:may|can)|send both(?: texts)?)\b/;
  let count = 0;
  while (affirmative.test(rest)) {
    rest = rest.replace(affirmative, '').trim();
    count++;
  }
  return count >= (noisy ? 2 : 1) && /^(?:please|thanks|thank you)?$/.test(rest);
}

function timeKey(text) {
  if (typeof text !== 'string' || text.length > 160 || /[?…]|\.{3}/.test(text)) return '';
  // Permit formatting changes without dropping qualifiers such as "after".
  return text.toLowerCase().replaceAll('’', "'").trim()
    .replace(/\b(\d{1,2})(?::00)?\s*([ap])\.?\s*m\b\.?/g, '$1 $2m')
    .replace(/[.!]+$/, '').replace(/\s+/g,' ').trim();
}

function callbackAnswer(text, asked) {
  const volunteered = /\b(?:call me back|call me|call back|callback)\s+(?!number\b)/i.exec(text);
  if (!asked && !volunteered) return undefined;
  if (/\b(?:never|don't|don’t|do not|not sure|cancel|no callback|maybe|actually wait|instead of)\b/i.test(text)) return null;
  const preference = volunteered ? text.slice(volunteered.index + volunteered[0].length) : text;
  const value = timeKey(preference);
  const clock = /\b(?:\d{1,2}|noon|midnight|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/;
  const window = /\b(?:mornings?|afternoons?|evenings?|tonight|today|tomorrow|week|day|weekdays?|weekends?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|business hours|lunch|dinner|after work|after my shift)\b/;
  const flexible = /\b(?:anytime|any time|whenever|no preference|right away|immediately|asap|as soon as possible|now)\b/;
  if (![clock,window,flexible].some(pattern => pattern.test(value))) return null;
  return { value, original:timeKey(text) };
}

function callbackTimeConfirmed(answer, value) {
  const key = timeKey(value);
  return Boolean(answer && key && (key === answer.value || key === answer.original));
}

module.exports = { callbackCorrectionConflict, MONDAY, matchesMondayLine, CALLBACK_TIME,
  mondayQuestion, mondayAffirmative, callbackAnswer, callbackTimeConfirmed };
