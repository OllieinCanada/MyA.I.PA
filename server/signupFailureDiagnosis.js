'use strict';
// Fixed-schema evidence: no arbitrary messages, stacks, SQL, bodies or headers.
const {signupDiagnosticError}=require('./signupDiagnosticError');
const crypto=require('node:crypto');
const {signupBusinessKey}=require('./signupBusinessIdentity');
const {readInputComparison}=require('./signupInputComparison');
const businessFingerprint=key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)?crypto.createHash('sha256').update('provisioning-trace-business-v1\0'+key).digest('hex'):null;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH=/^[a-f0-9]{64}$/;
const STAGES={'/api/integrations/twilio/purchase-number':'purchase','/api/integrations/vapi/create-signup-assistant':'assistant-create',
 '/api/integrations/vapi/import-twilio-number':'assistant-import','make-signup-handoff':'handoff'};
const SQL_STATES=new Set(['55P03','40001','40P01','57014']);
const bounded=v=>Number.isFinite(v)&&v>=0&&v<=3600000?Math.round(v):null;
const checkpoint=v=>typeof v==='string'&&/^(?:(?:context|claim|dispatch|complete)_(?:transaction_wait|transaction_admitted|transaction_completed|lock_wait|lock_acquired|read_started|read_completed|update_started|update_completed|commit_wait)|(?:context_load|lifecycle_check|provisioning_step|provider_dispatch|provider_reconcile|routing_setup|delivery_check|context_complete|phone_validation|prerequisite_validation|preference_validation)_(?:started|completed)|connection_verified|signature_verified|context_verified|context_validation_completed|preferences_verified|prerequisites_verified)$/.test(v)?v:null;
function knownCauses(error){
 const seen=new Set(),causes=[];
 try{for(let e=error;e&&typeof e==='object'&&!seen.has(e)&&seen.size<6;e=e.cause){
  seen.add(e);const d=signupDiagnosticError(e.type==='entity.parse.failed'?{code:'INVALID_JSON'}:e);if(d.code&&!causes.includes(d.code))causes.push(d.code);
 }}catch{/* Hostile getters cannot replace the original failure. */}
 return causes;
}
function buildFailureDiagnosis(state,error,now){
 if(!state||!UUID.test(state.traceId||'')||!Object.hasOwn(STAGES,state.route))return null;
 const causes=knownCauses(error);let status=null,driverTimeoutMs=null,driverElapsedMs=null,sqlState=null,providerRequestId=null;
 try{
  status=error?.providerStatus||error?.upstreamStatus||error?.statusCode;providerRequestId=error?.providerRequestId;
  if(causes.includes('P2028')&&typeof error?.message==='string'){
   const match=error.message.slice(0,8000).match(/timeout[^\n]{0,100}?\b(\d+)\s*ms[^\n]{0,150}?\b(\d+)\s*ms\s+passed/i);
   if(match){driverTimeoutMs=bounded(Number(match[1]));driverElapsedMs=bounded(Number(match[2]));}
  }
  if(causes.includes('P2010')&&SQL_STATES.has(error?.meta?.code))sqlState=error.meta.code;
 }catch{/* Keep only successfully read safe fields. */}
 const diagnostic=signupDiagnosticError({code:causes.at(-1),httpStatus:status}),db=state.database;
 const started=state.providerDispatchStarted===true||state.providerReconcileStarted===true;
 return readFailureDiagnosis({version:1,traceId:state.traceId,stage:STAGES[state.route],release:state.release,
  signupHash:state.signupHash,businessHash:state.businessHash,proofHash:state.proofHash,signatureVerified:state.signatureVerified===true,
  lastCheckpoint:state.lastCheckpoint,lastCompletedCheckpoint:state.lastCompletedCheckpoint||null,
  failedOperation:db?db.operation:state.lastCheckpoint||'request',code:diagnostic.code,httpStatus:diagnostic.httpStatus,
  causes,elapsedMs:bounded(now-state.started),operationElapsedMs:db?bounded(now-db.started):null,
  timeoutMs:driverTimeoutMs??db?.timeoutMs??null,driverElapsedMs,sqlState,
  poolWaitMs:db?.poolWaitMs??null,lockWaitMs:db?.lockWaitMs??null,admissionTimeoutMs:db?.admissionTimeoutMs??null,lockTimeoutMs:db?.lockTimeoutMs??null,
  providerOutcome:state.providerDispatchCompleted?'response_received':started?'uncertain':'no_dispatch_observed',
  providerRequestId,gatewayRequestId:state.gatewayRequestId,makeExecutionId:null,confidence:'recorded_failure_not_complete_root_cause',inputComparison:state.inputComparison});
}
function readFailureDiagnosis(v){
 if(!v||v.version!==1||!UUID.test(v.traceId||'')||!Object.values(STAGES).includes(v.stage)
  ||typeof v.signatureVerified!=='boolean'||!['response_received','uncertain','no_dispatch_observed'].includes(v.providerOutcome)
  ||v.confidence!=='recorded_failure_not_complete_root_cause')return null;
 const d=signupDiagnosticError({code:v.code,httpStatus:v.httpStatus});
 const operation=/^(?:claim|dispatch|complete|context)$/.test(v.failedOperation||'')?v.failedOperation:checkpoint(v.failedOperation)||'request';
 const providerId=typeof v.providerRequestId==='string'&&(UUID.test(v.providerRequestId)||/^RQ[a-f0-9]{32}$/i.test(v.providerRequestId))?v.providerRequestId:null;
 return {version:1,traceId:v.traceId,stage:v.stage,release:/^[a-f0-9]{40}$/.test(v.release||'')?v.release:null,
  signupHash:v.signatureVerified&&HASH.test(v.signupHash||'')?v.signupHash:null,
  businessHash:v.signatureVerified&&HASH.test(v.businessHash||'')?v.businessHash:null,
  proofHash:HASH.test(v.proofHash||'')?v.proofHash:null,signatureVerified:v.signatureVerified,
  lastCheckpoint:checkpoint(v.lastCheckpoint),lastCompletedCheckpoint:checkpoint(v.lastCompletedCheckpoint),
  failedOperation:operation,code:d.code,httpStatus:d.httpStatus,message:d.message,
  causes:Array.isArray(v.causes)?[...new Set(v.causes.map(code=>signupDiagnosticError({code}).code).filter(Boolean))].slice(0,6):[],
  elapsedMs:bounded(v.elapsedMs),operationElapsedMs:bounded(v.operationElapsedMs),timeoutMs:bounded(v.timeoutMs),
  driverElapsedMs:bounded(v.driverElapsedMs),sqlState:SQL_STATES.has(v.sqlState)?v.sqlState:null,
  poolWaitMs:bounded(v.poolWaitMs),lockWaitMs:bounded(v.lockWaitMs),admissionTimeoutMs:bounded(v.admissionTimeoutMs),lockTimeoutMs:bounded(v.lockTimeoutMs),providerOutcome:v.providerOutcome,
  providerRequestId:providerId,makeExecutionId:null,confidence:v.confidence,
  gatewayRequestId:typeof v.gatewayRequestId==='string'&&/^[a-f0-9]{16,32}-[A-Z]{3}$/.test(v.gatewayRequestId)?v.gatewayRequestId:null,
  gatewayReferenceSource:'request_header_hint_not_verified_identity',
  capturedAt:typeof v.capturedAt==='string'&&Number.isFinite(Date.parse(v.capturedAt))?new Date(v.capturedAt).toISOString():null,
  ...(readInputComparison(v.inputComparison)?{inputComparison:readInputComparison(v.inputComparison)}:{}),
  limitation:'Recorded failure, not a proven complete root cause. Missing Make/provider request IDs or an interrupted process remain evidence gaps. No automatic retry is authorized.'};
}
function registerFailureDiagnosisRoutes({app,requireAdmin,readRecords,trace,executionEvidence}){
 app.get('/api/admin/signup-tracker/:attemptId/diagnosis',requireAdmin,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const id=req.params.attemptId;
  if(!/^signup_[a-f0-9]{32}$/.test(id||''))return res.status(400).json({error:'A valid exact signup is required.'});
  try{
   const records=readRecords().filter(r=>r?.signupAttemptId===id);
   if(records.length!==1)return res.status(404).json({error:'The exact signup is unavailable or ambiguous.'});
   const events=trace.recentDiagnosis(id,signupBusinessKey(records[0]));
   const inputs=trace.recentInputs?.(id,signupBusinessKey(records[0]))||[];
   const execution=executionEvidence?await executionEvidence.read(id,signupBusinessKey(records[0])):undefined;
   res.json({readOnly:true,events,inputs,...(execution?{executionEvidence:execution}:{}),source:'process-local-independent-failure-evidence',durable:false,
    limitation:'Temporary evidence, not a durable journal or live provider check. It expires after 30 minutes and disappears on restart. An empty read does not prove no error occurred.'});
  }catch{return res.status(503).json({error:'Failure evidence is unavailable; no all-clear or recovery is implied.'});}
 });
}
module.exports={buildFailureDiagnosis,readFailureDiagnosis,businessFingerprint,registerFailureDiagnosisRoutes};
