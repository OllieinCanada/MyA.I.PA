'use strict';

// Opinionated, opt-in migration for one existing direct assistant. No provider I/O.
// These are resource IDs, never credentials or caller-supplied tool parameters.
const { individualPricingPolicy, CHOICE_KEYS } = require('../src/features/signup/pricingPolicy');
const { detectHazard, deniedHazards } = require('./voiceHazards');
const { assessConfirmationHistory } = require('./callConfirmation');
const { mondayQuestion, mondayAffirmative, callbackAnswer } = require('./automaticCallbackConfirmation');
const { sameSpokenQuestion } = require('./spokenQuestionMatch');

const ROUTE = Object.freeze({
  businessId: 59,
  assistantId: '948274f4-f19d-492b-8641-440fda0ca226',
  phoneNumberId: '3c120ec4-1300-490d-94d2-7d193b3244af',
});
// Sunday uses a stored endCall tool alongside the inline notification tool.
const END_CALL_ID = '1bf11961-f731-43b7-9f97-d765acdb51cd';
const KEYS = [...CHOICE_KEYS, 'installationFreeEstimate'];
const MARKER = '## SUNDAY DIRECT CALLER ID V1';
const {SAFETY,SUNDAY_PERMISSION:PERMISSION,PERMISSION:previousPermission,NO_RATE,isSundayAssent}=require('./voicePhrasesV12');
const matchesLine = call => call?.assistantId === ROUTE.assistantId && call.phoneNumberId === ROUTE.phoneNumberId;

function enabledSnapshot(gate) {
  const messages = gate.assistantSnapshot?.model?.messages;
  return matchesLine(gate) && gate.businessId === ROUTE.businessId &&
    messages?.length === 1 && messages[0].role === 'system' && messages[0].content?.startsWith(MARKER + '\n');
}

function repairPolicy(pricing) {
  const policy = individualPricingPolicy(pricing);
  if (!policy.valid || KEYS.some(k => typeof pricing[k] !== 'boolean')) {
    throw Error('SUNDAY_UNVERIFIED_PRICING');
  }
  const statements = policy.pricingScript.split('\n').filter(x => x && !x.startsWith('New installations:'));
  if (!policy.includeVisitFee && !policy.includeHourlyRate) statements.unshift(NO_RATE);
  return statements;
}

// Build a replacement, never append overrides to the legacy duplicated prompt.
// Keep the existing greeting, voice, business context, server binding and tool identity.
function prepareSundayModel(gate, pricing) {
  const model = gate.assistantSnapshot?.model;
  const source = model?.messages?.[0]?.content;
  const tools = model?.tools?.filter(t => t.function?.name?.startsWith('send_call_summaries_')) || [];
  if (gate.assistantSnapshot?.toolIds?.length || gate.assistantSnapshot?.toolRefs?.length ||
      !matchesLine(gate) || gate.businessId !== ROUTE.businessId || model?.provider !== 'openai' ||
      model.model !== 'gpt-4o' || model.messages?.length !== 1 || model.messages[0].role !== 'system' ||
      typeof source !== 'string' || tools.length !== 1 || tools[0].function.name !== 'send_call_summaries_auto_2159_7d7c4574_v1' ||
      (model.toolIds?.length && (model.toolIds.length !== 1 || model.toolIds[0] !== END_CALL_ID)) || model.toolRefs?.length || model.tools.some(t => t !== tools[0] && t.type !== 'endCall')) {
    throw Error('SUNDAY_ROUTE_OR_MODEL_MISMATCH');
  }
  const sections = source.split(/\n(?=## )/).filter(s => s.startsWith('## Business context\n'));
  const flags = [...source.matchAll(/^MYAIPA_PRICING_CHOICES: (.+)$/gm)];
  const saved = flags.length === 1 ? JSON.parse(flags[0][1]) : null;
  if (sections.length !== 1 || !/^- Business name: Sunday electrical services$/im.test(sections[0]) ||
      !saved || KEYS.some(k => saved[k] !== pricing[k])) {
    throw Error('SUNDAY_SNAPSHOT_MISMATCH');
  }
  const repair = repairPolicy(pricing);
  // Selected amounts must also be present in the original pricing section.
  const original = source.split(/\n(?=## )/).find(s=>s.includes('MYAIPA_PRICING_CHOICES: '));
  if (repair.some(line => line !== NO_RATE && !original.split('\n').includes(line))) {
    throw Error('SUNDAY_PRICE_TERM_MISMATCH');
  }
  const {fromSnapshot,render}=require('./conversationV14');
  const profile=fromSnapshot(source);
  const generated=render(profile,{submissionTool:tools[0].function.name});
  // Preserve only the opt-in and pricing metadata needed by the backend.
  const flagsLine='MYAIPA_PRICING_CHOICES: '+JSON.stringify(Object.fromEntries(KEYS.map(k=>[k,saved[k]])));
  const prompt=[MARKER,flagsLine,generated.prompt].join('\n');
  const tool = structuredClone(tools[0]);
  tool.function.description = 'Submit these confirmed details once only after a fresh, explicit yes to both team and caller texts on the verified incoming line.';
  tool.messages = [{type:'request-start',content:'',blocking:false}];
  // Neither the model nor a spoken correction is a source of SMS destinations.
  const props = tool.function.parameters.properties;
  // A caller may agree to the callback number without authorizing any text.
  props.workDetailsConfirmed.description = 'True only after the caller approves the current recap through the complete two-text question. A callback or pricing yes is insufficient.';
  delete props.rawPhoneNumber;
  delete props.callbackNumber;
  tool.function.parameters.required = [...new Set([
    ...tool.function.parameters.required.filter(k => k !== 'rawPhoneNumber' && k !== 'callbackNumber'),
    'safetyConcern','jobDetails'
  ])];
  return {...model, messages:[{role:'system',content:prompt}], tools:model.tools.map(t=>t===tools[0]?tool:t)};
}

// Build a per-call patch without writing the saved assistant or gate.
function prepareSundayPatch(gate, pricing) {
  const model = prepareSundayModel(gate,pricing);
  const events = gate.assistantSnapshot.serverMessages ?? [];
  if (!Array.isArray(events)) throw Error('SUNDAY_EVENTS_INVALID');
  return {model, modelOutputInMessagesEnabled:false,
    serverMessages:[...new Set([...events,'tool-calls','end-of-call-report','conversation-update','transcript'])]};
}

// Both the signed inbound request and the notification reader must select
// the same release. A future saved prompt replaces this one-line rollout.
const SOURCE_SHA256 = 'fa8b1c227def105d5f1102238c3f5aa7e5c885c7671c6edb6d61092d1dd2da37';
function usableCallerId(number) {
  return typeof number === 'string' && /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(number);
}

function overridesFor(gate, call) {
  if (!matchesLine(gate) || gate.businessId !== ROUTE.businessId || gate.status !== 'active' ||
      process.env.SUNDAY_R4_ENABLED === 'false') return null;
  const snapshot = gate.assistantSnapshot;
  const model = snapshot?.model;
  const source = model?.messages?.[0]?.content;
  const tool = model?.tools?.[0];
  if (typeof source !== 'string' || require('node:crypto').hash('sha256', source) !== SOURCE_SHA256 ||
      model.toolIds?.length !== 1 || model.toolIds[0] !== END_CALL_ID || model.tools?.length !== 1 ||
      tool?.type !== 'function' || !tool.function?.name || Object.keys(tool).some(k => !['type','function'].includes(k)) ||
      !Array.isArray(snapshot.serverMessages) || !snapshot.serverMessages.includes('tool-calls') ||
      !snapshot.serverMessages.includes('end-of-call-report')) return null;
  try {
    const {pricing} = require('./conversationV14').fromSnapshot(source);
    const patch = prepareSundayPatch(gate, pricing);
    const {provider, model: name, messages, tools, toolIds} = patch.model;
    if (call && !usableCallerId(call.customer?.number)) {
      // Do not leave the SMS tool or even a sample permission question in
      // front of the model on a withheld-number call. Preserve safety advice.
      const context = messages[0].content.split('# 5. Workflow')[0];
      const content = context + '# 5. Workflow\nCaller ID is unavailable for this call. Ask the electrical safety question first: “'+SAFETY+'” Follow all emergency rules. Answer general business questions only. Explain that texts and callback submission are unavailable. Do not ask for permission, numbers or personal details. Never promise a callback.';
      return {...patch, model:{provider, model:name, messages:[{role:'system',content}], tools:[], toolIds}};
    }
    return {...patch, model:{provider, model:name, messages, tools, toolIds}};
  } catch {
    // A stale or malformed snapshot must not take the saved receptionist offline.
    return null;
  }
}

// A declarative recap can precede the exact terminal question. A second
// question in that turn makes a bare "yes" ambiguous.
function endsWithQuestion(text, question) {
  const value = text.trim();
  if (!value || value.length > 5000) return false;
  const body = value.slice(0,-1);
  if (body.includes('?')) return false;
  const start = Math.max(body.lastIndexOf('.'),body.lastIndexOf('!')) + 1;
  return sameSpokenQuestion(value.slice(start), question);
}

function clearSafetyAnswer(text) {
  return /^(?:no[,.! ]+)?there (?:isn't|is not)[.!]*$/i.test(text.trim())
    || /^(?:no(?:pe)?[,.! ]*)?(?:there(?:'s| is) )?no (?:electrical |immediate )?(?:danger|safety concerns?|hazards?)(?: right now)?[.!]*$|^(?:no|nope)[.!]*$/i.test(text.trim())
    || deniedHazards(text);
}

function strictlyAfter(question, reply) {
  return [question?.time,question?.endTime,reply?.time,reply?.endTime].every(Number.isFinite) &&
    question.time > 0 && question.time < question.endTime && question.endTime <= reply.time && reply.time < reply.endTime;
}

const optedOut = /\b(?:no (?:more )?(?:texts?|messages?|sms)|(?:don't|do not|never) (?:want|need|allow|consent to) (?:any |a |the )?(?:texts?|messages?|sms)|(?:stop|don't|do not|never|please don't) (?:send|text|message|notify)|opt out|cancel (?:it|that|the request))\b/i;
const withdraws = /\b(?:do not|don't|never|stop) (?:want (?:you to |to receive )?)?(?:call|contact|text|send|message|notify)\b/i;
const declinesOffer = /\b(?:no|nope|nah|stop|cancel|don['’]t|do not|rather not|not (?:now|today|me|to|on|this|interested|by|the team)|only|just (?:me|the team)|neither|decline|refuse)\b/i;
const ambiguousFan = /\b(?:steel and|sealing) fan\b/i;
const canonical = 'Should I send this request to the team now?';

// Sunday only. An acknowledgement during the first clause cannot grant
// permission. Require both exact clauses, adjacent turns and a later reply.
// Keep provider rows intact. The automatic path also requires corroboration
// from a separately authenticated, matching conversation update.
function splitQuestion(raw,i) {
  if(i<2)return false;
  const [first,ack,last]=raw.slice(i-2,i+1);
  if(first?.role!=='bot'||ack?.role!=='user'||last?.role!=='bot')return false;
  const text=row=>row.message??row.content;
  if(![first,ack,last].every(row=>typeof text(row)==='string'&&
    Number.isFinite(row.time)&&Number.isFinite(row.endTime)&&row.time>0&&row.endTime>row.time))return false;
  const beginning=text(first).trim(),end=text(last).trim();
  if(beginning.includes('?')||end.slice(0,-1).includes('?'))return false;
  // Both pieces must be from the same version. Never mix fragments.
  if(![PERMISSION,previousPermission].some(full=>{
    const boundary=full.indexOf(' and send');
    return boundary>0 && endsWithQuestion(beginning,full.slice(0,boundary)) &&
      sameSpokenQuestion(end,full.slice(boundary));
  }))return false;
  if(!/^(?:yeah|yep|yes|okay|ok|uh[- ]huh)[.!]?$/i.test(text(ack).trim()))return false;
  return ack.time>first.time && ack.time>=first.endTime-500 && ack.time<=first.endTime+1500 &&
    ack.endTime-ack.time<=1200 && last.time>=Math.max(first.endTime,ack.endTime) &&
    last.time-ack.endTime<=2000 && last.endTime-first.time<=30000;
}

function sundayDecision(rows, message, {corroborated=false, monday=false}={}) {
  const assent = text => monday ? mondayAffirmative(text, 'texts') : isSundayAssent(text);
  let pending, callbackTime, clarification;
  const stop = 'REFUSAL_CORRECTION_OR_UNCERTAINTY';
  const raw = message.artifact.messages;
  const caller = message.call.customer?.number;
  const blocked = (reason='FRESH_SEND_CONFIRMATION_REQUIRED') => ({
    normalized:rows, proof:{allowed:false,needsClarification:true,reason}, clarification
  });
  if (message.call.type !== 'inboundPhoneCall' || !usableCallerId(caller) || raw.length !== rows.length) return blocked(monday ? stop : undefined);
  let unclearOffers = 0;
  let safetyClearedAt = 0, callbackConfirmedAt = 0, previous, previousIndex, verifiedPair = false;
  const normalized = rows.map(r => r.role === 'assistant' ? {...r,content:'[other speech]'} : r);
  for (const [i,row] of rows.entries()) {
    if (row.role !== 'assistant' && row.role !== 'user') continue;
    const text = row.content.trim().replaceAll('’',"'");
    if (row.role === 'assistant') {
      verifiedPair = false;
      pending = monday ? mondayQuestion(text)
        : endsWithQuestion(text, SAFETY) ? 'safety'
        : endsWithQuestion(text, 'Is this the best callback number?') ? 'number' : null;
      if (pending === 'safety') safetyClearedAt = 0;
      if (pending === 'number') callbackConfirmedAt = 0;
      if (pending === 'callback') callbackTime = null;
      // Do not let legacy, draft or generic submit questions authorize this route.
      const approvedQuestion = monday ? pending === 'texts' :
        endsWithQuestion(text, PERMISSION) || endsWithQuestion(text, previousPermission) ||
          (corroborated && splitQuestion(raw,i) && Math.max(safetyClearedAt,callbackConfirmedAt)<=raw[i-2].time);
      if (approvedQuestion) normalized[i] = {...row,content:canonical};
    } else {
      const question = previous?.role === 'assistant' ? previous.content : '';
      const afterPermission = normalized[previousIndex]?.content === canonical && previous?.role === 'assistant';
      const textRequest = afterPermission || /\b(?:text|texts|sms|send a confirmation)\b/i.test(question);
      if (detectHazard(text) || optedOut.test(text) ||
          /\b(?:different|another|other|new|wrong) (?:phone |mobile |callback )?number\b/i.test(text) ||
          (textRequest && declinesOffer.test(text))) {
        return blocked('REFUSAL_CORRECTION_OR_UNCERTAINTY');
      }
      const consumed = raw[i].metadata?.llmConsumedTranscript;
      if (monday) {
        // Later corrections replace only their own field. An incomplete
        // correction invalidates the old answer rather than reviving it.
        const answer = callbackAnswer(text, pending === 'callback');
        if (answer !== undefined) {
          callbackTime = strictlyAfter(raw[previousIndex],raw[i]) ? answer : null;
          if (callbackTime) callbackTime.endTime = raw[i].endTime;
        }
        if (withdraws.test(text) || (typeof consumed === 'string' &&
            (withdraws.test(consumed) || optedOut.test(consumed) || detectHazard(consumed)))) {
          return blocked('REFUSAL_CORRECTION_OR_UNCERTAINTY');
        }
      }
      if (pending === 'safety') {
        if (monday && consumed != null && (typeof consumed !== 'string' || !clearSafetyAnswer(consumed))) return blocked(stop);
        if (/^(?:yes|yeah|yep|yup|there is a concern)\b/i.test(text) && !/\bno\b/i.test(text)) return blocked(monday ? stop : undefined);
        safetyClearedAt = strictlyAfter(raw[previousIndex],raw[i]) && clearSafetyAnswer(text) ? raw[i].endTime : 0;
      }
      if (pending === 'number') {
        if (/^(?:no|nope|nah|not|wrong)\b/i.test(text)) return blocked(monday ? stop : undefined);
        const confirmed = monday ? mondayAffirmative(text,'number') &&
          (consumed == null || mondayAffirmative(consumed,'number')) : /^(?:yes|yeah|yep|yup|absolutely|correct|that(?:'s| is) right|it is|sure)(?:[,.! ]+(?:it is|that's right|please))?[.!]*$/i.test(text);
        callbackConfirmedAt = strictlyAfter(raw[previousIndex],raw[i]) && confirmed ? raw[i].endTime : 0;
      }
      pending = null;
      // A transcript revision cannot turn conflicting speech into approval.
      // Metadata alone can never establish consent.
      if (textRequest && typeof consumed === 'string' &&
          (declinesOffer.test(consumed) || optedOut.test(consumed) || detectHazard(consumed))) {
        return blocked('REFUSAL_CORRECTION_OR_UNCERTAINTY');
      }
      const completed = strictlyAfter(raw[previousIndex],raw[i]);
      const approved = afterPermission && assent(text) && (consumed == null || assent(consumed));
      // A second unclear reply ends the offer, even if the model asks again.
      const unclear = monday ? textRequest && (!completed || !approved)
        : /\bmay i text\b/i.test(question) && !completed;
      if (unclear && ++unclearOffers >= 2) return blocked(monday ? stop : undefined);
      verifiedPair = approved && safetyClearedAt && callbackConfirmedAt && i === previousIndex + 1 &&
          completed && Math.max(safetyClearedAt,callbackConfirmedAt) <= raw[previousIndex].time &&
          raw[i].endTime <= message.timestamp &&
          message.timestamp - raw[i].endTime <= 60000;
      if (monday) {
        clarification = !safetyClearedAt ? 'safety' : !callbackConfirmedAt ? 'number' : 'texts';
        if (callbackTime && afterPermission && callbackTime.endTime > raw[previousIndex].time) callbackTime = null;
      }
      if (verifiedPair) {
        normalized[i] = {...row,content:'Yes.'};
      }
    }
    previous = row;
    previousIndex = i;
  }
  // The shared matcher is narrower than ordinary dialogue. Only project a
  // verified pair into it and retain the original history for audit.
  if (!verifiedPair) return blocked();
  return {normalized, proof:assessConfirmationHistory(normalized), callbackTime};
}

module.exports = { usableCallerId, ROUTE, MARKER, SAFETY, PERMISSION, NO_RATE, matchesLine, enabledSnapshot,
  overridesFor, repairPolicy, prepareSundayModel, prepareSundayPatch, END_CALL_ID, sundayDecision, splitQuestion, ambiguousFan };
