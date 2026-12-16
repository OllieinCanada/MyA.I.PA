'use strict';
// Existing operator access only. Credentials stay in runner memory; output is ciphertext only.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { parseQuery, makeReferences } = require('../server/callRecordVerification');
const { validPageCount } = require('../server/callAuditVerification');
const { conversation, summary, readTwilioMessage, findWindowMessages } = require('../server/callForensics');
const { sealEvidence } = require('./postrelease-evidence-envelope');
const { totpCode } = require('../server/adminSecurity');
const { callLogConfirmationEvidence } = require('./call-log-confirmation-evidence');
const { speechTimingEvidence } = require('./call-speech-timing-evidence');
const { inspectCarrier, providerState, code: reasonCode } = require('./exact-call-carrier-evidence');
const SERVICE = 'srv-d92503a8qa3s73crdpog', WORKSPACE = 'tea-d9247q1o3t8c73avjscg';
const hash = v => crypto.createHash('sha256').update(v).digest('hex');
function documentReceipt(marker, kind) {
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return null;
  const pdf = kind === 'pdf', format = pdf ? 'call-audit-pdf:v1' : 'call-audit-record:v1';
  return {
    format: marker.format === format ? format : null,
    businessId: Number.isSafeInteger(marker.businessId) && marker.businessId > 0 ? marker.businessId : null,
    deliveryState: ['accepted','pending','attempting','unconfirmed'].includes(marker.deliveryState) ? marker.deliveryState : 'unknown',
    providerMessageId: Number.isSafeInteger(marker.providerMessageId) && marker.providerMessageId > 0 ? marker.providerMessageId : null,
    documentAcknowledged: marker.documentAcknowledged === true,
    byteCount: Number.isSafeInteger(marker.byteCount) && marker.byteCount >= 0 && marker.byteCount <= (pdf ? 262144 : 4194304) ? marker.byteCount : null,
    contentSha256: /^[a-f0-9]{64}$/.test(marker.contentSha256 || '') ? marker.contentSha256 : null,
    ...(pdf ? {pageCount: validPageCount(marker.pageCount) ? marker.pageCount : null} : {}),
  };
}
async function operate({ env = process.env, fetchImpl = fetch, now = Date.now(), logLookup, logFetchImpl } = {}) {
  const query = parseQuery({ callRef: env.CALL_REF, businessRef: env.BUSINESS_REF });
  sealEvidence({}, env.INSPECTION_PUBLIC_KEY);
  if (!env.RENDER_DIAGNOSTICS_API_KEY || !Number.isFinite(now)) throw Error('ACCESS_UNAVAILABLE');
  async function request(url, init = {}) {
    const r = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Object.assign(Error('READ_UNAVAILABLE'), { httpStatus: r.status });
    return { response: r, data: await r.json() };
  }
  const control = async path => (await request('https://api.render.com/v1' + path,
    { method: 'GET', headers: { authorization: 'Bearer ' + env.RENDER_DIAGNOSTICS_API_KEY } })).data;
  const raw = await control('/services/' + SERVICE), service = raw.service || raw;
  if (service.id !== SERVICE || service.ownerId !== WORKSPACE || service.branch !== 'main'
    || service.repo !== 'https://github.com/OllieinCanada/MyA.I.PA') throw Error('SERVICE_IDENTITY_CHANGED');
  const selected = {}, seen = new Set(); let cursor = '', complete = false;
  const keys = ['ADMIN_PASSWORD','ADMIN_TOTP_SECRET','VAPI_API_KEY','TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN','TWILIO_API_KEY_SID','TWILIO_API_KEY_SECRET'];
  for (let page = 0; page < 10; page++) {
    const rows = await control('/services/' + SERVICE + '/env-vars?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    if (!Array.isArray(rows) || rows.length > 100) throw Error('CONTROL_RESPONSE_INVALID');
    for (const row of rows) {
      const v = row?.envVar;
      if (typeof v?.key !== 'string' || seen.has(v.key)) throw Error('CONTROL_RESPONSE_INVALID');
      seen.add(v.key); if (keys.includes(v.key)) selected[v.key] = v.value;
    }
    if (rows.length < 100) { complete = true; break; }
    const next = rows.at(-1)?.cursor;
    if (typeof next !== 'string' || !/^[a-zA-Z0-9_-]{1,500}$/.test(next) || next === cursor) throw Error('CONTROL_RESPONSE_INVALID');
    cursor = next;
  }
  if (!complete || !selected.ADMIN_PASSWORD || !selected.VAPI_API_KEY) throw Error('PRIVATE_ACCESS_UNAVAILABLE');
  const login = await request('https://api.myaipa.ca/api/admin/login', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: selected.ADMIN_PASSWORD,
      mfaCode: selected.ADMIN_TOTP_SECRET ? totpCode(selected.ADMIN_TOTP_SECRET) : undefined }) });
  const cookie = login.response.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw Error('ADMIN_ACCESS_UNAVAILABLE');
  const admin = async path => (await request('https://api.myaipa.ca' + path,
    { method: 'GET', headers: { cookie } })).data;
  const vapi = async path => (await request('https://api.vapi.ai' + path,
    { method: 'GET', headers: { authorization: 'Bearer ' + selected.VAPI_API_KEY } })).data;
  let before = new Date(now).toISOString(), target;
  const after = new Date(now - 7 * 86400000).toISOString(), examined = new Set();
  for (let page = 0; page < 5 && !target; page++) {
    const p = await vapi('/call?limit=100&createdAtGt=' + encodeURIComponent(after) + '&createdAtLt=' + encodeURIComponent(before));
    const rows = Array.isArray(p) ? p : p?.data || p?.calls || p?.results;
    if (!Array.isArray(rows) || rows.length > 100) throw Error('CALL_LIST_INVALID');
    for (const call of rows) {
      if (!/^[a-f0-9-]{36}$/.test(call?.id || '') || examined.has(call.id)) throw Error('CALL_LIST_INVALID');
      examined.add(call.id);
      if (makeReferences(call.id, 1).callRef === query.callRef) target = call;
    }
    if (rows.length < 100) break;
    const next = rows.at(-1)?.createdAt;
    if (!Number.isFinite(Date.parse(next)) || Date.parse(next) >= Date.parse(before)) throw Error('CALL_PAGINATION_INVALID');
    before = next;
  }
  if (!target) throw Error('EXACT_CALL_UNAVAILABLE');
  const call = await vapi('/call/' + target.id);
  if (call.id !== target.id || call.assistantId !== target.assistantId || call.phoneNumberId !== target.phoneNumberId) throw Error('CALL_IDENTITY_CHANGED');
  const inventory = await admin('/api/admin/signups');
  if (!Array.isArray(inventory.signups)) throw Error('SIGNUP_INVENTORY_INVALID');
  // A server-selected assistant can have no saved assistantId on the provider
  // call. Never use two missing IDs as identity proof: require the exact phone,
  // call-bound business reference and persisted call ownership below instead.
  const hasAssistantId = typeof call.assistantId === 'string' && call.assistantId.length > 0;
  if (typeof call.phoneNumberId !== 'string' || !call.phoneNumberId
    || call.assistantId != null && !hasAssistantId) throw Error('CALL_IDENTITY_CHANGED');
  const matches = inventory.signups.filter(s => (!hasAssistantId || s.vapiAssistantId === call.assistantId) && s.vapiPhoneNumberId === call.phoneNumberId
    && Number.isSafeInteger(s.businessId) && makeReferences(call.id, s.businessId).businessRef === query.businessRef);
  if (matches.length !== 1) throw Error('EXACT_SIGNUP_OWNERSHIP_UNAVAILABLE');
  const signup = matches[0], rows = await admin('/api/admin/calls?businessId=' + signup.businessId);
  const saved = rows.calls?.filter(c => c.externalProvider === 'vapi' && c.externalId === call.id && c.businessId === signup.businessId);
  if (!Array.isArray(saved) || saved.length !== 1 || !Number.isSafeInteger(saved[0].id) || saved[0].id < 1) throw Error('SAVED_CALL_IDENTITY_UNAVAILABLE');
  let savedAudit = null;
  if (saved[0].auditPaths?.json) {
    const path = '/api/admin/calls/' + saved[0].id + '/audit?format=json';
    if (saved[0].auditPaths.json !== path) throw Error('SAVED_AUDIT_IDENTITY_CHANGED');
    savedAudit = await admin(path);
    if (savedAudit?.version !== 1 || savedAudit.objectiveVersion !== 'call-intake-quality-v1'
      || savedAudit.call?.id !== saved[0].id || savedAudit.call.businessId !== signup.businessId
      || savedAudit.call.provider !== 'vapi' || savedAudit.call.providerCallId !== call.id
      || !Array.isArray(savedAudit.providerEvents) || savedAudit.providerEvents.length > 1200
      || !Array.isArray(savedAudit.frames) || savedAudit.frames.length > 12000
      || !Array.isArray(savedAudit.captures) || savedAudit.captures.length > 320
      || Buffer.byteLength(JSON.stringify(savedAudit)) > 8 * 1024 * 1024) throw Error('SAVED_AUDIT_IDENTITY_CHANGED');
  }
  const telegram = saved[0].intakeReport?.telegram;
  const savedRecord = { id: saved[0].id, businessId: signup.businessId,
    status: ['STARTED','COMPLETED','MISSED','ABANDONED','FAILED'].includes(saved[0].status) ? saved[0].status : 'unknown',
    startedAt: saved[0].startedAt || null, endedAt: saved[0].endedAt || null,
    endedReason: reasonCode(saved[0].endedReason),
    durationSec: Number.isSafeInteger(saved[0].durationSec) && saved[0].durationSec >= 0 && saved[0].durationSec <= 86400 ? saved[0].durationSec : null,
    transcriptAvailable: saved[0].transcriptAvailable === true,
    pdf: documentReceipt(telegram?.pdf, 'pdf'), fullRecord: documentReceipt(telegram?.record, 'record') };
  const carrier = await inspectCarrier({ savedSid: saved[0].twilioCallSid,
    providerSid: call.transport?.callSid || call.phoneCallProviderId,
    providerAliasSid: call.transport?.callSid ? call.phoneCallProviderId : null,
    providerAccountSid: call.transport?.accountSid, caller: call.customer?.number, called: signup.twilioPhoneNumber,
    env: selected, fetchImpl });
  const savedSummary = summary(saved[0].toolCallSummary), live = conversation(call.artifact?.messages || call.messages);
  const outcomes = await admin('/api/admin/call-notification-outcomes?businessId=' + signup.businessId);
  if (!Array.isArray(outcomes.alerts)) throw Error('RECEIPT_RESPONSE_INVALID');
  const receipts = outcomes.alerts.filter(r => r.callReference === hash(call.id)).map(r => ({
    recipientRole: r.recipientRole, claimState: r.claimState, receiptCheck: r.receiptCheck, receiptStatus: r.receiptStatus,
    deliveryStatus: r.deliveryStatus, deliveryProven: r.deliveryProven, at: r.at }));
  const ids = new Set();
  for (const row of [...savedSummary.results, ...live.tools]) for (const role of ['owner','customer']) {
    const sid = row.result?.[role]?.messageId; if (/^(SM|MM)[a-f0-9]{32}$/i.test(sid || '')) ids.add(sid);
  }
  const messages = [];
  for (const sid of [...ids].slice(0, 8)) {
    try {
      const m = await readTwilioMessage(sid, { env: selected, fetchImpl });
      if (m.sid !== sid) throw Error('MESSAGE_IDENTITY_CHANGED');
      messages.push({ sid, linkage: 'recorded_tool_message_id', status: String(m.status || '').slice(0,80), body: String(m.body || '').slice(0,2000),
        errorCode: Number.isInteger(m.error_code) ? m.error_code : null, toLast4: String(m.to || '').replace(/\D/g,'').slice(-4),
        fromLast4: String(m.from || '').replace(/\D/g,'').slice(-4), dateSent: typeof m.date_sent === 'string' ? m.date_sent.slice(0,100) : null });
    } catch { messages.push({ sid, linkage: 'recorded_tool_message_id', status: 'read_unavailable' }); }
  }
  let windowSearch = { status: 'unavailable', truncated: false, candidates: [] };
  try {
    const start = Date.parse(call.startedAt || call.createdAt), reportedEnd = Date.parse(call.endedAt || call.updatedAt);
    const end = Math.min(Number.isFinite(reportedEnd) ? reportedEnd : start + 20 * 60000, start + 20 * 60000);
    const found = await findWindowMessages({ from: signup.twilioPhoneNumber,
      recipients: [...new Set([signup.ownerPhone || signup.businessPhone, call.customer?.number])],
      start: start - 60000, end: end + 2 * 60000, env: selected, fetchImpl });
    windowSearch = { status: 'read', truncated: found.truncated, candidates: found.messages.slice(0, 20).map(m => ({
      sid: m.sid, linkage: ids.has(m.sid) ? 'recorded_tool_message_id' : 'time_and_number_match_only',
      status: String(m.status || '').slice(0,80), body: String(m.body || '').slice(0,2000),
      dateSent: typeof m.date_sent === 'string' ? m.date_sent.slice(0,100) : null,
      toLast4: String(m.to || '').replace(/\D/g,'').slice(-4) })), candidateLimitExceeded: found.messages.length > 20 };
  } catch { /* A failed read or missing routing cannot become proof of no text. */ }
  // Only inspect the provider artifact after exact call and signup ownership are established.
  const retainedLogEvidence = await callLogConfirmationEvidence(call, { fetchImpl: logFetchImpl, lookup: logLookup });
  return sealEvidence({ schemaVersion: 1, readOnly: true, ...query, callId: call.id,
    businessId: signup.businessId, businessName: String(signup.businessName || '').slice(0,200),
    savedBusinessName: String(saved[0].business?.name || '').slice(0,200), assistantId: call.assistantId,
    observedAt: new Date(now).toISOString(), savedRecord, savedAudit, carrier, providerState: providerState(call),
    savedAuditStatus: savedAudit ? savedAudit.valuesExpired ? 'values_expired' : 'available' : 'not_available',
    identityBasis: hasAssistantId ? 'saved_assistant_phone_and_persisted_call' : 'exact_phone_and_persisted_call',
    savedSummary, conversation: live, retainedLogEvidence, speechTiming:speechTimingEvidence(call), receipts,
    transcript: typeof (call.artifact?.transcript || call.transcript) === 'string'
      ? (call.artifact?.transcript || call.transcript).slice(0,60000) : '',
    transcriptTruncated: typeof (call.artifact?.transcript || call.transcript) === 'string'
      && (call.artifact?.transcript || call.transcript).length > 60000,
    receiptCoverageComplete: outcomes.complete === true, messages, windowSearch, messageLimitExceeded: ids.size > 8,
    providerWrites: 0, messagesSent: 0, routingChanged: false }, env.INSPECTION_PUBLIC_KEY);
}
if (require.main === module) operate().then(p => {
  fs.writeFileSync('call-forensics.encrypted.json', JSON.stringify(p) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Exact-call read-only evidence encrypted. No calls or messages initiated.');
}).catch(error => {
  try {
    const code = /^[A-Z_]{1,80}$/.test(error?.message || '') ? error.message : 'INSPECTION_UNAVAILABLE';
    const envelope = sealEvidence({ schemaVersion: 1, readOnly: true, status: 'unavailable', errorCode: code,
      httpStatus: Number.isInteger(error?.httpStatus) ? error.httpStatus : null, messagesSent: 0 }, process.env.INSPECTION_PUBLIC_KEY);
    fs.writeFileSync('call-forensics.encrypted.json', JSON.stringify(envelope) + '\n', { flag: 'wx', mode: 0o600 });
  } catch { /* Invalid encryption never permits plaintext output. */ }
  console.error('Exact-call inspection unavailable; no private details logged.'); process.exitCode = 1;
});
module.exports = { operate };
