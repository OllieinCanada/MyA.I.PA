'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const {isPrivateAccount, matchesRoute, decide, readUsage, recordAdmission} = require('../server/privateQaAllowance');

const config = {businessId:42, subscriptionId:'sub-test', signupAttemptId:'attempt',
  assistantId:'assistant', phoneNumberId:'line', phoneNumber:'+15555550100', status:'active'};
const callId = randomUUID();
const call = {id:callId, type:'inboundPhoneCall', phoneNumberId:'line',
  customer:{number:'+15555550101'}, phoneNumber:{id:'line',number:config.phoneNumber}};
const pin = createHash('sha256').update('qa-v1|42|sub-test|attempt|assistant|line|+15555550100|+15555550101').digest('hex');
const secondPin = createHash('sha256').update('qa-v1|42|sub-test|attempt|assistant|line|+15555550100|+15555550103').digest('hex');
const pins = new Set([pin, secondPin]);
const input = {authenticated:true, call, callId, config};

test('A synthetic account never matches production and an exact test tuple matches its own pin',()=>{
  assert.equal(isPrivateAccount('trial-call-reservations:test:42'),false);
  assert.equal(matchesRoute(input),false);
  assert.equal(matchesRoute(input,pins),true);
  for(const key of Object.keys(config)){
    assert.equal(matchesRoute({...input,config:{...config,[key]:'other'}},pins),false,key);
  }
});
test('A phone number or caller-provided flag cannot grant QA access',()=>{
  assert.equal(matchesRoute({...input,authenticated:false},pins),false);
  for(const change of [{type:'outboundPhoneCall'},{phoneNumberId:'wrong'},{phoneNumber:{id:'wrong'}},
    {phoneNumber:{number:'+15555550109'}},{customer:{number:'+15555550102'},privateQa:true},
    {customer:null},{transport:{forwardedFrom:'+15555550106'}},{forwardedFrom:'+15555550107'},
    {assistantId:'wrong'},{assistant:{id:'different'}},{callId:randomUUID()},{id:'bad'}]){
    assert.equal(matchesRoute({...input,call:{...call,...change}},pins),false);
  }
});
const lifecycle={state:'trial',startAt:100,endAt:300};
const base={eligible:true,callId,data:{},reservations:{},lifecycle,now:200,maxSeconds:300};
test('QA cannot reopen a closed, future, expired or unverified trial',()=>{
  for(const change of [{state:'ended'},{state:'unmanaged'},{state:'archived'},{state:'paid'},
    {startAt:201},{endAt:200},{startAt:null},{endAt:null}]){
    assert.equal(decide({...base,lifecycle:{...lifecycle,...change}}).action,'block');
  }
});
test('A shorter assistant cap wins and no QA call gets more than five minutes',()=>{
  for(const maxSeconds of [90,300,900])assert.equal(decide({...base,maxSeconds}).allowanceSeconds,Math.min(300,maxSeconds));
  for(const maxSeconds of [0,undefined,NaN,-1])assert.equal(decide({...base,maxSeconds}).action,'block');
});
test('Thirty slots survive hangups, replay and the normal trial cutoff',()=>{
  const data={privateQaCallIds:[]};
  for(let n=0;n<30;n++){
    const id=randomUUID();
    const next={...base,callId:id,data};
    assert.equal(decide(next).action,'allow-saved');
    Object.assign(data,recordAdmission(data,id,base.now));
    const reservations={[id]:{allowanceSeconds:300}};
    assert.equal(decide({...next,reservations}).duplicateReservation,true);
    assert.equal(decide({...next,reservations,eligible:false}).action,'block');
    assert.equal(decide({...base,reservations,data}).action,n===29?'block':'allow-saved');
    assert.equal(decide({...base,reservations:{[base.callId]:{allowanceSeconds:300}},data}).reason,'qa-in-progress');
    assert.equal(decide(next).reason,'qa-replay-closed');
  }
  assert.equal(decide({...base,data}).reason,'qa-limit-reached');
  assert.equal(decide({...base,data,eligible:false}),null);
});
test('Invalid QA state cannot reset the counter or give minutes back',async()=>{
  for(const privateQaCallIds of [null,{},['bad'],[callId,callId],Array.from({length:7},()=>randomUUID())]){
    const db={$queryRaw:async()=>[{data:{privateQaCallIds},usedSeconds:'1',callCount:'1'}]};
    await assert.rejects(readUsage(db,'test',42,new Date(),null),{code:'VOICE_TRIAL_USAGE_UNPROVEN'});
  }
});

test('Both direct callers need the same verified account and destination',()=>{
  const manual={...input,call:{...call,customer:{number:'+15555550103'}}};
  assert.equal(matchesRoute(manual,pins),true);
  assert.equal(matchesRoute({...manual,authenticated:false},pins),false);
  assert.equal(matchesRoute({...manual,config:{...config,businessId:43}},pins),false);
  assert.equal(matchesRoute({...manual,call:{...manual.call,forwardedFrom:'+15555550104'}},pins),false);
});

for(const midnight of ['2026-12-19T05:00:00Z','2026-03-09T04:00:00Z','2026-11-02T05:00:00Z']){
  test('Legacy grants count once, then renew at Toronto midnight '+midnight,async()=>{
    const now=Date.parse(midnight);
    const ids=Array.from({length:5},()=>randomUUID());
    const data={privateQaCallIds:ids,updatedAt:new Date(now-60000).toISOString()};
    const args={...base,data,now:now-1,lifecycle:{...lifecycle,endAt:now+86400000}};
    assert.equal(decide(args).action,'allow-saved');
    Object.assign(data,recordAdmission(data,callId,now-1));
    const fresh={...args,callId:randomUUID()};
    for(let i=6;i<30;i++){
      const next=randomUUID();
      assert.equal(decide({...fresh,callId:next}).action,"allow-saved");
      Object.assign(data,recordAdmission(data,next,now-1));
    }
    assert.equal(decide(fresh).reason,'qa-limit-reached');
    fresh.now=now;
    assert.equal(decide({...fresh,reservations:{[callId]:{allowanceSeconds:300}}}).action,'allow-saved');
    assert.equal(decide({...fresh,callId:ids[0]}).reason,'qa-replay-closed');
    assert.equal(decide({...fresh,lifecycle:{...args.lifecycle,endAt:now}}).reason,'qa-route-unavailable');
    for(let i=0;i<30;i++){
      const next=randomUUID();
      assert.equal(decide({...fresh,callId:next}).action,'allow-saved');
      Object.assign(data,recordAdmission(data,next,now));
    }
    assert.equal(data.privateQaCallIds.length,60);
    assert.equal(decide(fresh).reason,'qa-limit-reached');
    assert.equal(decide({...fresh,eligible:false}),null);
    await readUsage({$queryRaw:async()=>[{data,usedSeconds:'0',callCount:'0'}]},'test',42,new Date(),null);
  });
}

test('Missing, inconsistent or over-limit admission times cannot replenish a day',async()=>{
  const ids=Array.from({length:31},()=>randomUUID());
  for(const data of [
    {privateQaCallIds:[callId]},
    {privateQaCallIds:[callId],privateQaAdmittedAt:{}},
    {privateQaCallIds:[callId],privateQaAdmittedAt:{[randomUUID()]:100}},
    {privateQaCallIds:[callId],privateQaAdmittedAt:{[callId]:null}},
    {privateQaCallIds:ids,privateQaAdmittedAt:Object.fromEntries(ids.map(id=>[id,100]))},
  ]){
    await assert.rejects(readUsage({$queryRaw:async()=>[{data,usedSeconds:'0',callCount:'0'}]},
      'test',42,new Date(),null),{code:'VOICE_TRIAL_USAGE_UNPROVEN'});
  }
});

test('trial reconciliation preserves only the verified dedicated assistant and receiving line',()=>{
  const {isDedicatedRoute}=require('../server/privateQaAllowance');
  const gate={status:'active',businessId:72,phoneNumberId:'4a7c867a-be33-42e3-b176-48d58ffe914a',
    assistantId:'9d000b9f-fd6e-45e9-8629-54946daaf991'};
  const verify=g=>isDedicatedRoute(g,gate.phoneNumberId,gate.assistantId);
  assert.equal(verify(gate),true);
  for(const patch of [{status:'prepared'},{businessId:73},{phoneNumberId:'different'},{assistantId:'different'}])
    assert.equal(verify({...gate,...patch}),false);
  assert.equal(isDedicatedRoute(gate,gate.phoneNumberId,'other'),false);
  assert.equal(isDedicatedRoute(gate,'other',gate.assistantId),false);
  assert.equal(verify(null),false);
});

test('Monday restoration only targets the enrolled line and exact signup, including a retry after publication',()=>{
  const {mondayRestore,mondayDisplayName,assertMondayAssistant}=require('../server/privateQaAllowance');
  const qa='9d000b9f-fd6e-45e9-8629-54946daaf991', live='4a6af5b2-9f8a-4a9f-8809-660135442f6e';
  const gate={...config,businessId:72,phoneNumberId:'4a7c867a-be33-42e3-b176-48d58ffe914a',phoneNumber:'+13658327242',assistantId:qa};
  const signup={businessId:72,signupAttemptId:gate.signupAttemptId,subscriptionId:gate.subscriptionId,
    vapiPhoneNumberId:gate.phoneNumberId,vapiAssistantId:live};
  for (const assistantId of [qa,live]) {
    const saved={...gate,assistantId};
    assert.equal(mondayRestore(saved,signup,qa),true);
    for(const key of Object.keys(saved))assert.ok(!mondayRestore({...saved,[key]:'other'},signup,qa),key);
    for(const key of Object.keys(signup))assert.ok(!mondayRestore(saved,{...signup,[key]:'other'},qa),key);
    assert.ok(!mondayRestore(saved,signup,live));
    assert.ok(!mondayRestore(saved,signup,''));
  }
  const old='Monday electrical services Tuesday too';
  assert.equal(mondayDisplayName({...gate,assistantId:live},old),'Monday Electrical');
  assert.equal(mondayDisplayName({...gate,assistantId:live},'New name'),'New name');
  assert.equal(mondayDisplayName(gate,old),old);
  assert.throws(()=>assertMondayAssistant({id:live,model:{provider:'openai',model:'gpt-4o'}}),/UNVERIFIED/);
});

test('production credit is fixed, subscription-bound and expires with the trial',t=>{
  const qa=require('../server/privateQaAllowance');
  const {decideTrialCall,getTrialLifecycle}=require('../server/trialUsagePolicy');
  const signup={businessId:72,subscriptionId:'sub_example',subscriptionStatus:'trialing',
    trialStartAt:Date.now()-10000,trialEndAt:Date.now()+86400000,twilioPhoneNumber:'+13658327242',
    vapiPhoneNumberId:'4a7c867a-be33-42e3-b176-48d58ffe914a',vapiAssistantId:'4a6af5b2-9f8a-4a9f-8809-660135442f6e'};
  const limit=(fields={},id=72,key='synthetic')=>qa.productionLimit({...signup,...fields},id,key,3600);
  assert.equal(limit(),3600);
  t.mock.method(qa,'isPrivateAccount',key=>key==='synthetic');
  for(let i=0;i<3;i++)assert.equal(limit(),7200);
  for(const field of ['businessId','subscriptionId','twilioPhoneNumber','vapiPhoneNumberId','vapiAssistantId'])
    assert.equal(limit({[field]:null}),3600);
  assert.equal(limit({},73),3600);
  assert.equal(limit({},72,'other'),3600);
  assert.equal(limit({trialEndAt:Date.now()-1}),3600);
  assert.equal(limit({subscriptionStatus:'active'}),3600);
  const check=(usedSeconds,reservedSeconds)=>decideTrialCall({lifecycle:getTrialLifecycle(signup),
    usedSeconds,reservedSeconds,limitSeconds:limit(),completionReserveSeconds:300,assistantMaxSeconds:300});
  assert.equal(check(4122,300).action,'allow-saved');
  assert.equal(check(6900,0).action,'block');
  assert.equal(check(6800,400).action,'block');
});

test('Monday 393 keeps the saved direct assistant and silences only its summary tool',()=>{
  const {mondayVoiceResponse}=require('../server/privateQaAllowance');
  const content=require('../server/mondayElectricalPrompt');
  const tool={type:'function',function:{name:'send_call_summaries_auto_7242_4290b698_v1',parameters:{type:'object'}},
    messages:[{type:'request-complete',content:'Done.'}]};
  const model={provider:'openai',model:'gpt-4o',messages:[{role:'system',content}],tools:[tool]};
  const gate={...config,businessId:72,phoneNumberId:'4a7c867a-be33-42e3-b176-48d58ffe914a',phoneNumber:'+13658327242',
    assistantId:'4a6af5b2-9f8a-4a9f-8809-660135442f6e',assistantSnapshot:{model}};
  const saved={assistantId:gate.assistantId,assistantOverrides:{maxDurationSeconds:90}};
  const next=mondayVoiceResponse(gate,saved);
  assert.equal(next.assistantId,gate.assistantId);
  assert.equal(next.assistantOverrides.maxDurationSeconds,90);
  assert.equal(next.assistantOverrides.model.messages,undefined);
  const temporary=mondayVoiceResponse(gate,{assistant:{model,maxDurationSeconds:42}});
  assert.equal(temporary.assistant.maxDurationSeconds,42);
  for (const updated of [next.assistantOverrides.model,temporary.assistant.model]){
    assert.equal(updated.provider,'openai');
    assert.equal(updated.model,'gpt-4o');
    const description=updated.tools[0].function.description;
    assert.match(description,/Never promise follow-up/);
    assert.deepEqual(updated.tools,[{...tool,function:{...tool.function,description},messages:[...tool.messages,{type:'request-start',content:'',blocking:false}]}]);
  }
  assert.equal(tool.messages.length,1);
  for(const k of ['businessId','assistantId','phoneNumberId','phoneNumber','status'])
    assert.equal(mondayVoiceResponse({...gate,[k]:'other'},saved),saved);
  for(const delta of [{provider:'custom-llm'},{tools:[]},{tools:[tool,tool]},{messages:[{role:'system',content:'other'}]}])
    assert.equal(mondayVoiceResponse({...gate,assistantSnapshot:{model:{...model,...delta}}},saved),saved);
});
