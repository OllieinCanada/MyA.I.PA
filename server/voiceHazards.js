'use strict';

// Only evaluate caller speech. A warning can stop intake but its absence
// cannot supply a missing answer to the safety question.
const signals = [
  ['gas', /\bgas (?:leaks?|leakage|odou?r|smell|fumes?|emergency)\b/g],
  ['gas', /\bgas (?:(?:line|pipe|stove|meter|tank|furnace) )?(?:(?:is|has|may be|might be) )?(?:leaking|escaping|hissing|burst|ruptured)\b/g],
  ['gas', /\b(?:leaking (?:natural )?gas|leak (?:in|from|on) (?:the |my |a )?(?:natural )?gas (?:line|pipe|meter))\b/g],
  ['gas', /\b(?:smell(?:s|ing)?|odou?r) (?:(?:very |really )?(?:strongly|faintly) )?(?:like |of |a bit of |a lot of |a little |some )?(?:(?:natural )?gas|rotten eggs?)\b/g],
  ['gas', /\b(?:house|home|building|garage|room|bedroom|basement|apartment|kitchen|office|shop)(?: is|'s| was)? (?:fill(?:ed|ing)(?: up)? with|full of) (?:natural )?gas\b/g],
  ['carbon_monoxide', /\b(?:carbon monoxide|co) (?:alarms?|detectors?|poisoning|leaks?|exposure|warning|levels? (?:are )?high)\b|\b(?:exposed to|leaking|high levels of|detected) carbon monoxide\b/g],
  ['carbon_monoxide', /\b(?:carbon monoxide|co) (?:in|inside|throughout) (?:(?:my|our|the|this|a) )?(?:house|home|building|garage|room|bedroom|basement|apartment|kitchen|office|shop)\b/g],
  ['immediate', /\b(?:in (?:immediate |serious )?danger|immediate (?:threat|danger)|being attacked|unconscious|not breathing|can(?:not|'t) breathe|(?:building|ceiling|roof) (?:is )?(?:collapsing|caving in))\b/g],
  ['electrical', /\b(?:smoke|sparks?|sparking|arcing|fire|burning smell|smell (?:of |something )?burning)\b/g],
  ['electrical', /\b(?:electric(?:al)? shocks?|(?:got|getting) shocked|electrocut(?:ed|ion)|exposed (?:live |electrical )?wires?)\b/g],
  ['electrical', /\b(?:(?:downed|fallen) (?:power )?(?:wires?|lines?)|(?:wire|(?:power|hydro|electrical) line) (?:is )?(?:down|across (?:the |my |a )?driveway))\b/g]
];
const water = /\b(?:flood(?:ing|ed|waters?)?|water(?! (?:heaters?|tanks?|pumps?|softeners?|lines?|pipes?|filters?|supply)\b)|submerged)\b/;
// Installing an appliance near a breaker is routine. Water escaping from
// that appliance onto nearby equipment changes the priority immediately.
const activeLeak = /\b(?:leak(?:s|ing)?|dripping|spraying|pouring|burst) (?:right )?(?:on|onto|near|at|over|around|by|above|into|through|from)\b/;
const dangerousLocation = /\b(?:electrical (?:system|equipment|hazard|room|box)|panels?|breakers?|outlets?|power is (?:still )?on|live (?:equipment|wires?)|fuse box|foundation|structural (?:damage|risk|hazard))\b/;

// Suppress only a local denial or a clearly resolved issue. Evaluate the
// next signal independently, including a warning following an initial "No".
function inactive(before, signal, after) {
  if (/^(?:carbon monoxide|co) (?:in|inside|throughout) /.test(signal)
    && /\b(?:test|check|monitor|screen)(?:ing)? for $/.test(before)) return true;
  if (/\b(?:no|not|without|don't|do not|isn't|aren't|no signs? of|no longer|no evidence of) (?:any |a |an )?$/.test(before)
    || /\bno (?:smoke|sparks?|fire|gas leaks?)(?:, (?:smoke|sparks?|fire|gas leaks?))? or $/.test(before)
    || /\bno (?:smoke|sparks?|fire), $/.test(before) && /^ or (?:smoke|sparks?|fire)\b/.test(after)) return true;
  if (/\b(?:previously fixed|resolved|repaired|fixed|past) (?:a |the |my )?$/.test(before)
    || /^(?: (?:last (?:week|month|year)|yesterday|(?:years?|months?|weeks?|days?) ago))?[, ]+(?:but )?(?:it |that |which )?(?:was |is |has been |had been )?(?:already |fully |now )?(?:fixed|repaired|resolved|put out|extinguished)\b/.test(after)) return true;
  if (/\b\d{1,6} $/.test(before) && /^(?: [a-z]+){0,2} (?:road|street|avenue|drive|lane|way|rd|st|ave|dr|ln)\b/.test(after)) return true;

  // An equipment installation is different from an active alarm.
  const device = /(?:alarm|detector)s?$/.test(signal) || /^ (?:alarms?|detectors?|extinguishers?)\b/.test(after);
  if (device) {
    const activity = after.replace(/\b(?:not|isn't|wasn't) (?:going off|sounding|beeping|ringing|chirping|flashing)\b/g, '');
    if (/\b(?:going off|went off|sounding|beeping|ringing|chirping|activated|triggered|screaming|flashing)\b/.test(activity)) return false;
    return activity !== after || /\b(?:install\w*|new|replace\w*|quote|service|batter(?:y|ies)|testing|inspection|maintenance|repair)\b/.test(before + after);
  }
  return false;
}

function detectHazard(text) {
  if (typeof text !== 'string' || !text) return null;
  const normalized = text.toLowerCase().replaceAll('’', "'").replace(/[-\s]+/g, ' ')
    .replace(/\bc\.? ?o\.? (?=alarm|detector)/g, 'co ');
  for (const clause of normalized.split(/[.!?;]|\b(?:however|instead)\b/)) {
    for (const [kind, pattern] of signals) {
      for (const match of clause.matchAll(pattern)) {
        const before = clause.slice(Math.max(0, match.index - 64), match.index);
        const after = clause.slice(match.index + match[0].length, match.index + match[0].length + 72);
        if (!inactive(before, match[0], after)) return kind;
      }
    }
    const risk = clause.replace(/\b(?:no|without|not|isn't) (?:any )?(?:water|flood(?:ing|ed|waters?)?|submerged|leak(?:s|ing)?|dripping|spraying|pouring)\b/g, '');
    if (dangerousLocation.test(risk) && (water.test(risk) || activeLeak.test(risk))) return 'flood';
  }
  return null;
}

// A bare mention of a past problem is insufficient. Only an explicit
// denial can answer the current safety prompt, and the whole reply must fit.
function deniedHazards(text) {
  const answer = text.toLowerCase().trim().replace(/[.!]+$/, '');
  if (!/^no /.test(answer)) return false;
  const items = answer.slice(3).split(/, | or /);
  return items.length <= 4 && items.every(s => /^(?:no )?(?:smoke|sparks?|fire|burning smell|exposed wires?|gas leak|smell of gas)$/.test(s))
    && !detectHazard(text);
}

function safetyReply(kind) {
  switch (kind) {
    case 'gas':
      return 'Leave the building immediately. Avoid switches, flames and phones inside. From a safe place outside, call 911. Stay outside.';
    case 'carbon_monoxide':
      return 'Get everyone outside into fresh air immediately and call 911 from there. Stay outside until emergency responders say it is safe.';
    case 'flood':
      return 'Stay away from the water and electrical equipment. Move to safety without entering the water and call 911 from a safe place.';
    case 'immediate':
      return 'Move to safety if you can and call 911 immediately from a safe place.';
    default:
      return 'Move away from the electrical hazard or fire. Keep others and pets away. Do not touch wires or anything touching them. From a safe place, call 911. No technician has been dispatched.';
  }
}

module.exports = {detectHazard, deniedHazards, safetyReply};
