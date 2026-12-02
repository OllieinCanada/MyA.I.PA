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
  getVapiWebhookSecret:()=> 'inert-fixture-secret',TRIAL_USAGE_GATE_WEBHOOK_URL:'https://fixture.invalid/voice',safeEqualString:(a,b)=>a===b};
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
