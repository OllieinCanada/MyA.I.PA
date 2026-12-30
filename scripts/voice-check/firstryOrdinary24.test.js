'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {names}=require('./firstryNiagara22');
const {place}=require('./firstryOrdinary24');
const lab=()=>create('+19055550101',{grimsbyTest:true,testText:true});
const scored={confidence:0.751,confidenceSource:'derived',conflict:true,played:false};
const verified={fresh:true,played:true};
const answer=(m,line,score=scored)=>m.next(m.current().id,line,score);
function start(opening='My poolpump is on the fritz.'){
  const m=lab();
  a.equal(answer(m,opening).step,'CONTACT');
  answer(m,'Yes it is.',verified);
  return m;
}
test('ordinary turns normalize for readback while each protected decision stays independent',()=>{
  const m=start();
  a.equal(m.current().step,'TOWN');
  a.equal(answer(m,'Grim B.').step,'TOWN');
  a.equal(answer(m,'Golf.').step,'RATES');
  a.equal(m.snapshot().paid,false);
  a.equal(answer(m,'Yes I agree.',scored).step,'RATES');
  a.equal(answer(m,'Yes I agree.',verified).step,'NAME');
  a.equal(answer(m,'You can call me Robin West.').step,'STREETADDRESS');
  a.equal(answer(m,'I live at 4 25 Cedar Drive.').step,'WORKTIME');
  a.equal(answer(m,'Next week. Sometime.').step,'CALLBACKTIME');
  const recap=answer(m,'Around 8 PM, like, an hour from now.');
  a.equal(recap.step,'RECAP');
  a.match(recap.text,/425 Cedar Drive, Grimsby.*Next week.*Around 8 PM/);
  a.equal(answer(m,'Please repeat',verified).step,'RECAP');
  a.equal(answer(m,'Yes that is correct.',verified).step,'OFFER');
  a.equal(m.snapshot().note.details.name,'Robin West');
  a.equal(answer(m,'Yes you may.',scored).step,'NO_TEXTS');
  a.equal(m.snapshot().testConsent,undefined);
});
test('town splits, volunteered locations, job clarification and incomplete requests',()=>{
  for(const name of names)a.equal(place(name.replaceAll(' ',''),true),name);
  a.equal(place('Grim b.',false),undefined);
  for(const text of ['not Grim b','near Grim b','Grim b or Lincoln','Grim b Road','Grim b?'])
    a.equal(place(text,true),undefined);
  a.equal(start('Please repair my poolpump in Grim b.').current().step,'TOWN');
  const m=start('I need an electrician.');
  a.equal(m.current().step,'TASK');
  a.equal(answer(m,'My circuitbreaker is out of order.').step,'TOWN');
  a.equal(answer(m,'Well and').step,'NAME');
  a.equal(m.snapshot().paid,false);
  a.equal(answer(m,'There are sparks.').step,'DANGER');
});
test('a trusted score never invents information or turns an unclear reply into consent',()=>{
  const m=start();
  answer(m,'Grimsby');answer(m,'Golf');answer(m,'Yes',verified);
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

test('one independent town check separates the two towns before pricing, even at high confidence',()=>{
  for(const [first,second,expected] of [
    ['Grimsby','Bravo','Beamsville'],['Beamsville','Golf','Grimsby'],
    ['Deansville','Beams ville','Beamsville'],['Grim B','B as in Bravo','Beamsville'],
    ['Grimsby','Beamsville, not Grimsby','Beamsville'],['Grimsby','St. Catharines','St. Catharines'],
    ['Grimsby','Yes'],['Grimsby','Grimsby Road'],['Beamsville','Golf or Bravo'],
    ['Grimsby','Not Beamsville'],['Beamsville','Golf?'],['Grimsby','Deansville']
  ]){
    const m=start();
    const p=answer(m,first,{...scored,confidence:.999});
    a.equal(p.step,'TOWN');
    a.match(p.text,/Bravo for Beamsville, Golf for Grimsby/);
    const next=answer(m,second);
    if(expected==='Grimsby'){
      a.equal(next.step,'RATES');
      answer(m,'Yes',verified);
    }else a.equal(next.step,'NAME');
    for(const line of ['Sam','12 Maple Street','Tomorrow','After six PM'])answer(m,line);
    a.equal(m.current().step,'RECAP');
    answer(m,'Yes',verified);
    const {note,paid,testConsent}=m.snapshot();
    a.equal(note.city,expected,second);
    a.equal(paid,expected==='Grimsby');
    a.equal(note.unverified.town,expected?undefined:'Unverified');
    a.equal(testConsent,undefined);
  }
});
test('the town retry cannot turn a conflict, a weak score or a hazard into a covered job',()=>{
  for(const proof of [{...scored,confidence:.75},{...scored,townConflict:true}]){
    const m=start('Please repair my pool pump in Grimsby.');
    a.equal(answer(m,'Golf',proof).step,'NAME');
    a.equal(m.snapshot().paid,false);
  }
  const m=start();
  answer(m,'Grimsby');
  a.equal(answer(m,'Bravo, there are sparks').step,'DANGER');
});
