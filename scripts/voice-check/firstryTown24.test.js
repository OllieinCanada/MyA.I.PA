'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {names}=require('./firstryNiagara22');
const {town,jobLocation,eligible}=require('./firstryTown24');
const {norm}=require('./copyPolicy');
const {plan}=require('./firstryLab24');
const valid={fresh:true,played:true};
const high={confidence:.97,confidenceSource:'provider',conflict:true,played:false};
const repair='I need a ceiling fan repair';
const next=(c,text,proof=high)=>c.next(c.current().id,text,proof);
function start(opening=repair){
  const c=create('+19055550101');
  assert.equal(next(c,opening).step,'CONTACT');
  next(c,'Yes',valid);
  return c;
}
function collect(c){
  for(const text of ['Sam','12 Maple Street','Next Tuesday','After six PM'])next(c,text);
  assert.equal(c.current().step,'RECAP');
  assert.doesNotMatch(c.current().text,/undefined|unverified/i);
  assert.equal(next(c,'Yes',valid).step,'OFFER');
  const r=c.snapshot();
  assert.equal(r.note.status,'partial intake');
  assert.ok(r.callbackVerified&&!r.smsPreview&&!r.paid&&!r.sent);
  return r.note;
}
test('Nova-3 and intake cover the same 12 municipalities and 12 named communities, with independent eligibility',()=>{
  const {keyterm}=plan('https://example.onrender.com','fixture').assistant.transcriber;
  assert.equal(new Set(names).size,24);
  for(const name of names){
    assert.ok(keyterm.includes(name),name);
    assert.equal(town('The job is in '+name+', Ontario.'),name);
    const covered=['Fort Erie','Port Colborne'].includes(name);
    assert.equal(eligible(name),covered);
    for(const job of [repair,'I need a new ceiling fan installed']){
      const c=start(job);
      assert.equal(c.current().step,'TOWN');
      const p=next(c,name+'.');
      if(covered){
        assert.equal(p.step,job===repair?'RATES':'NAME');
        assert.ok(p.recorded);
        assert.ok(!c.snapshot().paid&&!c.snapshot().smsPreview);
      }else{
        assert.equal(p.step,'NAME');
        assert.ok(p.text.includes(name));
        assert.doesNotMatch(p.text,/free|quote|dollars|booked|texts/i);
        const note=collect(c);
        assert.equal(note.city,name);
        assert.deepEqual(note.followUp,[{field:'serviceArea',status:'Unverified'}]);
      }
    }
  }
});
test('recognize volunteered job towns once, including a later task description',()=>{
  for(const line of [repair+' in Grimsby, Ontario.',"I'm in Grimsby and I need a ceiling fan repair"]){
    const c=start(line);
    assert.equal(c.current().step,'NAME');
    assert.equal(collect(c).city,'Grimsby');
  }
  const c=start('I need an electrician');
  assert.equal(next(c,repair+' in Grimsby').step,'NAME');
  assert.equal(collect(c).city,'Grimsby');
  assert.equal(start(repair+' in Fort Erie, Ontario.').current().step,'RATES');
  const conflict=start('I need an electrician in Fort Erie');
  assert.equal(next(conflict,repair+' in Grimsby').step,'TOWN');
});
test('low-confidence mishearing gets one clean clarification, then accepts Grimsby',()=>{
  const c=start();
  assert.equal(next(c,'Crusby.',{...valid,confidence:.704834,confidenceSource:'provider'}).step,'TOWN');
  const p=next(c,'Grimsby.',{...high,confidence:.99560547});
  assert.equal(p.step,'NAME');
  assert.match(p.text,/Grimsby/);
  const note=collect(c);
  assert.equal(note.city,'Grimsby');
  assert.ok(!note.followUp.some(x=>x.field==='town'));
  assert.ok(!note.details.callerWords?.town);
});
test('two unclear replies defer the town and keep collecting callback details',()=>{
  const c=start();
  assert.equal(next(c,'Crusby.',valid).step,'TOWN');
  assert.equal(next(c,'Not sure.',valid).step,'NAME');
  const note=collect(c);
  assert.equal(note.city,undefined);
  assert.deepEqual(note.followUp,[{field:'town',status:'Unverified'}]);
});
test('trusted scores above 75% bypass fallback checks, lower measured scores require a fresh reply',()=>{
  for(const confidence of [.74,.75,.7501]){
    const c=start();
    const p=next(c,'Grimsby',{...high,confidence,confidenceSource:'derived'});
    assert.equal(p.step,confidence>.75?'NAME':'TOWN');
  }
  const c=start(),boundary={...valid,confidence:.75,confidenceSource:'provider'};
  assert.equal(next(c,'Grimsby',boundary).step,'TOWN');
  assert.equal(next(c,'Fort Erie',boundary).step,'NAME');
  assert.equal(collect(c).city,undefined);
  assert.equal(next(start(),'Grimsby',{...high,confidenceSource:'unknown'}).step,'TOWN');
});
test('no guessed coverage from street names, denials, speech substitutions or mixed towns',()=>{
  assert.equal(town('Saint Catharines, Ontario.'),'St. Catharines');
  assert.equal(town('Niagara on the Lake'),'Niagara-on-the-Lake');
  for(const line of ['Grimsby Road','not Fort Erie','Fort Erie or Grimsby','near Port Colborne',
    'Fort Eerie','Port Coal Born','Crusby','Fort Erie?','Fort Erie, yes I agree']){
    assert.equal(town(line),undefined,line);
    assert.equal(next(start(),line).step,'NAME');
  }
  for(const line of ['not in Fort Erie','in Grimsby or in Port Colborne','near Fort Erie','in Grimsby Road'])
    assert.equal(jobLocation(norm(repair+' '+line)),undefined,line);
  assert.equal(next(start(),'Sparks in Grimsby').step,'DANGER');
  assert.equal(next(start(),'Stop').step,'CANCELLED');
});
