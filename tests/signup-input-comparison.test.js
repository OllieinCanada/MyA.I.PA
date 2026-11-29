'use strict';
// Fixed-schema input inspection only; never load app env/startup or a provider.
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {buildInputComparison,readInputComparison,withAuthentication,withExpectedReceipt}=require('../server/signupInputComparison');
const {createProvisioningRequestTrace}=require('../server/provisioningRequestTrace');
const guard=require('../scripts/local-staging-egress').install();test.after(()=>assert.equal(guard.status().unexpectedOutboundAttempts,0));
const proof={idempotencyKey:'a'.repeat(64),contextHash:'b'.repeat(64),authorizationToken:'c'.repeat(64),preferredAreaCode:'289',preferredRegion:'ON'};
const context={provisioning:proof},purchase='/api/integrations/twilio/purchase-number',assistant='/api/integrations/vapi/create-signup-assistant',importRoute='/api/integrations/vapi/import-twilio-number';
const row=(v,key)=>v.rows.find(r=>r.key===key);
function req(path=purchase){return {path,method:'POST',headers:{'content-type':'application/json','x-myaipa-integration-key':'SECRET_KEY_CANARY','x-provisioning-token':proof.authorizationToken},
 body:{provisioning:proof,areaCode:'289',region:'ON',voiceUrl:'https://example.invalid/private?token=SECRET_URL_CANARY',voiceMethod:'POST',assignedPhone:'+12895550123',twilioPhoneNumber:'+12895550123',assistantId:'secret-assistant-identifier'},query:{}};}

test('actual selected fields compare to signed preferences; IDs, hashes, tokens and full URLs stay hidden',()=>{
 const v=buildInputComparison(req(),{context});assert.equal(v.source,'backend_parsed_request');assert.equal(v.makeRuntimeEvidence,'not_captured');
 assert.equal(v.encoding,'json');assert.equal(row(v,'areaCode').received,'289');assert.equal(row(v,'areaCode').comparison,'match');
 assert.deepEqual(row(v,'connectionKey').locations,['header.x-myaipa-integration-key']);assert.equal(row(v,'areaCode').selectedLocation,'body.areaCode');
 assert.equal(row(v,'idempotencyKey').comparison,'match');assert.equal(row(v,'contextHash').source,'body.provisioning');
 assert.equal(row(v,'authorizationToken').comparison,'not_checked','A token shape must not imply an accepted signature');
 assert.equal(row(v,'voiceUrl').received,'HTTPS URL (hidden)');
 assert.doesNotMatch(JSON.stringify(v),/SECRET_|example\.invalid|a{64}|b{64}|c{64}/);
});
test('wrong province retains the safe value and reports mismatch, including case changed by a mapping',()=>{
 for(const value of ['QC','on']){const r=req();r.body.region=value;const v=buildInputComparison(r,{context});
  assert.equal(row(v,'region').received,value);assert.equal(row(v,'region').expected,'ON');assert.equal(row(v,'region').comparison,'mismatch');}
});
test('body overrides query even when empty; conflicting duplicate sources are explicit',()=>{
 const r=req();r.query={areaCode:'365',region:'ON'};r.body.areaCode='';const v=buildInputComparison(r,{context}),f=row(v,'areaCode');
 assert.equal(f.source,'body');assert.equal(f.received,'Empty');assert.equal(f.format,'empty');assert.equal(f.conflictingSources,true);assert.equal(f.comparison,'mismatch');
 r.body.areaCode='365';r.query.areaCode='365';assert.equal(row(buildInputComparison(r,{context}),'areaCode').conflictingSources,false);
});
test('unresolved mappings, wrong types and missing fields are distinguished without storing their contents',()=>{
 const r=req();r.body.areaCode='{{SECRET_EXPRESSION_CANARY}}';r.body.region=['SECRET_ARRAY_CANARY'];delete r.body.voiceMethod;
 const v=buildInputComparison(r,{context});assert.equal(row(v,'areaCode').format,'unresolved');assert.equal(row(v,'region').type,'array');
 assert.equal(row(v,'region').format,'invalid');assert.equal(row(v,'voiceMethod').format,'missing');assert.doesNotMatch(JSON.stringify(v),/SECRET_|\{\{/);
 for(const bad of [{secret:'SECRET_OBJECT_CANARY'},289,true,null]){r.body.areaCode=bad;const f=row(buildInputComparison(r,{context}),'areaCode');
  assert.equal(f.format,bad===null?'empty':'invalid');assert.doesNotMatch(JSON.stringify(f),/SECRET_/);}
});
test('authorization precedence matches the actual guard while shadowed conflicting proofs remain visible as flags',()=>{
 const r=req();r.query.contextHash='d'.repeat(64);r.body.contextHash='e'.repeat(64);r.body.authorizationToken='f'.repeat(64);
 const v=buildInputComparison(r,{context});assert.equal(row(v,'contextHash').source,'body.provisioning');assert.equal(row(v,'contextHash').comparison,'match');
 assert.equal(row(v,'contextHash').conflictingSources,true);assert.equal(row(v,'authorizationToken').source,'header');
 assert.equal(row(v,'authorizationToken').conflictingSources,true);
 const accepted=withAuthentication(withAuthentication(v,'connectionKey','accepted'),'authorizationToken','rejected');
 assert.equal(row(accepted,'connectionKey').comparison,'accepted');assert.equal(row(accepted,'authorizationToken').comparison,'rejected');
 assert.doesNotMatch(JSON.stringify(accepted),/SECRET_|c{64}|d{64}|e{64}|f{64}/);
});
test('receipt comparison uses only the already-read completed exact-context receipt, not a guessed current number',()=>{
 const r=req(assistant);let v=buildInputComparison(r,{context});
 const receipt={data:{contextHash:proof.contextHash,status:'completed',result:{twilioPhoneNumber:'+13655550123'}}};
 v=withExpectedReceipt(v,r,'twilio-number',receipt,proof.contextHash);assert.equal(row(v,'assignedPhone').received,'•••• 0123');
 assert.equal(row(v,'assignedPhone').expected,'•••• 0123');assert.equal(row(v,'assignedPhone').comparison,'mismatch','Matching last4 never implies equal numbers');
 receipt.data.result.twilioPhoneNumber='+12895550123';assert.equal(row(withExpectedReceipt(v,r,'twilio-number',receipt,proof.contextHash),'assignedPhone').comparison,'match');
 receipt.data.contextHash='wrong';assert.equal(row(withExpectedReceipt(v,r,'twilio-number',receipt,proof.contextHash),'assignedPhone').comparison,'not_checked');
 assert.equal(row(withExpectedReceipt(v,r,'twilio-number',{data:{}},proof.contextHash),'assignedPhone').expectedSource,'unavailable');
});
test('receipt normalization never makes a malformed stored phone look like an exact match',()=>{
 const r=req(assistant),v=buildInputComparison(r,{context});
 assert.equal(row(withExpectedReceipt(v,r,'twilio-number',{data:{status:'completed',contextHash:proof.contextHash,result:{twilioPhoneNumber:'12895550123'}}},proof.contextHash),'assignedPhone').comparison,'mismatch');
});
test('import aliases and body/query precedence select the actual number; assistant identifiers remain hidden',()=>{
 const r=req(importRoute);r.body.twilioPhoneNumber='';r.query.twilioPhoneNumber='+13655550123';r.body.phoneNumber='+12895550456';
 const v=buildInputComparison(r,{context});assert.equal(row(v,'twilioPhoneNumber').received,'•••• 0456');assert.equal(row(v,'twilioPhoneNumber').source,'body');
 const result=withExpectedReceipt(v,r,'vapi-assistant',{data:{status:'completed',contextHash:proof.contextHash,result:{assistantId:'another-private-identifier'}}},proof.contextHash);
 assert.equal(row(result,'assistantId').comparison,'mismatch');assert.doesNotMatch(JSON.stringify(result),/secret-assistant|another-private|1289555|1365555/);
});
test('decoder strips injected details and accepts only fixed fields, statuses and safe displays',()=>{
 const v=buildInputComparison(req(),{context});v.rawBody='SECRET_BODY_CANARY';row(v,'contextHash').received=proof.contextHash;row(v,'region').expected='SECRET_EXPECTED_CANARY';
 row(v,'connectionKey').label='SECRET_LABEL_CANARY';const safe=readInputComparison(v);
 row(v,'connectionKey').locations.push('SECRET_LOCATION_CANARY');assert.doesNotMatch(JSON.stringify(readInputComparison(v)),/SECRET_LOCATION/);
 assert.doesNotMatch(JSON.stringify(safe),/SECRET_|b{64}/);assert.equal(row(safe,'connectionKey').label,'Connection key');
 assert.equal(readInputComparison({...v,makeRuntimeEvidence:'verified'}),null);assert.equal(readInputComparison({...v,stage:'__proto__'}),null);
 assert.equal(readInputComparison({...v,rows:[...v.rows,v.rows[0]]}),null);assert.equal(buildInputComparison(req('/api/admin/signups')),null);
});
test('arbitrary request keys, customer contacts, URL credentials and oversized inputs cannot become captured data',()=>{
 const r=req();r.body.owner={email:'SECRET_CONTACT_CANARY@example.test',phone:'+19055550999'};r.body.password='SECRET_PASSWORD_CANARY';
 r.body.voiceUrl='https://user:SECRET_PASSWORD_CANARY@example.test/private';r.body.areaCode='SECRET_OVERSIZE_CANARY'.repeat(1000);
 const v=buildInputComparison(r,{context});assert.equal(row(v,'voiceUrl').format,'invalid');assert.equal(row(v,'areaCode').format,'invalid');
 assert.doesNotMatch(JSON.stringify(v),/SECRET_|example\.test|19055550999|password|private/);
});
test('bound successful request snapshots are temporary, latest-per-stage, immutable and inaccessible by guessed identity',()=>{
 let clock=1000;const trace=createProvisioningRequestTrace({write(){},now:()=>clock,wallNow:()=>clock}),id='signup_'+'d'.repeat(32);
 const start=()=>{const r=Object.assign(new EventEmitter(),req());trace.middleware(r,Object.assign(new EventEmitter(),{setHeader(){}}),()=>{});trace.captureInputs(r);return r;};
 const untrusted=start();assert.deepEqual(trace.recentInputs(id,proof.idempotencyKey),[]);trace.verifiedProof(untrusted,proof);
 assert.deepEqual(trace.recentInputs(id,proof.idempotencyKey),[]);trace.bindSignup(untrusted,id);trace.captureInputs(untrusted,context);
 let values=trace.recentInputs(id,proof.idempotencyKey);assert.equal(values.length,1);assert.equal(row(values[0].comparison,'areaCode').comparison,'match');
 values[0].comparison.rows[0].received='SECRET_MUTATION_CANARY';assert.doesNotMatch(JSON.stringify(trace.recentInputs(id,proof.idempotencyKey)),/SECRET_MUTATION/);
 clock++;const newer=start();trace.verifiedProof(newer,proof);trace.bindSignup(newer,id);newer.body.region='QC';trace.captureInputs(newer,context);
 values=trace.recentInputs(id,proof.idempotencyKey);assert.equal(values.length,1);assert.equal(row(values[0].comparison,'region').received,'QC');
 assert.deepEqual(trace.recentInputs(id,'f'.repeat(64)),[]);assert.deepEqual(trace.recentInputs('signup_'+'f'.repeat(32),proof.idempotencyKey),[]);
 assert.deepEqual(createProvisioningRequestTrace().recentInputs(id,proof.idempotencyKey),[]);clock+=30*60*1000+1;assert.deepEqual(trace.recentInputs(id,proof.idempotencyKey),[]);
});
test('first failure freezes the input snapshot; logging never receives raw credentials or mutable request objects',()=>{
 const events=[],trace=createProvisioningRequestTrace({write:e=>events.push(e)}),r=Object.assign(new EventEmitter(),req());
 trace.middleware(r,Object.assign(new EventEmitter(),{setHeader(){}}),()=>{});trace.captureInputs(r);trace.checkpoint(r,'connection_verified');trace.verifiedProof(r,proof);
 trace.bindSignup(r,'signup_'+'d'.repeat(32));trace.captureInputs(r,context);trace.failure(r,{code:'P2028'});r.body.areaCode='365';trace.captureInputs(r,context);
 assert.equal(row(trace.diagnosis(r).inputComparison,'areaCode').received,'289');assert.doesNotMatch(JSON.stringify(events),/SECRET_|a{64}|b{64}|c{64}|example\.invalid/);
 assert.equal(row(trace.diagnosis(r).inputComparison,'connectionKey').comparison,'accepted');
});
