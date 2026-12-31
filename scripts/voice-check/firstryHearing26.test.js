'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {listen,detail}=require('./firstryHearing26');
const {plan}=require('./firstryLab24');

test('V2.6 extends only the signed lab vocabulary and keeps the existing transport and voice',()=>{
  const get=(...flags)=>plan('https://fixture.onrender.com','fixture',...flags);
  assert.deepEqual(get(false,true),get(false,false));
  const base=get(true),lab=get(true,true);
  const {keyterm}=lab.assistant.transcriber;
  assert.equal(new Set(keyterm).size,keyterm.length);
  assert.ok(keyterm.every(word=>!/^(yes|no|insulation|feeling|consent|send|text|agree|price)$/i.test(word)));
  for(const term of [...base.assistant.transcriber.keyterm,'installation','maintenance','repair',
    'ceiling fan','Grimsby','Beamsville','next week','road'])assert.ok(keyterm.includes(term));
  assert.deepEqual({...lab,assistant:{...lab.assistant,name:base.assistant.name,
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
