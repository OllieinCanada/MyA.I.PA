'use strict';
// Database-independent breadcrumbs only. Never import storage, provider SDKs or
// senders here. No raw bodies, URLs, header values, credentials or arbitrary
// error messages are logged; input comparisons use a fixed, redacted schema.
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const {buildFailureDiagnosis,readFailureDiagnosis,businessFingerprint}=require('./signupFailureDiagnosis');
const {buildInputComparison,readInputComparison,withAuthentication,withExpectedReceipt}=require('./signupInputComparison');
const ROUTES = new Set([
  '/api/integrations/twilio/purchase-number',
  '/api/integrations/vapi/create-signup-assistant',
  '/api/integrations/vapi/import-twilio-number',
]);
const STEPS = new Set(['context_load', 'lifecycle_check', 'provisioning_step',
  'provider_dispatch', 'provider_reconcile', 'routing_setup', 'delivery_check', 'context_complete']);
const CHECKPOINTS = new Set(['connection_verified', 'signature_verified', 'context_verified',
  'context_validation_completed', 'preferences_verified', 'prerequisites_verified',
  'phone_validation_started','phone_validation_completed','preference_validation_started','preference_validation_completed',
  'prerequisite_validation_started','prerequisite_validation_completed']);
const CONTEXT_CHECKPOINTS = new Set(['context_transaction_wait', 'context_transaction_admitted',
  'context_lock_wait', 'context_lock_acquired', 'context_read_started', 'context_read_completed',
  'context_update_started', 'context_update_completed', 'context_transaction_completed']);
const CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2002', 'P2010', 'P2024', 'P2028', 'P2034',
  '20003', 'PROVISIONING_STAGE_DEPENDENCY_MISSING', 'PROVISIONING_STAGE_RESULT_MISMATCH',
  'PROVISIONING_ATTEMPT_BINDING_INVALID', 'SIGNUP_BUSINESS_MAPPING_BUSY', 'SIGNUP_BUSINESS_LOCK_UNVERIFIED',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
  'PROVISIONING_AUTH_INVALID', 'PROVISIONING_AUTHORIZATION_INVALID', 'PROVISIONING_AUTH_NOT_CONFIGURED',
  'PROVISIONING_SIGNING_NOT_CONFIGURED', 'PROVISIONING_CONTEXT_NOT_REGISTERED', 'PROVISIONING_CONTEXT_AUTHORIZATION_FAILED',
  'PROVISIONING_INVENTORY_CONTEXT_MISMATCH', 'PROVISIONING_ALREADY_IN_PROGRESS', 'PROVISIONING_RECONCILIATION_REQUIRED',
  'PROVISIONING_RESULT_STALE', 'LOCAL_CANADIAN_NUMBER_INVENTORY_UNAVAILABLE', 'SIGNUP_CLOSED',
  'SIGNUP_BUSINESS_MIGRATION_REQUIRED', 'SIGNUP_ARCHIVED_RESOURCES_STILL_OWNED', 'SIGNUP_ARCHIVED_RESOURCES_UNVERIFIED',
  'ASSIGNED_PHONE_REQUIRED', 'MAKE_SIGNUP_TIMEOUT', 'MAKE_SIGNUP_UNREACHABLE', 'MAKE_SIGNUP_REJECTED', 'SIGNUP_JOB_LEASE_LOST']);
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function proofFingerprint(input) {
  try {
    const key = input?.idempotencyKey, context = input?.contextHash;
    return typeof key === 'string' && typeof context === 'string'
      && /^[a-f0-9]{64}$/i.test(key) && /^[a-f0-9]{64}$/i.test(context)
      ? sha('provisioning-trace-proof-v1\0' + key.toLowerCase() + '\0' + context.toLowerCase()) : null;
  } catch (_) { return null; }
}
function signupFingerprint(attemptId) {
  return typeof attemptId === 'string' && /^signup_[a-f0-9]{32}$/.test(attemptId)
    ? sha('provisioning-trace-signup-v1\0' + attemptId) : null;
}
function safeError(error) {
  let code = 'UNCLASSIFIED', providerStatus = null;
  try {
    if (error?.type === 'entity.parse.failed') code = 'INVALID_JSON';
    else for (const candidate of [error?.code, error?.providerCode, error?.cause?.code]) {
      if (CODES.has(candidate)) { code = candidate; break; }
    }
    const status = error?.providerStatus ?? error?.upstreamStatus;
    if (Number.isInteger(status) && status >= 400 && status <= 599) providerStatus = status;
  } catch (_) { /* Hostile error getters must not change the original failure. */ }
  return { code, providerStatus };
}
function canonicalRoute(req) {
  try { return typeof req?.path === 'string' ? req.path.toLowerCase().replace(/\/$/, '') : ''; }
  catch (_) { return ''; }
}
function createProvisioningRequestTrace({
  write = event => console.info('[provisioning-http]', JSON.stringify(event)),
  now = () => performance.now(), wallNow = Date.now, getRelease = () => process.env.RENDER_GIT_COMMIT,
  executionEvidence = null,
} = {}) {
  const active = new WeakMap();
  const recent=new Map();
  const inputs=new Map();
  let windowStart = 0, admitted = 0, dropped = 0;
  function emit(event) {
    try { const pending = write(event); if (pending && typeof pending.catch === 'function') pending.catch(() => {}); }
    catch (_) { /* Logging is best effort; no database fallback or logging retry. */ }
  }
  function newState(route, method) {
    const time = now();
    if (time - windowStart >= 60000) {
      if (dropped) emit({ version: 1, phase: 'coverage_gap', droppedRequests: dropped });
      windowStart = time; admitted = 0; dropped = 0;
    }
    // At most 120 bounded request/handoff traces per minute across all clients.
    if (admitted >= 120) { dropped = Math.min(dropped + 1, Number.MAX_SAFE_INTEGER); return null; }
    admitted++;
    let release = null;
    try { const value = getRelease(); if (typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)) release = value; } catch (_) {}
    return { traceId: crypto.randomUUID(), route, method, release, started: time,
      proofHash: null, signatureVerified: false, signupHash: null, lastCheckpoint: null, seen: new Set(), failed: false };
  }
  function record(state, phase, details = {}) {
    if (!state) return;
    emit({ version: 1, traceId: state.traceId, release: state.release, route: state.route, method: state.method,
      proofHash: state.proofHash, signatureVerified: state.signatureVerified,
      signupHash: state.signupHash, signupIdentityVerified: state.signupHash !== null,
      phase, lastCheckpoint: state.lastCheckpoint,
      elapsedMs: Math.max(0, Math.min(3600000, Math.round(now() - state.started))), ...details });
  }
  function mark(state, checkpoint) {
    if (!state || state.seen.has(checkpoint)) return;
    if(checkpoint.endsWith('_completed'))state.lastCompletedCheckpoint=checkpoint;
    if(checkpoint==='provider_dispatch_started')state.providerDispatchStarted=true;
    if(checkpoint==='provider_reconcile_started')state.providerReconcileStarted=true;
    if(checkpoint==='provider_dispatch_completed')state.providerDispatchCompleted=true;
    if(checkpoint==='connection_verified'){state.connectionCheck='accepted';state.inputComparison=withAuthentication(state.inputComparison,'connectionKey','accepted');}
    if(checkpoint==='signature_verified')state.inputComparison=withAuthentication(state.inputComparison,'authorizationToken','accepted');
    state.seen.add(checkpoint); state.lastCheckpoint = checkpoint; record(state, 'checkpoint');
  }
  function failed(state, error) {
    if (!state || state.failed) return;
    state.failed = true;
    try{
      state.failureDiagnosis=buildFailureDiagnosis(state,error,now());
      const raw=typeof error?.providerDetail==='string'&&error.providerDetail?error.providerDetail:error?.message;
      state.failureDetailReference=crypto.createHash('sha256').update(String(error?.code||'')+'\n'+String(raw||'')).digest('hex').slice(0,16);
      if(state.failureDiagnosis){state.failureDiagnosis.capturedAt=new Date(wallNow()).toISOString();
        if(state.failureDiagnosis.signatureVerified&&state.failureDiagnosis.signupHash&&state.failureDiagnosis.businessHash)recent.set(state.traceId,state.failureDiagnosis);
        while(recent.size>100)recent.delete(recent.keys().next().value);}
    }catch{/* Never lose the original bounded failure log. */}
    record(state, 'failed', {...safeError(error),...(state.failureDiagnosis?{failureDiagnosis:readFailureDiagnosis(state.failureDiagnosis)}:{})});
  }
  function observeProof(req, input) {
    try { const state = active.get(req); if (state && !state.signatureVerified) state.proofHash = proofFingerprint(input); } catch (_) {}
  }
  function middleware(req, res, next) {
    const route = canonicalRoute(req);
    if (!ROUTES.has(route)) return next();
    try {
      const state = newState(route, req.method === 'POST' ? 'POST' : 'OTHER');
      if (!state) return next();
      active.set(req, state);
      const gateway=req.headers?.['rndr-id'];
      if(typeof gateway==='string'&&/^[a-f0-9]{16,32}-[A-Z]{3}$/.test(gateway))state.gatewayRequestId=gateway;
      // Query-carried proof is available even before body parsing. It is NOT
      // authenticated identity; caller-supplied attempt IDs are never accepted.
      observeProof(req, req.query);
      res.setHeader('X-MyAIPA-Provisioning-Trace', state.traceId);
      function terminal(phase) {
        if (state.terminated) return;
        state.terminated = true;
        // Keep the weakly-held state for work that finishes after disconnect.
        // A closed response is not proof that an in-flight purchase was aborted.
        req.removeListener('aborted', aborted); res.removeListener('finish', finish); res.removeListener('close', close);
        const details = { responseFinished: res.writableFinished === true };
        if (phase === 'finished' && Number.isInteger(res.statusCode) && res.statusCode >= 100 && res.statusCode <= 599) details.statusCode = res.statusCode;
        record(state, phase, details);
      }
      const aborted = () => terminal('request_aborted');
      const finish = () => terminal('finished');
      const close = () => terminal('closed_before_response');
      req.once('aborted', aborted); res.once('finish', finish); res.once('close', close);
      record(state, 'received');
    } catch (_) { /* Trace setup must not reject or delay admission. */ }
    return next();
  }
  function checkpoint(req, name) {
    try { if (CHECKPOINTS.has(name)) mark(active.get(req), name); } catch (_) {}
  }
  function contextCheckpoint(req, name) {
    // Inside an interactive transaction, update memory only. Do not add stdout,
    // storage or async work to the critical section. Failure/close emits it.
    try { if(CONTEXT_CHECKPOINTS.has(name))databaseCheckpoint(req,name); } catch (_) {}
  }
  function databaseCheckpoint(req,name,{timeoutMs=null,admissionTimeoutMs=null,lockTimeoutMs=null}={}){
    // Memory only inside SQL transactions; failure/response emits the evidence.
    try{
      const match=typeof name==='string'&&name.match(/^(context|claim|dispatch|complete)_(transaction_wait|transaction_admitted|transaction_completed|lock_wait|lock_acquired|read_started|read_completed|update_started|update_completed|commit_wait)$/);
      const state=active.get(req);if(!state||state.failed||!match)return;
      const time=now(),operation=match[1],phase=match[2];
      const budget=v=>Number.isFinite(v)&&v>=0&&v<=3600000?v:null;
      if(phase==='transaction_wait')state.database={operation,started:time,timeoutMs:budget(timeoutMs),admissionTimeoutMs:budget(admissionTimeoutMs)};
      const db=state.database;
      if(db?.operation===operation){
        if(phase==='transaction_admitted')db.poolWaitMs=Math.max(0,time-db.started);
        if(phase==='lock_wait'){db.lockStarted=time;db.lockTimeoutMs=budget(lockTimeoutMs);}
        if(phase==='lock_acquired'&&Number.isFinite(db.lockStarted))db.lockWaitMs=Math.max(0,time-db.lockStarted);
        if(phase==='transaction_completed')state.database=null;
      }
      state.lastCheckpoint=name;
      if(phase.endsWith('_completed'))state.lastCompletedCheckpoint=name;
    }catch{/* Observers cannot affect a transaction. */}
  }
  function diagnosis(req){try{return readFailureDiagnosis(active.get(req)?.failureDiagnosis);}catch{return null;}}
  function rememberInputs(state){
    if(!state||state.failed||!state.signatureVerified||!state.signupHash||!state.businessHash||!state.inputComparison)return;
    inputs.set(state.traceId,{traceId:state.traceId,stage:state.inputComparison.stage,capturedAt:new Date(wallNow()).toISOString(),
      signupHash:state.signupHash,businessHash:state.businessHash,comparison:readInputComparison(state.inputComparison)});
    while(inputs.size>100)inputs.delete(inputs.keys().next().value);
  }
  function captureInputs(req,context){
    try{const state=active.get(req);if(!state||state.failed)return;
      state.inputComparison=buildInputComparison(req,{context});
      if(state.connectionCheck)state.inputComparison=withAuthentication(state.inputComparison,'connectionKey',state.connectionCheck);
      if(state.signatureVerified)state.inputComparison=withAuthentication(state.inputComparison,'authorizationToken','accepted');
      rememberInputs(state);
      if(context && state.signatureVerified && state.signupHash)executionEvidence?.bindRequest(req,{attemptId:req.signupProvisioningAttemptId,payload:context,traceId:state.traceId,comparison:state.inputComparison});
    }catch{/* Observing input must not alter authorization or provisioning. */}
  }
  function inputAuthentication(req,phase,result){
    try{const state=active.get(req);if(!state||state.failed)return;
      const key=phase==='key-auth'?'connectionKey':phase==='signature-auth'?'authorizationToken':null;
      if(key)state.inputComparison=withAuthentication(state.inputComparison,key,result);
    }catch{}
  }
  function compareReceipt(req,kind,receipt){
    try{const state=active.get(req);if(!state||state.failed||!state.signatureVerified||!state.signupHash)return;
      state.inputComparison=withExpectedReceipt(state.inputComparison,req,kind,receipt,state.contextHash);rememberInputs(state);
      executionEvidence?.updateRequest(req,state.inputComparison);
    }catch{/* Reuse only an existing read; never load a receipt or call a provider here. */}
  }
  function recentInputs(attemptId,businessKey){
    const signup=signupFingerprint(attemptId),business=businessFingerprint(businessKey),time=wallNow();if(!signup||!business)return [];
    for(const [id,value]of inputs)if(time-Date.parse(value.capturedAt)>30*60*1000)inputs.delete(id);
    const seen=new Set();return [...inputs.values()].reverse().sort((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt)).filter(v=>{
      if(v.signupHash!==signup||v.businessHash!==business||seen.has(v.stage))return false;seen.add(v.stage);return true;
    }).map(v=>({traceId:v.traceId,stage:v.stage,capturedAt:v.capturedAt,comparison:readInputComparison(v.comparison)}));
  }
  function enrich(req,evidence){
    // Called only with the existing route's redacted evidence capsule, before
    // its journal write. Never emit arbitrary error text to the log stream.
    try{const state=active.get(req);
      if(state?.failureDiagnosis&&state.signatureVerified&&state.signupHash&&evidence?.contextHash===state.contextHash
        &&evidence.retryAllowed===false&&/^[a-f0-9]{16}$/.test(evidence.errorReference||'')
        &&evidence.errorReference===state.failureDetailReference
        &&typeof evidence.detail==='string'&&evidence.detail.length<=600&&!state.failureDiagnosis.redactedDetail){
        state.failureDiagnosis.redactedDetail=evidence.detail;
      }
    }catch{/* A detail gap cannot change provisioning. */}
  }
  function recentDiagnosis(attemptId,businessKey){
    const signup=signupFingerprint(attemptId),business=businessFingerprint(businessKey),time=wallNow();
    if(!signup||!business)return [];
    for(const [id,value] of recent)if(!value.capturedAt||time-Date.parse(value.capturedAt)>30*60*1000)recent.delete(id);
    return [...recent.values()].reverse().filter(d=>d.signatureVerified&&d.signupHash===signup&&d.businessHash===business)
      .map(d=>({...readFailureDiagnosis(d),...(typeof d.redactedDetail==='string'?{redactedDetail:d.redactedDetail}:{})}));
  }
  function verifiedProof(req, input) {
    try { const state = active.get(req), fingerprint = proofFingerprint(input); if (!state || !fingerprint) return;
      state.proofHash = fingerprint; state.businessHash=businessFingerprint(input.idempotencyKey);
      state.contextHash=input.contextHash;
      state.signatureVerified = true; mark(state, 'signature_verified'); } catch (_) {}
  }
  function bindSignup(req, attemptId) {
    try { const state = active.get(req), fingerprint = signupFingerprint(attemptId);
      if (state?.signatureVerified && fingerprint) { state.signupHash = fingerprint; mark(state, 'context_verified'); rememberInputs(state); } } catch (_) {}
  }
  function failure(req, error) {
    try { failed(active.get(req), error); } catch (_) {}
    try { executionEvidence?.recordFailure(req,error); } catch (_) {}
    // Suppress arbitrary raw error dumps even when trace capacity was exceeded.
    return ROUTES.has(canonicalRoute(req));
  }
  async function step(req, name, work) {
    try { if (STEPS.has(name)) mark(active.get(req), name + '_started'); } catch (_) {}
    try {
      const result = await (executionEvidence && ['provider_dispatch','provider_reconcile'].includes(name)
        ? executionEvidence.runRequest(req,work) : work());
      try { if (STEPS.has(name)) mark(active.get(req), name + '_completed'); } catch (_) {}
      return result;
    } catch (error) { failure(req, error); throw error; }
  }
  function startHandoff(attemptId, proof) {
    let state;
    try {
      state = newState('make-signup-handoff', 'POST');
      if (state) { state.proofHash = proofFingerprint(proof); state.signupHash = signupFingerprint(attemptId);
        state.signatureVerified = Boolean(state.proofHash); record(state, 'dispatch_started'); }
    } catch (_) {}
    let finished = false;
    return { finish(statusCode) { if (finished) return; finished = true;
      try { record(state, 'response_received', { statusCode: Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599 ? statusCode : null }); } catch (_) {} },
    failure(error) { if (finished) return; finished = true; try { failed(state, error); } catch (_) {} } };
  }
  return { middleware, observeProof, checkpoint, contextCheckpoint, databaseCheckpoint, diagnosis, enrich, recentDiagnosis, verifiedProof, bindSignup, failure, step, startHandoff,
    captureInputs,inputAuthentication,compareReceipt,recentInputs };
}
module.exports = { createProvisioningRequestTrace, proofFingerprint, signupFingerprint, safeError };
