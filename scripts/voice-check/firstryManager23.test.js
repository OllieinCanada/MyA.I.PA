'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {sessions}=require('./firstryOffline23');
const {callbackResponse}=require('./firstryTestCaller23');
const {contact,valid}=require('./firstryManager23');
const number='+19055550123';
const start=t=>sessions(t)(true,number);
const fan='Our ceiling fan will not spin anymore.';
const steps=async(s,...turns)=>{
  for(const [step,...args] of turns){
    const result=await s.turn(...args);
    assert.equal(result.step,step,JSON.stringify(s.steps));
  }
};
async function begin(s){
  await steps(s,['SAFETY',fan],['CONTACT','No.'],['TOWN','Yes it is.'],
    ['RATES','Fort Erie.',{town:'Fort Erie'}]);
}
const name=['STREETADDRESS','Sam Green',{name:'Sam Green'}];
const address=['WORKTIME','12 Maple Street',{streetAddress:'12 Maple Street'}];
const date=['CALLBACKTIME','Next Tuesday',{workTime:'Next Tuesday'}];
const callback=['RECAP','After 6 PM',{callbackTime:'After 6 PM'}];
const confirm=['OFFER','Yes that is correct.',{intent:'confirmed'}];
const finish=['CALLBACK_ONLY',...confirm.slice(1)];
test('number is signed simulation data, never an arbitrary recipient',()=>{
  assert.ok(valid(number));
  for(const n of ['+19055550200','9055550123',true,null,undefined])assert.ok(!valid(n));
  assert.equal(callbackResponse('repair','CONTACT',contact,[]),'contact');
  assert.equal(callbackResponse('repair','CONTACT','Can I send texts?',[]),undefined);
});
test('callback number requires full question and a clear answer before intake',async t=>{
  const session=sessions(t);
  for(const line of ['No','Maybe','Yes?']){
    const s=session(true,number);
    await steps(s,['SAFETY',fan],['CONTACT','No']);
    if(line!=='No')await steps(s,['CONTACT',line]);
    await steps(s,['NO_CALLBACK',line]);
    assert.equal(s.note(),null);
  }
});
test('unproved safety playback needs a separate verified question and fresh reply',async t=>{
  const session=sessions(t);
  for(const mode of ['missing','verified','danger']){
    let checks=0;
    const sound=()=>false;
    sound.fixed=step=>step==='SAFETY'&&++checks===2&&mode==='verified';
    const s=session(true,number,sound);
    await steps(s,['SAFETY',fan],['SAFETY','No']);
    assert.equal(s.note(),null);
    if(mode==='verified')await steps(s,['CONTACT','No danger.'],['TOWN','Yes it is.']);
    if(mode==='missing')await steps(s,['UNVERIFIED_PROMPT','No']);
    if(mode==='danger')await steps(s,['DANGER','The outlet is sparking and there are sparks']);
  }
});
test('uncertainty during a safety or rate decision cannot become a callback',async t=>{
  const session=sessions(t);
  const s=session(true,number);
  await steps(s,['SAFETY',fan],['DANGER','Maybe']);
  assert.equal(s.note(),null);
  for(const answer of ['Maybe','No','Yes?']){
    const c=session(true,number);
    await begin(c);
    await steps(c,['RATES_DECLINED',answer]);
    assert.equal(c.note(),null);
  }
});
test('split address and duplicate tool requests only advance once',async t=>{
  const s=start(t);
  await begin(s);
  await steps(s,['NAME','Yes I agree.'],name,
    [...address,{fragments:['12','Maple Street'],duplicate:true}],date,callback,confirm,
    ['PREVIEWS','Yes you may.',{smsConsent:'yes'}]);
  assert.equal(s.note().details.streetAddress,'12 Maple Street');
  assert.deepEqual(s.note().followUp,[]);
  assert.equal(s.claims.length,0);
});
test('a clear answer to the follow-up completes the original address',async t=>{
  const s=start(t);
  await begin(s);
  await steps(s,['NAME','Yes I agree.'],name,['CLARIFY_FIELD','Maple Street',{streetName:'Maple Street'}]);
  assert.match(s.prompt(),/number/);
  await steps(s,['WORKTIME','12',{houseNumber:'12'}],date,callback);
  assert.match(s.prompt(),/12 Maple Street/);
  await steps(s,confirm,['VETO','No thank you.',{smsConsent:'no'}]);
  assert.deepEqual(s.note().followUp,[]);
  assert.equal(s.claims.length,0);
});
test('one targeted follow-up, partial address kept privately, omitted at recap',async t=>{
  const s=start(t);
  await begin(s);
  await steps(s,['NAME','Yes I agree.'],name,['CLARIFY_FIELD','Maple Street',{streetName:'Maple Street'}],
    ['WORKTIME','I do not know.',{houseNumber:'15'}],date,callback);
  assert.doesNotMatch(s.prompt(),/Maple|15|undefined|to be confirmed/i);
  assert.match(s.prompt(),/in fort erie/i);
  await steps(s,finish);
  const note=s.note();
  assert.deepEqual(note.followUp,[{field:'houseNumber',status:'To be confirmed'}]);
  assert.equal(note.details.streetName,'Maple Street');
  assert.equal(note.number,number);
  assert.equal(s.steps.includes('OFFER'),false);
});
test('one budget per detail even when a caller switches between confusion and uncertainty',async t=>{
  const s=start(t);
  await begin(s);
  const miss=['CLARIFY_FIELD','I already told you.',{conversationSignal:'repeated'}];
  await steps(s,['NAME','Yes I agree.'],miss,['STREETADDRESS','Maybe',{name:'Maybe'}],
    miss,['WORKTIME','I am not sure'],miss,['CALLBACKTIME','Maybe'],miss,['RECAP','Maybe']);
  assert.equal(s.steps.filter(x=>x==='CLARIFY_FIELD').length,4);
  assert.equal(s.prompt(),'ceiling fan repair in fort erie. Is that correct?');
  await steps(s,finish);
  assert.deepEqual(s.note().followUp.map(x=>x.field),['name','streetAddress','workTime','callbackTime']);
});
test('an equipment answer is consumed once and never authorizes pricing',async t=>{
  const s=start(t);
  await steps(s,['SAFETY','I need my full pump hooked up.'],['CONTACT','No'],['TASK','Yes it is'],
    ['TASK','Yes.',{equipment:'pool pump'},{interim:'Ye',duplicate:true}]);
  assert.doesNotMatch(s.prompt(),/is it a pool pump/i);
  await steps(s,['CALLBACK_ONLY','Yes.']);
  assert.equal(s.note().followUp[0].field,'jobKind');
  assert.ok(!s.steps.includes('RATES'));
});
test('danger and cancellation interrupt ordinary recovery immediately',async t=>{
  const session=sessions(t);
  for(const [line,status] of [['There are sparks coming from the outlet.','DANGER'],['Cancel','CANCELLED']]){
    const s=session(true,number);
    await begin(s);
    await steps(s,['NAME','Yes'],['CLARIFY_FIELD','Maybe'],[status,line]);
    assert.equal(s.note(),null);
  }
});
test('callback and recap confirmation never imply text permission',async t=>{
  const s=start(t);
  await begin(s);
  await steps(s,['NAME','Yes'],name,address,date,callback,confirm,
    ['CLARIFY_SMS','Maybe',{smsConsent:'unclear'}],['NO_TEXTS','Maybe',{smsConsent:'unclear'}]);
  assert.equal(s.claims.length,0);
});

// Historical records stop at different points. Run the proposed conversation
// through its ending with fresh synthetic responses, never recycled approvals.
const scenarios={
  danger:'There are sparks coming from the outlet.',
  install:'I need my swimming pool pump connected.',
  clarify:'I need my full pump hooked up.',
  service:'Could you inspect my electrical panel, please?',
  repair:fan
};
for(const [label,first] of Object.entries(scenarios))test('callback lab continuation '+label,async t=>{
  const sound=()=>false;
  let retries=0;
  sound.fixed=step=>step!=='SAFETY'||!['install','service'].includes(label)||retries++>0;
  const s=sessions(t)(true,number,sound);
  const replies={
    [label]:[first,{},label==='danger'?{gapMs:-700}:{}],clear:['No'],safeAgain:['No danger.'],
    contact:['Yes it is'],equipmentYes:['Yes',{equipment:'pool pump'}],
    fault:['My pool pump stopped working.'],newJob:['I need a new pool pump installation.'],
    inspect:['Please inspect my electrical panel.'],town:['Fort Erie',{town:'Fort Erie'}],
    price:['Yes I agree.'],name:name.slice(1),address:address.slice(1),
    streetOnly:['Maple Street',{streetName:'Maple Street'}],
    unknownNumber:['I do not know.',{intent:'unclear',unclearField:'houseNumber'}],
    work:date.slice(1),callback:callback.slice(1),confirm:confirm.slice(1),
    approve:['Yes you may.',{smsConsent:'yes'}],refuse:['No thank you.',{smsConsent:'no'}],
    courtesy:['Thank you goodbye.',{closing:'courtesy'}]
  };
  const played=[];
  let turn={step:'OPEN',text:s.prompt()};
  while(!turn.end&&played.length<20){
    const key=callbackResponse(label,turn.step,turn.text,played);
    assert.ok(replies[key]&&!played.includes(key),JSON.stringify([s.steps,turn.text,key]));
    played.push(key);
    turn=await s.turn(...replies[key]);
  }
  assert.equal(turn.step,label==='danger'?'DANGER':label==='clarify'?'CALLBACK_ONLY':'DONE');
  if(label==='danger')assert.equal(s.note(),null);
  else {
    assert.ok(played.includes('contact')&&played.includes('confirm'));
    assert.equal(played.includes('price'),label!=='install');
    assert.equal(s.steps.includes('PREVIEWS'),['install','repair'].includes(label));
    assert.deepEqual(s.note().followUp.map(f=>f.field),label==='clarify'?['houseNumber']:[]);
  }
  assert.equal(s.claims.length,0);
});
test('a delayed interim from a finished job answer does not strand the caller',async t=>{
  const session=sessions(t);
  const line='My pool pump stopped working.';
  for(const [partial,expected] of [[line,'TOWN'],['My pool pump','TOWN'],['My pool pump is new','WAIT_FOR_REPLY'],['There are sparks','DANGER']]){
    const s=session(true,number);
    await steps(s,['SAFETY','I need my full pump hooked up.'],['CONTACT','No'],['TASK','Yes it is.'],
      ['TASK','Yes',{equipment:'pool pump'}],[expected,line,{},{interim:'My pool pump',lateInterim:partial}]);
    assert.equal(s.note(),null);
  }
});
test('equivalent evening times are grounded, while changed times require clarification',async t=>{
  const session=sessions(t);
  for(const [v,expected] of [['After 6 PM','RECAP'],['After 6:00 PM','RECAP'],['After 6 AM','CLARIFY_FIELD'],['After 7 PM','CLARIFY_FIELD'],['After 6:30 PM','CLARIFY_FIELD']]){
    const s=session(true,number);
    await begin(s);
    await steps(s,['NAME','Yes'],name,address,date,[expected,'After 6 in the evening,',{callbackTime:v}]);
  }
});
test('a clipped callback question gets a new question, never an inferred yes',async t=>{
  const s=start(t);
  await steps(s,['SAFETY',fan],['CONTACT','No']);
  const prompt='Is the number you called from the best number a callback?';
  assert.equal(callbackResponse('repair','CONTACT',prompt,[]),'repeat');
  const retry=await s.turn('Please repeat that.',{},{prompt});
  assert.equal(retry.step,'CONTACT');
  assert.equal(s.note(),null);
  assert.equal(callbackResponse('repair',retry.step,retry.text,['repeat']),'contact');
  await steps(s,['TOWN','Yes it is.']);
});
test('the caller can restate its preferred callback time once',async t=>{
  const s=start(t);
  await begin(s);
  await steps(s,['NAME','Yes'],name,address,date);
  const retry=await s.turn('After 6 in the evening.',{callbackTime:'After 7 PM'});
  assert.equal(retry.step,'CLARIFY_FIELD');
  assert.equal(callbackResponse('install',retry.step,retry.text,['callback']),'callbackAgain');
  assert.equal(callbackResponse('install',retry.step,retry.text,['callback','callbackAgain']),undefined);
  await steps(s,callback,confirm);
});
