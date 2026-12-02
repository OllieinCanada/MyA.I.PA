'use strict';
const { isDeepStrictEqual } = require('node:util');
const { digest } = require('./signupAssociationRepair');
const { prepareAutomaticAssistantConnection } = require('./automaticAssistantConnectionPlan');
const fail = code => { throw Object.assign(new Error(code), { code, statusCode: 409 }); };
const PREFIX = 'automatic-notification-activation:v1:';

function runtimeConfigurationPlan(env, businessId) {
  let ids;
  try { ids = env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS == null ? [] : JSON.parse(env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS); } catch { return { valid: false }; }
  if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id < 1)
    || ['SMS_AUTOMATIC_NOTIFICATION_ENABLED','SMS_NOTIFICATION_DISPATCH_ENABLED'].some(k => env[k] != null && !['true','false'].includes(env[k]))) return { valid: false };
  return { valid: true, otherTargetsWouldActivate: env.SMS_AUTOMATIC_NOTIFICATION_ENABLED !== 'true' && ids.some(id => id !== businessId),
    desired: { SMS_AUTOMATIC_NOTIFICATION_ENABLED: 'true', SMS_NOTIFICATION_DISPATCH_ENABLED: 'true',
      SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS: JSON.stringify([...new Set([...ids, businessId])]) } };
}

function runtimeReady(env, businessId) {
  let ids;
  try { ids = JSON.parse(env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS); } catch { return false; }
  return env.SMS_AUTOMATIC_NOTIFICATION_ENABLED === 'true' && env.SMS_NOTIFICATION_DISPATCH_ENABLED === 'true'
    && Array.isArray(ids) && ids.every(id => Number.isSafeInteger(id) && id > 0) && ids.includes(businessId);
}

// The running backend supplies every reader and writer. HTTP callers cannot
// provide provider models, recipients, gate snapshots or eligibility evidence.
function createAutomaticNotificationActivation({ prisma, fence, readEvidence, patchAssistant, readAssistant,
  publishGate, verifyApplied, getRelease, getEnv = () => process.env, now = Date.now }) {
  const previews = new Map();
  function authorize(auth) {
    if (!/^[a-f0-9]{40}$/.test(getRelease() || '')) fail('AUTOSMS_RELEASE_UNVERIFIED');
    if (!/^[a-f0-9]{64}$/.test(auth?.actor || '') || auth.reauthorize?.() !== auth.actor) fail('AUTOSMS_SESSION_REQUIRED');
  }
  function target(body) {
    if (!body || Object.keys(body).some(k => !['action', 'businessId', 'signupAttemptId', 'planDigest', 'confirmation'].includes(k))
      || !['preview', 'apply', 'inspect'].includes(body.action) || !Number.isSafeInteger(body.businessId) || body.businessId < 1
      || !/^signup_[a-f0-9]{32}$/.test(body.signupAttemptId || '')) fail('AUTOSMS_REQUEST_INVALID');
    return { businessId: body.businessId, signupAttemptId: body.signupAttemptId };
  }
  async function prepare(t) {
    let evidence;
    try{evidence=await readEvidence(t);}catch(error){
      if(error.code==='BUSINESS_EDITOR_LIFECYCLE_BLOCKED')fail('AUTOSMS_ACCOUNT_LIFECYCLE_UNPROVEN');
      if(error.code==='VOICE_ROUTE_IDENTITY_UNPROVEN')fail('AUTOSMS_GATE_IDENTITY_UNPROVEN');
      throw error;
    }
    if(evidence.webhookAuthenticationEnforced===false)fail('AUTOSMS_WEBHOOK_AUTH_UNPROVEN');
    let plan;try{plan=prepareAutomaticAssistantConnection(evidence);}catch(error){
      if(error.message==='AUTOMATIC_CONNECTION_IDENTITY_UNPROVEN')fail('AUTOSMS_CONNECTION_IDENTITY_UNPROVEN');
      if(error.message==='AUTOMATIC_CONNECTION_PROMPT_REVIEW_REQUIRED')fail('AUTOSMS_PROMPT_REVIEW_REQUIRED');
      throw error;
    }
    if (plan.missingPrerequisites.length) fail('AUTOSMS_ELIGIBILITY_OR_GATE_UNPROVEN');
    if (evidence.businessId !== t.businessId || evidence.signup.signupAttemptId !== t.signupAttemptId) fail('AUTOSMS_TARGET_CHANGED');
    return { evidence, plan, hash: digest({ target: t, source: plan.sourceFingerprint, release: getRelease(),
      runtimeReady: runtimeReady(getEnv(), t.businessId) }) };
  }
  async function execute(body, auth) {
    authorize(auth);
    const t = target(body), key = PREFIX + t.businessId;
    const existing = await prisma.runtimeStore.findUnique({ where: { key } });
    if (body.action === 'inspect') return { phase: existing?.data?.phase || 'absent', readOnly: true, messagesSent: 0 };
    if (existing) fail('AUTOSMS_PRIOR_OPERATION_INSPECT_FIRST');
    const cacheKey = digest({ t, actor: auth.actor });
    if (body.action === 'preview') {
      const p = await prepare(t); authorize(auth);
      for (const [k, v] of previews) if (now() - v.at > 60000) previews.delete(k);
      if (previews.size >= 20 && !previews.has(cacheKey)) fail('AUTOSMS_PREVIEW_CAPACITY');
      previews.set(cacheKey, { ...p, at: now(), release: getRelease() });
      return { planDigest: p.hash, expiresAt: new Date(now() + 60000).toISOString(),
        runtimeReady: runtimeReady(getEnv(), t.businessId), runtimeConfigurationPlan: runtimeConfigurationPlan(getEnv(), t.businessId), requiredRuntimeSettings: ['SMS_AUTOMATIC_NOTIFICATION_ENABLED',
          'SMS_NOTIFICATION_DISPATCH_ENABLED', 'SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS'],
        ...(typeof p.evidence.webhookAuthenticationEnforced==='boolean'?{webhook:{authenticationEnforced:p.evidence.webhookAuthenticationEnforced,providerCredentialValueVerified:p.evidence.webhookVerified===true}}:{}),
        toolName: p.plan.toolName, readOnly: true, messagesSent: 0 };
    }
    const cached = previews.get(cacheKey);
    if (!cached || body.planDigest !== cached.hash || body.confirmation !== 'ACTIVATE_CONFIRMED_TEXTS'
      || now() < cached.at || now() - cached.at > 60000) fail('AUTOSMS_FRESH_PREVIEW_REQUIRED');
    let held = false, intended = false;
    const ready = () => {
      authorize(auth);
      if (now() < cached.at || now() - cached.at > 60000 || getRelease() !== cached.release
        || !runtimeReady(getEnv(), t.businessId)) fail('AUTOSMS_RUNTIME_NOT_READY');
    };
    try {
      fence.hold([t.signupAttemptId]); held = true;
      const fresh = await prepare(t); ready();
      if (fresh.hash !== cached.hash) fail('AUTOSMS_SOURCE_CHANGED');
      // Commit an intent before any provider operation. Lost acknowledgements,
      // worker restarts and new previews cannot authorize another publication.
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS locked`;
        if (await tx.runtimeStore.findUnique({ where: { key } })) fail('AUTOSMS_PRIOR_OPERATION_INSPECT_FIRST');
        ready();
        await tx.runtimeStore.create({ data: { key, data: { phase: 'intent', planDigest: fresh.hash,
          actor: auth.actor, signupAttemptId: t.signupAttemptId, release: getRelease() } } });
      }, { maxWait: 2000, timeout: 5000 });
      intended = true;
      // Re-read after journal/lock waits, immediately before publication.
      const final = await prepare(t); ready();
      if (final.hash !== fresh.hash) fail('AUTOSMS_SOURCE_CHANGED');
      await patchAssistant(final.evidence.assistant.id, final.plan.assistantPatch);
      const after = await readAssistant(final.evidence.assistant.id); ready();
      if (after.id !== final.evidence.assistant.id || !isDeepStrictEqual(after.model, final.plan.assistantPatch.model)) fail('AUTOSMS_PROVIDER_READBACK_FAILED');
      await publishGate(final.evidence, after); ready();
      if (await verifyApplied(final.evidence, after) !== true) fail('AUTOSMS_GATE_READBACK_FAILED');
      ready();
      await prisma.runtimeStore.update({ where: { key }, data: { data: { phase: 'completed', planDigest: final.hash,
        actor: auth.actor, signupAttemptId: t.signupAttemptId, release: getRelease(), completedAt: new Date(now()).toISOString() } } });
      previews.delete(cacheKey);
      return { configured: true, deliveryVerified: false, messagesSent: 0,
        ...(typeof final.evidence.webhookAuthenticationEnforced==='boolean'?{webhook:{authenticationEnforced:final.evidence.webhookAuthenticationEnforced,providerCredentialValueVerified:final.evidence.webhookVerified===true}}:{}) };
    } catch (error) {
      if (intended) {
        await prisma.runtimeStore.update({ where: { key }, data: { data: { phase: 'inspection_required',
          planDigest: cached.hash, signupAttemptId: t.signupAttemptId } } }).catch(() => {});
        fail('AUTOSMS_OUTCOME_INSPECT_FIRST');
      }
      throw error;
    } finally { if (held) fence.release([t.signupAttemptId]); }
  }
  return { execute };
}

function registerAutomaticNotificationActivation({ app, requireAdmin, limiter, isAllowedOrigin, actorHash, service }) {
  app.post('/api/admin/automatic-notifications/activation', limiter, requireAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!req.headers.origin || !isAllowedOrigin(req.headers.origin) || req.headers['x-myaipa-editor'] !== '1'
        || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) fail('AUTOSMS_ORIGIN_REQUIRED');
      res.json(await service.execute(req.body, { actor: actorHash(req), reauthorize: () => actorHash(req) }));
    } catch (error) {
      const code = /^AUTOSMS_[A-Z_]+$/.test(error.code || '') ? error.code : 'AUTOSMS_EVIDENCE_UNAVAILABLE';
      res.status(409).json({ code, configured: false, messagesSent: 0 });
    }
  });
}
module.exports = { createAutomaticNotificationActivation, registerAutomaticNotificationActivation, runtimeReady, runtimeConfigurationPlan };
