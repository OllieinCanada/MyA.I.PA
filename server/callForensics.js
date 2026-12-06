'use strict';
// Operator-only, exact-call inspection. No send, replay, sync or incident action.
const { parseToolResult } = require('./callNotificationEvidence');
const SID = /^(SM|MM)[a-f0-9]{32}$/i;
const TOOL = /^(?:send_call_summaries_|manage_testone_request$)/i;
const text = (v, max = 2000) => typeof v === 'string' ? v.slice(0, max) : '';
const fields = ['name','requestType','jobDetails','message','streetAddress','city','preferredStartDate',
  'bestCallbackTime','pricingDiscussed','workDetailsConfirmed','safetyConcern','urgency'];
function args(value) {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return { invalid: true }; } }
  if(value?.action&&['update','prepare','inspect'].includes(value.action))return {action:value.action,expectedRevision:Number.isSafeInteger(value.expectedRevision)?value.expectedRevision:null,fields:args(value.fields||{})};
  return Object.fromEntries(fields.filter(k => ['string','boolean'].includes(typeof value?.[k]))
    .map(k => [k, typeof value[k] === 'string' ? text(value[k]) : value[k]]));
}
function result(value) {
  let raw = value;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = {}; } }
  const parsed = parseToolResult(value);
  // Never return arbitrary provider errors, headers, credentials or assistant configuration.
  const out = { ...parsed };
  for(const k of ['ready','prepared','callbackNumberConfirmed'])if(typeof raw?.[k]==='boolean')out[k]=raw[k];
  if(Number.isSafeInteger(raw?.revision))out.revision=raw.revision;
  if(raw?.fields)out.fields=args(raw.fields);
  if(raw?.submissionArguments)out.submissionArguments=args(raw.submissionArguments);
  if(typeof raw?.nextField==='string')out.nextField=text(raw.nextField,80);
  for (const k of ['actionAttempted','needsClarification','needsIntakeDetails','requiresInspection',
    'requiresReconciliation','partialSuccess','draftStored','needsCustomerNumber']) if (typeof raw?.[k] === 'boolean') out[k] = raw[k];
  if (Array.isArray(raw?.missingFields)) out.missingFields = raw.missingFields.filter(k => fields.includes(k));
  if (raw?.requestCapture && typeof raw.requestCapture === 'object') {
    const capture = raw.requestCapture;
    out.requestCapture = { state: text(capture.state, 80),
      requestSaved: typeof capture.requestSaved === 'boolean' ? capture.requestSaved : null,
      leadSaved: typeof capture.leadSaved === 'boolean' ? capture.leadSaved : null,
      errorCode: /^[a-z0-9_-]{1,80}$/i.test(capture.errorCode || '') ? capture.errorCode : '' };
  }
  return out;
}
function conversation(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  const turns = [], tools = [], names = new Map();
  for (const [sourceIndex, row] of rows.slice(0, 1000).entries()) {
    for (const tool of (Array.isArray(row?.toolCalls) ? row.toolCalls : [])) {
      const name = tool?.function?.name || tool?.name;
      if (!TOOL.test(name || '')) continue;
      const id = text(tool.id, 180); names.set(id, name);
      tools.push({ id, name: text(name, 180), sourceIndex, arguments: args(tool.function?.arguments ?? tool.parameters) });
    }
  }
  for (const [sourceIndex, row] of rows.slice(0, 1000).entries()) {
    if (!row || typeof row !== 'object') continue;
    if (['bot','assistant','user'].includes(row.role)) {
      const content = row.message ?? row.content;
      if (typeof content === 'string') turns.push({ role: row.role, sourceIndex, content: text(content, 12000) });
    }
    if (['tool','tool_call_result'].includes(row.role)) {
      const id = text(row.toolCallId || row.tool_call_id, 180), name = row.name || names.get(id);
      // Results without a matched notification-tool identity are not evidence for this investigation.
      if (TOOL.test(name || '')) tools.push({ id, name: text(name, 180), sourceIndex, result: result(row.result ?? row.message ?? row.content) });
    }
  }
  return { turns, tools, truncated: rows.length > 1000 };
}
function summary(value) {
  const rows = Array.isArray(value?.results) ? value.results : [];
  return { results: rows.slice(0, 100).filter(r => TOOL.test(r?.name || ''))
    .map(r => ({ id: text(r.toolCallId, 180), name: text(r.name, 180), result: result(r) })), truncated: rows.length > 100 };
}
async function readTwilioMessage(id, { env = process.env, fetchImpl = fetch } = {}) {
  if (!SID.test(id || '') || !/^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID || '')) throw Error('MESSAGE_ACCESS_UNAVAILABLE');
  const username = env.TWILIO_API_KEY_SID || env.TWILIO_ACCOUNT_SID;
  const password = env.TWILIO_API_KEY_SID ? env.TWILIO_API_KEY_SECRET : env.TWILIO_AUTH_TOKEN;
  if (!password) throw Error('MESSAGE_ACCESS_UNAVAILABLE');
  const r = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages/${id}.json`, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64') } });
  if (!r.ok) throw Error('MESSAGE_ACCESS_UNAVAILABLE');
  return r.json();
}
async function findWindowMessages({ from, recipients, start, end, env, fetchImpl = fetch }) {
  if (!/^\+[1-9]\d{7,14}$/.test(from || '') || !Array.isArray(recipients)
    || !recipients.length || recipients.length > 2 || recipients.some(n => !/^\+[1-9]\d{7,14}$/.test(n || ''))
    || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 25 * 60000
    || !/^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID || '')) throw Error('MESSAGE_WINDOW_UNAVAILABLE');
  const user = env.TWILIO_API_KEY_SID || env.TWILIO_ACCOUNT_SID;
  const password = env.TWILIO_API_KEY_SID ? env.TWILIO_API_KEY_SECRET : env.TWILIO_AUTH_TOKEN;
  if (!password) throw Error('MESSAGE_WINDOW_UNAVAILABLE');
  const matches = new Map(); let truncated = false;
  for (const to of new Set(recipients)) {
    const url = new URL(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`);
    url.searchParams.set('From', from); url.searchParams.set('To', to); url.searchParams.set('PageSize', '100');
    url.searchParams.set('DateSent>=', new Date(start).toISOString().slice(0,10));
    const r = await fetchImpl(url.toString(), { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { authorization: 'Basic ' + Buffer.from(user + ':' + password).toString('base64') } });
    if (!r.ok) throw Error('MESSAGE_WINDOW_UNAVAILABLE');
    const p = await r.json();
    if (!Array.isArray(p.messages) || p.messages.length > 100) throw Error('MESSAGE_WINDOW_UNAVAILABLE');
    truncated ||= Boolean(p.next_page_uri);
    for (const m of p.messages) {
      const at = Date.parse(m.date_sent || m.date_created);
      if (m.account_sid === env.TWILIO_ACCOUNT_SID && SID.test(m.sid || '') && m.from === from && m.to === to && at >= start && at <= end)
        matches.set(m.sid, m);
    }
  }
  return { messages: [...matches.values()], truncated };
}
module.exports = { readTwilioMessage, findWindowMessages, conversation, result, summary };
