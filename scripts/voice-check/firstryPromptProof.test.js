'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {playback,ask}=require('./firstryPlayback');
const {clarifyAsk}=require('./firstry');
const {reviewClip,completeAddress}=require('./firstryCallerAudio');
const {matchesAudio,corroborates}=require('./firstryPromptProof');
const refs=require('./firstryReferences22.json');
const singular='May I send both text to this number?';

// Deterministic substitute for the reviewed records. No customer or
// provider audio is checked in. Restore the reference after each test.
function substitute(t,key,ref){
  const saved=refs[key];refs[key]=ref;
  t.after(()=>{refs[key]=saved;});
}
function tone(t,key='CLARIFY_SMS'){
  const pcm=Buffer.alloc(32000);
  for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(i%4?1000:-1000,i);
  substitute(t,key,{samples:16000,frames:Array(100).fill([1000,2000]).flat()});
  return pcm;
}
function events(words){
  const rows=[{kind:'recovery-mode'},{kind:'caller',name:'unclear',ms:1}];
  for(const src of ['server','socket'])rows.push(
    {kind:'transcript',role:'user',final:true,words:'Maybe.',src,ms:100},
    {kind:'speech',role:'assistant',status:'started',src,ms:1000,at:41000},
    {kind:'speech',role:'assistant',status:'stopped',src,ms:2000,at:42000},
    {kind:'transcript',role:'assistant',final:true,words,src,ms:2050,at:42050});
  return rows.sort((a,b)=>(a.ms||0)-(b.ms||0));
}
test('fixed disclosures require all nonzero samples in sequence and bounded padding',t=>{
  const data=Buffer.from([10,6,55,7,20,11,77,1]);
  substitute(t,'RATES',{samples:4,sha256:createHash('sha256').update(data).digest('hex')});
  const gap=n=>Buffer.concat([data.subarray(0,4),Buffer.alloc(n),data.subarray(4)]);
  assert.ok(matchesAudio('RATES',gap(20)));
  for(const v of [gap(1282),data.subarray(2),Buffer.concat([data,data]),Buffer.from(data).reverse(),
    null,Buffer.alloc(50),Buffer.alloc(1),data.toString('base64')])assert.equal(matchesAudio('RATES',v),false);
  assert.equal(matchesAudio('SAFETY',data),false);
  assert.equal(matchesAudio('toString',data),false);
});
test('a partial, changed, delayed, stale or disputed question cannot corroborate the socket',t=>{
  const data=tone(t);
  const make=()=>({prompt:{index:4,offset:32000,step:'CLARIFY_SMS',content:clarifyAsk},
    audio:Buffer.concat([Buffer.alloc(32000),data]),end:64000,events:events(singular)});
  const verify=s=>corroborates(s,'CLARIFY_SMS',{time:41000,endTime:42000,message:singular});
  assert.ok(verify(make()));
  for(const change of [
    s=>{s.end-=40;},s=>s.audio.fill(0,40000,40320),s=>s.audio.fill(9,32200,32280),
    s=>{s.prompt.offset=s.end;},s=>{s.prompt.content=singular;},s=>{s.prompt.step='OFFER';},
    s=>{s.events[7].ms=450;},s=>{s.events[4].at-=1500;},s=>{s.events[5].disputed=true;},
    s=>s.events.push({kind:'interrupt'}),s=>s.events.push({...s.events[8]}),
    s=>s.events.push({kind:'voice-input',src:'socket',words:'May I send one text?'}),
    s=>{s.events[9].words='May I send both texts to a different number?';},
    s=>{s.events[9].final=false;},s=>{s.done='closed';}
  ]){
    const s=make();change(s);
    assert.equal(verify(s),false,String(change));
  }
});
test('the lab caller needs independent speech recognition as well as the matched question',t=>{
  const audio=tone(t),played=['confirm','unclear'];
  const pick=(pcm,heard=clarifyAsk,ev=events(singular))=>reviewClip(()=> 'approve',singular,played,'clarify1',ev,heard,pcm);
  assert.equal(pick(audio),'approve');
  assert.equal(pick(audio, singular),undefined);
  assert.equal(pick(audio.subarray(100)),undefined);
  assert.equal(pick(audio,clarifyAsk,[...events(singular),{kind:'voice-input',src:'server',words:'send a message'}]),undefined);
  const offer=tone(t,'OFFER'),ev=events(ask);
  ev[1].name='confirm';
  for(const e of ev)if(e.role==='user')e.words='Yep.';
  const first=clip=>reviewClip(()=>clip,ask,['confirm'],'clarify1',ev,ask,offer);
  assert.equal(first('unclear'),'unclear');
  assert.equal(first('approve'),undefined);
});
test('a completed question cannot replace a reply and must still match at settlement',()=>{
  let matches=true;
  const p=playback(step=>matches&&step==='CLARIFY_SMS');
  const q={message:singular,time:6000,endTime:8000};
  const answer={time:9000};
  for(const e of [{type:'speech-update',status:'started',timestamp:6000},
    {type:'transcript',transcriptType:'final',transcript:singular,timestamp:7800},
    {type:'speech-update',status:'stopped',timestamp:8000}])p.record({...e,role:'assistant'},9000);
  assert.ok(p.clarifiedPlayback(q,answer,0));
  assert.equal(p.clarifiedPlayback(q,{time:7900},0),false);
  assert.equal(p.clarifiedPlayback(q,answer,7500),false);
  assert.equal(p.clarifiedPlayback({...q,metadata:{llmConsumedTranscript:'both calls'}},answer,0),false);
  matches=false;
  assert.equal(p.clarifiedPlayback(q,answer,0),false);
  matches=true;
  p.record({type:'voice-input',input:'May I send one text?',timestamp:5600},9000);
  assert.equal(p.clarifiedPlayback(q,answer,0),false);
});
test('the scripted installation caller cannot confirm a truncated street',()=>{
  assert.ok(completeAddress('At 12 Maple Street, Fort Erie.'));
  assert.ok(completeAddress('At twelve Maple St., Fort Erie.'));
  for(const text of ['12 Maple, Fort Erie','12 Maple Lane, Fort Erie','21 Maple Street, Fort Erie'])
    assert.equal(completeAddress(text),false);
});
