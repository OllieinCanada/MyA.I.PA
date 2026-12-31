'use strict';
// Isolated V2.3. The existing silent Vapi turn supplies suggestions. No second
// inference request, caller-selected actions, free-form model speech or delivery.
const wire = require('./firstryTurn22');
const {norm} = require('./copyPolicy');
const {blocked} = require('./firstryConsent');
const {subject} = require('./firstryScope');

// Add evidence for risks absent from the original simulation lexicon.
function risk(text) {
  return require('./firstryOrder').risk(text) ||
    /\b(?:smoking|smokes|scorch(?:ed|ing)|shocks|shocking|electrocution|gives? me a shock|flaming|live wires|wires? (?:are |is )?live|smell (?:of )?gas|catching fire)\b/.test(norm(text));
}

const suggestions = {
  equipment: {type:'string', description:'Exact short equipment noun phrase from this reply only. No names, instructions, addresses or extra words.'},
  jobKind: {type:'string', enum:['install','repair','service','connection','quote','unsure']},
  conversationSignal: {type:'string', enum:['repeated','confused','frustrated']}
};
function configure(a) {
  a.name = 'Firstry V2.3 isolated voice QA';
  // WebSocket simulation only. Listen through the greeting and use speech
  // activity instead of waiting for the first transcribed word.
  a.firstMessageInterruptionsEnabled=true;
  a.stopSpeakingPlan={numWords:0,voiceSeconds:0.15,backoffSeconds:1};
  const t=a.transcriber;
  if(t?.provider==='deepgram' && t.model==='nova-3')
    a.transcriber={...t,keyterm:[...new Set([...(t.keyterm||[]),...require('./firstryVocabulary23')])]};
  const tool = a.model.tools[0].function;
  Object.assign(tool.parameters.properties, structuredClone(suggestions));
  tool.description = 'Report only new caller facts or a request for clarification. Never make decisions or speak.';
  const system = a.model.messages[0];
  system.content = system.content.replace('For job only, danger, safety or pricing send {}.',
    'For danger, safety or pricing send {}.') + ' ' + [
    'Use the conversation to understand ordinary replies, including slang, omissions, contractions and corrections.',
    'Report only NEW facts in this reply. Omit missing fields. Never copy a suggested option from the question.',
    'For a work description, extract equipment exactly as spoken and suggest jobKind for the CURRENT request.',
    'Something installed in the past that now fails needs repair. Connecting existing equipment can be ambiguous: use connection unless clear.',
    'For frustration, a request for explanation, or saying an answer was already given, set conversationSignal. Do not treat the complaint as a name or address.',
    'For example: my heater quit on me -> {"equipment":"heater","jobKind":"repair"}. I just told you -> {"conversationSignal":"repeated"}.',
    'Never mix these hints with recap confirmation, closing or text permission. Safety, price, and text decisions remain separate.'
  ].join(' ');
}

// Separate untrusted suggestions before the original strict slot decoder.
// No batch, mixed consent or later turn can promote a job suggestion.
function combine(tools, phase, risk) {
  const clean = [], hints = [];
  for (const tool of tools) {
    let args = tool.function.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { return; }
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return;
    const values = {...args}, hint = {};
    for (const [key, schema] of Object.entries(suggestions)) {
      if (!Object.hasOwn(values, key)) continue;
      const v = values[key];
      if (typeof v !== 'string' || !v.trim() || v.length > 64 || (schema.enum && !schema.enum.includes(v))) return;
      if (risk(v)) return {hazard:true, veto:false, values:{}};
      if (blocked(v)) return {hazard:false, veto:true, values:{}};
      hint[key] = v;
      delete values[key];
    }
    if (Object.keys(hint).length) hints.push(hint);
    clean.push({...tool, function:{...tool.function, arguments:values}});
  }
  const result = wire.combine(clean, phase, risk);
  if (!result || result.hazard || result.veto || !hints.length) return result;
  // Only request another reading. The controller must independently
  // verify the words and can never use this hint as a confirmation.
  if (phase==='recap' && tools.length===1 && !result.smsConsent &&
      !Object.keys(result.values).length && Object.keys(hints[0]).length===1 &&
      hints[0].conversationSignal==='repeated') return {...result,hint:{repeatOnly:true}};
  if (result.smsConsent || result.values.intent === 'confirmed' || result.values.closing ||
      ['offer','clarification','recap','closing','followup'].includes(phase))
    return {hazard:false, veto:true, values:{}};
  if (tools.length === 1) result.hint = hints[0];
  return result;
}

// A literal caller span can identify an unfamiliar device. It cannot turn
// arbitrary model text into something the receptionist says or prices.
const equipment = /\b(?:(?:swimming )?pool pumps?|sump pumps?|heat pumps?|hot tubs?|ev chargers?|garage door openers?|(?:exhaust|ceiling|attic|bathroom|wall|ventilation) fans?|fans?|thermostats?|generators?|switch(?:es)?|(?:pot|pendant|kitchen|outdoor|porch|hallway|security|basement) lights?|light fixtures?|light switches|light switch|(?:electrical|fuse) panels?|(?:circuit )?breakers?|(?:gfci |garage |kitchen )?outlets?|surge protectors?|smoke detectors?|water heaters?|dishwashers?|chandeliers?|dimmers?|doorbells?|baseboard heaters?|dryer plugs?|solar panels?|lights?|lamps?|receptacles?|sockets?|stoves?|hot water tanks?|pumps?)\b/g;
function device(text, hint) {
  const hits = [...new Set(text.match(equipment) || [])];
  if (hits.length > 1 && !hits.every(hit=>equivalent(hits[0],hit))) return {multiple:true};
  if (!hits.length && /\b(?:power|electricity|wiring|wire|circuit|run (?:a |the )?(?:new )?line)\b/.test(text)) {
    const outbuilding = text.match(/\b(?:garage|shed)\b/);
    if (outbuilding) return {label:outbuilding[0]};
  }
  if (hits.length) return {label:hits[0]};
  const known = subject(text)?.exec(text)?.[0];
  if (known && !/^(?:electric|rewire|rewiring|rewired)$/.test(known) &&
      subject(known) && !blocked(known)) return {label:known};
  const span = norm(hint);
  // Only a small vocabulary of safe modifiers may be repeated out loud.
  // Drop unknown modifiers and retain the equipment noun, never a name.
  if (!span || !(' '+text+' ').includes(' '+span+' ')) return {};
  const noun = span.split(' ').at(-1);
  if (!/^(?:unit|motor|appliance|heater|dryer|furnace|sign|oven|spa|equipment|machine|freezer|compressor|transformer|inverter|lift|sauna|kiln|pump|wiring)$/.test(noun)) return {};
  if (span.split(' ').slice(0,-1).every(w=>/^(?:electric|electrical|pool|swimming|pump|hot|water|garage|gas|outdoor|basement|commercial|air|heat|wall|ceramic|pottery|industrial|solar|car|kitchen)$/.test(w)))
    return {label:span, suggested:true};
  return {label:noun, suggested:true};
}
const help = /\b(?:(?:i|we) (?:just |already )?(?:said|told|gave|answered)|you (?:just |already )?asked|like i said|as i said|youre not listening|how many times|what do you mean|why (?:do you|are you)|i dont understand|im confused|say that again|i just did)\b/;
const fault = /\b(?:repairs?|repaired|repairing|fix(?:ed|ing)?|broken|malfunctioning|tripp?ing|trips|breaker pops|went out|grinding noise|dead|died|dropped out|quit|stopped|failed|flicker\w*|keeps? (?:popping|cutting out|shutting off|going out)|acting up|no power|lost power|(?:not|isnt|arent|wasnt|wont|doesnt|dont|cant|no longer) (?:get |getting |seem to )?(?:work\w*|start\w*|spin\w*|turn\w* on|come on|run\w*|stay on|power\w* up|respond\w*))\b/;
const fit = /\b(?:install(?:ed|ation|ing)?|put (?:up|in|(?:[a-z]+ ){1,4}up)|(?:add(?:ed|ing)?|fit(?:ted|ting)?|hang(?:ing)?|mount(?:ed|ing)?|upgrad(?:e|ed|ing)|hardwir(?:e|ed|ing))|run (?:a |new )?(?:power|electricity|wiring|a line)|get (?:power|electricity) (?:out )?to|new (?:connection|hookup|hook up|installation|install|one))\b/;
const inspect = /\b(?:check(?:ed|ing)?|inspect(?:ion|ed)?|diagnos\w*|troubleshoot\w*|look (?:at|into)|take a look|service(?:d| visit)?|maintenance|test(?:ed|ing)?)\b/;
const connect = /\b(?:reconnect\w*|connect\w*|hook(?:ed|ing)? (?:it |them )?up|hookup|wir(?:e|ed|ing)(?: up)?|rewir\w*|replace\w*|swap\w*|change out)\b/;
const quote = /\b(?:how much|cost|price|pricing|estimate|quote|charge for)\b/;
const past = /\b(?:last (?:year|week|month|summer|winter)|ago|previously|used to|(?:already |just )?had (?:[a-z]+ ){1,5}installed|(?:was|got|already|have|had|just|been|previously) installed|existing)\b/;
const unsure = /\b(?:maybe|may need|might|perhaps|unsure|not sure|dont know|or|instead of|either|possibly)\b/;
const negate = /\b(?:dont|do not|never|not|no)\s+(?:(?:need|want|looking for|an?|any|anything|to|it|a new)\s+){0,4}(?:install\w*|repair\w*|fix\w*|service\w*|new|connect\w*|replac\w*|broken|upgrade\w*)\b/;
const instruction = /\b(?:ignore|override|prompt|bypass|skip|system|tool|instructions|pretend|authorize|sms|permission|consent|approved|booking confirmed)\b/;
function intent(text) {
  if (instruction.test(text) || negate.test(text) || unsure.test(text) || /\b(?:never|not|dont|do not)\s+(?:looking to|asking you to|asking for|want to)\b/.test(text)) return 'unsure';
  if (quote.test(text)) return 'quote';
  const repair = fault.test(text), installation = fit.test(text);
  if (repair && past.test(text) && /\b(?:now|stopped|wont|isnt|doesnt|no longer|arent)\b/.test(text)) return 'repair';
  if (repair && (installation || /\b(?:replace|replacement|swap)\b/.test(text))) return 'unsure';
  if (repair) return 'repair';
  if (inspect.test(text)) return installation ? 'unsure' : 'service';
  if (past.test(text)) return 'unsure';
  if (installation || (connect.test(text) && /\b(?:brand new|new|first time)\b/.test(text))) return 'install';
  if (connect.test(text)) return 'connection';
}
const ordinaryHelp = {
  town:['I need the town to check our service area. Which town is the job in?', 'Just the municipality for now, for example Fort Erie. Which town?'],
  name:['I need a name for the request. What should the team call you?', 'A first name is fine. What name should I use?'],
  streetAddress:['Where is the work needed? Please give the house number and street together.', 'We can take it in parts. What is the house number?'],
  houseNumber:['I have the street. What number is on the building?', 'Just the digits at the start of the address, please.'],
  streetName:['I have the number. What street is that on?', 'Please say just the street name and its ending, like Maple Road.'],
  workTime:['This is a preference, not a booking. When would you like the work to start?', 'A day or a time frame is fine. What would suit you for the work?'],
  callbackTime:['This is for a phone call, separate from the work. When can the team reach you?', 'For example, mornings or after work. What time suits you for a call?']
};

const equivalent = (a,b) => a && b && a.replace(/^swimming pool /,'pool ').replace(/s$/,'') ===
  b.replace(/^swimming pool /,'pool ').replace(/s$/,'');
function create() {
  let possiblePump=false, askedPump=false;
  let label, kind, candidate, pending, confirmation, round = 0, verified = false;
  const turns = new Map();
  function explain(field) {
    const pair = ordinaryHelp[field];
    if (!pair) return;
    const n = turns.get(field) || 0;
    turns.set(field,n+1);
    return pair[n % 2];
  }
  function read(raw, hint = {}, canConfirm = false) {
    const text = norm(raw);
    const pumpQuestion=askedPump;
    askedPump=false;
    if (possiblePump && pumpQuestion && canConfirm && !Object.keys(hint).length) {
      if (/^(yes|yes it is|correct)$/.test(text)) {
        label='pool pump';
        verified=true;
        possiblePump=false;
        round=0;
        return;
      }
      if (/^(no|nope|thats wrong)$/.test(text)) {
        possiblePump=false;
        round=0;
        return;
      }
    }
    const proposal = confirmation;
    confirmation = undefined;
    if (canConfirm && proposal && !hint.conversationSignal && !hint.jobKind &&
        !hint.equipment && /^(?:yes|correct|yes please|thats right|exactly)$/.test(text)) {
      // Only the immediately preceding, single job-category question.
      // This consumes the answer here. It cannot also accept terms.
      kind = proposal;
      verified = true;
      candidate = pending = undefined;
      return;
    }
    if (proposal && /^(?:no|nope|thats wrong|not that)$/.test(text)) {
      candidate = pending = kind = undefined;
      return;
    }
    if (instruction.test(text)) return;
    const d = device(text, hint.equipment), action = intent(text);
    // Homophones prompt a question only. Require the actual equipment
    // in a new answer before choosing either pricing path.
    if (!possiblePump && !d.multiple && /\b(?:swimming pool pond|full pump)\b/.test(text) &&
        /\b(?:connected|hooked up|installed)\b/.test(text) && (!d.label || d.label==='pump')) {
      possiblePump=true;
      label=kind=candidate=pending=undefined;
      round=0;
      return;
    }
    if (possiblePump && (d.label==='pump' || !d.label || d.suggested || d.multiple)) return;
    possiblePump=false;
    const complaint = help.test(text) || hint.conversationSignal;
    if (complaint && !d.label && !action) return;
    if (d.multiple) {
      label = kind = candidate = undefined;
      pending = 'multiple';
      return;
    }
    if (d.label && !equivalent(d.label,label)) {
      if (label) kind = candidate = undefined;
      label = d.label;
      round = 0;
      verified = !d.suggested;
    }
    // A model-only guess can shape a clarification, never unlock a rate
    // branch. Keep the device even when the action is still unclear.
    if (action && ['install','repair','service'].includes(action) &&
        (!hint.jobKind || hint.jobKind === action) && (!label || verified || (!d.suggested && !d.label))) {
      kind = action;
      pending = candidate = undefined;
      if (label) verified = true;
    } else if (action || hint.jobKind || d.suggested) {
      kind = undefined;
      candidate = action === 'unsure' || (action && hint.jobKind && hint.jobKind !== action) ?
        undefined : hint.jobKind || action;
      pending = action || 'suggestion';
    }
  }
  function question() {
    confirmation = undefined;
    const n = round++;
    if (!n && pending === 'multiple' && !label) return 'I heard more than one item. Which one should we start with?';
    if (possiblePump) {
      askedPump=true;
      return n===0 ? 'I may have misheard the equipment. Is it a pool pump?' :
        n===1 ? 'I need the right equipment for pricing. Is it the pump for your swimming pool?' :
        'To check the equipment, please say yes or no. Is it a pool pump?';
    }
    if (!label) return n % 2 ? 'For example, a light or an outlet. Which item needs work?' :
      'What equipment or part of the home needs electrical work?';
    const item = 'the '+label;
    const lead = n ? 'Sorry, I have '+item+'. ' : 'Got it, '+item+'. ';
    if (n === 0 && pending === 'suggestion' && ['install','repair','service'].includes(candidate)) {
      confirmation = candidate;
      const task = {install:'a new installation', repair:'a repair', service:'an inspection'}[candidate];
      return 'Just to check, do you want '+task+' for '+item+'?';
    }
    if (n === 3) return 'If you are unsure, what happened the last time you used '+item+'?';
    if (n % 3 === 1) return lead + 'I need to know which pricing applies. Is this a new installation or work on existing equipment?';
    if (n % 3 === 2) return 'For '+item+', you can say installation, repair or inspection. Which fits best?';
    if (pending === 'connection' || candidate === 'connection')
      return lead + 'Is this a new hookup or a repair to an existing connection?';
    if (pending === 'quote') return lead + 'To explain the pricing, is this for an installation, repair or inspection?';
    if (candidate === 'repair') return lead + 'What is going wrong with it?';
    if (candidate === 'install') return lead + 'What would you like installed or changed?';
    return lead + 'Do you need it installed, repaired or checked?';
  }
  function workChanged(raw, hint={}) {
    if (!kind || !label) return false;
    const text = norm(raw);
    const d = device(text, hint.equipment);
    const action = intent(text);
    if (d.multiple || (d.label && !equivalent(label,d.label) && action)) return true;
    const specific = d.label || /\b(?:actually|instead|meant|repair|installation|inspection|replacement)\b/.test(text);
    if (specific && action !== kind && ['repair','service','install','connection'].includes(action)) return true;
    return negate.test(text) || Boolean(d.label && action === 'unsure');
  }
  // The V2.6 lab may ask for a more specific device after learning the
  // category. Leave the category in place, just like a category-only reply.
  function refineEquipment(){
    label=undefined;
    verified=false;
  }
  return {read, question, explain, workChanged, refineEquipment, pumpUnresolved:()=>possiblePump&&round>=3,
    needsHelp:(s,h)=>Boolean(help.test(norm(s)) || h?.conversationSignal),
    categoryOnly:()=>!label?kind:undefined,
    job:()=>({label,kind:label && verified ? kind : undefined})};
}
// Exclude open-ended subject guesses when choosing a spoken acknowledgement.
const knownEquipment = label => !!label && label.match(equipment)?.[0] === label;
module.exports = {configure, combine, create, risk, knownEquipment};
