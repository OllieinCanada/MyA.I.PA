'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {connect,evidence}=require('./firstryQueue24');
const {create}=require('./firstryBackend24');
const number='+19055550123',valid={played:true,fresh:true};
function bursts(parts,gap=443,separate=false){
  return ['socket','server'].flatMap(src=>{
    const rows=[];
    function add(ms,props){rows.push({src,role:'user',ms,at:ms,...props});}
    add(20,{role:'assistant',kind:'speech',status:'stopped'});
    let ms=320;
    parts.forEach((words,i)=>{
      add(ms,{kind:'speech',status:'started'});
      ms+=580;
      add(ms,{kind:'speech',status:'stopped'});
      if(separate||i===parts.length-1)add(ms+60,{kind:'transcript',words:separate?words:parts.join(' '),final:true});
      ms+=gap;
    });
    return rows;
  });
}
function through(...lines){
  const c=create(number);
  for(const line of lines)c.next(c.current().id,line,valid);
  return c;
}
function speak(c,parts,separate=false,played=true){
  const e=evidence(bursts(parts,443,separate),[{text:'Uh'}],1);
  assert.ok(e.split&&e.ordinary&&!e.fresh);
  return c.next(c.current().id,e.answer,{...e,played});
}
test('two short bursts with one matching job final recover a clipped question',()=>{
  const c=through('I need my full pump hooked up','Yes it is','Yes it is');
  assert.equal(c.current().step,'TASK');
  assert.equal(speak(c,['My pool pump','stopped working.'],false,false).step,'TOWN');
  assert.equal(speak(c,['Fort','Erie']).step,'RATES');
  assert.equal(c.snapshot().paid,false);
});
for(const separate of [true,false])test('ordinary answers share pause handling, separate finals = '+separate,()=>{
  const c=through();
  assert.match(speak(c,['I need my','pool pump connected'],separate).text,/best number for a callback\?$/);
  assert.equal(c.next(2,'Yes',valid).step,'TASK');
  assert.equal(speak(c,['My pool pump','stopped working'],separate).step,'TOWN');
  assert.equal(speak(c,['Fort','Erie'],separate).step,'RATES');
  assert.equal(c.next(c.current().id,'Yes I agree',valid).step,'NAME');
  assert.equal(speak(c,['Sam.','Green'],separate).step,'STREETADDRESS');
  assert.equal(speak(c,['Twelve','Maple','Street'],separate).step,'WORKTIME');
  assert.equal(speak(c,['Next','Tuesday'],separate).step,'CALLBACKTIME');
  assert.match(speak(c,['After six','in the evening'],separate).text,/12 Maple Street, Fort Erie/);
  c.next(c.current().id,'Yes that is correct',valid);
  assert.deepEqual(c.snapshot().note.details,{name:'Sam Green',streetAddress:'12 Maple Street',
    workTime:'Next Tuesday',callbackTime:'After six in the evening'});
});
test('free quote still requires playback, and a retry can collect a split street name',()=>{
  const c=through('Install my pool pump','Yes','Fort Erie');
  assert.equal(speak(c,['Sam','Green'],false,false).step,'NAME');
  assert.equal(speak(c,['Sam','Green']).step,'STREETADDRESS');
  assert.equal(c.next(c.current().id,'12',valid).field,'streetName');
  assert.equal(speak(c,['Maple','Street'],true).step,'WORKTIME');
  assert.equal(c.snapshot().paid,false);
});
test('split speech never authorizes contact, rates, recap or SMS, including clarification',()=>{
  const job=['Repair my ceiling fan'],paid=[...job,'Yes','Fort Erie'];
  const recap=[...paid,'Yes I agree','Sam Green','12 Maple Street','Next Tuesday','After 6 PM'];
  const offer=[...recap,'Yes that is correct'];
  for(const [lines,answer,flag] of [[job,'Yes it is','callbackVerified'],[paid,'Yes I agree','paid'],
    [recap,'Yes that is correct','recapped'],[offer,'Yes you may','smsPreview'],[[...offer,'Maybe'],'Yes you may','smsPreview']]){
    for(const separate of [true,false]){
      const c=through(...lines);
      const e=evidence(bursts(['Yes',answer.slice(4)],443,separate),[],1);
      assert.equal(e.fresh,false);
      c.next(c.current().id,e.answer,{...e,played:true});
      assert.equal(c.snapshot()[flag],false);
    }
  }
});
test('reject long, disputed, repeated, stale, missing and conflicting fragments',()=>{
  const parts=['Fort','Erie'],good=()=>bursts(parts);
  assert.ok(evidence(bursts(parts,900),[],1).ordinary);
  for(const events of [bursts(parts,901),bursts(['Sam','Sam'],443,true),good().slice(1),good().slice(0,-1),
    [...good(),{kind:'interrupt'}],good().filter((_,i)=>i!==3),[...good(),good().at(-1)]]){
    assert.equal(evidence(events,[],1).ordinary,false);
  }
  for(const tweak of [{disputed:true},{at:0},{at:400},{at:9000},{words:'Port Colborne'},{final:false}]){
    const events=good();Object.assign(events.at(-1),tweak);
    assert.equal(evidence(events,[],1).ordinary,false);
  }
  for(const text of ['No','Actually','Cancel','Wrong','Sparks']){
    assert.equal(evidence(good(),[{text}],1).ordinary,false);
  }
});
test('a continuation cancels the pending timer and a split hazard interrupts immediately',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000});
  const s={events:[],start:1000,end:0,recordings:[],telemetry:{}},out=[];
  const q=connect(s,number,{},m=>out.push(m));
  const say=(transcript,transcriptType)=>q.server({role:'user',type:'transcript',transcriptType,transcript,timestamp:Date.now()});
  say('The outlet is','final');
  t.mock.timers.tick(880);
  assert.equal(out.length,0);
  q.server({role:'user',type:'speech-update',status:'started',timestamp:Date.now()});
  t.mock.timers.tick(600);
  assert.equal(out.length,0);
  say('hot','partial');
  assert.equal(q.snapshot().step,'DANGER');
  t.mock.timers.tick(10000);
  assert.equal(out.length,1);q.stop();
});
