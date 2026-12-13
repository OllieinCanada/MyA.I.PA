'use strict';
// Projection of existing scoped observations only. No new store, provider call or recovery.
const crypto=require('node:crypto');
const {readEvent,fieldStatus}=require('./signupExecutionEvidence');
const {signupDiagnosticError}=require('./signupDiagnosticError');
const {redactDetail}=require('./signupAssistantError');
const STAGES={purchase:['Twilio','Buy phone number'],'assistant-create':['Vapi','Create assistant'],'assistant-import':['Vapi','Connect existing Twilio number']};
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure=e=>e.point==='provider_error'||e.point.endsWith('_error')||e.point==='provider_response'&&e.httpStatus>=400;
const scope=e=>[e.attemptId,e.businessHash,e.proofHash,e.sessionId,e.stage].join(':');
const statusLabels={present:'Present; provider acceptance not proven',match:'Matches the named check',missing:'Missing',invalid:'Invalid',mismatch:'Does not match',not_checked:'Not checked',not_echoed:'Not echoed by provider'};
function inputChecks(event){
 const rows=event?.comparison?.rows?.map(r=>({name:r.key,status:fieldStatus(r)}))||event?.fields||[];
 return rows.map(r=>({name:r.name,status:r.status,result:statusLabels[r.status]||'Not checked'}));
}
function reason(event,provider){
 const detail=redactDetail(event.detail||'');
 if(provider==='Vapi'&&event.stage==='assistant-import'&&event.httpStatus===400&&/already in use by another org(?:ani[sz]ation)?\b/i.test(detail))return {
  category:'number_registered_to_other_organization',explanation:'Vapi says this number is already registered to another Vapi organization.',
  nextAction:'Ask Vapi to inspect the existing number association and ownership history. The other organization and the reason for that association are not established here.'};
 if(event.point==='provider_error')return {category:'provider_connection_error',explanation:'The provider request did not return a confirmed HTTP response. Its external outcome is unknown.',nextAction:'Inspect the existing resource and provider request history before choosing a recovery action.'};
 return {category:'recorded_error',explanation:signupDiagnosticError({code:event.code,httpStatus:event.httpStatus}).message,
  nextAction:'Compare this request, its input checks and existing receipts. The recorded error may not establish the complete root cause.'};
}
function normalizedDetail(text){return redactDetail(text||'').toLowerCase()
 .replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/g,'[id]')
 .replace(/\+?\d[\d ().-]{8,}\d/g,'[number]').replace(/\b\d{7,}\b/g,'[number]').replace(/\s+/g,' ').trim();}
function buildReport(input={}, {attemptId}={}){
 const supplied=Array.isArray(input.events)?input.events:[],raw=supplied.slice(-300),events=raw.map(v=>{const e=readEvent(v);return e?{...e,persistence:v.persistence==='saved'?'saved':'not_confirmed'}:null;}).filter(Boolean);
 const candidate=attemptId||events[0]?.attemptId||null,identity=/^signup_[a-f0-9]{32}$/.test(candidate||'')?candidate:null;
 const mismatch=candidate!==identity||events.some(e=>e.attemptId!==identity)||new Set(events.map(e=>e.businessHash)).size>1;
 const partial=input.hasMore===true||supplied.length>300||input.dropped>0||events.length!==raw.length||events.some(e=>e.persistence!=='saved');
 const coverage=mismatch?'identity_mismatch':input.coverage==='unavailable'?'unavailable':input.enabled===false?'disabled':partial?'partial':'available';
 const report={version:1,readOnly:true,attemptId:identity,coverage,complete:coverage==='available',failures:[],groups:[],acceptedSteps:[],
  limitation:'This is retained evidence, not a live provider check or proof that setup completed. A matching signature is a matching recorded pattern, not a proven shared root cause. No retry, purchase, message or provider change is performed.'};
 if(mismatch)return report;
 const accepted=new Map();for(const e of events)if(e.source==='provider_http_observation'&&e.point==='provider_response'&&e.httpStatus>=200&&e.httpStatus<300&&e.requestId){
  accepted.set(scope(e)+':'+e.requestId,{provider:STAGES[e.stage][0],operation:STAGES[e.stage][1],httpStatus:e.httpStatus,capturedAt:e.capturedAt,evidenceId:e.id,persistence:e.persistence});
 }
 report.acceptedSteps=[...accepted.values()].slice(-10);
 const byRequest=new Map(),standalone=[];
 for(const e of events.filter(failure)){
  if(e.requestId&&e.point.startsWith('provider_')){
   const key=scope(e)+':'+e.requestId,old=byRequest.get(key);
   // Headers and parsed response body are two observations of one request.
   if(!old||e.detail&&!old.detail||Boolean(e.detail)===Boolean(old.detail)&&e.capturedAt>=old.capturedAt)byRequest.set(key,e);
  }else standalone.push(e);
 }
 const failures=[...byRequest.values()];
 for(const original of [...failures,...standalone]){
  const siblings=events.filter(e=>scope(e)===scope(original));
  const sameTrace=original.traceId?siblings.filter(e=>e.traceId===original.traceId):[];
  const providerFailures=failures.filter(e=>scope(e)===scope(original)&&original.traceId&&e.traceId===original.traceId);
  // Suppress a backend wrapper only when its one exact request is established.
  // Make reports remain distinct unless a future capture provides an exact link.
  const providerCode=e=>/^(?:VAPI_|TWILIO_|PROVIDER_)/.test(e.code||'');
  if(original.point==='backend_error'&&providerFailures.length===1&&providerCode(original))continue;
  const linkedCode=providerFailures.length===1&&original.point.startsWith('provider_')?sameTrace.filter(e=>e.point==='backend_error'&&providerCode(e)):[];
  const codes=[...new Set(linkedCode.map(e=>e.code))];
  const event={...original,code:original.code||(codes.length===1?codes[0]:null)};
  const provider=original.source==='provider_http_observation'?STAGES[event.stage][0]:original.point==='make_error'?'Make':'Backend';
  const why=reason(event,provider),codeSource=original.code?'recorded_on_event':event.code?'same_backend_request':'not_captured';
  const request=original.requestId?siblings.find(e=>e.point==='provider_request'&&e.requestId===original.requestId):null;
  const backendInputs=sameTrace.filter(e=>e.point==='backend_received'&&e.comparison&&e.capturedAt<=original.capturedAt).sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt));
  const latestInputs=backendInputs.filter(e=>e.capturedAt===backendInputs[0]?.capturedAt);
  const backendInput=original.point==='backend_error'&&new Set(latestInputs.map(e=>JSON.stringify(inputChecks(e)))).size===1?latestInputs[0]:null;
  const input=request||backendInput||original,checks=inputChecks(input);
  const fingerprint='spf1_'+hash([provider,event.stage,original.point==='provider_response'?'http':original.point,event.httpStatus,event.code,event.codeReference||null,why.category,
   why.category==='recorded_error'?normalizedDetail(event.detail):null]).slice(0,24);
  report.failures.push({id:original.id,signature:fingerprint,provider,operation:STAGES[event.stage][1],stage:event.stage,code:event.code,
   codeReference:event.codeReference||null,codeSource,httpStatus:event.httpStatus,category:why.category,explanation:why.explanation,
   safeDetail:redactDetail(event.detail||''),nextAction:why.nextAction,capturedAt:event.capturedAt,requestId:event.requestId,
   backendRequestId:event.traceId,providerRequestId:event.providerRequestId,evidenceId:event.id,persistence:event.persistence,
   codePersistence:codeSource==='same_backend_request'&&linkedCode.some(e=>e.persistence!=='saved')?'not_confirmed':event.persistence,
   inputChecks:checks,inputEvidenceId:request?.id||backendInput?.id||null,inputPersistence:input.persistence,
   inputIssueCount:checks.filter(c=>['missing','invalid','mismatch'].includes(c.status)).length,
   confidence:original.source==='provider_http_observation'?'recorded_provider_result':'reported_failure',retryAllowed:false});
 }
 report.failures.sort((a,b)=>Number(b.confidence==='recorded_provider_result')-Number(a.confidence==='recorded_provider_result')||b.capturedAt.localeCompare(a.capturedAt)||a.id.localeCompare(b.id));
 const groups=new Map();for(const f of report.failures){const group=groups.get(f.signature)||{signature:f.signature,provider:f.provider,operation:f.operation,code:f.code,category:f.category,count:0,evidenceIds:[]};group.count++;group.evidenceIds.push(f.evidenceId);groups.set(f.signature,group);}
 report.groups=[...groups.values()];return report;
}
module.exports={buildReport,normalizedDetail};
