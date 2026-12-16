// READ ONLY: this helper cannot create calls, texts, numbers or assistants.
const { loadProjectEnv } = require('./_helpers');
const { totpCode } = require('../server/adminSecurity');
const { validPageCount } = require('../server/callAuditVerification');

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
    const results = (row.toolCallSummary?.results || []).filter(r => /^send_call_summaries_/i.test(r.name || ''));
    const roles = ['owner','customer'];
    // The last record alone can hide an earlier attempt or a contradictory
    // recipient. Repeated observations of one SID count as one message.
    const hasActivity = leg => leg && (leg.messageId || leg.messageIdSet ||
      leg.sent === true || leg.attempted === true || leg.requiresReconciliation);
    const actual = results.filter(r => r.actionAttempted === true || roles.some(role => hasActivity(r[role])));
    const validMessage = leg => typeof leg?.messageId === 'string' && /^SM[a-f0-9]{32}$/i.test(leg.messageId)
      && !leg.requiresReconciliation && leg.sent !== false && leg.attempted !== false;
    const uniqueIds = role => new Set(actual.map(r => r[role]).filter(validMessage)
      .map(leg => leg.messageId.toLowerCase()));
    const owner = uniqueIds('owner'), customer = uniqueIds('customer');
    const matchesSuffix = (value, field) => {
      const digits = String(value || '').replace(/\D/g, '');
      return digits.length >= 4 && digits.slice(-4) === field;
    };
    const delivered = leg => leg?.delivered === true &&
      (leg.receiptStatus == null || ['delivered','read'].includes(leg.receiptStatus));
    Object.assign(checks, {
      notificationsRecorded: evidence?.available === true,
      ownerAccepted: evidence?.owner?.accepted === true,
      customerAccepted: evidence?.customer?.accepted === true,
      ownerCarrierDelivery: delivered(evidence?.owner),
      customerCarrierDelivery: delivered(evidence?.customer),
      ownerRecipientSuffix: actual.length > 0 && actual.every(r => matchesSuffix(signup.ownerPhone,r.owner?.toLast4)),
      customerRecipientSuffix: actual.length > 0 && actual.every(r => matchesSuffix(call.customer?.number,r.customer?.toLast4)),
      senderSuffixes: actual.length > 0 && actual.every(r =>
        roles.every(role => matchesSuffix(signup.twilioPhoneNumber,r[role]?.fromLast4))),
      oneMessagePerRole: owner.size === 1 && customer.size === 1 && new Set([...owner, ...customer]).size === 2
        && actual.every(r => roles.every(role => validMessage(r[role]))),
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
      pdfAcknowledged: acknowledged(pdf, 'call-audit-pdf:v1', 256 * 1024) && validPageCount(pdf.pageCount),
      fullRecordAcknowledged: acknowledged(record, 'call-audit-record:v1', 4 * 1024 * 1024),
      distinctAttachments: Number.isSafeInteger(pdf?.providerMessageId) && Number.isSafeInteger(record?.providerMessageId)
        && pdf.providerMessageId !== record.providerMessageId,
    });
  }
  return { verified: Object.values(checks).every(Boolean), callsSubmitted: 0, checks,
    assistantIdentityBasis: exactAssistant ? serverSelected ? 'exact_phone_and_persisted_call' : 'saved_assistant_and_phone' : 'unproven',
    ...(requireReport ? {reportScope: 'Telegram acknowledged the call PDF and full record for this call. Human download or reading is not proven.'} : {}),
    scope: requireNotifications
      ? 'Inbound answering, a saved call, the last four digits of SMS numbers, one distinct recorded message per role and carrier delivery evidence. Full phone numbers, intake accuracy and handset receipt are unverified.'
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
  if (call?.id !== opt['call-id']) throw Error('The provider returned a different call ID.');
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
