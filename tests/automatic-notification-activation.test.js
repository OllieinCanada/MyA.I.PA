'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAutomaticNotificationActivation:create,runtimeReady,registerAutomaticNotificationActivation:register}=require('../server/automaticNotificationActivation');
const {fixture}=require('./helpers/automatic-notification-activation-fixture');
test('runtime proposal preserves effective entries and identifies out-of-scope global activation',()=>{
 const {runtimeConfigurationPlan:plan}=require('../server/automaticNotificationActivation');
 const env={SMS_AUTOMATIC_NOTIFICATION_ENABLED:'false',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[9]'};
 const p=plan(env,7);assert.equal(p.otherTargetsWouldActivate,true);assert.equal(p.desired.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS,'[9,7]');
 assert.equal(plan({...env,SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true'},7).otherTargetsWouldActivate,false);
 assert.deepEqual(plan({...env,SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'["9"]'},7),{valid:false});
 assert.equal(plan({},7).desired.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS,'[7]');
});
async function preview(f){return f.service.execute({...f.target,action:'preview'},f.auth);}
async function apply(f,p){return f.service.execute({...f.target,action:'apply',planDigest:p.planDigest,confirmation:'ACTIVATE_CONFIRMED_TEXTS'},f.auth);}

test('preview has no writes; apply preserves unrelated configuration and verifies before completion',async()=>{
 const f=fixture(),before=structuredClone(f.e.assistant),p=await preview(f);
 assert.equal(f.stats().row,null);assert.equal(f.stats().patches,0);assert.equal(p.runtimeReady,true);
 const r=await apply(f,p);assert.deepEqual(r,{configured:true,deliveryVerified:false,messagesSent:0});
 assert.equal(f.e.assistant.firstMessage,before.firstMessage);assert.equal(f.e.assistant.model.model,'fixture');
 assert.deepEqual(f.e.assistant.model.toolIds,['end']);assert.equal(f.e.assistant.model.tools.length,1);
 assert.match(f.e.assistant.model.messages[0].content,/caller approval/);
 assert.deepEqual(f.stats().row.data.phase,'completed');assert.equal(f.stats().holds,0);
});
test('a new process and new preview cannot repeat completed publication',async()=>{
 const f=fixture();await apply(f,await preview(f));const second=create(f.deps);
 await assert.rejects(second.execute({...f.target,action:'preview'},f.auth),/PRIOR_OPERATION/);
 assert.equal(f.stats().patches,1);
 assert.equal((await second.execute({...f.target,action:'inspect'},f.auth)).phase,'completed');
});
test('changed source, expired preview and revoked authentication cause zero publication',async()=>{
 for(const mutate of [f=>f.e.assistant.firstMessage='concurrent edit',f=>f.advance(),f=>f.revoke()]){
  const f=fixture(),p=await preview(f);mutate(f);await assert.rejects(apply(f,p));assert.equal(f.stats().patches,0);assert.equal(f.stats().holds,0);
 }
});
test('disabled controls can be previewed but cannot be applied',async()=>{
 const f=fixture();f.env.SMS_NOTIFICATION_DISPATCH_ENABLED='false';const p=await preview(f);
 assert.equal(p.runtimeReady,false);await assert.rejects(apply(f,p),/RUNTIME_NOT_READY/);assert.equal(f.stats().patches,0);
});
test('provider timeout leaves durable inspection requirement and cannot be retried',async()=>{
 const f=fixture();f.deps.patchAssistant=async()=>{throw Error('private credential must not escape');};f.service=create(f.deps);
 await assert.rejects(apply(f,await preview(f)),/OUTCOME_INSPECT_FIRST/);
 assert.equal(f.stats().row.data.phase,'inspection_required');
 await assert.rejects(preview(f),/PRIOR_OPERATION_INSPECT_FIRST/);assert.equal(f.stats().holds,0);
});
test('gate and provider readback failures never claim configured success or roll back blindly',async()=>{
 for(const fault of ['readAssistant','publishGate','verifyApplied']){
  const f=fixture();f.deps[fault]=fault==='verifyApplied'?async()=>false:async()=>{throw Error('private failure');};f.service=create(f.deps);
  await assert.rejects(apply(f,await preview(f)),/OUTCOME_INSPECT_FIRST/);
  assert.equal(f.stats().patches,1);assert.equal(f.stats().row.data.phase,'inspection_required');assert.equal(f.stats().holds,0);
 }
});
test('loss of intent acknowledgement prevents dispatch and survives process restart',async()=>{
 const f=fixture(),original=f.deps.prisma.runtimeStore.create;
 f.deps.prisma.runtimeStore.create=async input=>{await original(input);throw Error('commit acknowledgement lost');};
 await assert.rejects(apply(f,await preview(f)));assert.equal(f.stats().patches,0);
 await assert.rejects(create(f.deps).execute({...f.target,action:'preview'},f.auth),/PRIOR_OPERATION/);
});
test('rechecks authorization after durable intent waits',async()=>{
 const f=fixture(),original=f.deps.prisma.runtimeStore.create;
 f.deps.prisma.runtimeStore.create=async input=>{await original(input);f.revoke();};
 await assert.rejects(apply(f,await preview(f)),/OUTCOME_INSPECT_FIRST/);assert.equal(f.stats().patches,0);
});
test('a source edit after intent or a runtime kill switch after publication requires inspection',async()=>{
 const f=fixture(),createRow=f.deps.prisma.runtimeStore.create;
 f.deps.prisma.runtimeStore.create=async input=>{await createRow(input);f.e.assistant.firstMessage='changed while waiting';};
 await assert.rejects(apply(f,await preview(f)),/OUTCOME_INSPECT_FIRST/);assert.equal(f.stats().patches,0);
 const g=fixture(),patch=g.deps.patchAssistant;
 g.deps.patchAssistant=async(...args)=>{await patch(...args);g.env.SMS_NOTIFICATION_DISPATCH_ENABLED='false';};g.service=create(g.deps);
 await assert.rejects(apply(g,await preview(g)),/OUTCOME_INSPECT_FIRST/);assert.equal(g.stats().row.data.phase,'inspection_required');
});
test('unknown releases, invalid request fields and wrong confirmations never publish',async()=>{
 const f=fixture();f.deps.getRelease=()=>'';
 await assert.rejects(create(f.deps).execute({...f.target,action:'preview'},f.auth),/RELEASE_UNVERIFIED/);
 const g=fixture();await assert.rejects(g.service.execute({...g.target,action:'preview',assistantPatch:{}},g.auth),/REQUEST_INVALID/);
 const p=await preview(g);await assert.rejects(g.service.execute({...g.target,action:'apply',planDigest:p.planDigest,confirmation:'YES'},g.auth),/FRESH_PREVIEW/);
 assert.equal(g.stats().patches,0);
});
test('wrong tenant, bad runtime allowlist and missing gate cannot authorize apply',async()=>{
 assert.equal(runtimeReady({SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'["7"]'},7),false);
 for(const mutate of [f=>f.e.signup.businessId=9,f=>f.e.gate=null,f=>f.e.webhookVerified=false]){
  const f=fixture();mutate(f);await assert.rejects(preview(f));assert.equal(f.stats().patches,0);
 }
});
test('route has authenticated middleware and rejects cross-origin requests without invoking service',async()=>{
 let handler,called=0;const admin=()=>{},limiter=()=>{};
 register({app:{post:(path,l,a,h)=>{assert.equal(path,'/api/admin/automatic-notifications/activation');assert.equal(a,admin);assert.equal(l,limiter);handler=h;}},requireAdmin:admin,limiter,isAllowedOrigin:()=>false,actorHash:()=>'',service:{execute:async()=>called++}});
 const result={set(){},status(n){this.http=n;return this;},json(v){this.body=v;}};
 await handler({headers:{origin:'https://untrusted.invalid','content-type':'application/json','x-myaipa-editor':'1'}},result);
 assert.equal(called,0);assert.equal(result.http,409);assert.equal(result.body.code,'AUTOSMS_ORIGIN_REQUIRED');
});

test('backend authentication proof cannot be absent even when provider credential text matches',async()=>{
 const f=fixture();f.e.webhookAuthenticationEnforced=false;
 await assert.rejects(f.service.execute({...f.target,action:'preview'},f.auth),/AUTOSMS_WEBHOOK_AUTH_UNPROVEN/);
 assert.equal(f.stats().patches,0);
});
