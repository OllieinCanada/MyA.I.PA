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


// Direct inbound work locations only. Never use this grammar for money,
// callback numbers, times or affirmative replies.
const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
function houseNumber(tokens) {
  const digits = tokens.map(t=>t==='oh' ? 0 : small.indexOf(t));
  if (digits.every(n=>n>=0 && n<10)) return digits.length<=6 ? digits.join('') : null;
  const pair = words => {
    if (words.length===1 && small.includes(words[0])) return small.indexOf(words[0]);
    const ten=tens.indexOf(words[0]), unit=small.indexOf(words[1]);
    if (ten>=0 && (words.length===1 || words.length===2 && unit>0 && unit<10))
      return (ten+2)*10 + (words.length===1 ? 0 : unit);
    return null;
  };
  const simple=pair(tokens);
  if (simple!==null) return String(simple);
  const hundred=tokens.indexOf('hundred');
  if (hundred>0) {
    const lead=pair(tokens.slice(0,hundred));
    const tail=tokens.slice(hundred+1);
    const rest=!tail.length ? 0 : pair(tail[0]==='and' ? tail.slice(1) : tail);
    if (lead>0 && rest!==null) return String(lead*100+rest);
    return null;
  }
  // "Two eighty" and "twelve thirty four" are grouped house numbers.
  const rest=pair(tokens.slice(1));
  if (digits[0]>0 && rest>=10) return String(digits[0])+rest;
  if (digits[0]>0 && tokens.length===3 && digits[1]===0 && digits[2]>=0 && digits[2]<10)
    return String(digits[0])+'0'+digits[2];
  return null;
}

function civicParts(value) {
  const numeric=/^(\d{1,6}[a-z]?)(?:[.,]?\s+(.+))?$/i.exec(value);
  if (numeric) {
    let [,number,street='']=numeric;
    // Join a split digit group only at the front of a civic address.
    // Keep a labelled unit, a hyphenated unit and an ordinal street distinct.
    const group=/^(\d{2}|\d(?: \d){0,4})(?: (.*))?$/.exec(street);
    if (group && (/^\d$/.test(number) || /^\d{2}$/.test(number) && group[1].length===1)
        && (!group[2] || !/^\d/.test(group[2]))) {
      number+=group[1].replaceAll(' ','');
      street=group[2] || '';
    }
    return {number,street};
  }
  const words=value.split(' '), tokens=[];
  let count=0;
  for (const word of words) {
    const parts=word.toLowerCase().replace(/[.,]$/,'').split('-');
    if (!parts.every(p=>small.includes(p) || tens.includes(p) || ['oh','hundred','and'].includes(p))) break;
    tokens.push(...parts);
    if (tokens.length>7) return null;
    count++;
  }
  if (!tokens.length) return {street:value};
  const number=houseNumber(tokens);
  return number ? {number,street:words.slice(count).join(' ')} : null;
}

const roadType=/^(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|boulevard|blvd|court|ct|crescent|cres|way|place|pl|terrace|trail|parkway|pkwy|circle|highway|hwy|line|square|gate|close)\.?$/i;
const niagaraTown=/(?:^|[,.]? +)(Grimsby|Grinsby|Grims Bee|Green['’]?s Bee|Beamsville|Lincoln|West Lincoln|Smithville|Welland|Pelham|Fonthill|Thorold|Fort Erie|Port Colborne|St\.? Catharines|Niagara Falls|Niagara[- ]on[- ]the[- ]Lake)$/i;
const grimsbySound=/^(?:grinsby|grims bee|green['’]?s bee)$/i;

function directCity(text) {
  const value=cityFromAnswer(text.trim().replace(/[.!?]+$/,'').replace(/,? +(?:ontario|on)$/i,''));
  return value && !grimsbySound.test(value) && !/\b(?:street|avenue|road|drive|unit|apartment)\b/i.test(value) ? value : null;
}

// A fragment stays out of the request and readback until the caller gives
// a number and a named street. Never infer a missing word from a prior job.
function workLocation(text, prior={}) {
  const value=clean(text.trim().replace(/\?$/,'')).replace(/^(?:yes|yeah|okay|sure)[,.] +/i,'')
    .replace(ADDRESS_LABEL,'').replace(/^(?:the )?(?:house number|street name|street) is /i,'')
    .replace(/^(\d{1,6}[a-z]?), (?=\p{L})/iu,'$1 ');
  if (!value || value.length>160 || /\b(?:or|instead|wrong|not|actually|maybe|unsure|cancel|stop|text|send)\b/i.test(value)) return null;
  let [line,city,extra]=value.replace(/,? +(?:ontario|on)$/i,'').split(/,? in |, (?!apt\.? |apartment |unit |suite |#)/i);
  if (extra!==undefined || city!==undefined && !place(city)) return null;
  const town=niagaraTown.exec(line);
  if (town) {
    if (city && city.toLowerCase()!==town[1].toLowerCase()) return null;
    city=town[1];
    line=line.slice(0,town.index);
  }
  const unclearCity=city && grimsbySound.test(city);
  if (unclearCity) city=undefined;
  const parsed=civicParts(line);
  if (!parsed) return null;
  let {number,street}=parsed;
  if (number && !/[1-9]/.test(number)) return null;
  if (street && (street.length>100 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ,.’'#-]*$/u.test(street)
      || !/\p{L}/u.test(street) || conversational(street)
      || /^(?:\d+ |east$|west$|south$|north$|a\.?m\b|p\.?m\b|noon\b|midnight\b|o['’]clock\b|minutes?\b|hours?\b|apt\b|unit\b|suite\b)/i.test(street))) return null;
  // A road type with a direction or unit is still missing its name.
  const core=street.replace(/,? (?:apt\.?|apartment|unit|suite|#) *[\w-]+$/i,'').replace(/ (?:east|west|north|south|[ewns])$/i,'');
  const suffix=roadType.test(core) ? street : undefined;
  if (suffix) street='';
  if (!number && !street && !suffix && !city) return null;
  if (number && street) {
    // Two short, different numbers on separate turns could be fragments
    // or a correction. Ask for the full number instead of guessing.
    if (prior.number && prior.number!==number && prior.number.length<=2 && number.length<=2)
      return {parts:{street,...(city ? {city} : {})}};
    if (!city && !unclearCity && prior.number===number) city=prior.city;
    return {streetAddress:number+' '+street,city,unclearCity};
  }
  const parts={...prior};
  if (unclearCity) {delete parts.city; parts.unclearCity=true;}
  if (number) parts.number=number;
  if (city) {parts.city=city; delete parts.unclearCity;}
  if (suffix) parts.suffix=suffix;
  if (street) {
    if (!prior.number && !roadType.test(street.split(' ').at(-1))) return null;
    parts.street=street;
  }
  if (parts.number && parts.street) {
    const type=parts.suffix?.split(/[ ,]/)[0];
    const hasType=roadType.test(parts.street.split(' ').at(-1));
    const tail=!type ? '' : !hasType ? ' '+parts.suffix : parts.suffix.slice(type.length);
    return {streetAddress:parts.number+' '+parts.street+tail,city:parts.city,unclearCity:parts.unclearCity};
  }
  return {parts};
}

module.exports = {workLocation, directCity, nameFromAnswer, nameCorrection, requiresNameReadback, cityFromAnswer, intakeDetails};
