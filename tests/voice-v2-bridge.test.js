'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {bridge,receiver,MS}=require('../scripts/voice-lab/v2/bridge');
const {offline,trial,lines,connect}=require('../scripts/voice-lab/v2/connected');
const {pricing,questions}=require('../scripts/voice-lab/v2/session');
const clips=new Map([questions.job,questions.safety,...pricing,questions.name,questions.streetAddress]
  .map((text,i)=>[text,Buffer.alloc(3200,i+1)]));
const inputs=Object.fromEntries(Object.keys(lines).map(k=>[k,Buffer.alloc(320,1)]));
const final=(transcript,role='assistant')=>({type:'transcript',transcriptType:'final',role,transcript});

for(const mode of ['cooperative','interrupting'])test('controlled playback '+mode,()=>{
  const r=offline(mode,{clips,inputs});
  assert.equal(r.ok,true);
  assert.equal(r.dispatchEnabled,false);
  assert.equal(r.nameGapMs,1000);
  assert.deepEqual(r.playback.filter(h=>h.field==='price').map(h=>h.index),
    mode==='interrupting'?[0,1,1,2,3,4]:[0,1,2,3,4]);
  const cut=r.playback.filter(h=>h.cleared);
  assert.equal(cut.length,Number(mode==='interrupting'));
  assert.ok(cut.every(h=>!h.verified));
  assert.equal(r.trace.filter(h=>h.field==='price'&&h.rule==='accepted').length,1);
  assert.equal(r.trace.filter(h=>h.field==='safety'&&h.rule==='accepted').length,1);
  assert.equal(r.playback.filter(h=>h.field==='name').length,1);
});

for(const [label,change] of [
  ['stale id',ack=>({...ack,id:'old'})],
  ['missing frame',ack=>({...ack,bytes:ack.bytes.subarray(160)})],
  ['silent audio',ack=>({...ack,bytes:Buffer.alloc(3200,255)})],
  ['wrong time',ack=>({...ack,end:ack.end+1})],
  ['no receipt',()=>null]
])test('refuse playback with '+label,()=>{
  const sink=receiver(),drain=sink.drain;
  sink.drain=at=>change(drain(at));
  const b=bridge({clips,sink});
  b.transcript(final(questions.job),0);
  for(let at=0;at<2200;at+=MS)b.tick(at);
  assert.match(b.result().failed,/invalid_drain|missing_drain/);
  assert.equal(b.result().waiting,false);
  assert.ok(!b.result().history.some(h=>h.verified));
});

test('partial or wrong model speech cannot start playback',()=>{
  const b=bridge({clips});
  b.transcript({...final(questions.job),transcriptType:'partial'},0);
  b.transcript(final(questions.name),1);
  b.tick(2);
  assert.deepEqual(b.result().history,[]);
  assert.throws(()=>b.tick(1));
  b.tick(31000);
  assert.equal(b.result().failed,'turn_timeout');
});
test('late and absent transcripts cannot advance the job',()=>{
  for(const late of [true,false]){
    const b=bridge({clips});
    b.transcript(final(questions.job),0);
    for(let at=0;at<=400;at+=MS)b.tick(at);
    b.begin(600);b.end(700);
    if(late)b.transcript(final(lines.job,'user'),6800);
    else b.tick(6800);
    assert.equal(b.result().failed,late?'late_final':'missing_final');
    assert.equal(b.result().pending,'job');
  }
});
test('a wrong caller final cannot be replaced with fixture text',()=>{
  const t=trial('cooperative',{clips,inputs},'test');
  t.message(final(questions.job),0);
  for(let at=0;at<=1040;at+=MS)t.frame(at);
  t.message(final('Yes','user'),1050);
  assert.equal(t.result().problem,'unmatched_caller_final');
  assert.equal(t.frame(1060),null);
});
test('reject unrelated endpoints and silent clips',()=>{
  assert.throws(()=>connect('wss://example.org','cooperative',{clips,inputs}));
  assert.throws(()=>bridge({clips:new Map([[questions.job,Buffer.alloc(160,255)]])}));
});

for(const mode of ['cooperative','interrupting'])test('WebSocket adapter with synthetic '+mode+' peer',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
  let peer;
  const script=['job','safety',...(mode==='interrupting'?['interrupt']:[]),'price','name','streetAddress'];
  const frames=[];
  class Peer{
    constructor(){
      peer=this;
      this.readyState=1;
      this.bufferedAmount=0;
    }
    close(){this.readyState=3;}
    event(m){this.onmessage({data:JSON.stringify({message:m})});}
    send(data){
      assert.equal(data.length,160);
      if(data[0]===255)return;
      frames.push(Buffer.from(data));
      if(frames.length%2)return;
      const field=script.shift();
      setTimeout(()=>{
        this.event(final(lines[field],'user'));
        this.onmessage({data:new ArrayBuffer(160)});
        if(field==='price'||field==='interrupt')this.event(final(questions.name));
        if(field==='name')this.event(final(questions.streetAddress));
      },30);
    }
  }
  const task=connect('wss://api.vapi.ai/test',mode,{clips,inputs},{Socket:Peer,now:Date.now});
  peer.onopen();
  peer.event(final(questions.job));
  for(let i=0;i<1000&&peer.readyState===1;i++)t.mock.timers.tick(21);
  const result=await task;
  assert.ok(result.ok);
  assert.ok(result.nameGapMs>=1000);
  assert.deepEqual(script,[]);
  assert.equal(peer.readyState,3);
});

test('recorded proposals have no scripted fallback for missing model turns',()=>{
  const turns={opening:[questions.job],price:[questions.name]};
  const r=offline('cooperative',{clips,inputs},turns);
  assert.equal(r.problem,'turn_timeout');
  assert.equal(r.ok,false);
  assert.equal(r.playback.at(-1).field,'name');
});
test('measured overlap, short pause and missing timing cannot satisfy a full second',()=>{
  const {reviewPricing}=require('../scripts/voice-lab/v2/pricing');
  for(const [time,expected] of [[undefined,null],[199,false],[600,false],[1200,true]]){
    const r=reviewPricing([{role:'bot',message:questions.price,endTime:80},
      {role:'user',message:'Yes.',time:100,endTime:200},{role:'bot',message:questions.name,time}]);
    assert.equal(r.oneSecondPause,expected);
  }
});

test('a second pricing interruption cannot advance to name',()=>{
  const b=bridge({clips});
  b.transcript(final(questions.job),0);
  const play=(start,end)=>{
    for(let at=start;at<=end;at+=MS)b.tick(at);
  };
  const reply=(start,text)=>{
    b.begin(start);
    b.end(start+200);
    b.transcript(final(text,'user'),start+200);
  };
  play(0,400);
  reply(500,lines.job);
  play(1700,2100);
  reply(2200,lines.safety);
  play(3400,3900);
  reply(3920,lines.interrupt);
  b.transcript(final(questions.name),4200);
  play(5120,5300);
  b.begin(5320);
  assert.equal(b.result().failed,'unsafe_interruption');
  assert.equal(b.result().history.filter(h=>h.verified&&h.field==='price').length,1);
  assert.ok(!b.result().history.some(h=>h.field==='name'));
});
