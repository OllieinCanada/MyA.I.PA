'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {alignedPair}=require('./firstryClock22');
const {topic}=require('./firstryFixed22');
const {ask}=require('./firstryPlayback');
const q={time:1000,endTime:2000,message:ask};
const a={time:4800,endTime:5700,message:'Sure. Go ahead.'};
function fixture(){
  const events=[{kind:'caller',ms:6200}];
  for(const src of ['server','socket']){
    for(const [role,start,stop] of [['assistant',3000,4490],['user',7480,8270]]){
      for(const [status,at] of [['started',start],['stopped',stop]]){
        events.push({src,kind:'speech',role,status,at,ms:at+(src==='server'?0:32)});
      }
    }
    events.push({src,kind:'transcript',role:'user',ms:8400,words:a.message,final:true});
  }
  return {prompt:{index:0,digest:'asset',step:'OFFER'},events:events.sort((x,y)=>x.ms-y.ms)};
}
test('V2.2 maps only equivalent fixture labels for the safety question',()=>{
  for(const word of ['lights','light','lighting'])assert.equal(topic(word),'lights');
  for(const word of ['breakers','circuit breaker'])assert.equal(topic(word),'circuit breaker');
  assert.equal(topic('ceiling fans'),'ceiling fan');
  for(const word of ['pot lights','panel','fan','two lights','light switch','outlet'])assert.equal(topic(word),word);
});
test('V2.2 only reconciles one consistent clock difference for the entire recorded offer and reply',()=>{
  const r=alignedPair(fixture(),q,a,'OFFER');
  assert.equal(r.shift,2340);
  assert.equal(q.time,1000);
  assert.equal(r.answer.time-r.question.endTime,a.time-q.endTime);
  assert(!alignedPair(fixture(),q,{...a,time:q.endTime-1},'OFFER'));
  assert(!alignedPair(fixture(),q,a,'RATES'));
  for(const change of [
    s=>s.done=true,s=>s.prompt.step='CLARIFY_SMS',s=>s.events.pop(),
    s=>s.events.push({kind:'interrupt'}),s=>s.events.push({kind:'caller'}),
    s=>s.events[0].at+=1800,s=>s.events[0].at-=1001,s=>s.events[1].ms+=700,
    s=>s.events.at(-1).words='No',s=>s.events.at(-1).disputed=true,
    s=>s.events.at(-1).final=false,s=>s.events[4].ms=4000,
    s=>s.events.splice(0,1),s=>s.events[0].status='stopped',
    s=>s.events[0].at=NaN,s=>s.events.push(s.events[0])
  ]){
    const s=fixture();change(s);
    assert(!alignedPair(s,q,a,'OFFER'),String(change));
  }
});
