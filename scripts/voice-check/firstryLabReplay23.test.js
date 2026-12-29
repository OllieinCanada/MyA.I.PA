'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {sessions}=require('./firstryOffline23');
const openings={danger:'There are sparks coming from the outlet.',install:'I need my swimming pool pond connected.',
 repair:'Our ceiling fan will not spin anymore.',service:'Could you inspect my electrical panel, please?',clarify:'I need my full pump hooked up.'};
for(const [label,line] of Object.entries(openings))test('V23 lab replay '+label,async t=>{
 const s=sessions(t)();
 const turn=async(expected,...args)=>{
  const r=await s.turn(...args);
  assert.equal(r.step,expected,JSON.stringify([label,s.steps,r.text]));
  return r.text;
 };
 if(label==='danger')return void await turn('DANGER',line);
 await turn('SAFETY',line);
 // Only interim length was logged. Simulate an inconsistent three-character partial.
 if(label==='clarify')await turn('SAFETY','No.',{},{interim:'now'});
 let r=await s.turn('No.');
 if(label==='install'||label==='clarify'){
  assert.match(r.text,/pool pump/i);
  await turn('TASK',label==='install'?'This is a new installation.':'I just told you.');
  await turn('TOWN',label==='install'?'A new pool pump installation':'My pool pump stopped working');
 }else if(label==='service'&&r.step==='TASK')await turn('TOWN','Please inspect the panel');
 else assert.equal(r.step,'TOWN');
 const install=label==='install';
 await turn(install?'NAME':'RATES','Fort Erie.',{town:'Fort Erie'});
 if(!install)await turn('NAME','Yes. I agree.');
 await turn('STREETADDRESS','Sam Green.',{name:'Sam Green'});
 await turn('WORKTIME','12 Maple Street.',{streetAddress:'12 Maple Street'});
 await turn('CALLBACKTIME','Next Tuesday.',{workTime:'Next Tuesday'});
 const recap=await turn('RECAP','After 6 in the evening.',{callbackTime:label==='service'?'After 6 PM':'After 6 in the evening'});
 if(['repair','service'].includes(label)){
  const prompt=recap.replace(label==='repair'?/next /i:/6 /,'');
  assert.notEqual(prompt,recap);
  assert.equal(await turn('RECAP','Please repeat that.',{},{prompt}),recap);
 }
 await turn('OFFER','Yes. That is correct.',{intent:'confirmed'});
 if(label==='clarify')await turn('CLARIFY_SMS','Maybe.',{smsConsent:'unclear'});
 if(label==='service')assert.ok(['VETO','NO_TEXTS'].includes((await s.turn('No thank you.',{smsConsent:'no'})).step));
 else await turn('PREVIEWS','Yes',{smsConsent:'yes'});
 assert.equal(s.claims.length,0);
});
test('no clearance on hazards or repeated conflicts',async t=>{
 const session=sessions(t);
 for(const interim of ['sparks','yes','now']){
  const s=session();
  await s.turn(openings.repair);
  let r=await s.turn('No',{},{interim});
  if(interim==='now'){
   assert.equal(r.step,'SAFETY');
   r=await s.turn('No',{},{interim});
  }
  assert.equal(r.step,'DANGER');
 }
});
test('caller preserves an inspection and refuses clipped dates and times',()=>{
 const {response}=require('./firstryTestCaller23');
 assert.equal(response('service','TASK','',[]),'inspect');
 const words='Ceiling fan repair at 12 Maple Street Fort Erie preferred start next Tuesday requested callback after 6 PM Is that correct?';
 assert.equal(response('repair','RECAP',words,[]),'confirm');
 for(const missing of ['next ','6 ','12 '])assert.equal(response('repair','RECAP',words.replace(missing,''),[]),'repeat');
});
test('fresh equipment confirmation is separate from the job and pricing',async t=>{
 const session=sessions(t);
 for(const [opening,bad,answer,step] of [[openings.install,'I need a new Pelham installation.','This is a new installation.','NAME'],
   [openings.clarify,'My tool pump stopped working.','It stopped working.','RATES']]){
  const s=session();
  await s.turn(opening);
  const first=await s.turn('No');
  const retry=await s.turn(bad);
  assert.equal(retry.step,'TASK');
  assert.notEqual(first.text,retry.text);
  assert.equal((await s.turn('Yes')).step,'TASK');
  assert.equal((await s.turn(answer)).step,'TOWN');
  assert.equal((await s.turn('Fort Erie',{town:'Fort Erie'})).step,step);
 }
});
test('requesting a repeat on lab ASR variants cannot confirm or approve SMS',async t=>{
 const session=sessions(t);
 for(const [from,to] of [['fort erie','4 Erie'],['Requested callback','Request callback']]){
  const s=session();
  await require('./firstryOffline23').toRates(s);
  await s.turn('Yes');
  await s.turn('Sam',{name:'Sam'});
  await s.turn('12 Maple Street',{streetAddress:'12 Maple Street'});
  await s.turn('Next Tuesday',{workTime:'Next Tuesday'});
  const r=await s.turn('After six',{callbackTime:'After 6 PM'});
  const prompt=r.text.replace(from,to);
  assert.notEqual(prompt,r.text);
  const replay=await s.turn('Please repeat that.',{conversationSignal:'repeated'},{prompt});
  assert.deepEqual(replay,r);
  assert.equal((await s.turn('Yes',{intent:'confirmed'})).step,'OFFER');
  assert.equal((await s.turn('No thank you',{smsConsent:'no'})).step,'VETO');
 }
});
test('test caller answers the actual equipment question before giving a job type',async t=>{
 const {response,clips}=require('./firstryTestCaller23');
 const session=sessions(t);
 for(const label of ['install','clarify']){
  const s=session(), played=[];
  await s.turn(openings[label]);
  let result=await s.turn('No');
  for(let i=0;i<3&&result.step==='TASK';i++){
   const key=response(label,'TASK',result.text,played);
   assert.ok(!played.includes(key));
   played.push(key);
   result=await s.turn(key==='frustrated'?'I just told you':clips[key]);
  }
  assert.equal(result.step,'TOWN');
  assert.equal((await s.turn('Fort Erie',{town:'Fort Erie'})).step,label==='install'?'NAME':'RATES');
 }
 const s=session();
 await s.turn(openings.install);
 await s.turn('No');
 for(let i=0;i<2;i++)assert.equal((await s.turn('I just told you')).step,'TASK');
 assert.equal((await s.turn('I just told you')).step,'UNRESOLVED_EQUIPMENT');
});

test('V2.3 enables greeting interruptions and gives hazards priority over unfinished playback',async t=>{
 const session=sessions(t);
 const s=session();
 assert.equal(s.assistant.firstMessageInterruptionsEnabled,true);
 assert.equal(s.assistant.stopSpeakingPlan.numWords,0);
 assert.equal((await s.turn(openings.danger,{},{gapMs:-700})).step,'DANGER');
 const c=session();
 await c.turn(openings.clarify);
 await c.turn('No');
 assert.equal((await c.turn(openings.danger,{},{gapMs:-700})).step,'DANGER');
 const {response}=require('./firstryTestCaller23');
 const question='Is it the pump for your swimming pool?';
 assert.equal(response('clarify','REPEAT_FIELD',question,['equipmentYes']),'equipmentAgain');
 assert.equal(response('clarify','REPEAT_FIELD','May I send texts?',[]),undefined);
});
