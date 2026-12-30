'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {names}=require('./firstryNiagara22');
const {place}=require('./firstryOrdinary24');
const lab=()=>create('+19055550101',{grimsbyTest:true,testText:true});
const scored={confidence:0.751,confidenceSource:'derived',conflict:true,played:false};
const verified={fresh:true,played:true};
const answer=(m,line,score=scored)=>m.next(m.current().id,line,score);
function start(opening='My ceilingfan is on the fritz.'){
  const m=lab();
  a.equal(answer(m,opening).step,'CONTACT');
  answer(m,'Yes it is.',verified);
  return m;
}
test('ordinary turns normalize for readback while each protected decision stays independent',()=>{
  const m=start();
  a.equal(m.current().step,'TOWN');
  a.equal(answer(m,'Grim B.').step,'RATES');
  a.equal(m.snapshot().paid,false);
  a.equal(answer(m,'Yes I agree.',scored).step,'RATES');
  a.equal(answer(m,'Yes I agree.',verified).step,'NAME');
  a.equal(answer(m,'You can call me Robin West.').step,'STREETADDRESS');
  a.equal(answer(m,'I live at 4 25 Cedar Drive.').step,'WORKTIME');
  a.equal(answer(m,'Next week. Sometime.').step,'CALLBACKTIME');
  const recap=answer(m,'Around 8 PM, like, an hour from now.');
  a.equal(recap.step,'RECAP');
  a.match(recap.text,/425 Cedar Drive, Grimsby.*Next week.*Around 8 PM/);
  a.equal(answer(m,'Yes',scored).step,'RECAP');
  a.equal(answer(m,'Yes that is correct.',verified).step,'OFFER');
  a.equal(m.snapshot().note.details.name,'Robin West');
  a.equal(answer(m,'Yes you may.',scored).step,'OFFER');
  a.equal(answer(m,'No thanks.',verified).step,'NO_TEXTS');
  a.equal(m.snapshot().testConsent,undefined);
});
test('town splits, volunteered locations, job clarification and incomplete requests',()=>{
  for(const name of names)a.equal(place(name.replaceAll(' ',''),true),name);
  a.equal(place('Grim b.',false),undefined);
  for(const text of ['not Grim b','near Grim b','Grim b or Lincoln','Grim b Road','Grim b?'])
    a.equal(place(text,true),undefined);
  a.equal(start('Please repair my poolpump in Grim b.').current().step,'RATES');
  const m=start('I need an electrician.');
  a.equal(m.current().step,'TASK');
  a.equal(answer(m,'My circuitbreaker is out of order.').step,'TOWN');
  a.equal(answer(m,'Well and').step,'NAME');
  a.equal(m.snapshot().paid,false);
  a.equal(answer(m,'There are sparks.').step,'DANGER');
});
test('a trusted score never invents information or turns an unclear reply into consent',()=>{
  const m=start();
  answer(m,'Grimsby');answer(m,'Yes',verified);
  const low={...verified,confidence:.75,confidenceSource:'provider'};
  a.equal(answer(m,'Robin',low).step,'CLARIFY_FIELD');
  a.equal(answer(m,'Call me Alex',scored).step,'STREETADDRESS');
  a.equal(answer(m,'Unit 7, 34 Cedar Drive').step,'WORKTIME');
  a.equal(answer(m,'In two weeks').step,'CALLBACKTIME');
  const p=answer(m,'Around 4 PM or 6 PM');
  a.equal(p.step,'RECAP');
  a.match(p.text,/In two weeks/);
  a.doesNotMatch(p.text,/Cedar|4 PM|6 PM/);
  answer(m,'Yes',verified);
  const r=m.snapshot();
  a.equal(r.note.details.name,'Alex');
  a.equal(r.note.details.callerWords.streetAddress,'Unit 7, 34 Cedar Drive');
  a.deepEqual(r.note.followUp.map(f=>f.field),['streetAddress','callbackTime']);
  a.equal(r.testConsent,undefined);
});
