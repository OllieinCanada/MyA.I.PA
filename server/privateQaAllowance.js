'use strict';

const {createHash} = require('node:crypto');
const {setupError} = require('./voiceCallReliability');
const digest = text => createHash('sha256').update(text).digest('hex');
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_CALLS_PER_DAY = 30;
const day = new Intl.DateTimeFormat('en-CA', {
  timeZone: require('./trialCalendarPolicy').TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
});
const MAX_SECONDS = 300;

// Reviewed pins for one internal trial only. Never select via a signup flag,
// a display name, caller ID alone or the post-call reporting classifier.
const ACCOUNT = '9fbb66107038ba2ab1559ce385b49b76c8794e0c409e2d8062c37df02eaaa7c2';
const ROUTES = new Set([
  '4707fa4db9061d0029436aacc1a572379452402e0da0e6f95af8130290b9edc0',
  '186b502e23293e301acb1f394afbccc0a01e96e18ad21870a8350b1e05700d55',
]);
function isPrivateAccount(key) {
  return digest(key) === ACCOUNT;
}

function matchesRoute({authenticated, call, callId, config}, pins = ROUTES) {
  // Historical QA entries remain excluded, but all new live calls share one production budget.
  if (mondayLine(config) && config.assistantId === LIVE_ID) return false;
  if (authenticated !== true || config.status !== 'active' || call?.type !== 'inboundPhoneCall'
    || !UUID.test(callId) || call.id !== callId || (call.callId && call.callId !== callId)
    || call.forwardedFrom || call.transport?.forwardedFrom
    || (call.phoneNumberId || call.phoneNumber?.id) !== config.phoneNumberId
    || (call.phoneNumber?.id && call.phoneNumber.id !== config.phoneNumberId)
    || (call.phoneNumber?.number && call.phoneNumber.number !== config.phoneNumber)
    || (call.assistantId && call.assistantId !== config.assistantId)
    || (call.assistant?.id && call.assistant.id !== config.assistantId)) return false;
  const parts = [String(config.businessId), config.subscriptionId, config.signupAttemptId,
    config.assistantId, config.phoneNumberId, config.phoneNumber, call.customer?.number];
  if (!parts.every(s => typeof s === 'string' && s && !s.includes('|'))) return false;
  return pins.has(digest(['qa-v1', ...parts].join('|')));
}

// The same snapshot drives admission and trial reporting. Only IDs recorded
// during admission are excluded. Retain all prior usage and unlinked calls.
async function readUsage(db, key, businessId, start, end) {
  const rows = await db.$queryRaw`WITH ledger AS (
    SELECT (SELECT "data" FROM "RuntimeStore" WHERE "key" = ${key}) AS data
  ) SELECT ledger.data, usage.* FROM ledger CROSS JOIN LATERAL (
    SELECT COALESCE(SUM("durationSec"), 0)::text AS "usedSeconds", COUNT(*)::text AS "callCount"
    FROM "Call" WHERE "businessId" = ${Number(businessId)} AND "externalProvider" = 'vapi'
      AND "startedAt" >= ${start}::timestamp
      AND (${end}::timestamp IS NULL OR "startedAt" <= ${end}::timestamp)
      AND jsonb_exists(ledger.data->'privateQaCallIds', "externalId") IS NOT TRUE
  ) AS usage`;
  const row = rows[0];
  if (rows.length !== 1 || !/^\d+$/.test(row.usedSeconds) || !/^\d+$/.test(row.callCount))
    throw setupError('VOICE_TRIAL_USAGE_UNPROVEN');
  admissions(row.data ?? {});
  return rows;
}

// Keep every ID for replay protection and usage exclusion. Only the daily
// count renews. The original one-off ledger has no per-call times. Charge
// its at most six calls to the last ledger update until the first new grant.
function admissions(data) {
  const ids = data.privateQaCallIds === undefined ? [] : data.privateQaCallIds;
  const invalid = () => { throw setupError('VOICE_TRIAL_USAGE_UNPROVEN'); };
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
      !ids.every(id => typeof id === 'string' && UUID.test(id))) invalid();
  let times = data.privateQaAdmittedAt;
  if (times === undefined) {
    if (ids.length > 6) invalid();
    times = Object.fromEntries(ids.map(id => [id, Date.parse(data.updatedAt)]));
  }
  if (!times || typeof times !== 'object' || Array.isArray(times) ||
      Object.keys(times).length !== ids.length) invalid();
  const counts = new Map();
  for (const id of ids) {
    const at = times[id];
    if (!Number.isSafeInteger(at) || at <= 0 || at > 8640000000000000) invalid();
    const date = day.format(at);
    const count = (counts.get(date) || 0) + 1;
    if (count > MAX_CALLS_PER_DAY) invalid();
    counts.set(date, count);
  }
  return {times, counts};
}

// Called under the normal account lock. Each admitted call consumes one slot
// even if it ends early. Ending a call releases concurrency, never the slot.
function decide({eligible, callId, data, reservations, lifecycle, now, maxSeconds}) {
  const ids = data.privateQaCallIds || [];
  const block = reason => ({action:'block', reason, privateQa:true});
  const existing = reservations[callId];
  if (!eligible && !ids.includes(callId)) return null;
  if (!eligible || lifecycle.state !== 'trial' || !(lifecycle.startAt > 0 && lifecycle.startAt <= now && now < lifecycle.endAt)
    || !Number.isSafeInteger(maxSeconds) || maxSeconds < 15) return block('qa-route-unavailable');
  const allowanceSeconds = Math.min(MAX_SECONDS, maxSeconds);
  if (ids.includes(callId)) {
    if (existing?.allowanceSeconds !== allowanceSeconds) return block('qa-replay-closed');
    return {action:'allow-saved', allowanceSeconds, privateQa:true, duplicateReservation:true};
  }
  if (existing) return block('qa-in-progress');
  const {counts} = admissions(data);
  if (counts.get(day.format(now)) >= MAX_CALLS_PER_DAY) return block('qa-limit-reached');
  return {action:'allow-saved', allowanceSeconds, privateQa:true};
}

// Called only for a fresh grant, in the same transaction as the reservation.
function recordAdmission(data, callId, now) {
  const {times} = admissions(data);
  return {
    privateQaCallIds: [...(data.privateQaCallIds || []), callId],
    privateQaAdmittedAt: {...times, [callId]: now},
  };
}

function isDedicatedRoute(gate, phoneId, assistantId) {
  return gate?.status === 'active' && gate.businessId === 72
    && gate.phoneNumberId === phoneId && phoneId === '4a7c867a-be33-42e3-b176-48d58ffe914a'
    && gate.assistantId === assistantId && assistantId === '9d000b9f-fd6e-45e9-8629-54946daaf991';
}

// One-way transition out of the dedicated rehearsal. Never accept identities
// from a caller. A retry after publishing both aliases must prove the same route.
const LIVE_ID = '4a6af5b2-9f8a-4a9f-8809-660135442f6e';
function mondayLine(gate) {
  return gate?.status === 'active' && gate.businessId === 72
    && gate.phoneNumberId === '4a7c867a-be33-42e3-b176-48d58ffe914a' && gate.phoneNumber === '+13658327242';
}
// Fixed credit, never a balance increment. Reconciliation and retries cannot
// add time twice. The existing account pin binds the subscription and tenant.
function productionLimit(signup, businessId, key, baseSeconds) {
  if (businessId !== 72 || !module.exports.isPrivateAccount(key) || !signup.subscriptionId ||
      !mondayLine({status:'active', businessId:signup.businessId,
        phoneNumberId:signup.vapiPhoneNumberId, phoneNumber:signup.twilioPhoneNumber}) ||
      signup.vapiAssistantId !== LIVE_ID ||
      require('./trialUsagePolicy').getTrialLifecycle(signup).state !== 'trial') return baseSeconds;
  return baseSeconds + 60 * 60;
}
function mondayPaidCandidate(signup) {
  return signup.businessId === 72 && signup.vapiAssistantId === LIVE_ID
    && signup.vapiPhoneNumberId === '4a7c867a-be33-42e3-b176-48d58ffe914a'
    && require('./trialUsagePolicy').getTrialLifecycle(signup).state === 'paid';
}
function mondayRestore(gate, signup, currentId) {
  return mondayLine(gate) && [LIVE_ID,'9d000b9f-fd6e-45e9-8629-54946daaf991'].includes(gate.assistantId)
    && currentId === '9d000b9f-fd6e-45e9-8629-54946daaf991' && signup.businessId === gate.businessId
    && gate.signupAttemptId && signup.signupAttemptId === gate.signupAttemptId
    && gate.subscriptionId && signup.subscriptionId === gate.subscriptionId
    && signup.vapiPhoneNumberId === gate.phoneNumberId && signup.vapiAssistantId === LIVE_ID;
}
function mondayDisplayName(gate, name) {
  return mondayLine(gate) && gate.assistantId === LIVE_ID && name === 'Monday electrical services Tuesday too'
    ? 'Monday Electrical' : name;
}
// Only upgrade the reviewed historical prompt. Later edits must survive.
const previousMondayPrompt = '262ea672b5876d86a0010c0e157bd19c8ef9167f3c92d76311f4ae2f3b12f753';
const mondayPrompt = require('./mondayElectricalPrompt');
function mondayVoiceResponse(gate, response) {
  if (!mondayLine(gate) || gate.assistantId !== LIVE_ID ||
      (response.assistantId && response.assistantId !== LIVE_ID)) return response;
  const source = response.assistant || gate.assistantSnapshot;
  const model = source?.model;
  const tool = model?.tools?.[0];
  if (model?.provider !== 'openai' || model.model !== 'gpt-4o' ||
      model.tools?.length !== 1 || tool?.type !== 'function' ||
      tool.function?.name !== 'send_call_summaries_auto_7242_4290b698_v1' ||
      model.messages?.length !== 1 || model.messages[0]?.role !== 'system' ||
      typeof model.messages[0].content !== 'string' || response.assistantOverrides?.model) return response;
  const content = model.messages[0].content;
  if (digest(content) !== previousMondayPrompt && content !== mondayPrompt) return response;
  // Missing request-start permits Vapi to synthesize filler even if GPT stays silent.
  const messages = (tool.messages || []).filter(message => message.type !== 'request-start');
  const description = [tool.function.description,
    'After a correction, use a short corrected recap and ask the full permission question with every digit. If submission fails, never claim the request was noted, saved or sent. Never promise follow-up. After one failed clarification explain submission was unsuccessful and close.'].filter(Boolean).join(' ');
  const tools = [{...tool, function:{...tool.function,description}, messages:[...messages, {type:'request-start',content:'',blocking:false}]}];
  if (response.assistant) {
    return {...response, assistant:{...source,model:{...model,tools,messages:[{role:'system',content:mondayPrompt}]}}};
  }
  // Keep the saved assistant's live instructions. Override only the inline tool.
  return {...response,assistantOverrides:{...response.assistantOverrides,
    model:{provider:model.provider,model:model.model,tools}}};
}

function assertMondayAssistant(assistant) {
  const model = assistant?.model;
  if (assistant?.id !== LIVE_ID || model?.provider !== 'openai' || model.model !== 'gpt-4o'
    || assistant.server?.url !== 'https://api.myaipa.ca/api/webhooks/voice'
    || !assistant.serverMessages?.includes('tool-calls')
    || model.tools?.length !== 1 || model.tools[0].function?.name !== 'send_call_summaries_auto_7242_4290b698_v1'
    || model.toolRefs?.length || model.toolIds?.length !== 1 || model.toolIds[0] !== 'b0375da8-188c-44fd-90b3-c95877c6433a'
    || model.messages?.length !== 1 || model.messages[0].role !== 'system'
    || model.messages[0].content !== mondayPrompt
    || assistant.firstMessage !== 'Thanks for calling Monday Electrical. This call will be recorded for service quality and accurate follow-up. We handle residential electrical work. How can we help you today?') {
    throw new Error('MONDAY_LIVE_ASSISTANT_UNVERIFIED');
  }
}

module.exports = {mondayVoiceResponse, productionLimit, mondayPaidCandidate, mondayRestore, mondayDisplayName, assertMondayAssistant, isDedicatedRoute, isPrivateAccount, matchesRoute, readUsage, decide, recordAdmission};
