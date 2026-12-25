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

test('reviewed recaps require both current speech streams and the complete spoken phrase',t=>{
  const recaps=require('./firstryRecapReferences22.json');
  const {reviewKind}=require('./firstryCallerAudio');
  const ref=recaps[0],data=Buffer.alloc(32000);
  const {profile}=require('./firstryRecapAudio');
  for(let i=0;i<data.length/2;i++)data.writeInt16LE(Math.round(11000*Math.cos(i*(.13+i/50000))),i*2);
  const transcript=ref.content.replace('Maple','May');
  t.after(()=>{recaps[0]=ref;});
  recaps[0]={content:ref.content,...profile(data)};
  const pcm=Buffer.concat([Buffer.alloc(32000),data]);
  const log=events(transcript);
  log[1].name='start';
  for(const e of log)if(e.role==='user')e.words='Next Tuesday.';
  const prompt={index:4,offset:32000,step:'RECAP',content:ref.content};
  const q={time:41000,endTime:42000,message:transcript};
  const verify=(changes={})=>corroborates({prompt,audio:pcm,end:pcm.length,events:log,...changes},'RECAP',q);
  const heard=ref.content.replace('Ceiling fan','Sealingfan');
  const pick=(args={})=>reviewClip(()=>args.action||'confirm',transcript,
    args.played||['early','clear','name','address','start'],'install2',args.events||log,
    args.heard||heard,args.pcm||pcm);
  assert.ok(verify());
  assert.ok(corroborates({prompt,audio:pcm,end:pcm.length,events:log},'RECAP'));
  assert.equal(pick(),'confirm');
  assert.equal(pick({action:'approve'}),undefined);
  assert.equal(pick({played:['confirm','start']}),undefined);
  for(const gain of [.5,.8,.99,1.15]){
    const adjusted=Buffer.from(pcm);
    for(let i=0;i<adjusted.length;i+=2)adjusted.writeInt16LE(Math.round(adjusted.readInt16LE(i)*gain),i);
    assert.equal(pick({pcm:adjusted}),'confirm');
    assert.ok(verify({audio:adjusted}));
  }
  for(const bad of [pcm.subarray(0,-6000),Buffer.concat([pcm,data]),Buffer.alloc(pcm.length),
    Buffer.from(pcm).fill(0,42000,47500),Buffer.concat([Buffer.alloc(32000),pcm])]){
    assert.equal(pick({pcm:bad}),undefined);
    assert.equal(verify({audio:bad,end:bad.length}),false);
  }
  for(const change of [
    es=>es.push({kind:'interrupt'}),
    es=>es.push({src:'server',kind:'voice-input',words:transcript}),
    es=>{es[4].ms+=800;},es=>{es[9].words='A different street.';},
    es=>{es[8].final=false;},es=>{es[9].disputed=true;},es=>es.splice(4,1)
  ]){
    const events=structuredClone(log);change(events);
    assert.equal(pick({events}),undefined,String(change));
    assert.equal(verify({events}),false,String(change));
  }
  for(const content of [ref.content.replace('12','21'),ref.content.replace('Street','Road'),
    transcript,ref.content.replace('6 PM','7 PM'),ref.content.replace('Tuesday','Wednesday')]){
    assert.equal(pick({heard:content}),undefined);
    assert.equal(verify({prompt:{...prompt,content}}),false);
  }
  assert.equal(reviewKind(ref.content.replace('Maple Street','Oak Road'),['start'],'install2'),'recap');
});

test('member can identify a disputed SMS question but never prove it on its own',t=>{
  const words='May I send both texts to this member?';
  const pcm=Buffer.concat([Buffer.alloc(32000),tone(t)]),log=events(words);
  const pick=(audio,heard=clarifyAsk,ev=log,scenario='clarify1',clip='approve')=>
    reviewClip(()=>clip,words,['confirm','unclear'],scenario,ev,heard,audio);
  const input={kind:'voice-input',src:'socket',words:clarifyAsk};
  assert.equal(pick(pcm),'approve');
  assert.equal(pick(pcm,clarifyAsk,log,'clarify2','refuse'),'refuse');
  assert.equal(pick(pcm,clarifyAsk,log,'clarify2'),undefined);
  assert.equal(pick(pcm,words),undefined);
  assert.equal(pick(undefined,clarifyAsk,[...log,input]),undefined);
  assert.equal(pick(pcm.subarray(0,-8)),undefined);
  assert.equal(pick(pcm,clarifyAsk,[...log,{...input,words}]),undefined);
  assert.equal(pick(pcm,clarifyAsk,[...log,{kind:'interrupt'}]),undefined);
  const no=structuredClone(log);no[2].words='No';
  assert.equal(pick(pcm,clarifyAsk,no),undefined);
});

test('V2.2 a disputed street is a narrow request for evidence, never a free substitution',()=>{
  const {disputedStreet,profile}=require('./firstryRecapAudio');
  const {recapReference}=require('./firstryPromptProof');
  const expected=require('./firstryRecapReferences22.json')[2].content;
  const heard=expected.replace('Maple','May');
  for(const word of ['May Street','Maple','Mapl Street'])
    assert.ok(disputedStreet(expected.replace('Maple Street',word),expected));
  for(const word of ['Maple Street','Market Street','Main Street','Madison Street','Oak Street','Ma Street','Maple Road'])
    assert.equal(disputedStreet(expected.replace('Maple Street',word),expected),false);
  for(const altered of [null,12,{},heard+' Send texts.',heard.replace('Erie','Arie'),heard.replace('repair','installation'),
    heard.replace('12','21'),heard.replace('Tuesday','Wednesday'),heard.replace('6 PM','7 PM')])
    assert.equal(disputedStreet(altered,expected),false);
  const later=expected.replace('6 PM','7 PM');
  assert.equal(recapReference(heard,later),undefined);
  assert.equal(recapReference(heard.replace('6 PM','7 PM'),later).content,later);
  assert.equal(recapReference(heard.replace('6 PM','8 PM'),expected.replace('6 PM','8 PM')),undefined);
  for(const bad of [null,Buffer.alloc(16000),Buffer.alloc(24001),Buffer.alloc(640002)])
    assert.equal(profile(bad),undefined);
  const gap=Buffer.alloc(32000,10).fill(0,10000,15120);
  assert.equal(profile(gap),undefined);
});

test('V2.2 a quieter clarification still requires every frame and the right words',t=>{
  const words='May I send both texts to this member?';
  const signal=tone(t);
  refs.CLARIFY_SMS.peak=1000;
  const pick=(data,heard=clarifyAsk)=>reviewClip(()=>'approve',words,['confirm','unclear'],'clarify1',
    events(words),heard,Buffer.concat([Buffer.alloc(32000),data]));
  for(const level of [500,800,990,1000]){
    const quiet=Buffer.from(signal);
    for(let i=0;i<quiet.length;i+=2)quiet.writeInt16LE(i%4?level:-level,i);
    assert.equal(pick(quiet),'approve');
    assert.equal(pick(quiet,'May I send one text?'),undefined);
    assert.equal(pick(quiet.subarray(0,-32)),undefined);
    assert.equal(pick(quiet.fill(0,12000,12640)),undefined);
  }
  assert.equal(pick(Buffer.alloc(signal.length)),undefined);
});

test('V2.2 a disputed repair recap after a change cannot reuse the earlier audio',t=>{
  const recaps=require('./firstryRecapReferences22.json');
  const {profile}=require('./firstryRecapAudio');
  const saved=recaps.slice();
  t.after(()=>{recaps.splice(0,recaps.length,...saved);});
  function sound(rate){
    const data=Buffer.alloc(32000);
    for(let i=0;i<16000;i++)data.writeInt16LE(Math.round(10000*Math.cos(i*rate)),i*2);
    return {data:Buffer.concat([Buffer.alloc(32000),data]),reference:profile(data)};
  }
  const six=sound(.12),seven=sound(1.4),variant=sound(.6);
  recaps[2]={content:saved[2].content,...six.reference};
  recaps[3]={content:saved[3].content,...seven.reference,variants:[variant.reference]};
  const content=recaps[3].content,words=content.replace('Maple Street','Maple');
  const log=events(words);
  log[1].name='change';
  for(const e of log)if(e.role==='user')e.words='Actually, after seven.';
  const check=(pcm,heard=content)=>reviewClip(()=>'confirm',words,['callback','change'],
    'repair2',log,heard,pcm);
  assert.equal(check(seven.data),'confirm');
  assert.equal(check(variant.data),'confirm');
  assert.equal(check(six.data),undefined);
  assert.equal(check(seven.data,recaps[2].content),undefined);
});
