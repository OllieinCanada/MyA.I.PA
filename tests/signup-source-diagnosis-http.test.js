'use strict';
// Real authenticated loopback GET, actual fallback handler, zero database or
// provider access. The failure itself is synthetic, not a live signup.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {EventEmitter}=require('node:events');
const load=process.env.PURCHASE_TRANSPORT_APPROVED_NODE_MODULES
 ?require('node:module').createRequire(path.join(path.dirname(fs.realpathSync(process.env.PURCHASE_TRANSPORT_APPROVED_NODE_MODULES)),'package.json')):require;
const express=load('express');
const {createProvisioningRequestTrace}=require('../server/provisioningRequestTrace');
const {registerFailureDiagnosisRoutes}=require('../server/signupFailureDiagnosis');
const {normalizeSignupProvisioningPayload}=require('../server/signupProvisioning');
const {assistantErrorEvidence}=require('../server/signupAssistantError');
const payload=normalizeSignupProvisioningPayload({business:{name:'Synthetic HTTP business'},owner:{email:'fixture@example.test',phone:'+19055550123'}},{signingSecret:'synthetic-only-signing-secret'});
const attemptId='signup_'+'e'.repeat(32),record={signupAttemptId:attemptId,businessName:payload.business.name,ownerEmail:payload.owner.email,ownerPhone:payload.owner.phone};
let trace,server,base,guard,reads=0;
test.before(async()=>{
 trace=createProvisioningRequestTrace({write(){}});
 const req=Object.assign(new EventEmitter(),{method:'POST',path:'/api/integrations/vapi/create-signup-assistant',query:{},headers:{'rndr-id':'a613cf130c8f76ed-YYZ','x-myaipa-integration-key':'SECRET_HTTP_CANARY'},
  body:{provisioning:payload.provisioning,assignedPhone:'+12895550123'}});
 const res=Object.assign(new EventEmitter(),{setHeader(){}});
 trace.middleware(req,res,()=>{});trace.captureInputs(req);trace.verifiedProof(req,payload.provisioning);trace.bindSignup(req,attemptId);trace.captureInputs(req,payload);
 trace.databaseCheckpoint(req,'claim_transaction_wait',{timeoutMs:15000,admissionTimeoutMs:2000});
 const error=Object.assign(Error('The timeout for this transaction was 15000 ms, however 15120 ms passed since the start. fixture@example.test'),{code:'P2028'});
 trace.failure(req,error);trace.enrich(req,assistantErrorEvidence({error,phase:'claim',contextHash:payload.provisioning.contextHash,privateValues:[payload.owner.email],env:{}}));
 const app=express();registerFailureDiagnosisRoutes({app,trace,readRecords:()=>{reads++;return [record];},
  requireAdmin:(req,res,next)=>req.headers['x-fixture-admin']==='synthetic-approved'?next():res.sendStatus(401)});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});base='http://127.0.0.1:'+server.address().port;
 guard=require('../scripts/local-staging-egress').install({ports:[server.address().port]});
});
test.after(async()=>{assert.equal(guard?.status().unexpectedOutboundAttempts,0);if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}});
const headers={'x-fixture-admin':'synthetic-approved'};
test('actual fallback HTTP endpoint authenticates before any file/evidence access',async()=>{
 const before=reads,response=await fetch(base+'/api/admin/signup-tracker/'+attemptId+'/diagnosis');assert.equal(response.status,401);assert.equal(reads,before);
});
test('actual fallback HTTP returns the exact timeout, original redacted detail and request ID without a working database',async()=>{
 const response=await fetch(base+'/api/admin/signup-tracker/'+attemptId+'/diagnosis',{headers});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 const body=await response.json(),d=body.events[0];assert.equal(body.readOnly,true);assert.equal(body.durable,false);
 assert.equal(d.code,'P2028');assert.equal(d.failedOperation,'claim');assert.equal(d.timeoutMs,15000);assert.equal(d.driverElapsedMs,15120);
 assert.match(d.traceId,/^[a-f0-9-]{36}$/);assert.match(d.redactedDetail,/timeout for this transaction/);assert.equal(d.gatewayRequestId,'a613cf130c8f76ed-YYZ');
 assert.doesNotMatch(JSON.stringify(body),/fixture@example|19055550123|synthetic-only-signing-secret/);assert.match(body.limitation,/disappears on restart/);
 assert.equal(body.inputs.length,1);assert.equal(body.inputs[0].comparison.makeRuntimeEvidence,'not_captured');
 assert.equal(body.inputs[0].comparison.rows.find(row=>row.key==='assignedPhone').received,'•••• 0123');
 assert.equal(d.inputComparison.rows.find(row=>row.key==='idempotencyKey').comparison,'match');
 assert.doesNotMatch(JSON.stringify(body),/SECRET_HTTP_CANARY|12895550123/);
});
test('fallback has no mutation route and cannot use guessed identities or malformed IDs',async()=>{
 const route=base+'/api/admin/signup-tracker/'+attemptId+'/diagnosis';
 for(const method of ['POST','PATCH','DELETE'])assert.equal((await fetch(route,{method,headers})).status,404);
 assert.equal((await fetch(base+'/api/admin/signup-tracker/invalid/diagnosis',{headers})).status,400);
 assert.equal((await fetch(base+'/api/admin/signup-tracker/signup_'+'f'.repeat(32)+'/diagnosis',{headers})).status,404);
});
