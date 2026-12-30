'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {connect}=require('./firstryQueue24');
const {fixedLibrary}=require('./firstryFixed22');
const {capture}=require('./firstryPackets22');
const {observe}=require('./labStream');
const fan=require('./firstryFanRates24.json');

// Replay the real prompt asset with two simulated feeds. No carrier or provider.
function session(t,v25=true){
  const s={events:[],start:Date.now(),end:0,recordings:[],telemetry:{parseErrors:0}};
  const library=fixedLibrary('https://fixture.onrender.com',true,true,v25);
  const options={grimsbyTest:true,testText:true,niagara:v25?{lookup:()=>[]}:undefined};
  let url;
  const manager=connect(s,'+19055550101',library,m=>{url=m.content;},options);
  t.after(manager.stop);
  const tick=n=>t.mock.timers.tick(n);
  function send(role,event,only){
    const m={role,timestamp:Date.now(),...event};
    if(only!=='socket')manager.server(m);
    if(only!=='server'){observe(s,m,'socket');manager.accept(m,'socket');}
  }
  const speech=(role,status)=>send(role,{type:'speech-update',status});
  function turn(answer,{read,mutate,confidence=.99,other,extra}={}){
    const prompt=s.prompt;
    tick(100);speech('assistant','started');
    if(prompt.digest){
      let pcm;
      assert.ok(library.serve(new URL(url).pathname,{writeHead(){},end(wav){pcm=wav.subarray(44);}},false));
      const offset=(Date.now()-s.start)*32;
      s.audio=Buffer.concat([Buffer.alloc(offset),pcm]);
      s.end=s.audio.length;
      for(let i=0;i<pcm.length;i+=640){
        capture(prompt,offset+i,Date.now()-s.start,Math.min(640,pcm.length-i));
        tick(20);
      }
    }else tick(500);
    s.voiced=Date.now()-s.start;
    speech('assistant','stopped');
    const text=read===undefined?s.events.findLast(e=>e.kind==='order').text:read;
    if(text!==null)send('assistant',{type:'transcript',transcriptType:'final',transcript:text,...extra});
    mutate?.(s);
    tick(1010);speech('user','started');tick(400);speech('user','stopped');tick(30);
    const reply={type:'transcript',transcriptType:'final',confidence,confidenceSource:'provider'};
    send('user',{...reply,transcript:answer},'server');
    send('user',{...reply,transcript:other??answer},'socket');
    tick(1220);
    return manager.snapshot().step;
  }
  s.manager=manager;s.v25=v25;
  return {turn,proof:()=>s.events.findLast(e=>e.kind==='evidence'),snapshot:manager.snapshot,s};
}
function clock(t){t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});}

test('V2.5 accepts a clear price answer after complete audio despite a faulty or missing self-transcript',t=>{
  clock(t);
  for(const [answer,confidence,read] of [
    ['Yes.',.9985,fan.text.replace('apply in','of in')],
    ['Yeah.',.9651,fan.text.replace('apply in','apply')],
    ['Yes.',.99,null]
  ]){
    const c=session(t);
    assert.equal(c.turn('Ceiling fan repair'),'RATES');
    assert.equal(c.turn(answer,{read,confidence,extra:{originalTranscript:fan.text}}),'CONTACT');
    assert.equal(c.proof().played,true);
    assert.equal(c.snapshot().callbackVerified,false);
    assert.equal(c.snapshot().testConsent,undefined);
  }
  const general=session(t);
  for(const line of ['Repair my pool pump','Yes','Fort Erie','12 Maple Street'])general.turn(line);
  assert.equal(general.snapshot().step,'RATES');
  assert.equal(general.turn('Yes',{read:null}),'NAME');
  assert.equal(general.snapshot().paid,true);
});

test('V2.5 requires a complete, uninterrupted rate recording and a separate, clear yes',t=>{
  clock(t);
  for(const mutate of [
    s=>s.audio.fill(0,s.end-64000),
    s=>s.prompt.frames.pop(),
    s=>{delete s.prompt.frames;},
    s=>s.prompt.digest='wrong',
    s=>s.events.push({kind:'interrupt'}),
    s=>s.events.push({kind:'speech',src:'socket',role:'user',status:'started',ms:s.voiced-100}),
    s=>s.events.push({kind:'voice-input',src:'server',words:'Different rates.'}),
    s=>s.events.findLast(e=>e.kind==='speech').ms+=650,
    s=>s.telemetry.parseErrors++
  ]){
    const c=session(t);
    c.turn('Ceiling fan repair');
    assert.equal(c.turn('Yes',{mutate}),'RATES',String(mutate));
    assert.equal(c.proof().played,false);
    assert.equal(c.snapshot().paid,false);
  }
  for(const [answer,opts,expected] of [
    ['Yes',{extra:{interrupted:true}},'RATES'],
    ['Yes',{other:'Maybe'},'RATES'],
    ['Maybe',{},'RATES'],['Yes?',{},'RATES'],['No',{},'RATES_DECLINED']
  ]){
    const c=session(t);
    c.turn('Ceiling fan repair');
    assert.equal(c.turn(answer,opts),expected);
    assert.equal(c.snapshot().paid,false);
  }
  const retry=session(t);
  retry.turn('Ceiling fan repair');
  assert.equal(retry.turn('Maybe'),'RATES');
  assert.equal(retry.turn('Yes',{mutate:s=>s.audio.fill(0)}),'HOLD');
  assert.equal(retry.snapshot().paid,false);
});

test('the recording rule is scoped to V2.5 rates and never applies to the SMS offer',t=>{
  clock(t);
  const old=session(t,false);
  old.turn('Ceiling fan repair');
  assert.equal(old.turn('Yes',{read:null}),'RATES');
  const c=session(t);
  for(const line of ['Ceiling fan repair','Yes','Yes','Fort Erie','12 Maple Street','Alex','Tuesday','8 PM','Yes'])c.turn(line);
  assert.equal(c.snapshot().step,'OFFER');
  c.turn('Yes',{read:null});
  assert.equal(c.proof().played,false);
  assert.equal(c.snapshot().testConsent,undefined);
});

test('the paired town choice flows through recap to one independent SMS decision',async t=>{
  clock(t);
  const {sender}=require('./grimsbyText24');
  const offer=require('./firstryText24.json');
  for(const [recap,confirmed] of [['Yes. It is.',true],['Everything checks out beautifully.',false]]){
    const c=session(t);
    for(const reply of ['Ceiling fan repair','Yes','Yes','Grimsby','99 Cedar Street'])c.turn(reply);
    assert.equal(c.snapshot().step,'TOWN');
    assert.equal(c.turn('The first 1.',{confidence:.9624,other:'The first one.'}),'NAME');
    for(const reply of ['Alex','Next week','8 PM'])c.turn(reply);
    assert.equal(c.snapshot().step,'RECAP');
    assert.equal(c.turn(recap,{confidence:.9644}),'OFFER');
    assert.equal(c.snapshot().note.city,'Beamsville');
    assert.equal(c.snapshot().recapped,confirmed);
    assert.equal(c.snapshot().testConsent,undefined);
    assert.equal(c.turn('Yes, please.'),'SMS_PENDING');
    const s=c.s;
    s.done='socket-1005';s.id='synthetic';
    const rows=[{role:'bot',message:offer.text,endTime:100},{role:'user',message:'Yes, please.',time:300}];
    const final={id:s.id,type:'vapi.websocketCall',status:'ended',endedReason:'assistant-ended-call-after-message-spoken',
      artifact:{messages:rows}};
    const route={From:'+19055550100',To:'+19055550101'},sid='AC'+'1'.repeat(32),bodies=[];
    const deliver=sender({sid,vapi:async()=>final,twilio:async(_,p)=>{
      bodies.push(p.Body);
      return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
    }},async()=>route);
    const sessionRef={call:s};
    if(!confirmed){
      const ev=s.events.find(e=>e.kind==='evidence'&&e.step==='RECAP');
      const score=ev.confidence;
      ev.confidence=.5;
      assert.equal(await deliver({call:s}),'held');
      ev.confidence=score;
    }
    assert.equal(await deliver(sessionRef),'queued');
    assert.equal(await deliver(sessionRef),'duplicate');
    assert.equal(bodies.length,1);
    assert.match(bodies[0],/99 Cedar Street, Beamsville/);
    assert.doesNotMatch(bodies[0],/Pricing:/);
  }
});

test('only V2.5 serves the new clips, with phone headroom and the original full price disclosure',()=>{
  const fs=require('node:fs'),{up,down}=require('./humanPhone22');
  const audio=require('./firstryAudio25.json'),offer=require('./firstryText24.json');
  const host='https://fixture.onrender.com';
  const old=fixedLibrary(host,true,true),current=fixedLibrary(host,true,true,true);
  for(const [script,asset] of [[fan,audio.fan],[offer,audio.single]]){
    const receipt=()=>({result:script.step,message:{type:'request-complete',role:'assistant',content:script.text,endCallAfterSpokenEnabled:false}});
    assert.equal(old.issue(receipt()).digest,script.sha256);
    const request=receipt(),r=current.issue(request);
    assert.equal(r.digest,asset.sha256);
    let pcm;
    assert.ok(current.serve(new URL(request.message.content).pathname,{writeHead(){},end(wav){pcm=wav.subarray(44);}},false));
    if(script===fan){
      const rates=fs.readFileSync(require.resolve('./firstryAudio22/rates.wav')).subarray(44);
      assert.ok(pcm.subarray(-rates.length).equals(rates));
      pcm=pcm.subarray(0,-rates.length);
    }
    const phone=up(down(pcm));
    let first,peak=0,power=0;
    for(let i=0;i<phone.length;i+=2){
      const sample=Math.abs(phone.readInt16LE(i));
      if(sample>400)first??=i/32;
      peak=Math.max(peak,sample);
      power+=sample*sample;
    }
    assert.ok(first>=200&&first<=400);
    assert.ok(peak<30000);
    assert.ok(Math.sqrt(power/(phone.length/2))>2600);
  }
});
