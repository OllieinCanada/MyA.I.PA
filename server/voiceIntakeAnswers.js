'use strict';

// These helpers interpret a single caller turn. The controller decides whether
// the turn is current and which fields are open. Never infer a yes/no decision.
const {acceptsConfirmation} = require('./callConfirmation');
const NAME_LABEL = /^(?:my (?:full |first )?name(?: is|['’]s)|name is) /i;
const INTRO = /^(?:i am|i['’]m|this is|it is|it['’]s|you can call me|call me) /i;
const ADDRESS_LABEL = /^(?:(?:i live|i am|i['’]m|the work is|the job is) at|(?:my |the )?(?:street |work |service )?address is|it['’]s|it is|at) /i;
const CITY_LABEL = /^(?:(?:my |the )?(?:city|town) is|i live in) /i;
const DETAIL_BOUNDARY = /(?:[,;.] | and )(?:and )?(?=(?:my |the |i |city is |town is |address is |at \d|\d+ ))/i;

function clean(text) {
  if (typeof text !== 'string' || text.length > 1600 || /[?\r\n]/.test(text)) return '';
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').replace(/[.,! ]+$/, '');
}

// Exclude conversation, commands and job descriptions, including when a
// transcriber supplies a period instead of a question mark. Never use a list
// of "valid" names or require capitalization.
const conversation = new Set((
  'i me my we our you your they them that this it is are was have need want can could would should do ' +
  'no nope nah yes yeah yep yup okay ok sure correct wrong not never cancel stop send submit text confirm ' +
  'wait hold moment minute just already said told again repeat hear there here still ready now confused ' +
  'what who why where when how hello hi hey uh um hmm thanks thank please sorry pardon actually maybe ' +
  'unknown forgot unsure dunno none instead incorrect change skip prefer calling speaking something nothing perhaps probably possibly ' +
  'name address number phone call callback today tomorrow next week later morning afternoon evening ' +
  'unsafe safety danger smoke spark sparks sparking fire burning shock wires emergency problem issue ' +
  'install installation electrical panel power repair work quote price job and or but at in for to ' +
  'monday tuesday wednesday thursday friday saturday sunday after before lunch tonight'
).split(' '));
function conversational(value) {
  return value.toLowerCase().split(/[ .,’'-]/).some(word => conversation.has(word))
    || /^an? |\bdon['’]t\b|^(?:of course|one sec(?:ond)?|fine|great|all good|go ahead|anytime|any time)$/i.test(value)
    || acceptsConfirmation(value, 'Should I send this request to the team now?');
}

function parseName(value) {
  if (!value || value.length > 80) return null;
  // Combine only explicit letter-by-letter answers. Never guess a spelling
  // from sound or replace a name with a more familiar one.
  if (/^\p{L}(?:[- ]\p{L}){2,}$/u.test(value)) {
    const letters = value.replace(/[- ]/g, '');
    value = letters[0].toUpperCase() + letters.slice(1).toLowerCase();
  }
  const parts = value.split(' ');
  if (parts.length > 6 || !parts.every(part =>
    /^(?:\p{L}\.|[\p{L}][\p{L}\p{M}]*(?:[-’']\p{L}[\p{L}\p{M}]*)*)$/u.test(part))) return null;
  if (conversational(value) || /^(?:the |back$)|\b(?:street|avenue|road|boulevard|city|town)\b/i.test(value)) return null;
  return value;
}

// A transcript like the one on call 331 may represent a name or ordinary
// words. Keep it available to read back, without silently correcting it.
function requiresNameReadback(value) {
  return /^all over$/i.test(value);
}

function nameFromAnswer(text) {
  const answer = clean(text).replace(/^(?:hi|hello|hey|um|uh), /i, '');
  const [first, ...others] = answer.split(DETAIL_BOUNDARY);
  if (others.some(clause => NAME_LABEL.test(clause))) return null;
  return parseName(first.replace(NAME_LABEL, '').replace(INTRO, ''));
}

// "Actually, it's ..." is only a name correction in the context of a name
// question. A generic correction at the recap must identify the field.
function nameCorrection(text) {
  const answer = clean(text);
  const correction = answer.replace(/^(?:(?:no|actually|sorry)[,.]? |i meant |change (?:my |the )?name to )/i, '');
  if (correction === answer && !NAME_LABEL.test(answer)) return null;
  const value = nameFromAnswer(correction);
  return requiresNameReadback(value) ? null : value;
}

function place(value) {
  return value.length <= 66 && /^\p{L}[\p{L}\p{M}. ’'-]*$/u.test(value)
    && !conversational(value) && !/\b(?:apartment|unit|suite)\b/i.test(value);
}

function cityFromAnswer(text) {
  const city = clean(text).replace(CITY_LABEL, '').replace(/^(?:it['’]s|it is|we are|we['’]re) /i, '').replace(/^in /i, '');
  return place(city) ? city : null;
}

// Only explicit information can fill another field. If the caller supplied
// conflicting values, leave that field open rather than choosing one.
function intakeDetails(text) {
  const details = {}, conflicts = new Set();
  function add(field, value) {
    if (details[field] && details[field] !== value) conflicts.add(field);
    if (value) details[field] = value;
  }
  const clauses = clean(text).split(DETAIL_BOUNDARY);
  for (const clause of clauses) {
    if (NAME_LABEL.test(clause)) {
      const value = nameFromAnswer(clause);
      if (value && !requiresNameReadback(value)) add('name', value);
    } else if (CITY_LABEL.test(clause)) {
      const city = clause.replace(CITY_LABEL, '');
      if (place(city)) add('city', city);
    } else {
      // Preserve the work location in requests such as "I need a fan
      // installed at 12 King Street in Welland", without mistaking a
      // callback time ("call me at 12 noon") for an address.
      const address = clause.replace(ADDRESS_LABEL, '')
        .replace(/^i (?:need|want|would like) [^,.]{1,120} at (?=\d.* in )/i, '');
      const [street, city, extra] = address.split(/,? in |, (?!apt\.? |apartment |unit |suite |#)/i);
      if (extra !== undefined || !/^\d{1,6}[a-z]? [\p{L}\p{N}][\p{L}\p{M}\p{N} ,.’'#-]{1,99}$/iu.test(street)
          || !/\p{L}/u.test(street) || conversational(street)
          || /^\d+ (?:a\.?m|p\.?m|noon|midnight|o['’]clock|minutes?|hours?)\b/i.test(street)) continue;
      add('streetAddress', street);
      if (city && place(city)) add('city', city);
    }
  }
  for (const field of conflicts) delete details[field];
  return details;
}

module.exports = {nameFromAnswer, nameCorrection, requiresNameReadback, cityFromAnswer, intakeDetails};
