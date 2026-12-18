'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const {isPrivateAccount, matchesRoute, decide, readUsage} = require('../server/privateQaAllowance');

const config = {businessId:42, subscriptionId:'sub-test', signupAttemptId:'attempt',
  assistantId:'assistant', phoneNumberId:'line', phoneNumber:'+15555550100', status:'active'};
const callId = randomUUID();
const call = {id:callId, type:'inboundPhoneCall', phoneNumberId:'line',
  customer:{number:'+15555550101'}, phoneNumber:{id:'line',number:config.phoneNumber}};
const pin = createHash('sha256').update('qa-v1|42|sub-test|attempt|assistant|line|+15555550100|+15555550101').digest('hex');
const input = {authenticated:true, call, callId, config};

test('A synthetic account never matches production and an exact test tuple matches its own pin',()=>{
  assert.equal(isPrivateAccount('trial-call-reservations:test:42'),false);
  assert.equal(matchesRoute(input),false);
  assert.equal(matchesRoute(input,pin),true);
  for(const key of Object.keys(config)){
    assert.equal(matchesRoute({...input,config:{...config,[key]:'other'}},pin),false,key);
  }
});
test('A phone number or caller-provided flag cannot grant QA access',()=>{
  assert.equal(matchesRoute({...input,authenticated:false},pin),false);
  for(const change of [{type:'outboundPhoneCall'},{phoneNumberId:'wrong'},{phoneNumber:{id:'wrong'}},
    {phoneNumber:{number:'+15555550109'}},{customer:{number:'+15555550102'},privateQa:true},
    {customer:null},{transport:{forwardedFrom:'+15555550106'}},{forwardedFrom:'+15555550107'},
    {assistantId:'wrong'},{assistant:{id:'different'}},{callId:randomUUID()},{id:'bad'}]){
    assert.equal(matchesRoute({...input,call:{...call,...change}},pin),false);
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
test('Six slots survive hangups, replay and the normal trial cutoff',()=>{
  const data={privateQaCallIds:[]};
  for(let n=0;n<6;n++){
    const id=randomUUID();
    const next={...base,callId:id,data};
    assert.equal(decide(next).action,'allow-saved');
    data.privateQaCallIds.push(id);
    const reservations={[id]:{allowanceSeconds:300}};
    assert.equal(decide({...next,reservations}).duplicateReservation,true);
    assert.equal(decide({...next,reservations,eligible:false}).action,'block');
    assert.equal(decide({...base,reservations,data}).reason,'qa-in-progress');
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
