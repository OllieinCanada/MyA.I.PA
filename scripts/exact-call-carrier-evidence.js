'use strict';
// Exact-call GETs only. Never return raw request parameters, TwiML or credentials.
const CALL = /^CA[a-f0-9]{32}$/i, ACCOUNT = /^AC[a-f0-9]{32}$/i, PHONE = /^\+[1-9]\d{7,14}$/;
const code = value => typeof value === 'string' && /^[a-z0-9_.:-]{1,240}$/i.test(value) ? value : null;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const integer = (value, max) => value !== null && value !== '' && /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) <= max ? Number(value) : null;
function providerState(call = {}) {
  return { status: code(call.status), endedReason: code(call.endedReason), createdAt: date(call.createdAt),
    updatedAt: date(call.updatedAt), startedAt: date(call.startedAt), endedAt: date(call.endedAt),
    endedMessagePresent: typeof call.endedMessage === 'string' && call.endedMessage.length > 0,
    cost: typeof call.cost === 'number' && Number.isFinite(call.cost) && call.cost >= 0 && call.cost <= 100000 ? call.cost : null,
    updatedAtIsCallEndTime: false };
}
function eventProjection(row) {
  const request = row?.request || {}, response = row?.response || {};
  let requestHost = null;
  try { const url = new URL(request.url); if (['http:', 'https:'].includes(url.protocol)) requestHost = url.hostname; } catch { /* no URL is not evidence of a request */ }
  const body = typeof response.response_body === 'string' ? response.response_body : '';
  const xml = body.length <= 1024 * 1024 && /<Response(?:\s|>)/i.test(body);
  const verbs = xml ? [...body.matchAll(/<\s*(Response|Connect|Stream|Hangup|Reject|Dial|Say|Play|Pause|Redirect|Gather|Enqueue|Start|Stop)\b/gi)].map(m => m[1].toLowerCase()) : [];
  return { requestHost, method: ['GET','POST'].includes(request.method) ? request.method : null,
    responseCode: integer(response.response_code, 599), requestDurationMs: integer(response.request_duration, 600000),
    responseCreatedAt: date(response.date_created), twimlVerbs: verbs.slice(0, 60), twimlInspected: xml, twimlVerbsTruncated: verbs.length > 60,
    bodyOmitted: true, parametersOmitted: true };
}
async function inspectCarrier({ savedSid, providerSid, providerAliasSid, providerAccountSid, caller, called, env = process.env, fetchImpl = fetch }) {
  const unavailable = reason => ({ status: 'unavailable', reason, call: null, events: { status: 'unavailable', rows: [], truncated: false }, notifications: { status: 'unavailable', rows: [], truncated: false }, relatedCalls: { status: 'unavailable', rows: [], truncated: false } });
  if (!CALL.test(savedSid || '') || !CALL.test(providerSid || '')) return unavailable('carrier_identity_missing');
  if (savedSid !== providerSid || providerAliasSid != null && providerAliasSid !== providerSid
    || providerAccountSid != null && providerAccountSid !== env.TWILIO_ACCOUNT_SID) return unavailable('carrier_identity_mismatch');
  if (!ACCOUNT.test(env.TWILIO_ACCOUNT_SID || '') || !PHONE.test(caller || '') || !PHONE.test(called || '')) return unavailable('carrier_scope_unavailable');
  const username = env.TWILIO_API_KEY_SID || env.TWILIO_ACCOUNT_SID;
  const password = env.TWILIO_API_KEY_SID ? env.TWILIO_API_KEY_SECRET : env.TWILIO_AUTH_TOKEN;
  if (!password) return unavailable('carrier_auth_unavailable');
  const accountBase = 'https://api.twilio.com/2010-04-01/Accounts/' + env.TWILIO_ACCOUNT_SID;
  const base = accountBase + '/Calls/' + savedSid;
  async function request(url) {
    const r = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64'), accept: 'application/json' } });
    if (!r.ok) throw Error('CARRIER_READ_UNAVAILABLE');
    return r.json();
  }
  const get = suffix => request(base + suffix);
  let raw;
  try { raw = await get('.json'); } catch { return unavailable('carrier_read_unavailable'); }
  if (raw?.sid !== savedSid || raw.account_sid !== env.TWILIO_ACCOUNT_SID || raw.from !== caller || raw.to !== called) return unavailable('carrier_scope_mismatch');
  const result = { status: 'read', reason: null, identityVerified: true,
    call: { status: ['queued','ringing','in-progress','completed','busy','failed','no-answer','canceled'].includes(raw.status) ? raw.status : 'unknown',
      direction: ['inbound','outbound-api','outbound-dial'].includes(raw.direction) ? raw.direction : 'unknown',
      createdAt: date(raw.date_created), startedAt: date(raw.start_time), endedAt: date(raw.end_time),
      durationSeconds: integer(raw.duration, 86400), errorCode: integer(raw.error_code, 999999),
      parentCallSid: CALL.test(raw.parent_call_sid || '') ? raw.parent_call_sid : null,
      endInitiator: 'unproven' },
    events: { status: 'unavailable', rows: [], truncated: false },
    notifications: { status: 'unavailable', rows: [], truncated: false },
    relatedCalls: { status: 'unavailable', rows: [], truncated: false } };
  for (const [kind, suffix] of [['events','/Events.json?PageSize=100'],['notifications','/Notifications.json?PageSize=100']]) {
    try {
      const page = await get(suffix), rows = page?.[kind];
      if (!Array.isArray(rows) || rows.length > 100 || rows.some(row => row?.account_sid && row.account_sid !== env.TWILIO_ACCOUNT_SID
        || row?.call_sid && row.call_sid !== savedSid
        || row?.request?.parameters?.CallSid && row.request.parameters.CallSid !== savedSid
        || row?.request?.parameters?.AccountSid && row.request.parameters.AccountSid !== env.TWILIO_ACCOUNT_SID)) throw Error('CARRIER_SCOPE_UNPROVEN');
      result[kind] = { status: 'read', truncated: Boolean(page.next_page_uri), rows: rows.map(row => kind === 'events' ? eventProjection(row)
        : { errorCode: integer(row.error_code, 999999), level: ['ERROR','WARNING','INFO','DEBUG'].includes(row.log) ? row.log : null,
          createdAt: date(row.date_created), rawDetailsOmitted: true }) };
    } catch { /* An unavailable detail is not proof of no errors or a successful conversation. */ }
  }
  try {
    const page = await request(accountBase + '/Calls.json?ParentCallSid=' + savedSid + '&PageSize=100'), rows = page?.calls;
    if (!Array.isArray(rows) || rows.length > 100 || new Set(rows.map(row => row?.sid)).size !== rows.length
      || rows.some(row => !CALL.test(row?.sid || '') || row.sid === savedSid || row.account_sid !== env.TWILIO_ACCOUNT_SID || row.parent_call_sid !== savedSid)) throw Error('RELATED_CALL_SCOPE_UNPROVEN');
    result.relatedCalls = { status: 'read', truncated: Boolean(page.next_page_uri), rows: rows.map(row => ({
      sid: row.sid, status: code(row.status), direction: code(row.direction), startedAt: date(row.start_time), endedAt: date(row.end_time),
      durationSeconds: integer(row.duration, 86400), destinationLast4: PHONE.test(row.to || '') ? row.to.slice(-4) : null,
      parentIdentityVerified: true })) };
  } catch { /* Only proven direct children belong to this read; no recursive or arbitrary lookup. */ }
  return result;
}
module.exports = { inspectCarrier, providerState, eventProjection, code };
