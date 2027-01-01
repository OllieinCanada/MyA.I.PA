'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {listen,detail,quantity,counted}=require('./firstryHearing26');
const {plan}=require('./firstryLab24');

test('V2.6 fixes the greeting and temperature while preserving the signed lab transport and voice',()=>{
  const get=(...flags)=>plan('https://fixture.onrender.com','fixture',...flags);
  assert.deepEqual(get(false,true),get(false,false));
  const base=get(true),lab=get(true,true);
  const {keyterm}=lab.assistant.transcriber;
  assert.equal(new Set(keyterm).size,keyterm.length);
  assert.ok(keyterm.every(word=>!/^(yes|no|insulation|feeling|consent|send|text|agree|price)$/i.test(word)));
  for(const term of [...base.assistant.transcriber.keyterm,'installation','maintenance','repair',
    'ceiling fan','Grimsby','Beamsville','next week','road'])assert.ok(keyterm.includes(term));
  assert.equal(lab.assistant.firstMessage,"This test call is recorded. Thanks for calling Dave's Electrical. We handle commercial and residential electrical. Are you calling about a new installation, maintenance or repair?");
  assert.deepEqual(lab.assistant.model,{...base.assistant.model,temperature:0});
  assert.deepEqual({...lab,assistant:{...lab.assistant,name:base.assistant.name,
    firstMessage:base.assistant.firstMessage,model:base.assistant.model,
    transcriber:{...lab.assistant.transcriber,keyterm:base.assistant.transcriber.keyterm}}},base);
});

test('closed categories and named equipment use different phrase sets',()=>{
  const opening=listen({step:'OPEN'}),item=listen({step:'OPEN',equipmentPrompt:'What needs repairing?'});
  assert.equal(opening.job('insulation',{}),'installation');
  assert.equal(opening.job('maintainance',{}),'maintenance');
  for(const text of ['attic insulation','wire insulation','i need insulation','not insulation',
    'insulation or repair','isolation','inspection','attic fan','failing fan','cooling fan','squealing fan'])
    assert.equal(opening.job(text,{}),text);
  assert.equal(item.job('insulation',{}),'insulation');
  for(const [raw,expected] of [['feeling fan','ceiling fan'],['a sealing fan','a ceiling fan'],
    ['lite switch','light switch'],['pull pump','pool pump'],['circuit braker','circuit breaker']])
    assert.equal(item.job(raw,{}),expected);
  assert.equal(item.job('feeling fan',{disputedIntro:true}),'feeling fan');
  item.interim('Exhaust fan');
  assert.equal(item.job('feeling fan',{}),'feeling fan');
  assert.equal(listen({step:'TASK',equipment:true}).job('feeling fan',{}),'ceiling fan');
});

test('no cross-question substitutions, manufactured name, house number or affirmative',()=>{
  for(const step of ['RATES','CONTACT','OFFER','CLARIFY_SMS','DANGER','NAME','TOWN','RECAP']){
    const hearing=listen({step});
    for(const raw of ['insulation','feeling fan','yes','no','send it'])assert.equal(hearing.job(raw,{}),raw);
  }
  assert.equal(detail('name','Jay'),'Jay');
  assert.equal(detail('name','Feeling Fan'),'Feeling Fan');
  assert.equal(detail('name','Spelled Jay Ay Why'),'Jay');
  assert.equal(detail('streetAddress','42 Feeling Fan Road'),'42 Feeling Fan Road');
  assert.equal(detail('streetAddress','42 Willow Lain'),'42 Willow Lane');
  assert.equal(detail('houseNumber','for'),'for');
  assert.equal(detail('callbackTime','too PM'),'two PM');
  assert.equal(detail('workTime','not next weak'),'not next weak');
  assert.equal(detail('workTime','next weak'),'next week');
});

test('equipment type answers need a matching question and a single catalog interpretation',()=>{
  const p={step:'OPEN',equipmentPrompt:'What would you like installed?',noun:'fans'};
  const followup=listen(p);
  for(const text of ['the ceiling ones','ceiling please','the ceiling type','the ones that go on the ceiling',
    'theyre the sealing ones thanks'])assert.equal(followup.job(text,{}),'ceiling fans');
  assert.equal(followup.job('the exhaust ones',{}),'exhaust fans');
  assert.equal(followup.job('three ceiling ones',{}),'three ceiling fans');
  for(const text of ['not ceiling','exhaust or ceiling','the ceiling ones maybe','the pool ones','yes','send it'])
    assert.equal(followup.job(text,{}),text);
  assert.equal(listen({...p,noun:'pumps'}).job('ceiling please',{}),'ceiling please');
  assert.equal(listen({...p,noun:undefined}).job('the ceiling ones',{}),'the ceiling ones');
  followup.interim('Exhaust fans');
  assert.equal(followup.job('the ceiling ones',{}),'the ceiling ones');
});

test('an explicit quantity must modify a known device and have a single reading',()=>{
  for(const [line,n] of [['two ceiling fans',2],['i need to install 2 ceiling fans',2],
    ['install twelve new ceiling fans',12],['twenty four ceiling fans',24]])
    assert.equal(quantity(line,'ceiling fans'),n);
  for(const line of ['to ceiling fans','too ceiling fans','about two ceiling fans','two or three ceiling fans',
    '2 to 4 ceiling fans','ceiling fans at 24 pine road','two ceiling fans and three ceiling fans',
    'two hundred ceiling fans','zero ceiling fans','5551234 ceiling fans'])
    assert.equal(quantity(line,'ceiling fans'),undefined);
  assert.equal(counted('ceiling fan',2),'2 ceiling fans');
  assert.equal(counted('light switch',2),'2 light switches');
  assert.equal(counted('light switches',1),'1 light switch');
});
