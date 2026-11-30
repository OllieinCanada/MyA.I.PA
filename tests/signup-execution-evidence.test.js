'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {EventEmitter}=require('node:events');
const {normalizeSignupProvisioningPayload}=require('../server/signupProvisioning');
const {contextStoreKey}=require('../server/signupProvisioningContext');
const {createExecutionEvidence,assertRequiredInputs,ROUTES,readEvent}=require('../server/signupExecutionEvidence');
const {createReportHandler}=require('../server/signupExecutionCapture');
const {createProvisioningRequestTrace}=require('../server/provisioningRequestTrace');
const {buildInputComparison}=require('../server/signupInputComparison');
const {workbookRows}=require('../server/signupExecutionWorkbook');
const {prepare,checksum}=require('../scripts/prepare-make-execution-capture');
const secret='SYNTHETIC_SIGNING_SECRET_NEVER_EXPORTED';
function fixture({enabled=true,failWrites=false,maxPending=100}={}){
 const payload=normalizeSignupProvisioningPayload({business:{name:'Private fixture business'},owner:{email:'fixture@example.test',phone:'+19055550123'}},{signingSecret:secret});
 const attemptId='signup_'+'a'.repeat(32),proof=payload.provisioning,rows=new Map(),writes=[];let locks=0;
 rows.set(contextStoreKey(proof.idempotencyKey),{payload,contextHash:proof.contextHash,signupEventKey:attemptId});
 const prisma={runtimeStore:{create:async({data})=>{writes.push(data);if(failWrites)throw Error('database unavailable');rows.set(data.key,structuredClone(data.data));return data;},
  findUnique:async({where})=>rows.has(where.key)?{data:rows.get(where.key)}:null,
  findMany:async({where})=>[...rows].filter(([key,data])=>key.startsWith(where.key.startsWith)&&where.AND.every(c=>data[c.data.path[0]]===c.data.equals)).map(([key,data])=>({key,data}))},
  $transaction(){locks++;throw Error('Reporting must not lock/claim');}};
 const evidence=createExecutionEvidence({enabled:()=>enabled,getSecret:()=>secret,getPrisma:()=>prisma,maxPending});
 const observation=evidence.issue(attemptId,proof),headers={'x-myaipa-integration-key':'SYNTHETIC_CONNECTION_SECRET','x-provisioning-token':proof.authorizationToken,
  ...(observation?{'x-myaipa-observation-id':observation.id,'x-myaipa-observation-time':observation.issuedAt,'x-myaipa-observation-token':observation.token}:{})};
 const req=Object.assign(new EventEmitter(),{path:ROUTES.purchase,method:'POST',headers,body:{},query:{idempotencyKey:proof.idempotencyKey,contextHash:proof.contextHash,
  areaCode:proof.preferredAreaCode,region:proof.preferredRegion,voiceUrl:'https://example.invalid/PRIVATE_WEBHOOK_SECRET',voiceMethod:'POST'},signupProvisioningAttemptId:attemptId});
 const ctx=evidence.context({attemptId,proof,observation,stage:'purchase',traceId:crypto.randomUUID(),privateValues:[secret,'SYNTHETIC_CONNECTION_SECRET','PRIVATE_WEBHOOK_SECRET']});
 return {payload,attemptId,proof,rows,writes,prisma,evidence,observation,headers,req,ctx,locks:()=>locks};
}
const safeText=value=>assert.doesNotMatch(JSON.stringify(value),/SYNTHETIC_(?:SIGNING|CONNECTION)|PRIVATE_WEBHOOK|fixture@example|19055550123|Private fixture business|twilioAuthToken["']?:["']?[a-f0-9]{32}/);
function reply(){return{statusCode:200,set(){return this;},status(status){this.statusCode=status;return this;},json(body){this.body=body;return this;}};}
async function report(f,req=f.req){req.query={...req.query,evidenceStage:'purchase',evidencePoint:'make_prepared'};const res=reply();
 await createReportHandler({evidence:f.evidence,prisma:f.prisma,connectionValid:r=>r.headers['x-myaipa-integration-key']==='SYNTHETIC_CONNECTION_SECRET',getSigningSecret:()=>secret,
  parseAuthorization:r=>({...f.proof,authorizationToken:r.headers['x-provisioning-token']})})(req,res);return res;}

test('disabled by default: no session, no writes, identical response and one unchanged transport call',async()=>{
 const f=fixture({enabled:false});assert.equal(f.observation,null);let calls=0;const options={method:'POST',body:'raw'};
 const result={status:201},returned=await f.evidence.observedFetch('https://api.twilio.com/test',options,(url,value)=>{calls++;assert.equal(value,options);return result;});
 assert.equal(returned,result);assert.equal(calls,1);assert.equal(f.writes.length,0);assert.equal((await f.evidence.read(f.attemptId,f.proof.idempotencyKey)).coverage,'disabled');
});
test('session is bound to the exact signup, context and time, not names or number endings',()=>{
 const f=fixture();assert.equal(f.evidence.verify(f.observation,f.attemptId,f.proof),true);
 assert.equal(f.evidence.verify(f.observation,'signup_'+'b'.repeat(32),f.proof),false);
 assert.equal(f.evidence.verify(f.observation,f.attemptId,{...f.proof,contextHash:'c'.repeat(64)}),false);
 assert.equal(f.evidence.verify({...f.observation,issuedAt:'1000000000000'},f.attemptId,f.proof),false);
 assert.equal(f.evidence.verify({...f.observation,token:'a'.repeat(64)},f.attemptId,f.proof),false);
});
test('reporting saves only redacted field comparisons and never takes a context lock or invokes provider work',async()=>{
 const f=fixture(),res=await report(f);assert.equal(res.statusCode,202);assert.equal(res.body.persisted,false);assert.equal(res.body.providerCallsAllowed,false);
 await f.evidence.flush();const result=await f.evidence.read(f.attemptId,f.proof.idempotencyKey);assert.equal(result.events.length,1);
 const event=result.events[0];assert.equal(event.point,'make_prepared');assert.equal(event.source,'reported_by_make');assert.equal(event.outcome,'prepared_not_sent_proof');
 assert.equal(event.persistence,'saved');assert.equal(event.comparison.rows.find(r=>r.key==='areaCode').comparison,'match');assert.equal(f.locks(),0);safeText(result);
});
test('a missing field is named; invalid authentication or another session cannot create a linked report',async()=>{
 const f=fixture();delete f.req.query.region;await report(f);await f.evidence.flush();
 const event=(await f.evidence.read(f.attemptId,f.proof.idempotencyKey)).events[0];assert.equal(event.comparison.rows.find(r=>r.key==='region').format,'missing');
 const before=f.writes.length;f.req.headers['x-myaipa-observation-token']='b'.repeat(64);assert.equal((await report(f)).statusCode,401);
 f.req.headers['x-myaipa-integration-key']='wrong';assert.equal((await report(f)).statusCode,401);assert.equal(f.writes.length,before);
});
test('required-input guard stops a missing, unresolved or conflicting field before any provider callback',()=>{
 const f=fixture();assert.doesNotThrow(()=>assertRequiredInputs(f.req,f.payload));let providerCalls=0;
 for(const change of [r=>delete r.query.region,r=>r.query.areaCode='{{21.unresolved}}',r=>r.body={areaCode:'365'}]){
  const req={...f.req,query:{...f.req.query},body:{}};change(req);
  assert.throws(()=>{assertRequiredInputs(req,f.payload);providerCalls++;},e=>e.code==='PROVISIONING_REQUIRED_INPUT_INVALID'&&e.missingOrInvalidFields.length>0);
 }assert.equal(providerCalls,0);
});
test('real trace hooks link prepared/received/provider events and compare only provider-echoed fields',async()=>{
 const f=fixture();await report(f);const trace=createProvisioningRequestTrace({write(){},executionEvidence:f.evidence});
 const res=Object.assign(new EventEmitter(),{setHeader(){}});trace.middleware(f.req,res,()=>{});trace.checkpoint(f.req,'connection_verified');trace.verifiedProof(f.req,f.proof);trace.bindSignup(f.req,f.attemptId);trace.captureInputs(f.req,f.payload);
 const body={PhoneNumber:'+12895550123',FriendlyName:'private-label',VoiceUrl:'https://example.invalid/PRIVATE_WEBHOOK_SECRET',VoiceMethod:'POST'};
 let calls=0;const response=await trace.step(f.req,'provider_dispatch',()=>f.evidence.observedFetch('https://api.twilio.com/2010-04-01/Accounts/AC'+ 'd'.repeat(32)+'/IncomingPhoneNumbers.json',
  {method:'POST',headers:{Authorization:'Basic SYNTHETIC_CONNECTION_SECRET'},body:new URLSearchParams(body).toString()},async()=>{calls++;return new Response(JSON.stringify({sid:'PN'+'e'.repeat(32),phone_number:body.PhoneNumber,voice_method:'POST'}),{status:201});}));
 const returned=await response.json();f.evidence.responseBody(response,returned);await f.evidence.flush();const result=await f.evidence.read(f.attemptId,f.proof.idempotencyKey);
 assert.equal(calls,1);assert.deepEqual(new Set(result.events.map(e=>e.sessionId)),new Set([f.observation.id]));
 assert.ok(result.events.some(e=>e.point==='backend_received'));const echo=result.events.filter(e=>e.point==='provider_response').at(-1);
 assert.equal(echo.httpStatus,201);assert.equal(echo.fields.find(r=>r.name==='PhoneNumber').status,'match');
 assert.equal(echo.fields.find(r=>r.name==='VoiceUrl').status,'not_echoed');assert.equal(echo.providerReceivedFieldsProven,false);safeText(result);safeText(workbookRows(result));
});
test('provider refusal and network uncertainty preserve original results without retry, even if evidence storage fails',async()=>{
 const f=fixture({failWrites:true});let calls=0;const original=Object.assign(Error('reset SYNTHETIC_CONNECTION_SECRET'),{code:'ECONNRESET'});
 await assert.rejects(f.evidence.run(f.ctx,()=>f.evidence.observedFetch('https://api.twilio.com/2010-04-01/Accounts/ACx/IncomingPhoneNumbers.json',
  {method:'POST',body:'PhoneNumber=%2B12895550123'},async()=>{calls++;throw original;})),e=>e===original);
 await f.evidence.flush();const result=await f.evidence.read(f.attemptId,f.proof.idempotencyKey);assert.equal(calls,1);
 assert.equal(result.events.at(-1).outcome,'uncertain');assert.equal(result.events.at(-1).persistence,'not_saved');safeText(result);
});
test('durable events survive a new evidence service; another signup or business cannot read them',async()=>{
 const f=fixture();await report(f);await f.evidence.flush();const restarted=createExecutionEvidence({enabled:()=>true,getSecret:()=>secret,getPrisma:()=>f.prisma});
 assert.equal((await restarted.read(f.attemptId,f.proof.idempotencyKey)).events.length,1);
 assert.equal((await restarted.read('signup_'+'c'.repeat(32),f.proof.idempotencyKey)).events.length,0);
 assert.equal((await restarted.read(f.attemptId,'f'.repeat(64))).events.length,0);
});
test('twenty concurrent synthetic sessions stay separate and use only injected transports, never global network',async()=>{
 const f=fixture({maxPending:200}),native=global.fetch;let calls=0;global.fetch=()=>{throw Error('UNEXPECTED_NETWORK');};
 try {await Promise.all(Array.from({length:20},async()=>{const observation=f.evidence.issue(f.attemptId,f.proof),ctx=f.evidence.context({...f.ctx,attemptId:f.attemptId,proof:f.proof,observation,stage:'assistant-import'});
  const payload={twilioPhoneNumber:'+12895550123',twilioAccountSid:'AC'+'a'.repeat(32),twilioAuthToken:'b'.repeat(32),assistantId:crypto.randomUUID(),name:'private',smsEnabled:false};
  const response=await f.evidence.run(ctx,()=>f.evidence.observedFetch('https://api.vapi.ai/phone-number/import/twilio',{method:'POST',body:JSON.stringify(payload)},async()=>{calls++;return new Response(JSON.stringify({id:crypto.randomUUID(),assistantId:payload.assistantId,number:payload.twilioPhoneNumber}),{status:201});}));
  f.evidence.responseBody(response,await response.json());}));await f.evidence.flush();
  const result=await f.evidence.read(f.attemptId,f.proof.idempotencyKey);assert.equal(calls,20);assert.equal(new Set(result.events.map(e=>e.sessionId)).size,20);safeText(result);
 }finally{global.fetch=native;}
});
test('export rejects arbitrary raw events and never turns absent observations into green checks',()=>{
 assert.throws(()=>workbookRows({events:[{rawBody:'SECRET'}]}),/UNTRUSTED/);
 const empty=workbookRows({events:[]});assert.equal(empty.sheets.Twilio.length,1);assert.equal(empty.liveConnected,false);assert.equal(readEvent({}),null);
});

test('actual purchase route blocks a named missing input before its claim or fake purchase',async()=>{
 const f=require('./helpers/provisioning-error-route-fixture').fixture();
 f.ctx.executionEvidence={active:()=>true};f.ctx.require=name=>{assert.equal(name,'./signupExecutionEvidence');return require('../server/signupExecutionEvidence');};
 const result=await f.run();assert.equal(result.status,400);assert.equal(result.response.code,'PROVISIONING_REQUIRED_INPUT_INVALID');
 assert.equal(f.counts.claims,0);assert.equal(f.counts.purchases,0);
 const valid=require('./helpers/provisioning-error-route-fixture').fixture();valid.ctx.executionEvidence={active:()=>true};valid.ctx.require=f.ctx.require;
 const success=await valid.run({body:{...valid.defaultBody,voiceUrl:'https://example.invalid/hook',voiceMethod:'POST'}});
 assert.equal(success.response.success,true);assert.equal(valid.counts.purchases,1);
});

test('observer setup failures and disabled synchronous transport errors never double-dispatch',async()=>{
 const f=fixture();let calls=0;const original=Error('original transport error');
 const options={get method(){throw Error('synthetic observer getter failure');}};
 await assert.rejects(f.evidence.run(f.ctx,()=>f.evidence.observedFetch('https://api.twilio.com/IncomingPhoneNumbers.json',options,()=>{calls++;throw original;})),e=>e===original);
 assert.equal(calls,1);
 const disabled=fixture({enabled:false});calls=0;
 await assert.rejects(disabled.evidence.observedFetch('https://api.twilio.com/test',{},()=>{calls++;throw original;}),e=>e===original);assert.equal(calls,1);
});

test('the original bound backend error reaches the same run and workbook before generic handling, without dispatch',async()=>{
 const f=fixture(),trace=createProvisioningRequestTrace({write(){},executionEvidence:f.evidence});
 trace.middleware(f.req,Object.assign(new EventEmitter(),{setHeader(){}}),()=>{});trace.verifiedProof(f.req,f.proof);trace.bindSignup(f.req,f.attemptId);trace.captureInputs(f.req,f.payload);
 const original=Object.assign(Error('Synthetic transaction exceeded 15000 ms; SYNTHETIC_CONNECTION_SECRET'),{code:'P2028'});
 await assert.rejects(trace.step(f.req,'claim',async()=>{throw original;}),e=>e===original);
 trace.failure(f.req,{code:'MAKE_SIGNUP_FAILED',message:'Generic error must not replace original'});await f.evidence.flush();
 const result=await f.evidence.read(f.attemptId,f.proof.idempotencyKey),errors=result.events.filter(e=>e.point==='backend_error');
 assert.equal(errors.length,1);assert.equal(errors[0].code,'P2028');assert.match(errors[0].detail,/15000 ms/);assert.equal(errors[0].sessionId,f.observation.id);
 assert.ok(workbookRows(result).sheets.Errors.some(row=>row[0]==='P2028'));assert.ok(!result.events.some(e=>e.point==='provider_request'));safeText(result);
});

test('evidence reads time out with bounded outstanding queries and never retry',async()=>{
 let queries=0;
 const f=fixture(),evidence=createExecutionEvidence({enabled:()=>true,getPrisma:()=>({runtimeStore:{findMany(){queries++;return new Promise(()=>{});}}}),readTimeoutMs:10});
 const results=await Promise.all(Array.from({length:8},()=>evidence.read(f.attemptId,f.proof.idempotencyKey)));
 assert.equal(queries,2);assert.ok(results.every(row=>row.coverage==='unavailable'));
 await evidence.read(f.attemptId,f.proof.idempotencyKey);assert.equal(queries,2);
});
function blueprint(){const f=fixture();return{flow:[{id:21,module:'json:ParseJSON',version:1,mapper:{json:'{{16.value}}'}},...[9,25,28].map((id,index)=>({id,module:'http:ActionSendData',version:3,parameters:{handleErrors:true},
  mapper:{url:'https://api.myaipa.ca'+ROUTES[['purchase','assistant-create','assistant-import'][index]],method:'post',bodyType:'multipart_form_data',formDataFields:[],
   headers:[{name:'x-provisioning-token',value:'{{21.provisioning.authorizationToken}}'},{name:'x-myaipa-integration-key',value:'PRIVATE_PLAN_CREDENTIAL'}],
   qs:([['areaCode','region','voiceUrl','voiceMethod','idempotencyKey','contextHash'],['idempotencyKey','contextHash','assignedPhone'],['idempotencyKey','contextHash','twilioPhoneNumber','assistantId']][index]).map(name=>({name,value:'{{21.'+name+'}}'}))},
  onerror:[{id:101+index,module:'gateway:WebhookRespond',mapper:{status:'200',body:'{"ok":false}'}}]}))]};}
test('guarded Make plan changes only fixed-stage reporting, keeps original callbacks terminal, and cannot apply',()=>{
 const source=blueprint(),before=structuredClone(source),plan=prepare(source,{expectedChecksum:checksum(source)});assert.deepEqual(source,before);
 assert.equal(plan.productionChanged,false);assert.equal(plan.makeEngineValidated,false);assert.equal(plan.providerCalls,0);
 for(const id of [9,25,28]){const original=source.flow.find(m=>m.id===id),updated=plan.blueprint.flow.find(m=>m.id===id);
  assert.equal(updated.mapper.url,original.mapper.url);assert.deepEqual(updated.mapper.qs,original.mapper.qs);assert.deepEqual(updated.onerror.slice(1),original.onerror);
  assert.equal(updated.onerror[0].mapper.url,'https://api.myaipa.ca/api/integrations/diagnostics/provisioning-evidence');}
 assert.throws(()=>prepare(source,{expectedChecksum:'wrong'}));source.flow[1].mapper.formDataFields.push({key:'unexpected'});assert.throws(()=>prepare(source,{expectedChecksum:checksum(source)}));
});

test('observed Make validation detail survives the reporting frame instead of its generic message alone',()=>{
 const observed=require('./fixtures/make-error-capture-canary-20261130.json').httpValidation;
 const {mapping,parse,MARKER}=require('../server/makeExecutionError');
 assert.equal(observed.errorMessage,"Validation failed for 1 parameter(s).");assert.equal(observed.errorDetail,"Missing value of required parameter 'url'.");
 assert.match(mapping(9),/9\.error\.detail/);assert.match(mapping(9),/9\.error\.type/);
 const frame=[MARKER,observed.errorType,observed.errorDetail,observed.errorMessage].join('\n'),error=parse(frame);
 assert.equal(error.code,'MAKE_MODULE_INPUT_INVALID');assert.match(error.message,/required parameter 'url'/);
 assert.ok(error.message.indexOf('required parameter')<error.message.indexOf('Validation failed'));
 assert.equal(parse(MARKER+'\nUnknownPrivateType\ndetail\nmessage').code,undefined);
 assert.deepEqual(parse('legacy message'),{message:'legacy message'});
 const canary=require('../scripts/prepare-make-error-capture-canary');for(const kind of ['json','http-validation'])assert.doesNotThrow(()=>canary.assertProviderDisabled(canary.build(kind),kind));
 const unsafe=canary.build('http-validation');unsafe.flow[1].mapper.url='https://api.twilio.com';assert.throws(()=>canary.assertProviderDisabled(unsafe,'http-validation'));
});
