'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {matchesWave}=require('./firstryWave22');
const {reading,reference,independent,fixedLibrary}=require('./firstryFixed22');
const {corroborates}=require('./firstryPromptProof');
const {reviewClip,needsRecording}=require('./firstryCallerAudio');
const {speechTurns}=require('./firstryPrompts');
const {observe}=require('./labStream');
const {quote}=require('./firstryRates');
const {ask}=require('./firstryPlayback');
const {clarifyAsk}=require('./firstry');
const host='https://example.onrender.com';
const catalog=require('./firstryAudio22/manifest.json');
const wav=file=>readFileSync(require.resolve('./firstryAudio22/'+file));
const pcm=entry=>wav(entry.file).subarray(44);
const digest=data=>createHash('sha256').update(data).digest('hex');
const offer=catalog.find(e=>e.step==='OFFER');
const price=catalog.find(e=>e.step==='RATES');
const message=content=>({type:'request-complete',role:'assistant',endCallAfterSpokenEnabled:false,content});

test('only a signed, ordered V2.2 pilot can use the exact fixed prompt library',()=>{
  const {create}=require('./firstryLab');
  const config={host,ordered:true,firstryHybrid:true,memory22:true,variants:3,recordedPrompts:true};
  assert.throws(()=>create(config,host,()=>assert.fail()));
  assert.equal(create({...config,recordedPrompts:undefined},host,()=>assert.fail()).prompts,null);
  assert.throws(()=>fixedLibrary(host+'/elsewhere'));
  const run=fixedLibrary(host);
  assert.equal(catalog.length,8);
  for(const {step,text,sha256} of catalog){
    const obj={result:step,message:message(text)};
    const issued=run.issue(obj);
    assert.deepEqual(issued,{step,content:text,digest:sha256});
    assert(Object.isFrozen(issued));
    const url=new URL(obj.message.content);
    assert.equal(url.origin,host);
    assert.equal(obj.message.endCallAfterSpokenEnabled,false);
    const sink={writeHead(code,h){assert.equal(code,200);assert.equal(h['Content-Type'],'audio/wav');},
      end(body){assert.equal(digest(body),sha256);}};
    assert.equal(run.serve(url.pathname,sink,false),true);
    assert.equal(run.serve(url.pathname+'?other',sink,false),false);
    assert.equal(fixedLibrary(host).serve(url.pathname,sink,false),false);
  }
  assert(run.stats().every(x=>x.gets===1));
  for(const step of ['DANGER','RECAP','DONE','NO_TEXTS','PREVIEWS']){
    const obj={result:step,message:message(ask)};
    assert.equal(run.issue(obj),undefined);assert.equal(obj.message.content,ask);
  }
  for(const m of [message('Can I send one text?'),message(host+'/attack.wav'),
    {...message(ask),role:'user'},{...message(ask),endCallAfterSpokenEnabled:true}]){
    assert.throws(()=>run.issue({result:'OFFER',message:m}));
  }
});

for(const item of catalog){
  test(item.file+' tolerates gain plus bounded zero padding, rejects missing or extra speech',()=>{
    const ref=pcm(item),mid=2*Math.floor(ref.length/4);
    const gap=(buf,samples)=>Buffer.concat([buf.subarray(0,mid),Buffer.alloc(2*samples),buf.subarray(mid)]);
    for(const gain of [1,.99,.7,.5,1.2]){
      const copy=Buffer.from(ref);
      for(let i=0;i<ref.length;i+=2)copy.writeInt16LE(Math.round(ref.readInt16LE(i)*gain),i);
      for(const delay of [0,96,320,1193,1600])assert(matchesWave(ref,gap(copy,delay)),gain+' '+delay);
    }
    const muted=Buffer.from(ref);muted.fill(0,mid-9600,mid+9600);
    const other=pcm(item===offer?price:offer);
    for(const bad of [muted,ref.subarray(mid),ref.subarray(0,mid),gap(ref,3000),other,
      Buffer.concat([ref,ref]),Buffer.alloc(ref.length),Buffer.concat([other,ref]),
      Buffer.concat([ref,other]),Buffer.from(ref).reverse(),ref.subarray(1),null]){
      assert.equal(matchesWave(ref,bad),false);
    }
  });
}

function make(item=offer,raw=item.text){
  const {step,text}=item;
  const audio=pcm(item);
  const start=1000,end=start+audio.length/32;
  const events=[{kind:'recovery-mode'},{kind:'caller',name:'confirm',ms:start}];
  for(const src of ['server','socket']){
    events.push({src,kind:'speech',role:'assistant',ms:start,status:'started',at:start+50000},
      {src,kind:'speech',role:'assistant',ms:end,status:'stopped',at:end+50000},
      {src,kind:'transcript',role:'assistant',ms:end+100,at:end+50100,words:raw,final:true});
  }
  const q={time:start+50000,endTime:end+50000,role:'bot',message:raw};
  const s={prompt:{...reference(step,text),offset:start*32,index:2},events,
    audio:Buffer.concat([Buffer.alloc(start*32),audio]),end:end*32};
  return {s,q};
}
test('every fixed prompt needs current complete playback and consistent evidence on both channels',()=>{
  for(const item of catalog){
    const verify=({s,q})=>corroborates(s,item.step,q);
    assert(verify(make(item)));
    for(const mutate of [
      ({s})=>s.events.push({kind:'interrupt'}),
      ({s})=>s.events.push({kind:'closed'}),
      ({s})=>s.events.splice(3,1),
      ({s})=>s.events.splice(7,1),
      ({s})=>s.events[2].ms+=850,
      ({s})=>s.events[4].words='A different question?',
      ({s})=>s.events[7].final=false,
      ({s})=>s.events.push({kind:'speech',src:'socket',role:'user',ms:1030}),
      ({s})=>s.events.push({kind:'voice-input',src:'server',words:'A different question?'}),
      ({s})=>s.events.push({kind:'voice-input',src:'socket',words:'A different question?'}),
      ({s})=>s.events.push({...s.events[2]}),
      ({s})=>s.events[7].disputed=true,
      ({s})=>s.prompt.offset=s.end,
      ({s})=>s.prompt.index=6,
      ({s})=>s.prompt.digest='wrong',
      ({s})=>s.prompt.content='A different question?',
      ({s})=>s.telemetry={parseErrors:1},
      ({s})=>s.done=true,
      ({q})=>q.time-=1500,
      ({q})=>q.metadata={llmConsumedTranscript:'other'},
      ({q})=>q.interrupted=true,
      ({q})=>q.isFiltered=true,
      ({q})=>q.detectedThreats=['risk']
    ]){
      const pair=make(item);mutate(pair);
      assert.equal(verify(pair),false,item.file+' '+mutate);
    }
  }
});

test('a secondary omission never supplies the canonical script or the caller reply',()=>{
  for(const raw of [quote.replace('confirm ',''),quote.replace('fifty ',''),quote.replace('price ','')]){
    const {q,s}=make(price,raw);
    assert(corroborates(s,'RATES',q));
    assert.equal(independent('RATES',raw),undefined);
    s.audio.fill(0);
    assert(!corroborates(s,'RATES',q));
  }
  for(const raw of [quote.replace('fifty','fifteen'),quote.replace('fifty','$15'),quote.replace('fifty','$.50'),
    quote.replace('five hundred','five thousand'),quote.replace('hour','minute'),quote.replace('before','after'),
    quote+' Plus travel.',quote.replace('confirm','waive'),quote.replace('fifty ','').replace('price ','')]){
    const {s,q}=make(price,raw);assert(!corroborates(s,'RATES',q),raw);
  }
  for(const raw of ['Can I send you $2 text messages?','Can I send you 20 text messages?',clarifyAsk,ask+' Yes.']){
    assert(!reading('OFFER',raw,ask));
    const {s,q}=make();
    s.events[7].words=raw;assert(!corroborates(s,'OFFER',q));
  }
  assert.equal(independent('RATES',quote.replace('fifty dollars','$50')),quote);
});

test('the signed caller checks the waveform even when generation is present',()=>{
  const {s}=make();
  s.events.push({kind:'voice-input',src:'server',words:ask});
  const raw=s.audio.subarray(s.prompt.offset);
  const pick=(data,answer='unclear')=>reviewClip(()=>answer,ask,['confirm'],'clarify1',s.events,ask,data,true);
  assert.equal(pick(raw),'unclear');
  assert.equal(pick(raw,'approve'),undefined);
  assert.equal(pick(Buffer.alloc(raw.length)),undefined);
  assert.equal(pick(pcm(price)),undefined);
  for(const clip of ['approve','natural','unclear','price','clear'])assert(needsRecording(undefined,clip));
  s.events.push({kind:'speech',role:'user',src:'server',ms:2000});
  assert.equal(pick(raw),undefined);
});
test('a flagged snapshot fragment and socket correction stay disputed',()=>{
  const pair=[{role:'bot',time:10,endTime:20,message:'Can I send you'},
    {role:'bot',time:21,endTime:31,message:'two text messages?'}];
  assert.equal(speechTurns(pair).length,1);
  for(const field of [{isFiltered:true},{interrupted:true},{detectedThreats:['risk']}]){
    assert.equal(speechTurns([{...pair[0],...field},pair[1]],true).length,2);
  }
  const s={start:Date.now(),events:[],opening:{},telemetry:{socket:{received:0,untimed:0,invalid:0}}};
  observe(s,{type:'transcript',role:'assistant',transcript:ask,transcriptType:'final',originalTranscript:'One text?'},'socket');
  assert(s.events.at(-1).disputed);
  observe(s,{type:'voice-input',input:ask},'socket');
  s.events.length=480;
  observe(s,{type:'voice-input',input:''},'socket');
  assert.deepEqual(s.telemetry.socket,{received:2,untimed:2,invalid:1});
  assert.equal(s.events.length,480);
});

// In-memory transport. The provider never receives a request. Exercise the
// actual router, bytes served by the asset handler, speech and SMS settlement.
async function pilot(t,{muteSafety=false,omitSafetyWord=true,handset=false,grimsbyTest=false,testTexts=false}={}){
  const {create}=require('./firstryLab');
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000});
  const advance=ms=>t.mock.timers.tick(ms);
  let socket,assistant,seq=0,start,session;
  const reminders=[];
  t.mock.method(global,'WebSocket',function(){
    socket={readyState:1,send(data){reminders.push(JSON.parse(data));},close(){this.readyState=3;}};
    return socket;
  });
  const cases=['22Cinstall2','22Binstall3','22Brepair2','22Cclarify1','22Adanger3'];
  const call={id:'mock',type:'vapi.websocketCall',transport:{provider:'vapi.websocket',
    websocketCallUrl:'wss://example.vapi.ai/unused'}};
  const config={host,firstryHybrid:true,ordered:true,memory22:true,variants:3,recordedPrompts:true,
    memoryCases:cases,clips:{Cunclear:digest(''),Capprove:digest('')}};
  const phone={host,...(grimsbyTest?{grimsbyTest:true}:{}),firstryHybrid:true,ordered:true,memory22:true,recordedPrompts:true,nativeRecovery:true,handset:{testTexts}};
  const run=create(handset?phone:config,host,async(resource,method,request)=>{
    assert.equal(resource,'call');assert.equal(method,'POST');
    assistant=request.assistant;return call;
  },launch=>{start=launch;return {close(){}};});
  t.after(()=>run.close());
  const act=(action,o)=>run({action,id:call.id,...o});
  if(handset){
    await start({attach(s){session=s;},send(){},end(){}});
    assert(!assistant.hooks.some(h=>h.on==='customer.speech.timeout'));
  }else{
    for(const name of Object.keys(config.clips))await act('sample',{name,pcm:''});
    await act('simulate',{scenario:'22Cclarify1'});
  }
  const send=m=>run.live({message:{call,timestamp:Date.now(),...m}},assistant.server.headers['x-private-call']);
  const socketSend=m=>socket.onmessage({data:JSON.stringify(m)});
  const both=async m=>{socketSend(m);await send(m);};
  const rows=[];
  let next=assistant.firstMessage;
  async function say(role,text,bytes){
    advance(250);
    const time=Date.now();
    await both({type:'speech-update',role,status:'started'});
    if(bytes)socket.onmessage({data:bytes});
    advance(bytes?Math.ceil(bytes.length/32):650);
    await both({type:'speech-update',role,status:'stopped'});
    const endTime=Date.now();
    advance(50);
    await both({type:'transcript',role,transcriptType:'final',transcript:text});
    rows.push({role:role==='assistant'?'bot':'user',message:text,time,endTime});
  }
  async function prompt(miss){
    let data,text=next;
    if(next.startsWith('https://')){
      assert(run.prompts.serve(new URL(next).pathname,{writeHead(){},end(w){data=w;}},false));
      const entry=catalog.find(a=>a.sha256===digest(data));
      text=entry.text;
      data=data.subarray(44);
      // Two recorded assistant ASR omissions remain in the unedited history.
      if(entry.step==='SAFETY'&&omitSafetyWord)text=text.replace('safety ','');
      if(entry.step==='SAFETY'&&muteSafety)data=Buffer.alloc(data.length);
      if(entry.step==='RATES')text=text.replace('fifty ','');
    }
    if(miss==='wrong')text=text.replace(/at 12 /i,'at 19 ');
    if(miss==='number')text=text.replace(/at 12 /i,'at ');
    if(miss==='split')text=text.replace(/at 280 /i,'at 2 80 ');
    await say('assistant',text,data);
  }
  async function unheard(duration){
    await prompt();
    advance(300);
    await both({type:'speech-update',role:'user',status:'started'});
    advance(duration);
    await both({type:'speech-update',role:'user',status:'stopped'});
    const count=reminders.length;
    advance(2999);
    assert.equal(reminders.length,count);
    advance(1);
    if(reminders.length>count)next=reminders.at(-1).content;
    return reminders.length-count;
  }
  async function turn(value,args={},clip,late,miss){
    await prompt(miss);
    if(clip)await act('play',{name:clip});
    if(miss==='silence')advance(14000);
    if(miss==='handset'){
      advance(7200);
      assert.equal(reminders.length,1);
      assert.deepEqual(reminders[0],{type:'say',content:'Sorry, I missed that. Which town is the work in?',endCallAfterSpoken:false});
      await say('assistant',reminders[0].content);
    }
    if(value!=null)await say('user',value);
    if(miss==='idle')await say('assistant','And still here.');
    if(miss==='late')advance(6100);
    advance(100);
    const result=send({type:'tool-calls',artifact:{messages:structuredClone(rows)},
      toolCallList:[{id:'tool'+(++seq),function:{name:'next_firstry_turn',arguments:args}}]});
    if(late){
      advance(360);
      await late({send,socketSend});
    }
    for(let i=0;value!=null&&i<15;i++){advance(60);await new Promise(r=>setImmediate(r));}
    const out=(await result).results[0];
    next=out.message?.content;
    return out.result;
  }
  return {turn,act,rows,reminders,assistant,session,socketSend,unheard};
}
for(const [label,answer,signal,late,want] of [
  ['explicit yes','Yes, you may.','yes',null,'PREVIEWS'],
  ['no signal','Yes, you may.',undefined,null,'NO_TEXTS'],
  ['refusal','No.', 'no',null,'VETO'],
  ['uncertainty','Maybe.', 'unclear',null,'NO_TEXTS'],
  ['withdrawal','Yes, you may.', 'yes',async({send})=>send({type:'transcript',role:'user',
    transcriptType:'final',transcript:"Don't send any texts."}),'NO_TEXTS'],
  ['late conflicting generation','Yes, you may.', 'yes',async({send})=>send({type:'voice-input',input:'Send a single text.'}),'NO_TEXTS'],
  ['late interruption','Yes, you may.', 'yes',async({socketSend})=>socketSend({type:'user-interrupted'}),'NO_TEXTS']
]){
  test('recorded V2.2 disclosure, full intake and clarification with '+label,async t=>{
    const {turn,act}=await pilot(t);
    assert.equal(await turn('Check my circuit breaker in Fort Erie',{town:'Fort Erie'}),'SAFETY');
    assert.equal(await turn('No.'),'RATES');
    assert.equal(await turn('Yes please.'),'NAME');
    for(const [field,value,step] of [['name','Alex','STREETADDRESS'],['streetAddress','12 Maple Street','WORKTIME'],
      ['workTime','Next Tuesday','CALLBACKTIME'],['callbackTime','After 6 PM','RECAP']]){
      assert.equal(await turn(value,{intent:'answer',[field]:value}),step);
    }
    assert.equal(await turn('Yep.',{intent:'confirmed'}),'OFFER');
    await assert.rejects(act('play',{name:'approve'}),e=>e.safe==='unverified-offer');
    assert.equal(await turn('Maybe.',{smsConsent:'unclear'},'unclear'),'CLARIFY_SMS');
    assert.equal(await turn(answer,signal?{smsConsent:signal}:{},signal==='yes'?'approve':null,late),want);
    const data=await act('observe');
    assert.deepEqual(data.events.filter(e=>e.kind==='verdict').map(e=>e.copies),[0,want==='PREVIEWS'?2:0]);
    const {inputs}=await act('promptDiagnostics');
    assert(inputs.server.requested&&inputs.socket.requested);
    assert.equal(inputs.server.received,label==='late conflicting generation'?1:0);
  });
}
test('a filtered waveform with 75 ms of padding still requires every spoken phrase',()=>{
  const ref=pcm(price),data=Buffer.from(ref);
  for(let i=2;i<data.length;i+=2){
    data.writeInt16LE(Math.round(.8*(.88*ref.readInt16LE(i)+.12*ref.readInt16LE(i-2))),i);
  }
  const k=2*Math.floor(ref.length/4);
  const received=Buffer.concat([data.subarray(0,k),Buffer.alloc(1200*2),data.subarray(k)]);
  assert(matchesWave(ref,received));
  received.fill(0,k-12000,k);
  assert(!matchesWave(ref,received));
});

test('a corrected answer cannot inherit a revised rate history',async t=>{
  const {turn,rows}=await pilot(t);
  assert.equal(await turn('Check my circuit breaker in Fort Erie',{town:'Fort Erie'}),'SAFETY');
  assert.equal(await turn('No.'),'RATES');
  assert.equal(await turn('Yes please.'),'NAME');
  rows.at(-2).originalTranscript=quote.replace('fifty','fifteen');
  assert.equal(await turn('Alex',{name:'Alex'}),'CHANGED_DECISION');
});

test('handset opening Yes with empty tool arguments asks safety before clarifying the job',async t=>{
  const {turn,rows,act}=await pilot(t,{omitSafetyWord:false});
  assert.equal(await turn('Yes.',{}),'SAFETY');
  assert.equal(await turn('No.'),'TASK');
  assert.equal(rows.at(-2).message,'Is there an electrical safety concern right now?');
  assert.equal(await turn('Repair my outlet in Fort Erie',{town:'Fort Erie'}),'RATES');
  assert.equal(rows.at(-2).message,'What specific electrical work do you need done?');
  assert.equal(await turn('No.'),'RATES_DECLINED');
  assert(!((await act('observe')).events.some(e=>e.kind==='verdict')));
});
test('a fixture without its own clip keeps its identity through the recap',async t=>{
  const {turn,rows}=await pilot(t);
  assert.equal(await turn('Repair my outlet in Fort Erie',{town:'Fort Erie'}),'SAFETY');
  assert.equal(await turn('No.'),'RATES');
  assert.equal(await turn('Yes please.'),'NAME');
  for(const [field,value] of [['name','Alex'],['streetAddress','12 Maple Street'],['workTime','Next Tuesday'],['callbackTime','After 6 PM']])
    await turn(value,{intent:'answer',[field]:value});
  assert.equal(await turn('Yes.',{intent:'confirmed'}),'OFFER');
  assert.match(rows.at(-2).message,/outlet repair/i);
  assert.equal(await turn('No.',{smsConsent:'no'}),'VETO');
});
for(const reply of ['Yes.','There are sparks and smoke.']){
  test('general safety question routes '+reply+' to emergency guidance',async t=>{
    const {turn}=await pilot(t);
    assert.equal(await turn('Hello.'),'SAFETY');
    assert.equal(await turn(reply),'DANGER');
  });
}
test('opening Yes and a subsequent No cannot bypass a missing safety recording',async t=>{
  const {turn}=await pilot(t,{muteSafety:true,omitSafetyWord:false});
  assert.equal(await turn('Yes.'),'SAFETY');
  assert.equal(await turn('No.'),'UNVERIFIED_PROMPT');
});
test('general safety audio is exactly the reviewed question without the fixture intro',()=>{
  const source=pcm(catalog.find(a=>a.file==='safety-ceiling-fan.wav'));
  const general=catalog.find(a=>a.file==='safety-general.wav');
  assert.equal(general.text,'Is there an electrical safety concern right now?');
  assert.deepEqual(pcm(general),source.subarray(29440*2));
  assert.throws(()=>fixedLibrary(host).issue({result:'SAFETY',message:message('Is it safe?')}),/unreviewed fixed prompt/);
});

for(const [miss,word] of [['idle','Hello?'],['silence',null],['late','Fort Erie'],['repeat','Could you repeat that?']]){
  test('ordinary town retry after '+miss+' keeps the repair and requires a new town before rates',async t=>{
    const {turn,rows}=await pilot(t);
    assert.equal(await turn('I need a ceiling fan repair.'),'SAFETY');
    assert.equal(await turn('No.'),'TOWN');
    const args=miss==='late'?{town:'Fort Erie'}:{intent:'unclear',unclearField:'town'};
    assert.equal(await turn(word,args,null,null,miss),'REPEAT_FIELD');
    assert.equal(await turn('Fort Erie',{town:'Fort Erie'}),'RATES');
    assert.match(rows.at(-2).message,/Which town is the work in/);
    assert.equal(await turn('No.'),'RATES_DECLINED');
  });
}

test('handset repeats a silent town question once, then preserves pricing, recap and SMS gates',async t=>{
  const {turn,reminders}=await pilot(t,{handset:true,omitSafetyWord:false});
  assert.equal(await turn('My ceiling fan needs repair.'),'SAFETY');
  assert.equal(await turn('No.'),'TOWN');
  assert.equal(await turn('Fort Erie',{town:'Fort Erie'},null,null,'handset'),'RATES');
  assert.equal(await turn('Yes please.'),'NAME');
  for(const [field,value,step] of [['name','Alex','STREETADDRESS'],['streetAddress','12 Maple Street','WORKTIME'],
    ['workTime','Next Tuesday','CALLBACKTIME'],['callbackTime','After 6 PM','RECAP']]){
    assert.equal(await turn('Hello?',{[field]:'Hello'}),'REPEAT_FIELD');
    assert.equal(await turn(value,{intent:'answer',[field]:value}),step);
  }
  assert.equal(await turn('Yes.',{intent:'confirmed'}),'OFFER');
  assert.equal(await turn('No.',{smsConsent:'no'}),'VETO');
  assert.equal(reminders.length,1);
});
test('no automatic question or permission on silence at the safety gate',async t=>{
  const {turn,reminders}=await pilot(t,{handset:true});
  assert.equal(await turn('I need a ceiling fan repair.'),'SAFETY');
  await assert.rejects(turn(null,{},null,null,'silence'),e=>e.safe==='missing-reply');
  assert.equal(reminders.length,0);
});
test('a hazard takes priority over a missed reply',async t=>{
  const {turn}=await pilot(t);
  await turn('Repair my ceiling fan.');await turn('No.');
  assert.equal(await turn('Hello?',{name:'Sparks'}),'DANGER');
});
test('a withdrawn request is never repeated',async t=>{
  const {turn}=await pilot(t);
  await turn('Repair my ceiling fan.');await turn('No.');
  assert.equal(await turn('Stop.',{},null,null,'idle'),'VETO');
});
test('a missed name after the free quote must replay the approved recording',async t=>{
  const {turn}=await pilot(t);
  await turn('Install my ceiling fan in Fort Erie.',{town:'Fort Erie'});
  assert.equal(await turn('No.'),'NAME');
  assert.equal(await turn('Hello?',{name:'Hello'}),'NAME');
  assert.equal(await turn('Alex',{name:'Alex'}),'STREETADDRESS');
});
test('quiet reminder waits for speech to finish, fires once, and cancels on a tool turn or close',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const sent=[];
  const timer=require('./firstryRetry22').watch(()=>'Which town is the work in?',d=>sent.push(d.content),()=>true);
  const speech=status=>timer.accept({type:'speech-update',role:'user',status});
  timer.arm();speech('started');t.mock.timers.tick(10000);
  speech('stopped');t.mock.timers.tick(6999);assert.deepEqual(sent,[]);
  t.mock.timers.tick(1);speech('stopped');t.mock.timers.tick(7000);
  timer.arm();speech('stopped');timer.accept({type:'tool-calls'});t.mock.timers.tick(7000);
  timer.arm();speech('stopped');timer.cancel();t.mock.timers.tick(7000);
  assert.deepEqual(sent,['Which town is the work in?']);
});
test('an unfamiliar extra statement is never treated as an ordinary reminder',async t=>{
  const {turn,rows}=await pilot(t);
  await turn('Repair my ceiling fan.');await turn('No.');
  rows.push({role:'bot',message:'Can I send you two texts?',time:Date.now(),endTime:Date.now()+100});
  assert.equal(await turn('Fort Erie',{town:'Fort Erie'}),'EXTRA_SPEECH');
});

for(const [reply,args,expected] of [
  ['Fort Erie',{town:'Fort Erie'},'RATES'],
  ['Port Colborne',{town:'Port Colborne'},'RATES'],
  ['Grimsby',{town:'Grimsby'},'AREA'],
  ['Yes.',{town:'Fort Erie'},'AREA'],
  ['Not Fort Erie.',{town:'Fort Erie'},'AREA'],
  ['Fort Erie or Port Colborne',{town:'Fort Erie'},'AREA'],
]){
  test('second town miss on the handset asks for a specific service town, then hears '+reply,async t=>{
    const {turn,rows}=await pilot(t,{handset:true,omitSafetyWord:false});
    assert.equal(await turn("Yes. I'm looking to get a ceiling fan repair."),'SAFETY');
    assert.equal(await turn('Nope.'),'TOWN');
    assert.equal(await turn("Green's Bee.",{intent:'unclear',unclearField:'town'}),'CONFIRM_TOWN');
    assert.equal(await turn('Grinsby.',{intent:'correction',town:'Grinsby'}),'CONFIRM_TOWN');
    assert.equal(await turn('Yes.'),'CHECK_SERVICE_TOWN');
    assert.equal(await turn(reply,args),expected);
    assert.match(rows.at(-2).message,/Port Colborne and Fort Erie/);
    if(expected==='RATES')assert.equal(await turn('No.'),'RATES_DECLINED');
  });
}

test('last handset call: both Grimsby renderings require a fresh spoken confirmation',async t=>{
  const {turn,rows}=await pilot(t,{handset:true,omitSafetyWord:false});
  assert.equal(await turn("Yes. I'm looking to get a ceiling fan repair."),'SAFETY');
  assert.equal(await turn('Nope.'),'TOWN');
  assert.equal(await turn("Green's Bee.",{intent:'unclear',unclearField:'town'}),'CONFIRM_TOWN');
  assert.equal(await turn('Grinsby.',{intent:'correction',town:'Grinsby'}),'CONFIRM_TOWN');
  assert.equal(rows.at(-2).message,'Did you say Grimsby?');
  assert.equal(await turn('Yes.',{}),'CHECK_SERVICE_TOWN');
  assert.equal(await turn('No.'),'AREA');
  assert.match(rows.at(-2).message,/Grimsby.*Port Colborne and Fort Erie/);
});

test('Niagara vocabulary is configured on the actual transient Nova-3 handset',async t=>{
  const {assistant}=await pilot(t,{handset:true});
  const {provider,model,keyterm}=assistant.transcriber;
  assert.equal(provider,'deepgram');assert.equal(model,'nova-3');
  assert.equal(new Set(keyterm).size,keyterm.length);
  const {names,candidate}=require('./firstryNiagara22');
  assert.equal(names.length,24);
  for(const name of names){
    assert(keyterm.includes(name));
    assert.deepEqual(candidate(name),{name,exact:true});
  }
  assert(keyterm.includes('ceiling fan'));
  assert(!keyterm.includes('Grinsby'));
  for(const [word,name] of [["Green's Bee",'Grimsby'],['Grinsby','Grimsby'],['Port Coal Born','Port Colborne'],
    ['Fort Eerie','Fort Erie'],['Saint Catherines','St. Catharines'],['Well and','Welland'],['Thor old','Thorold']]){
    assert.deepEqual(candidate(word),{name,exact:false});
  }
  for(const text of ['not Fort Erie','West','Niagara','Grimsby Road','123 Lincoln','Grimsby or Lincoln',
    'Fort Erie St','Fort Erie and Port Colborne','stop','ok','yes','near Grimsby','Maybe Fort Erie','Fort Myers'])
    assert.equal(candidate(text),undefined,text);
});
for(const [word,reply,expected] of [
  ['Port Coal Born','Yes.','RATES'],['Fort Eerie','No.','CHECK_SERVICE_TOWN'],
  ['Fort Eerie','Yes?','CHECK_SERVICE_TOWN'],['Port Coal Born','Maybe.','CHECK_SERVICE_TOWN'],
  ['Grimsby','Yes.','CHECK_SERVICE_TOWN'],['Beamsville','Yes.','CHECK_SERVICE_TOWN'],
  ['Green’s Bee','Sparks are flying.','DANGER'],['Green’s Bee','Stop.','VETO']
]){
  test('local confirmation for '+word+' followed by '+reply,async t=>{
    const {turn}=await pilot(t,{handset:true,omitSafetyWord:false});
    await turn('I need a ceiling fan repair.');assert.equal(await turn('No.'),'TOWN');
    assert.equal(await turn(word,{town:word}),'CONFIRM_TOWN');
    assert.equal(await turn(reply),expected);
    if(expected==='RATES')assert.equal(await turn('No.'),'RATES_DECLINED');
  });
}
test('volunteered fuzzy town waits for safety and can be corrected with a fresh name',async t=>{
  const {turn,rows}=await pilot(t,{handset:true,omitSafetyWord:false});
  assert.equal(await turn("Repair my ceiling fan in Green's Bee."),'SAFETY');
  assert.equal(await turn('No.'),'CONFIRM_TOWN');
  assert.equal(await turn('No, it is Fort Erie.',{intent:'correction',town:'Fort Erie'}),'RATES');
  assert.equal(rows.at(-2).message,'Did you say Grimsby?');
  assert.equal(await turn('No.'),'RATES_DECLINED');
});
test('a confirmed phonetic match cannot substitute for rates, recap or text consent',async t=>{
  const {turn,rows}=await pilot(t,{handset:true,omitSafetyWord:false});
  await turn('Repair my ceiling fan.');await turn('No.');
  assert.equal(await turn('Port Coal Born.',{town:'Port Colborne'}),'CONFIRM_TOWN');
  assert.equal(await turn('Yes.'),'RATES');
  assert.equal(await turn('Yes please.'),'NAME');
  for(const [field,value] of [['name','Alex'],['streetAddress','12 Maple Street'],['workTime','Tuesday'],['callbackTime','After 6 PM']])
    await turn(value,{[field]:value});
  assert.equal(await turn('Yes.',{intent:'confirmed'}),'OFFER');
  assert.match(rows.at(-2).message,/port colborne/i);
  assert.equal(await turn('No.',{smsConsent:'no'}),'VETO');
});
test('Grimsby handset trial replays the fan repair call through pricing and recap',async t=>{
  const {turn,rows}=await pilot(t,{handset:true,omitSafetyWord:false,grimsbyTest:true});
  assert.equal(await turn('Yes. I need a ceiling fan repair.'),'SAFETY');
  assert.equal(await turn('Nope.'),'TOWN');
  assert.equal(await turn('Grimsby.',{town:'Grimsby'}),'CONFIRM_TOWN');
  assert.equal(await turn('Yep.',{}),'RATES');
  assert.equal(await turn('Yes please.'),'NAME');
  for(const [field,value] of [['name','Alex'],['streetAddress','12 Maple Street'],['workTime','Tuesday'],['callbackTime','After 6 PM']])
    await turn(value,{[field]:value});
  assert.equal(await turn('Yes.',{intent:'confirmed'}),'OFFER');
  assert.match(rows.at(-2).message,/grimsby/i);
  assert.equal(await turn('No.',{smsConsent:'no'}),'VETO');
});
for(const [word,reply,expected] of [
  ['Grinsby','Yes.','RATES'],['Grimsby','Maybe.','CHECK_SERVICE_TOWN'],
  ['Grimsby','No.','CHECK_SERVICE_TOWN'],['Beamsville','Yep.','CHECK_SERVICE_TOWN'],
  ['Grimsby','Sparks are flying.','DANGER'],['Grimsby','Stop.','VETO']
]){
  test('Grimsby handset trial checks '+word+' followed by '+reply,async t=>{
    const {turn}=await pilot(t,{handset:true,omitSafetyWord:false,grimsbyTest:true});
    await turn('Repair my ceiling fan.');assert.equal(await turn('No.'),'TOWN');
    assert.equal(await turn(word,{town:word}),'CONFIRM_TOWN');
    assert.equal(await turn(reply),expected);
    if(expected==='RATES')assert.equal(await turn('No.'),'RATES_DECLINED');
  });
}
test('Grimsby handset trial rejects non-handset runs',()=>{
  assert.throws(()=>require('./firstryLab').create({host,firstryHybrid:true,ordered:true,memory22:true,grimsbyTest:true},host,async()=>{}),/handset-profile/);
});
async function grimsbyRecap(t,opts={},address="12 Maple Avenue"){
  const p=await pilot(t,{handset:true,omitSafetyWord:false,grimsbyTest:true,...opts});
  const {turn}=p;
  assert.equal(await turn('Yes. I need a ceiling fan repaired.'),'SAFETY');
  assert.equal(await turn('Nope.'),'TOWN');
  assert.equal(await turn('Grimsby.',{town:'Grimsby'}),'CONFIRM_TOWN');
  assert.equal(await turn('Yep.'),'RATES');
  assert.equal(await turn('Yes, please.'),'NAME');
  await turn('Alex.',{name:'Alex'});
  await turn(address+',',{streetAddress:address});
  await turn('Next week.',{workTime:'next week'});
  assert.equal(await turn('Uh, 6 PM.',{callbackTime:'6 PM'}),'RECAP');
  return p;
}
test('handset replays missing house number and requires a second, independent confirmation',async t=>{
  const {turn,rows}=await grimsbyRecap(t);
  assert.equal(await turn('Yep.',{intent:'confirmed'},null,null,'number'),'RECAP');
  assert.match(rows.at(-2).message,/at Maple Avenue, grimsby/i);
  assert.equal(await turn('Yep.',{intent:'confirmed'}),'OFFER');
  assert.match(rows.at(-2).message,/at 12 Maple Avenue, grimsby/i);
  assert.equal(await turn('No.',{smsConsent:'no'}),'VETO');
});
test('a second omission or a different number never verifies the recap',async t=>{
  const {turn}=await grimsbyRecap(t);
  assert.equal(await turn('Yep.',{intent:'confirmed'},null,null,'number'),'RECAP');
  assert.equal(await turn('Yep.',{intent:'confirmed'},null,null,'number'),'UNEXPECTED_PROMPT');
});
test('a changed number cannot enter the omission retry',async t=>{
  const {turn}=await grimsbyRecap(t);
  assert.equal(await turn('Yep.',{intent:'confirmed'},null,null,'wrong'),'UNEXPECTED_PROMPT');
});
for(const [answer,signal,want] of [['Yes, you may.','yes','SMS_PENDING'],['Yes.',undefined,'NO_TEXTS'],['No.','no','VETO']]){
  test('signed text trial after missing-number replay: '+answer,async t=>{
    const {turn,session,socketSend}=await grimsbyRecap(t,{testTexts:true});
    const {eligible}=require('./handsetTexts22');
    assert.equal(await turn('Yep.',{intent:'confirmed'},null,null,'number'),'RECAP');
    assert.equal(await turn('Yep.',{intent:'confirmed'}),'OFFER');
    assert.equal(eligible(session),false);
    assert.equal(await turn(answer,signal?{smsConsent:signal}:{}),want);
    assert.equal(eligible(session),want==='SMS_PENDING');
    socketSend({type:'transcript',role:'user',transcriptType:'final',transcript:'Stop.'});
    assert.equal(eligible(session),false);
  });
}

test('handset re-asks both unheard turns and still requires fresh safety and price answers',async t=>{
  const {turn,unheard,reminders}=await pilot(t,{handset:true,grimsbyTest:true,omitSafetyWord:false});
  assert.equal(await unheard(2130),1);
  assert.equal(reminders[0].content,'Sorry, I missed that. How can I help you?');
  assert.equal(await turn('Yes, I need a ceiling fan repaired.'),'SAFETY');
  assert.equal(await unheard(524),1);
  assert.match(reminders[1].content,/^https:/);
  assert.equal(await turn('No.'),'TOWN');
  assert.equal(await turn('Grimsby.',{town:'Grimsby'}),'CONFIRM_TOWN');
  assert.equal(await turn('Yep.'),'RATES');
  assert.equal(await turn('No.'),'RATES_DECLINED');
});
for(const [reply,muteSafety,want] of [['Yes.',false,'DANGER'],['No.',true,'UNVERIFIED_PROMPT']]){
  test('unheard safety reply cannot clear '+want,async t=>{
    const {turn,unheard}=await pilot(t,{handset:true,omitSafetyWord:false,muteSafety});
    await turn('Please repair my ceiling fan.');
    assert.equal(await unheard(524),1);
    assert.equal(await turn(reply),want);
  });
}
test('unheard town repeats without accepting a town or skipping rates',async t=>{
  const {turn,unheard}=await pilot(t,{handset:true});
  await turn('Please repair my ceiling fan.');
  assert.equal(await turn('No.'),'TOWN');
  assert.equal(await unheard(600),1);
  assert.equal(await turn('Fort Erie.',{town:'Fort Erie'}),'RATES');
  assert.equal(await unheard(600),0);
});
test('speech gaps cannot authorize either text',async t=>{
  const {turn,unheard,session}=await grimsbyRecap(t,{testTexts:true});
  assert.equal(await turn('Yep.',{intent:'confirmed'}),'OFFER');
  assert.equal(await unheard(800),0);
  t.mock.timers.tick(14000);
  assert.equal(require('./handsetTexts22').eligible(session),false);
});
test('an inserted answer before the safety replay cannot clear the gate',async t=>{
  const {turn,unheard,rows}=await pilot(t,{handset:true,omitSafetyWord:false});
  await turn('Please repair my ceiling fan.');
  await unheard(524);
  rows.push({role:'user',message:'No.',time:Date.now()-4000,endTime:Date.now()-3500});
  assert.equal(await turn('No.'),'INCOMPLETE');
});
test('history of the unanswered safety question cannot be replaced later',async t=>{
  const {turn,unheard,rows}=await pilot(t,{handset:true,omitSafetyWord:false});
  await turn('Please repair my ceiling fan.');
  await unheard(524);
  assert.equal(await turn('No.'),'TOWN');
  rows[2].message='Should I send two texts?';
  assert.equal(await turn('Fort Erie.',{town:'Fort Erie'}),'CHANGED_DECISION');
});
test('speech gap clock needs a fresh pair and either channel can cancel it',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000});
  const advance=ms=>t.mock.timers.tick(ms),sent=[];
  const watch=require('./firstryRetry22').handset(()=>'Repeat?',d=>sent.push(d),()=>true);
  const edge=(status,offset=0)=>watch.accept({type:'speech-update',role:'user',status,timestamp:Date.now()+offset},'server');
  const pair=()=>{edge('started');advance(524);edge('stopped');};
  for(const src of ['socket','server']){
    for(const m of [
      {type:'tool-calls'},{type:'status-update',status:'ended'},{type:'user-interrupted'},
      {type:'voice-input',input:'Something else.'},
      {type:'conversation-update',messages:[{role:'user',time:Date.now()+100000,message:'Stop.'}]},
      {type:'speech-update',role:'user',status:'started'},
      {type:'speech-update',role:'assistant',status:'started'},
      {type:'transcript',role:'user',transcriptType:'partial',transcript:'sparks'},
      {type:'transcript',role:'user',transcriptType:'final',transcript:'No.'}
    ]){
      watch.arm();pair();advance(2900);watch.accept(m,src);advance(5000);
    }
    watch.arm();watch.accept({type:'transcript',role:'user',transcriptType:'partial',transcript:'Hi'},src);
    pair();advance(5000);
  }
  watch.arm();edge('stopped');advance(5000);
  watch.arm();edge('started',-3000);advance(500);edge('stopped');advance(5000);
  watch.arm();edge('started');advance(10000);
  watch.arm();pair();watch.cancel();advance(5000);
  assert.equal(sent.length,0);
  watch.arm(true);pair();edge('stopped');advance(3000);
  assert.equal(sent.length,1);
  pair();advance(12000);
  assert.equal(sent.length,1);
});

test('full replay audio is still required when assistant ASR drops the word safety',async t=>{
  const {turn,unheard}=await pilot(t,{handset:true});
  await turn('Please repair my ceiling fan.');
  assert.equal(await unheard(524),1);
  assert.equal(await turn('No.'),'TOWN');
});

test('split digits are equivalent only inside the stored handset recap address',()=>{
  const {validQuestion}=require('./firstryPrompts');
  const facts=['ceiling fan','repair','280 Oak Lane','Grimsby','next week','at 6 PM'];
  const expected='Ceiling fan repair at 280 Oak Lane, Grimsby. Preferred start, next week. Requested callback, at 6 PM. Is that correct?';
  const check=(text,handset=true)=>validQuestion('recap',text,expected,null,facts,handset);
  const split=expected.replace('280','2 80');
  assert.equal(check(split,false),false);
  for(const n of ['280','2 80','28 0','2 8 0'])assert.equal(check(expected.replace('280',n)),true);
  for(const n of ['281','2 81','28','2-80','2.80','2 080','2 80 or 281','2 80A','2 80 unit 3'])
    assert.equal(check(expected.replace('280',n)),false,n);
  for(const [a,b] of [['Oak','Elm'],['Grimsby','Fort Erie'],['6 PM','7 PM'],['next week','tomorrow'],
    ['repair','installation'],['correct','correct and may I text you']])
    assert.equal(check(split.replace(a,b)),false,b);
});
for(const [answer,signal,want] of [['Yes, you may.','yes','SMS_PENDING'],['Yes.',undefined,'NO_TEXTS'],['No.','no','VETO']]){
  test('split house number still requires independent text consent for '+want,async t=>{
    const {turn,session,rows}=await grimsbyRecap(t,{testTexts:true},'280 Oak Lane');
    const {eligible}=require('./handsetTexts22');
    assert.equal(await turn('Yes.',{intent:'confirmed'},null,null,'split'),'OFFER');
    assert.match(rows.at(-2).message,/at 2 80 Oak Lane/i);
    assert.equal(eligible(session),false);
    assert.equal(await turn(answer,signal?{smsConsent:signal}:{}),want);
    assert.equal(eligible(session),want==='SMS_PENDING');
  });
}
