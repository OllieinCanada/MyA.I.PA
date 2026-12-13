'use strict';
// Observations only. No provider SDK, sender, recovery, claim or Google client.
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');
const { readInputComparison,buildInputComparison } = require('./signupInputComparison');
const { signupDiagnosticError } = require('./signupDiagnosticError');
const { privateStrings, redactDetail } = require('./signupAssistantError');
const PREFIX = 'signup-execution-evidence:v1:';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const STAGES = Object.freeze(['purchase', 'assistant-create', 'assistant-import']);
const POINTS = Object.freeze(['make_prepared', 'make_error', 'backend_received', 'backend_error', 'provider_request', 'provider_response', 'provider_error']);
const ROUTES = Object.freeze({purchase:'/api/integrations/twilio/purchase-number', 'assistant-create':'/api/integrations/vapi/create-signup-assistant', 'assistant-import':'/api/integrations/vapi/import-twilio-number'});
const FIELDS = Object.freeze({
 purchase:['PhoneNumber','FriendlyName','VoiceUrl','VoiceMethod'],
 'assistant-create':['name','model','voice','transcriber','firstMessage','firstMessageMode','server','serverUrl','serverMessages','analysisPlan','artifactPlan','voicemailMessage','endCallMessage','endCallFunctionEnabled','silenceTimeoutSeconds','maxDurationSeconds','backgroundSound','backgroundDenoisingEnabled','startSpeakingPlan','stopSpeakingPlan','metadata','clientMessages','hipaaEnabled','recordingEnabled'],
 'assistant-import':['twilioPhoneNumber','twilioAccountSid','twilioAuthToken','name','assistantId','smsEnabled'],
});
const STATUSES = new Set(['match','missing','invalid','mismatch','present','not_checked','not_echoed']);
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const validAttempt = id => typeof id === 'string' && /^signup_[a-f0-9]{32}$/.test(id);
const canonical = value => JSON.stringify(value, (_, v) => v && !Array.isArray(v) && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
function fieldStatus(row) {
 if(row.conflictingSources)return 'mismatch';
 if(['missing','empty'].includes(row.format))return 'missing';
 if(['invalid','unresolved'].includes(row.format))return 'invalid';
 return ({accepted:'match',rejected:'mismatch',unconfigured:'invalid',match:'match',mismatch:'mismatch'})[row.comparison] || 'not_checked';
}
function display(name,value) {
 if(value === undefined || value === null || value === '')return 'Missing';
 if(['PhoneNumber','twilioPhoneNumber','phone_number'].includes(name) && typeof value === 'string' && /^\+1\d{10}$/.test(value))return '•••• '+value.slice(-4);
 if(name==='VoiceMethod' && ['POST','GET'].includes(value))return value;
 if(name==='smsEnabled' && typeof value==='boolean')return String(value);
 return 'Hidden';
}
function parsedBody(stage,options) {
 if(typeof options?.body !== 'string' || options.body.length>256000)return null;
 try { return stage==='purchase' ? Object.fromEntries(new URLSearchParams(options.body)) : JSON.parse(options.body); } catch { return null; }
}
function providerFields(stage,request,response) {
 const aliases={PhoneNumber:'phone_number',FriendlyName:'friendly_name',VoiceUrl:'voice_url',VoiceMethod:'voice_method'};
 return FIELDS[stage].filter(name=>Object.hasOwn(request || {},name) || (stage==='purchase' || stage==='assistant-import')).map(name=>{
  const expected=request?.[name], observed=response===undefined?expected:response?.[aliases[name] || name];
  let status=expected===undefined || expected===null || expected===''?'missing':response===undefined?'present':observed===undefined?'not_echoed':canonical(expected)===canonical(observed)?'match':'mismatch';
  return {name,expected:display(name,expected),observed:status==='not_echoed'?'Not echoed':display(name,observed),status};
 });
}
function sessionHeaders(req) {
 const h=req.headers || {};
 return {id:h['x-myaipa-observation-id'],issuedAt:h['x-myaipa-observation-time'],token:h['x-myaipa-observation-token']};
}
function assertRequiredInputs(req,payload) {
 const comparison=buildInputComparison(req,{context:payload});if(!comparison)return;
 const issues=comparison.rows.filter(row=>['missing','invalid','mismatch'].includes(fieldStatus(row))).map(row=>row.key);
 if(issues.length)throw Object.assign(Error('Required signup inputs failed validation: '+issues.join(', ')),{
  code:'PROVISIONING_REQUIRED_INPUT_INVALID',statusCode:400,missingOrInvalidFields:issues});
}
function readEvent(value) {
 if(!value || value.version!==1 || !UUID.test(value.id || '') || !UUID.test(value.sessionId || '') || !validAttempt(value.attemptId)
  || !HASH.test(value.businessHash || '') || !HASH.test(value.proofHash || '') || !STAGES.includes(value.stage) || !POINTS.includes(value.point)
  || !Number.isFinite(Date.parse(value.capturedAt)) || !['reported_by_make','backend_observation','provider_http_observation'].includes(value.source))return null;
 const comparison=value.comparison===undefined?null:readInputComparison(value.comparison);
 if(value.comparison!==undefined && !comparison)return null;
 const allowed=FIELDS[value.stage];
 const rows=Array.isArray(value.fields)?value.fields.filter(f=>allowed.includes(f?.name) && STATUSES.has(f.status)).map(f=>({
  name:f.name,expected:['Hidden','Missing','POST','GET','true','false'].includes(f.expected)||/^•••• \d{4}$/.test(f.expected || '')?f.expected:'Hidden',
  observed:['Hidden','Missing','Not echoed','POST','GET','true','false'].includes(f.observed)||/^•••• \d{4}$/.test(f.observed || '')?f.observed:'Hidden',status:f.status,
 })):[];
 return {version:1,id:value.id,sessionId:value.sessionId,attemptId:value.attemptId,businessHash:value.businessHash,proofHash:value.proofHash,stage:value.stage,point:value.point,
  capturedAt:new Date(value.capturedAt).toISOString(),source:value.source,
  traceId:UUID.test(value.traceId || '')?value.traceId:null,requestId:UUID.test(value.requestId || '')?value.requestId:null,
  providerRequestId:UUID.test(value.providerRequestId || '')||/^RQ[a-f0-9]{32}$/i.test(value.providerRequestId || '')?value.providerRequestId:null,
  // Make's execution identifier is useful for navigation, not independent proof.
  makeExecutionId:/^[a-f0-9]{32}$/.test(value.makeExecutionId || '')?value.makeExecutionId:null,
  httpStatus:Number.isInteger(value.httpStatus)&&value.httpStatus>=100&&value.httpStatus<=599?value.httpStatus:null,
  elapsedMs:Number.isFinite(value.elapsedMs)?Math.max(0,Math.min(3600000,Math.round(value.elapsedMs))):null,
  code:signupDiagnosticError({code:value.code}).code || null,
  codeReference:/^[a-f0-9]{12}$/.test(value.codeReference||'')?value.codeReference:null,
  detail:typeof value.detail==='string'?redactDetail(value.detail,signupDiagnosticError({code:value.code}).code?[]:[value.code]):null,
  outcome:['prepared_not_sent_proof','received_by_backend','dispatch_attempted_not_receipt','response_received','uncertain','make_reported_failure'].includes(value.outcome)?value.outcome:'uncertain',
  ...(comparison?{comparison}:{}),fields:rows,
  extraFields:Number.isSafeInteger(value.extraFields)?Math.max(0,Math.min(1000,value.extraFields)):0,
  retryAllowed:false,providerReceivedFieldsProven:false};
}
function createExecutionEvidence({enabled=()=>false,getSecret=()=>'',getPrisma=()=>null,clock=Date.now,maxPending=12,readTimeoutMs=1500}={}) {
 const scope=new AsyncLocalStorage(),responses=new WeakMap(),requests=new WeakMap(),failedRequests=new WeakSet(),memory=new Map(),pending=new Set();
 let dropped=0,reading=0;
 const active=()=>enabled()===true;
 const mac=(id,time,attempt,proof)=>crypto.createHmac('sha256',getSecret()).update(['execution-evidence-v1',id,time,attempt,proof.idempotencyKey,proof.contextHash].join('\0')).digest('hex');
 function issue(attemptId,proof) {
  if(!active() || !validAttempt(attemptId) || !HASH.test(proof?.idempotencyKey || '') || !HASH.test(proof?.contextHash || '') || !getSecret())return null;
  const id=crypto.randomUUID(),issuedAt=String(clock());return {id,issuedAt,token:mac(id,issuedAt,attemptId,proof)};
 }
 function verify(observation,attemptId,proof) {
  try {
   if(!active() || !validAttempt(attemptId) || !HASH.test(proof?.idempotencyKey || '') || !HASH.test(proof?.contextHash || '')
    || !UUID.test(observation?.id || '') || !/^\d{13}$/.test(observation?.issuedAt || '') || !HASH.test(observation?.token || '') || !getSecret())return false;
   const age=clock()-Number(observation.issuedAt);
   return age>=-5000 && age<=86400000 && crypto.timingSafeEqual(Buffer.from(observation.token),Buffer.from(mac(observation.id,observation.issuedAt,attemptId,proof)));
  } catch { return false; }
 }
 function publish(event) {
  // Sanitize before retaining anything or beginning a database operation.
  const safe=readEvent(event);if(!active() || !safe)return null;
  memory.set(safe.id,{...safe,persistence:'pending'});while(memory.size>300)memory.delete(memory.keys().next().value);
  if(pending.size>=maxPending){memory.set(safe.id,{...safe,persistence:'not_saved'});dropped++;return safe.id;}
  const writer=Promise.resolve().then(()=>getPrisma()?.runtimeStore?.create({data:{key:PREFIX+safe.id,data:safe}})).then(result=>{
   const row=memory.get(safe.id);if(row)row.persistence=result?'saved':'not_saved';
  },()=>{const row=memory.get(safe.id);if(row)row.persistence='not_saved';}).finally(()=>pending.delete(writer));
  pending.add(writer);return safe.id;
 }
 function context({attemptId,proof,observation,stage,traceId,privateValues=[]}) {
  if(!STAGES.includes(stage) || !verify(observation,attemptId,proof))return null;
  return {attemptId,stage,sessionId:observation.id,traceId:UUID.test(traceId || '')?traceId:null,
   businessHash:digest('execution-business-v1\0'+proof.idempotencyKey),proofHash:digest('execution-proof-v1\0'+proof.idempotencyKey+'\0'+proof.contextHash),privateValues};
 }
 function event(ctx,point,extra) {
  if(!ctx)return null;
  return publish({version:1,id:crypto.randomUUID(),capturedAt:new Date(clock()).toISOString(),...ctx,privateValues:undefined,point,
   source:point.startsWith('make_')?'reported_by_make':point.startsWith('backend_')?'backend_observation':'provider_http_observation',...extra});
 }
 function recordInputs(ctx,comparison,{point='backend_received',makeExecutionId=null,error}={}) {
  if(!['make_prepared','make_error','backend_received'].includes(point))return null;
  const safe=readInputComparison(comparison);if(!safe || safe.stage!==ctx?.stage)return null;
  const diagnostic=signupDiagnosticError(error || {});
  return event(ctx,point,{comparison:safe,makeExecutionId,outcome:point==='backend_received'?'received_by_backend':point==='make_error'?'make_reported_failure':'prepared_not_sent_proof',
   code:diagnostic.code,codeReference:diagnostic.reference,detail:error?redactDetail(error.message,[...ctx.privateValues,...(!diagnostic.code?[error.code,error.providerCode]:[])]):null});
 }
 function run(ctx,work){return active() && ctx?scope.run(ctx,work):work();}
 function bindRequest(req,{attemptId,payload,traceId,comparison}) {
  try {const ctx=context({attemptId,proof:payload?.provisioning,observation:sessionHeaders(req),stage:comparison?.stage,traceId,
    privateValues:[...privateStrings(payload),...privateStrings(req.headers),getSecret(),
     ...Object.entries(process.env).filter(([k])=>/secret|token|password|key|url/i.test(k)).map(([,v])=>v)]});
   if(ctx){requests.set(req,ctx);recordInputs(ctx,comparison);}return Boolean(ctx);
  }catch{return false;}
 }
 function updateRequest(req,comparison){try{return recordInputs(requests.get(req),comparison);}catch{return null;}}
 function recordFailure(req,error){
  try{const ctx=requests.get(req);if(!ctx||failedRequests.has(req))return null;
   const diagnostic=signupDiagnosticError(error);
   failedRequests.add(req);return event(ctx,'backend_error',{outcome:'uncertain',code:diagnostic.code,codeReference:diagnostic.reference,
    detail:redactDetail(error?.providerDetail||error?.message,[...ctx.privateValues,...(!diagnostic.code?[error.code,error.providerCode]:[])])});
  }catch{return null;}
 }
 function providerRoute(url,method) {
  try { const u=new URL(url);if(method!=='POST'&&method!=='PATCH')return null;
   if(u.hostname==='api.twilio.com' && /\/IncomingPhoneNumbers\.json$/.test(u.pathname) && method==='POST')return 'purchase';
   if(u.hostname==='api.vapi.ai' && /^\/assistant(?:\/[a-z0-9-]+)?$/i.test(u.pathname))return 'assistant-create';
   if(u.hostname==='api.vapi.ai' && u.pathname==='/phone-number/import/twilio' && method==='POST')return 'assistant-import';
  } catch {}return null;
 }
 async function observedFetch(url,options={},fetchImpl=global.fetch) {
  let ctx,stage,body,privateValues,observe=false;
  const began=performance.now(),requestId=crypto.randomUUID();
  try {
   ctx=scope.getStore();stage=providerRoute(url,String(options.method || 'GET').toUpperCase());
   observe=active() && Boolean(ctx) && stage===ctx.stage;
   if(observe){body=parsedBody(stage,options);
  // The raw object is transient and used only for echo comparisons/redaction.
   privateValues=[...ctx.privateValues,...privateStrings(body),...privateStrings(options.headers)];}
  }catch{observe=false;}
  if(!observe)return fetchImpl(url,options);
  try { event(ctx,'provider_request',{requestId,fields:providerFields(stage,body),extraFields:Object.keys(body || {}).filter(k=>!FIELDS[stage].includes(k)).length,outcome:'dispatch_attempted_not_receipt'}); } catch {}
  let response;
  try { response=await fetchImpl(url,options); }
  catch(error){try{const diagnostic=signupDiagnosticError(error);event(ctx,'provider_error',{requestId,outcome:'uncertain',elapsedMs:performance.now()-began,code:diagnostic.code,codeReference:diagnostic.reference,detail:redactDetail(error.message,[...privateValues,...(!diagnostic.code?[error.code,error.providerCode]:[])])});}catch{}throw error;}
  try {const providerRequestId=response.headers?.get('x-request-id')||response.headers?.get('twilio-request-id')||null;
   responses.set(response,{ctx,requestId,body,privateValues,began,providerRequestId});event(ctx,'provider_response',{requestId,providerRequestId,httpStatus:response.status,elapsedMs:performance.now()-began,outcome:'response_received'});}catch{}
  return response;
 }
 function responseBody(response,data) {
  try {const state=responses.get(response);if(!state)return;responses.delete(response);
   const {ctx,requestId,body,privateValues,began,providerRequestId}=state;
   const diagnostic=signupDiagnosticError({code:String(data?.code || ''),httpStatus:response.status});
   event(ctx,'provider_response',{requestId,providerRequestId,httpStatus:response.status,elapsedMs:performance.now()-began,outcome:'response_received',fields:providerFields(ctx.stage,body,data),
    code:diagnostic.code,codeReference:diagnostic.reference,
    detail:response.ok?null:redactDetail(data?.message || data?.error?.message,[...privateValues,...(!diagnostic.code?[String(data?.code||'')]:[])])});
  } catch {} // Never consume, replace, retry or change a provider response.
 }
 async function read(attemptId,businessKey) {
  if(!active())return {enabled:false,events:[],coverage:'disabled',failureReport:require('./signupProviderFailures').buildReport({enabled:false,events:[]},{attemptId})};
  if(!validAttempt(attemptId) || !HASH.test(businessKey || ''))throw Error('EXECUTION_EVIDENCE_IDENTITY_REQUIRED');
  const businessHash=digest('execution-business-v1\0'+businessKey),events=new Map();let durableRead='available';
  let timer,hasMore=false;
  try {
   // Bound waiting AND outstanding reads. A timed-out query is not cancelled or
   // retried; its admission slot stays occupied until the original query settles.
   if(reading>=2)throw Error('EVIDENCE_READ_BUSY');
   reading++;
   const query=Promise.resolve().then(()=>getPrisma().runtimeStore.findMany({where:{key:{startsWith:PREFIX},AND:[{data:{path:['attemptId'],equals:attemptId}},{data:{path:['businessHash'],equals:businessHash}}]},orderBy:{createdAt:'desc'},take:301})).finally(()=>reading--);
   const rows=await Promise.race([query,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('EVIDENCE_READ_TIMEOUT')),Math.max(10,Math.min(5000,readTimeoutMs)));})]);
   hasMore=rows.length>300;
   for(const row of rows.slice(0,300)){const safe=readEvent(row.data);if(safe && safe.attemptId===attemptId && safe.businessHash===businessHash)events.set(safe.id,{...safe,persistence:'saved'});}
  } catch {durableRead='unavailable';}finally{clearTimeout(timer);}
  for(const value of memory.values())if(value.attemptId===attemptId && value.businessHash===businessHash && !events.has(value.id))events.set(value.id,{...readEvent(value),persistence:value.persistence});
  const result={enabled:true,events:[...events.values()].sort((a,b)=>a.capturedAt.localeCompare(b.capturedAt)),coverage:durableRead,dropped,hasMore,
   limitation:'A prepared snapshot is not transmission proof. A response proves an HTTP reply, not full setup. Non-echoed provider fields remain unknown. Missing evidence is not a missing-field diagnosis. No automatic retry.'};
  return {...result,failureReport:require('./signupProviderFailures').buildReport(result,{attemptId})};
 }
 return {active,issue,verify,context,recordInputs,run,bindRequest,updateRequest,recordFailure,runRequest:(req,work)=>run(requests.get(req),work),observedFetch,responseBody,read,flush:()=>Promise.all([...pending])};
}
module.exports={PREFIX,STAGES,POINTS,ROUTES,FIELDS,fieldStatus,readEvent,sessionHeaders,assertRequiredInputs,createExecutionEvidence};
