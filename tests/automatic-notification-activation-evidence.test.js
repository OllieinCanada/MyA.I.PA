'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createActivationEvidenceReader:create}=require('../server/automaticNotificationActivationEvidence');
const {fixture}=require('./helpers/automatic-notification-activation-fixture');
function reader(){
 const f=fixture(),e=f.e,records=[e.signup],calls=[],mappings=[['assistantId','assistant'],['phoneNumberId','phone'],['phoneNumber',e.phone.number]].map(([matchType,matchValue])=>({matchType,matchValue,businessId:7}));
 e.assistant.server={url:'https://fixture.invalid/voice',secret:'inert-fixture-secret'};
 const deps={listSignupDashboardRecords:()=>records,isClosedSignup:s=>s.closed===true,assertBusinessEditorLifecycle:async s=>s,
  requestVapiResource:async path=>path.startsWith('assistant/')?e.assistant:path.startsWith('phone-number/')?e.phone:path.startsWith('call?')?calls:path==='tool/legacy'?e.legacyTool:{id:'end',type:'endCall'},
  readTrialGateConfiguration:async()=>e.gate,prisma:{business:{findUnique:async()=>({id:7,settings:{ownerPhone:e.signup.ownerPhone}})},vapiBusinessMapping:{findMany:async()=>mappings}},
  getVapiWebhookSecret:()=> 'inert-fixture-secret',isWebhookAuthEnforced:()=>true,TRIAL_USAGE_GATE_WEBHOOK_URL:'https://fixture.invalid/voice',safeEqualString:(a,b)=>a===b};
 return {...f,records,calls,mappings,deps,read:()=>create(deps)(f.target)};
}
test('server reader derives the complete exact evidence without accepting caller models',async()=>{
 const f=reader(),e=await f.read();assert.equal(e.legacyTool.id,'legacy');assert.equal(e.webhookVerified,true);assert.equal(e.signup.signupAttemptId,f.target.signupAttemptId);
 const after=await create(f.deps)(f.target,true);assert.equal(after.legacyTool,null);
});
test('ambiguous canonical ownership and foreign mapping refuse inspection',async()=>{
 for(const change of [f=>f.records.push({...f.e.signup,signupAttemptId:'signup_'+'d'.repeat(32)}),f=>f.mappings[0].businessId=99]){
  const f=reader();change(f);await assert.rejects(f.read());
 }
});
test('active, foreign and unrecognized calls are not treated as idle',async()=>{
 for(const call of [{assistantId:'assistant',status:'in-progress'},{assistantId:'other',status:'ended'},{assistantId:'assistant',status:'unknown'}]){
  const f=reader();f.calls.push(call);await assert.rejects(f.read(),/idle evidence/);
 }
 const f=reader();f.calls.push({assistantId:'assistant',status:'ended'});assert.ok(await f.read());
});
test('owner mismatch refuses and missing webhook authority stays explicitly unverified',async()=>{
 const f=reader();f.deps.prisma.business.findUnique=async()=>({id:7,settings:{ownerPhone:'+19055550199'}});await assert.rejects(f.read(),/owner conflict/);
 const g=reader();g.deps.getVapiWebhookSecret=()=>'';assert.equal((await g.read()).webhookVerified,false);
});
test('explicit pagination cannot be treated as a complete idle-call inventory',async()=>{
 const f=reader();f.calls.nextCursor='another-page';await assert.rejects(f.read(),/idle evidence/);
});
test('lifecycle is rechecked after provider reads and late source changes refuse',async()=>{
 const f=reader();let n=0;f.deps.assertBusinessEditorLifecycle=async s=>++n===1?s:{...s,subscriptionStatus:'canceled'};
 await assert.rejects(f.read(),/signup changed/);assert.equal(n,2);
});

test('provider credential omission stays explicitly unverified while mounted backend authentication is enforced',async()=>{
 const f=reader();delete f.e.phone.assistantId;f.e.phone.server={url:'https://fixture.invalid/voice'};
 f.e.gate.assistantSnapshot=structuredClone(f.e.assistant);
 const e=await f.read();assert.equal(e.webhookVerified,false);assert.equal(e.webhookAuthenticationEnforced,true);assert.equal(e.webhookCredentialEvidence,'not_disclosed');
 const p=require('../server/automaticAssistantConnectionPlan').prepareAutomaticAssistantConnection(e);assert.deepEqual(p.missingPrerequisites,[]);assert.equal(p.candidatePrepared,true);
});
test('a missing guard, missing backend authority or visible mismatched credentials never establishes protection',async()=>{
 for(const change of [f=>f.deps.isWebhookAuthEnforced=()=>false,f=>f.deps.getVapiWebhookSecret=()=>'',f=>f.e.assistant.server.secret='wrong',f=>f.e.assistant.server.secret='',f=>f.e.assistant.server.headers='invalid',f=>f.e.assistant.server.headers={'x-vapi-secret':'wrong'}]){
  const f=reader();change(f);const e=await f.read();assert.equal(e.webhookAuthenticationEnforced,false);assert.equal(e.webhookVerified,false);
 }
});
test('real HTTP rejects unauthenticated requests and mounted-auth proof refuses duplicate or misordered routes',async()=>{
 const express=require('express'),{once}=require('node:events'),{webhookAuthIsMounted}=require('../server/automaticNotificationActivationEvidence');
 const app=express();let executions=0;const auth=(req,res,next)=>req.get('x-vapi-secret')==='inert-fixture-secret'?next():res.sendStatus(401);
 app.post('/voice',auth,(_req,res)=>{executions++;res.sendStatus(204)});
 assert.equal(webhookAuthIsMounted(app,'/voice',auth),true);assert.equal(webhookAuthIsMounted(app,'/other',auth),false);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const url='http://127.0.0.1:'+server.address().port+'/voice';
 try{assert.equal((await fetch(url,{method:'POST'})).status,401);assert.equal(executions,0);assert.equal((await fetch(url,{method:'POST',headers:{'x-vapi-secret':'wrong'}})).status,401);assert.equal(executions,0);assert.equal((await fetch(url,{method:'POST',headers:{'x-vapi-secret':'inert-fixture-secret'}})).status,204);assert.equal(executions,1);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 app.post('/voice',(_req,res)=>res.sendStatus(204));assert.equal(webhookAuthIsMounted(app,'/voice',auth),false);
 const other=express();other.post('/voice',(_req,_res,next)=>next(),auth);assert.equal(webhookAuthIsMounted(other,'/voice',auth),false);
 const alias=express();alias.post(['/voice','/alias'],(_req,res)=>res.sendStatus(204));alias.post('/voice',auth);assert.equal(webhookAuthIsMounted(alias,'/voice',auth),false);
 const all=express();all.all('/voice',(_req,res)=>res.sendStatus(204));all.post('/voice',auth);assert.equal(webhookAuthIsMounted(all,'/voice',auth),false);
});

test('malformed authorization is refused independently of the expected secret text',async()=>{
 const f=reader();delete f.e.assistant.server.secret;f.e.assistant.server.headers={Authorization:'Basic fixture'};
 f.deps.getVapiWebhookSecret=()=>'invalid-auth-format';const e=await f.read();
 assert.equal(e.webhookAuthenticationEnforced,false);assert.equal(e.webhookVerified,false);
});
