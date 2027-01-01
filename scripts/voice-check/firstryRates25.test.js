'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {connect}=require('./firstryQueue24');
const {fixedLibrary}=require('./firstryFixed22');
const {capture}=require('./firstryPackets22');
const {observe}=require('./labStream');
const legacyFan=require('./firstryFanRates24.json');
const rates=require('./firstryAudio22/manifest.json').find(a=>a.step==='RATES');

// Replay the real prompt asset with two simulated feeds. No carrier or provider.
function session(t,v25=true,v26=false,daveIntake=false){
  const s={events:[],start:Date.now(),end:0,recordings:[],telemetry:{parseErrors:0}};
  const library=fixedLibrary('https://fixture.onrender.com',true,true,v25);
  const options={grimsbyTest:true,testText:true,v26,daveIntake,niagara:v25?{lookup:()=>[]}:undefined};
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
  function turn(answer,{read,mutate,confidence=.99,confidenceSource='provider',other,extra,metadata,originalTranscript,wait=1220}={}){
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
    const reply={type:'transcript',transcriptType:'final',confidence,confidenceSource,metadata,originalTranscript};
    send('user',{...reply,transcript:answer},'server');
    send('user',{...reply,transcript:other??answer},'socket');
    tick(wait);
    return manager.snapshot().step;
  }
  s.manager=manager;s.v25=v25;
  return {turn,send,speech,proof:()=>s.events.findLast(e=>e.kind==='evidence'),snapshot:manager.snapshot,s};
}
function clock(t){t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});}

test('Dave V2.6 retains the full town after a partial name, without choosing between two towns',t=>{
  clock(t);
  for(const prefix of ['Beams.','Grimsby.']){
    const c=session(t,true,true,true);
    assert.equal(c.turn('Installation.',{confidence:.52526855}),'RATES');
    assert.equal(c.turn('Sure.',{confidence:.9980469}),'NAME');
    assert.equal(c.turn('Avery.'),'CONTACT');
    assert.equal(c.turn("The 1 that you're, uh, talking to right now, the 1 I'm calling calling from.",
      {confidence:.93847656}),'LOCATION');
    assert.equal(c.turn('3 40 Birch Street Avenue.'),'TOWN');
    c.turn(prefix,{confidence:.79296875,wait:100});
    c.send('user',{type:'transcript',transcriptType:'final',transcript:'Beamsville.',confidence:.75668335,confidenceSource:'provider'});
    t.mock.timers.tick(1220);
    assert.equal(c.snapshot().step,'TECHNICIAN');
    assert.equal(c.snapshot().draft.town,prefix==='Beams.'?'Beamsville':undefined);
    assert.equal(c.turn('Not sure.'),'OFFER');
    assert.equal(c.s.pendingText,undefined);
    assert.equal(c.turn('Yes.'),'SMS_PENDING');
    assert.equal(c.s.pendingText.note.details.phone,'caller');
    assert.equal(c.s.pendingText.note.details.streetAddress,'340 Birch Street Avenue');
    assert.deepEqual(c.s.events.filter(e=>e.kind==='order').map(e=>e.step),
      ['OPEN','RATES','NAME','CONTACT','LOCATION','TOWN','TECHNICIAN','OFFER','SMS_PENDING']);
  }
});

test('Dave V2.6 accepts the free quote on a clear scored yes, including two affirmative finals',t=>{
  clock(t);
  for(const split of [false,true]){
    const c=session(t,true,true,true);
    assert.equal(c.turn('New installation.',{confidence:.9880371}),'RATES');
    assert.equal(c.s.prompt.content,'We offer a free quote for new installations. Would you like to continue?');
    if(split){
      c.turn('Yeah.',{confidence:.7207031,wait:100});
      c.send('user',{type:'transcript',transcriptType:'final',transcript:'Sure.',confidence:.9995117,confidenceSource:'provider'});
      t.mock.timers.tick(1220);
    }else c.turn('Yeah. Sure.',{confidence:.9995117,mutate:s=>s.audio.fill(0)});
    assert.equal(c.snapshot().step,'NAME');
    assert.equal(c.proof().path,'free-quote-confidence');
    assert.equal(c.proof().confidence,.9995117);
    assert.equal(c.proof().played,split);
    assert.equal(c.proof().split,split);
    assert.equal(c.s.submitted,undefined);
    assert.equal(c.s.pendingText,undefined);
  }
});

test('the other feed can mark the end of the free quote, but cannot excuse an early answer',t=>{
  clock(t);
  for(const missing of ['socket','server']){
    const c=session(t,true,true,true);
    c.turn('New installation.');
    assert.equal(c.turn('Yes.',{confidence:.75001,confidenceSource:'derived',mutate:s=>{
      const index=s.events.findLastIndex(e=>e.src===missing&&e.role==='assistant'&&e.status==='stopped');
      s.events.splice(index,1);
    }}),'NAME');
    assert.equal(c.proof().played,false);
  }
  const c=session(t,true,true,true);
  c.turn('New installation.');
  c.send('user',{type:'transcript',transcriptType:'final',transcript:'Yes.',confidence:1,confidenceSource:'provider'});
  t.mock.timers.tick(1220);
  assert.equal(c.snapshot().step,'HOLD');
  assert.equal(c.snapshot().rateApproval,undefined);
});

test('Dave V2.6 does not infer a free-quote yes from disputed, qualified or stale answers',t=>{
  clock(t);
  for(const [line,opts,second] of [
    ['Yes.',{confidence:.75}],['Yes.',{confidenceSource:'untrusted'}],
    ['Yeah. Sure.',{originalTranscript:'No.'}],['Yes.',{metadata:{llmConsumedTranscript:'Maybe.'}}],
    ['Sure.',{other:'Sure?'}],['Yes, but only if it is free.',{}],['Yes. What are your hours?',{}],
    ['Yes.',{},{transcript:'No.'}],['Yes.',{},{transcript:'Maybe.'}],
    ['Yes.',{},{transcript:'Yes?',transcriptType:'partial'}],
    ['Yes.',{},{transcript:'Sure.',interrupted:true}],
    ['Yes.',{},{transcript:'Sure.',isFiltered:true}]
  ]){
    const c=session(t,true,true,true);
    assert.equal(c.turn('New installation.'),'RATES');
    c.turn(line,{...opts,wait:100,mutate:s=>s.audio.fill(0)});
    if(second)c.send('user',{type:'transcript',transcriptType:'final',confidence:1,confidenceSource:'provider',...second});
    t.mock.timers.tick(1220);
    assert.equal(c.snapshot().rateApproval,undefined,line);
    assert.equal(c.s.pendingText,undefined);
  }
  const c=session(t,true,true,true);
  c.turn('New installation.');
  c.send('user',{type:'transcript',transcriptType:'final',transcript:'Yes.',timestamp:c.s.prompt.issuedAt-1,
    confidence:1,confidenceSource:'provider'});
  t.mock.timers.tick(22000);
  assert.equal(c.snapshot().step,'HOLD');
  assert.equal(c.snapshot().rateApproval,undefined);
});

test('Dave V2.6 needs verified paid rate audio and a clear approval before asking for personal details',t=>{
  clock(t);
  for(const [opts,valid] of [[{confidence:.7895508},true],[{confidence:.75001},true],
    [{confidence:.75},false],[{other:'Maybe.'},false],[{other:'No.'},false],
    [{originalTranscript:'No.'},false],[{mutate:s=>s.audio.fill(0)},false]]){
    const c=session(t,true,true,true);
    assert.equal(c.turn('Maintenance today.'),'RATES');
    assert.equal(c.turn('Yes.',opts),valid?'NAME':opts.other==='No.'||opts.originalTranscript==='No.'?'RATES_DECLINED':'HOLD',JSON.stringify(opts));
    assert.equal(c.s.submitted,undefined);
    assert.equal(c.s.pendingText,undefined);
    if(!valid)continue;
    assert.equal(c.turn('Sam.'),'CONTACT');
    assert.equal(c.turn('Use this number.'),'LOCATION');
    assert.equal(c.turn('3 10 Birch Ridge.'),'TOWN');
    assert.equal(c.turn('Welland.'),'TECHNICIAN');
    assert.equal(c.turn('A ceiling fan. Please start next week. Call me at 9 PM.'),'OFFER');
    assert.equal(c.s.submitted.details.callbackTime,'at 9 PM');
    assert.equal(c.s.submitted.details.phone,'caller');
    assert.equal(c.s.pendingText,undefined);
    assert.equal(c.turn('No thanks.'),'NO_TEXTS');
    assert.equal(c.s.pendingText,undefined);
  }
});

test('V2.5 accepts a clear price answer after complete audio despite a faulty or missing self-transcript',t=>{
  clock(t);
  for(const [answer,confidence,read] of [
    ['Yes.',.9985,rates.text.replace('minimum','minimal')],
    ['Yeah.',.9651,rates.text.replace('visit costs','visit')],
    ['Yes.',.99,null]
  ]){
    const c=session(t);
    assert.equal(c.turn('Ceiling fan repair'),'RATES');
    assert.equal(c.turn(answer,{read,confidence,extra:{originalTranscript:rates.text}}),'CONTACT');
    assert.equal(c.proof().played,true);
    assert.equal(c.snapshot().callbackVerified,false);
    assert.equal(c.snapshot().testConsent,undefined);
  }
  const general=session(t);
  assert.equal(general.turn('Repair my pool pump'),'RATES');
  assert.equal(general.turn('Yes',{read:null}),'CONTACT');
  assert.equal(general.turn('Yes'),'TOWN');
  assert.equal(general.turn('Fort Erie'),'STREETADDRESS');
  assert.equal(general.turn('12 Maple Street'),'NAME');
  assert.equal(general.snapshot().paid,true);
});

test('a V2.5 fan retry starts at the minimum fee and stays conditional on contact and coverage',t=>{
  clock(t);
  const c=session(t);
  assert.equal(c.turn('Ceiling fan repair'),'RATES');
  for(const [answer,step] of [['Maybe','RATES'],['Yeah','CONTACT']]){
    assert.equal(c.s.prompt.content,rates.text);
    assert.match(c.s.prompt.content,/^The minimum service visit costs five hundred dollars\./);
    assert.equal(c.s.prompt.digest,rates.sha256);
    assert.equal(c.turn(answer),step);
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.snapshot().callbackVerified,false);
  }
  assert.equal(c.turn('Yeah'),'TOWN');
  assert.equal(c.snapshot().paid,false);
  assert.equal(c.turn('Fort Erie'),'STREETADDRESS');
  assert.equal(c.turn('12 Maple Street'),'NAME');
  assert.equal(c.snapshot().paid,true);
  assert.equal(c.snapshot().testConsent,undefined);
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
  const offer=require('./firstryAudio25.json').single;
  for(const [recap,confirmed] of [['Yes. It is.',true],['Everything checks out beautifully.',false]]){
    const c=session(t);
    for(const reply of ['Ceiling fan repair','Yes','Yes'])c.turn(reply);
    c.turn('Grimsby',{confidence:null});
    assert.equal(c.snapshot().step,'TOWN');
    assert.equal(c.turn('The first 1.',{confidence:.9624,other:'The first one.'}),'STREETADDRESS');
    assert.equal(c.turn('99 Cedar Street'),'NAME');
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
    const {tracker,ref}=require('./firstryDelivery25');
    const logs=[],host='https://fixture.onrender.com';
    const tracking=tracker({host,sid,write:e=>logs.push(e)});
    const deliver=sender({sid,vapi:async()=>final,twilio:async(resource,p,post)=>{
      assert.equal(resource,'Messages');
      assert.equal(post,true);
      assert.equal(p.StatusCallback,host+'/delivery25/'+ref(s.id));
      bodies.push(p.Body);
      return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
    }},async()=>route,tracking);
    const sessionRef={call:s};
    if(!confirmed){
      const ev=s.events.find(e=>e.kind==='evidence'&&e.step==='RECAP');
      const score=ev.confidence;
      ev.confidence=.5;
      assert.equal(await deliver({call:s}),'held');
      ev.confidence=score;
    }
    const price=s.recordings.find(r=>r.step==='RATES');
    assert.equal(price.digest,rates.sha256);
    price.digest=legacyFan.sha256;
    assert.equal(await deliver({call:s}),'held');
    assert.equal(bodies.length,0);
    price.digest=rates.sha256;
    assert.equal(await deliver(sessionRef),'queued');
    assert.equal(await deliver(sessionRef),'duplicate');
    assert.equal(bodies.length,1);
    assert.deepEqual(logs.map(e=>e.status),['queued']);
    assert.match(bodies[0],/99 Cedar Street, Beamsville/);
    assert.doesNotMatch(bodies[0],/Pricing:/);
  }
});

test('V2.5 serves the full rates, independent installation quote and separate balanced SMS question',()=>{
  const fs=require('node:fs'),{up,down}=require('./humanPhone22');
  const audio=require('./firstryAudio25.json'),offer=require('./firstryText24.json');
  const host='https://fixture.onrender.com';
  const old=fixedLibrary(host,true,true),current=fixedLibrary(host,true,true,true);
  const receipt=script=>({result:script.step,message:{type:'request-complete',role:'assistant',content:script.text,endCallAfterSpokenEnabled:false}});
  assert.equal(old.issue(receipt(legacyFan)).digest,legacyFan.sha256);
  assert.throws(()=>current.issue(receipt(legacyFan)),/unreviewed/);
  assert.throws(()=>old.issue(receipt(audio.installation)),/unreviewed/);
  assert.throws(()=>current.issue(receipt(require('./firstryAudio22/manifest.json').find(a=>a.step==='NAME'))),/unreviewed/);
  assert.equal(old.issue(receipt(offer)).digest,offer.sha256);
  assert.throws(()=>old.issue(receipt(audio.single)),/unreviewed/);
  assert.throws(()=>current.issue(receipt(offer)),/unreviewed/);
  assert.throws(()=>fixedLibrary(host,false,true,true).issue(receipt(audio.single)),/unreviewed/);
  assert.equal(old.issue(receipt(rates)).digest,rates.sha256);
  for(const script of [rates,audio.single,audio.installation]){
    const request=receipt(script),r=current.issue(request);
    assert.equal(r.digest,script.sha256);
    let pcm;
    assert.ok(current.serve(new URL(request.message.content).pathname,{writeHead(){},end(wav){pcm=wav.subarray(44);}},false));
    if(script===rates)assert.ok(pcm.equals(fs.readFileSync(require.resolve('./firstryAudio22/rates.wav')).subarray(44)));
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

test('a clear Grimsby answer goes straight from street to name and still needs separate SMS consent',t=>{
  clock(t);
  const c=session(t);
  for(const line of ['Ceiling fan repair','Yeah','Yeah'])c.turn(line);
  assert.equal(c.turn('Grimsby.',{confidence:.9685547}),'STREETADDRESS');
  assert.equal(c.turn('9 9 Cedar Street.',{confidence:.9941406}),'NAME');
  for(const line of ['Alex','Sometime next week','8 PM'])c.turn(line);
  assert.equal(c.snapshot().step,'RECAP');
  assert.match(c.s.events.findLast(e=>e.kind==='order').text,/99 Cedar Street, Grimsby/);
  assert.equal(c.s.events.filter(e=>e.kind==='order'&&e.step==='TOWN').length,1);
  assert.equal(c.turn('Yeah'),'OFFER');
  assert.equal(c.snapshot().testConsent,undefined);
  assert.equal(c.turn('No'),'NO_TEXTS');
  assert.equal(c.snapshot().testConsent,undefined);
});
test('competing town readings retain the scored answer and block pricing independently',t=>{
  clock(t);
  for(const [volunteered,other] of [[false,'Beamsville'],[false,'Not Grimsby'],[true,'Repair a pool pump in Beamsville']]){
    const c=session(t);
    if(volunteered)assert.equal(c.turn('Repair a pool pump in Grimsby',{other}),'CONTACT');
    else{
      assert.equal(c.turn('Repair a pool pump'),'RATES');
      assert.equal(c.turn('Yes'),'CONTACT');
    }
    assert.equal(c.turn('Yes'),volunteered?'STREETADDRESS':'TOWN');
    if(!volunteered)assert.equal(c.turn('Grimsby',{other}),'STREETADDRESS');
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.turn('99 Cedar Street'),'NAME');
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.s.recordings.filter(r=>r.step==='RATES').length,volunteered?0:1);
    for(const x of ['Alex','Friday','10 AM','Yes','Yes'])c.turn(x);
    assert.equal(c.snapshot().note.city,'Grimsby');
    assert.equal(c.snapshot().testConsent.unpriced,true);
  }
});

function atName(t){
  const c=session(t);
  for(const line of ['Ceiling fan repair','Yes','Yes','Grimsby','99 Cedar Street'])c.turn(line);
  assert.equal(c.snapshot().step,'NAME');
  c.question=()=>c.s.events.findLast(e=>e.kind==='order').text;
  return c;
}
test('a scored retry replaces a plausible first name, and a lost speech stop cannot stall scheduling',t=>{
  clock(t);
  const c=atName(t);
  assert.equal(c.turn('Morgan.',{confidence:.741}),'CLARIFY_FIELD');
  assert.match(c.question(),/first name Morgan\?/);
  assert.equal(c.turn('Order.',{confidence:.769}),'WORKTIME');
  assert.match(c.question(),/clearing that up, Order/);
  assert.equal(c.turn('Nonsense.',{confidence:.586}),'CLARIFY_FIELD');
  // No audio stop on either channel and no user final.
  t.mock.timers.tick(15000);
  assert.equal(c.snapshot().step,'CALLBACKTIME');
  assert.match(c.question(),/call you back/);
  assert.equal(c.turn('8 PM'),'RECAP');
  assert.doesNotMatch(c.question(),/Preferred start|Order|Nonsense/);
  assert.equal(c.turn('Yes'),'OFFER');
  const {note,testConsent}=c.snapshot();
  assert.equal(note.details.name,'Order');
  assert.equal(note.details.callerWords.name,'Order.');
  assert.equal(note.unverified.name,undefined);
  assert.equal(note.unverified.workTime,'Unverified');
  assert.equal(testConsent,undefined);
  assert.equal(c.turn('No'),'NO_TEXTS');
});
test('a high score confirms the current name even when the bot transcript or alternate feed differs',t=>{
  clock(t);
  for(const [line,opts,expected] of [
    ['Yes.',{},'Morgan'],['Yes.',{read:'Please repeat your name.'},'Morgan'],
    ['Yes?',{},null],['No.',{},null],['Yes.',{other:'No.'},'Morgan'],
    ['Morgan.',{confidence:.68},'Morgan'],['M O R G A N.',{},'Morgan'],
    ['Absolutely.',{metadata:{llmConsumedTranscript:'Yeah.'}},'Morgan'],
    ['Taylor',{confidence:.73},null],['Taylor',{},'Taylor'],['Actually, Taylor.',{},'Taylor'],['My name is Robin.',{},'Robin']
  ]){
    const c=atName(t);
    c.turn('Morgan',{confidence:.74});
    assert.equal(c.turn(line,opts),'WORKTIME',line);
    if(expected)assert.ok(c.question().includes('Thanks for clearing that up, '+expected+'!'),line+' '+c.question());
    else assert.doesNotMatch(c.question(),/Nice to meet|clearing that up|Morgan|Taylor|Robin/,line);
  }
});
test('ordinary retry memory stays in the same call, field and prompt',t=>{
  clock(t);
  const a=atName(t);
  a.turn('Morgan',{confidence:.71});
  a.turn('Yes');
  assert.match(a.question(),/Morgan/);
  a.turn('Next week',{confidence:.7});
  assert.equal(a.turn('Sometime next week.',{confidence:.7}),'CALLBACKTIME');
  a.turn('6 PM',{confidence:.74});
  assert.equal(a.turn('7 PM'),'RECAP');
  assert.match(a.question(),/start, next week/i);
  assert.match(a.question(),/Requested callback, 7 PM/);
  assert.doesNotMatch(a.question(),/6 PM/);
  a.s.manager.stop();
  const b=atName(t);
  b.turn('Taylor',{confidence:.72});
  b.turn('Yes');
  assert.match(b.question(),/Taylor/);
  assert.doesNotMatch(b.question(),/Morgan/);
  b.turn('Tuesday',{confidence:.67});
  b.turn('Actually Wednesday');
  b.turn('8 PM');
  assert.match(b.question(),/Wednesday/);
  assert.doesNotMatch(b.question(),/Tuesday|next week/i);
});
test('timeouts are bounded even if partials keep arriving and are cancelled on close',t=>{
  clock(t);
  const c=atName(t);
  c.turn('Morgan');
  for(let i=0;i<6;i++){
    t.mock.timers.tick(2000);
    c.s.manager.server({role:'user',type:'transcript',transcriptType:'partial',transcript:'hmm',timestamp:Date.now()});
  }
  t.mock.timers.tick(3000);
  assert.equal(c.snapshot().step,'CLARIFY_FIELD');
  const id=c.s.prompt.id;
  c.s.manager.stop();
  t.mock.timers.tick(32000);
  assert.equal(c.s.prompt.id,id);
});
test('missing playback never approves a price, callback, recap or text',t=>{
  clock(t);
  const c=session(t);
  c.turn('Ceiling fan repair');
  for(let i=0;i<2;i++)t.mock.timers.tick(24000);
  assert.equal(c.snapshot().step,'HOLD');
  assert.equal(c.snapshot().paid,false);
  const b=session(t);
  assert.equal(b.turn('Repair a pool pump'),'RATES');
  assert.equal(b.turn('Yes'),'CONTACT');
  for(let i=0;i<2;i++)t.mock.timers.tick(16000);
  assert.equal(b.snapshot().step,'NO_CALLBACK');
  assert.equal(b.snapshot().callbackVerified,false);
  for(const confirm of [true,false]){
    const a=atName(t);
    for(const line of ['Sam','Monday','8 PM'])a.turn(line);
    if(confirm)a.turn('Yeah');
    t.mock.timers.tick(24000);
    assert.equal(a.snapshot().step,confirm?'NO_TEXTS':'HOLD');
    assert.equal(a.snapshot().testConsent,undefined);
  }
});
test('a retry never masks danger, cancellation, exceeded evidence limits or a stopped call',t=>{
  clock(t);
  for(const [reply,step] of [['The outlet is sparking','DANGER'],['Cancel','CANCELLED']]){
    const c=atName(t);
    c.turn('Morgan',{confidence:.7});
    assert.equal(c.turn(reply),step);
    t.mock.timers.tick(32000);
    assert.equal(c.snapshot().step,step);
    assert.equal(c.snapshot().testConsent,undefined);
  }
  const c=atName(t);
  c.s.events.length=470;
  t.mock.timers.tick(16000);
  assert.equal(c.snapshot().step,'HOLD');
  assert.equal(c.snapshot().testConsent,undefined);
});
test('a street retry respects abbreviations, partial numbers, changed numbers and explicit corrections',t=>{
  clock(t);
  for(const [first,second,expected] of [
    ['99 Cedar Street','99 Cedar St','99 Cedar St'],
    ['99','99 Cedar Street','99 Cedar Street'],
    ['Cedar Street','99 Cedar St','99 Cedar St'],
    ['99','89 Cedar Street','89 Cedar Street'],
    ['99 Cedar Street','89 Cedar Street','89 Cedar Street'],
    ['99 Cedar Street','Actually, 89 Cedar Street','89 Cedar Street']
  ]){
    const c=session(t);
    for(const line of ['Ceiling fan repair','Yes','Yes','Grimsby'])c.turn(line);
    assert.equal(c.turn(first,{confidence:.69}),'CLARIFY_FIELD');
    assert.equal(c.turn(second),'NAME',second);
    for(const line of ['Sam','Monday','8 PM'])c.turn(line);
    assert.equal(c.snapshot().step,'RECAP');
    assert.equal(c.turn('Yes'),'OFFER');
    const {note}=c.snapshot();
    assert.equal(note.details.streetAddress,expected,first+' then '+second);
    assert.equal(note.unverified.address,expected?undefined:'Unverified');
    assert.equal(note.city,'Grimsby');
    c.s.manager.stop();
  }
});

test('faster ordinary replies keep the entire pause window and wait on conflicting feeds',t=>{
  clock(t);
  const c=atName(t);
  assert.equal(c.turn('Pat',{wait:949}),'NAME');
  t.mock.timers.tick(1);
  assert.equal(c.snapshot().step,'WORKTIME');
  assert.equal(c.turn('Tuesday',{other:'Thursday',wait:950}),'WORKTIME');
  t.mock.timers.tick(250);
  assert.equal(c.snapshot().step,'CALLBACKTIME');
  const b=atName(t);
  assert.equal(b.turn('Pat',{wait:899}),'NAME');
  b.speech('user','started');
  t.mock.timers.tick(1450);
  assert.equal(b.snapshot().step,'NAME');
  b.speech('user','stopped');
  b.send('user',{type:'transcript',transcriptType:'final',transcript:'Taylor',confidence:.991,confidenceSource:'provider'});
  t.mock.timers.tick(1220);
  assert.equal(b.snapshot().step,'WORKTIME');
  b.turn('Next week');b.turn('4 PM');b.turn('Yep');
  assert.equal(b.snapshot().note.details.name,'Pat Taylor');
  assert.equal(b.snapshot().testConsent,undefined);
});

test('a trusted final keeps the callback preference through the V2.5 speech queue and receipt',t=>{
  clock(t);
  const c=atName(t);
  c.turn('My name is Alex Taylor Jones Lee.');
  c.turn('Sometime next week.');
  assert.equal(c.turn('6 PM today would be nice.',{confidence:.9970703}),'RECAP');
  assert.match(c.question(),/Requested callback, 6 PM today\./);
  assert.equal(c.turn('You got it.'),'OFFER');
  assert.equal(c.snapshot().testConsent,undefined);
  assert.equal(c.turn('Yeah. You may.'),'SMS_PENDING');
  const body=require('./grimsbyText24').callerReceipt(c.snapshot());
  assert.match(body,/Thanks for calling, Alex!/);
  assert.match(body,/Preferred callback: 6 PM today\n/);
});

test('the full V2.5 script orders all twelve steps across both price paths',async t=>{
  clock(t);
  const {sender}=require('./grimsbyText24');
  const install=require('./firstryAudio25.json').installation;
  const offer=require('./firstryAudio25.json').single;
  for(const [category,clip] of [['Repair',rates],['Maintenance',rates],['Installation',install]]){
    const c=session(t);
    const steps=['OPEN'];
    const turn=answer=>steps.push(c.turn(answer));
    turn(category);
    turn('A ceiling fan');
    assert.equal(c.s.prompt.content,clip.text);
    assert.equal(c.s.prompt.digest,clip.sha256);
    assert.doesNotMatch(c.s.prompt.content,/name/i);
    turn('Yes');
    assert.equal(c.snapshot().callbackVerified,false);
    for(const answer of ['Yes','Grimsby','42 Pine Street','Alex','Next week','6 PM today','Yes'])turn(answer);
    assert.equal(c.snapshot().testConsent,undefined);
    turn('Yes');
    assert.deepEqual(steps,['OPEN','OPEN','RATES','CONTACT','TOWN','STREETADDRESS',
      'NAME','WORKTIME','CALLBACKTIME','RECAP','OFFER','SMS_PENDING']);
    const s=c.s;
    s.done='socket-1005';s.id='fixture';
    const final={id:s.id,type:'vapi.websocketCall',status:'ended',endedReason:'assistant-ended-call-after-message-spoken',
      artifact:{messages:[{role:'bot',message:offer.text,endTime:100},{role:'user',message:'Yes',time:300}]}};
    const sid='AC'+'1'.repeat(32),bodies=[];
    const deliver=sender({sid,vapi:async()=>final,twilio:async(_,p)=>{
      bodies.push(p.Body);
      return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
    }},async()=>({From:'+19055550100',To:'+19055550101'}));
    const price=s.recordings.find(r=>r.step==='RATES');
    price.digest=clip===install?rates.sha256:install.sha256;
    assert.equal(await deliver({call:s}),'held');
    price.digest=clip.sha256;
    const contact=s.events.find(e=>e.kind==='evidence'&&e.step==='CONTACT');
    const actual=contact.id;
    contact.id=price.id;
    assert.equal(await deliver({call:s}),'held');
    contact.id=actual;
    assert.equal(await deliver({call:s}),'queued');
    assert.equal(bodies.length,1);
    assert.match(bodies[0],clip===install?/Free installation quote/:/Minimum service visit: \$500/);
    if(clip===install)assert.doesNotMatch(bodies[0],/Labour|\$/);
    c.s.manager.stop();
  }
});

test('a job clarification stays ahead of pricing and keeps all volunteered answers',t=>{
  clock(t);
  const c=session(t);
  assert.equal(c.turn("Hi, I'm Morgan and I need help with a ceiling fan."),'TASK');
  assert.equal(c.turn('Repaired at 42 Cedar Street in Grimsby next week. Call me back at 6 PM today.'),'RATES');
  assert.equal(c.turn('Yes'),'CONTACT');
  assert.equal(c.turn('Yes'),'RECAP');
  const recap=c.s.events.findLast(e=>e.kind==='order').text;
  assert.match(recap,/ceiling fan repair at 42 Cedar Street, Grimsby.*next week.*6 PM today/);
  assert.equal(c.turn('Yes'),'OFFER');
  assert.equal(c.snapshot().note.details.name,'Morgan');
  assert.equal(c.turn('No'),'NO_TEXTS');
  assert.equal(c.snapshot().testConsent,undefined);
});

test('the separate installation disclosure cannot be skipped, accepted by a name or used as callback approval',t=>{
  clock(t);
  const c=session(t);
  assert.equal(c.turn('Install a ceiling fan'),'RATES');
  assert.equal(c.turn('Alex',{confidence:.74}),'RATES');
  assert.equal(c.turn('Yes',{mutate:s=>s.audio.fill(0)}),'HOLD');
  const b=session(t);
  assert.equal(b.turn('Install a ceiling fan'),'RATES');
  assert.equal(b.turn('Yes'),'CONTACT');
  assert.equal(b.turn('No'),'NO_CALLBACK');
  assert.equal(b.snapshot().paid,false);
  assert.equal(b.snapshot().testConsent,undefined);
});

test('the V2.5 handoff is one spoken question with its own consent decision',t=>{
  clock(t);
  const offer=require('./firstryAudio25.json').single;
  assert.equal(offer.text,"I got the information. We're forwarding this message to the team. They'll get back to you. Can I send you a text confirmation?");
  for(const [reply,opts,expected] of [
    ['Yes. Give me.',{confidence:.72021484},'SMS_PENDING'],
    ['Yes. Give me.',{confidence:.70},'SMS_PENDING'],
    ['Please go right ahead.',{confidence:.70,originalTranscript:'Yeah.'},'SMS_PENDING'],
    ['Please go right ahead.',{confidence:.69},'NO_TEXTS'],
    ['Yes. Please use my other number.',{confidence:.99},'NO_TEXTS'],
    ['Yes. Give me.',{confidence:.699999},'NO_TEXTS'],
    ['Yes. Give me.',{confidence:null},'NO_TEXTS'],
    ['Yes.',{confidence:.69},'SMS_PENDING'],
    ['Yes.',{confidence:.70,other:'No.'},'NO_TEXTS'],
    ['Give me.',{confidence:.70},'NO_TEXTS'],
    ['No.',{confidence:.70},'NO_TEXTS'],
    ['Yes, but not now.',{confidence:.70},'NO_TEXTS'],
    ['Yes.',{confidence:.72},'SMS_PENDING'],
    ['Yes, please send me a text.',{confidence:.96},'SMS_PENDING'],
    ['No.',{confidence:1},'NO_TEXTS'],
    ['Yes, but do not text me.',{confidence:.99},'NO_TEXTS'],
    ['Yes.',{other:'No.'},'NO_TEXTS'],
    ['Yes.',{read:'Can I send you a text confirmation?'},'NO_TEXTS'],
    ['Yes.',{read:require('./firstryText24.json').text},'NO_TEXTS'],
    ['Yes.',{mutate:s=>s.audio.fill(0,s.end-64000)},'NO_TEXTS'],
    ['Yes.',{mutate:s=>s.events.push({kind:'interrupt'})},'NO_TEXTS']
  ]){
    const c=atName(t);
    for(const line of ['Alex','Tuesday','7 PM','Yeah.'])c.turn(line);
    assert.equal(c.snapshot().step,'OFFER');
    assert.equal(c.question(),offer.text);
    assert.equal(c.s.prompt.digest,offer.sha256);
    assert.equal(c.snapshot().testConsent,undefined);
    assert.equal(c.turn(reply,opts),expected,reply);
    assert.equal(!!c.snapshot().testConsent,expected==='SMS_PENDING');
    c.s.manager.stop();
  }
});

test('the earlier V2.4 offer retains its 75% SMS threshold',t=>{
  clock(t);
  for(const [confidence,expected] of [[.72,'NO_TEXTS'],[.75,'SMS_PENDING']]){
    const c=session(t,false);
    for(const line of ['Ceiling fan repair','Yes','Yes','Fort Erie','Alex','12 Maple Street','Tuesday','7 PM','Yes'])c.turn(line);
    assert.equal(c.snapshot().step,'OFFER');
    assert.equal(c.turn('Yes. Give me.',{confidence}),expected);
  }
});

test('carrier submission requires the entire offer even when the transcript splits sentences',async t=>{
  clock(t);
  const c=atName(t);
  for(const line of ['Alex','Tuesday','7 PM','Yes'])c.turn(line);
  c.turn('Yes. Give me.',{confidence:.70});
  const s=c.s;
  assert.equal(c.snapshot().step,'SMS_PENDING');
  s.done='socket-1005';s.id='synthetic';
  const {sender}=require('./grimsbyText24');
  const sid='AC'+'2'.repeat(32),bodies=[];
  const sentences=['I got the information.','We are forwarding this message to the team.',
    'They will get back to you.','Can I send you a text confirmation?'];
  const parts=sentences.map((message,i)=>({role:'bot',message,time:100+i*100,endTime:190+i*100}));
  const user={role:'user',message:'Yes. Give me.',time:500};
  const final={id:s.id,type:'vapi.websocketCall',status:'ended',endedReason:'assistant-ended-call-after-message-spoken',
    artifact:{messages:[]}};
  const deliver=sender({sid,vapi:async()=>final,twilio:async(_,p)=>{
    bodies.push(p.Body);
    return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
  }},async()=>({From:'+19055550100',To:'+19055550101'}));
  for(const invalid of [
    [parts.at(-1)],
    [{...parts[0],interrupted:true},...parts.slice(1)],
    [...parts.slice(0,-1),{...parts.at(-1),originalTranscript:'Can I contact someone else?'}],
    [...parts.slice(0,2),{...user,time:298},...parts.slice(2)],
    parts.map((row,i)=>i===3?{...row,message:'Can I send you two texts?'}:row)
  ]){
    final.artifact.messages=[...invalid,user];
    assert.equal(await deliver({call:s}),'held');
  }
  assert.equal(bodies.length,0);
  final.artifact.messages=[...parts,user];
  const ev=s.events.findLast(e=>e.kind==='evidence'&&e.step==='OFFER');
  assert.equal(ev.path,'confirmation-confidence');
  assert.equal(ev.confidence,.70);
  ev.confidence=.699999;
  assert.equal(await deliver({call:s}),'held');
  ev.confidence=.70;
  assert.equal(await deliver({call:s}),'queued');
  assert.equal(bodies.length,1);
  assert.doesNotMatch(bodies[0],/forwarding|they.ll get back/i);
});

test('V2.5 trusts a scored equipment answer and Yes/Yeah without replaying prices',t=>{
  clock(t);
  const c=session(t);
  assert.equal(c.turn('Repair.',{confidence:.83618164}),'OPEN');
  assert.equal(c.turn('Steel fan.',{confidence:.7161865,metadata:{llmConsumedTranscript:'Steeling fan.'}}),'OPEN');
  assert.equal(c.turn('Stealing fan.',{confidence:.80249023,metadata:{llmConsumedTranscript:'Ceiling fan.'}}),'RATES');
  assert.equal(c.turn('Yes.',{confidence:.78759766,metadata:{llmConsumedTranscript:'Yeah.'}}),'CONTACT');
  assert.equal(c.proof().path,'rates-confidence');
  assert.equal(c.proof().deferRates,false);
  assert.equal(c.s.recordings.filter(r=>r.step==='RATES').length,1);
  assert.equal(c.snapshot().callbackVerified,false);
  assert.equal(c.turn("Yes, that's my number.",{confidence:.81,metadata:{llmConsumedTranscript:'Yeah.'}}),'TOWN');
  for(const line of ['Grimsby','12 Maple Street','Alex','Next week','6 PM today'])c.turn(line);
  const recap=c.s.events.findLast(e=>e.kind==='order').text;
  assert.match(recap,/ceiling fan repair at 12 Maple Street, Grimsby/i);
  assert.equal(c.turn('Yes, it is.',{confidence:.78,originalTranscript:'Absolutely.'}),'OFFER');
  assert.equal(c.snapshot().paid,true);
  assert.equal(c.snapshot().testConsent,undefined);
  assert.equal(c.turn('Yes. Give me.',{confidence:.70,originalTranscript:'Yeah.'}),'SMS_PENDING');
});

test('V2.5 uses the score after each category even for equipment outside the vocabulary',t=>{
  clock(t);
  for(const category of ['Repair','Maintenance','Installation']){
    const c=session(t);
    c.turn(category);
    assert.equal(c.turn('A pottery kiln controller.',{confidence:.82}),'CONTACT');
    for(const line of ['Yes','Grimsby','12 Maple Street','Sam','Tomorrow','6 PM'])c.turn(line);
    assert.equal(c.snapshot().step,'RECAP');
    assert.match(c.s.events.findLast(e=>e.kind==='order').text,/pottery kiln controller/i);
    c.turn('Yes');
    assert.equal(c.snapshot().note.details.jobDescription,'A pottery kiln controller');
    assert.equal(c.snapshot().paid,false);
    c.s.manager.stop();
  }
  const c=session(t);
  c.turn('Repair');
  assert.equal(c.turn('A ceiling fan.',{confidence:.75001}),'RATES');
});

test('V2.5 scored rates respect polarity, playback, score provenance and the old lab boundary',t=>{
  clock(t);
  for(const [line,opts,expected] of [
    ['Yeah.',{other:'Yes.',confidence:.75001},'CONTACT'],
    ['Those rates work for me.',{confidence:.82,confidenceSource:'derived'},'CONTACT'],
    ['Absolutely, please proceed.',{originalTranscript:'Yes.'},'CONTACT'],
    ['Yes.',{originalTranscript:'Yeah.',confidence:.75},'RATES'],
    ['Yes.',{originalTranscript:'Yeah.',confidenceSource:'untrusted'},'RATES'],
    ['Yes.',{other:'Yeah.',confidence:1.02},'RATES'],
    ['Yes.',{metadata:{llmConsumedTranscript:'No.'}},'RATES_DECLINED'],
    ['Yes.',{other:'Maybe.'},'RATES'],
    ['Yes.',{originalTranscript:'Yeah?'},'RATES'],
    ['Yes, but only if it costs less.',{},'RATES'],
    ['Yes.',{other:'Yeah.',mutate:s=>s.audio.fill(0)},'RATES'],
    ['No.',{confidence:1},'RATES_DECLINED']
  ]){
    const c=session(t);
    c.turn('Ceiling fan repair');
    assert.equal(c.turn(line,opts),expected,line+' '+JSON.stringify(opts));
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.snapshot().callbackVerified,false);
    assert.equal(c.snapshot().testConsent,undefined);
    c.s.manager.stop();
  }
  const legacy=session(t,false);
  legacy.turn('Ceiling fan repair');
  assert.equal(legacy.turn('Yes',{metadata:{llmConsumedTranscript:'Yeah'}}),'RATES');
});

test('a scored answer outside approval wording advances without granting a price or SMS',async t=>{
  clock(t);
  for(const [job,reply] of [['Repair the fan','I hear you.'],['Install a fan','Alex']]){
    const c=session(t);
    assert.equal(c.turn(job),'RATES');
    assert.equal(c.turn(reply,{confidence:.85}),'CONTACT');
    const price=c.proof();
    assert.equal(price.deferRates,true);
    for(const line of ['Yes','Grimsby','12 Maple Street','Alex','Tuesday','6 PM','Yes'])c.turn(line);
    assert.equal(c.snapshot().step,'OFFER');
    assert.equal(c.snapshot().testConsent,undefined);
    assert.equal(c.snapshot().note.unverified.pricing,'Unverified');
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.turn('Please go right ahead.',{confidence:.70}),'SMS_PENDING');
    const {unpriced,approval25,free,deferredRates}=c.snapshot().testConsent;
    assert.ok(unpriced&&!free&&!approval25&&deferredRates===price.id);
    const s=c.s;
    s.done='socket-1005';s.id='synthetic';
    const {sender}=require('./grimsbyText24');
    const sid='AC'+'2'.repeat(32),bodies=[];
    const final={id:s.id,type:'vapi.websocketCall',status:'ended',endedReason:'assistant-ended-call-after-message-spoken',
      artifact:{messages:[{role:'bot',message:require('./firstryAudio25.json').single.text,endTime:400},
        {role:'user',message:'Please go right ahead.',metadata:{llmConsumedTranscript:'Yes.'},time:500}]}};
    const deliver=sender({sid,vapi:async()=>final,twilio:async(_,p)=>{
      bodies.push(p.Body);
      return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
    }},async()=>({From:'+19055550100',To:'+19055550101'}));
    price.confidence=.4;
    assert.equal(await deliver({call:s}),'held');
    price.confidence=.85;
    assert.equal(await deliver({call:s}),'queued');
    assert.equal(bodies.length,1);
    assert.doesNotMatch(bodies[0],/Pricing:|quote|\$|hourly/i);
    c.s.manager.stop();
  }
});

test('a low scoring device can suggest one item, never approve the rate or the number',t=>{
  clock(t);
  const {equipmentSuggestion}=require('./firstryRetry25');
  assert.equal(equipmentSuggestion('A steering pad.'),'ceiling fan');
  assert.equal(equipmentSuggestion('bathroom van'),'bathroom fan');
  assert.equal(equipmentSuggestion('surge protecter'),'surge protector');
  for(const raw of ['a steering wheel','my desk chair','no steering pad','ceiling fan','a steering pad?'])
    assert.equal(equipmentSuggestion(raw),undefined);
  for(const [answer,options,next] of [
    ['Yes.',{confidence:.93},'RATES'],
    ['Yeah.',{confidence:.84,originalTranscript:'Yes.'},'RATES'],
    ['A pool pump.',{},'RATES'],
    ["No, it's a pool pump.",{},'RATES'],
    ['Yes, the ceiling fan.',{},'RATES'],
    ['No, the ceiling fan.',{},'CONTACT'],
    ['Yes.',{read:'Did you mean the light fixture?'},'RATES'],
    ['Yes.',{read:null},'RATES'],
    ['Yes.',{confidence:.75},'CONTACT'],
    ['Yes.',{other:'No.'},'CONTACT'],
    ['No.',{},'CONTACT'],
    ['Yes, but wait.',{},'CONTACT'],
    ['Yes, there are sparks.',{},'DANGER']
  ]){
    const c=session(t);
    c.turn('A repair, please.',{confidence:.93774414});
    assert.equal(c.turn('A steering pad.',{confidence:.70996094}),'OPEN');
    assert.equal(c.s.events.findLast(e=>e.kind==='order').text,'Did you mean the ceiling fan?');
    assert.equal(c.turn(answer,options),next,JSON.stringify({answer,options}));
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.snapshot().callbackVerified,false);
    assert.equal(c.snapshot().testConsent,undefined);
    if(next==='RATES'){
      assert.equal(c.turn('Yes',{confidence:.79}),'CONTACT');
      assert.match(c.s.events.findLast(e=>e.kind==='order').text,answer.includes('pool')?/pool pump/:/ceiling fan/);
      assert.equal(c.s.recordings.length,1);
    }
    c.s.manager.stop();
  }
});

test('a disputed device leaves the repair category, one town and tentative preference intact',async t=>{
  clock(t);
  const c=session(t),q=()=>c.s.events.findLast(e=>e.kind==='order').text;
  c.turn('A repair, please.',{confidence:.93774414});
  c.turn('A steering pad.',{confidence:.70996094});
  assert.equal(c.turn('A cherry pan.',{confidence:.90722656,metadata:{llmConsumedTranscript:'A steering pan.'}}),'CONTACT');
  assert.equal(c.s.recordings.length,0);
  c.turn('Yes.');
  c.turn('Beanville.',{confidence:.75286865,metadata:{llmConsumedTranscript:'Bean.'}});
  assert.equal(c.snapshot().step,'STREETADDRESS');
  assert.match(q(),/Beamsville/);
  c.turn('12 Cedar Street');
  c.turn('Alex');
  c.turn('Maybe tomorrow.',{confidence:.8798828});
  assert.equal(c.turn('9 PM would be good tonight.'),'RECAP');
  assert.match(q(),/A cherry pan at 12 Cedar Street, Beamsville\. Preferred start, Maybe tomorrow\./);
  assert.doesNotMatch(q(),/steering|ceiling fan/i);
  const heard=q().replace('A cherry pan','Achiri Pan');
  assert.equal(c.turn('Yeah. You got it.',{confidence:.9970703,metadata:{llmConsumedTranscript:'Yeah. Yeah.'},read:heard}),'OFFER');
  const proof=c.proof();
  assert.equal(proof.path,'recap-confidence');
  assert.equal(proof.played,null);
  assert.equal(c.s.events.filter(e=>e.kind==='order'&&e.step==='RECAP').length,1);
  assert.equal(c.snapshot().recapped,true);
  assert.equal(c.snapshot().testConsent,undefined);
  assert.equal(c.snapshot().note.details.jobDescription,'A cherry pan');
  assert.equal(c.snapshot().note.details.callerWords.equipment,'A cherry pan.');
  assert.equal(c.snapshot().note.work,undefined);
  assert.equal(c.turn('Yes. You may.',{confidence:.888916}),'SMS_PENDING');
  const {s}=c;
  s.done='socket-1005';s.id='synthetic';
  const {sender}=require('./grimsbyText24');
  const sid='AC'+'1'.repeat(32),bodies=[];
  const final={id:s.id,type:'vapi.websocketCall',status:'ended',endedReason:'assistant-ended-call-after-message-spoken',
    artifact:{messages:[{role:'bot',message:require('./firstryAudio25.json').single.text,endTime:100},
      {role:'user',message:'Yes. You may.',time:300}]}};
  const deliver=sender({sid,vapi:async()=>final,twilio:async(_,p)=>{
    bodies.push(p.Body);
    return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
  }},async()=>({From:'+19055550100',To:'+19055550101'}));
  proof.confidenceSource='untrusted';
  assert.equal(await deliver({call:s}),'held');
  proof.confidenceSource='provider';
  proof.confidence=.75;
  assert.equal(await deliver({call:s}),'held');
  proof.confidence=.9970703;
  const request={call:s};
  assert.equal(await deliver(request),'queued');
  assert.equal(await deliver(request),'duplicate');
  assert.equal(bodies.length,1);
  assert.match(bodies[0],/Job type: Repair\nJob: A cherry pan\nLocation: 12 Cedar Street, Beamsville\nPreferred start date: Maybe tomorrow/);
  assert.doesNotMatch(bodies[0],/steering|ceiling fan|Pricing:|\$/i);
});

test('recap playback, timing and alternate text cannot veto the scored answer or grant text consent',t=>{
  clock(t);
  for(const [reply,options,expected] of [
    ['Yes',{confidence:.75},'RECAP'],['Yes',{confidenceSource:'untrusted'},'RECAP'],
    ['No',{},'OFFER'],['Yes',{other:'No'},'OFFER'],['Yes?',{},'OFFER'],
    ['Yes',{originalTranscript:'Not correct'},'OFFER'],
    ['Yes',{mutate:s=>s.voiced+=1500},'OFFER'],
    ['Yes',{confidence:.75001},'OFFER']
  ]){
    const c=atName(t);
    for(const line of ['Alex','Tomorrow','6 PM'])c.turn(line);
    assert.equal(c.snapshot().step,'RECAP');
    const read=c.question().replace('Tomorrow','Friday');
    assert.equal(c.turn(reply,{...options,read}),expected,JSON.stringify({reply,options}));
    assert.equal(c.snapshot().recapped,expected==='OFFER'&&reply==='Yes');
    assert.equal(c.snapshot().testConsent,undefined);
    if(expected==='OFFER'){
      assert.equal(c.snapshot().note.details.workTime,'Tomorrow');
      assert.equal(c.turn('No.'),'NO_TEXTS');
    }
    c.s.manager.stop();
  }
});

test('trusted V2.5 fields bypass competing words, timing, readback and format checks together',t=>{
  clock(t);
  const c=session(t),input=(answer,other)=>c.turn(answer,{read:null,confidence:.75001,other,
    mutate:s=>{s.voiced=0;}});
  assert.equal(input('Repair','Maintenance'),'OPEN');
  assert.equal(input('A pool pump','An outlet'),'RATES');
  assert.equal(c.snapshot().paid,false);
  assert.equal(c.turn('Yes'),'CONTACT');
  assert.equal(c.turn('Yes'),'TOWN');
  assert.equal(input('Beanville','Grimsby'),'STREETADDRESS');
  assert.equal(input('The blue cottage beside the park','2 West Street'),'NAME');
  assert.equal(input('Taylor Morgan Lee Jackson Reed','Jordan'),'WORKTIME');
  assert.equal(input('I think next month or possibly June','Sunday'),'CALLBACKTIME');
  assert.equal(input('6 PM today would be nice','Morning'),'RECAP');
  assert.equal(input('Yeah. You got it.','Maybe'),'OFFER');
  const state=c.snapshot();
  assert.equal(state.testConsent,undefined);
  assert.equal(state.note.city,'Beamsville');
  assert.equal(state.note.work,'pool pump repair');
  assert.equal(state.note.details.streetAddress,'The blue cottage beside the park');
  assert.equal(state.note.details.name,'Taylor Morgan Lee Jackson Reed');
  assert.equal(state.note.details.workTime,'I think next month or possibly June');
  assert.equal(state.note.details.callbackTime,'6 PM today');
  assert.equal(state.note.details.callerWords.callbackTime,'6 PM today would be nice');
  assert.equal(state.note.details.callerWords.recap,'Yeah. You got it.');
  assert.equal(state.paid,false);
  assert.equal(c.turn('Yes',{confidence:1,read:null}),'NO_TEXTS');
  assert.equal(c.snapshot().testConsent,undefined);
});

test('a single qualifying source is enough for intake, and neither the score nor a recap overrides withdrawal',t=>{
  clock(t);
  const c=atName(t);
  c.send('user',{type:'transcript',transcriptType:'final',transcript:'Alex Morgan',
    confidence:.99,confidenceSource:'provider'},'socket');
  t.mock.timers.tick(1220);
  assert.equal(c.snapshot().step,'WORKTIME');
  c.turn('Tuesday');c.turn('Morning');
  assert.equal(c.turn('Yes',{other:'No texts',confidence:.999}),'NO_TEXTS');
  assert.equal(c.snapshot().testConsent,undefined);
  const hazard=atName(t);
  assert.equal(hazard.turn('Robin',{confidence:1,other:'The wiring is sparking'}),'DANGER');
  assert.equal(hazard.snapshot().testConsent,undefined);
});

test('a trusted reply can settle a pending equipment question without a matching self-transcript',t=>{
  clock(t);
  const c=session(t);
  assert.equal(c.turn('I need my full pump hooked up'),'TASK');
  assert.match(c.s.events.findLast(e=>e.kind==='order').text,/Is it a pool pump/);
  assert.equal(c.turn('Yes',{confidence:.75001,read:null,other:'Yeah'}),'TASK');
  assert.match(c.s.events.findLast(e=>e.kind==='order').text,/pool pump.*installed, repaired or checked/);
  assert.equal(c.turn('Repair'),'RATES');
  assert.equal(c.snapshot().paid,false);
  assert.equal(c.snapshot().callbackVerified,false);
  assert.equal(c.snapshot().testConsent,undefined);
  c.s.manager.stop();
});

test('V2.6 opening sound-alike and unclear fans get one focused question, never an inferred price',t=>{
  clock(t);
  for(const reply of ['Ceiling ones.',null,'There are sparks.']){
    const c=session(t,true,true);
    const prompt=()=>c.s.events.findLast(e=>e.kind==='order').text;
    assert.equal(c.turn('Insulation.',{confidence:.9584961}),'OPEN');
    assert.equal(prompt(),'Great! What would you like installed?');
    assert.equal(c.turn('I need I need to fans, though.',{confidence:.5786133,confidenceSource:'derived'}),'OPEN');
    assert.equal(prompt(),'What kind of fans would you like installed?');
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.snapshot().testConsent,undefined);
    if(!reply){
      t.mock.timers.tick(16000);
      assert.equal(c.snapshot().step,'CONTACT');
      assert.equal(c.s.recordings.length,0);
    }else if(reply.includes('sparks'))assert.equal(c.turn(reply),'DANGER');
    else{
      assert.equal(c.turn(reply),'RATES');
      assert.equal(c.s.prompt.content,require('./firstryAudio25.json').installation.text);
      assert.equal(c.turn('No.'),'RATES_DECLINED');
    }
    assert.equal(c.snapshot().testConsent,undefined);
  }
});

test('V2.6 trusted sound-alikes apply to the intended slot through correction and receipt',t=>{
  clock(t);
  for(const [opening,kind] of [['Repair','repair'],['Installation','installation'],['Maintenance','service visit']]){
    const c=session(t,true,true);
    assert.equal(c.turn(opening),'OPEN');
    assert.equal(c.turn('Feeling fan.',{confidence:.7788086}),'RATES');
    assert.equal(c.s.prompt.content,kind==='installation'?require('./firstryAudio25.json').installation.text:rates.text);
    for(const answer of ['Yes','Yes','Smithville','42 Pine rode','Spelled jay ay why','Next weak','For PM today'])c.turn(answer);
    assert.equal(c.snapshot().step,'RECAP');
    const recap=()=>c.s.events.findLast(e=>e.kind==='order').text;
    assert.ok(recap().includes('ceiling fan '+kind));
    assert.match(recap(),/four PM today/i);
    assert.equal(c.turn('Change my callback time to ate PM.'),'RECAP');
    assert.match(recap(),/eight PM/i);
    assert.equal(c.turn('Yes, it is.'),'OFFER');
    assert.equal(c.snapshot().testConsent,undefined);
    assert.equal(c.turn('Yes, please.'),'SMS_PENDING');
    const state=c.snapshot(),{details}=state.note;
    assert.equal(state.paid,false);
    assert.equal(details.callerWords.equipment,'Feeling fan.');
    assert.equal(details.callerWords.streetAddress,'42 Pine rode');
    assert.equal(details.name,'Jay');
    assert.equal(details.workTime,'Next week');
    const body=require('./grimsbyText24').callerReceipt(state);
    assert.match(body,/ceiling fan/i);
    assert.match(body,/42 Pine Road, Smithville/);
    assert.doesNotMatch(body,/Scheduling:|No visit or callback|\$[0-9]|Feeling/i);
  }
});

test('V2.6 requires a trusted ordinary final above 75 percent and keeps disputed originals',t=>{
  clock(t);
  for(const [score,source] of [[.75,'provider'],[.9,'untrusted'],[.2,'derived']]){
    const c=session(t,true,true);
    c.turn('Insulation.',{confidence:score,confidenceSource:source});
    assert.doesNotMatch(c.s.events.findLast(e=>e.kind==='order').text,/like installed/);
  }
  const alt=session(t,true,true);
  alt.turn('Insulation.',{other:'Repair.'});
  assert.doesNotMatch(alt.s.events.findLast(e=>e.kind==='order').text,/like installed/);
  const correction=session(t,true,true);
  assert.equal(correction.turn('Ceiling fan.'),'TASK');
  assert.equal(correction.turn('Insulation.',{confidence:.75001}),'RATES');
  assert.equal(correction.s.prompt.content,require('./firstryAudio25.json').installation.text);
  const legacy=session(t);
  assert.equal(legacy.turn('Insulation.'),'TASK');
});

test('V2.6 hints never confirm pricing, a callback number or text permission',t=>{
  clock(t);
  for(const stop of ['RATES','CONTACT','OFFER']){
    const c=session(t,true,true);
    for(const answer of ['Repair','Sealing fan','Yes','Yes','Grimsby','42 Pine Street','Alex','Tomorrow','6 PM','Yes']){
      if(c.turn(answer)===stop)break;
    }
    assert.equal(c.snapshot().step,stop);
    c.turn('Yes, please.',{confidence:1,other:'No.'});
    assert.equal(c.snapshot().testConsent,undefined);
    if(stop==='RATES')assert.notEqual(c.snapshot().step,'CONTACT');
    if(stop==='CONTACT')assert.equal(c.snapshot().callbackVerified,false);
  }
  const c=session(t,true,true);
  c.turn('Repair');
  c.send('user',{type:'transcript',transcriptType:'partial',transcript:'Sparks from the wiring'});
  assert.equal(c.snapshot().step,'DANGER');
});

test('V2.6 a phonetic Niagara match cannot establish service eligibility',t=>{
  clock(t);
  const c=session(t,true,true);
  for(const answer of ['Repair','Feeling fan','Yes','Yes','Grims bee','42 Birch Street','Alex','Tomorrow','6 PM','Yes'])c.turn(answer);
  const state=c.snapshot();
  assert.equal(state.step,'OFFER');
  assert.equal(state.note.city,'Grimsby');
  assert.equal(state.note.coverageDisputed,true);
  assert.equal(state.paid,false);
  assert.equal(c.turn('No.'),'NO_TEXTS');
  assert.equal(c.snapshot().testConsent,undefined);
});

test('V2.6 keeps a counted job through one type question, the quote, recap and simulated SMS',async t=>{
  clock(t);
  const c=session(t,true,true),{s}=c;
  const prompt=()=>s.events.findLast(e=>e.kind==='order').text;
  assert.equal(c.turn('Insulation.',{confidence:.9584961}),'OPEN');
  assert.equal(c.turn('I need two fans installed.',{confidence:.99}),'OPEN');
  assert.equal(prompt(),'What kind of fans would you like installed?');
  assert.equal(s.recordings.length,0);
  assert.equal(c.turn('The ceiling ones.',{confidence:.99}),'RATES');
  assert.equal(s.prompt.content,require('./firstryAudio25.json').installation.text);
  assert.equal(c.snapshot().testConsent,undefined);
  assert.equal(c.turn('Yes.'),'CONTACT');
  assert.match(prompt(),/2 ceiling fans for installation/);
  assert.equal(c.turn('Yes.',{read:prompt().replace('2 ceiling','two ceiling')}),'TOWN');
  assert.equal(c.turn('What job did I ask for?'),'TOWN');
  assert.match(prompt(),/2 ceiling fans for installation/);
  for(const a of ['Grimsby','42 Pine Road','Alex','Next week','6 PM today'])c.turn(a);
  assert.equal(c.snapshot().step,'RECAP');
  assert.match(prompt(),/2 ceiling fans for installation at 42 Pine Road, Grimsby/);
  assert.equal(c.turn('Yes, it is.'),'OFFER');
  const state=c.snapshot();
  assert.equal(state.testConsent,undefined);
  assert.equal(state.note.details.quantity,2);
  assert.equal(state.note.details.callerWords.equipment,'I need two fans installed.');
  assert.equal(state.note.details.callerWords.equipmentType,'The ceiling ones.');
  assert.equal(c.turn('Yes, please.'),'SMS_PENDING');
  s.done='socket-1005';s.id='synthetic';
  const sid='AC'+'1'.repeat(32),messages=[];
  const final={id:s.id,type:'vapi.websocketCall',status:'ended',endedReason:'assistant-ended-call-after-message-spoken',
    artifact:{messages:[{role:'bot',message:require('./firstryAudio25.json').single.text,endTime:100},
      {role:'user',message:'Yes, please.',time:300}]}};
  const deliver=require('./grimsbyText24').sender({sid,vapi:async()=>final,twilio:async(_,p)=>{
    messages.push(p.Body);
    return {account_sid:sid,from:p.From,to:p.To,sid:'SM'+'1'.repeat(32),status:'queued'};
  }},async()=>({From:'+19055550100',To:'+19055550101'}));
  const request={call:s};
  assert.equal(await deliver(request),'queued');
  assert.equal(await deliver(request),'duplicate');
  assert.equal(messages.length,1);
  assert.match(messages[0],/Job type: New installation\nJob: 2 ceiling fans for installation\n/);
  assert.match(messages[0],/Pricing: Free installation quote/);
  assert.doesNotMatch(messages[0],/Scheduling:|No visit or callback|\$[0-9]/);
});

test('V2.6 asks only for a missing type, preserves explicit corrections and keeps the selected rate',t=>{
  clock(t);
  for(const [answers,work,questions,install] of [
    [['Installation','Two fans','Ceiling, please.'],'2 ceiling fans for installation',1,true],
    [['Installation','I need to install two ceiling fans.'],'2 ceiling fans for installation',0,true],
    [['Install 2 ceiling fans in Grimsby.'],'2 ceiling fans for installation',0,true],
    [['Two fans','Installation','The ceiling type.'],'2 ceiling fans for installation',1,true],
    [['Repair','Two fans','Ceiling fan.'],'2 ceiling fans for repair',1,false],
    [['Repair',"Two fans don't work.",'Ceiling.'],'2 ceiling fans for repair',1,false],
    [['Repair','My two ceiling fans are not working.'],'2 ceiling fans for repair',0,false],
    [['Maintenance','3 pumps','The sump ones.'],'3 sump pumps for a service visit',1,false],
    [['Install two fans','Actually three exhaust fans.'],'3 exhaust fans for installation',1,true],
    [['Installation','Two fans','A pool pump.'],'pool pump installation',1,true]
  ]){
    const c=session(t,true,true);
    for(const answer of answers)c.turn(answer,{confidence:.75001});
    assert.equal(c.snapshot().step,'RATES',answers.join(' / '));
    assert.equal(c.s.events.filter(e=>e.kind==='order'&&e.text.startsWith('What kind of')).length,questions);
    assert.equal(c.s.prompt.content,install?require('./firstryAudio25.json').installation.text:rates.text);
    assert.equal(c.turn('Yes.'),'CONTACT');
    assert.ok(c.s.events.findLast(e=>e.kind==='order').text.includes(work));
    assert.equal(c.snapshot().testConsent,undefined);
    c.s.manager.stop();
  }
  const legacy=session(t);
  legacy.turn('Installation');
  assert.equal(legacy.turn('Two fans.'),'RATES');
});

test('V2.6 never turns a failed type reply, price refusal or SMS refusal into permission',t=>{
  clock(t);
  for(const answer of [null,'I am not sure.','The kitchen kind.','No.','Ceiling?','Ceiling.']){
    const c=session(t,true,true);
    c.turn('Installation');
    assert.equal(c.turn('Two fans.'),'OPEN');
    if(answer===null)t.mock.timers.tick(15000);
    else c.turn(answer,{confidence:answer==='Ceiling.' ? .75 : .99});
    assert.equal(c.snapshot().step,'CONTACT',answer);
    assert.equal(c.s.recordings.length,0);
    for(const a of ['Yes','Grimsby','42 Pine Road','Alex','Tomorrow','6 PM'])c.turn(a);
    assert.match(c.s.events.findLast(e=>e.kind==='order').text,/^2 fans at/);
    assert.equal(c.turn('Yes.'),'OFFER');
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.turn('No.'),'NO_TEXTS');
    assert.equal(c.snapshot().testConsent,undefined);
    c.s.manager.stop();
  }
  for(const answer of ['Sparks from the fans.','The ceiling ones.']){
    const c=session(t,true,true);
    c.turn('Repair');c.turn('Two fans.');
    if(answer.startsWith('Sparks'))assert.equal(c.turn(answer),'DANGER');
    else{
      assert.equal(c.turn(answer),'RATES');
      assert.equal(c.turn('No.'),'RATES_DECLINED');
    }
    assert.equal(c.snapshot().testConsent,undefined);
    c.s.manager.stop();
  }
});

test('V2.6 compares type answers in context and verifies the actual callback question',t=>{
  clock(t);
  for(const other of ['Ceiling fans.','Exhaust fans.','Sealing fans.','No.']){
    const c=session(t,true,true);
    c.turn('Installation');
    c.turn('Two fans.');
    c.turn('The ceiling ones.',{other});
    if(other==='Ceiling fans.'){
      assert.equal(c.snapshot().step,'RATES');
      c.turn('Yes.');
      const contact=c.s.events.findLast(e=>e.kind==='order').text;
      assert.equal(c.turn('Yes.',{read:contact.replace('2 ceiling','three ceiling')}),'CONTACT');
      assert.equal(c.snapshot().callbackVerified,false);
    }else{
      assert.equal(c.snapshot().step,'CONTACT');
      assert.equal(c.s.recordings.length,0);
    }
    assert.equal(c.snapshot().testConsent,undefined);
    c.s.manager.stop();
  }
});

test('V2.6 scores the words independently from the need for a fan type',t=>{
  clock(t);
  for(const [answer,confidence,count] of [['Two fans.',.75,false],['Two fans.',.75001,true],
    ['I need I need to fans, though.',.5786133,false],['I need to fans.',.99,false]]){
    const c=session(t,true,true);
    c.turn('Insulation.',{confidence:.9584961});
    assert.equal(c.turn(answer,{confidence,confidenceSource:'derived'}),'OPEN');
    assert.equal(c.s.events.findLast(e=>e.kind==='order').text,'What kind of fans would you like installed?');
    assert.equal(c.turn('Ceiling, please.'),'RATES');
    assert.equal(c.turn('Yes.'),'CONTACT');
    const ack=c.s.events.findLast(e=>e.kind==='order').text;
    assert.ok(ack.includes('ceiling fans'));
    assert.equal(ack.includes('2 ceiling fans'),count);
    c.s.manager.stop();
  }
  for(const other of ['2 fans.','3 fans.']){
    const c=session(t,true,true);
    c.turn('Installation');
    c.turn('Two fans.',{other});
    c.turn('The ceiling ones.');
    assert.equal(c.turn('Yes.'),'CONTACT');
    const ack=c.s.events.findLast(e=>e.kind==='order').text;
    assert.equal(ack.includes('2 ceiling fans'),other==='2 fans.');
    assert.doesNotMatch(ack,/3 ceiling fans/);
    c.s.manager.stop();
  }
});

test('V2.6 routes duplicated payment fragments and closing time questions without skipping a field',t=>{
  clock(t);
  const c=session(t,true,true,true);
  const prompt=()=>c.s.events.findLast(e=>e.kind==='order').text;
  c.turn('With cash.',{confidence:.7524414,wait:20});
  c.send('user',{type:'transcript',transcriptType:'final',transcript:'With cash.',confidence:.6501465,confidenceSource:'provider'});
  t.mock.timers.tick(1220);
  assert.equal(c.snapshot().step,'TASK');
  assert.match(prompt(),/website for payment options.*new installation/);
  assert.deepEqual(c.snapshot().draft,{});
  assert.equal(c.turn('Maintenance.'),'RATES');
  assert.equal(c.turn('Yes.'),'NAME');
  assert.equal(c.turn('Sam.'),'CONTACT');
  const before=c.snapshot().draft;
  assert.equal(c.turn('What time do you guys close at?',{confidence:.99902344}),'CONTACT');
  assert.equal(prompt(),"Please check our website for our current hours. What is the best mobile number for the callback?");
  assert.deepEqual(c.snapshot().draft,before);
  assert.equal(c.turn('Use this number.'),'LOCATION');
  assert.equal(c.snapshot().draft.phone,'caller');
  assert.equal(c.turn('Is this call recorded?'),'LOCATION');
  assert.equal(prompt(),'Yes, this call is recorded. What is the service address?');
  assert.equal(c.turn('12 Maple Street in Fonthill.'),'TECHNICIAN');
  assert.equal(c.turn('What are your hours?'),'TECHNICIAN');
  assert.equal(c.s.submitted,undefined);
  assert.equal(c.turn('A ceiling fan. Next week. Call me after six PM.'),'OFFER');
  assert.equal(c.snapshot().draft.workTime,'Next week');
  assert.equal(c.snapshot().draft.callbackTime,'after six PM');
  assert.equal(c.turn('Yes. What is in the text?'),'OFFER');
  assert.equal(c.s.prompt.answering,true);
  assert.equal(c.s.pendingText,undefined);
  c.speech('assistant','started');t.mock.timers.tick(1000);
  c.speech('assistant','stopped');t.mock.timers.tick(400);
  assert.ok(c.s.prompt.digest);
  assert.equal(c.turn('No thanks.'),'NO_TEXTS');
  assert.equal(c.s.pendingText,undefined);
  assert.deepEqual(c.snapshot().stages,[1,2,3,4,5,6,7,8,9]);
});
test('V2.6 never counts speech during a text explanation as agreement',t=>{
  clock(t);
  const c=session(t,true,true,true);
  assert.equal(c.turn('Repair the lights.'),'RATES');
  assert.equal(c.turn('Yes.'),'NAME');
  assert.equal(c.turn('Sam.'),'CONTACT');
  assert.equal(c.turn('Use this number.'),'LOCATION');
  assert.equal(c.turn('12 Maple Street in Fonthill.'),'TECHNICIAN');
  assert.equal(c.turn('Tomorrow. Call me after 6 PM.'),'OFFER');
  assert.equal(c.turn('What is in the text?'),'OFFER');
  assert.equal(c.s.prompt.answering,true);
  c.speech('assistant','started');t.mock.timers.tick(250);
  c.speech('user','started');
  c.send('user',{type:'transcript',transcriptType:'final',transcript:'Yes.',confidence:1,confidenceSource:'provider'});
  t.mock.timers.tick(18000);
  assert.equal(c.snapshot().step,'NO_TEXTS');
  assert.equal(c.s.pendingText,undefined);
  assert.equal(c.s.recordings.filter(x=>x.step==='OFFER').length,1);
});
test('V2.6 a competing refusal takes priority over replaying a text offer',t=>{
  clock(t);
  const c=session(t,true,true,true);
  assert.equal(c.turn('Repair the lights. My name is Kim. Use this number. My address is 12 Maple Street in Fonthill. My start date is tomorrow. My callback time is after 6 PM. Tell the technician to use the rear door.'),'RATES');
  assert.equal(c.turn('Yes.'),'OFFER');
  assert.equal(c.turn('What is in the message?',{other:'No.'}),'NO_TEXTS');
  assert.equal(c.s.pendingText,undefined);
  assert.equal(c.s.recordings.filter(r=>r.step==='OFFER').length,1);
});
