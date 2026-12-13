'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {fixture}=require('./helpers/signup-execution-fixture');
const {buildReport}=require('../server/signupProviderFailures');
const {createExecutionEvidence,ROUTES}=require('../server/signupExecutionEvidence');
const {buildInputComparison}=require('../server/signupInputComparison');
const guard=require('../scripts/local-staging-egress').install();
test.after(()=>assert.equal(guard.status().unexpectedOutboundAttempts,0));
async function conflict({phone='+12895550123',save=true}={}){
 const f=fixture(),ctx=f.context('assistant-import'),req={...f.req,path:ROUTES['assistant-import'],query:{...f.query,twilioPhoneNumber:phone,assistantId:crypto.randomUUID()}};
 f.evidence.bindRequest(req,{attemptId:f.attemptId,payload:f.payload,traceId:ctx.traceId,comparison:buildInputComparison(req,{context:f.payload})});
 const body={twilioPhoneNumber:phone,twilioAccountSid:'AC'+'a'.repeat(32),twilioAuthToken:'b'.repeat(32),name:'PRIVATE BUSINESS',assistantId:req.query.assistantId,smsEnabled:false};
 let calls=0;
 const response=await f.evidence.run(ctx,()=>f.evidence.observedFetch('https://api.vapi.ai/phone-number/import/twilio',{method:'POST',body:JSON.stringify(body)},async()=>{calls++;return new Response(JSON.stringify({message:`Phone number ${phone} already in use by another org.`}),{status:400});}));
 f.evidence.responseBody(response,await response.json());
 f.evidence.recordFailure(req,{providerCode:'VAPI_TWILIO_IMPORT_FAILED',providerStatus:400,providerDetail:`Phone number ${phone} already in use by another org.`});
 await f.evidence.flush();const read=await f.evidence.read(f.attemptId,f.proof.idempotencyKey);
 if(!save)for(const e of read.events)e.persistence='not_saved';
 return {f,read,calls};
}
test('actual capture joins the exact request, deduplicates response observations and exposes a saved Vapi conflict',async()=>{
 const {f,read,calls}=await conflict(),r=read.failureReport;
 assert.equal(calls,1);assert.equal(r.failures.length,1);const e=r.failures[0];
 assert.equal(e.provider,'Vapi');assert.equal(e.code,'VAPI_TWILIO_IMPORT_FAILED');assert.equal(e.codeSource,'same_backend_request');assert.equal(e.httpStatus,400);
 assert.equal(e.category,'number_registered_to_other_organization');assert.match(e.nextAction,/ownership history/);assert.equal(e.inputChecks.length,6);
 assert.ok(e.inputChecks.every(c=>c.status==='present'));assert.ok(e.inputEvidenceId);assert.ok(e.requestId);assert.ok(e.backendRequestId);assert.equal(e.persistence,'saved');
 assert.equal(r.groups[0].count,1);assert.equal(e.retryAllowed,false);assert.match(e.signature,/^spf1_[a-f0-9]{24}$/);
 assert.doesNotMatch(JSON.stringify(r),/12895550123|PRIVATE BUSINESS|SYNTHETIC_EXECUTION|ACa{32}|b{32}/);
 const restarted=createExecutionEvidence({enabled:()=>true,getPrisma:()=>f.prisma});
 const recovered=await restarted.read(f.attemptId,f.proof.idempotencyKey);assert.equal(recovered.failureReport.failures[0].signature,e.signature);
 assert.ok([...f.stored.values()].filter(x=>x.version===1&&x.point).every(x=>!x.failureReport),'Read projections do not rewrite captures');
});
test('matching conflicts share a signature across different phone numbers, run IDs and input values',async()=>{
 const a=await conflict(),b=await conflict({phone:'+13655550124'});
 assert.equal(a.read.failureReport.failures[0].signature,b.read.failureReport.failures[0].signature);
 const grouped=buildReport({...a.read,events:[...a.read.events,...b.read.events]});assert.equal(grouped.groups[0].count,2);
});
test('conflicting request scopes cannot lend a code or variables to another request',async()=>{
 const {read}=await conflict();const all=structuredClone(read.events),provider=all.find(e=>e.point==='provider_response'&&e.detail),request=all.find(e=>e.point==='provider_request');
 all.push({...provider,id:crypto.randomUUID(),requestId:crypto.randomUUID(),detail:'Different refused request',fields:[]});
 const result=buildReport({...read,events:all});assert.equal(result.failures.length,3);
 const unmatched=result.failures.find(e=>e.safeDetail==='Different refused request');assert.equal(unmatched.code,null);assert.deepEqual(unmatched.inputChecks,[]);
 assert.notEqual(unmatched.requestId,request.requestId);
});
test('backend database failures remain distinct from a provider refusal on the same request',async()=>{
 const {read}=await conflict();const events=structuredClone(read.events);events.find(e=>e.point==='backend_error').code='P2028';
 const r=buildReport({...read,events});assert.equal(r.failures.length,2);assert.ok(r.failures.some(e=>e.provider==='Backend'&&e.code==='P2028'));
 assert.equal(r.failures.find(e=>e.provider==='Vapi').code,null);
});
test('an unrelated or truncated read never supplies a complete report or a false all-clear',async()=>{
 const {read}=await conflict(),foreign={...read.events[0],id:crypto.randomUUID(),attemptId:'signup_'+'c'.repeat(32)};
 assert.equal(buildReport({...read,events:[...read.events,foreign]}).coverage,'identity_mismatch');
 assert.deepEqual(buildReport({...read,events:[...read.events,foreign]}).failures,[]);
 for(const change of [{hasMore:true},{dropped:1},{coverage:'unavailable'},{events:[{}]}])assert.equal(buildReport({...read,...change}).complete,false);
 assert.equal(buildReport({enabled:false,events:[]}).coverage,'disabled');
});
test('unsaved response and input copies remain explicitly unconfirmed',async()=>{
 const {read}=await conflict({save:false}),r=buildReport(read);assert.equal(r.complete,false);assert.equal(r.failures[0].persistence,'not_confirmed');assert.equal(r.failures[0].inputPersistence,'not_confirmed');assert.equal(r.failures[0].codePersistence,'not_confirmed');
});
test('backend-only rejection exposes same-request input checks without blaming a provider',async()=>{
 const {read}=await conflict();const received=structuredClone(read.events.find(e=>e.point==='backend_received'));
 received.comparison.rows.find(r=>r.key==='assistantId').format='missing';
 const error={...received,id:crypto.randomUUID(),point:'backend_error',comparison:undefined,fields:[],code:'PROVISIONING_REQUIRED_INPUT_INVALID'};
 const r=buildReport({...read,events:[received,error]});assert.equal(r.failures.length,1);assert.equal(r.failures[0].provider,'Backend');
 assert.equal(r.failures[0].inputEvidenceId,received.id);assert.equal(r.failures[0].inputChecks.find(c=>c.name==='assistantId').status,'missing');
 const conflictInput=structuredClone(received);conflictInput.id=crypto.randomUUID();conflictInput.comparison.rows.find(r=>r.key==='assistantId').format='invalid';
 assert.deepEqual(buildReport({...read,events:[received,conflictInput,error]}).failures[0].inputChecks,[],'Conflicting same-time snapshots are not silently selected');
});
test('unrecognized codes get a stable opaque reference without retaining their original value',async()=>{
 const f=fixture(),ctx=f.context('purchase'),error=Object.assign(Error('PRIVATE_UNKNOWN_CODE: socket closed'),{code:'PRIVATE_UNKNOWN_CODE'});
 await assert.rejects(f.evidence.run(ctx,()=>f.evidence.observedFetch('https://api.twilio.com/2010-04-01/Accounts/ACx/IncomingPhoneNumbers.json',{method:'POST',body:'PhoneNumber=%2B12895550123'},async()=>{throw error;})),e=>e===error);
 await f.evidence.flush();const r=await f.evidence.read(f.attemptId,f.proof.idempotencyKey),e=r.failureReport.failures[0];
 assert.equal(e.code,null);assert.match(e.codeReference,/^[a-f0-9]{12}$/);assert.equal(e.httpStatus,null);assert.match(e.explanation,/outcome is unknown/);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_UNKNOWN_CODE/);
});
test('bounded one-page PDF retains the specific cause and points to a full safe record',async()=>{
 const {read}=await conflict(),{render}=require('../server/signupProviderFailurePdf'),r=read.failureReport;
 const pdf=render({...r,failures:Array.from({length:25},()=>({...r.failures[0],safeDetail:'Many details '.repeat(100),inputChecks:Array.from({length:100},()=>({name:'assistantId',status:'present'}))}))}).toString();
 assert.match(pdf,/\/Count 1\b/);assert.match(pdf,/HTTP: 400/);assert.match(pdf,/another Vapi organization/);assert.match(pdf,/1\/25 reports shown/);assert.match(pdf,/spf1_/);assert.doesNotMatch(pdf,/12895550123|PRIVATE BUSINESS/);
});
