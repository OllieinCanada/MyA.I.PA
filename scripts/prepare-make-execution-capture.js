'use strict';
// Pure preparation. No API client, trigger, credential loader or apply mode.
// Local structural checks are NOT proof of Make's runtime mapping engine.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {REPORT_ROUTE}=require('../server/signupExecutionCapture');
const {ROUTES}=require('../server/signupExecutionEvidence');
const checksum=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const EXPECTED={9:['purchase',['areaCode','region','voiceUrl','voiceMethod','idempotencyKey','contextHash']],
 25:['assistant-create',['idempotencyKey','contextHash','assignedPhone']],28:['assistant-import',['idempotencyKey','contextHash','twilioPhoneNumber','assistantId']]};
function prepare(blueprint,{expectedChecksum}={}) {
 assert.equal(checksum(blueprint),expectedChecksum,'Fresh exact-source checksum required');
 assert.ok(Array.isArray(blueprint.flow),'Blueprint flow required');
 const next=structuredClone(blueprint),ids=new Set();
 const walk=flow=>{for(const m of flow){assert.ok(Number.isSafeInteger(m.id)&&!ids.has(m.id),'Unique module IDs required');ids.add(m.id);if(m.onerror)walk(m.onerror);assert.ok(!m.routes,'Branching blueprints require separate review');}};
 walk(next.flow);let id=Math.max(...ids)+1;
 const resume=()=>({id:id++,module:'builtin:Resume',version:1,parameters:{},mapper:{statusCode:204,data:{reportOnly:true,persisted:false,code:'EVIDENCE_LOG_UNAVAILABLE'},headers:[]}});
 const observationHeaders=[{name:'x-myaipa-observation-id',value:'{{21.observation.id}}'},
  {name:'x-myaipa-observation-time',value:'{{21.observation.issuedAt}}'},{name:'x-myaipa-observation-token',value:'{{21.observation.token}}'}];
 const flow=[];
 for(const module of next.flow){
  const definition=EXPECTED[module.id];if(!definition){flow.push(module);continue;}
  const [stage,names]=definition,m=module.mapper;
  assert.equal(module.module,'http:ActionSendData');assert.equal(module.version,3);
  assert.equal(m.url,'https://api.myaipa.ca'+ROUTES[stage]);assert.equal(m.method.toLowerCase(),'post');
  assert.equal(m.bodyType,'multipart_form_data','JSON transport needs its own reviewed capture builder');
  assert.deepEqual(m.formDataFields,[],'Only the known empty-body query contract is supported');
  assert.deepEqual(m.qs.map(q=>q.name).sort(),[...names].sort(),'Unexpected or missing original input fields');
  assert.ok(m.qs.every(q=>typeof q.value==='string'),'Ambiguous input types require review');
  assert.deepEqual(m.headers.map(h=>h.name.toLowerCase()).sort(),['x-myaipa-integration-key','x-provisioning-token']);
  assert.ok(module.onerror?.length && module.onerror.every(h=>h.module==='gateway:WebhookRespond'),'Existing failure response must remain terminal');
  const originalHeaders=structuredClone(m.headers);
  m.headers.push(...structuredClone(observationHeaders));
  const report=point=>({id:id++,module:'http:ActionSendData',version:3,parameters:{handleErrors:true},mapper:{
   url:'https://api.myaipa.ca'+REPORT_ROUTE,method:'post',headers:[...structuredClone(originalHeaders),...structuredClone(observationHeaders)],
   qs:[...structuredClone(m.qs),{name:'evidenceStage',value:stage},{name:'evidencePoint',value:point}],
   bodyType:'raw',contentType:'text/plain',data:point==='make_error'?require('../server/makeExecutionError').mapping(module.id):'',
   parseResponse:true,timeout:'5',gzip:true,useQuerystring:false,serializeUrl:false,useMtls:false,shareCookies:false,
   followRedirect:false,followAllRedirects:false,rejectUnauthorized:true},onerror:[resume()]});
  const before=report('make_prepared'),failure=report('make_error');
  module.onerror.unshift(failure);flow.push(before,module);
 }
 assert.equal(flow.filter(m=>m.module==='http:ActionSendData'&&m.mapper.url==='https://api.myaipa.ca'+REPORT_ROUTE).length,3,'All three fixed stages must be present');
 next.flow=flow;
 return {blueprint:next,sourceChecksum:expectedChecksum,resultChecksum:checksum(next),productionChanged:false,
  makeEngineValidated:false,providerCalls:0,signupReplays:0,messages:0,
  prerequisites:['Module 21 must expose observation.id, observation.issuedAt and observation.token from the handoff JSON; external Parse JSON schemas are not modified by this builder.',
   'Validate the report modules and logger-only Resume schema in a provider-disabled Make clone. Local object checks are not a Make-engine test.'],
  review:'Only reporting modules may resume. Original provider failures remain terminal. Review the logger-only Resume schema in a provider-disabled Make clone before live application. No automatic apply is implemented.'};
}
module.exports={checksum,prepare};
if(require.main===module){console.error('Library-only preparation. No live Make request, export of credentials, or apply mode is supported.');process.exitCode=1;}
