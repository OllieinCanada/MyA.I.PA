'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {matchTown,resolve,checkAddress}=require('./firstryLocation25');
const {index,municipality,load}=require('./niagaraDirectory25');
const {names}=require('./firstryNiagara22');
const {create}=require('./firstryBackend24');
const {callerReceipt}=require('./grimsbyText24');
const book=index();
book.add('Lincoln','41','Cedar Street');
book.add('Grimsby','42','Cedar Street');
book.add('Lincoln','43','Cedar Street');
book.add('Grimsby','43','Cedar Street');
book.add('Grimsby','41','Cedar Street West');

test('exact places, sound and spelling candidates stay distinct',()=>{
  for(const name of names)a.deepEqual(matchTown(name),{name,exact:true});
  for(const phrase of ['Beanville','Beemzvil','Deansville','Beansville, Ontario']){
    a.deepEqual(matchTown(phrase),{name:'Beamsville',suggested:true});
  }
  for(const text of ['Grimsby Road','not Grimsby','Lincoln or Grimsby','maybe Beamsville',
    'Beamsville?','Grimsby and Lincoln','41 Cedar Street','near Grimsby','yes','stop'])
    a.equal(matchTown(text),undefined,text);
  a.equal(matchTown('Grimsby!',true).confident,true);
  a.equal(municipality('Beamsville'),'Lincoln');
  a.equal(municipality('West Lincoln'),'West Lincoln');
  a.equal(municipality('Smithville'),'West Lincoln');
});
test('municipal matches never choose a community, drop a direction or invent a civic number',()=>{
  a.equal(checkAddress(book,'41 Cedar St.','Beamsville'),'matched');
  a.equal(checkAddress(book,'41 Cedar St W','Grimsby'),'matched');
  a.equal(checkAddress(book,'41 Cedar St','Grimsby'),'conflict');
  a.equal(checkAddress(book,'41 Cedar Ave','Grimsby'),'unlisted');
  a.equal(checkAddress(book,'99 Cedar Street','Grimsby'),'unlisted');
  a.equal(checkAddress(book,'43 Cedar Street','Lincoln'),'multiple');
  a.equal(checkAddress(book,'41 Cedar Street','West Lincoln'),'conflict');
  a.equal(checkAddress(book,'41 Cedar Street',undefined),'unconfirmed');
  a.equal(checkAddress({},'41 Cedar Street','Grimsby'),'unavailable');
  a.equal(resolve(matchTown('Grimsby'),book,'42 Cedar Street').city,'Grimsby');
  for(const [raw,address] of [['Grimsby','43 Cedar Street'],['Grimsby','41 Cedar Street'],
    ['Beamsville','41 Cedar Street'],['Beanville','41 Cedar Street'],['Grim B','42 Cedar Street']])
    a.ok(resolve(matchTown(raw),book,address).question);
});
test('bulk loader requires a complete regional snapshot and uses fixed public parameters',async()=>{
  const cities=[...new Set(names.map(municipality))];
  const rows=cities.map((Municipality,i)=>({attributes:{OBJECTID:i+1,Full_StreetNo:'12',
    StreetName:'Maple',StreetType:'Avenue',Municipality}}));
  function source(features){
    return async params=>{
      if(params.returnCountOnly)return {count:cities.length};
      a.equal(params.resultOffset,0);
      a.equal(params.orderByFields,'OBJECTID ASC');
      a.ok(!params.where&&!params.geometry&&!params.outFields.includes('Unit'));
      return {features};
    };
  }
  const result=await load(source(rows));
  a.equal(result.lookup('12 Maple Ave').length,12);
  await a.rejects(load(source(rows.slice(1))),/incomplete/);
  await a.rejects(load(source([...rows.slice(1),rows[1]])),/incomplete/);
  await a.rejects(load(source([...rows.slice(1),{attributes:{OBJECTID:1,Municipality:'Other'}}])),/invalid/);
});
const proof={played:true,fresh:true,confidence:.99,confidenceSource:'provider'};
function call(opening='Repair my ceiling fan',directory=book){
  const m=create('+19055550101',{grimsbyTest:true,testText:true,niagara:directory});
  const answer=(line,more)=>m.next(m.current().id,line,{...proof,...more});
  if(answer(opening).step==='RATES')answer('Yes');
  answer('Yes');
  return {m,answer};
}
function finish({m,answer}){
  for(const line of ['Sam','Next week','11 PM'])answer(line);
  a.equal(m.current().step,'RECAP');
  a.equal(answer('Yeah').step,'OFFER');
  a.equal(m.snapshot().testConsent,undefined);
  a.equal(answer('Yes').step,'SMS_PENDING');
  return m.snapshot();
}
test('town confirmation precedes address and cannot grant coverage, price or SMS permission',()=>{
  for(const [town,reply,score] of [['Beanville','Yes'],['Grimsby','Bravo',{confidence:undefined}],['Deansville','Beamsville']]){
    const c=call();
    const check=c.answer(town,score||{confidence:.75});
    a.equal(check.step,'TOWN');
    a.match(check.text,/Beamsville/);
    a.equal(c.answer(reply).step,'STREETADDRESS');
    a.equal(c.answer('99 Cedar Street').step,'NAME');
    a.equal(c.m.next(check.id,'Golf',proof),undefined);
    const state=finish(c);
    a.equal(state.paid,false);
    a.equal(state.note.addressCheck,'unlisted');
    a.equal(state.testConsent.unpriced,true);
    a.match(callerReceipt(state),/Location: 99 Cedar Street, Beamsville/);
    a.doesNotMatch(callerReceipt(state),/Pricing:/);
  }
});
test('one inconclusive retry keeps other fields and leaves coverage unresolved',()=>{
  for(const [line,extra] of [[''],['No'],['Maybe'],['Yes?',{}],['Yes',{confidence:.75}],['Yes',{confidence:.72,townConflict:true}]]){
    const c=call();
    a.equal(c.answer('Beanville',{confidence:.75}).step,'TOWN');
    a.equal(c.answer(line,extra).step,'STREETADDRESS');
    a.equal(c.answer('41 Cedar St').step,'NAME');
    const state=finish(c),body=callerReceipt(state);
    a.equal(state.note.city,undefined);
    a.deepEqual(state.note.unverified,{town:'Unverified'});
    a.match(body,/Job: Ceiling fan repair\nLocation: 41 Cedar St, To confirm\nPreferred start date: Next week\nPreferred callback: 11 PM/);
  }
});
test('a conflicting address cannot silently grant Grimsby pricing, even on the repeat',()=>{
  const direct=call();
  direct.answer('Grimsby');
  a.equal(direct.answer('41 Cedar Street').step,'NAME');
  const result=finish(direct);
  a.equal(result.note.city,'Grimsby');
  a.equal(result.note.addressCheck,'conflict');
  a.ok(result.note.followUp.some(row=>row.field==='serviceArea'));
  a.equal(result.paid,false);
  a.equal(result.testConsent.unpriced,true);
  a.match(callerReceipt(result),/Location: 41 Cedar Street, Grimsby/);
  a.doesNotMatch(callerReceipt(result),/Street address:|Unverified|Pricing:|\$/);
  for(const reply of ['Grimsby','Yes','Beamsville']){
    const c=call();
    a.match(c.answer('Grimsby',{confidence:.72}).text,/Did you mean Grimsby/);
    a.equal(c.answer(reply).step,'STREETADDRESS');
    a.equal(c.answer('41 Cedar Street').step,'NAME');
    const state=finish(c);
    a.equal(state.paid,false);
    a.equal(state.note.city,reply==='Yes'?'Grimsby':reply);
  }
});
test('opening suggestions, partial streets, address directions and outages stay local to the call',()=>{
  const c=call('Repair a ceiling fan in Beanville');
  a.equal(c.m.current().step,'STREETADDRESS');
  a.match(c.m.current().text,/Beamsville/);
  a.equal(c.answer('41').step,'CLARIFY_FIELD');
  a.equal(c.answer('Cedar Street').step,'NAME');
  a.equal(finish(c).note.addressCheck,'matched');
  const d=call();
  d.answer('Grimsby');
  a.equal(d.answer('41 Cedar Street West').step,'NAME');
  a.equal(finish(d).note.addressCheck,'matched');
  const e=call('Repair my ceiling fan',{status:'unavailable'});
  e.answer('Grimsby');
  a.equal(e.answer('42 Cedar Street').step,'NAME');
  const state=finish(e);
  a.equal(state.note.addressCheck,'unavailable');
  a.equal(state.note.city,'Grimsby');
  a.equal(state.note.unverified.addressCheck,'Unverified');
});
test('price refusal, hazard and opting out remain independent of location',()=>{
  const m=create('+19055550101',{grimsbyTest:true,testText:true,niagara:book});
  a.equal(m.next(m.current().id,'Repair a pool pump',proof).step,'RATES');
  a.equal(m.next(m.current().id,'No',proof).step,'RATES_DECLINED');
  a.equal(m.snapshot().callbackVerified,false);
  const d=call();
  d.answer('Beanville',{confidence:.75});d.answer('Yes');
  a.equal(d.answer('Yes, there are sparks').step,'DANGER');
  const e=call();
  for(const line of ['Grimsby','42 Cedar Street','Sam','Next week','After six PM','Yes'])e.answer(line);
  a.equal(e.m.current().step,'OFFER');
  a.equal(e.answer('No').step,'NO_TEXTS');
  a.equal(e.m.snapshot().testConsent,undefined);
});

test('scored town references follow this question, including digits and repeated finals',()=>{
  const {clarify}=require('./firstryLocation25');
  const pair=resolve({name:'Grimsby',exact:true},book,'99 Cedar Street');
  for(const line of ['The first one.','The first 1.','The first 1. The first 1.','I meant option one','The former','1st','It was Beamsville, thanks']){
    a.equal(clarify(pair,line,true),'Beamsville',line);
  }
  for(const line of ['The second one','The second 1.','Number 2','The latter','Option two please']){
    a.equal(clarify(pair,line,true),'Grimsby',line);
  }
  a.equal(clarify({choices:['Grimsby','Beamsville']},'first one',true),'Grimsby');
  a.equal(clarify(pair,'The first 1.',false),undefined);
  a.equal(clarify({suggestion:'Grimsby'},'first one',true),undefined);
  a.equal(clarify({suggestion:'Beamsville'},'Yes, that is exactly it',true),'Beamsville');
  a.equal(clarify(pair,'West Lincoln is where I need the work',true),'West Lincoln');
  for(const line of ['Yes','The first or second','First one, Grimsby','Just a second','Not the first one',
    'First Street','The other one','Which one?','Neither','Second one?','One moment','First and second']){
    a.equal(clarify(pair,line,true),undefined,line);
  }
});

function readback(answer='The first 1.',proof={},street='99 Cedar Street'){
  const c=call();
  // Keep the two-choice fallback under test when the town has no score.
  a.equal(c.answer('Grimsby',{confidence:undefined}).step,'TOWN');
  a.equal(c.answer(answer,proof).step,'STREETADDRESS');
  a.equal(c.answer(street).step,'NAME');
  for(const line of ['Alex','Next week','8 PM'])c.answer(line);
  a.equal(c.m.current().step,'RECAP');
  return c;
}
test('town choice and recap confidence stay separate from eligibility and text permission',()=>{
  const c=readback('The first 1.',{confidence:.9624});
  a.match(c.m.current().text,/Beamsville/);
  a.equal(c.answer('Yes. It is.',{confidence:.96435547}).step,'OFFER');
  const state=c.m.snapshot();
  a.equal(state.recapped,true);
  a.equal(state.note.city,'Beamsville');
  a.equal(state.paid,false);
  a.equal(state.testConsent,undefined);
  a.equal(c.answer('No').step,'NO_TEXTS');
  const d=readback('The second one');
  a.equal(d.answer("You got it exactly right, thanks!").step,'OFFER');
  a.equal(d.m.snapshot().note.city,'Grimsby');
  a.equal(d.m.snapshot().paid,true);
  a.equal(d.m.snapshot().testConsent,undefined);
  const e=readback();
  a.equal(e.answer('Everything checks out beautifully').step,'OFFER');
  a.equal(e.m.snapshot().recapped,false);
  a.equal(e.m.snapshot().note.unverified.recap,'Unverified');
  a.equal(e.m.snapshot().testConsent,undefined);
});
test('untrusted scores, contradictory details, refusals and corrections cannot approve an answer',()=>{
  for(const extra of [{confidence:.75},{confidence:.6},{confidence:1.2},{confidenceSource:'unknown'}]){
    const c=readback('The first 1.',extra);
    c.answer('Yes');
    a.equal(c.m.snapshot().note.city,undefined);
  }
  const conflict=readback('The second one',{},'41 Cedar Street');
  conflict.answer('Yes');
  a.equal(conflict.m.snapshot().paid,false);
  a.equal(conflict.m.snapshot().note.city,'Grimsby');
  for(const line of ['No','Yes but change the time','Yes, it is not correct','Maybe','Right?','Yes except the address','Cancel']){
    const c=readback();
    a.equal(c.answer(line).step,line==='Cancel'?'CANCELLED':'OFFER',line);
    a.equal(c.m.snapshot().testConsent,undefined);
    a.equal(c.m.snapshot().recapped,false);
  }
  for(const extra of [{confidence:.75},{confidence:.55},{confidenceSource:'unknown'}]){
    a.notEqual(readback().answer('Yes, it is.',extra).step,'OFFER');
  }
  for(const extra of [{played:false},{fresh:false},{conflict:true}]){
    const yes=readback();
    a.equal(yes.answer('Yes, it is.',extra).step,'OFFER');
    a.equal(yes.m.snapshot().testConsent,undefined);
  }
  const c=readback('Second');
  const q=c.answer('Change the callback time to 6 PM');
  a.equal(q.step,'RECAP');
  a.match(q.text,/6 PM/);
  a.equal(c.m.snapshot().recapped,false);
});

test('the town score survives the street turn across all Niagara names without expanding eligibility',()=>{
  for(const city of names){
    const c=call();
    a.match(c.m.current().text,/Which town is the work in/);
    a.equal(c.answer(city,{confidence:.75001}).step,'STREETADDRESS',city);
    a.equal(c.answer('99 Cedar Street').step,'NAME',city);
    const state=finish(c);
    a.equal(state.note.city,city);
    a.equal(state.paid,['Fort Erie','Grimsby','Port Colborne'].includes(city));
    a.equal(state.note.addressCheck,'unlisted');
    a.deepEqual(state.note.unverified,{addressCheck:'Unverified'});
    a.ok(state.note.followUp.some(x=>x.field==='streetAddress'&&x.status==='Unverified'));
    a.equal(state.note.status,'partial intake');
    a.ok(callerReceipt(state).includes('Location: 99 Cedar Street, '+city+'\n'));
    a.doesNotMatch(callerReceipt(state),/Street address:|Unverified/);
  }
});
test('town confidence belongs only to the town answer, never the street or a phonetic guess',()=>{
  for(const extra of [{confidence:.75},{confidence:.6},{confidence:undefined},{confidence:1.2},
    {confidenceSource:'unknown'}]){
    const c=call();
    a.equal(c.answer('Grimsby',extra).step,'TOWN',JSON.stringify(extra));
  }
  for(const raw of ['Beanville','Grimsby or Beamsville','Maybe Grimsby','Grimsby?','not Grimsby']){
    const c=call();
    a.equal(c.answer(raw,{confidence:.75}).step,'TOWN',raw);
    const high=call();
    a.equal(high.answer(raw,{confidence:.75001}).step,'STREETADDRESS',raw);
    high.answer('99 Cedar Street');
    const result=finish(high);
    a.equal(result.note.details.callerWords.town,raw);
    a.equal(result.paid,false,raw);
  }
  const c=call();
  c.answer('Grimsby');
  a.equal(c.answer('Not sure').step,'NAME');
  const state=finish(c);
  a.equal(state.note.city,'Grimsby');
  a.equal(state.note.addressCheck,'missing');
  a.deepEqual(state.note.unverified,{address:'Unverified'});
  a.match(callerReceipt(state),/Location: To confirm, Grimsby/);
});
test('volunteered towns, split streets and compatible directory entries do not need another town turn',()=>{
  for(const [town,street,check] of [['Grimsby','99','unlisted'],['Grimsby','43','multiple'],['Beamsville','41','matched']]){
    const c=call('Repair my ceiling fan in '+town);
    a.equal(c.m.current().step,'STREETADDRESS');
    a.equal(c.answer(street).step,'CLARIFY_FIELD');
    a.equal(c.answer('Cedar Street').step,'NAME');
    const state=finish(c);
    a.equal(state.note.city,town);
    a.equal(state.note.addressCheck,check);
    a.doesNotMatch(callerReceipt(state),/Street address:|Unverified/);
    a.equal(!!state.note.unverified.addressCheck,check==='unlisted');
  }
});
test('a corrected, listed street clears only the address flag without changing the town',()=>{
  const c=call();
  for(const reply of ['Grimsby','99 Cedar Street','Sam','Tuesday','8 PM'])c.answer(reply);
  a.equal(c.m.current().step,'RECAP');
  a.equal(c.answer('Change the address to 42 Cedar Street').step,'RECAP');
  a.equal(c.answer('Yeah').step,'OFFER');
  a.equal(c.answer('Yeah').step,'SMS_PENDING');
  const state=c.m.snapshot();
  a.deepEqual(state.note.unverified,{});
  a.equal(state.note.addressCheck,'matched');
  a.match(callerReceipt(state),/Location: 42 Cedar Street, Grimsby/);
  a.doesNotMatch(callerReceipt(state),/Unverified|99 Cedar/);
});

test('a caller volunteering a full location skips a redundant question, without granting a price from a guess',()=>{
  for(const phrase of ['Grimsby, 42 Cedar Street','42 Cedar Street in Grimsby','In Grimsby at 42 Cedar Street.']){
    const c=call();
    a.equal(c.answer(phrase).step,'NAME',phrase);
    const state=finish(c);
    a.equal(state.note.city,'Grimsby');
    a.equal(state.note.addressCheck,'matched');
    a.equal(state.note.details.streetAddress,'42 Cedar Street');
    a.equal(state.paid,true);
  }
  const weak=call();
  a.equal(weak.answer('42 Cedar Street in Grimsby',{confidence:.74}).step,'TOWN');
  const disputed=call();
  a.equal(disputed.answer('42 Cedar Street in Grimsby',{locationConflict:true}).step,'NAME');
  const pending=finish(disputed);
  a.equal(pending.note.city,'Grimsby');
  a.equal(pending.paid,false);
  const b=call();
  b.answer('Grimsby');
  a.equal(b.answer('42 Cedar Street, Grimsby').step,'NAME');
  a.equal(finish(b).note.addressCheck,'matched');
});

test('a scored retraction applies to one proposed town only and cannot settle conflicting evidence',()=>{
  const {clarify}=require('./firstryLocation25');
  const prompt={suggestion:'Beamsville'};
  a.equal(clarify(prompt,"No. You're right.",true),'Beamsville');
  a.equal(clarify(prompt,"No. You're right.",false),undefined);
  a.equal(clarify({choices:['Grimsby','Beamsville']},"No. You're right.",true),undefined);
  for(const text of ['No','No, you are wrong','No, you are right?','No, that is not correct'])
    a.equal(clarify(prompt,text,true),undefined);
  const c=call();
  c.answer('Beanville',{confidence:.75});
  c.answer("No. You're right.",{townConflict:true});
  c.answer('41 Cedar Street');
  const state=finish(c);
  a.equal(state.note.city,'Beamsville');
  a.equal(state.paid,false);
});
