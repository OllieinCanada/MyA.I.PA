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
const {sameSpokenQuestion} = require('./spokenQuestionMatch');
const turnEvidence = require('./controlledTurnEvidence');
const keyFor = id => 'controlled-call:v1:' + hash(id);
const eventKey = id => 'controlled-events:v1:' + hash(id);
const binding = call => hash([call.id, call.assistantId, call.phoneNumberId, call.customer?.number]);
const fail = code => Object.assign(new Error(code), {code});
// Only this module can associate a verified runtime rejection with an Error.
// Provider/model fields and arbitrary exceptions cannot forge audit authority.
const rejectedTurns = new WeakMap();
function rejectedTurn(code, {context, call, history, timestamp, row}) {
  const error=fail(code),revision=Number.isSafeInteger(row?.revision)?row.revision:null;
  const rejection={version:1,code,stage:'before_intake_write',revision,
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
const NO = text => /^(?:no(?:[, ]+(?:thanks|thank you))?|nope|not now|do not|don't|cancel|stop)[.!\s]*$/i.test(text);
const UNKNOWN = text => /^(?:hi|hello|hey|yes|yeah|okay|ok|wait|hold on|um|uh|what|not sure|i don['’]?t know)[.!?\s]*$/i.test(text);
const DECLINE = text => /^(?:no(?: preference)?|anytime|any time|whenever|not sure|i don['’]?t know|skip(?: it)?)[.!\s]*$/i.test(text);
const SAY = value => String(value || '').replace(/[?\r\n\t]/g, ' ').replace(/\b(?:callbackNumber|nextField|preferredStartDate|bestCallbackTime|pricingDiscussed)\b/g, '').replace(/\s+/g, ' ').trim().slice(0, 150);
const Q = Object.freeze({requestType: 'What work would you like done?', jobDetails: 'What would you like done to the ceiling fan?',
  name: 'What is your name?', streetAddress: 'What is the street address for the work?', city: 'Which city is that in?',
  callbackNumber: 'Can the team call you back on this number?', preferredStartDate: 'When would you prefer the work to start?',
  bestCallbackTime: 'When would you prefer a callback?', safetyConcern: 'Is there an electrical safety concern right now?',
  pricingApproval: 'Would you like to continue with those prices?',
  additions: 'I have collected all the information we need. Is there anything else you would like to add?',
  additionText: 'What would you like me to add?', message: 'What message would you like me to pass on?'});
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
function corroborated(broker, h) {
  const pair = answerPair(h);
  return Boolean(pair.valid && (broker?.final?.text === h.at(-1)?.content
    || pair.answers.length === 2 && pair.answers.some(r => r.content === broker?.final?.text)));
}
const fresh = timestamp => Number.isSafeInteger(timestamp) && Date.now() - timestamp <= 60000 && timestamp <= Date.now() + 5000;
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
      if (!row.historyAt || message.timestamp >= row.historyAt) { row.history = h; row.historyAt = message.timestamp; }
    } else if (message.type.startsWith('transcript')) {
      if (message.role !== 'user' || typeof message.transcript !== 'string' || message.transcript.length > 1600) return {captured: false};
      event.text = message.transcript;
      if (!row.final || message.timestamp >= row.final.timestamp) row.final = {text: message.transcript, timestamp: message.timestamp};
    } else if (message.type === 'assistant.speechStarted') {
      if (typeof message.text !== 'string' || message.text.length > 5000 || !Number.isSafeInteger(message.turn)) return {captured: false};
      Object.assign(event, {text: message.text, turn: message.turn, source: message.source || 'unknown'});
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
  if (/\b(?:maybe|perhaps|don't want|do not want|not a repair|or)\b/.test(s)) return {};
  const fixture = /\bceiling fan\b/.test(s) || /\bceiling fan\b/i.test(current.jobDetails || '');
  const types = [['installation', /\binstall(?:ed|ation|ing)?\b/], ['repair', /\b(?:fix(?:ed|ing)?|repair(?:ed|ing)?|broken|not working|isn't working|doesn't work|no power)\b/],
    ['maintenance', /\bmaintenance\b/], ['service', /\bservic(?:e|ed|ing)\b/], ['message', /^(?:i (?:want|need|would like) to )?(?:leave|take) (?:a )?message\b/]].filter(([, re]) => re.test(s));
  const result = types.length === 1 ? {requestType: types[0][0]} : {};
  if (fixture) result.jobDetails = /ceiling fan/i.test(text) ? text : 'Ceiling fan: ' + text;
  else if (types.length === 1 && types[0][0] !== 'message'
    && s.replace(/\b(?:i|we|my|our|a|an|the|need|want|please|to|have|it|fix(?:ed|ing)?|repair(?:ed|ing)?|install(?:ed|ation|ing)?|maintenance|service|is|not|working|broken)\b/g, '').replace(/[^a-z]/g, '')) result.jobDetails = text;
  return result;
}
function extract(text, field, fields) {
  const patch = {}, name = text.match(/\bmy name is ([\p{L}][\p{L} ’'-]{0,65})(?=[,.]|$)/iu);
  if (name) patch.name = name[1].trim();
  const location = text.match(/\bat (\d[\p{L}\d .’'#-]{2,100}?)\s+in\s+([\p{L}][\p{L} .’'-]{1,65})(?=[,!?]|$)/iu);
  if (location) { patch.streetAddress = location[1].trim(); patch.city = location[2].trim(); }
  const callback = text.match(/\b(?:call me|call back|callback) (?:at |after |around |before |sometime )?([^,;.!?]{1,100})/i);
  if (callback && !/\bnumber\b/i.test(callback[1])) patch.bestCallbackTime = callback[0].trim();
  const start = text.match(/\b(?:work|job) (?:to )?start ([^,;.!?]{1,100})/i);
  if (start) patch.preferredStartDate = start[1].trim();
  if (!fields.requestType || ['requestType', 'jobDetails'].includes(field)) Object.assign(patch, work(text, fields));
  if (['preferredStartDate', 'bestCallbackTime'].includes(field) && DECLINE(text)) return {...patch, [field]: 'Not provided'};
  if (UNKNOWN(text) || NO(text)) return patch;
  if (field === 'jobDetails' && !patch.jobDetails && !text.includes('?')) patch.jobDetails = text;
  if (field === 'name' && /^[\p{L}][\p{L} ’'.-]{0,79}$/u.test(text)) patch.name = text;
  if (field === 'streetAddress' && /^\d[\p{L}\d .,'’#-]{2,119}$/u.test(text)) patch.streetAddress = text;
  if (field === 'city' && /^[\p{L}][\p{L} ’'.-]{0,79}$/u.test(text) && !/\b(?:don't|not sure|maybe|actually)\b/i.test(text)) patch.city = text;
  if (['preferredStartDate', 'bestCallbackTime'].includes(field) && !text.includes('?')) patch[field] = DECLINE(text) ? 'Not provided' : text;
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
function prices(pricing, requestType) {
  if (requestType === 'message') return '';
  if (['installation', 'quote'].includes(requestType)) return pricing.installationFreeEstimate ? 'The team offers a free installation quote.' : 'The team will confirm the installation price.';
  if (!pricing.valid) throw fail('controlled_price_unproven');
  return [pricing.includeVisitFee ? 'The minimum service visit is ' + money(pricing.repairVisitFee) + '.' : '',
    pricing.includeHourlyRate ? 'Labour is ' + money(pricing.repairHourlyRate) + ' per hour.' : '',
    pricing.includePartsExtra ? 'Parts are extra.' : '',
    pricing.includeAssessment ? 'The technician will assess the work and confirm the final price before starting.' : ''].filter(Boolean).join(' ');
}
function next(row, context) {
  const f = row.fields;
  if (!f.requestType) return {field: 'requestType', text: /ceiling fan/i.test(f.jobDetails || '') ? Q.jobDetails : Q.requestType};
  if (f.requestType !== 'message' && !f.jobDetails) return {field: 'jobDetails', text: 'What needs work?'};
  if (f.requestType !== 'message' && !f.safetyConcern) return {field: 'safetyConcern', text: Q.safetyConcern};
  if (!row.pricingDone && f.requestType !== 'message') {
    const line = prices(context.controlledPolicy.pricing, f.requestType);
    if (!['installation', 'quote'].includes(f.requestType) && line) return {field: 'pricingApproval', text: line + ' Would you like to continue?'};
    row.pricingDone = true; f.pricingDiscussed = false;
    const following = next(row, context); return {...following, text: [line, following.text].filter(Boolean).join(' ')};
  }
  if (f.requestType === 'message') f.pricingDiscussed = false;
  for (const field of ['name', ...(f.requestType === 'message' ? ['message'] : ['streetAddress', 'city']), 'callbackNumber',
    ...(f.requestType === 'message' ? [] : ['preferredStartDate']), 'bestCallbackTime']) {
    if (field === 'callbackNumber' ? !row.callbackConfirmed : !f[field]) return {field, text: Q[field]};
  }
  if (!row.additionsDone) return {field: 'additions', text: Q.additions};
  const summary = f.requestType === 'message' ? 'Your message is ' + SAY(f.message) + '.'
    : 'Your ' + (/ceiling fan/i.test(f.jobDetails) ? 'ceiling fan ' + f.requestType : SAY(f.jobDetails))
      + ' request is at ' + SAY(f.streetAddress) + ' in ' + SAY(f.city) + '. Your preferred start is ' + SAY(f.preferredStartDate) + '.';
  return {field: 'permission', text: summary + ' Your callback preference is ' + SAY(f.bestCallbackTime) + '. ' + TEXT_QUESTIONS[0]};
}
function permissionProof(row, broker, h) {
  if (!broker || broker.clipped || !row.pending || row.pending.field !== 'permission') return false;
  const pair = answerPair(h), q = pair.question, answer = pair.answers[0], events = broker.events.filter(e => e.timestamp >= row.pending.at);
  const speech = events.findLast(e => e.type === 'assistant.speechStarted' && sameSpokenQuestion(e.text, row.pending.text));
  const stop = speech && events.find(e => e.type === 'speech-update' && e.role === 'assistant' && e.status === 'stopped' && e.turn === speech.turn && e.timestamp >= speech.timestamp);
  return Boolean(pair.valid && pair.answers.every(r=>YES(r.content)) && q?.role === 'assistant' && sameSpokenQuestion(q.content, row.pending.text) && answer?.role === 'user'
    && [q.time, q.endTime, answer.time, answer.endTime].every(Number.isFinite) && q.time < q.endTime
    && q.endTime <= answer.time && answer.time < answer.endTime && speech && stop
    && !events.some(e => ['user-interrupted', 'provider.failed'].includes(e.type)));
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
async function run({prisma, authenticated, body, readContext, send, env = process.env, waitMs = 1200}) {
  if (authenticated !== true || !body || body.timestamp != null && !fresh(body.timestamp)) throw fail('controlled_auth_or_timestamp_required');
  const call = body.call, context = await readContext(call); assertContext(context, call, env);
  const incoming = history(body.messages), latest = incoming.at(-1);
  if (latest?.role !== 'user' || !latest.content.trim() || latest.content.length > 1600) throw fail('controlled_final_answer_required');
  let broker;
  const end = Date.now() + waitMs;
  do {
    broker = (await prisma.runtimeStore.findUnique({where: {key: eventKey(call.id)}}))?.data;
    const candidate = broker?.history && hash(words(broker.history)) === hash(words(incoming)) ? broker.history : incoming;
    const permissionCandidate=broker?.history?.findLast(r=>r.role==='assistant')?.content;
    const row=(await prisma.runtimeStore.findUnique({where:{key:keyFor(call.id)}}))?.data;
    const mayJoin=row?.phase!=='sending'&&row?.phase!=='closed'&&row?.pending?.field!=='permission'
      &&!TEXT_QUESTIONS.some(q=>permissionCandidate?.includes(q));
    if (broker?.scope === authority(context, call) && (corroborated(broker,candidate)||mayJoin&&turnEvidence.fragmentsCorroborate(broker,candidate)) && fresh(broker.final.timestamp)) break;
    if (Date.now() >= end) {
      const scoped=row?.scope===authority(context,call)&&row.expiresAt>=Date.now()?row:null;
      throw rejectedTurn('controlled_final_transcript_pending', {context,call,history:broker?.scope===authority(context,call)&&broker.history&&hash(words(broker.history))===hash(words(incoming))?broker.history:incoming,timestamp:body.timestamp,row:scoped});
    }
    await new Promise(resolve => setTimeout(resolve, 30));
  } while (true);
  const h = broker.history && hash(words(broker.history)) === hash(words(incoming)) ? broker.history : incoming;
  const operation = hash(words(h));
  const result = await locked(prisma, call.id, async tx => {
    const key = keyFor(call.id), saved = await tx.runtimeStore.findUnique({where: {key}});
    let row = saved?.data || {version: 1, scope: authority(context, call), binding: binding(call), businessId: context.businessId, summaryToolName: context.controlledSummaryToolName,
      revision: 0, expiresAt: Date.now() + 2 * 3600000, fields: {}, operations: [], attempts: {}, audit: [], phase: 'intake'};
    if (row.scope !== authority(context, call) || row.expiresAt < Date.now()) throw fail('controlled_scope_changed');
    if (row.operations.includes(operation)) return {duplicate: true, text: '', row};
    if (row.phase === 'sending') throw rejectedTurn('controlled_submission_requires_inspection',{context,call,history:h,timestamp:broker.final.timestamp,row});
    if (row.phase === 'closed') return {duplicate: true, text: '', row};
    if (row.revision >= 80) throw rejectedTurn('controlled_turn_limit',{context,call,history:h,timestamp:broker.final.timestamp,row});
    const proof=turnEvidence.anchor(h),last=row.lastTurn;
    const refinement=proof&&last?.version===1&&last.id===proof.id&&proof.answerEndAt>=last.answerEndAt
      &&turnEvidence.extendsAnswer(last.input,latest.content)&&last.field!=='permission'&&last.refinements<8
      &&(sameSpokenQuestion(last.question,answerPair(h).question?.content)||last.field==='requestType'&&turnEvidence.extendsAnswer(last.question,answerPair(h).question?.content));
    if (row.pending && !refinement&&!sameSpokenQuestion(answerPair(h).question?.content, row.pending.text)) throw rejectedTurn('controlled_answer_question_mismatch',{context,call,history:h,timestamp:broker.final.timestamp,row});
    const before = structuredClone(row.fields), callbackBefore = row.callbackConfirmed === true, pendingBefore=row.pending;
    const restoreKeys=['fields','callbackConfirmed','pricingDone','additionsDone','attempts','fixtureFlow','unresolvedField'];
    const snapshot=refinement?last.before:Object.fromEntries(restoreKeys.filter(k=>row[k]!==undefined).map(k=>[k,structuredClone(row[k])]));
    if(refinement)for(const k of restoreKeys){if(Object.hasOwn(snapshot,k))row[k]=structuredClone(snapshot[k]);else delete row[k];}
    const text = latest.content.trim(), field = refinement?last.field:row.pending?.field;
    let output, shouldSend = false, endCall = false, reason = 'next_missing_fact', decisionRule = null;
    const close = (sentence, why) => { output = {field: 'closed', text: sentence.replace(/(?:Thank you for calling\.\s*)?Goodbye\.$/i, '').trim() + ' ' + policy.CLOSING}; reason = why; row.phase = 'closed'; endCall = true; };
    if (/\b(?:do not|don't|stop|not comfortable with).{0,35}\b(?:record|recording|recorded)\b/i.test(text)) close('I understand. I will end the call without collecting any more details. Goodbye.', 'recording_objection');
    else if (/\b(?:smoke|sparking|fire|electric shock|burning smell)\b/i.test(text.replace(/\bno (?:smoke|sparking|fire|burning smell)\b/ig, '')) || field === 'safetyConcern' && YES(text)) {
      row.fields.safetyConcern = 'reported_hazard'; close('Move away from the electrical hazard. If anyone is in immediate danger, call 911. Do not touch damaged or energized equipment. No technician has been dispatched.', 'safety_stop');
    } else if (/^(?:cancel|stop|never mind|do not send|don't send)[.!\s]*$/i.test(text)) close('I have stopped the request. No new texts have been sent. Goodbye.', 'caller_cancelled');
    else {
      const correction = text.match(/^(?:actually[, ]+|change (?:the )?)(city|name|street address|callback (?:time|preference)|work start(?: date)?) (?:is |to )?(.+)$/i);
      const workCorrection = /\b(?:actually|instead|i meant|change the work)\b/i.test(text) ? work(text, row.fields) : {};
      if (workCorrection.requestType) {
        decisionRule = 'work_correction_saved';
        Object.assign(row.fields, workCorrection); row.prepared = null; row.pricingDone = false; delete row.fields.pricingDiscussed;
      } else if (correction) {
        decisionRule = 'caller_correction_saved';
        const target = {city: 'city', name: 'name', 'street address': 'streetAddress', 'callback time': 'bestCallbackTime', 'callback preference': 'bestCallbackTime', 'work start': 'preferredStartDate', 'work start date': 'preferredStartDate'}[correction[1].toLowerCase()];
        const patch = extract(correction[2], target, row.fields);
        if (!patch[target]) throw fail('controlled_correction_unclear');
        Object.assign(row.fields, patch); row.prepared = null;
      } else if (field === 'permission') {
        if (NO(text)) close('I will not submit or send those texts. Goodbye.', 'text_permission_declined');
        else if (YES(text) && permissionProof(row, broker, h)) {
          row.phase = 'sending'; shouldSend = true; reason = 'fresh_permission';
          row.prepared = {args: {...row.fields, businessName: context.businessName, workDetailsConfirmed: true,
            preferredStartDate: row.fields.preferredStartDate || 'Not provided'}, historyHash: hash(words(h)), at: Date.now()};
          require('./confirmedCallRequest').requestFields(row.prepared.args, context, call);
        } else {
          const attempts = row.attempts.permission || 0; row.attempts.permission = attempts + 1;
          if (attempts) close('I could not confirm permission to submit. Nothing new has been sent. Please contact the business directly. Goodbye.', 'permission_unconfirmed');
          else { output = {field: 'permission', text: row.pending.text}; reason = 'permission_completion_unproven'; }
        }
      } else if (field === 'pricingApproval') {
        if (YES(text)) { row.pricingDone = true; row.fields.pricingDiscussed = true; decisionRule = 'pricing_accepted'; }
        else if (NO(text)) close('I understand. I will stop here without submitting a request. Goodbye.', 'pricing_declined');
      } else if (field === 'callbackNumber') {
        if (YES(text) || /^(?:of course|course|(?:you can |please )?use this number)[.!\s]*$/i.test(text)) {row.callbackConfirmed = true; decisionRule = 'callback_assent_accepted';}
        else if (NO(text)) close('I cannot confirm a callback on this number. Please contact the business directly. No texts have been sent. Goodbye.', 'callback_declined');
      } else if (field === 'safetyConcern' && NO(text)) {row.fields.safetyConcern = 'none'; decisionRule = 'safety_answer_accepted';}
      else if (field === 'additions') {
        if (NO(text)) {row.additionsDone = true; decisionRule = 'no_additions';}
        else if (YES(text)) {output = {field: 'additionText', text: Q.additionText}; decisionRule = 'more_details_requested';}
        else { Object.assign(row.fields, extract(text, 'additionText', row.fields)); row.additionsDone = true; decisionRule = 'addition_saved'; }
      } else { Object.assign(row.fields, extract(text, field, row.fields)); if (field === 'additionText') row.additionsDone = true; }
      if (!output && !shouldSend) output = next(row, context);
      if (!shouldSend && output && output.field === field && hash(before) === hash(row.fields) && !['permission', 'additionText'].includes(field)) {
        const attempts = row.attempts[field] || 0; row.attempts[field] = attempts + 1;
        if (attempts) {row.unresolvedField = field; close('I cannot confirm that answer. I have kept the earlier details, but have not submitted the request. Please contact the business directly. Goodbye.', 'clarification_limit');}
        else { output = {field, text: field === 'city' ? 'Please tell me the city or town for the work.' : 'Please clarify your answer. ' + Q[field]}; reason = 'bounded_clarification'; }
      }
      if (!shouldSend && output && row.phase !== 'closed' && before.requestType !== row.fields.requestType && /ceiling fan/i.test(row.fields.jobDetails || '') && FAN_ACK[row.fields.requestType]) output.text = FAN_ACK[row.fields.requestType] + ' ' + output.text;
    }
    if (/\bceiling fan\b/i.test(row.fields.jobDetails || '')) row.fixtureFlow = {
      fixture: 'ceiling fan', intent: row.fields.requestType || null, jobDuty: row.fields.requestType || null,
      symptom: row.fields.jobDetails.match(/isn['’]t working|is not working|not working|doesn['’]t work|no power|broken/i)?.[0] || null,
      source: 'caller_work_description'};
    row.revision++; row.operations.push(operation);
    if (output && !shouldSend) row.pending = {...output, id: randomUUID(), at: Date.now(), endCall};
    const changedFields = [...new Set([...Object.keys(before), ...Object.keys(row.fields)])].filter(k => hash([Object.hasOwn(before,k),before[k]]) !== hash([Object.hasOwn(row.fields,k),row.fields[k]]));
    if (callbackBefore !== (row.callbackConfirmed === true)) changedFields.push('callbackNumberConfirmed');
    const stepBefore = field || 'requestType', stepAfter = shouldSend ? 'submission' : output?.field || stepBefore;
    const decision = {version:1, rulesVersion:'controlled-intake-v1', policyVersion:context.controlledPolicy.version,
      policySha256:hash(context.controlledPolicy), backendRelease:/^[a-f0-9]{40}$/.test(env.RENDER_GIT_COMMIT||'')?env.RENDER_GIT_COMMIT:null,
      revision:row.revision, stepBefore, stepAfter,
      outcome:endCall?'stopped':stepBefore===stepAfter?'stayed':'advanced',
      rule:refinement&&reason==='next_missing_fact'?'answer_refined':reason!=='next_missing_fact'?reason:decisionRule||(before.requestType!==row.fields.requestType&&row.fields.requestType?'work_intent_identified':changedFields.length?'answer_saved':'next_missing_fact'),
      ...(proof?{turn:{version:1,...proof,refinesRevision:refinement?last.revision:null}}:{}),
      inputHash:hash(text),fieldsSha256:hash(row.fields),callbackNumberConfirmed:row.callbackConfirmed===true,
      changedFields, clarificationCount:row.attempts[field]||0, recordedAt:new Date().toISOString()};
    row.audit.push({input: text, before, fields: structuredClone(row.fields), revision: row.revision, reason,
      expectedText: output?.text || null, confidence: 'not_measured', permissionProof: shouldSend ? 'provider_history_and_stop' : null, decision});
    if(proof&&!shouldSend&&row.phase==='intake')row.lastTurn={version:1,...proof,input:text,question:answerPair(h).question?.content||null,field:field||'requestType',before:snapshot,revision:row.revision,refinements:refinement?last.refinements+1:0};
    // A final version can update the draft after the next question started.
    // Keep that already-spoken pending question instead of asking it twice.
    const alreadySpoken=refinement&&pendingBefore&&output?.field===pendingBefore.field&&!['permission','closed'].includes(output.field)
      &&!broker.events.some(e=>e.type==='user-interrupted'&&e.timestamp>=pendingBefore.at)
      &&broker.events.some(e=>e.type==='assistant.speechStarted'&&e.timestamp>=pendingBefore.at&&sameSpokenQuestion(e.text,pendingBefore.text));
    if(alreadySpoken)row.pending=pendingBefore;
    const freshContext = await readContext(call); assertContext(freshContext, call, env);
    if (authority(freshContext, call) !== row.scope) throw fail('controlled_authority_changed');
    if (saved) await tx.runtimeStore.update({where: {key}, data: {data: row}}); else await tx.runtimeStore.create({data: {key, data: row}});
    return {text: alreadySpoken?'':output?.text || '',plannedQuestion:alreadySpoken?pendingBefore.text:output?.text, endCall, shouldSend, row, reason};
  });
  const message = {call, timestamp: broker.final.timestamp, artifact: {messages: h}, toolCallList: [{}]};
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
      latestRow.phase = 'closed'; latestRow.receipt = receipt; latestRow.pending = {field: 'closed', text: result.text, endCall: true, at: Date.now()};
      await tx.runtimeStore.update({where: {key}, data: {data: latestRow}});
    });
  }
  return {...result, message, context};
}
async function recoverPending({error,prisma,readContext,env=process.env}){
  const trace=rejectionEvidence(error);
  if(trace?.rejection.code!=='controlled_final_transcript_pending')return null;
  const call=trace.message.call,context=await readContext(call);assertContext(context,call,env);
  if(authority(context,call)!==authority(trace.context,call))throw fail('controlled_authority_changed');
  const recovered=await locked(prisma,call.id,async tx=>{
    const key=eventKey(call.id),saved=await tx.runtimeStore.findUnique({where:{key}});
    const broker=saved?.data||{scope:authority(context,call),expiresAt:Date.now()+2*3600000,events:[],clipped:false};
    if(broker.scope!==authority(context,call)||broker.expiresAt<Date.now())throw fail('controlled_event_scope_changed');
    const id=hash(words(trace.message.artifact.messages)),waits=broker.deferred||{};
    const attempts=Math.min((waits[id]||0)+1,3);broker.deferred={...Object.fromEntries(Object.entries(waits).slice(-19)),[id]:attempts};
    if(saved)await tx.runtimeStore.update({where:{key},data:{data:broker}});else await tx.runtimeStore.create({data:{key,data:broker}});
    const endCall=attempts>=3;
    return {text:endCall?'I could not confirm your complete answer. Please contact the business directly. '+policy.CLOSING:'',endCall,row:null,attempts};
  });
  trace.rejection={...trace.rejection,httpStatus:200,outcome:recovered.endCall?'stopped_waiting':'waiting',dispatchInvoked:false};
  trace.message.toolCallList[0].id+='-wait-'+recovered.attempts;
  return recovered;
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
module.exports = {keyFor, eventKey, authority, observe, history, work, extract, prices, money, run, hasSession, preparedArguments, completion, cleanupExpired, notificationResultFor,rejectionEvidence,recoverPending};
