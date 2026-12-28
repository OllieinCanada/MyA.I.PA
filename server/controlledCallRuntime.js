'use strict';
// Shared durable controller. Call interpretation, save, question selection and
// output claims happen here; no conversational model composes the spoken text.
const {randomUUID, createHash} = require('node:crypto');
const canonical = x => Array.isArray(x) ? x.map(canonical) : x && typeof x === 'object'
  ? Object.fromEntries(Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => [k, canonical(x[k])])) : x;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const {acceptsConfirmation} = require('./callConfirmation');
const {QUESTIONS: TEXT_QUESTIONS} = require('./testoneTextConsent');
const {FAN_ACK} = require('./testoneIntakeRecovery');
const policy = require('./controlledConversationPolicy');
const {detectHazard, deniedHazards, safetyReply} = require('./voiceHazards');
const {sameSpokenQuestion, spokenQuestionKey} = require('./spokenQuestionMatch');
const {nameFromAnswer, nameCorrection, requiresNameReadback, cityFromAnswer, intakeDetails, directCity, workLocation} = require('./voiceIntakeAnswers');
const keyFor = id => 'controlled-call:v1:' + hash(id);
const eventKey = id => 'controlled-events:v1:' + hash(id);
const binding = call => hash([call.id, call.assistantId, call.phoneNumberId, call.customer?.number]);
const fail = code => Object.assign(new Error(code), {code});
// Only this module can associate a verified runtime rejection with an Error.
// Provider/model fields and arbitrary exceptions cannot forge audit authority.
const rulesVersion = row => row?.turnPolicy === 2 ? 'controlled-intake-v5' : 'controlled-intake-v4';
const rejectedTurns = new WeakMap();
function rejectedTurn(code, {context, call, history, timestamp, row}) {
  const error=fail(code),revision=Number.isSafeInteger(row?.revision)?row.revision:null;
  const rejection={version:1,rulesVersion:rulesVersion(row),code,stage:'before_intake_write',revision,
    expectedField:row?.pending?.field||null,expectedQuestion:row?.pending?.text||null,
    expectedQuestionSource:row?'runtime_guard':'not_available',
    timestampSource:Number.isSafeInteger(timestamp)?'provider_event':'server_received',
    providerTimestamp:Number.isSafeInteger(timestamp)?timestamp:null};
  const id='controlled-rejected-'+hash([code,words(history),revision]).slice(0,32);
  rejectedTurns.set(error,{context,rejection,message:{call,timestamp:Number.isSafeInteger(timestamp)?timestamp:Date.now(),
    artifact:{messages:history},controllerExchange:true,
    toolCallList:[{id,name:'manage_controlled_request',parameters:{action:'inspect',expectedRevision:revision||0}}]}});
  return error;
}
const rejectionEvidence = error => rejectedTurns.get(error)||null;
const YES = text => acceptsConfirmation(text, 'Should I send this request to the team now?');
// A reply to "Can the team call you back on this number?" is not
// authority for pricing, a recap, sending texts or changing the number.
const teamCallback = text => /^(?:yes|yeah|yep|sure)[,.!\s]+(?:they|you) can(?: call me back(?: on this number)?)?[.!\s]*$/i.test(text);
const callbackYes = (pending,text) => YES(text) || pending.directCallback === true && teamCallback(text);
function callbackObjection(events,since,answers) {
  return events.some(e => e.objectionAt >= since && !(e.teamCallback
    && answers.some(reply => reply.time === e.objectionAt && teamCallback(reply.content))));
}
// Only a response to a verified details readback. This is deliberately
// outside the shared affirmative matcher and cannot authorize a message.
const confirmsDetails = text => /^(?:(?:yes|yeah|yep)[,.! ]+it is|(?:(?:yes|yeah|yep)[,.! ]+)?(?:everything(?:['’]s| is)|that(?:['’]s| is) all) (?:right|correct|accurate))[.! ]*$/i.test(text);
const NO = text => /^(?:no(?:[, ]+(?:thanks|thank you))?|nope|not now|do not|don't|cancel|stop)[.!\s]*$/i.test(text);
const EXPLAIN = text => /^(?:like what|what[’']s that|what is that|what do you mean(?: by that)?|what does that mean|(?:can|could) you (?:please )?explain(?: that)?|please explain(?: that)?|i (?:do not|don[’']t) understand|i[’']?m confused|i (?:did not|didn[’']t) (?:catch|get) that|can you (?:say that again|repeat that|say it (?:another way|more simply))|pardon|sorry|huh|such as|for example)[.!?\s]*$/i.test(text);
const SAFETY_NO = text => deniedHazards(text) || /^(?:(?:no[.,!\s]+)*there(?:[’']s not| isn[’']t| is not)|nope|nothing unsafe|no danger|no,? (?:it[’']s )?just (?:a |an )?(?:planned )?(?:upgrade|installation))[.!\s]*$/i.test(text) || /^(?:no[.,!\s]*)+(?:(?:there(?:'s| is| are| isn't| is not)?\s+)?(?:no|none|not any)(?:\s+(?:safety concerns?|danger|problem|issues?))?[.!\s]*)?$/i.test(text) || /^(?:no safety concerns?|none)[.!\s]*$/i.test(text);
const UNKNOWN = text => /^(?:hi|hello|hey|yes|yeah|okay|ok|wait|hold on|um|uh|what|not sure|i don['’]?t know)[.!?\s]*$/i.test(text);
const DECLINE = text => /^(?:no(?: preference)?|anytime|any time|whenever|not sure|i don['’]?t know|skip(?: it)?)[.!\s]*$/i.test(text);
const DETAIL_FIELDS = new Set(['name','streetAddress','city','preferredStartDate','bestCallbackTime']);
const REPEAT_REQUEST = text => /^(?:i (?:already )?(?:said (?:yes|no)|told you(?: that)?(?: already)?)|one (?:moment|second)|hold on|(?:could|can) you repeat (?:the (?:whole )?question|that)(?: please)?|say that again|i['’]?m still here|i am still here)[.!?\s]*$/i.test(text);
function explicitStop(text) {
  if (/\b(?:do not|don['’]t|stop|not comfortable with).{0,35}\b(?:record|recording|recorded)\b/i.test(text)) return 'recording_objection';
  if (detectHazard(text)) return 'safety_stop';
  if (/^(?:cancel|stop|never mind|do not send|don['’]t send)[.!\s]*$/i.test(text)) return 'caller_cancelled';
  if (/\b(?:(?:do not|don['’]t|stop|never)\s+(?:(?:consent|give permission|agree) to (?:a |any |the )?)?(?:send|sending|text|texts|texting)|no texts?(?: please)?)\b/i.test(text)) return 'text_permission_declined';
  return null;
}
const SAY = value => String(value || '').replace(/[?\r\n\t]/g, ' ').replace(/\b(?:callbackNumber|nextField|preferredStartDate|bestCallbackTime|pricingDiscussed)\b/g, '').replace(/\s+/g, ' ').trim().slice(0, 150).replace(/[.!]+$/, '');
const Q = Object.freeze({requestType: 'What work would you like done?', jobDetails: 'What would you like done to the ceiling fan?',
  name: 'What is your name?', streetAddress: 'What is the street address for the work?', city: 'Which city is that in?',
  callbackNumber: 'Can the team call you back on this number?', preferredStartDate: 'When would you prefer the work to start?',
  bestCallbackTime: 'When would you prefer a callback?', safetyConcern: 'Is there an electrical safety concern right now?',
  pricingApproval: 'Would you like to continue with those prices?',
  additions: 'Is there anything else you would like to add?',
  additionText: 'What would you like me to add?', message: 'What message would you like me to pass on?'});

// Only omit context the controller marked as optional. A pricing or permission
// prompt keeps the pricing terms or request recap as part of its question.
function withPreface(prompt, preface) {
  if (!preface) return prompt;
  return {...prompt, text: preface + ' ' + prompt.text, retryText: prompt.retryText || prompt.text};
}
const EXPLANATION_PREFACE = Object.freeze({
  pricingApproval:'These are the prices just described; the team confirms the final work and price before starting.',
  permission:'This sends your request to the business by text and a confirmation to you.'
});
function retryQuestion(pending) {
  if (pending.retryText) return pending.retryText;
  // Calls started before this change may already have these optional prefaces.
  if (pending.field === 'safetyConcern' && pending.text.endsWith(SIMPLE_SAFETY)) return SIMPLE_SAFETY;
  const preface = EXPLANATION_PREFACE[pending.field];
  if (!preface) return pending.text;
  let text = pending.text;
  while (text.startsWith(preface + ' ')) text = text.slice(preface.length + 1);
  return text;
}

// Deterministic help keeps one pending field; it never supplies a caller value.
function explain(pending) {
  const {field} = pending;
  if (field === 'recap') return {...pending};
  if (field === 'city' && pending.spellCity) return {field, spellCity:true, text:SPELL_CITY};
  const prompt = {field, text:retryQuestion(pending)};
  if (field === 'safetyConcern') return withPreface({field, text:SIMPLE_SAFETY}, 'I mean things like sparks, smoke, a burning smell or exposed wires.');
  if (field === 'pricingApproval' || field === 'permission') return withPreface(prompt, EXPLANATION_PREFACE[field]);
  if (field === 'recoveryChoice') return withPreface({field, text:'Would you like to try again?'}, 'You can say try again or stop.');
  const simple = {
    requestType:'What electrical work do you need, such as installing or fixing something?',
    jobDetails:'What would you like us to do with it?',
    name:'What name should we put on your request?',
    streetAddress:'What is the house number and street where the work is needed?',
    city:'Please tell me the city or town for the work.',
    callbackNumber:'Can the team phone you back using the number you are calling from?',
    preferredStartDate:'What day would you like the work to start? You can say not sure.',
    bestCallbackTime:'What time is good for the team to phone you? You can say anytime.',
    additions:'Is there anything else the team should know?',
    additionText:'What extra detail should I add?', message:'What message should I give the team?'
  };
  return {...prompt, text:simple[field] || prompt.text};
}
function offerRecovery(row, field) {
  row.attempts.recoveryChoice = 0;
  row.recovery = {field, text:retryQuestion(row.pending), ...(row.pending.spellCity ? {spellCity:true} : {})};
  row.prepared = null;
  if (row.turnPolicy === 2) return {field:'recoveryChoice', text:'Would you like to try again?'};
  return withPreface({field:'recoveryChoice', text:'Would you like to try again?'}, 'Let me put it another way.');
}
function authority(context, call) {
  return hash([context.businessId, context.assistantId, context.phoneNumberId, context.from, context.owner,
    context.signupAttemptId, context.controlledPolicy, context.controlledSummaryToolName, call.customer?.number]);
}
function assertContext(context, call, env) {
  if (env.CONTROLLED_VOICE_ENABLED === 'false' || context?.controlledVoiceEligible !== true || context.eligible !== true
    || context.assistantId !== call?.assistantId || context.phoneNumberId !== call.phoneNumberId
    || !Number.isSafeInteger(context.businessId) || !/^\+[1-9]\d{7,14}$/.test(call.customer?.number || '')
    || !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{1,179}$/.test(call.id || '')
    || !context.controlledPolicy || !/^send_call_summaries_auto_/.test(context.controlledSummaryToolName || '')) throw fail('controlled_route_unproven');
}
async function locked(prisma, id, fn) {
  if (!prisma?.runtimeStore || !prisma.$transaction) throw fail('controlled_store_unavailable');
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${keyFor(id)}))::text`;
    return fn(tx);
  }, {maxWait: 1000, timeout: 4000});
}
function history(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw fail('controlled_history_required');
  let bytes = 0;
  return rows.filter(r => ['assistant', 'bot', 'user'].includes(r?.role)).map(r => {
    const text = r.message ?? r.content;
    if (typeof text !== 'string' || text.length > 5000 || (bytes += text.length) > 120000
      || r.message !== undefined && r.content !== undefined && r.message !== r.content) throw fail('controlled_history_invalid');
    return {role: r.role === 'bot' ? 'assistant' : r.role, content: text, time: r.time ?? null, endTime: r.endTime ?? null};
  });
}
const words = h => h.map(r => ({role: r.role, content: r.content}));
function answerPair(h) {
  const index = h.findLastIndex(r => r.role === 'assistant'), answers = h.slice(index + 1);
  const valid = r => Number.isFinite(r.time) && Number.isFinite(r.endTime) && r.time < r.endTime;
  const overlap = answers.length === 2 && answers.every(r => r.role === 'user' && YES(r.content) && valid(r))
    && answers[0].time < answers[1].endTime && answers[1].time < answers[0].endTime;
  return {question: h[index], answers, valid: answers.length === 1 && answers[0].role === 'user' || overlap};
}
function callerRisk(text, context) {
  const hazard = detectHazard(text);
  if (hazard || !context?.controlledPolicy?.directSafety) return hazard;
  // A caller can correct an earlier denial without naming a specific hazard.
  // An explicit report vetoes pricing and submission, even on a later turn.
  const report = /\b(?:there(?:['’]s| is| are)|(?:i|we) (?:do )?have|it(?:['’]s| is)|this is) (?:now )?(?:an? |some )?(?:(?:immediate|electrical) )*(?:safety (?:concerns?|issues?|hazards?|risks?)|hazards?|emergency|danger|unsafe|dangerous)\b/i;
  return report.test(text) ? 'electrical' : null;
}
// Never scan the assistant's examples as caller warnings. A split warning
// can stop intake, even when these fragments cannot authorize a field save.
function callerHazard(answers, context) {
  for (const reply of answers) {
    const kind = callerRisk(reply.content, context);
    if (kind) return kind;
  }
  return answers.length > 1 ? callerRisk(answers.map(r => r.content).join(' '), context) : null;
}
function corroborated(broker, h) {
  const pair = answerPair(h);
  return Boolean(pair.valid && (broker?.final?.text === h.at(-1)?.content
    || pair.answers.length === 2 && pair.answers.some(r => r.content === broker?.final?.text)));
}
const fresh = timestamp => Number.isSafeInteger(timestamp) && Date.now() - timestamp <= 60000 && timestamp <= Date.now() + 5000;
// The conversation update can separate an initial line check from the
// request while the model includes both in one answer. Only account for
// the extra speech interval if the same greeting is independently timed.
function openingGreeting(broker, reply, starts, stops, parts) {
  const live = broker.history, greeting = live?.[1], job = live?.[2];
  // An assistant transcript can be nested entirely inside the caller's
  // words. It must not be another spoken turn (checked by joinedAnswer).
  if (live?.length === 4) {
    const aside = live[3];
    if (aside.role !== 'assistant' || !(aside.time >= job.time && aside.time < aside.endTime
      && aside.endTime <= job.endTime)) return false;
  } else if (live?.length !== 3) return false;
  if (live[0].role !== 'assistant' || greeting.role !== 'user' || job.role !== 'user'
    || !/^(?:hello|hi|hey)[.?!]*$/i.test(greeting.content)
    || !fresh(broker.historyAt) || broker.historyAt < job.time
    || ![greeting.time,greeting.endTime,job.time,job.endTime].every(Number.isFinite)
    || greeting.time >= greeting.endTime || greeting.time < starts[0].timestamp || greeting.endTime > stops[0].timestamp
    || job.time < greeting.time || job.time > parts[0].timestamp || job.time >= job.endTime || job.endTime < starts.at(-1).timestamp
    || broker.final.timestamp > job.endTime + 1200
    || job.content !== parts.map(e=>e.text).join(' ') || greeting.content+' '+job.content !== reply) return false;
  return true;
}

// The second final in call 355 had its own timed conversation row, but
// no second speech interval. Keep the normal deadline for the first stop.
// Only an opening job can use the second row as a separate time anchor.
function timedJobContinuation(broker, incoming, parts, start, stop) {
  const live = broker.history;
  if (parts.length !== 2 || incoming.length !== 2 || live?.length !== 3
    || !fresh(broker.historyAt) || !sameHistoryPrefix(incoming, live, 1)
    || incoming[1].time != null || incoming[1].endTime != null
    || incoming[1].content !== parts[0].text + ' ' + parts[1].text) return false;
  const [, first, last] = live;
  if (first.time < start || first.time > stop || first.endTime < stop
    || parts[0].timestamp < stop || parts[0].timestamp > stop + 1200
    || Math.max(first.endTime, parts[0].timestamp) >= last.time
    || last.time - first.endTime > 1200 || broker.historyAt < last.time
    || Math.abs(broker.historyAt - parts[1].timestamp) > 1200) return false;
  for (const [i, row] of [first, last].entries()) {
    const part = parts[i];
    if (row.role !== 'user' || row.content !== part.text || !fresh(row.time) || !fresh(row.endTime)
      || row.time >= row.endTime || part.timestamp < row.time || Math.abs(part.timestamp - row.endTime) > 1200
      || explicitStop(row.content) || /\b(?:actually|instead|cancel|stop|correction|never mind)\b/i.test(row.content)) return false;
  }
  if (/\b(?:do not|don['’]t|not|no longer|skip|changed my mind)\b/i.test(incoming[1].content)) return false;
  const job = work(last.content, {});
  return Boolean(job.jobDetails && job.requestType && job.requestType !== 'message'
    && !work(first.content, {}).requestType && work(incoming[1].content, {}).requestType === job.requestType);
}

// A call may deliver one answer as several final events, including a last
// fragment just after speech stopped. Never infer a missing word or combine
// across another speaker or interruption. Two turns require explicit proof below.
function joinedAnswer(broker, incoming, pendingAt = 0, saved, reconcile) {
  if (!broker?.final || broker.clipped || !fresh(broker.final.timestamp)) return null;
  const {question, answers} = answerPair(incoming);
  if (!question || !answers.length || answers.length > 6 || answers.some(a => !a.content.trim())) return null;
  const events = [...broker.events].sort((a,b) => a.timestamp - b.timestamp);
  const boundary = events.findLastIndex(e => e.type === 'speech-update' && e.role === 'assistant' && e.status === 'stopped');
  if (boundary < 0 || events[boundary].timestamp < pendingAt) return null;
  const turn = events.slice(boundary + 1);
  const starts = turn.filter(e => e.type === 'speech-update' && e.role === 'user' && e.status === 'started');
  const stops = turn.filter(e => e.type === 'speech-update' && e.role === 'user' && e.status === 'stopped');
  // Account for every turn. Only the opening job can include a separate
  // greeting without a final. Neither consent nor safety uses this path.
  const opening = !saved && incoming.findIndex(r => r.role === 'user') === incoming.length - 1;
  if (reconcile && (opening || saved?.pending?.field === 'requestType')
    && starts.length >= 2 && starts.length === stops.length && answers.length === 1) {
    const parts = turn.filter(e => e.type.startsWith('transcript'));
    const offset = starts.length - parts.length;
    const reply = answers[0].content;
    if (!parts.length || parts.length > 2 || parts.at(-1).timestamp !== broker.final.timestamp
      || parts.at(-1).text !== broker.final.text || starts[0].timestamp <= events[boundary].timestamp
      || turn.some(e => e.role === 'assistant' || ['assistant.speechStarted','user-interrupted','provider.failed'].includes(e.type))
      || new Set(starts.map(e=>e.turn)).size !== starts.length
      || starts.some((start,i) => !Number.isSafeInteger(start.turn) || start.turn < 0 || start.turn !== stops[i].turn
        || start.timestamp >= stops[i].timestamp || i && stops[i-1].timestamp >= start.timestamp)) return null;
    if (offset === 0) {
      if (parts.map(e=>e.text).join(' ') !== reply) return null;
    } else if (!opening || offset !== 1 || !openingGreeting(broker,reply,starts,stops,parts)) return null;
    // Call 353's final led its stop by 533 ms. Both stops must exist.
    for (const [index,p] of parts.entries()) {
      const i = index + offset;
      if (!p.text.trim() || !fresh(p.timestamp) || p.timestamp < starts[i].timestamp
        || p.timestamp < stops[i].timestamp - (opening ? 600 : 0) || p.timestamp > stops[i].timestamp + 1200
        || index && parts[index-1].timestamp >= p.timestamp
        || explicitStop(p.text) || /\b(?:actually|instead|cancel|stop|correction|never mind)\b/i.test(p.text)) return null;
    }
    const intent = work(reply,{}).requestType;
    if (!intent || work(parts.at(-1).text,{}).requestType !== intent || parts.slice(0,-1).some(p=>work(p.text,{}).requestType)) return null;
    return incoming;
  }
  if (starts.length !== 1 || stops.length !== 1 || !Number.isSafeInteger(starts[0].turn)
    || starts[0].timestamp <= events[boundary].timestamp || starts[0].turn !== stops[0].turn || starts[0].timestamp >= stops[0].timestamp
    || turn.some(e => e.role === 'assistant' || ['assistant.speechStarted','user-interrupted','provider.failed'].includes(e.type))) return null;
  const parts = turn.filter(e => e.type.startsWith('transcript'));
  if (parts.length < 2 || parts.length > 6 || parts.at(-1).timestamp !== broker.final.timestamp
    || parts.at(-1).text !== broker.final.text
    || parts.some((e,i) => !fresh(e.timestamp) || !e.text.trim() || e.timestamp < starts[0].timestamp
      || i && e.timestamp <= parts[i-1].timestamp)) return null;
  if (parts.at(-1).timestamp > stops[0].timestamp + 1200
    && !(reconcile && opening && timedJobContinuation(broker, incoming, parts, starts[0].timestamp, stops[0].timestamp))) return null;
  const join = values => values.join(' ').trim().replace(/\s+/g,' ');
  const content = join(parts.map(e => e.text));
  if (content.length > 1600 || content !== join(answers.map(a => a.content))) return null;
  return [...incoming.slice(0,-answers.length), {role:'user', content, time:answers[0].time, endTime:answers.at(-1).endTime}];
}

const HEARING = "I'm here. ";
const REPEAT = "Sorry, I missed part of that. ";
const contactCheck = text => /(?:^|[.!?,]\s*|\s)(?:hello|are you (?:still )?there|(?:can|did|do|could) you (?:still )?hear me)(?: now)?[.!?\s]*$/i.test(text);
function promptMatches(actual, expected) {
  return [expected, HEARING + expected, REPEAT + expected].some(q => sameSpokenQuestion(actual,q));
}

async function observe({prisma, authenticated, message, readContext, env = process.env}) {
  if (authenticated !== true || !fresh(message?.timestamp)) return {captured: false};
  if (!['conversation-update', 'transcript', 'transcript[transcriptType="final"]', 'assistant.speechStarted', 'speech-update', 'user-interrupted', 'provider.failed'].includes(message.type)) return {captured: false};
  if (message.type === 'transcript' && (message.role !== 'user' || message.transcriptType !== 'final')) return {captured: false};
  const context = await readContext(message.call);
  if (!context?.controlledVoiceEligible) return {captured: false};
  assertContext(context, message.call, env);
  return locked(prisma, message.call.id, async tx => {
    const key = eventKey(message.call.id), saved = await tx.runtimeStore.findUnique({where: {key}});
    let row = saved?.data || {scope: authority(context, message.call), expiresAt: Date.now() + 2 * 3600000, events: [], clipped: false};
    if (row.scope !== authority(context, message.call) || row.expiresAt < Date.now()) throw fail('controlled_event_scope_changed');
    const event = {type: message.type, timestamp: message.timestamp};
    if (message.type === 'conversation-update') {
      const h = history(message.artifact?.messages || message.messages);
      // A shorter history or a full event buffer must not erase a warning.
      // A call-scoped hazard can only veto an action, never authorize one.
      const {answers} = answerPair(h);
      row.hazardKind ||= callerHazard(answers,context);
      for (const reply of answers) {
        const at = Number.isFinite(reply.time) ? reply.time : message.timestamp;
        if (explicitStop(reply.content) === 'safety_stop') event.hazardAt = Math.max(event.hazardAt ?? 0, at);
        if (!YES(reply.content)) {
          event.objectionAt = Math.max(event.objectionAt ?? 0, at);
          // Keep the generic veto. Only a single, timed callback reply can
          // be matched back to its own turn by callbackObjection.
          if (answers.length === 1 && Number.isFinite(reply.time) && teamCallback(reply.content))
            event.teamCallback = true;
          if (answers.length === 1 && Number.isFinite(reply.time) && confirmsDetails(reply.content))
            event.detailsAnswer = true;
        }
      }
      if (!row.historyAt || message.timestamp >= row.historyAt) { row.history = h; row.historyAt = message.timestamp; }
    } else if (message.type.startsWith('transcript')) {
      if (message.role !== 'user' || typeof message.transcript !== 'string' || message.transcript.length > 1600) return {captured: false};
      event.text = message.transcript;
      row.hazardKind ||= callerRisk(event.text,context);
      if (!row.final || message.timestamp >= row.final.timestamp) row.final = {text: message.transcript, timestamp: message.timestamp};
    } else if (message.type === 'assistant.speechStarted') {
      if (typeof message.text !== 'string' || message.text.length > 5000 || !Number.isSafeInteger(message.turn)) return {captured: false};
      Object.assign(event, {text: message.text, turn: message.turn, source: message.source || 'unknown'});
      const timing = message.timing;
      if (timing?.type === 'word-progress') {
        const valid = Number.isSafeInteger(timing.totalWords) && timing.totalWords >= 0
          && Number.isSafeInteger(timing.wordsSpoken) && timing.wordsSpoken >= 0 && timing.wordsSpoken <= timing.totalWords;
        event.wordsSpoken = valid ? timing.wordsSpoken : -1;
        event.completeWords = valid && timing.totalWords > 0 && timing.wordsSpoken === timing.totalWords;
      }
    } else if (message.type === 'speech-update') Object.assign(event, {role: message.role, status: message.status, turn: message.turn});
    else if (message.type === 'user-interrupted') event.turnId = String(message.turnId || '').slice(0, 120);
    if (!row.events.some(e => hash(e) === hash(event))) {
      if (row.events.length >= 500) row.clipped = true;
      else row.events.push(event);
    }
    if (saved) await tx.runtimeStore.update({where: {key}, data: {data: row}});
    else await tx.runtimeStore.create({data: {key, data: row}});
    return {captured: true};
  });
}
function work(text, current) {
  const s = text.toLowerCase().replaceAll('’', "'");
  // A tentative extra does not make an explicit installation request tentative.
  const primary = s.split(/ and (?:maybe|perhaps) /, 1)[0];
  const installation = /^(?:well[, ]+)?(?:i\s+)+(?:want to|wanna|need to|would like to) (?:put in|install|put) (?:an? |a new )?(?:electrical )?(?:panel|outlet|light fixture|breaker)(?: in)?[.! ]*$/.test(primary);
  if (installation && !/\b(?:or|instead|actually|not|cancel|forget|stop|change|never mind)\b/.test(s)) return {requestType:'installation', jobDetails:text};
  if (/\b(?:maybe|perhaps|don't want|do not want|not a repair|or)\b/.test(s)) return {};
  // A request to price a job is not an instruction to start that job.
  if (/^(?:can i get|could i get|i(?:'d like| would like| need| want)|please give me) (?:a |an )?(?:quote|estimate) (?:for|on) .+/i.test(s)
    && !/\b(?:cancel|not|instead|dispute|don't)\b/.test(s)) return {requestType:'quote',jobDetails:text};
  if (/\b(?:inspect(?:ion)?|diagnos(?:e|is))\b/.test(s) && /\bonly\b/.test(s)
    && !/\b(?:install|replace|repair|fix|cancel|not)\b/.test(s)) return {requestType:'service',jobDetails:text};
  const fixture = /\bceiling fan\b/.test(s) || /\bceiling fan\b/i.test(current.jobDetails || '');
  const types = [['installation', /\binstall(?:ed|ation|ing)?\b/], ['repair', /\b(?:fix(?:ed|ing)?|repair(?:ed|ing)?|rewir(?:e|ed|ing)|broken|not working|isn't working|doesn't work|no power)\b/],
    ['maintenance', /\bmaintenance\b/], ['service', /\bservic(?:e|ed|ing)\b/], ['message', /^(?:i (?:want|need|would like) to )?(?:leave|take) (?:a )?message\b/]].filter(([, re]) => re.test(s));
  const result = types.length === 1 ? {requestType: types[0][0]} : {};
  if (fixture) result.jobDetails = /ceiling fan/i.test(text) ? text : 'Ceiling fan: ' + text;
  else if (types.length === 1 && types[0][0] !== 'message'
    && s.replace(/\b(?:i|we|my|our|a|an|the|need|want|please|to|have|it|fix(?:ed|ing)?|repair(?:ed|ing)?|install(?:ed|ation|ing)?|maintenance|service|is|not|working|broken)\b/g, '').replace(/[^a-z]/g, '')) result.jobDetails = text;
  return result;
}
function extract(text, field, fields) {
  if (REPEAT_REQUEST(text) || EXPLAIN(text)) return {};
  const patch = intakeDetails(text);
  // Volunteered facts can fill gaps. An edit to an existing value must go
  // through a targeted correction and invalidate the old recap.
  for (const key of Object.keys(patch)) if (fields[key] && key !== field) delete patch[key];
  const callback = text.match(/\b(?:call me|call back|callback) (?:at |after |around |before |sometime )?([^,;.!?]{1,100})/i);
  if (!fields.bestCallbackTime && callback && !/\bnumber\b/i.test(callback[1])
    && /\b(?:morning|afternoon|evening|tomorrow|lunch|noon|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d\d)?(?:am|pm)?)\b/i.test(callback[1]))
    patch.bestCallbackTime = callback[0].trim();
  const start = text.match(/\b(?:work|job) (?:to )?start ([^,;.!?]{1,100})/i);
  if (start && !fields.preferredStartDate) patch.preferredStartDate = start[1].trim();
  if (!fields.requestType || ['requestType', 'jobDetails'].includes(field)) Object.assign(patch, work(text, fields));
  if (['preferredStartDate', 'bestCallbackTime'].includes(field) && DECLINE(text)) return {...patch, [field]: 'Not provided'};
  if (UNKNOWN(text) || NO(text) || YES(text)) return patch;
  if (field === 'jobDetails' && !patch.jobDetails && !text.includes('?')) patch.jobDetails = text;
  if (field === 'name' && !patch.name) {
    const value = nameFromAnswer(text);
    if (value && !requiresNameReadback(value)) patch.name = value;
  }
  if (field === 'city' && !patch.city) {
    const value = cityFromAnswer(text);
    if (value) patch.city = value;
  }
  if (['preferredStartDate', 'bestCallbackTime'].includes(field) && !text.includes('?') && !Object.keys(patch).length)
    patch[field] = text;
  if (['message', 'additionText'].includes(field)) {
    patch.message = [fields.message, text].filter(Boolean).join(' ').slice(0, 1600);
    if (fields.requestType === 'message') patch.jobDetails = patch.message;
  }
  return patch;
}
function money(value) {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(String(value)) || Number(value) <= 0) throw fail('controlled_price_unproven');
  const ones = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
  const nwords = n => n < 20 ? ones[n] : n < 100 ? ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'][Math.floor(n / 10)] + (n % 10 ? '-' + ones[n % 10] : '')
    : n < 1000 ? ones[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + nwords(n % 100) : '')
    : n < 1000000 ? nwords(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + nwords(n % 1000) : '')
    : nwords(Math.floor(n / 1000000)) + ' million' + (n % 1000000 ? ' ' + nwords(n % 1000000) : '');
  const cents = Math.round(Number(value) * 100), dollars = Math.floor(cents / 100);
  return nwords(dollars) + (dollars === 1 ? ' dollar' : ' dollars') + (cents % 100 ? ' and ' + nwords(cents % 100) + (cents % 100 === 1 ? ' cent' : ' cents') : '');
}
const PRICE_ASSESSMENT = 'The technician will assess the work and confirm the final price before starting.';
function prices(pricing, requestType) {
  if (requestType === 'message') return '';
  if (requestType === 'quote') return 'The team will confirm the price.';
  if (requestType === 'installation') return pricing.installationFreeEstimate ? 'The team offers a free installation quote.' : 'The team will confirm the installation price.';
  if (!pricing.valid) throw fail('controlled_price_unproven');
  return [pricing.includeVisitFee ? 'The minimum service visit is ' + money(pricing.repairVisitFee) + '.' : '',
    pricing.includeHourlyRate ? 'Labour is ' + money(pricing.repairHourlyRate) + ' per hour.' : '',
    pricing.includePartsExtra ? 'Parts are extra.' : '',
    pricing.includeAssessment ? PRICE_ASSESSMENT : ''].filter(Boolean).join(' ');
}
const SIMPLE_SAFETY = 'Is anything unsafe right now?';
function safetyPrompt(f) {
  // FAN_ACK is added on intent selection.
  if (/\bceiling fan\b/i.test(f.jobDetails)) return {field:'safetyConcern', text:Q.safetyConcern};
  const panel = /\bpanel\b/i.test(f.jobDetails);
  const garage = /\b(?:in|for) (?:my |the |our )?garage\b/i.test(f.jobDetails);
  const job = panel && f.requestType === 'installation'
    ? 'a panel installation' + (garage ? ' in the garage' : '')
    : ({installation:'an installation', repair:'a repair', maintenance:'maintenance', service:'a service call', quote:'a quote'})[f.requestType];
  return withPreface({field:'safetyConcern', text:SIMPLE_SAFETY}, job ? 'Got it, ' + job + '.' : 'Thanks for explaining.');
}

// Closed vocabulary for the private audit. Never persist raw prompts, caller
// words, tool payloads, provider identifiers or playback tokens in diagnostics.
const DIAGNOSTIC_REASONS = Object.freeze([
  'initial', 'question_matched', 'question_mismatch', 'missing_timing', 'history_mismatch',
  'event_conflict', 'speech_incomplete', 'final_pending', 'connection_check',
  'joined_answer_unproven', 'turn_limit', 'submission_guard', 'permission_answer_unclear',
  'permission_speech_missing', 'permission_stop_missing', 'permission_signal_conflict',
  'permission_state_invalid', 'permission_disputed', 'permission_objection',
  'permission_hazard', 'permission_other_reply', 'permission_turn_changed',
  'permission_interrupted', 'permission_provider_failed', 'permission_assistant_bounds',
  'permission_caller_bounds', 'permission_turn_timing', 'permission_turn_history',
  'permission_segment_invalid', 'permission_answer_count', 'permission_late_stop',
  'permission_verified', 'details_verified', 'exchange_reconciled', 'detail_fits_pending_field', 'unavailable'
]);

// Only describe events in this question's timed window from the broker read
// used by the controller. A segment or even complete provider word progress
// is never independent evidence of what reached a caller's ear.
function snapshotEvidence(row, broker, h, check) {
  const field = row.pending?.field || 'requestType';
  const pendingAt = Number.isSafeInteger(row.pending?.at) ? row.pending.at : null;
  const base = {version:1, expectedField:typeof field === 'string' && (Object.hasOwn(Q, field) || ['permission','recap','recoveryChoice','closed'].includes(field)) ? field : 'unknown',
    questionSource:check.source, reason:DIAGNOSTIC_REASONS.includes(check.reason) ? check.reason : 'unavailable', playback:'unknown',
    pendingAt, speechAt:null, stopAt:null, finalAt:null, historyAt:null};
  try {
    if (!broker || broker.scope !== row.scope || !(broker.expiresAt > Date.now())) return base;
    const q = h.findLast(r => r.role === 'assistant'), answer = h.at(-1);
    const timed = pendingAt !== null && Number.isFinite(q?.time) && fresh(Math.trunc(q.time)) && q.time >= pendingAt
      && Number.isFinite(answer.time) && q.time < answer.time;
    const start = timed ? q.time : pendingAt || 0;
    const finalAt = fresh(broker.final?.timestamp) && broker.final.timestamp >= start
      && broker.final.text === answer.content ? broker.final.timestamp : null;
    const historyAt = fresh(broker.historyAt) && broker.historyAt >= start
      && broker.history?.length === h.length && broker.history.at(-1)?.content === answer.content
      && broker.history.at(-1)?.time === answer.time ? broker.historyAt : null;
    const timing = {...base, finalAt, historyAt};
    if (check.turn) return {...timing, speechAt:check.turn.speechAt, stopAt:check.turn.stopAt, playback:'segment'};
    if (!timed || !Array.isArray(broker.events)) return timing;
    if (broker.clipped || finalAt !== null && finalAt < answer.time) return {...timing, playback:'ambiguous'};
    const events = broker.events.filter(e => e.timestamp >= start && e.timestamp <= (finalAt ?? answer.time));
    if (events.some(e => e.type === 'provider.failed')) return {...timing, playback:'provider_failed'};
    if (events.some(e => e.type === 'user-interrupted')) return {...timing, playback:'interrupted'};
    const speech = events.filter(e => e.type === 'assistant.speechStarted').sort((a,b) => a.timestamp - b.timestamp);
    const stops = events.filter(e => e.type === 'speech-update' && e.role === 'assistant' && e.status === 'stopped');
    const last = speech.at(-1), stop = stops[0];
    if (stops.length > 1 || last && (last.timestamp > answer.time || speech.some(e => e.turn !== last.turn)
        || stop && (stop.turn !== last.turn || stop.timestamp < last.timestamp || stop.timestamp > answer.time))) {
      return {...timing, playback:'ambiguous'};
    }
    if (!last) return timing;
    const complete = finalAt && stop && last.source === 'model' && last.completeWords === true
      && (check.source === 'speech_progress' || speech.length === 1 && ['history','conversation_update'].includes(check.source))
      && Number.isSafeInteger(stop.turn) && stop.turn >= 0 && matchesPending(last.text, row.pending);
    return {...timing, playback:complete ? 'words_complete' : 'segment',
      speechAt:last.timestamp, stopAt:stop?.timestamp ?? null};
  } catch {
    // Missing or malformed diagnostic evidence must never change intake.
    return {...base, reason:'unavailable'};
  }
}

// #374: final and history preceded the word clock by 23 and 25 ms.
// Only pricing can use this margin. Playback must still precede both.
const PRICE_LEAD_MS = 50;
// Direct inbound caller-stop events can precede the first word timestamp
// by 49.002 ms. This allowance never moves the final or playback limits.
const PRICE_STOP_GAP_MS = 50;
const PRICE_EVIDENCE_WAIT_MS = 2000;
const PRICE_ASK = ' Would you like to continue?';
// Normalize only the two amount slots in assistant speech.
function priceWords(text) {
  return text.replace(/\blabor is /gi,'Labour is ')
    .replace(/\b(minimum service visit is |labour is )([1-9]\d{0,6}) (dollars?)\b/gi,
      (raw,prefix,n,unit)=>unit.toLowerCase()===(n==='1'?'dollar':'dollars') ? prefix+money(n) : raw);
}

// The original route opts in per call. Direct inbound calls opt in only
// for the generated disclosure, never for a later standalone question.
const scriptedPricing = row => row.pending?.field === 'pricingApproval'
  && (row.pricingRecovery || row.pending.priceScript === true);

function pricingTurn(row, broker, input) {
  const live = broker?.history, pending = row.pending;
  if (row.turnPolicy!==2 || pending?.field!=='pricingApproval' || !live?.length || !fresh(broker.historyAt)
    || (!YES(input.at(-1).content) && !NO(input.at(-1).content))) return null;
  const split = rows => {
    let i = rows.length - 1;
    while (i && rows[i-1].role === 'assistant') i--;
    return {prior:rows.slice(0,i), parts:rows.slice(i,-1), answer:rows.at(-1)};
  };
  const a = split(input), b = split(live);
  const line = parts => parts.map(r=>r.content.trim()).join(' ');
  if (!a.parts.length || !b.parts.length || line(b.parts).length > 5000 || !samePriorTurns(a.prior,b.prior)
    || !sameHistoryPrefix([a.answer],[b.answer],1) || b.answer.role !== 'user'
    || !Number.isFinite(b.answer.time) || !Number.isFinite(b.answer.endTime)
    || broker.historyAt + (row.pricingRecovery ? PRICE_LEAD_MS : 0) < b.answer.time
    || (a.parts.some(r=>r.time!=null || r.endTime!=null)
      && (a.parts.length !== b.parts.length || !sameHistoryPrefix(a.parts,b.parts,b.parts.length)))) return null;
  const since = attemptStart(row,broker);
  if (b.parts.some((r,i)=> !Number.isFinite(r.time) || !Number.isFinite(r.endTime)
    || r.time < since || r.time >= r.endTime || r.endTime > (b.parts[i+1] || b.answer).time)) return null;
  const q = {...b.parts[0],endTime:b.parts.at(-1).endTime,content:line(b.parts)};
  const history = [...b.prior,q,b.answer];
  if (!scriptedPricing(row)) {
    if (!sameSpokenQuestion(line(a.parts),q.content) || !sameSpokenQuestion(priceWords(q.content),pending.text)
      || otherReplies(broker,v=>v===b.answer.content,since).length) return null;
    return spokenTurn(row,{...broker,history},history,pending.text);
  }
  const terms = pending.text.endsWith(PRICE_ASK) ? pending.text.slice(0,-PRICE_ASK.length) : null;
  const required = spokenQuestionKey(terms), planned = spokenQuestionKey(pending.text);
  const full = text => sameSpokenQuestion(priceWords(text),pending.text);
  // A direct inbound transcript can end after the terms or partway through
  // the fixed question. Require every term and an exact prefix of the ask.
  function disclosed(text) {
    const actual = spokenQuestionKey(priceWords(text));
    if (!actual || !required || !planned) return false;
    return actual === required || (pending.priceScript === true
      && actual.startsWith(required + ' ') && planned.startsWith(actual));
  }
  const model = line(a.parts);
  // Call 376: only the untimed request lost the end of the disclosure.
  // Require all charges and conditions before the assessment, an exact
  // word prefix, and the complete question in independent timed history.
  function clippedAssessment() {
    if (!row.pricingRecovery || !full(q.content) || !terms?.endsWith(' ' + PRICE_ASSESSMENT)
      || a.parts.some(r=>r.time!=null || r.endTime!=null)) return false;
    const prefix = spokenQuestionKey(priceWords(model));
    const charges = spokenQuestionKey(terms.slice(0,-PRICE_ASSESSMENT.length));
    return charges && prefix?.startsWith(charges + ' ')
      && planned.startsWith(prefix + ' ');
  }
  if (broker.historyAt < q.endTime || !(full(q.content) || disclosed(q.content))
    || !(full(model) || disclosed(model) || clippedAssessment())) return null;
  // Verify the disclosure once. A clock disagreement can clarify the
  // question, but can never count as approval of the quoted prices.
  const turn = validateRecordedTurn(row,broker,history,{
    allowEarlyStop:pending.priceScript === true && YES(b.answer.content)
  });
  if (!turn) return null;
  // The transcript can end at the last term. A speech start alone cannot
  // prove the caller heard the question. Ask it separately on a new turn.
  const progress = broker.events.find(e=>e.type==='assistant.speechStarted'
    && e.timestamp===turn.speechAt && e.turn===turn.turn);
  const confirmOnly = turn.earlyCallerStop || (!full(q.content) && YES(b.answer.content) && progress?.completeWords!==true);
  return {history,turn,confirmOnly};
}

function matchesPending(spoken, pending) {
  const retry = retryQuestion(pending);
  if (promptMatches(spoken, pending.text) || promptMatches(spoken, retry)) return true;
  // The optional lead-in can start mid-sentence, but every remaining word
  // must match the planned line and the additions question must be complete.
  if (pending.field === 'additions' && pending.retryText === Q.additions) {
    const actual = spokenQuestionKey(spoken), planned = spokenQuestionKey(pending.text);
    return Boolean(actual && planned && planned.endsWith(' ' + actual)
      && actual.endsWith(' ' + spokenQuestionKey(Q.additions)));
  }
  // Call 333 lost only the opening "Is". Keep the entire safety clause
  // and its meaning, including whether it asks about a current concern.
  if (pending.field !== 'safetyConcern' || retry !== Q.safetyConcern) return false;
  const clipped = retry.slice('Is '.length);
  return promptMatches(spoken, clipped)
    || promptMatches(spoken, pending.text.slice(0, -retry.length) + clipped);
}

const SPELL_CITY = 'Could you spell the corrected city for me?';
function spelledCity(text) {
  // Only join individual letters in a single final answer to a spelling
  // request. No dictionary guesses, omitted letters or merged turns.
  const letters = text.trim().replace(/[.,!]$/, '').split(/(?:\s*[-.,]\s*|\s+)/u);
  if (letters.length < 3 || letters.length > 40 || !letters.every(c => /^\p{L}$/u.test(c))) return '';
  return letters[0].toUpperCase() + letters.slice(1).join('').toLowerCase();
}

// Spelling one saved city is neither an edit nor approval of the recap.
// Only shorten a full readback of these same facts, once.
function matchesSavedCity(row, text) {
  if (row.pending?.field !== 'recap' || row.pending.edit || row.pending.spellingFor
    || row.fields.requestType === 'message' || !row.fields.city) return false;
  const letters = spelledCity(text.trim().replace(/^(?:(?:the )?(?:city )?spelling is|(?:the )?city is spelled|it['’]s spelled)[:,]?\s+/i, ''));
  return Boolean(letters) && letters.toLowerCase() === row.fields.city.toLowerCase()
    && row.audit.at(-1)?.decision?.fieldsSha256 === hash(row.fields);
}

// At a recap, an explicit city edit is independent of the permission question.
// A bare city is meaningful only after we asked for that specific correction.
function recapCityEdit(row, text) {
  const field = row.pending?.field;
  if (!row.fields.city || row.fields.requestType === 'message' || !['permission', 'recap', 'city'].includes(field)) return null;
  const explicit = text.match(/^(?:(?:actually|correction)[.,:\s]+|change\s+)(?:the\s+)?city\b(?:\s+(?:is|to)\b)?/i)
    || text.match(/^(?:the\s+)?city\s+is\b(?!\s+spelled\b)/i);
  // A homophone is a reason to clarify, never evidence for a replacement
  // city or for continuing to ask permission on the original address.
  // A caller disputing the readback also needs a new city, even if the
  // answer opens with "No". Never infer the spelling from that dispute.
  if (/^(?:no )?(?:the )?city is (?:wrong|incorrect)(?: |$)/.test(spokenQuestionKey(text) || '')
    || /^(?:(?:actually|correction)[.,:\s]+|change\s+)?(?:the\s+)?citi\s+(?:is|to)\b/i.test(text))
    return {explicit:true, value:null, spellCity:true};
  if (!explicit && field !== 'city') return null;
  const value = field === 'city' && row.pending.spellCity ? spelledCity(text)
    : text.slice(explicit?.[0].length || 0).replace(/^[,:\s]+/, '').replace(/[.!,]$/, '').trim();
  // Do not guess a municipality from a choice, a yes/no or a second instruction.
  const clear = value.length >= 2 && value.length <= 80
    && /^(?:St\. )?\p{L}+(?:[ ’'-]\p{L}+){0,5}$/iu.test(value)
    && !UNKNOWN(value) && !YES(value) && !NO(value) && !EXPLAIN(value)
    && !/\b(?:i|we|unknown|forgot|dunno|know|unsure|sure|guess|think|maybe|perhaps|possibly|probably|don['’]t)\b/i.test(value)
    && !/\b(?:or|and|but|not|either|instead|actually|cancel|stop|wait|send|text|please|yes|no|is|wrong|change)\b/i.test(value);
  if (row.directIntake && clear && !directCity(value)) return {explicit:Boolean(explicit),value:null,spellCity:true};
  return {explicit: Boolean(explicit), value: clear ? value : null};
}

// A real re-ask gets its own playback window. Keep previous events in
// the audit, including any hazard or refusal. Never move the window on a
// redelivery of the same request.
function attemptStart(row, broker) {
  const at = row.pending?.at;
  if (!row.pending?.id || broker?.retry?.promptId !== row.pending.id) return at;
  return Math.max(at, broker.retry.at);
}

function freshSingleAnswer(broker, row, h, finalAt) {
  return broker?.scope === row.scope && broker.expiresAt > Date.now() && !broker.clipped
    && fresh(finalAt) && finalAt >= attemptStart(row, broker) && broker.final?.timestamp === finalAt
    && answerPair(h).answers.length === 1 && corroborated(broker, h);
}

// A model request can omit the whole assistant line. Use an actual timed
// conversation update only if that line is the sole difference. Its meaning,
// freshness and eligibility are checked under the call lock below.
function omittedQuestion(broker, input) {
  const observed = broker?.history, previous = input.at(-2);
  const blank = previous?.role === 'assistant' && !previous.content.trim();
  if (!observed || (!blank && previous?.role !== 'user') || observed.length !== input.length + (blank ? 0 : 1)
    || observed.at(-2)?.role !== 'assistant' || !observed.at(-2).content.trim()
    || !fresh(broker.final?.timestamp) || !corroborated(broker, observed)) return null;
  for (const [index, message] of input.entries()) {
    const entry = index === input.length - 1 ? observed.at(-1) : observed[index];
    const missingText = blank && index === input.length - 2;
    if (message.role !== entry.role || !missingText && message.content !== entry.content
      || message.time != null && message.time !== entry.time
      || message.endTime != null && message.endTime !== entry.endTime) return null;
  }
  return observed;
}

// History in the model request can omit an earlier answer. Check both
// independent sources since the current question, including late webhooks.
function replyWindow(broker, question, pendingAt) {
  // With offset clocks, a reply during playback can precede the
  // transcript's question timestamp.
  let start = Number.isFinite(question?.time) ? Math.max(pendingAt, question.time) : pendingAt;
  for (const e of broker.events) {
    if (e.timestamp >= pendingAt && e.type === 'speech-update' && e.role === 'assistant'
      && e.status === 'started') start = Math.min(start, e.timestamp);
  }
  return start;
}
function otherReplies(broker, sameAnswer, since) {
  // An untimed answer can veto a decision, never establish consent. Include
  // replies during playback too: the transcript clock may lag the speech stop.
  const history = broker.history || [];
  const lastQuestion = history.findLastIndex(r => r.role === 'assistant');
  return [
    ...broker.events.filter(e => e.type.startsWith('transcript') && e.timestamp >= since).map(e => e.text),
    ...history.filter((r,i) => r.role === 'user' && (Number.isFinite(r.time) ? r.time >= since
      : broker.historyAt >= since && i > lastQuestion)).map(r => r.content)
  ].filter(value => !sameAnswer(value));
}

// Text is cumulative within a Vapi turn. Permit an advancing prefix and
// identical repeats, but never stitch separate turns or guess a missing tail.
function completeSpeech(speech, expected) {
  const key = spokenQuestionKey(expected);
  if (!key || !speech.length) return false;
  let prefix = '', progress = null, count = 0;
  for (const [i,e] of speech.entries()) {
    const part = spokenQuestionKey(e.text);
    if (e.turn !== speech[0].turn || !part || !(key+' ').startsWith(part+' ')
      || !(part+' ').startsWith(prefix ? prefix+' ' : '')
      || (i && e.timestamp === speech[i-1].timestamp &&
        (part !== prefix || e.completeWords !== speech[i-1].completeWords))) return false;
    if (e.wordsSpoken != null) {
      if (e.wordsSpoken < count) return false;
      count = e.wordsSpoken;
    }
    if (e.completeWords !== undefined) progress = e.completeWords;
    prefix = part;
  }
  return prefix === key && progress !== false;
}

// Apply the same narrow preference vocabulary when validating, comparing
// retries and saving. Keep original provider words in history and the audit.

// A missed detail is still open. Never store partial values in the
// confirmed fields, or let recovery grant an approval.
function locationPrompt(parts) {
  if (parts?.number) return {field:'streetAddress',text:'What is the street name?'};
  if (parts?.street) return {field:'streetAddress',text:'What is the house number?'};
  return {field:'streetAddress',text:'What is the house number and street where the work is needed?'};
}

const scheduling = field => field==='preferredStartDate' || field==='bestCallbackTime';
const scheduleLead = /^(?:next|this|after|before|around|at|in)[.!?]*$/i;
const scheduleAnswer = /^(?:(?:next|this|on|in|after|before|around|at|by|about) )?(?:today|tomorrow|tonight|week|month|weekend|lunch|noon|midday|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})(?::[0-5]\d| (?:[0-5]\d|fifteen|thirty|forty five|weeks?|days?|months?))?)(?: (?:a\.?m|p\.?m|morning|afternoon|evening|o['’]clock))?[.!?]*$/i;
function scheduleValue(row,field,text) {
  const lead=row.schedulePart;
  if (lead?.field===field && scheduleAnswer.test(lead.value+' '+text)
      && !/^(?:today|tomorrow|tonight)\b/i.test(text)) text=lead.value+' '+text;
  return scheduleAnswer.test(text) ? text.replace(/\?$/,'') : text;
}

const nothingMore = text => /^(?:no(?:pe)?[,.! ]+)?(?:nothing(?: else| more)?|that['’]s (?:it|all)|that is (?:it|all)|all good|i['’]m good|no more)(?:[,.! ]+(?:thanks|thank you))?[.! ]*$/i.test(text);
function directDetail(row,field,text) {
  if (field==='streetAddress') return Boolean(workLocation(text,row.locationParts));
  if (field==='city') return Boolean(directCity(text));
  if (scheduling(field)) return scheduleLead.test(text) || scheduleAnswer.test(scheduleValue(row,field,text));
  return false;
}

function timingPhrase(field, text) {
  if (!['preferredStartDate','bestCallbackTime'].includes(field)) return null;
  const m = /^(after lunch|before lunch|next week|tomorrow|this (?:morning|afternoon|evening))[.?!]?$/i.exec(text);
  return m?.[1].toLowerCase() || null;
}

function samePreference(field, first, second) {
  const phrase = timingPhrase(field,first);
  return Boolean(phrase && phrase === timingPhrase(field,second));
}

// This is evidence about the caller's answer, never about playback. Restrict
// recovery to ordinary details that fit the exact field we requested.
function detailText(row, text) {
  if (row.turnPolicy === 2 && text.endsWith('?') && timingPhrase(row.pending?.field,text))
    return text.slice(0,-1);
  // A labelled city with rising intonation is still provisional. The
  // readback must be confirmed before any text can be authorized.
  if (row.turnPolicy !== 2 || row.pending?.field !== 'city' || row.pending.spellCity ||
    row.disputedFields?.length || !/^(?:(?:the|my) )?(?:city|town) is [^?]+\?$/i.test(text)) return text;
  const stated = text.slice(0,-1);
  return cityFromAnswer(stated) ? stated : text;
}
function fitsPendingDetail(row, text) {
  const field = row.pending.field;
  if (!DETAIL_FIELDS.has(field) || row.pending.nameCandidate || row.pending.spellCity
    || row.fields[field] || YES(text) || NO(text) || UNKNOWN(text) || EXPLAIN(text)) return false;
  if (row.directIntake && directDetail(row,field,text)) return true;
  const answer = extract(detailText(row,text), field, row.fields)[field];
  if (!answer) return false;
  if (field === 'preferredStartDate' || field === 'bestCallbackTime') {
    return /\b(?:today|tomorrow|tonight|next week|morning|afternoon|evening|noon|lunch|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d\d)?(?:am|pm)?)\b/i.test(answer)
      && !/\b(?:maybe|unsure|instead|or|change|cancel)\b/i.test(answer);
  }
  return true;
}

// A clipped prefix is a reason to look for evidence, never an answer by itself.
// Keep callback, pricing, choices and final text consent on their original path.
function clippedPrompt(h, row, broker) {
  const {field, text} = row.pending;
  const {question, answers} = answerPair(h);
  if (!question || answers.length !== 1 || question.content.includes('?')) return null;
  // A rejected shared proof must not fall through to a speech-only match
  // against a different conversation prefix.
  if (row.turnPolicy === 2 && broker?.historyAt >= attemptStart(row,broker)
    && broker.history?.at(-2)?.role === 'assistant'
    && !samePriorTurns(h.slice(0,-2),broker.history.slice(0,-2))) return null;
  const answer = answers[0].content.trim();
  if (field === 'safetyConcern') {
    if (!SAFETY_NO(answer) && !YES(answer)) return null;
  } else if (field === 'name') {
    if (!nameFromAnswer(answer)) return null;
  } else if (!['requestType','jobDetails','streetAddress','city','preferredStartDate','bestCallbackTime','message','additionText'].includes(field)
    || EXPLAIN(answer) || !(row.directIntake && directDetail(row,field,answer)) && !extract(answer, field, row.fields)[field]) return null;
  const prefix = spokenQuestionKey(question.content);
  if (!prefix || !prefix.includes(' ')) return null;
  const prompts = broker?.retry?.promptId === row.pending.id ? [text, retryQuestion(row.pending)] : [text];
  return prompts.flatMap(q => [q, HEARING + q, REPEAT + q]).find(q => spokenQuestionKey(q)?.startsWith(prefix + ' ')) || null;
}

// Re-read under the call lock. Only the assistant's current line may differ.
// Earlier questions, generated text, and a speech start alone cannot fill a gap.
function questionEvidence(current, row, h, expected, finalAt, check) {
  const reject = reason => { check.reason = reason; return null; };
  if (!current || current.scope !== row.scope || current.expiresAt <= Date.now() || current.clipped
    || !fresh(finalAt) || current.final?.timestamp !== finalAt || current.final.text !== h.at(-1).content
    || !fresh(current.historyAt) || !Number.isSafeInteger(row.pending.at)) return reject('history_mismatch');
  const observed = current.history;
  if (!observed || observed.at(-2)?.role !== 'assistant'
    || observed.at(-1)?.role !== 'user' || observed.at(-1).content !== current.final.text
    || !(row.turnPolicy === 2 && ORDINARY_FIELDS.has(row.pending.field)
      ? samePriorTurns(h.slice(0,-2),observed.slice(0,-2))
      : observed.length === h.length && h.slice(0,-2).every((r,i) => r.role === observed[i].role && r.content === observed[i].content)))
    return reject('history_mismatch');
  const q = observed.at(-2), a = observed.at(-1);
  if (![q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
    || q.time < attemptStart(row, current) || q.time >= q.endTime || q.endTime > a.time || a.time >= a.endTime
    || finalAt < q.endTime || finalAt < a.time - 1200 || finalAt > a.endTime + 1200
    || current.historyAt < q.endTime || !fresh(Math.trunc(q.time)) || (observed.at(-3)?.endTime ?? 0) > q.time
    || (h.at(-2).endTime != null && h.at(-2).endTime > q.endTime) || (h.at(-2).time != null && h.at(-2).time !== q.time)
    || (h.at(-1).time != null && h.at(-1).time !== a.time)
    || (h.at(-1).endTime != null && h.at(-1).endTime !== a.endTime)) return reject('missing_timing');
  const entire = sameSpokenQuestion(q.content, expected);
  if (!entire && !sameSpokenQuestion(q.content, h.at(-2).content)) return reject('history_mismatch');

  const events = current.events.filter(e => e.timestamp >= q.time).sort((a,b) => a.timestamp-b.timestamp);
  const finals = events.filter(e => e.type.startsWith('transcript'));
  if (finals.length !== 1 || finals[0].timestamp !== finalAt || finals[0].text !== a.content
    || events.some(e => e.type === 'user-interrupted' || e.type === 'provider.failed')) return reject('event_conflict');
  const speech = events.filter(e => e.type === 'assistant.speechStarted');
  const stops = events.filter(e => e.type === 'speech-update' && e.role === 'assistant' && e.status === 'stopped');
  const start = events.filter(e => e.type === 'speech-update' && e.role === 'user' && e.status === 'started');
  const last = speech.at(-1), stop = stops[0];
  if (start.length > 1 || start.some(e => e.timestamp < q.endTime || stop && e.timestamp <= stop.timestamp)
    || stops.length > 1 || (stop && (stop.timestamp < q.endTime || stop.timestamp > a.time || stop.timestamp >= finalAt))
    || events.some(e => e.role === 'assistant' && (e.timestamp >= a.time || stop && e.turn !== stop.turn))) return reject('event_conflict');
  if (last) {
    const key = spokenQuestionKey(expected);
    if (!stop || last.completeWords === false || !Number.isSafeInteger(stop.turn) || stop.turn < 0 || last.timestamp > stop.timestamp
      || speech.some((e,i) => {
        const part = spokenQuestionKey(e.text);
        return e.source !== 'model' || e.turn !== stop.turn || !part || !(key+' ').startsWith(part+' ')
          || (i > 0 && (e.timestamp <= speech[i-1].timestamp || !(part+' ').startsWith(spokenQuestionKey(speech[i-1].text)+' ')));
      })) return reject('speech_incomplete');
  }
  if (entire) return 'conversation_update';
  if (last?.completeWords && sameSpokenQuestion(last.text, expected)) return 'speech_progress';
  // A timed, uninterrupted, matching segment with a stop can anchor a
  // descriptive reply even if neither transcript retained the whole line.
  // Never infer a safety answer, callback, price acceptance or permission.
  if (last && stop && finalAt >= a.time && fitsPendingDetail(row, a.content.trim())) return 'pending_field';
  return reject('speech_incomplete');
}

// Explicit rejections are never interpreted as names or other field values.
// A caller can decline a required field without losing earlier answers.
const WITHHOLD = /^(?:(?:i )?(?:prefer not to|would rather not|don['’]t want to|do not want to|won['’]t|can['’]t)(?: (?:give|provide|share)(?: (?:you )?(?:my (?:name|address|city)|that|it))?)?|skip (?:this|that)(?: question)?|no (?:name|address) please)[.!\s]*$/i;
function reviewRequest(text) {
  if (/^(?:(?:please|hi|hello)[, ]+)?(?:(?:can|could|may) i |i (?:want|need|would like) to )?(?:speak|talk) (?:to|with) (?:a |an |the )?(?:real |live )?(?:human|person|supervisor|manager|operator|agent)(?: please)?[.!?\s]*$/i.test(text)) return 'person_requested';
  if (/^(?:i (?:want|need|would like) to (?:file a complaint|dispute (?:a |this |the |my )?(?:charge|bill|invoice))|i have a complaint)\b/i.test(text)) return 'complaint_reported';
  return null;
}
// Multiple corrections can overlap. Keep all unresolved fields until the
// caller actually replaces each value, even across a retry or a new process.
function dispute(row, field) {
  delete row.confirmedDetails;
  row.prepared = null;
  row.disputedFields = [field,...(row.disputedFields || []).filter(f => f !== field)];
}
function resolveDispute(row, field) {
  if (!row.disputedFields) return;
  row.disputedFields = row.disputedFields.filter(f => f !== field);
  if (!row.disputedFields.length) delete row.disputedFields;
}
function next(row, context) {
  const f = row.fields;
  if (!f.requestType) return {field: 'requestType', text: /ceiling fan/i.test(f.jobDetails || '') ? Q.jobDetails : Q.requestType};
  if (f.requestType !== 'message' && !f.jobDetails) return {field: 'jobDetails', text: 'What needs work?'};
  if (f.requestType !== 'message' && !f.safetyConcern) {
    return context.controlledPolicy.directSafety ? {field:'safetyConcern', text:Q.safetyConcern, directSafety:true} : safetyPrompt(f);
  }
  if (!row.pricingDone && f.requestType !== 'message') {
    const line = prices(context.controlledPolicy.pricing, f.requestType);
    if (!['installation', 'quote'].includes(f.requestType) && line) {
      return {field: 'pricingApproval', text: line + PRICE_ASK,
        ...(row.turnPolicy === 2 && context.controlledPolicy.directSafety === true ? {priceScript:true} : {})};
    }
    row.pricingDone = true; f.pricingDiscussed = false;
    return withPreface(next(row, context), line);
  }
  if (f.requestType === 'message') f.pricingDiscussed = false;
  // Keep the previously recorded value for inspection, but never offer the
  // stale recap as a way to confirm a disputed detail.
  const disputed = row.disputedFields?.[0];
  if (DETAIL_FIELDS.has(disputed)) return {field:disputed,text:Q[disputed]};
  // Preserve the direct receptionist's callback-before-address order.
  const details = f.requestType === 'message' ? ['message'] : ['streetAddress', 'city'];
  const contact = context.controlledPolicy.directSafety ? ['callbackNumber', ...details] : [...details, 'callbackNumber'];
  for (const field of ['name', ...contact,
    ...(f.requestType === 'message' ? [] : ['preferredStartDate']), 'bestCallbackTime']) {
    if (field === 'callbackNumber' ? !row.callbackConfirmed : !f[field]) return {field, text: Q[field]};
  }
  if (row.turnPolicy === 2 && !row.additionsDone) return {field:'additions', text:Q.additions};
  if (!row.additionsDone) return withPreface({field:'additions', text:Q.additions}, 'I have collected all the information we need.');
  const summary = f.requestType === 'message' ? 'Your message is ' + SAY(f.message) + '.'
    : 'Your ' + (/ceiling fan/i.test(f.jobDetails) ? 'ceiling fan ' + f.requestType : SAY(f.jobDetails))
      + ' request is at ' + SAY(f.streetAddress) + ' in ' + SAY(f.city) + '. Your preferred start is ' + SAY(f.preferredStartDate) + '.';
  if (row.turnPolicy === 2) {
    if (row.confirmedDetails === hash(f)) return {field:'permission', text:TEXT_QUESTIONS[0]};
    const note = f.requestType !== 'message' && f.message ? ' Additional note, ' + SAY(f.message) + '.' : '';
    return {field:'recap', text:'For ' + SAY(f.name) + '. ' + summary + ' Callback, ' + SAY(f.bestCallbackTime) + '.' + note + ' Is that correct?'};
  }
  return {field: 'permission', text: (row.correctedName ? 'I have your name as ' + SAY(f.name) + '. ' : '') + summary + ' Your callback preference is ' + SAY(f.bestCallbackTime) + '. ' + TEXT_QUESTIONS[0]};
}
// A live update can retain timestamps the model request dropped. Never
// import a different exchange or silently overwrite supplied timestamps.
function sameHistoryPrefix(input, observed, count) {
  return input.slice(0,count).every((r,i) => r.role === observed[i]?.role && r.content === observed[i].content
    && (r.time == null || r.time === observed[i].time)
    && (r.endTime == null || r.endTime === observed[i].endTime));
}

// Compare only the completed prefix. Vapi coalesces adjacent rows by
// speaker in model requests. Never fold the active question or answer,
// change a word, cross speakers, or discard timestamps supplied by the model.
function samePriorTurns(input, observed) {
  if (input.length === observed.length && sameHistoryPrefix(input,observed,input.length)) return true;
  if (input.some(r=>r.time != null || r.endTime != null)) return false;
  function groups(rows) {
    const result = [];
    for (const {role,content} of rows) {
      if (!content.trim()) return null;
      const last = result.at(-1);
      if (last?.role === role) last.content += ' '+content;
      else result.push({role,content});
    }
    return result;
  }
  const left = groups(input), right = groups(observed);
  return Boolean(left && right && left.length === right.length && sameHistoryPrefix(left,right,left.length));
}

// A conversational acknowledgement before a full prompt is not a second
// question. Require exact planned speech and a single independent caller
// turn after playback. Never use this proof for consent, prices or callback.
function acknowledgedPrompt(row, broker, input) {
  const pending = row.pending, live = broker?.history;
  const safety = pending.field === 'safetyConcern';
  if (row.turnPolicy !== 2 || !live || live.length < 2 || !fresh(broker.historyAt) || !broker.final
    || pending.edit || pending.nameCandidate || row.disputedFields?.length || broker.hazardKind
    || !samePriorTurns(input.slice(0,-2),live.slice(0,-2))) return null;
  const [q,a] = live.slice(-2), [model,reply] = input.slice(-2);
  if (q.role !== 'assistant' || a.role !== 'user' || model?.role !== 'assistant'
    || (safety ? !SAFETY_NO(a.content) : !ORDINARY_FIELDS.has(pending.field) || !fitsExchange(row,a.content))
    || ![q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
    || (live.at(-3)?.endTime ?? 0) > q.time || broker.historyAt < q.endTime
    || !sameHistoryPrefix([model,reply],[q,a],2)) return null;
  const since = attemptStart(row,broker);
  const events = broker.events.filter(e=>e.timestamp >= since);
  if (events.filter(e=>e.type === 'speech-update' && e.role === 'user').length !== 2
    || events.some(e=>e.type==='assistant.speechStarted' && !['unknown','model'].includes(e.source))
    || otherReplies(broker,v=>v===a.content,since).length) return null;
  // Compare the full suffix, including all qualifiers, after removing
  // standalone courtesy sentences only. Preserve the original audit text.
  const plain = q.content.replace(/^(?:(?:okay|ok|thanks|thank you|all right)[.!]\s+){1,4}/i,'');
  if (plain === q.content || !sameSpokenQuestion(plain,pending.text)) return null;
  // Only the transcript clock may lead the saved prompt (66 ms in call
  // 354). Both speech pairs are mandatory, with zero early-final allowance
  // relative to the actual caller stop.
  return spokenTurn(row,broker,live,pending.text,{},{transcriptLead:100});
}

function timedClippedTurn(row, broker, input, expected) {
  const live = broker.history;
  const detail = row.turnPolicy === 2 && fitsPendingDetail(row,input.at(-1).content.trim());
  if (!(row.pending.field === 'safetyConcern' || detail) || !live
    || !fresh(broker.historyAt) || broker.historyAt < attemptStart(row, broker)
    || !input.slice(-2).every(r => r.time == null && r.endTime == null)
    || !(detail ? samePriorTurns(input.slice(0,-2),live.slice(0,-2))
      : live.length === input.length && sameHistoryPrefix(input, live, input.length-2))
    || live.at(-2)?.role !== 'assistant' || !sameSpokenQuestion(live.at(-2).content, expected)
    || live.at(-1)?.role !== 'user' || live.at(-1).content !== input.at(-1).content
    || !(broker.historyAt >= live.at(-1).time)) return null;
  return spokenTurn(row, broker, live, expected);
}

// Allow small clock offsets only for descriptive fields and the recap.
// The independently observed question AND playback must still finish
// before the reply. This allowance cannot authorize safety, callback,
// pricing, a name readback or texting.
const DETAIL_CLOCK_SKEW_MS = 250;
const detailSkewMs = row => row?.turnPolicy === 2 && row.pending &&
  (row.pending.field === 'recap' || DETAIL_FIELDS.has(row.pending.field)) &&
  !row.pending.nameCandidate && !row.pending.edit ? DETAIL_CLOCK_SKEW_MS : 0;
// These steps collect facts. Unlike a clipped prompt, a combined reply can
// only be recovered from a separately recorded, complete question and answer.
// Never include handoff/retry choices, safety, pricing, readback or permission.
const ORDINARY_FIELDS = new Set([...DETAIL_FIELDS, 'requestType', 'jobDetails', 'message', 'additions', 'additionText']);
const exchangeField = field => field === 'callbackNumber' || ORDINARY_FIELDS.has(field);

function fitsExchange(row, text) {
  const {field, nameCandidate, spellCity, edit} = row.pending;
  if (!text || nameCandidate || spellCity || edit || row.disputedFields?.length) return false;
  if (field === 'callbackNumber') return callbackYes(row.pending,text);
  if (DETAIL_FIELDS.has(field)) return fitsPendingDetail(row, text);
  if (field === 'additions' && (YES(text) || NO(text) || row.directIntake && nothingMore(text))) return true;
  if (YES(text) || NO(text) || UNKNOWN(text) || EXPLAIN(text) || REPEAT_REQUEST(text)
    || contactCheck(text) || reviewRequest(text) || text.includes('?')) return false;
  // Reuse normal intake validation. Free-form notes share the message field.
  const target = ['additions','additionText'].includes(field) ? 'message' : field;
  const patch = extract(text, field === 'additions' ? 'additionText' : field, row.fields);
  return Boolean(patch[target]);
}

// A retry can be missing from the model request even when its question,
// playback bounds and answer are all present in the live event stream.
// Only use the independent retry. Never split the request to infer safety.
function safetyRetryTurn(row, broker, input) {
  const pending = row.pending, live = broker?.history, retry = broker?.retry;
  if (row.turnPolicy !== 2 || pending?.field !== 'safetyConcern' || !pending.id
    || pending.edit || row.disputedFields?.length || row.fields.safetyConcern
    || retry?.promptId !== pending.id || retry.operations?.length !== 1
    || !Number.isSafeInteger(retry.at) || retry.at <= pending.at || broker.hazardKind
    || !live || live.length < 4 || !fresh(broker.historyAt)) return null;
  const [first, prior, q, a] = live.slice(-4);
  // The complete copy can also arrive first, just ahead of the word clock.
  const sameRequest = live.length === input.length ? sameHistoryPrefix(input,live,input.length)
    : live.length === input.length + 2 && sameFragment(input,live,prior.content,pending.field);
  if (!sameRequest || first.role !== 'assistant' || prior.role !== 'user' || q.role !== 'assistant'
    || !matchesPending(first.content,pending) || !matchesPending(q.content,pending)
    || ![first.time,first.endTime,prior.time,prior.endTime,q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
    || first.time < pending.at || first.time >= first.endTime || prior.time < first.time
    || prior.time >= prior.endTime || prior.endTime > retry.at || first.endTime >= retry.at
    || broker.historyAt < q.endTime || broker.historyAt + DETAIL_CLOCK_SKEW_MS < a.time
    || explicitStop(a.content) || !(SAFETY_NO(a.content) || YES(a.content))) return null;

  // In call 349 "Yeah" arrived during the first question. Only discount
  // that overlap when both clocks agree and a separate negative followed.
  const earlier = broker.events.filter(e => e.timestamp >= pending.at && e.timestamp < retry.at)
    .sort((x,y) => x.timestamp-y.timestamp);
  const finals = earlier.filter(e => e.type.startsWith('transcript'));
  const last = finals.at(-1);
  if (!last || finals.length > 2 || !SAFETY_NO(last.text) || last.timestamp < first.endTime
    || last.timestamp < prior.time || last.timestamp > prior.endTime + 1200
    || finals.map(e => e.text).join(' ') !== prior.content
    || earlier.some(e => ['provider.failed','user-interrupted'].includes(e.type))) return null;
  if (finals.length === 2) {
    const bounds = earlier.filter(e => e.type === 'speech-update' && e.role === 'assistant');
    const [start,stop] = bounds;
    if (!/^yeah[.!]?$/i.test(finals[0].text) || bounds.length !== 2
      || start.status !== 'started' || stop.status !== 'stopped' || start.turn !== stop.turn
      || finals[0].timestamp <= Math.max(first.time,start.timestamp)
      || finals[0].timestamp >= Math.min(first.endTime,stop.timestamp)
      || prior.time >= first.endTime || last.timestamp <= stop.timestamp) return null;
  }
  const final = broker.events.find(e => e.type.startsWith('transcript') && e.timestamp >= retry.at);
  if (!final || final.timestamp !== broker.final?.timestamp || final.text !== a.content) return null;
  const turn = spokenTurn(row,broker,live,retryQuestion(pending),{},{skew:DETAIL_CLOCK_SKEW_MS});
  if (!turn || earlier.some(e => e.turn === turn.turn &&
    (e.type === 'assistant.speechStarted' || e.type === 'speech-update' && e.role === 'assistant'))) return null;
  return turn;
}

// An omitted auxiliary in the transcript needs independent proof of the
// complete additions question. This cannot stand in for any other prompt.
function clippedAdditionsPrompt(pending, question, answer) {
  return pending.field === 'additions' && pending.text === Q.additions
    && sameSpokenQuestion(question,Q.additions.slice('Is '.length))
    && (YES(answer) || NO(answer));
}

// A short model request sometimes arrives alongside a complete timed
// exchange. Consume only the latter. Require a matching prefix, the exact
// current question, one stopped playback and one independently final reply.
// Never reconstruct safety, pricing, confirmation of details or SMS assent.
function completedExchange(row, broker, input) {
  const live = broker?.history, pending = row.pending;
  if (!pending || !exchangeField(pending.field)
    || !live || !fresh(broker.historyAt) || !freshSingleAnswer(broker,row,live,broker.final?.timestamp)) return false;
  const [prior, q, a] = live.slice(-3), part = input.at(-1);
  const callback = pending.field === 'callbackNumber';
  const since = attemptStart(row,broker), skew = callback ? 0 : DETAIL_CLOCK_SKEW_MS;
  if (!a || !fitsExchange(row,a.content.trim())) return false;
  // #361 dropped the first word of the additions prompt in timed history.
  // Require the full planned speech and stop below, even for a bare "No".
  const clippedAdditions = clippedAdditionsPrompt(pending,q?.content,a.content);
  if (!prior || prior.role !== 'user' || q.role !== 'assistant' || !(clippedAdditions || matchesPending(q.content,pending))
    || part.time != null || part.endTime != null || explicitStop(part.content) || explicitStop(a.content)
    || ![prior.endTime,q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
    || prior.endTime > q.time || q.time < since || q.time >= q.endTime || q.endTime > a.time
    || a.time >= a.endTime || a.time > broker.historyAt + skew || a.time > broker.final.timestamp + skew
    || broker.historyAt < q.endTime || broker.final.timestamp < q.endTime
    || broker.final.timestamp > a.endTime + 1200) return false;
  // A retry can contain the same answer twice with the intervening
  // question omitted. Require both independent finals, one per window.
  const retry = broker.retry?.promptId === pending.id;
  let previous = row.audit.at(-1)?.input;
  const callbackAnswers = [a];
  if (retry && foldedReply(input,live,pending.field)) {
    const earlier = broker.events.filter(e => e.type.startsWith('transcript')
      && e.timestamp >= pending.at && e.timestamp < since);
    // The reply before a repeated question belongs to the previous
    // attempt. Check both windows instead of treating it as a saved field.
    const first = live.at(-4);
    if (earlier.length !== 1 || earlier[0].text !== prior.content ||
        first?.role !== 'assistant' || !matchesPending(first.content,pending) ||
        ![first.time,first.endTime,prior.time].every(Number.isFinite) ||
        first.time < pending.at || first.time >= first.endTime || first.endTime > prior.time ||
        prior.time >= prior.endTime || prior.endTime > since ||
        earlier[0].timestamp + skew < prior.time || earlier[0].timestamp > prior.endTime + 1200 ||
        explicitStop(prior.content) || (callback ? !callbackYes(pending,prior.content)
          : prior.content !== a.content && !samePreference(pending.field,prior.content,a.content))) return false;
    previous = prior.content;
    if (callback) callbackAnswers.push(prior);
  }
  if (callback && callbackObjection(broker.events,pending.at,callbackAnswers)) return false;
  const exact = sameFragment(input,live,previous,pending.field);
  if (!exact && !(callback && sameFragment(input,live,previous,pending.field,true))) return false;
  const events = broker.events.filter(e => e.timestamp >= since);
  if (events.some(e => ['user-interrupted','provider.failed'].includes(e.type))
    || events.filter(e => e.type.startsWith('transcript')).length !== 1) return false;
  // The caller stop and word timestamps are on separate clocks. Only
  // allow a small gap on a folded callback. The final must still arrive
  // after the word starts and after the entire question has played.
  const stopGap = callback && live.length === input.length + 2 ? 50 : 0;
  if (clippedAdditions && events.some(e=>e.type==='assistant.speechStarted'
    && !['model','unknown'].includes(e.source))) return false;
  const turn = spokenTurn(row,broker,live,clippedAdditions ? pending.text : q.content,{},{skew,stopGap});
  if (turn) return {turn};
  return !clippedAdditions && exact && singleSpeechWithStop(events,q,a) ? {} : false;
}

// An exact timed question can have speech and a stop but no separate start marker.
function singleSpeechWithStop(events,q,a) {
  const speech = events.filter(e => e.type === 'assistant.speechStarted');
  const bounds = events.filter(e => e.type === 'speech-update');
  return speech.length === 1 && completeSpeech(speech,q.content)
    && speech[0].timestamp >= q.time && bounds.length === 1 && bounds[0].role === 'assistant'
    && bounds[0].status === 'stopped' && Number.isSafeInteger(speech[0].turn)
    && bounds[0].turn === speech[0].turn && bounds[0].timestamp > speech[0].timestamp && bounds[0].timestamp <= a.time
    ? {turn:speech[0].turn, speechAt:speech[0].timestamp, stopAt:bounds[0].timestamp} : null;
}

function foldedReply(input,live,field) {
  if (!ORDINARY_FIELDS.has(field)) return live.length === input.length + 2;
  return samePriorTurns(input.slice(0,-1),live.slice(0,-3));
}

function sameFragment(input,live,previous,field,allowCallbackVariant=false) {
  if (live.length < 3 || !input.length) return false;
  const [prior,q,a] = live.slice(-3), part = input.at(-1);
  if (prior?.role !== 'user' || q.role !== 'assistant' || a.role !== 'user'
    || part.time != null || part.endTime != null) return false;
  const merged = foldedReply(input,live,field);
  const prefix = prior.content.replace(/[.!?]+$/, '');
  const aligned = ORDINARY_FIELDS.has(field)
    ? merged || samePriorTurns(input.slice(0,-1),live.slice(0,-1))
    : (merged || live.length === input.length) && sameHistoryPrefix(input,live,input.length-1);
  if (!aligned || (merged && (previous !== prior.content || !part.content.startsWith(prefix)))) return false;
  const tail = merged ? part.content.slice(prefix.length) : part.content;
  if (merged && !/^[.!?]?\s+/.test(tail)) return false;
  const fragment = merged ? tail.replace(/^[.!?]?\s+/, '') : tail;
  // #360 folded "Yeah." into the saved city while the independently timed
  // callback transcript said "Yes." Only reconcile bare assent after a
  // matching prior reply. The timed exchange remains the sole answer.
  if (allowCallbackVariant && merged && field === 'callbackNumber'
    && [fragment,a.content].every(value=>/^(?:yes|yeah)[.!]?$/i.test(value) && YES(value))) return true;
  // Never interpret a short prefix of a note or a yes/no answer as complete.
  if (!DETAIL_FIELDS.has(field) && field !== 'callbackNumber') return fragment === a.content;
  if (field === 'callbackNumber' && fragment === a.content && teamCallback(fragment)) return true;
  if (samePreference(field,fragment,a.content)) return true;
  return Boolean(fragment && (a.content === fragment || a.content.startsWith(fragment + ' '))
    && (field !== 'callbackNumber' || YES(fragment) && YES(a.content)));
}

// The model can fold two separate replies into one, dropping the question
// between them. Recover only the independently recorded callback exchange.
// Do not derive a yes by splitting a string or apply this to SMS consent.
function separateCallback(row, broker, input) {
  const live = broker?.history, since = attemptStart(row, broker);
  if (row.pending?.field !== 'callbackNumber' || !live || live.length !== input.length + 2
    || !fresh(broker.historyAt) || broker.historyAt < since
    || !sameHistoryPrefix(input,live,input.length-1)) return null;
  const [prior, question, reply] = live.slice(-3);
  const combined = input.at(-1);
  if (prior.role !== 'user' || question.role !== 'assistant' || reply.role !== 'user'
    || !matchesPending(question.content,row.pending) || !YES(reply.content)
    || combined.time != null || combined.endTime != null
    || combined.content !== prior.content + ' ' + reply.content
    || ![prior.endTime,question.time,question.endTime,reply.time,reply.endTime].every(Number.isFinite)
    || prior.endTime > question.time || broker.historyAt < reply.time) return null;
  const previous = broker.events.filter(e => e.type.startsWith('transcript') && e.timestamp < since)
    .sort((a,b) => b.timestamp-a.timestamp)[0];
  if (!previous || previous.text !== prior.content) return null;
  const retry = broker.retry?.promptId === row.pending.id;
  const saved = row.audit.at(-1);
  if (retry) {
    if (!YES(prior.content)) return null;
  } else if (saved?.decision?.stepBefore !== 'city' || saved.input !== prior.content) return null;
  return spokenTurn(row,broker,live,question.content);
}

// Match one uninterrupted assistant turn to one subsequent caller answer.
// Vapi's speech and transcript clocks can differ. Never pair turns by proximity
// alone, or treat the model's planned prompt as evidence of playback.
function spokenTurn(row, broker, h, expected, check = {}, {skew=0, stopGap=0, transcriptLead=0, finalLead=0, allowEarlyStop=false} = {}) {
  const miss = code => { check.turnFailure = code; return null; };
  const since = attemptStart(row, broker), finalAt = broker.final?.timestamp;
  if (!Number.isSafeInteger(since) || !Array.isArray(broker.events) || !freshSingleAnswer(broker, row, h, finalAt)) return null;
  const events = broker.events.filter(e => e.timestamp >= since).sort((a,b) => a.timestamp-b.timestamp);
  const updates = events.filter(e => e.type === 'speech-update');
  const assistant = updates.filter(e => e.role === 'assistant');
  const caller = updates.filter(e => e.role === 'user');
  const [start, stop] = assistant;
  const speech = events.filter(e => e.type === 'assistant.speechStarted');
  const last = speech.at(-1);
  if (assistant.length !== 2 || start.status !== 'started' || stop.status !== 'stopped'
    || !Number.isSafeInteger(start.turn) || start.turn < 0 || stop.turn !== start.turn
    || !fresh(start.timestamp) || start.timestamp >= stop.timestamp || stop.timestamp >= finalAt) return miss('permission_assistant_bounds');
  if (!completeSpeech(speech, expected) || last.turn !== start.turn
    || speech[0].timestamp < start.timestamp || last.timestamp >= stop.timestamp) return miss('permission_segment_invalid');
  if (events.some(e => ['provider.failed','user-interrupted'].includes(e.type))
    || events.filter(e => e.type.startsWith('transcript')).length !== 1) return miss('permission_answer_count');
  const q = h.at(-2), a = h.at(-1);
  const timed = [q.time,q.endTime,a.time,a.endTime].every(Number.isFinite);
  if (timed) {
    // Both intervals must describe the same playback, before the answer.
    if (q.time < since - transcriptLead || q.time >= q.endTime || q.endTime > a.time || a.time >= a.endTime
      || q.time >= stop.timestamp || q.endTime <= start.timestamp || stop.timestamp > a.time
      || finalAt + Math.max(skew,transcriptLead,finalLead) < a.time || finalAt < q.endTime || finalAt > a.endTime + 1200) return miss('permission_turn_timing');
  } else if ([q.time,q.endTime,a.time,a.endTime].some(t => t != null)) return miss('permission_turn_timing');
  let earlyCallerStop = false;
  if (!timed || caller.length) {
    const [begin, end] = caller;
    if (caller.length !== 2 || begin.status !== 'started' || end.status !== 'stopped'
      || !Number.isSafeInteger(begin.turn) || begin.turn < 0 || begin.turn !== end.turn
      || begin.timestamp <= stop.timestamp || begin.timestamp >= end.timestamp || end.timestamp > finalAt + skew
      || (timed && (begin.timestamp < q.endTime || begin.timestamp > a.endTime))) return miss('permission_caller_bounds');
    // Both clocks must independently place one reply after playback. Only
    // selected inbound turns can use that order when their intervals differ.
    earlyCallerStop = timed && end.timestamp + Math.max(skew, stopGap, transcriptLead) < a.time;
    if (earlyCallerStop && !allowEarlyStop) return miss('permission_caller_bounds');
  }
  // A later update can carry a correction or refusal missing from the request.
  if (broker.historyAt >= start.timestamp && broker.history?.length) {
    const history = broker.history;
    const question = history.findLastIndex(r => r.role === 'assistant');
    const observed = history[question]?.content;
    if (question < 0 || (!sameSpokenQuestion(observed, expected) && !sameSpokenQuestion(observed, q.content))
      || history.length > question + 2 || history.slice(question + 1).some(r => r.role !== 'user' || r.content !== a.content)
      || history.slice(0,question).some(r => r.endTime >= start.timestamp)
      || (history[question].time != null && (history[question].time < since - transcriptLead || history[question].time >= stop.timestamp))
      || (history[question+1]?.time != null && history[question+1].time < stop.timestamp)) return miss('permission_turn_history');
  }
  return {turn:start.turn, speechAt:last.timestamp, stopAt:stop.timestamp, finalAt, earlyCallerStop};
}

// Readback and dispatch have different authority. Only the second step
// can grant permission, and only for the precise details just confirmed.
function permissionRefused(row, broker) {
  if (row.turnPolicy !== 2 || row.pending?.field !== 'permission' || !broker) return false;
  return broker.events.some(e => e.timestamp >= row.pending.at && e.type.startsWith('transcript')
    && (NO(e.text) || explicitStop(e.text) === 'text_permission_declined'));
}

// A clipped model request can point to a complete independent transcript.
// A prefix alone never grants consent. Use the original timed exchange
// only if it passes the same proof used by the dispatch recheck.
function fullPermissionExchange(row, broker, input) {
  const live = broker?.history, q = input.at(-2), a = input.at(-1);
  if (row.turnPolicy !== 2 || row.pending?.field !== 'permission' || !YES(a.content)
    || q?.role !== 'assistant' || matchesPending(q.content,row.pending)
    || !live || live.length !== input.length || !fresh(broker.historyAt)
    || !sameHistoryPrefix(input,live,input.length-2)) return null;
  const spoken = live.at(-2), answer = live.at(-1);
  const prefix = spokenQuestionKey(q.content), expected = spokenQuestionKey(row.pending.text);
  if (!prefix || !prefix.startsWith('may i text ') || !expected.startsWith(prefix+' ')
    || q.content.includes('?') || spoken.role !== 'assistant' || !sameSpokenQuestion(spoken.content,row.pending.text)
    || answer.role !== 'user' || answer.content !== a.content
    || ![spoken.time,spoken.endTime,answer.time,answer.endTime].every(Number.isFinite)
    || q.time != null && q.time !== spoken.time || q.endTime != null && q.endTime > spoken.endTime
    || a.time != null && a.time !== answer.time || a.endTime != null && a.endTime !== answer.endTime
    || broker.historyAt < answer.time || !permissionProof(row,broker,live)) return null;
  return live;
}

function permissionProof(row, broker, h, check = {}) {
  if (permissionRefused(row,broker)) return false;
  if (row.pending?.field !== 'permission' || row.turnPolicy === 2 &&
    (row.confirmedDetails !== hash(row.fields) || !row.callbackConfirmed)) return false;
  return affirmativeProof(row, broker, h, check);
}
// A request can contain a proper fragment of the spoken question. Permit
// one contiguous omission, including a cut inside the last word. Never
// accept a substitution, reorder tokens, or infer what the caller said.
function questionFragment(part, full) {
  if (!part || !full || part === full || !part.includes(' ')) return false;
  if (full.startsWith(part)) return true;
  const tokens = part.split(' '), expected = full.split(' ');
  if (tokens.length >= expected.length) return false;
  let i = 0;
  while (tokens[i] === expected[i]) i++;
  return tokens.slice(i).every((word,j) => word === expected[expected.length - tokens.length + i + j]);
}

// Two transcript views can share the same cut word (#358). The independent
// timed copy must continue with *every* remaining word of the prompt. This
// exception never repairs a price, a customer detail, or a permission.
function continuedFragment(part, observed, planned) {
  if (!part || !observed || !planned || !planned.startsWith(part)
    || !observed.startsWith(part + ' ') || !/ [a-z]{4,}$/.test(part)) return false;
  const tail = planned.slice(part.length);
  return /^[a-z]{1,3} /.test(tail) && observed.slice(part.length) === tail.slice(tail.indexOf(' '));
}

// The same evidence contract applies to ordinary answers, pricing and
// retries. Safety and SMS keep their additional field-specific checks.
function validateRecordedTurn(row,broker,history,{allowEarlyStop=false}={}) {
  const answer = history.at(-1), since = attemptStart(row,broker);
  if (!broker.final || answer?.role !== 'user' || !Array.isArray(broker.events)
    || !broker.events.some(e=>e.type.startsWith('transcript') && e.timestamp===broker.final.timestamp && e.text===answer.content)
    || otherReplies(broker,value=>value===answer.content,since).length
    || broker.events.some(e=>e.objectionAt>=since && (YES(answer.content.trim()) || e.objectionAt!==answer.time)
      || e.type==='assistant.speechStarted' && e.timestamp>=since && !['model','unknown'].includes(e.source))) return null;
  const pricing = row.pricingRecovery && row.pending.field==='pricingApproval';
  const turn = spokenTurn(row,{...broker,history},history,row.pending.text,{}, {
    allowEarlyStop,
    stopGap:row.pending.field==='pricingApproval' && row.pending.priceScript === true ? PRICE_STOP_GAP_MS : 0,
    skew:detailSkewMs(row), finalLead:pricing ? PRICE_LEAD_MS : 0
  });
  if (pricing && turn && broker.historyAt < turn.stopAt) return null;
  return turn;
}

// Vapi can put a partial "Yes." inside the same final word interval and
// join the rows as "Yes. Yes." in the model request. Only a nested copy
// can count as one answer. A doubled request alone can only prompt again.
function inboundPriceAnswer(row, broker, input) {
  const live = broker.history;
  const {answers,valid} = answerPair(live);
  if (!valid) return null;
  const [answer,copy] = answers;
  if (!/^yes[.!]?$/i.test(answer.content) || broker.final?.text !== answer.content
    || copy && (copy.content !== answer.content || copy.time < answer.time
      || copy.endTime > answer.endTime)) return null;
  const supplied = answerPair(input).answers;
  const joined = answer.content + ' ' + answer.content;
  const merged = supplied.length === 1 && supplied[0].content === joined
    && supplied[0].time == null && supplied[0].endTime == null;
  if (!merged && (!copy || ![1,2].includes(supplied.length)
    || !sameHistoryPrefix(supplied,answers,supplied.length))) return null;

  // Retain every event and recheck the prompt, playback and single final.
  const prior = input.slice(0,-supplied.length);
  const history = copy ? live.slice(0,-1) : live;
  const result = pricingTurn(row,{...broker,history},[...prior,answer]);
  if (!result) return null;
  const variants = [[answer],answers,[{role:'user',content:joined}]];
  return {...result, confirmOnly:!copy || result.confirmOnly,
    replyHashes:variants.map(rows=>hash(words([...prior,...rows])))};
}

// One entry point for reconciling single answers at every pending step.
// The controller still owns interpretation and saving. SMS keeps its own
// proof, including a second check immediately before dispatch.
function verifiedExchange(row, broker, input) {
  const pending = row.pending, live = broker?.history;
  if (row.turnPolicy !== 2 || !pending?.id || !live || !fresh(broker.historyAt)
    || broker.hazardKind || explicitStop(input.at(-1).content)) return null;
  const {field} = pending;
  // The untimed request can omit the entire safety question and append
  // the reply to the job description. Only use the separate timed reply
  // after proving the saved request, complete question and one final.
  if (field === 'safetyConcern' && pending.directSafety === true && live.length === input.length + 2) {
    const [prior,q,a] = live.slice(-3);
    if (pending.edit || row.disputedFields?.length || row.fields.safetyConcern
      || broker.retry?.promptId === pending.id || pending.text !== Q.safetyConcern
      || !sameFragment(input,live,row.audit.at(-1)?.input,field)
      || !row.operations.includes(hash(words(live.slice(0,-2))))
      || !sameSpokenQuestion(q.content,pending.text) || !/^(?:no|yes)[.!]?$/i.test(a.content)
      || ![prior.endTime,q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
      || prior.endTime > pending.at || broker.historyAt < a.time) return null;
    // A folded "No" can survive an early stop only when its single
    // matching final falls inside the independently timed answer.
    const turn = validateRecordedTurn(row,broker,live,{
      allowEarlyStop:/^no[.!]?$/i.test(a.content) && broker.final?.timestamp >= a.time
        && broker.final.timestamp <= a.endTime
    });
    return turn ? {history:live,turn} : null;
  }
  if (scriptedPricing(row)) {
    if (pending.edit || row.disputedFields?.length) return null;
    const price = pricingTurn(row,broker,input)
      || (pending.priceScript === true && inboundPriceAnswer(row,broker,input));
    // Direct inbound pricing never falls back to a generic fragment match.
    // An omitted word inside an amount can change the charge.
    if (price || pending.priceScript) return price;
    // Preserve the older prefix recovery only against a complete live
    // line. It must never provide a second, looser path for a clipped one.
    if (!sameSpokenQuestion(live.at(-2)?.content,pending.text)) return null;
  }
  if (field === 'permission') {
    const history = fullPermissionExchange(row,broker,input);
    return history ? {history} : null;
  }
  if (field === 'recap') {
    const verified = recordedReadback(row,broker,input);
    if (verified) return verified;
  }
  const model = input.at(-2), reply = input.at(-1);
  const q = live.at(-2), a = live.at(-1);
  if (model?.role !== 'assistant' || q?.role !== 'assistant' || a.role !== 'user'
    || pending.edit || pending.nameCandidate || pending.spellCity || row.disputedFields?.length
    || !freshSingleAnswer(broker,row,live,broker.final?.timestamp)
    || !samePriorTurns(input.slice(0,-2),live.slice(0,-2))
    || reply.content !== a.content || !sameHistoryPrefix([reply],[a],1)) return null;

  const since = attemptStart(row,broker);
  if (![q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
    || q.time < since || broker.historyAt < q.endTime || broker.historyAt + detailSkewMs(row) < a.time
    || model.time != null && model.time !== q.time
    || model.endTime != null && !(model.endTime > q.time && model.endTime <= q.endTime)) return null;
  const part = spokenQuestionKey(model.content), observed = spokenQuestionKey(q.content);
  const planned = spokenQuestionKey(pending.text);
  if (!questionFragment(part,planned)) return null;
  if (observed !== planned && !(field === 'safetyConcern' && continuedFragment(part,observed,planned))
    && !(part === observed && clippedAdditionsPrompt(pending,q.content,a.content))) return null;

  // Only one explicit answer to this question can move the call forward.
  // Reject earlier or contradictory responses even if a later update hid them.
  const text = a.content.trim();
  if (field === 'safetyConcern') {
    if (row.fields.safetyConcern || !(SAFETY_NO(text) || YES(text))) return null;
  } else if (field === 'recap') {
    if (!row.callbackConfirmed || !YES(text)
      || pending.spellingFor && pending.spellingFor !== hash(row.fields)) return null;
  } else if (['pricingApproval','handoffChoice','recoveryChoice'].includes(field)) {
    if (!YES(text) && !NO(text)) return null;
  } else if (!exchangeField(field) || !fitsExchange(row,text)) return null;
  const turn = validateRecordedTurn(row,broker,live);
  return turn ? {history:live,turn} : null;
}

// Exempt only the controller's own placeholder in the corresponding slot.
// Still check the original planned speech and reject any additional negation.
function recapContradiction(row, transcription) {
  const planned = spokenQuestionKey(row.pending.text);
  let remaining = transcription;
  if (row.fields.preferredStartDate === 'Not provided' && planned?.includes('your preferred start is not provided'))
    remaining = remaining.replace(/\byour preferred start is not provided(?= call ?back\b)/,'');
  if (row.fields.bestCallbackTime === 'Not provided' && planned?.includes('callback not provided'))
    remaining = remaining.replace(/\bcall ?back not provided(?= (?:additional note|is that correct)\b)/,'');
  return /\b(?:not|never|incorrect|wrong|cancel)\b/.test(remaining);
}

// The recap contains names and addresses. The provider's parallel
// transcript can spell them differently from the exact spoken line.
// Only reconcile an answer to the details readback, never a text approval.
// Preserve the incoming text in the audit. The speech event and stop must
// independently establish the complete, current, unmodified readback.
function recordedReadback(row, broker, incoming) {
  const live = broker?.history;
  if (row.turnPolicy !== 2 || row.pending?.field !== 'recap' || row.pending.edit
    || row.disputedFields?.length || !live || !fresh(broker.historyAt) || !fresh(broker.final?.timestamp)
    || broker.hazardKind || !row.callbackConfirmed || explicitStop(incoming.at(-1).content)) return null;
  const since = attemptStart(row,broker);
  const {question:q,answers,valid} = answerPair(live);
  const model = answerPair(incoming), a = answers.at(-1);
  const citySpelling = answers.length === 1 && matchesSavedCity(row,a.content);
  const detailsAnswer = row.directIntake === true && answers.length === 1 && confirmsDetails(a.content);
  const sameAnswer = citySpelling || detailsAnswer ? value => value === a.content : YES;
  if (!q || !valid || !model.question || model.answers.length !== 1 || !answers.every(r=>sameAnswer(r.content))
    || a.content !== broker.final.text || ![q.time,q.endTime,a.time,a.endTime].every(Number.isFinite)
    || !answers.every(r=>r.time >= q.endTime) || broker.historyAt + detailSkewMs(row) < a.time || broker.historyAt < q.endTime || q.time < since
    || otherReplies(broker,sameAnswer,since).length
    // Only exempt the single verified reply at its own timestamp.
    || broker.events.some(e=>e.objectionAt >= since &&
       !(e.objectionAt === a.time && (citySpelling || detailsAnswer && e.detailsAnswer)))) return null;
  const transcription = spokenQuestionKey(q.content);
  const modelText = spokenQuestionKey(model.question.content);
  // #356 transcribed the introductory "Thanks" as "Banks". Only the
  // transcript may differ here. The speech check below still needs the
  // exact full question, same turn, stop and a fresh answer. Never apply
  // this to a permission prompt or normalize the caller's actual words.
  const recapMatches = row.pending.spellingFor
    ? sameSpokenQuestion(q.content,row.pending.text)
      || sameSpokenQuestion(q.content.replace(/^banks\b/i,'Thanks'),row.pending.text)
    : transcription?.startsWith('for ') && transcription.endsWith(' is that correct');
  if (!recapMatches
    || !modelText || !(transcription + ' ').startsWith(modelText + ' ')
    || recapContradiction(row,transcription)
    || /\b(?:text|send|permission)\b/i.test(transcription)
    || /\?[^\s]/.test(q.content.replace(/\s+/g,''))) return null;
  const count = live.length-answers.length-1;
  if (!samePriorTurns(incoming.slice(0,-2),live.slice(0,count))
    || model.question.time != null && model.question.time !== q.time
    || model.question.endTime != null && model.question.endTime !== q.endTime
    || model.answers[0].time != null && model.answers[0].time !== a.time
    || model.answers[0].endTime != null && model.answers[0].endTime !== a.endTime) return null;
  // A duplicated opening "yes" must be two overlapping timed copies,
  // both affirmative. Never remove a refusal, correction or separate turn.
  const supplied = model.answers[0].content;
  if (supplied !== a.content && !(answers.length === 2 && answers[0].time <= a.time
    && /^yes[.! ]*$/i.test(answers[0].content) && supplied === answers.map(r=>r.content).join(' '))) return null;
  const single = [...live.slice(0,count+1),a];
  // Vapi can omit the speech source. In either case require the exact
  // planned words, one provider turn, matching start/stop and timed history.
  let turn = spokenTurn(row, {...broker,history:single}, single, row.pending.text,{},{skew:detailSkewMs(row)});
  // Without a separate start marker require exact transcripts, complete
  // planned speech, its stop, and a single final. A spelling can only
  // prompt a new question. A details answer can only proceed to permission.
  if (!turn && (citySpelling || detailsAnswer) && sameSpokenQuestion(q.content,row.pending.text)
    && modelText === transcription && q.time < q.endTime && a.time < a.endTime
    && broker.final.timestamp >= a.time && broker.final.timestamp <= a.endTime + 1200
    && freshSingleAnswer(broker,row,live,broker.final.timestamp)) {
    const events = broker.events.filter(e => e.timestamp >= since);
    const speech = singleSpeechWithStop(events,q,a);
    if (speech && speech.turn >= 0 && speech.speechAt < q.endTime && speech.stopAt >= q.endTime
      && !events.some(e => ['user-interrupted','provider.failed'].includes(e.type))
      && events.filter(e => e.type.startsWith('transcript')).length === 1)
      turn = {...speech,finalAt:broker.final.timestamp};
  }
  if (!turn || answers.some(r=>r.time < turn.stopAt)
    || broker.events.some(e=>e.timestamp>=since && e.type==='assistant.speechStarted' && !['model','unknown'].includes(e.source))) return null;
  return {turn,history:single,citySpelling,detailsAnswer};
}

function affirmativeProof(row, broker, h, check = {}) {
  const reject = reason => { check.reason = reason; return false; };
  if (!broker || broker.scope !== row.scope || !(broker.expiresAt > Date.now()) || broker.clipped
    || !['permission','recap'].includes(row.pending?.field)) return reject('permission_state_invalid');
  if (row.disputedFields?.length) return reject('permission_disputed');
  const pair = answerPair(h), q = pair.question;
  if (!q || !pair.valid || !pair.answers.every(r => YES(r.content)) || !matchesPending(q?.content, row.pending))
    return reject('permission_answer_unclear');
  const since = replyWindow(broker, q, attemptStart(row, broker));
  if (broker.hazardKind || broker.events.some(e => e.hazardAt >= row.pending.at)) return reject('permission_hazard');
  if (broker.events.some(e => e.objectionAt >= since)) return reject('permission_objection');
  if (otherReplies(broker, YES, since).length) return reject('permission_other_reply');
  const turn = spokenTurn(row, broker, h, q.content, check);
  // A late event must not downgrade the dispatch recheck to a different proof.
  if (row.prepared?.turnHash && (!turn || hash(turn) !== row.prepared.turnHash))
    return reject('permission_turn_changed');
  if (turn) {
    check.source = 'speech_turn';
    check.turn = turn;
    check.reason = 'permission_verified';
    return true;
  }
  const answerAt = Math.min(...pair.answers.map(a => a.time));
  const finalAt = broker.final?.timestamp;
  if (!Number.isSafeInteger(row.pending.at) || !Number.isFinite(q.time) || !Number.isFinite(q.endTime)
    || q.time < attemptStart(row, broker) || q.time >= q.endTime || q.endTime > answerAt
    || !pair.answers.every(a => Number.isFinite(a.time) && Number.isFinite(a.endTime) && a.time < a.endTime)
    || !fresh(finalAt) || finalAt < answerAt || !corroborated(broker,h)) return reject('missing_timing');

  // Check both when preparing and immediately before dispatch. A stopped event
  // can follow partial speech. Only the current question's last progress counts.
  const events = broker.events.filter(e => e.timestamp >= attemptStart(row, broker));
  if (events.some(e => e.type === 'user-interrupted')) return reject('permission_interrupted');
  if (events.some(e => e.type === 'provider.failed')) return reject('permission_provider_failed');
  if (events.some(e => e.type === 'speech-update' && e.role === 'assistant' && e.status === 'stopped'
    && e.timestamp > answerAt)) return reject('permission_late_stop');
  // Text-only providers sometimes omit the start marker. A turn that
  // supplied boundaries and failed validation cannot use that fallback.
  if (events.some(e => e.type === 'speech-update' &&
      (e.status === 'started' || e.role === 'user' || e.timestamp > answerAt)))
    return reject(check.turnFailure || 'permission_signal_conflict');
  const speech = events.filter(e => e.type === 'assistant.speechStarted' && e.timestamp >= q.time)
    .sort((a,b) => a.timestamp - b.timestamp);
  const last = speech.at(-1);
  if (!last || !sameSpokenQuestion(last.text, q.content)) return reject('permission_speech_missing');
  if (!completeSpeech(speech, q.content) || !Number.isSafeInteger(last.turn) || last.turn < 0 || last.timestamp > answerAt)
    return reject('speech_incomplete');
  const stops = events.filter(e => e.type === 'speech-update' && e.role === 'assistant'
    && e.status === 'stopped' && e.turn === last.turn && e.timestamp >= last.timestamp);
  if (!stops.length) return reject('permission_stop_missing');
  check.reason = 'permission_verified';
  return true;
}
async function hasSession(prisma, call) { return Boolean((await prisma.runtimeStore.findUnique({where: {key: keyFor(call.id)}}))?.data); }
async function preparedArguments({prisma, message, context, provided}) {
  const row = (await prisma.runtimeStore.findUnique({where: {key: keyFor(message.call.id)}}))?.data;
  const broker = (await prisma.runtimeStore.findUnique({where: {key: eventKey(message.call.id)}}))?.data;
  const h = history(message.artifact?.messages);
  if (!row || row.scope !== authority(context, message.call) || row.expiresAt < Date.now() || row.phase !== 'sending'
    || !row.prepared || row.prepared.historyHash !== hash(words(h)) || Object.keys(provided || {}).length
    || !corroborated(broker,h) || !permissionProof(row, broker, h)) throw fail('notification_record_prepare_required');
  require('./confirmedCallRequest').requestFields(row.prepared.args, context, message.call);
  return {args: structuredClone(row.prepared.args), revision: row.revision};
}
async function run({prisma, authenticated, body, readContext, send, env = process.env, waitMs}) {
  if (authenticated !== true || !body || body.timestamp != null && !fresh(body.timestamp)) throw fail('controlled_auth_or_timestamp_required');
  const call = body.call, context = await readContext(call); assertContext(context, call, env);
  const incoming = history(body.messages), latest = incoming.at(-1);
  if (latest?.role !== 'user' || !latest.content.trim() || latest.content.length > 1600) throw fail('controlled_final_answer_required');
  let broker, joined, restored, pending = false, separatedExchange = false;
  const incomingHazard = callerHazard(answerPair(incoming).answers,context);
  const checking = contactCheck(latest.content) && !/\b(?:smoke|sparks?|sparking|fire|shock|burning|exposed|cancel|stop|recording|record)\b/i.test(latest.content);
  // Pin the active prompt before waiting. A matching phrase from an older
  // turn must not end the wait, even when the speaker repeats it verbatim.
  const initial = context.turnPolicy === 2 ?
    (await prisma.runtimeStore.findUnique({where:{key:keyFor(call.id)}}))?.data : null;
  const reconcile = (initial ? initial.turnPolicy : context.turnPolicy) === 2;
  // Share one deadline across polling and the locked recheck. Ready turns
  // return immediately. Explicit wait budgets (including zero) take priority.
  waitMs ??= reconcile && initial?.pending?.priceScript === true ? PRICE_EVIDENCE_WAIT_MS : 1200;
  // The second request in call 339 arrived at 1207 ms. Give only an
  // untimed fragment at these steps a small grace period, outside the lock.
  const fragmentWindow = reconcile && latest.time == null && waitMs === 1200 &&
    exchangeField(initial?.pending?.field);
  const end = performance.now() + waitMs + (fragmentWindow ? 350 : 0);
  do {
    broker = (await prisma.runtimeStore.findUnique({where: {key: eventKey(call.id)}}))?.data;
    const candidate = broker?.history && hash(words(broker.history)) === hash(words(incoming)) ? broker.history : incoming;
    if (broker && (broker.scope !== authority(context, call) || broker.expiresAt < Date.now())) throw fail('controlled_event_scope_changed');
    if (reconcile && initial?.operations.includes(hash(words(incoming)))) break;
    if (checking || incomingHazard || broker?.hazardKind) break;
    const since = reconcile && initial ? attemptStart(initial, broker) : 0;
    if (reconcile && initial && verifiedExchange(initial,broker,incoming)) { pending = true; break; }
    if (!reconcile || broker?.final?.timestamp >= Math.max(since, latest.time ?? 0)) {
      restored = omittedQuestion(broker, incoming);
      if (restored) break;
      if (corroborated(broker,candidate) && fresh(broker.final.timestamp)) break;
      joined = joinedAnswer(broker, incoming, since, initial, reconcile);
      if (joined) break;
      if (reconcile && initial && completedExchange(initial, broker, incoming)) { pending = true; break; }
    }
    // Retry speech and final timestamps can lead the model's word clock.
    if (reconcile && initial && safetyRetryTurn(initial,broker,incoming)) { pending = true; break; }
    if (performance.now() >= end) { pending = true; break; }
    await new Promise(resolve => setTimeout(resolve, 30));
  } while (true);
  let h = joined || restored || (broker?.history && hash(words(broker.history)) === hash(words(incoming)) ? broker.history : incoming);
  const operation = hash(words(h));
  const applyTurn = async (tx, retryId) => {
    const key = keyFor(call.id), saved = await tx.runtimeStore.findUnique({where: {key}});
    let row = saved?.data || {version: 1, ...(reconcile ? {turnPolicy:2} : {}),
      ...(reconcile && context.pricingRecovery===true ? {pricingRecovery:true} : {}), scope: authority(context, call), binding: binding(call), businessId: context.businessId, summaryToolName: context.controlledSummaryToolName,
      revision: 0, expiresAt: Date.now() + 2 * 3600000, fields: {}, operations: [], attempts: {}, audit: [], phase: 'intake'};
    if (row.scope !== authority(context, call) || row.expiresAt < Date.now()) throw fail('controlled_scope_changed');
    if (retryId && retryId !== row.pending?.id && !incomingHazard && !explicitStop(latest.content)) return {duplicate:true, text:'', row};
    if (row.operations.includes(operation)) return {duplicate: true, text: '', row};
    const check = {source:'unchecked', reason:'initial'};
    let evidenceBroker = broker;
    const rejectTurn = (code, reason, input = h, at = broker?.final?.timestamp) => {
      const error = rejectedTurn(code, {context, call, history:input, timestamp:at, row:saved ? row : null});
      rejectedTurns.get(error).rejection.diagnostics = snapshotEvidence(row, evidenceBroker, input, {...check, reason});
      return error;
    };
    if (row.phase === 'sending') throw rejectTurn('controlled_submission_requires_inspection', 'submission_guard');
    if (row.phase === 'closed') return {duplicate: true, text: '', row};
    if (reconcile && context.controlledPolicy.directSafety === true) row.directIntake=true;
    const field = row.pending?.field;
    // All evidence for this decision comes from the same locked read.
    const current = (await tx.runtimeStore.findUnique({where:{key:eventKey(call.id)}}))?.data;
    if (current && (current.scope !== row.scope || current.expiresAt <= Date.now()))
      throw fail('controlled_event_scope_changed');
    evidenceBroker = current;
    // Reprove under the call lock even if the poll observed a good answer.
    const exchange = reconcile && !checking && !incomingHazard && verifiedExchange(row,current,incoming);
    const readback = field === 'recap' && exchange;
    // Even a verbatim model question cannot bypass an early caller stop.
    // Only the verified pricing path above can recover it for clarification.
    const liveAnswer = current?.history?.at(-1);
    const priceWordAt = Math.max(latest.time ?? 0, liveAnswer?.role === 'user' ? liveAnswer.time ?? 0 : 0);
    const earlyPriceStop = !exchange && row.pending?.priceScript === true && current?.events?.some(e =>
      e.type === 'speech-update' && e.role === 'user' && e.status === 'stopped'
      && e.timestamp >= attemptStart(row,current) && e.timestamp + PRICE_STOP_GAP_MS < priceWordAt);
    // The final often races the timed history or speech stop. Give the
    // current prompt its existing wait budget, then recheck under the lock.
    if (scriptedPricing(row) && !exchange && YES(latest.content)
      && (earlyPriceStop || !matchesPending(answerPair(incoming).question?.content,row.pending))
      && !incomingHazard && !current?.hazardKind && row.revision===initial?.revision
      && performance.now()<end) return {waitForPrompt:row.pending.id};
    if (reconcile && field === 'permission' && !exchange && !checking && !incomingHazard && !current?.hazardKind
      && !permissionRefused(row,current) && YES(latest.content)
      && !matchesPending(answerPair(incoming).question?.content,row.pending)
      && row.revision === initial?.revision && performance.now() < end) return {waitForPrompt:row.pending.id};
    if (reconcile && field === 'recap' && !readback && !checking && !incomingHazard && !current?.hazardKind
      && (matchesSavedCity(row,latest.content)
        || YES(latest.content) && !matchesPending(answerPair(incoming).question?.content,row.pending))
      && row.revision === initial?.revision && performance.now() < end) return {waitForPrompt:row.pending.id};
    if (reconcile && !checking && !incomingHazard && !current?.hazardKind && !explicitStop(latest.content)) {
      if (row.revision !== (initial?.revision || 0)) return {duplicate:true, text:'', row};
      // A complete request can also win the lock before its shorter copy.
      const lastField = row.audit.at(-1)?.decision.stepBefore;
      if (current?.history && (exchangeField(lastField) || lastField === 'safetyConcern')
        && row.operations.includes(hash(words(current.history)))
        && sameFragment(incoming,current.history,current.history.at(-3)?.content,lastField,true))
        return {duplicate:true, text:'', row};
      // A final or timed history can arrive between polling and taking the lock.
      const safetyRetry = pending && safetyRetryTurn(row,current,incoming);
      const completed = pending && !exchange && !safetyRetry && completedExchange(row,current,incoming);
      if (exchange) {
        broker = current;
        h = exchange.history;
        if (row.operations.includes(hash(words(h)))) return {duplicate:true, text:'', row};
        check.turn = exchange.turn;
        check.source = exchange.turn ? 'speech_turn' : 'conversation_update';
        separatedExchange = true;
        pending = false;
      } else if (!joined && !restored && current?.final && fresh(current.final.timestamp)
        && current.final.timestamp >= Math.max(attemptStart(row,current) || 0, latest.time ?? 0)
        && corroborated(current,incoming)) {
        broker = current;
        pending = false;
        h = current.history && hash(words(current.history)) === operation ? current.history : incoming;
      } else if (safetyRetry || completed) {
        broker = current;
        h = current.history;
        if (row.operations.includes(hash(words(h)))) return {duplicate:true, text:'', row};
        separatedExchange = true;
        pending = false;
        check.turn = safetyRetry || completed.turn;
        check.source = check.turn ? 'speech_turn' : 'conversation_update';
      }
    }
    if (!reconcile && pending && field === 'callbackNumber' && current?.final && current.final.timestamp === broker?.final?.timestamp) {
      const turn = separateCallback(row, current, incoming);
      if (turn) {
        check.turn = turn;
        h = current.history;
        separatedExchange = true;
        pending = false;
      }
    }
    const pendingName = field === 'name' ? row.pending.nameCandidate : null;
    const text = h.at(-1).content.trim();
    let question = answerPair(h).question;
    const cityEdit = recapCityEdit(row, text);
    const review = reviewRequest(text);
    const before = structuredClone(row.fields), callbackBefore = row.callbackConfirmed === true;
    let output, shouldSend = false, endCall = false, reason = 'next_missing_fact', decisionRule = null;
    const close = (sentence, why) => { output = {field: 'closed', text: sentence.replace(/(?:Thank you for calling\.\s*)?Goodbye\.$/i, '').trim() + ' ' + policy.CLOSING}; reason = why; row.phase = 'closed'; endCall = true; };
    if (row.revision >= 80) throw rejectTurn('controlled_turn_limit','turn_limit');
    let evidence = check.turn ? 'speech_turn' : restored || separatedExchange ? 'conversation_update' : null, nameToConfirm = null, restartName = false;
    // Persist only the retry marker on the event stream. A rejection
    // must never commit an answer or count a provider redelivery twice.
    async function failedAttempt(error) {
      const rejection = rejectionEvidence(error).rejection;
      if (checking) return {rejected:error};
      const key = eventKey(call.id);
      const stored = await tx.runtimeStore.findUnique({where:{key}});
      const stream = stored?.data || {scope:row.scope, expiresAt:row.expiresAt, events:[], clipped:false};
      if (stream.scope !== row.scope || stream.expiresAt <= Date.now()) throw fail('controlled_event_scope_changed');
      const promptId = row.pending?.id || 'initial';
      const attempts = stream.retry?.promptId === promptId ? stream.retry.operations : [];
      if (attempts.includes(operation)) return reconcile ? {duplicate:true, text:'', row} : {rejected:error};
      if (row.pricingRecovery && field === 'recoveryChoice' && !row.attempts.recoveryChoice && !stopReason) {
        // The model can fold an old yes into the retry answer. Never
        // reinterpret it or loop on a second identical yes/no prompt.
        row.attempts.recoveryChoice = 1;
        output = {field, text:'Please say try again or stop.', explicitRetry:true};
        reason = 'recovery_choice_needed';
        evidence = null;
        return finish();
      }
      // One automatic repeat for ordinary details, clipped questions and
      // missing finals. Keep mismatched high-risk turns isolated from the
      // yes/no recovery choice, so a late "yes" cannot switch their meaning.
      const limit = reconcile || DETAIL_FIELDS.has(field) || error.code === 'controlled_final_transcript_pending'
        || clippedPrompt(h, row, stream) ? 1 : 3;
      if (attempts.length < limit && !(reconcile && row.attempts[field] && !row.disputedFields?.length)) {
        if (reconcile && row.pending) rejection.recoveryText = retryQuestion(row.pending);
        stream.retry = {promptId, operations:[...attempts, operation],
          at:Math.max(Date.now(), (stream.final?.timestamp ?? 0) + 1)};
        if (stored) await tx.runtimeStore.update({where:{key},data:{data:stream}});
        else await tx.runtimeStore.create({data:{key,data:stream}});
        return {rejected:error};
      }
      check.reason = rejection.diagnostics.reason;
      evidence = null;
      if (field === 'recoveryChoice') {
        close("I'm sorry, I couldn't hear that clearly. Please call back when you can. Goodbye.", 'clarification_limit');
      } else {
        row.pending ??= {field:'requestType', text:Q.requestType};
        boundedRecovery(row.pending.field);
      }
      return finish();
    }
    function boundedRecovery(target) {
      if (!reconcile || target === 'pricingApproval' && !row.pricingRecoveryOffered) {
        if (target === 'pricingApproval') row.pricingRecoveryOffered = true;
        output = offerRecovery(row, target);
        reason = 'recovery_offered';
        return;
      }
      if (row.directIntake && ['streetAddress','city','preferredStartDate','bestCallbackTime','additions','additionText','recap'].includes(target)) {
        // A missing final or an unclear answer gets another question.
        // Keep the disputed field or full recap active with a fresh prompt ID.
        output=target==='streetAddress' ? locationPrompt(row.locationParts)
          : target==='recap' || row.pending?.spellCity ? {...row.pending}
          : explain(row.pending);
        reason='bounded_clarification';
        return;
      }
      // Only the two preferences already permitting 'Not provided' can
      // be omitted. Do not overwrite disputed values or assume approval.
      if (['preferredStartDate','bestCallbackTime'].includes(target) && !row.disputedFields?.includes(target)) {
        row.fields[target] = 'Not provided';
        output = next(row,context);
        reason = 'preference_unavailable';
        return;
      }
      row.unresolvedField = target;
      close('I could not confirm that answer. No request was sent. Please contact the business directly. Goodbye.', 'clarification_limit');
    }
    function stopForHazard(kind) {
      row.fields.safetyConcern = 'reported_hazard';
      close(safetyReply(kind), 'safety_stop');
    }
    let stopReason = explicitStop(text);
    // A reported danger preempts a retry even for split replies.
    const matches = Boolean(exchange || field === 'additions' && check.turn) || row.pending && matchesPending(question?.content, row.pending);
    const openedAt = row.pending?.at ?? Date.now() - 60000;
    // Also honor events stored before the hazard marker was introduced.
    const safetyYes = context.controlledPolicy.directSafety && field === 'safetyConcern'
      && /^(?:yes|yeah|yep)[,.! ]+(?:there (?:is|are)(?: an? (?:safety )?concern)?|i do)[.! ]*$/i.test(text);
    const hazard = incomingHazard || current?.hazardKind || current?.events
      .filter(e => e.timestamp >= openedAt && e.type.startsWith('transcript'))
      .map(e => callerRisk(e.text, context)).find(Boolean) || (safetyYes && 'electrical');
    if (hazard || current?.events.some(e => e.hazardAt >= openedAt)) {
      evidence = null;
      check.reason = stopReason === 'safety_stop' ? 'initial' : 'event_conflict';
      stopForHazard(hazard);
      return finish();
    }
    // A refusal can only stop the request. It needs no positive proof of
    // playback, and an automatic retry must never override it.
    if (permissionRefused(row,current) && !['safety_stop','recording_objection'].includes(stopReason)) {
      check.reason = 'permission_signal_conflict';
      close('I will not submit or send those texts. Goodbye.', 'text_permission_declined');
      return finish();
    }
    if (row.pending && !checking && !pending && !joined) {
      if (retryId && ['permission','recap'].includes(field) && question?.time == null && current?.history
        && hash(words(current.history)) === operation && current.history.at(-2)?.time != null
        && h.slice(-2).every(r => r.time == null && r.endTime == null)) {
        h = current.history;
        question = answerPair(h).question;
      }
      const at = h.at(-1).time;
      const since = current && replyWindow(current, question, attemptStart(row, current));
      const last = current?.history?.at(-1);
      if (!current || current.final?.timestamp !== broker?.final?.timestamp || !corroborated(current,h)) {
        pending = true;
      } else if (scriptedPricing(row) && YES(text) && !exchange && matches
        && (earlyPriceStop || (current.historyAt >= since && current.history?.at(-2)?.role === 'assistant'
          && last?.role === 'user' && last.content === text
          && !matchesPending(current.history.at(-2).content,row.pending)))) {
        // A complete model prompt cannot override conflicting live evidence.
        pending = true;
      } else if (field === 'permission' && last?.role === 'user' && current.historyAt >= since
        && (last.time == null || last.time >= since) && explicitStop(last.content) === 'text_permission_declined') {
        // A newer explicit refusal can only cancel, even without word times.
        stopReason = 'text_permission_declined';
        check.reason = 'permission_signal_conflict';
      } else if (['permission','recap'].includes(field) && YES(text) && matches && performance.now() < end
        && question.time == null && !otherReplies(current, YES, since).length
        && !spokenTurn(row, current, h, question.content)) {
        // Wait outside the lock for an independent, timed live history.
        return {waitForPrompt:row.pending.id};
      } else if (field === 'permission'
        && otherReplies(current, YES, since).some(value => explicitStop(value) === 'safety_stop')) {
        stopReason = 'safety_stop';
      } else if (cityEdit || DETAIL_FIELDS.has(field) || (separatedExchange && ORDINARY_FIELDS.has(field)) || stopReason || ['callbackNumber','pricingApproval','safetyConcern','recap'].includes(field) || (row.pricingRecovery && field === 'recoveryChoice')) {
        if (!question || (at != null && (!Number.isFinite(at) || at < attemptStart(row, current) || at < question.endTime))
          || !freshSingleAnswer(current, row, h, broker.final.timestamp)) pending = true;
        // A complete model request can arrive before its folded copy.
        // Preserve any conflicting history even if the latest update hid it.
        if (field === 'callbackNumber' && row.pending.directCallback && teamCallback(text)
          && callbackObjection(current.events,attemptStart(row,current),[h.at(-1)])) pending = true;
        if (!pending) {
          const conflicts = otherReplies(current, value => value.trim() === text
            || YES(text) && YES(value) || field === 'safetyConcern' && SAFETY_NO(text) && SAFETY_NO(value), since);
          if (conflicts.some(value => explicitStop(value) === 'safety_stop')) stopReason = 'safety_stop';
          else if (conflicts.length && !stopReason) {
            if (!matches) {
              check.source = 'mismatch';
              const error = rejectTurn('controlled_answer_question_mismatch', 'event_conflict');
              rejectedTurns.get(error).rejection.recoveryText = retryQuestion(row.pending);
              return failedAttempt(error);
            }
            pending = true;
          }
          if (matches && !stopReason
            && (['safetyConcern','callbackNumber','pricingApproval'].includes(field) || (row.pricingRecovery && field === 'recoveryChoice') || pendingName)
            && current.events.some(e => e.timestamp >= since && e.timestamp <= current.final.timestamp
              && ['user-interrupted','provider.failed'].includes(e.type))) pending = true;
        }
      }
    }
    if (restored && !pending) {
      // Never restore a missing question to grant any form of consent.
      if (!matches || !(stopReason || fitsPendingDetail(row, text))
        || questionEvidence(evidenceBroker, row, h, question.content, broker.final.timestamp, check) !== 'conversation_update')
        pending = true;
    }
    if (cityEdit && joined) pending = true;
    if (checking || pending || joined) {
      const descriptive = ['requestType','jobDetails','streetAddress','city','name','message','additionText'];
      if (checking || pending || pendingName || !descriptive.includes(field || 'requestType')
        || current?.scope !== row.scope || current.expiresAt < Date.now()
        || current.final?.timestamp !== broker.final.timestamp || !joinedAnswer(current, incoming, attemptStart(row, current), saved?.data, reconcile)) {
        const error = rejectTurn('controlled_final_transcript_pending',
          checking ? 'connection_check' : pending ? 'final_pending' : 'joined_answer_unproven', incoming, body.timestamp ?? null);
        const rejection = rejectedTurns.get(error).rejection;
        rejection.recoveryKind = checking ? 'connection_check' : 'repeat_answer';
        rejection.recoveryText = checking ? HEARING + (row.pending?.text || (reconcile ? 'Go ahead.' : Q.requestType))
          : REPEAT + (row.pending ? retryQuestion(row.pending) : Q.requestType);
        return failedAttempt(error);
      }
    }
    if (row.pending && !matches && stopReason !== 'safety_stop') {
      // A retry may contain just the apology in the model request. The
      // whole callback question must still be present in the speech events.
      const callbackRetry = !joined && field === 'callbackNumber' && current.retry?.promptId === row.pending.id
        && YES(text) && sameSpokenQuestion(question?.content, REPEAT);
      const expected = callbackRetry ? REPEAT + retryQuestion(row.pending)
        : !joined && !pendingName && clippedPrompt(h, row, evidenceBroker);
      check.source = 'mismatch';
      check.reason = 'question_mismatch';
      const acknowledged = !joined && !stopReason &&
        ((!scriptedPricing(row) && pricingTurn(row,current,incoming)) || acknowledgedPrompt(row,current,incoming));
      if (acknowledged) {
        evidence = check.source = 'speech_turn';
        check.turn = acknowledged;
        check.reason = 'question_matched';
      } else if (expected && !stopReason) {
        const turn = spokenTurn(row, current, h, expected) || timedClippedTurn(row, current, h, expected);
        if (turn) {
          evidence = 'speech_turn';
          check.turn = turn;
        } else if (!callbackRetry) evidence = questionEvidence(current, row, incoming, expected, broker.final.timestamp, check);
        if (evidence) {
          check.source = evidence;
          check.reason = evidence === 'pending_field' ? 'detail_fits_pending_field' : 'question_matched';
        }
        if (!evidence && performance.now() < end) return {waitForPrompt:row.pending.id};
      }
      if (!evidence && field === 'name' && !joined && freshSingleAnswer(current, row, h, broker.final.timestamp)) {
        // A fresh reply can supply a candidate for a readback. Only an answer
        // to the complete readback can confirm that candidate.
        if (pendingName) restartName = true;
        else if (expected && !YES(text) && !EXPLAIN(text)
          && (!current.history || !['history_mismatch','event_conflict','missing_timing'].includes(check.reason))) {
          nameToConfirm = nameFromAnswer(text);
        }
      }
      const askingForHelp = DETAIL_FIELDS.has(field) && (REPEAT_REQUEST(text) || EXPLAIN(text));
      if (!evidence && !nameToConfirm && !restartName && !cityEdit?.explicit && !stopReason && !askingForHelp) {
        const error = rejectTurn('controlled_answer_question_mismatch', check.reason);
        rejectedTurns.get(error).rejection.recoveryText = retryQuestion(row.pending);
        return failedAttempt(error);
      }
    } else if (row.pending && check.reason === 'initial') {
      check.source = evidence || 'history';
      check.reason = 'question_matched';
    }
    if (field === 'name' && !pendingName && requiresNameReadback(nameFromAnswer(text)))
      nameToConfirm = nameFromAnswer(text);
    if (evidence === 'pending_field') decisionRule = field === 'name' ? 'name_from_context' : 'context_recovered';
    if (stopReason === 'recording_objection') close('I understand. I will end the call without collecting any more details. Goodbye.', stopReason);
    else if (stopReason === 'safety_stop' || field === 'safetyConcern' && YES(text)) {
      stopForHazard();
    } else if (stopReason === 'caller_cancelled') close('I have stopped the request. No new texts have been sent. Goodbye.', stopReason);
    else if (stopReason === 'text_permission_declined') close('I will not submit or send those texts. Goodbye.', stopReason);
    else if (review) {
      // No transfer tool is available on this route. Offer the existing
      // message flow without inventing a transfer or a callback promise.
      row.prepared = null;
      output = {field:'handoffChoice', text:'I can’t transfer calls here. Would you like to leave a message for the team?'};
      reason = review;
    } else if (field === 'handoffChoice') {
      if (YES(text)) {
        // Keep any existing job and its safety/pricing gates intact.
        row.fields.requestType ||= 'message';
        row.additionsDone = false;
        output = {field:'additionText', text:'What message should I give the team?'};
        reason = 'message_requested';
      } else if (NO(text) || row.attempts.handoffChoice) {
        close('I have not sent a message. Please contact the business directly. Goodbye.', 'handoff_unavailable');
      } else {
        row.attempts.handoffChoice = 1;
        output = {field:'handoffChoice',text:'Would you like to leave a message?'};
        reason = 'bounded_clarification';
      }
    } else if (['name','streetAddress','city'].includes(field) && WITHHOLD.test(text)) {
      row.unresolvedField = field;
      close('That’s okay. I can’t complete this request without that detail. No texts have been sent. Goodbye.', 'detail_declined');
    } else if (nameToConfirm && row.attempts.nameReadback) {
      boundedRecovery(field);
    } else if (nameToConfirm) {
      row.attempts.nameReadback = 1;
      output = {field:'name', text:'Is your name ' + nameToConfirm + '?', nameCandidate:nameToConfirm};
      reason = 'name_readback_requested';
    } else if (pendingName) {
      const correction = !restartName && nameCorrection(text);
      if (correction) {
        if (row.disputedFields?.includes('name')) row.correctedName = true;
        resolveDispute(row,'name');
        row.fields.name = correction;
        output = next(row, context);
        decisionRule = 'name_corrected';
      } else if (!restartName && YES(text) && freshSingleAnswer(evidenceBroker, row, h, broker.final.timestamp)) {
        resolveDispute(row,'name');
        row.fields.name = pendingName;
        output = next(row, context);
        decisionRule = 'name_readback_confirmed';
      } else {
        output = {field:'name', text:Q.name};
        reason = 'name_readback_retry';
      }
    } else if (reconcile && field && (EXPLAIN(text) || REPEAT_REQUEST(text) || /^i already answered[.! ]*please check the result[.! ]*$/i.test(text))) {
      if (row.attempts[field] || current?.retry?.promptId === row.pending.id) boundedRecovery(field);
      else {
        row.attempts[field] = 1;
        output = row.directIntake && field==='streetAddress' ? locationPrompt(row.locationParts)
          : ['permission','recap','pricingApproval'].includes(field) ? {...row.pending} : explain(row.pending);
        reason = 'clarification_requested';
      }
    } else if (field && EXPLAIN(text)) {
      output = explain(row.pending);
      reason = 'explanation_requested';
    } else if (readback?.citySpelling) {
      delete row.confirmedDetails;
      row.prepared = null;
      decisionRule = 'city_spelling_matched';
      output = {field:'recap', spellingFor:hash(row.fields),
        text:'Thanks, the city spelling matches. Are all the details correct?'};
    } else if (cityEdit) {
      delete row.confirmedDetails;
      row.prepared = null;
      if (cityEdit.value) {
        resolveDispute(row,'city');
        row.fields.city = cityEdit.value;
        row.attempts.permission = 0;
        if (reconcile) row.attempts.recap = 0;
        row.attempts.city = 0;
        decisionRule = 'caller_correction_saved';
        output = next(row, context);
      } else if (field === 'city' && row.attempts.city) {
        boundedRecovery(field);
      } else {
        dispute(row,'city');
        row.attempts.city = 1;
        output = cityEdit.spellCity ? {field:'city', spellCity:true, text:SPELL_CITY}
          : {field:'city', text:'Which city should I use for the work?'};
        reason = 'correction_clarification';
      }
    } else if (field === 'recoveryChoice') {
      if (NO(text)) close('Okay, we can stop here. You can call back anytime. Goodbye.', 'recovery_declined');
      else if ((!row.pending.explicitRetry && YES(text)) || /^(?:try again|retry|go back)[.!\s]*$/i.test(text)) {
        const target=row.recovery.field;
        output=target === 'safetyConcern' ? {field:target, text:SIMPLE_SAFETY}
          : target === 'name' && row.attempts.nameReadback ? {field:target, text:'Could you spell your name for me?'}
          : explain(row.recovery);
        row.attempts[target]=0; row.recovery=null; reason='recovery_resumed';
      } else if (row.attempts.recoveryChoice) {
        row.unresolvedField = row.recovery.field;
        close('I could not confirm that answer. I have not sent a request. Please contact the business directly. Goodbye.', 'clarification_limit');
      } else {row.attempts.recoveryChoice=1;output=explain(row.pending);reason='recovery_choice_needed';}
    } else {
      const correction = text.match(/^(?:(?:actually|no|correction)[,.: ]+(?:(?:the|my) )?|change (?:(?:the|my) )?)(city|name|street address|address|callback (?:time|preference)|work start(?: date)?) (?:is |to )?(.+)$/i)
        || (['permission','recap'].includes(field) && text.match(/^(?:my |the )?(name|street address|address|callback (?:time|preference)|work start(?: date)?) is (.+)$/i));
      const workCorrection = /\b(?:actually|instead|i meant|change the work)\b/i.test(text) ? work(text, row.fields) : {};
      if (workCorrection.requestType || correction) delete row.confirmedDetails;
      if (workCorrection.requestType) {
        decisionRule = 'work_correction_saved';
        Object.assign(row.fields, workCorrection); row.prepared = null; row.pricingDone = false; delete row.fields.pricingDiscussed;
      } else if (correction) {
        decisionRule = 'caller_correction_saved';
        const target = {city: 'city', name: 'name', address:'streetAddress', 'street address': 'streetAddress', 'callback time': 'bestCallbackTime', 'callback preference': 'bestCallbackTime', 'work start': 'preferredStartDate', 'work start date': 'preferredStartDate'}[correction[1].toLowerCase()];
        applyCorrection(target, correction[2]);
      } else if (field && row.disputedFields?.includes(field) && DETAIL_FIELDS.has(field)) {
        applyCorrection(field, text);
      } else if (field === 'recap') {
        if (row.pending.spellingFor && row.pending.spellingFor !== hash(row.fields)) {
          reason = 'correction_clarification';
          delete row.confirmedDetails;
          output = next(row, context);
        } else if (!row.pending.edit && (readback?.detailsAnswer ||
            YES(text) && (readback || affirmativeProof(row, evidenceBroker, h, check)))) {
          check.reason = 'details_verified';
          row.confirmedDetails = hash(row.fields);
          decisionRule = 'details_confirmed';
          row.attempts.recap = 0;
        } else if (!row.pending.edit && NO(text)) {
          delete row.confirmedDetails;
          output = {field:'recap', edit:true, text:'Which detail should I change, and what should it be?'};
          reason = 'correction_clarification';
        } else if (!row.pending.edit && (YES(text) || row.directIntake && confirmsDetails(text)) && performance.now() < end) {
          return {waitForPrompt:row.pending.id};
        } else if (row.pending.edit) {
          output = {field:'recap', edit:true, text:'What should I change?'};
        }
      } else if (field === 'permission') {
        if (NO(text)) close('I will not submit or send those texts. Goodbye.', 'text_permission_declined');
        else if (YES(text) && permissionProof(row, evidenceBroker, h, check)) {
          row.phase = 'sending'; shouldSend = true; reason = 'fresh_permission';
          row.prepared = {...(check.turn ? {turnHash:hash(check.turn)} : {}), args: {...row.fields, businessName: context.businessName, workDetailsConfirmed: true,
            preferredStartDate: row.fields.preferredStartDate || 'Not provided'}, historyHash: hash(words(h)), at: Date.now()};
          require('./confirmedCallRequest').requestFields(row.prepared.args, context, call);
        } else {
          // Re-read only this prompt under the lock after late speech events arrive.
          // Never extend the original deadline or reuse permission across a correction.
          if (YES(text) && performance.now() < end && [
            'permission_stop_missing', 'permission_speech_missing', 'permission_assistant_bounds',
            'permission_caller_bounds', 'permission_segment_invalid', 'permission_turn_history'
          ].includes(check.reason)) return {waitForPrompt:row.pending.id};
          if (check.reason === 'question_matched') check.reason = 'permission_answer_unclear';
          const attempts = row.attempts.permission || 0; row.attempts.permission = attempts + 1;
          if (attempts || reconcile && current?.retry?.promptId === row.pending.id) boundedRecovery(field);
          else {
            const prompt={field:'permission',text:retryQuestion(row.pending)};
            output=row.directIntake ? withPreface(prompt,'Please say yes or no.') : prompt;
            reason='permission_completion_unproven';
          }
        }
      } else if (field === 'pricingApproval') {
        if (exchange?.confirmOnly) {
          output = {field, text:Q.pricingApproval};
          reason = 'pricing_question_needed';
        } else if (YES(text)) { row.pricingDone = true; row.fields.pricingDiscussed = true; decisionRule = 'pricing_accepted'; }
        else if (NO(text)) close('I understand. I will stop here without submitting a request. Goodbye.', 'pricing_declined');
      } else if (field === 'callbackNumber') {
        if (require('./callbackSpokenNumber').confirmsSpokenCallbackNumber(text, call.customer.number) || callbackYes(row.pending,text) || /^(?:of course|course|(?:you can |please )?use this number)[.!\s]*$/i.test(text)) {row.callbackConfirmed = true; decisionRule = 'callback_assent_accepted';}
        else if (NO(text)) close('I cannot confirm a callback on this number. Please contact the business directly. No texts have been sent. Goodbye.', 'callback_declined');
      } else if (field === 'safetyConcern' && (SAFETY_NO(text) || (context.controlledPolicy.directSafety
          && /^no[,.! ]+(?:nothing like that|no(?: electrical)? safety concerns?|there isn['’]t|there are none)[.! ]*$/i.test(text)))) {
        row.fields.safetyConcern = 'none';
        decisionRule = 'safety_answer_accepted';
      } else if (row.directIntake && field==='streetAddress') {
        saveLocation(text,false);
      } else if (row.directIntake && field==='city') {
        const town=directCity(spelledCity(text) || text);
        if (town) row.fields.city=town;
        else {
          output={field:'city',text:'Sorry, could you spell the city or town for me?'};
          reason='bounded_clarification';
        }
      } else if (row.directIntake && scheduling(field)) {
        if (scheduleLead.test(text)) {
          const value=text.replace(/[.!?]+$/,'');
          row.schedulePart={field,value};
          output={field,text:/^(?:after|before|at|around)$/i.test(value)
            ? 'What time did you have in mind?' : 'Which day or time did you have in mind?'};
          reason='bounded_clarification';
        } else {
          const answer=scheduleValue(row,field,text);
          const value=extract(answer,field,row.fields)[field];
          if (value && !/^(?:uh+|um+|hmm+|sorry|pardon|wait|well|please)[.!, ]*$/i.test(value)) {
            row.fields[field]=value;
            delete row.schedulePart;
          }
        }
      } else if (row.directIntake && ['additions','additionText'].includes(field) &&
          (NO(text) || nothingMore(text))) {
        row.additionsDone=true;
        decisionRule='no_additions';
      } else if (field === 'additions') {
        if (NO(text)) {row.additionsDone = true; decisionRule = 'no_additions';}
        else if (YES(text)) {output = {field: 'additionText', text: Q.additionText}; decisionRule = 'more_details_requested';}
        else { const patch=extract(text,'additionText',row.fields);Object.assign(row.fields,patch);if(patch.message){row.additionsDone=true;decisionRule='addition_saved';} }
      } else {
        const patch = extract(detailText(row,text),field,row.fields);
        // Volunteered addresses must meet the same standard as prompted ones.
        if (row.directIntake && patch.streetAddress) {
          const location=workLocation(patch.streetAddress);
          if (location?.streetAddress) {
            patch.streetAddress=location.streetAddress;
            if (location.city && !row.fields.city) patch.city=location.city;
          } else delete patch.streetAddress;
        }
        Object.assign(row.fields,patch);
        if (field==='additionText') {
          if (patch.message) row.additionsDone=true;
          else output=explain(row.pending);
        }
      }
      if (!output && !shouldSend) output = next(row, context);
      if (reason === 'next_missing_fact' && !shouldSend && output && output.field === field && hash(before) === hash(row.fields) && field !== 'permission') {
        const attempts = row.attempts[field] || 0; row.attempts[field] = attempts + 1;
        if (attempts || reconcile && current?.retry?.promptId === row.pending.id) boundedRecovery(field);
        else if (DETAIL_FIELDS.has(field) && REPEAT_REQUEST(text)) {
          output = withPreface(explain(row.pending), 'Sorry, I missed that.');
          reason = 'clarification_requested';
        } else { output = explain(row.pending); reason = 'bounded_clarification'; }
      }
      if (!shouldSend && output && row.phase !== 'closed'
          && !(context.controlledPolicy.directSafety && output.field === 'safetyConcern')
          && before.requestType !== row.fields.requestType && /ceiling fan/i.test(row.fields.jobDetails || '')) {
        output = withPreface(output, FAN_ACK[row.fields.requestType]);
      }
    }
    return finish();

    function saveLocation(value, correction) {
      const result=workLocation(value,row.locationParts);
      delete row.confirmedDetails;
      row.prepared=null;
      if (correction && row.fields.streetAddress) dispute(row,'streetAddress');
      if (!result?.streetAddress) {
        if (result?.parts) row.locationParts=result.parts;
        output=locationPrompt(row.locationParts);
        reason='bounded_clarification';
        return;
      }
      delete row.locationParts;
      resolveDispute(row,'streetAddress');
      row.fields.streetAddress=result.streetAddress;
      if (result.unclearCity) {
        delete row.fields.city;
        resolveDispute(row,'city');
      } else if (result.city) {
        resolveDispute(row,'city');
        row.fields.city=result.city;
      }
      row.attempts.streetAddress=0;
      decisionRule=correction ? 'caller_correction_saved' : 'answer_saved';
    }

    function applyCorrection(target, value) {
      if (row.directIntake && target==='streetAddress') return saveLocation(value,true);
      if (row.directIntake && scheduling(target)) delete row.schedulePart;
      row.prepared = null;
      row.attempts.permission = 0;
      if (reconcile) row.attempts.recap = 0;
      const patch = extract(value, target, row.fields);
      if (row.directIntake && target==='city') patch.city=directCity(value);
      if (['preferredStartDate','bestCallbackTime'].includes(target) &&
        /\b(?:wrong|incorrect|mistake|change|unsure|instead|either|or|not right|isn['’]t right)\b/i.test(value)) delete patch[target];
      // An explicitly supplied street and city are a single edit. Never
      // attach a new street to the old city after an ambiguous city change.
      if (target === 'streetAddress' && patch.streetAddress) {
        patch.city = intakeDetails(value).city;
        if (!patch.city && /\s+in\s+|,\s+(?!apt\.? |apartment |unit |suite |#)/i.test(value)) delete patch.streetAddress;
      }
      if (!patch[target]) {
        if (!row.fields[target]) {
          // Nothing was disputed yet. Never skip the work or safety step.
          output = row.pending ? {...row.pending,text:retryQuestion(row.pending)} : {field:'requestType',text:Q.requestType};
          reason = 'correction_clarification';
        } else if (row.disputedFields?.includes(target) && row.pending?.field === target) {
          boundedRecovery(target);
        } else {
          dispute(row,target);
          output = withPreface({field:target,text:Q[target]}, 'Sorry, I missed that correction.');
          reason = 'correction_clarification';
        }
        return;
      }
      resolveDispute(row,target);
      row.fields[target] = patch[target];
      if (target === 'streetAddress' && patch.city) {
        resolveDispute(row,'city');
        row.fields.city = patch.city;
      }
      if (target === 'name') row.correctedName = true;
      decisionRule = 'caller_correction_saved';
    }

    async function finish() {
      if (/\bceiling fan\b/i.test(row.fields.jobDetails || '')) row.fixtureFlow = {
        fixture: 'ceiling fan', intent: row.fields.requestType || null, jobDuty: row.fields.requestType || null,
        symptom: row.fields.jobDetails.match(/isn['’]t working|is not working|not working|doesn['’]t work|no power|broken/i)?.[0] || null,
        source: 'caller_work_description'};
      if (separatedExchange && reconcile && !readback?.citySpelling && check.reason === 'question_matched') check.reason = 'exchange_reconciled';
      const diagnostics = snapshotEvidence(row, evidenceBroker, h, check);
      row.revision++; row.operations.push(operation);
      // Deduplicate both the merged request and the original separate turns.
      if (separatedExchange && operation !== hash(words(h))) row.operations.push(hash(words(h)));
      for (const id of exchange?.replyHashes || []) if (!row.operations.includes(id)) row.operations.push(id);
      if (reconcile && output && !shouldSend && reason === 'bounded_clarification' &&
        ['preferredStartDate','bestCallbackTime'].includes(output.field)) output.text = output.text.split('?')[0] + '?';
      if (output && !shouldSend) row.pending = {...output, id: randomUUID(),
        ...(output.field === 'callbackNumber' && reconcile && context.controlledPolicy.directSafety === true ? {directCallback:true} : {}),
        at: reconcile ? Math.max(Date.now(), (evidenceBroker?.final?.timestamp ?? 0) + 1) : Date.now(), endCall};
      const changedFields = [...new Set([...Object.keys(before), ...Object.keys(row.fields)])].filter(k => hash([Object.hasOwn(before,k),before[k]]) !== hash([Object.hasOwn(row.fields,k),row.fields[k]]));
      if (callbackBefore !== (row.callbackConfirmed === true)) changedFields.push('callbackNumberConfirmed');
      const stepBefore = field || 'requestType', stepAfter = shouldSend ? 'submission' : output?.field || stepBefore;
      const decision = {version:1, diagnostics, rulesVersion:rulesVersion(row), policyVersion:context.controlledPolicy.version,
        policySha256:hash(context.controlledPolicy), backendRelease:/^[a-f0-9]{40}$/.test(env.RENDER_GIT_COMMIT||'')?env.RENDER_GIT_COMMIT:null,
        revision:row.revision, stepBefore, stepAfter, ...(evidence ? {questionEvidence:evidence} : {}),
        outcome:endCall?'stopped':stepBefore===stepAfter?'stayed':'advanced',
        rule:reason!=='next_missing_fact'?reason:decisionRule||(before.requestType!==row.fields.requestType&&row.fields.requestType?'work_intent_identified':changedFields.length?'answer_saved':'next_missing_fact'),
        inputHash:hash(text),fieldsSha256:hash(row.fields),callbackNumberConfirmed:row.callbackConfirmed===true,
        changedFields, clarificationCount:row.attempts[field]||0, recordedAt:new Date().toISOString()};
      row.audit.push({input: text, before, fields: structuredClone(row.fields), revision: row.revision, reason,
        expectedText: output?.text || null, confidence: 'not_measured', permissionProof: shouldSend ? 'provider_history_and_stop' : null, decision});
      const freshContext = await readContext(call); assertContext(freshContext, call, env);
      if (authority(freshContext, call) !== row.scope) throw fail('controlled_authority_changed');
      if (saved) await tx.runtimeStore.update({where: {key}, data: {data: row}}); else await tx.runtimeStore.create({data: {key, data: row}});
      return {text: output?.text || '', endCall, shouldSend, row, reason};
    }
  };
  let result = await locked(prisma, call.id, tx => applyTurn(tx));
  // Wait outside the transaction. A prompt change fences an old response.
  while (result.waitForPrompt) {
    const retryId = result.waitForPrompt;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, Math.max(0, end - performance.now()))));
    result = await locked(prisma, call.id, tx => applyTurn(tx, retryId));
  }
  // Throw outside the transaction so the retry boundary survives.
  if (result.rejected) throw result.rejected;
  const message = {call, timestamp: broker?.final?.timestamp ?? body.timestamp ?? Date.now(), artifact: {messages: h}, toolCallList: [{}]};
  // Keep the model's original input alongside the live exchange in the audit.
  if (separatedExchange) message.messages = incoming;
  if (result.shouldSend) {
    const toolCall = {id: 'controlled-' + hash([call.id, result.row.revision]).slice(0, 40), name: context.controlledSummaryToolName, parameters: {}};
    const receipt = await send({message, toolCall});
    result.receipt = receipt;
    result.text = receipt?.complete === true ? 'The request was saved and both texts were submitted. Carrier delivery is checked separately. Thank you for calling. Goodbye.'
      : receipt?.actionAttempted ? 'I could not confirm the complete notification outcome. The request needs checking; I will not send it again. Goodbye.'
        : 'I could not submit the request. No text submission was confirmed. Please contact the business directly. Goodbye.';
    result.endCall = true;
    result.text = result.text.replace(/(?:Thank you for calling\.\s*)?Goodbye\.$/i, '').trim() + ' ' + policy.CLOSING;
    await locked(prisma, call.id, async tx => {
      const key = keyFor(call.id), latestRow = (await tx.runtimeStore.findUnique({where: {key}})).data;
      if (latestRow.scope !== result.row.scope || latestRow.phase !== 'sending' || latestRow.revision !== result.row.revision) throw fail('controlled_receipt_scope_changed');
      // A late warning can arrive during dispatch. Give safety guidance
      // first and keep the real receipt, even when a send already occurred.
      const events = (await tx.runtimeStore.findUnique({where:{key:eventKey(call.id)}}))?.data;
      if (events?.scope === latestRow.scope && events.expiresAt > Date.now() && events.hazardKind) {
        result.text = safetyReply(events.hazardKind) + ' ' + policy.CLOSING;
        latestRow.closingHazard = events.hazardKind;
      }
      latestRow.phase = 'closed'; latestRow.receipt = receipt; latestRow.pending = {field: 'closed', text: result.text, endCall: true, at: Date.now()};
      await tx.runtimeStore.update({where: {key}, data: {data: latestRow}});
    });
  }
  return {...result, message, context};
}
function completion(result, stream = false) {
  const id = 'chatcmpl-controlled-' + (result.row?.pending?.id || randomUUID());
  // Native endCall speaks its blocking request-start goodbye before hangup.
  // Keep that goodbye out of model content so it is heard exactly once.
  const content = result.endCall ? (result.text || '').replace(new RegExp(policy.CLOSING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), '').trim() : result.text || '';
  const tool_calls = result.endCall ? [{id: 'end-' + randomUUID(), type: 'function', function: {name: 'endCall', arguments: '{}'}}] : undefined;
  if (!stream) return {id, object: 'chat.completion', choices: [{index: 0, message: {role: 'assistant', content, ...(tool_calls ? {tool_calls} : {})}, finish_reason: tool_calls ? 'tool_calls' : 'stop'}]};
  const packet = (delta, finish_reason = null) => 'data: ' + JSON.stringify({id, object: 'chat.completion.chunk', choices: [{index: 0, delta, finish_reason}]}) + '\n\n';
  return packet({role: 'assistant', content}) + (tool_calls ? packet({tool_calls: tool_calls.map((t, index) => ({index, ...t}))}) : '') + packet({}, tool_calls ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n';
}
async function cleanupExpired({prisma,now=Date.now()}) {
  if (!prisma?.runtimeStore?.findMany || !prisma.runtimeStore.deleteMany) return 0;
  let count = 0;
  for (const prefix of ['controlled-call:v1:', 'controlled-events:v1:']) {
    const rows = await prisma.runtimeStore.findMany({where:{key:{startsWith:prefix},data:{path:['expiresAt'],lte:now}},select:{key:true},take:100});
    const keys = rows.map(r=>r.key).filter(k=>k.startsWith(prefix));
    if (keys.length) count += (await prisma.runtimeStore.deleteMany({where:{key:{in:keys},data:{path:['expiresAt'],lte:now}}})).count;
  }
  return count;
}
async function notificationResultFor({prisma,call,businessId}) {
  const row = (await prisma.runtimeStore.findUnique({where:{key:keyFor(call.id)}}))?.data;
  if (!row || row.version !== 1 || row.businessId !== businessId || row.binding !== binding(call) || row.expiresAt < Date.now()
    || !row.prepared || !row.summaryToolName) return null;
  return {name:row.summaryToolName, toolCallId:'controlled-'+hash([call.id,row.revision]).slice(0,40), source:'controlled_runtime',
    ...require('./callNotificationEvidence').parseToolResult(row.receipt || {status:'unknown',requiresReconciliation:true})};
}
module.exports = {keyFor, eventKey, authority, observe, history, work, extract, prices, money, run, hasSession, preparedArguments, completion, cleanupExpired, notificationResultFor,rejectionEvidence};
