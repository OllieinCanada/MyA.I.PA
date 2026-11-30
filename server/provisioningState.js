const crypto = require("crypto");
const { providerFailureDetail } = require('./providerFailureDetail');
const { preservePurchaseResult } = require('./provisioningResultEvidence');

const PROVISIONING_STATE_PREFIX = "signup-provisioning:";
const DEFAULT_LEASE_MS = 5 * 60 * 1000;
const ASSISTANT_RECOVERY_SETTLE_MS = 30 * 60 * 1000;

function observe(trace,name,detail){
  if(typeof trace!=='function')return;
  try{const pending=trace(name,detail);if(pending&&typeof pending.catch==='function')pending.catch(()=>{});}catch{/* Memory-only observers cannot change provisioning. */}
}
async function observedTransaction(prisma,trace,operation,work,options){
  observe(trace,operation+'_transaction_wait',{timeoutMs:options?.timeout??null,admissionTimeoutMs:options?.maxWait??null});
  const result=await prisma.$transaction(async tx=>{
    observe(trace,operation+'_transaction_admitted');
    const value=await work(tx);
    observe(trace,operation+'_commit_wait');
    return value;
  },options);
  observe(trace,operation+'_transaction_completed');return result;
}

function provisioningStateKey(kind, idempotencyKey) {
  const normalizedKind = String(kind || "step")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .slice(0, 48) || "step";
  const digest = crypto
    .createHash("sha256")
    .update(String(idempotencyKey || ""))
    .digest("hex");
  return `${PROVISIONING_STATE_PREFIX}${normalizedKind}:${digest}`;
}

function provisioningError(message, code, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function normalizeStoredData(row) {
  return row?.data && typeof row.data === "object" && !Array.isArray(row.data)
    ? row.data
    : {};
}

function validateContext(data, contextHash) {
  const expected = String(data?.contextHash || "").trim();
  const received = String(contextHash || "").trim();
  if (expected && received && expected !== received) {
    throw provisioningError(
      "This provisioning key is already assigned to a different signup context.",
      "PROVISIONING_CONTEXT_MISMATCH"
    );
  }
}

async function readProvisioningStep({ prisma, kind, idempotencyKey }) {
  if (!prisma?.runtimeStore) {
    throw provisioningError("Durable provisioning storage is unavailable.", "PROVISIONING_STORE_UNAVAILABLE", 503);
  }
  const key = provisioningStateKey(kind, idempotencyKey);
  const row = await prisma.runtimeStore.findUnique({ where: { key } });
  return { key, data: normalizeStoredData(row) };
}

async function claimProvisioningStep({
  prisma,
  kind,
  idempotencyKey,
  contextHash,
  leaseMs = DEFAULT_LEASE_MS,
  now = Date.now(),
  trace,
}) {
  if (!prisma?.runtimeStore || typeof prisma.$transaction !== "function") {
    throw provisioningError("Durable provisioning storage is unavailable.", "PROVISIONING_STORE_UNAVAILABLE", 503);
  }
  const key = provisioningStateKey(kind, idempotencyKey);
  const safeLeaseMs = Math.max(30_000, Math.min(30 * 60 * 1000, Number(leaseMs) || DEFAULT_LEASE_MS));

  return observedTransaction(prisma,trace,'claim',async (tx) => {
    // Allow modest latency in the assistant's short database-only claim. Give
    // only this claim a bounded budget; never retry a failed claim or
    // move provider work into the transaction. Bound SQL lock waits separately:
    // Prisma's callback deadline alone cannot interrupt a blocked SQL query.
    if (kind === 'vapi-assistant' && typeof tx.$executeRaw === 'function') {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
    }
    if (typeof tx.$queryRaw === "function") {
      observe(trace,'claim_lock_wait',{lockTimeoutMs:kind==='vapi-assistant'?5000:null});
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS lock_result`;
      observe(trace,'claim_lock_acquired');
    }
    observe(trace,'claim_read_started');
    const row = await tx.runtimeStore.findUnique({ where: { key } });
    observe(trace,'claim_read_completed');
    const data = normalizeStoredData(row);
    validateContext(data, contextHash);

    if (data.status === "invalidated") {
      throw provisioningError("Saved provisioning resources require guarded recovery.", "PROVISIONING_RESULT_STALE");
    }

    if (data.status === "completed" && data.result && typeof data.result === "object") {
      return { claimed: false, completed: true, key, result: data.result, data };
    }

    const leaseExpiresAt = Number(new Date(data.leaseExpiresAt || 0).getTime());
    if (data.status === "processing" && leaseExpiresAt > now) {
      return { claimed: false, completed: false, inProgress: true, key, data };
    }

    const claimToken = crypto.randomUUID();
    const next = {
      version: 1,
      kind: String(kind || "step").slice(0, 80),
      status: "processing",
      contextHash: String(contextHash || "").trim().slice(0, 128),
      claimToken,
      attempts: Math.max(0, Number(data.attempts || 0)) + 1,
      claimedAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(now + safeLeaseMs).toISOString(),
      lastErrorCode: "",
      dispatchStartedAt: Object.hasOwn(data, "dispatchStartedAt") ? data.dispatchStartedAt : (Number(data.attempts || 0) > 0 ? "unknown" : null),
      originalErrorCode: data.originalErrorCode || "",
      originalProviderStatus: data.originalProviderStatus || null,
      originalProviderDetail: data.originalProviderDetail || '',
      lastProviderDetail: data.lastProviderDetail || '',
      guardedRecovery: data.guardedRecovery || null,
      ...(data.fallbackRecovery ? { fallbackRecovery: data.fallbackRecovery } : {}),
      firstFailedAt: data.firstFailedAt || data.failedAt || null,
      updatedAt: new Date(now).toISOString(),
    };
    observe(trace,'claim_update_started');
    await tx.runtimeStore.upsert({
      where: { key },
      update: { data: next },
      create: { key, data: next },
    });
    observe(trace,'claim_update_completed');
    return { claimed: true, completed: false, inProgress: false, claimToken, key, data: next };
  }, kind === 'vapi-assistant' ? { maxWait: 2000, timeout: 15_000 } : undefined);
}

async function completeProvisioningStep({ prisma, key, claimToken, result, now = Date.now(), trace }) {
  if (!prisma?.runtimeStore || typeof prisma.$transaction !== "function") {
    throw provisioningError("Durable provisioning storage is unavailable.", "PROVISIONING_STORE_UNAVAILABLE", 503);
  }
  return observedTransaction(prisma,trace,'complete',async (tx) => {
    if (typeof tx.$queryRaw === "function") {
      observe(trace,'complete_lock_wait');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS lock_result`;
      observe(trace,'complete_lock_acquired');
    }
    observe(trace,'complete_read_started');
    const row = await tx.runtimeStore.findUnique({ where: { key } });
    observe(trace,'complete_read_completed');
    const data = normalizeStoredData(row);
    if (data.status === "completed" && data.result && typeof data.result === "object") return data.result;
    if (!data.claimToken || data.claimToken !== claimToken) {
      throw provisioningError("The provisioning claim is no longer current.", "PROVISIONING_CLAIM_LOST");
    }
    const completed = {
      ...data,
      status: "completed",
      result: result && typeof result === "object" ? result : {},
      completedAt: new Date(now).toISOString(),
      leaseExpiresAt: null,
      lastErrorCode: "",
      updatedAt: new Date(now).toISOString(),
    };
    observe(trace,'complete_update_started');
    await tx.runtimeStore.upsert({
      where: { key },
      update: { data: completed },
      create: { key, data: completed },
    });
    observe(trace,'complete_update_completed');
    return completed.result;
  }, { maxWait: 5000, timeout: 15_000 });
}

async function failProvisioningStep({ prisma, key, claimToken, error, now = Date.now() }) {
  if (!prisma?.runtimeStore || typeof prisma.$transaction !== "function") return false;
  return prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === "function") {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS lock_result`;
    }
    const row = await tx.runtimeStore.findUnique({ where: { key } });
    const data = normalizeStoredData(row);
    if (data.status === "completed") return false;
    if (!data.claimToken || data.claimToken !== claimToken) return false;
    const detail = providerFailureDetail({message:error?.providerDetail}, Object.entries(process.env)
      .filter(([name]) => /token|secret|password|api.?key|database_url/i.test(name)).map(([,value])=>value));
    const failed = {
      ...data,
      status: "failed",
      failedAt: new Date(now).toISOString(),
      firstFailedAt: data.firstFailedAt || data.failedAt || new Date(now).toISOString(),
      leaseExpiresAt: null,
      lastErrorCode: String(error?.providerCode || error?.cause?.code || error?.code || "PROVISIONING_STEP_FAILED").slice(0, 100),
      lastProviderStatus: Number(error?.providerStatus || error?.statusCode || 0) || null,
      originalErrorCode: data.originalErrorCode || String(error?.providerCode || error?.cause?.code || error?.code || "PROVISIONING_STEP_FAILED").slice(0, 100),
      originalProviderStatus: data.originalProviderStatus || Number(error?.providerStatus || 0) || null,
      lastProviderDetail: detail || data.lastProviderDetail || '',
      originalProviderDetail: data.originalProviderDetail || (!data.originalErrorCode
        || data.originalErrorCode === String(error?.providerCode || error?.cause?.code || error?.code || 'PROVISIONING_STEP_FAILED') ? detail : ''),
      updatedAt: new Date(now).toISOString(),
    };
    await tx.runtimeStore.upsert({
      where: { key },
      update: { data: failed },
      create: { key, data: failed },
    });
    return true;
  });
}

async function runProvisioningStep({
  prisma,
  kind,
  idempotencyKey,
  contextHash,
  reconcile,
  execute,
  verifyCompleted,
  missingAssistantRecovery,
  trace,
  onFailure,
}) {
  const reuse = (key, result) => {
    // A staged import is real but deliberately not live. Legacy verification
    // must never invalidate its receipt or attach an assistant as a "repair".
    if(kind==='vapi-import'&&result?.routeMode==='setup-pending')throw provisioningError(
      'The staged phone requires separate guarded routing review.', 'PROVISIONING_PENDING_SETUP_INSPECTION_REQUIRED');
    return ["twilio-number", "vapi-assistant", "vapi-import"].includes(kind) || verifyCompleted
      ? verifyCompletedProvisioningResult({ prisma, key, result, verifyCompleted })
      : { ...result, reused: true };
  };
  observe(trace,'claim_read_started');
  const existing = await readProvisioningStep({ prisma, kind, idempotencyKey });
  observe(trace,'claim_read_completed');
  validateContext(existing.data, contextHash);
  if (existing.data.status === "completed" && existing.data.result && typeof existing.data.result === "object") {
    return reuse(existing.key, existing.data.result);
  }
  if (existing.data.status === "invalidated") {
    throw provisioningError("Saved provisioning resources are stale and require guarded recovery.", "PROVISIONING_RESULT_STALE");
  }

  // The lease also owns reconciliation, which closes the post-create crash window.
  const claim = await claimProvisioningStep({ prisma, kind, idempotencyKey, contextHash, trace });
  if (claim.completed) return reuse(claim.key, claim.result);
  if (claim.inProgress) {
    throw provisioningError("This provisioning step is already running.", "PROVISIONING_ALREADY_IN_PROGRESS", 409);
  }

  let obtainedResult, savingCompletion = false;
  try {
    // Reconciliation must not create missing paid resources. It runs under
    // the lease, and creation is confined to the first execute attempt.
    const reconciled = typeof reconcile === "function" ? await reconcile() : null;
    const guardedKind = ["twilio-number", "vapi-assistant", "vapi-import", "signup-sms", "signup-completion-email"].includes(kind);
    // Legacy records without this marker remain ambiguous. Only new records
    // explicitly persisted as not dispatched may restart automatically.
    if (!reconciled && claim.data.attempts > 1 && guardedKind
      && existing.data.dispatchStartedAt !== null) {
      // A lost response or expired lease does not prove that the provider did
      // nothing. Reuse provider-confirmed resources, but never blindly create
      // another paid resource when a previous attempt has an unknown outcome.
      const priorDispatchAt = Date.parse(existing.data.dispatchStartedAt);
      const settleFrom = Number.isFinite(priorDispatchAt) ? priorDispatchAt
        : Date.parse(existing.data.firstFailedAt || existing.data.failedAt);
      if (kind !== 'vapi-assistant' || existing.data.status !== 'failed'
        || !Number.isFinite(settleFrom) || Date.now() - settleFrom < ASSISTANT_RECOVERY_SETTLE_MS
        || existing.data.result || existing.data.guardedRecovery
        || !/^[a-f0-9]{32}$/.test(missingAssistantRecovery?.actorHash || '')
        || typeof missingAssistantRecovery?.verifyAbsent !== 'function'
        || await missingAssistantRecovery.verifyAbsent() !== true) {
        throw provisioningError("The prior provider attempt has no confirmed recovery result. Inspect provider inventory before creating a replacement.", "PROVISIONING_RECONCILIATION_REQUIRED");
      }
    }
    const result = reconciled && typeof reconciled === "object"
      ? { reused: true, ...reconciled }
      : await (async () => {
        await markProvisioningDispatch({ prisma, key: claim.key, claimToken: claim.claimToken,
          recoveryActorHash: !reconciled && claim.data.attempts > 1 && guardedKind
            && existing.data.dispatchStartedAt !== null ? missingAssistantRecovery.actorHash : null, trace });
        return execute();
      })();
    if (!result || typeof result !== "object") {
      throw provisioningError("The provider returned no provisioning result.", "PROVISIONING_RESULT_MISSING", 502);
    }
    obtainedResult = result; savingCompletion = true;
    await completeProvisioningStep({ prisma, key: claim.key, claimToken: claim.claimToken, result, trace });
    return result;
  } catch (error) {
    if (savingCompletion) error.provisioningReceiptSaveFailed = true;
    // Freeze the first failure before best-effort cleanup can fail or overwrite
    // the active operation. This observer never retries or replaces the error.
    if(typeof onFailure==='function')try{const pending=onFailure(error);if(pending&&typeof pending.catch==='function')pending.catch(()=>{});}catch{}
    if (savingCompletion) {
      // No provider call, completion retry, or release of duplicate protection.
      error.resultEvidenceSaved = kind === 'twilio-number' && await preservePurchaseResult({
        prisma, key: claim.key, claimToken: claim.claimToken, contextHash, result: obtainedResult });
    }
    await failProvisioningStep({ prisma, key: claim.key, claimToken: claim.claimToken, error }).catch(() => {});
    throw error;
  }
}

async function markProvisioningDispatch({ prisma, key, claimToken, recoveryActorHash = null, trace }) {
  return observedTransaction(prisma,trace,'dispatch',async (tx) => {
    if (typeof tx.$queryRaw === "function") {observe(trace,'dispatch_lock_wait');await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS lock_result`;observe(trace,'dispatch_lock_acquired');}
    observe(trace,'dispatch_read_started');
    const row = await tx.runtimeStore.findUnique({ where: { key } });
    observe(trace,'dispatch_read_completed');
    const data = normalizeStoredData(row);
    if (data.claimToken !== claimToken || data.status !== "processing"
      || Number(new Date(data.leaseExpiresAt)) <= Date.now()) {
      throw provisioningError("The provisioning dispatch lease expired.", "PROVISIONING_CLAIM_LOST");
    }
    if (recoveryActorHash && (data.kind !== 'vapi-assistant' || data.guardedRecovery)) {
      throw provisioningError('This guarded recovery has already been consumed.', 'PROVISIONING_RECONCILIATION_REQUIRED');
    }
    const next = { ...data, dispatchStartedAt: new Date().toISOString(),
      ...(recoveryActorHash ? { guardedRecovery: { actorHash: recoveryActorHash,
        authorizedAt: new Date().toISOString(), priorDispatchStartedAt: data.dispatchStartedAt || 'unknown',
        reason: 'admin_verified_missing_assistant', inventoryVerified: true } } : {}) };
    observe(trace,'dispatch_update_started');
    await tx.runtimeStore.upsert({ where: { key }, update: { data: next }, create: { key, data: next } });
    observe(trace,'dispatch_update_completed');
  // Allow bounded database latency before dispatch. The provider call remains
  // outside this transaction; expiry still refuses dispatch without a retry.
  }, { timeout: 10_000 });
}

async function verifyCompletedProvisioningResult({ prisma, key, result, verifyCompleted }) {
  if (typeof verifyCompleted !== "function") {
    throw provisioningError("Saved provider resources must be verified before reuse.", "PROVISIONING_RESULT_UNVERIFIED", 503);
  }
  // A failed provider request is inconclusive: propagate it without erasing
  // completion evidence. Only a successful, definitive negative invalidates.
  const healthy = await verifyCompleted(result);
  if (healthy === true) return { ...result, reused: true };
  if (healthy !== false) throw provisioningError("Provider verification was inconclusive.", "PROVISIONING_RESULT_UNVERIFIED", 503);
  await prisma.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === "function") await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS lock_result`;
    const row = await tx.runtimeStore.findUnique({ where: { key } });
    const data = normalizeStoredData(row);
    if (data.status !== "completed" || JSON.stringify(data.result) !== JSON.stringify(result)) {
      throw provisioningError("Provisioning state changed during verification.", "PROVISIONING_CLAIM_LOST");
    }
    const next = { ...data, status: "invalidated", invalidatedAt: new Date().toISOString(), lastErrorCode: "PROVISIONING_RESULT_STALE" };
    // Keep the original IDs and completion timestamp for reconciliation. Never
    // automatically recreate resources or restart a paid step from this state.
    await tx.runtimeStore.upsert({ where: { key }, update: { data: next }, create: { key, data: next } });
  });
  throw provisioningError("Saved provider resources are missing or no longer match this signup. Guarded recovery is required; no replacement was created.", "PROVISIONING_RESULT_STALE");
}

module.exports = {
  DEFAULT_LEASE_MS,
  PROVISIONING_STATE_PREFIX,
  claimProvisioningStep,
  completeProvisioningStep,
  failProvisioningStep,
  provisioningStateKey,
  readProvisioningStep,
  runProvisioningStep,
  validateContext,
  verifyCompletedProvisioningResult,
};
