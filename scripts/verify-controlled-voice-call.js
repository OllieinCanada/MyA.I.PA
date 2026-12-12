// READ ONLY: this helper cannot create calls, texts, numbers or assistants.
const { loadProjectEnv } = require('./_helpers');
const { totpCode } = require('../server/adminSecurity');

function assess({ health, expectedRelease, after, call, phoneId, signup, savedCalls, requireNotifications = false, requireReport = false }) {
  const saved = savedCalls.filter(row => row.externalProvider === 'vapi' && row.externalId === call.id);
  const exactPhone = Boolean(phoneId) && call.phoneNumberId === phoneId && signup.vapiPhoneNumberId === phoneId;
  const correctBusiness = saved.length === 1 && Number(saved[0].businessId) === Number(signup.businessId);
  // Server-selected calls can omit assistantId. Missing IDs alone are never
  // identity proof: require the exact signup phone and one scoped saved call.
  const serverSelected = call.assistantId == null && Boolean(call.id) && exactPhone && correctBusiness;
  const exactAssistant = Boolean(signup.vapiAssistantId) && (call.assistantId === signup.vapiAssistantId || serverSelected);
  const checks = {
    repairedRelease: health.ok === true && health.releaseCommit === expectedRelease,
    afterDeployment: Number.isFinite(Date.parse(after)) && Date.parse(call.createdAt) >= Date.parse(after),
    inbound: call.type === 'inboundPhoneCall',
    exactPhone,
    exactAssistant,
    conversationStarted: Boolean(call.startedAt),
    positiveConversationDuration: Date.parse(call.endedAt) > Date.parse(call.startedAt),
    normalEnding: /^(?:customer-ended-call|assistant-ended-call)$/.test(call.endedReason || ''),
    oneCanonicalRecord: saved.length === 1,
    correctBusiness,
    truthfulCompletedRecord: saved.length === 1 && saved[0].status === 'COMPLETED'
      && saved[0].endedReason === call.endedReason && Number(saved[0].durationSec) > 0,
  };
  if (requireNotifications) {
    const row = saved.length === 1 ? saved[0] : {};
    const evidence = row.notificationEvidence;
    const results = (row.toolCallSummary?.results || []).filter(r => /^send_call_summaries_/.test(r.name || ''));
    const actual = results.filter(r => r.owner?.messageId || r.customer?.messageId);
    const last = actual.at(-1) || {};
    const tail = value => String(value || '').replace(/\D/g, '').slice(-4);
    Object.assign(checks, {
      notificationsRecorded: evidence?.available === true,
      ownerAccepted: evidence?.owner?.accepted === true,
      customerAccepted: evidence?.customer?.accepted === true,
      ownerCarrierDelivery: evidence?.owner?.delivered === true,
      customerCarrierDelivery: evidence?.customer?.delivered === true,
      exactOwnerRecipient: Boolean(tail(signup.ownerPhone)) && last.owner?.toLast4 === tail(signup.ownerPhone),
      exactCustomerRecipient: Boolean(tail(call.customer?.number)) && last.customer?.toLast4 === tail(call.customer.number),
      exactSenders: Boolean(tail(signup.twilioPhoneNumber)) && [last.owner?.fromLast4,last.customer?.fromLast4].every(v=>v===tail(signup.twilioPhoneNumber)),
      oneMessagePerRole: ['owner','customer'].every(role => {
        const ids = new Set(actual.map(r=>r[role]?.messageId).filter(id=>/^SM[a-f0-9]{32}$/i.test(id||'')));
        return ids.size === 1;
      }),
    });
  }
  if (requireReport) {
    const row = saved.length === 1 ? saved[0] : {}, telegram = row.intakeReport?.telegram;
    const pdf = telegram?.pdf, record = telegram?.record;
    const acknowledged = (marker, format, maxBytes) => marker?.format === format
      && Number(marker.businessId) === Number(signup.businessId) && marker.deliveryState === 'accepted'
      && marker.documentAcknowledged === true && Number.isSafeInteger(marker.providerMessageId) && marker.providerMessageId > 0
      && Number.isSafeInteger(marker.byteCount) && marker.byteCount > 0 && marker.byteCount <= maxBytes
      && /^[a-f0-9]{64}$/.test(marker.contentSha256 || '');
    Object.assign(checks, {
      onePagePdfAcknowledged: acknowledged(pdf, 'call-audit-pdf:v1', 256 * 1024) && pdf.pageCount === 1,
      fullRecordAcknowledged: acknowledged(record, 'call-audit-record:v1', 4 * 1024 * 1024),
      distinctAttachments: Number.isSafeInteger(pdf?.providerMessageId) && Number.isSafeInteger(record?.providerMessageId)
        && pdf.providerMessageId !== record.providerMessageId,
    });
  }
  return { verified: Object.values(checks).every(Boolean), callsSubmitted: 0, checks,
    assistantIdentityBasis: exactAssistant ? serverSelected ? 'exact_phone_and_persisted_call' : 'saved_assistant_and_phone' : 'unproven',
    ...(requireReport ? {reportScope: 'Call-bound one-page PDF and full-record document acknowledged by Telegram Bot API. Human download or reading is not proven.'} : {}),
    scope: requireNotifications
      ? 'Inbound answering, canonical call record, exact SMS recipients, one recorded provider message per role and saved carrier delivery evidence. Human audio/intake accuracy, physical handset receipt and complete signup/CRM/fallback testing remain separate.'
      : 'Inbound answering and canonical call persistence only; not a complete signup, intake, SMS or fallback outage test.' };
}

async function run({ argv = process.argv.slice(2), env = loadProjectEnv(), fetchImpl = fetch } = {}) {
  const allowed = new Set(['call-id', 'phone-id', 'business-id', 'release', 'after', 'require-notifications', 'require-report']);
  const opt = {};
  for (const arg of argv) {
    const match = /^--([^=]+)=(.+)$/.exec(arg);
    if (!match || !allowed.has(match[1])) throw Error('Only read-only verification arguments are accepted.');
    opt[match[1]] = match[2];
  }
  if (opt['require-notifications'] != null && !['true','false'].includes(opt['require-notifications'])) throw Error('Use --require-notifications=true or false.');
  if (opt['require-report'] != null && !['true','false'].includes(opt['require-report'])) throw Error('Use --require-report=true or false.');
  for (const key of ['call-id', 'phone-id']) if (!/^[a-f0-9-]{36}$/i.test(opt[key] || '')) throw Error(`An exact --${key} is required.`);
  if (!/^[a-f0-9]{40}$/.test(opt.release || '') || !/^[1-9]\d*$/.test(opt['business-id'] || '')
    || !Number.isFinite(Date.parse(opt.after))) throw Error('An exact release, business ID and post-deployment UTC --after timestamp are required.');
  for (const key of ['VAPI_API_KEY', 'ADMIN_PASSWORD']) if (!env[key]) throw Error(`${key} must be injected securely; never paste secret values into arguments.`);
  const request = async (url, headers = {}) => {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error(`Read-only verification failed with HTTP ${response.status}.`);
    return response.json();
  };
  const api = 'https://api.myaipa.ca';
  const health = await request(`${api}/api/health/ready`);
  const call = await request(`https://api.vapi.ai/call/${opt['call-id']}`, { authorization: `Bearer ${env.VAPI_API_KEY}` });
  // Normal authentication creates an audit/session record, not a business or
  // provider mutation. No Twilio request or Vapi mutation exists in this file.
  const login = await fetchImpl(`${api}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: env.ADMIN_PASSWORD, ...(env.ADMIN_TOTP_SECRET ? { mfaCode: totpCode(env.ADMIN_TOTP_SECRET) } : {}) }), signal: AbortSignal.timeout(15000) });
  if (!login.ok) throw Error('Admin authentication failed. No call was placed.');
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const dashboard = await request(`${api}/api/admin/signups`, { cookie });
  const matches = (dashboard.signups || []).filter(signup => signup.vapiPhoneNumberId === opt['phone-id']
    && Number(signup.businessId) === Number(opt['business-id']) && !signup.archivedAt && !signup.supersededAt
    && signup.status === 'setup_ready');
  if (matches.length !== 1) throw Error('Exactly one current signup must own this phone and business.');
  const rows = await request(`${api}/api/admin/calls?businessId=${opt['business-id']}`, { cookie });
  return assess({ health, expectedRelease: opt.release, after: opt.after, call,
    phoneId: opt['phone-id'], signup: matches[0], savedCalls: rows.calls || [], requireNotifications: opt['require-notifications'] === 'true',
    requireReport: opt['require-report'] === 'true' });
}

if (require.main === module) run().then(result => { console.log(JSON.stringify(result, null, 2)); if (!result.verified) process.exitCode = 2; })
  .catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { assess, run };
