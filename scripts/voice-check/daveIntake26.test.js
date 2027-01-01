'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create,greeting}=require('./daveIntake26');
const {callerReceipt}=require('./grimsbyText24');
const {connect}=require('./firstryQueue24');
const {plan}=require('./firstryLab24');
const {fixedLibrary}=require('./firstryFixed22');
const {offer,pricing}=require('./daveSpeech26');
const proof={confidence:.95,confidenceSource:'provider',played:true,fresh:true};
const defaults={testText:true,niagara:{lookup:()=>[]},matchesCaller:n=>n==='+19055550123'};
const job='I need two ceiling fans installed.';
const answers={OPEN:job,TASK:'Installation.',RATES:'Yes.',NAME:'Sam Green.',CONTACT:'Use this number.',
  LOCATION:'12 Maple Street in Fonthill.',TECHNICIAN:'Use the side door.',OFFER:'Yes.'};
function start(overrides={}){
  const s={},m=create({...defaults,...overrides},s);
  const answer=(line,extra={})=>m.next(m.current().id,line,{...proof,...extra});
  function until(step){
    for(let i=0;i<12&&m.current().step!==step&&!m.current().end;i++){
      const text=answers[m.current().step];
      assert.ok(text,m.current().step);
      answer(text);
    }
    assert.equal(m.current().step,step);
  }
  return {m,s,answer,until};
}

test('July repair example follows the original questions in order with separate lab consent',()=>{
  const {m,s,answer}=start();
  assert.equal(m.current().text,'This test call is recorded. Hi, thanks for calling. How are you today?');
  assert.equal(answer('I am good. I need an electrical repair.').text,pricing('repair').text);
  assert.equal(answer('Yes.').text,'Can I get your name?');
  assert.equal(answer('Avery Stone.').text,'What is the best mobile number for the callback?');
  assert.equal(answer('+1 905 555 0123.').text,'What is the service address?');
  assert.equal(answer('42 King Street in Hamilton.').text,'What should the technician know?');
  assert.equal(answer('The panel is buzzing and some outlets stopped working. Call me this afternoon.').text,
    'Can I send you two text messages?');
  assert.equal(s.pendingText,undefined);
  assert.deepEqual(s.submitted.details,{name:'Avery Stone',phone:'+19055550123',streetAddress:'42 King Street',
    town:'Hamilton',jobCategory:'repair',jobDescription:'The panel is buzzing and some outlets stopped working',
    callbackTime:'this afternoon'});
  assert.equal(answer('Yes.').text,"Thanks, I have everything I need. We'll follow up with you as soon as possible. Goodbye.");
  assert.deepEqual(m.snapshot().stages,[1,2,3,4,5,6,7,8,9]);
  assert.equal(m.snapshot().recapped,false);
  assert.equal(s.pendingText.note,s.submitted);
  assert.equal(answer('Yes.'),undefined);
  assert.doesNotMatch(callerReceipt(m.snapshot()),/To confirm|scheduled|pricing|5550123|Avery Stone/i);
});

test('a greeting alone invites the reason without inventing a customer or a job',()=>{
  for(const mood of ["I'm great thanks.",'I am fantastic.','Not bad, thanks.','Good. How are you?', 'Pretty good.']){
    const {m,answer}=start();
    assert.equal(answer(mood).step,'TASK');
    assert.deepEqual(m.snapshot().draft,{});
    if(mood.includes('How are you'))assert.match(m.current().text,/doing well/);
    assert.equal(answer('Insulation.').text,pricing('install').text);
    assert.equal(answer('Yes.').step,'NAME');
  }
});
test('repair, installation and maintenance follow the applicable isolated pricing recording',()=>{
  for(const [words,kind] of [['Repair.','repair'],['New installation.','install'],['Maintenance.','service'],
    ['My lights are flickering.','repair'],['Install two fans.','install']]){
    const {answer,m}=start();
    assert.equal(answer(words).text,pricing(kind).text);
    assert.equal(m.current().recorded,true);
    assert.equal(m.snapshot().draft.jobCategory,kind);
    assert.equal(answer('Yes.').step,'NAME');
  }
  assert.match(pricing('install').text,/free quote/i);
  assert.match(pricing('repair').text,/minimum service visit/i);
});
test('every combination of volunteered details skips only answered questions and never the approvals',()=>{
  const data=[['NAME','My name is Sam Green.'],['CONTACT','My number is 905-555-0123.'],
    ['LOCATION','My address is 12 Maple Street in Fonthill.'],['TECHNICIAN','Tell the technician the gate is open.']];
  for(let mask=0;mask<16;mask++){
    const {m,s,answer}=start();
    assert.equal(answer([job,...data.filter((_,i)=>mask&(1<<i)).map(x=>x[1]),
      'My start date is next week. Call me after 6 PM.'].join(' ')).step,'RATES');
    assert.equal(s.submitted,undefined);
    answer('Yes.');
    for(const [step] of data.filter((_,i)=>!(mask&(1<<i)))){
      assert.equal(m.current().step,step,String(mask));
      answer(answers[step]);
    }
    assert.equal(m.current().text,offer.text);
    assert.equal(s.pendingText,undefined);
    assert.equal(s.submitted.details.workTime,'next week');
    assert.equal(s.submitted.details.callbackTime,'after 6 PM');
    assert.equal(s.submitted.details.jobDescription,'I need two ceiling fans installed');
    assert.equal(s.submitted.details.technician,mask&8?'the gate is open':'Use the side door');
    assert.equal(answer('Yes.').step,'SMS_PENDING');
    assert.deepEqual(m.snapshot().stages,[1,2,3,4,5,6,7,8,9]);
  }
});
test('late volunteered corrections, quantities and multiple technician details survive together',()=>{
  const {m,s,answer,until}=start();
  until('CONTACT');
  assert.equal(answer('Use this number. Actually, my name is Jordan Green.').step,'LOCATION');
  assert.equal(answer('12 Maple Street, unit 2.').step,'TOWN');
  assert.equal(answer('Fonthill.').step,'TECHNICIAN');
  assert.equal(answer('The garage is on the left. Please use the side door.').step,'OFFER');
  assert.equal(s.submitted.details.name,'Jordan Green');
  assert.equal(s.submitted.details.streetAddress,'12 Maple Street unit 2');
  assert.equal(answer("Yes.").step,"SMS_PENDING");
  assert.match(callerReceipt(m.snapshot()),/two ceiling fans/);
  assert.match(callerReceipt(m.snapshot()),/garage is on the left. use the side door/);
});
test('equipment recognition still works in the technician answer after a generic repair',()=>{
  const {answer,until,s}=start();
  answer('Repair.');until('TECHNICIAN');
  assert.equal(answer('Two feeling fans. Call me back after work.').step,'OFFER');
  assert.match(s.submitted.details.jobDescription,/two ceiling fans/i);
  assert.equal(s.submitted.details.callbackTime,'after work');
});
test('caller ID requires an explicit reference or matching mobile number, never a stray yes',()=>{
  for(const value of ['Use this number.','The number I am calling from.',"Use the number I’m calling from.",
    'This number is fine.','905-555-0123','nine zero five five five five zero one two three']){
    const {until,answer}=start();until('CONTACT');answer(value);until('OFFER');
  }
  for(const value of ['Yes.', '905-555-0199','I do not know.','Text 905-555-0123.']){
    const {until,answer,s}=start();until('CONTACT');answer(value);until('CLOSED');
    assert.equal(s.pendingText,undefined);
  }
});
test('July greeting and reason stay separate unless the caller volunteers the work',()=>{
  const {m,s,answer}=start();
  assert.equal(m.current().text,'This test call is recorded. Hi, thanks for calling. How are you today?');
  assert.equal(answer('Pretty good, thanks.').step,'TASK');
  assert.equal(answer('Installation.').text,pricing('install').text);
  assert.equal(answer('Sure.').step,'NAME');
  assert.equal(answer('Avery.').step,'CONTACT');
  assert.equal(answer("The 1 that you're, uh, talking to right now, the 1 I'm calling calling from.").step,'LOCATION');
  assert.equal(m.snapshot().draft.phone,'caller');
  assert.equal(answer('3 40 Birch Street Avenue.').step,'TOWN');
  assert.equal(answer('Beamsville.').text,'What should the technician know?');
  assert.equal(answer('Not sure.').text,offer.text);
  assert.equal(s.submitted.details.streetAddress,'340 Birch Street Avenue');
  assert.equal(s.submitted.details.town,'Beamsville');
  assert.equal(s.submitted.addressCheck,'unlisted');
  assert.equal(s.submitted.details.technician,undefined);
  assert.equal(s.pendingText,undefined);
  assert.equal(answer('No.').step,'NO_TEXTS');
  assert.equal(s.pendingText,undefined);
});

test('caller references accept natural speech but cannot provide SMS consent or change destinations',()=>{
  for(const value of ["The one I'm calling from.",'The 1 I am calling from.',"The number I'm calling you from.",
    "It's the one I'm calling from right now.","The one you're talking to me on.","The number I’m calling calling from.",
    "Use the one im calling from. I'm not the homeowner. Call in the morning or afternoon."]){
    const {until,answer,m,s}=start();until('CONTACT');answer(value);
    assert.equal(m.snapshot().draft.phone,'caller',value);
    until('OFFER');
    assert.equal(s.pendingText,undefined);
  }
  const q=start();
  q.until('CONTACT');
  const response=q.answer("The one I'm calling from?");
  assert.equal(response.step,'CONTACT');
  assert.match(response.text,/can use the number/i);
  assert.equal(q.m.snapshot().draft.phone,undefined);
  assert.equal(q.s.pendingText,undefined);
  const {answer,until,m}=start();
  answer("I need a repair. Use the one I'm calling from. My name is Avery.");
  assert.equal(m.snapshot().draft.phone,'caller');
  assert.equal(answer('Yes.').step,'LOCATION');
  until('OFFER');
  for(const value of ["Not the one I'm calling from.","Don't use the number I'm calling from.",
    "The 1 I am calling from, or 905-555-0199.","The one I'm calling about.",
    "My neighbour's phone.",'The one.',"I'm calling from Hamilton.","Maybe the one I'm calling from."]){
    const c=start();c.until('CONTACT');c.answer(value);
    assert.notEqual(c.m.snapshot().draft.phone,'caller',value);
    c.until('CLOSED');assert.equal(c.s.pendingText,undefined);
  }
});
test('only a current, clear free-quote yes above 75% can skip playback verification',()=>{
  for(const extra of [{confidence:.75},{confidence:.749},{confidence:1.1},{confidenceSource:'unknown'},
    {fresh:false},{timeout:true},{conflict:true},{split:true},{refusal:true},{questioned:true},{deferRates:true}]){
    const {m,answer,until}=start();until('RATES');
    assert.equal(answer('Yeah. Sure.',{played:false,...extra}).step,extra.refusal?'RATES_DECLINED':'HOLD');
    assert.equal(m.snapshot().rateApproval,undefined);
  }
  const {m,s,answer,until}=start();until('RATES');
  assert.equal(answer('Yeah. Sure.',{played:false,confidence:.75001}).text,'Can I get your name?');
  assert.equal(m.snapshot().paid,false);
  assert.equal(s.pendingText,undefined);
  until('TECHNICIAN');
  assert.equal(answer('Actually I need a repair.').text,pricing('repair').text);
  assert.equal(m.snapshot().rateApproval,undefined);
  assert.equal(answer('Yes.',{confidence:1,played:false}).step,'HOLD');
  assert.equal(s.pendingText,undefined);
});
test('a stale or disputed approval, low confidence, a refusal or silence cannot authorize paid rates',()=>{
  for(const [raw,extra] of [['Maybe.'],['No.'],['Yes, but later.'],['Yes.',{played:false}],['Yes.',{deferRates:true}],
    ['Yes.',{split:true}],['Yes.',{fresh:false}],['Yes.',{timeout:true}],['Yes.',{conflict:true}],['Yes.',{confidence:.75}]]){
    const {m,s,answer}=start();answer('Repair.');
    assert.equal(m.next(m.current().id-1,'Yes.',proof),undefined);
    assert.equal(answer(raw,extra).end,true);
    assert.equal(m.snapshot().rateApproval,undefined);
    assert.equal(s.submitted,undefined);assert.equal(s.pendingText,undefined);
  }
});
test('a price change requires a new approval before the offer',()=>{
  const {m,answer,until,s}=start();
  until('TECHNICIAN');
  assert.equal(answer('Actually I need a repair.').text,pricing('repair').text);
  assert.equal(m.snapshot().rateApproval,undefined);
  assert.equal(s.submitted,undefined);
  assert.equal(answer('No.').end,true);
  assert.equal(s.pendingText,undefined);
});
test('questions at each turn resume the unfinished question, preserving verified answers only',()=>{
  const {m,answer,s}=start();
  assert.match(answer('Do you take cash?').text,/website for payment options.*new installation/);
  assert.equal(answer('Repair.').step,'RATES');
  assert.match(answer('Yes. When do you close?').prelude,/website for our current hours/);
  assert.equal(m.snapshot().rateApproval,undefined);
  assert.equal(answer('Yes.').step,'NAME');
  assert.match(answer('Why do you need my name?').text,/identify your request.*Can I get your name/);
  assert.match(answer('My name is Sam. Do you take cards?').text,/website.*mobile number/);
  assert.match(answer('Is this recorded?').text,/recorded.*mobile number/);
  assert.equal(answer('Use this number. The town is Fonthill.').step,'STREETADDRESS');
  assert.match(answer('12 Maple Street. What are your hours?').text,/website.*technician/);
  assert.match(answer('Why do you need that?').text,/work or access.*technician/);
  assert.equal(answer('Use the side door.').step,'OFFER');
  assert.equal(answer('Yes. What is in the text?').step,'OFFER');
  assert.equal(s.pendingText,undefined);
  assert.equal(answer('Yes.').step,'SMS_PENDING');
  assert.equal(s.pendingText.note.details.name,'Sam');
});
test('explicit permission, delivery eligibility and withdrawal are independent from price approval',()=>{
  for(const [line,extra] of [['Yes?',{}],['No.'],['Maybe.'],['Yes, actually no.'],['Yes.',{confidence:.2}],
    ['Yes.',{conflict:true}],['Yes.',{split:true}],['Yes.',{played:false}],['Yes.',{fresh:false}],['Yes.',{timeout:true}]]){
    const {s,until,answer}=start();until('OFFER');
    answer(line,extra);assert.equal(s.pendingText,undefined);
  }
  for(const testText of [false,true]){
    const {answer,s,until}=start({testText});
    answer('Repair. No texts please.');until('NO_TEXTS');assert.equal(s.pendingText,undefined);
  }
  const {s,until,m}=start();until('SMS_PENDING');m.checkOptOut('No texts.');assert.equal(s.pendingText,undefined);
});
test('a last-minute edit is never permission and invalidates the original note',()=>{
  const {s,until,answer,m}=start();until('OFFER');
  const old=s.submitted,id=m.current().id;
  assert.equal(answer('Actually, the start date is next week.',{editEligible:true}).step,'OFFER');
  assert.notEqual(s.submitted,old);assert.equal(s.pendingText,undefined);
  assert.equal(m.next(id,'Yes.',proof),undefined);
  assert.equal(answer('Yes.').step,'SMS_PENDING');
  assert.equal(s.pendingText.note.details.workTime,'next week');
});
test('distress, cancellation and opt-out signals cannot be overridden by confidence',()=>{
  for(const step of Object.keys(answers).filter(k=>k!=='TASK')){
    for(const [line,end] of [['There are sparks.','DANGER'],['Cancel.','CANCELLED']]){
      const {s,answer,until}=start();until(step);
      const p=answer(line,{confidence:1});assert.equal(p.step,end);
      assert.doesNotMatch(p.text,/911|emergency/);assert.equal(s.pendingText,undefined);assert.equal(s.submitted,undefined);
    }
  }
});
test('the old lab and unregistered calls retain the original dialog and model',()=>{
  for(const [v25,v26] of [[false,false],[false,true],[true,false]]){
    const {assistant}=plan('https://fixture.onrender.com','key',v25,v26);
    assert.notEqual(assistant.firstMessage,greeting);
    assert.equal(assistant.model.temperature,undefined);
  }
});
test('the queue recovers a silent greeting once, then holds without collecting information',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
  const s={events:[],start:Date.now(),end:0,recordings:[],telemetry:{parseErrors:0}};
  const q=connect(s,'+19055550123',fixedLibrary('https://fixture.onrender.com',true,true,true),()=>{},
    {...defaults,grimsbyTest:true,v26:true,daveIntake:true});
  t.after(q.stop);
  t.mock.timers.tick(22000);assert.equal(q.snapshot().step,'TASK');
  t.mock.timers.tick(15000);assert.equal(q.snapshot().step,'HOLD');
  assert.deepEqual(s.events.filter(e=>e.kind==='order').map(e=>e.step),['OPEN','TASK','HOLD']);
});

test('facts offered with a price response are kept separately from permission',()=>{
  const {m,answer,until}=start();
  until('RATES');
  assert.equal(answer('Yes. My name is Kim.',{deferRates:true}).step,'RATES');
  assert.equal(m.snapshot().draft.name,'Kim');
  assert.equal(m.snapshot().rateApproval,undefined);
  assert.equal(answer('Yes.').step,'CONTACT');
  assert.equal(answer("Don't use this number.").step,'LOCATION');
  assert.equal(m.snapshot().draft.phone,undefined);
});
test('a town name in the street cannot fill the city and a deadline is not a booking',()=>{
  const {m,answer,until}=start();
  until('LOCATION');
  assert.equal(answer("It's at 14 Fonthill Street, Unit 4.").step,'TOWN');
  assert.equal(answer('Welland. I need work done by Friday.').step,'TECHNICIAN');
  assert.equal(m.snapshot().draft.streetAddress,'14 Fonthill Street Unit 4');
  assert.equal(m.snapshot().draft.workTime,'by Friday');
  assert.equal(m.snapshot().draft.town,'Welland');
});
