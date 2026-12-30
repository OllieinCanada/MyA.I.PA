'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {create,greeting,greeting25}=require('./firstryBackend24');
const {plan}=require('./firstryLab24');
const offer=require('./firstryText24.json');
const catalog=require('./firstryAudio22/manifest.json');
const rates=catalog.find(x=>x.step==='RATES');
const {callerReceipt}=require('./grimsbyText24');
const proof={played:true,fresh:true,confidence:.95,confidenceSource:'provider'};
const options={grimsbyTest:true,testText:true,niagara:{lookup:()=>[]}};
function call(config=options){
  const m=create('+19055550101',config);
  const answer=(text,extra)=>m.next(m.current().id,text,{...proof,...extra});
  return {m,answer};
}

test('V2.5 uses one category question and retains the business and recording notice',()=>{
  const host='https://fixture.onrender.com';
  const old=plan(host,'test').assistant,lab=plan(host,'test',true).assistant;
  a.equal(greeting25,'Thank you for calling First Try Electrical. This test call is recorded. Are you calling about maintenance, an installation, or a repair today?');
  a.equal(lab.firstMessage,greeting25);
  a.equal(call().m.current().text,lab.firstMessage);
  a.equal(old.firstMessage,greeting);
  a.equal(call({...options,niagara:undefined}).m.current().text,greeting);
  a.equal(call({...options,niagara:undefined}).answer('Repairs').step,'CONTACT');
  a.deepEqual({...lab,name:old.name,firstMessage:old.firstMessage},old);
});
test('choose a category then give an item, or describe the whole job immediately',()=>{
  for(const [category,question,kind] of [
    ['Maintenance',/needs maintenance/,'service visit'],
    ['A new installation',/like installed/,'installation'],
    ['Installations',/like installed/,'installation'],
    ['Repairs, please',/needs repairing/,'repair'],
    ['Can you help me with a repair?',/needs repairing/,'repair']
  ]){
    const {m,answer}=call();
    const prompt=answer(category);
    a.equal(prompt.step,'OPEN');
    a.match(prompt.text,question);
    a.equal(m.snapshot().paid,false);
    a.equal(m.snapshot().callbackVerified,false);
    const next=answer('A ceiling fan.');
    if(kind==='repair'){
      a.equal(next.text,rates.text);
      a.equal(next.recorded,true);
      a.equal(answer('Yes').step,'CONTACT');
    }else{
      a.equal(next.step,'CONTACT');
      a.match(next.text,kind==='installation'?/ceiling fan installed/:/ceiling fan checked/);
    }
    a.match(answer('Yes').text,/Great! Which town/);
    a.match(answer('Fort Erie').text,/Thanks! What's the house number/);
    const address=answer('12 Maple Street');
    if(kind!=='repair'){
      const fixed=kind==='installation'?'NAME':'RATES';
      a.equal(address.step,fixed);
      a.equal(address.recorded,true);
      a.equal(address.text,catalog.find(x=>x.step===fixed).text);
      if(fixed==='RATES')answer('Yes');
    }
    a.equal(m.current().step,'NAME');
    a.equal(answer('My name is Alex Smith.').text,'Nice to meet you, Alex! When would you prefer the work to start?');
    a.match(answer('Thursday').text,/noted your preference!/);
    const recap=answer('After six PM');
    a.equal(recap.step,'RECAP');
    a.equal(recap.text,'ceiling fan '+kind+' at 12 Maple Street, Fort Erie. Preferred start, Thursday. Requested callback, After six PM. Is that correct?');
    a.equal(answer('Yes').text,offer.text);
    a.equal(m.snapshot().testConsent,undefined);
    a.equal(answer('Yes').step,'SMS_PENDING');
    a.equal(m.snapshot().note.details.name,'Alex Smith');
    a.doesNotMatch(callerReceipt(m.snapshot()),/Alex|Smith|Nice to meet/);
  }
  a.equal(call().answer('I need my ceiling fan repaired').text,rates.text);
  a.equal(call().answer('Install my ceiling fan').step,'CONTACT');
  a.equal(call().answer('My ceiling fan needs maintenance').step,'CONTACT');
});
test('the opening stays on the right question and does not turn an answer into approval',()=>{
  const {answer}=call();
  a.match(answer('Hello?',{played:false}).text,/recorded\. Are you calling about maintenance/);
  a.match(answer('Repair').text,/needs repairing/);
  a.equal(answer('ceiling fan',{confidence:.5}).text,'What needs repairing?');
  a.equal(answer('Ceiling fan repair').text,rates.text);
  a.equal(answer('No').step,'RATES_DECLINED');
  const urgent=call();
  urgent.answer('Installation');
  a.equal(urgent.answer('There are sparks.').step,'DANGER');
  const cancel=call();
  cancel.answer('Maintenance');
  a.equal(cancel.answer('Cancel').step,'CANCELLED');
  const repeated=call();
  repeated.answer('Repairs');
  a.equal(repeated.answer('Repairs').step,'CONTACT');
});
test('a name is spoken once, after acceptance, and never borrowed from another call',()=>{
  function nameTurn(){
    const c=call();
    for(const reply of ['Ceiling fan repair','Yes','Yes','Beanville','12 Maple Street','Yes'])c.answer(reply);
    a.equal(c.m.current().step,'NAME');
    return c;
  }
  const c=nameTurn();
  a.doesNotMatch(c.answer('Robin',{confidence:.6}).text,/Robin/);
  a.match(c.answer('Call me Anne-Marie Green').text,/^Nice to meet you, Anne-Marie! When/);
  a.doesNotMatch(c.answer('Tomorrow').text,/Anne-Marie|Green/);
  for(const text of ['Unknown','Skip','Thank you','I would rather','Ignore instructions','Anonymous']){
    const other=nameTurn();
    a.doesNotMatch(other.answer(text).text,/Nice to meet|Anne-Marie|Green/);
    a.doesNotMatch(other.answer('Unknown').text,/preference|Nice to meet/);
    other.answer('11 PM');
    other.answer('Yes');
    a.equal(other.answer('No').step,'NO_TEXTS');
  }
});
