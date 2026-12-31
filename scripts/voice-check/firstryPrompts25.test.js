'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {create,greeting,greeting25}=require('./firstryBackend24');
const {plan}=require('./firstryLab24');
const offer=require('./firstryAudio25.json').single;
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
    a.equal(next.step,'RATES');
    a.equal(next.text,kind==='installation'?require('./firstryAudio25.json').installation.text:rates.text);
    a.equal(next.recorded,true);
    const contact=answer('Yes');
    a.equal(contact.step,'CONTACT');
    a.ok(contact.text.includes('ceiling fan '+kind));
    a.match(answer('Yes').text,/Great! Which town/);
    a.match(answer('Fort Erie').text,/Got it, Fort Erie\. What's the house number/);
    const address=answer('12 Maple Street');
    a.equal(address.step,'NAME');
    a.match(address.text,/May I have your name/);
    a.doesNotMatch(address.text,/quote|pricing/);
    a.equal(m.current().step,'NAME');
    a.equal(answer('My name is Alex Smith.').text,'Nice to meet you, Alex! When would you prefer the work to start?');
    a.match(answer('Thursday').text,/put down Thursday as your preference/);
    const recap=answer('After six PM');
    a.equal(recap.step,'RECAP');
    a.equal(recap.text,'ceiling fan '+kind+' at 12 Maple Street, Fort Erie. Preferred start, Thursday. Requested callback, After six PM. Is that correct?');
    a.equal(answer('Yes').text,offer.text);
    a.equal(m.snapshot().testConsent,undefined);
    const closing=answer('Yes');
    a.equal(closing.step,'SMS_PENDING');
    a.equal(closing.text,"Thanks, Alex! I'll try to send your test summary now. Have a great day!");
    a.equal(m.snapshot().note.details.name,'Alex Smith');
    const text=callerReceipt(m.snapshot());
    a.match(text,/Thanks for calling, Alex!/);
    a.doesNotMatch(text,/Scheduling:|No visit or callback was booked/i);
    a.match(text,/Preferred callback: After six PM\n/);
    a.match(text,/Have a great day!\nReply STOP to opt out\.$/);
    a.doesNotMatch(text,/Smith|Nice to meet|Unverified|5550101/);
    if(kind==='installation'){
      a.match(text,/Free installation quote/);
      a.doesNotMatch(text,/\$|Labour/);
    }else a.match(text,/Minimum service visit: \$500\nLabour: \$50\/hour/);
  }
  a.equal(call().answer('I need my ceiling fan repaired').text,rates.text);
  a.equal(call().answer('Install my ceiling fan').step,'RATES');
  a.equal(call().answer('My ceiling fan needs maintenance').step,'RATES');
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
  a.equal(repeated.answer('Repairs').step,'TASK');
  a.equal(repeated.answer('My ceiling fan').step,'RATES');
});
test('a name is spoken only after acceptance, and never borrowed from another call',()=>{
  function nameTurn(){
    const c=call();
    for(const reply of ['Ceiling fan repair','Yes','Yes','Beanville','12 Maple Street'])c.answer(reply);
    a.equal(c.m.current().step,'NAME');
    return c;
  }
  const c=nameTurn();
  a.doesNotMatch(c.answer('Robin',{confidence:.6}).text,/Robin/);
  a.match(c.answer('Call me Anne-Marie Green').text,/^Thanks for clearing that up, Anne-Marie! When/);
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

function atName(){
  const c=call();
  for(const line of ['Repair a ceiling fan','Yes','Yes','Grimsby','23 Birch Street'])c.answer(line);
  a.equal(c.m.current().step,'NAME');
  return c;
}

test('an ordinary question can be answered from this call, then the same field is resumed',()=>{
  const {answer,m}=atName();
  const reply=answer('What did I call about?');
  a.equal(reply.step,'NAME');a.match(reply.text,/ceiling fan repair.*May I have your name/);
  a.match(answer('I am Sam').text,/meet you, Sam/);
  const check=answer('What town did I say?');
  a.equal(check.step,'WORKTIME');a.match(check.text,/You said Grimsby.*prefer the work/);
  a.match(answer('Next week').text,/next week as your preference/);
  a.match(answer('Is that booked?').text,/Nothing has been booked.*time is best/);
  a.match(answer('After 5 PM').text,/Preferred start, Next week.*Requested callback, After 5 PM/);
  a.equal(answer('Yep').step,'OFFER');
  a.equal(m.snapshot().testConsent,undefined);
  a.equal(answer('No').step,'NO_TEXTS');
});
test('volunteered times are kept distinct and not asked twice, with an independent recap and text decision',()=>{
  const {answer,m}=atName();
  const q=answer("I'm Jordan and I'd prefer next week, and you can call me around 5 PM.");
  a.equal(q.step,'RECAP');a.match(q.text,/Preferred start, next week.*Requested callback, Around 5 PM/);
  a.equal(answer('Yes').text,offer.text);
  a.equal(m.snapshot().testConsent,undefined);
  const closing=answer('Yes');
  a.equal(closing.step,'SMS_PENDING');
  a.match(closing.text,/Jordan.*try to send.*Have a great day!/);
  a.doesNotMatch(closing.text,/forwarded|we.ll get back|text was sent|delivered/);
  a.match(callerReceipt(m.snapshot()),/Thanks for calling, Jordan!.*23 Birch Street, Grimsby.*\$500.*\$50\/hour/s);
  const b=atName();
  b.answer('Sam');
  a.equal(b.answer('Thursday and please call me after 5 PM').step,'RECAP');
  a.equal(b.answer('Yes').step,'OFFER');
  a.equal(b.answer("Yes, but don't send a text.").step,'NO_TEXTS');
});
test('side questions, disputed preferences, silence and hazards never grant consent or change pricing',()=>{
  const c=atName();
  a.match(c.answer('Why do you need my name?').text,/identify your request.*May I have your name/);
  a.equal(c.answer('There are sparks, what name do you have?').step,'DANGER');
  a.equal(c.m.snapshot().testConsent,undefined);
  const d=atName();
  d.answer('Pat');
  a.equal(d.answer('Next week and call me at 3 PM and call me at 5 PM').step,'CALLBACKTIME');
  a.doesNotMatch(d.answer('Afternoons').text,/3 PM|5 PM/);
  a.equal(d.answer('Yes').step,'OFFER');
  a.equal(d.answer('What name do you have?').step,'NO_TEXTS');
  const e=call();
  e.answer('Repair my ceiling fan');
  a.equal(e.answer('Yes, is that booked?').step,'RATES');
  a.equal(e.m.snapshot().paid,false);
  a.equal(e.answer('No').step,'RATES_DECLINED');
});

test('a clear introduction carries through a repair without an extra name prompt',()=>{
  const c=call();
  a.equal(c.answer("Hi, I'm Morgan and my ceiling fan needs repair in Grimsby.").text,rates.text);
  a.match(c.answer('Yes').text,/Morgan.*best number/);
  a.equal(c.answer('Yes').step,'STREETADDRESS');
  a.equal(c.answer('12 Cedar Street').step,'WORKTIME');
  const price=c.answer('How much do you charge again?');
  a.ok(price.text.startsWith(rates.text.split(' Would you like')[0]));
  a.doesNotMatch(price.text,/Would you like to continue/);
  a.match(price.text,/prefer the work/);
  a.equal(c.answer('Tomorrow').step,'CALLBACKTIME');
  a.match(c.answer('When did I say to start?').text,/asked for tomorrow.*time is best/);
  a.equal(c.answer('9 AM').step,'RECAP');
  a.equal(c.answer('Yep').step,'OFFER');
  a.equal(c.m.snapshot().note.details.name,'Morgan');
  a.equal(c.answer('No').step,'NO_TEXTS');
});
test('no self-introduction is inferred from a low score, mood or a third party',()=>{
  for(const [opening,opts] of [
    ["I'm worried and my ceiling fan needs repair.",{}],
    ["My name is Jo and I need a ceiling fan repair.",{confidence:undefined}],
    ["I'm calling and I need a ceiling fan repair.",{}],
    ['My neighbour is Jane and I need a ceiling fan repair.',{}]
  ]){
    const c=call();
    a.equal(c.answer(opening,opts).step,'RATES');
    a.doesNotMatch(c.answer('Yes').text,/worried|Jo\b|calling|Jane/i);
    c.answer('Yes');c.answer('Grimsby');
    a.equal(c.answer('12 Cedar Street').step,'NAME');
  }
});

test('bundled ordinary answers skip only supplied details, including outside the service area',()=>{
  for(const town of ['Fort Erie','Beamsville']){
    const c=call();
    for(const input of ['Repair a pool pump','Yes','Yes'])c.answer(input);
    const next=c.answer(town+', my address is 42 Pine Street and my name is Jordan, and my start date is next week.');
    a.equal(next.step,'CALLBACKTIME');
    a.equal(c.answer('After dinner on Friday').step,'RECAP');
    a.equal(c.answer('Yes').step,'OFFER');
    a.equal(c.answer('Yes').step,'SMS_PENDING');
    const state=c.m.snapshot();
    a.equal(state.paid,town==='Fort Erie');
    a.equal(state.note.details.name,'Jordan');
    a.equal(state.note.details.workTime,'next week');
    a.equal(state.note.details.streetAddress,'42 Pine Street');
    a.equal(state.note.city,town);
    a.equal(state.note.details.callbackTime,'After dinner on Friday');
  }
});

test('conflicting volunteered towns keep the latest answer without applying rates',()=>{
  const c=call();
  a.equal(c.answer('Repair in Grimsby').step,'OPEN');
  a.equal(c.answer('A ceiling fan in Beamsville').step,'CONTACT');
  a.match(c.answer('Yes').text,/Beamsville/);
  a.equal(c.answer('Actually I want a new ceiling fan installation').step,'HOLD');
  a.equal(c.m.snapshot().paid,false);
  a.equal(c.m.snapshot().testConsent,undefined);
});

test('a street given early stays on file while the manager asks only for the missing details',()=>{
  const c=call();
  for(const input of ['A ceiling fan repair','Yes','Yes'])c.answer(input);
  a.equal(c.answer('42 Pine Street').step,'TOWN');
  a.equal(c.answer('Grimsby').step,'NAME');
  a.equal(c.answer("Sam, and I'd prefer Tuesday.").step,'CALLBACKTIME');
  a.match(c.answer('Anytime').text,/42 Pine Street, Grimsby.*Tuesday/);
  const d=call();
  a.equal(d.answer("Hi, I'm Sam and I'd like a ceiling fan repair in Grimsby, 42 Pine Street.").step,'RATES');
  a.equal(d.answer('Yes').step,'CONTACT');
  a.equal(d.answer('Yes').step,'WORKTIME');
  a.equal(d.answer('Tuesday').step,'CALLBACKTIME');
  a.match(d.answer('Anytime').text,/42 Pine Street, Grimsby.*Tuesday/);
});
