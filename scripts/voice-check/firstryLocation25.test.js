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
test('town confirmation follows address and cannot grant coverage, price or SMS permission',()=>{
  for(const [town,reply] of [['Beanville','Yes'],['Grimsby','Bravo'],['Deansville','Beamsville']]){
    const c=call();
    a.equal(c.answer(town).step,'STREETADDRESS');
    const check=c.answer('99 Cedar Street');
    a.match(check.text,/Beamsville/);
    a.equal(c.answer(reply).step,'NAME');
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
  for(const [line,extra] of [[''],['No'],['Maybe'],['Yes?',{}],['Yes',{confidence:.75}],['Yes',{townConflict:true}]]){
    const c=call();
    c.answer('Beanville');
    a.equal(c.answer('41 Cedar St').step,'TOWN');
    a.equal(c.answer(line,extra).step,'NAME');
    const state=finish(c),body=callerReceipt(state);
    a.equal(state.note.city,undefined);
    a.deepEqual(state.note.unverified,{town:'Unverified'});
    a.match(body,/Job: Ceiling fan repair\nLocation: 41 Cedar St, Unverified\nPreferred start date: Next week\nPreferred callback: 11 PM/);
  }
});
test('a conflicting address cannot silently grant Grimsby pricing, even on the repeat',()=>{
  for(const reply of ['Grimsby','Yes','Beamsville']){
    const c=call();
    c.answer('Grimsby');
    a.match(c.answer('41 Cedar Street').text,/different municipality/);
    c.answer(reply);
    const state=finish(c);
    a.equal(state.paid,false);
    a.equal(state.note.city,reply==='Beamsville'?reply:undefined);
  }
});
test('opening suggestions, partial streets, address directions and outages stay local to the call',()=>{
  const c=call('Repair a ceiling fan in Beanville');
  a.equal(c.m.current().step,'STREETADDRESS');
  a.equal(c.answer('41').step,'CLARIFY_FIELD');
  a.match(c.answer('Cedar Street').text,/Beamsville/);
  c.answer('Yes');
  a.equal(finish(c).note.addressCheck,'matched');
  const d=call();
  d.answer('Grimsby');
  a.equal(d.answer('41 Cedar Street West').step,'NAME');
  a.equal(finish(d).note.addressCheck,'matched');
  const e=call('Repair my ceiling fan',{status:'unavailable'});
  e.answer('Grimsby');
  a.equal(e.answer('42 Cedar Street').step,'TOWN');
  e.answer('Golf');
  a.equal(finish(e).note.addressCheck,'unavailable');
});
test('price refusal, hazard and opting out remain independent of location',()=>{
  const c=call('Repair a pool pump');
  c.answer('Grimsby');
  a.equal(c.answer('42 Cedar Street').step,'RATES');
  a.equal(c.answer('No').step,'RATES_DECLINED');
  const d=call();
  d.answer('Beanville');d.answer('41 Cedar Street');
  a.equal(d.answer('Yes, there are sparks').step,'DANGER');
  const e=call();
  for(const line of ['Grimsby','42 Cedar Street','Sam','Next week','After six PM','Yes'])e.answer(line);
  a.equal(e.m.current().step,'OFFER');
  a.equal(e.answer('No').step,'NO_TEXTS');
  a.equal(e.m.snapshot().testConsent,undefined);
});
