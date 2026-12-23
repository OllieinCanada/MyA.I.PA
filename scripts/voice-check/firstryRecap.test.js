'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const recap=require('./firstryRecap');
const guard=require('./firstryLive');
const lab=require('./firstryLab');
const rates=require('./firstryRates');

const pairs=[
  ['How can I help?', 'I need new lights installed.'],
  ['Is there an electrical safety concern right now?', 'No.'],
  ['Which town is the work in?', 'Fort Erie.'],
  ['We offer a free quote. May I have your name?', 'Alex.'],
  ["What's the house number and street name?", '12 Sample Street.'],
  ['When would you prefer the work to start?', 'Next Tuesday.'],
  ['What time is best for the team to call you back?', 'After 6 PM.']
];
const summary='Kitchen lights at 12 Sample Street, Fort Erie. Preferred start next Tuesday. Requested callback after 6 PM. Is that correct?';
function turns(lines=pairs){
  return lines.flat().map((message,i)=>({role:i%2?'user':'bot',message,time:1000*i,endTime:1000*i+750}));
}
const skip=(...indexes)=>turns(pairs.filter((_,i)=>!indexes.includes(i)));
const tool=id=>({type:'function',id,function:{name:recap.name,arguments:'{}'}});
const ask=(check,id,rows)=>check.answer(tool(id),rows,rows.at(-1).endTime+100,0,0);
function record(id,result,end){
  return [{role:'tool_calls',time:end+30,toolCalls:[tool(id)]},
    {role:'tool_call_result',time:end+150,result,name:recap.name,toolCallId:id}];
}

test('silent synchronous tool on the isolated plan only',()=>{
  const s=guard.create({simulationOnly:true},'https://example.onrender.com',[],()=>{});
  const a=lab.plan(s).assistant;
  const check=a.model.tools.find(t=>t.function?.name===recap.name);
  assert.equal(check.server,a.server);
  assert.equal(check.async,false);
  assert.deepEqual(check.function.parameters.properties,{});
  assert(check.messages.every(m=>m.content===''));
  assert(a.model.messages[0].content.includes(recap.instruction));
  assert.match(a.model.messages[0].content,/FULL safety instructions.*Wait for the caller.*immediately invoke endCall alone.*stay on the line/);
  assert.equal(a.model.tools.find(t=>t.type==='endCall').messages[0].blocking,true);
  assert.deepEqual(a.endCallPhrases,[]);
  assert.equal(guard.create({},'',[],()=>{}).simulationPlan,undefined);
});

test('one missing field in form order, including partial address and separate timing',()=>{
  assert.equal(recap.missingField(turns()),'READY');
  for (const [i,key] of [[0,'job'],[2,'town'],[4,'streetAddress'],[5,'workTime'],[6,'callbackTime']]){
    assert.equal(recap.missingField(skip(i)),'MISSING '+key,key);
  }
  const r=skip(4,5,6);
  r[7].message="I don't know.";
  assert.equal(recap.missingField(r),'MISSING name');
  for(const [value,expected] of [['12','streetName'],['Sample Street','houseNumber']]){
    const v=turns();v[9].message=value;
    assert.equal(recap.missingField(v),'MISSING '+expected);
  }
  const v=turns();v[11].message='Maybe';
  assert.equal(recap.missingField(v),'MISSING workTime');
  v[11].message='Call me after 6 PM.';
  assert.equal(recap.missingField(v),'MISSING workTime');
});

test('volunteered details avoid repeat questions without becoming proof of SMS consent',()=>{
  const r=skip(4,6);
  r[1].message='I need new lights installed at 12 Sample Street. Call me after 6 PM.';
  assert.equal(recap.missingField(r),'READY');
  assert.throws(()=>guard.previewProof(r));
  const v=skip(5);
  v[1].message='I need new lights installed. Please start on Tuesday.';
  assert.equal(recap.missingField(v),'READY');
  const address=turns();address[9].message='12 Garden Lane';
  assert.equal(recap.missingField(address),'READY');
});

test('pricing, danger, refusals, conflicting safety and closed conversations take priority',()=>{
  for(const answer of ['Yes','Probably not','I see smoke','No, there are sparks','Maybe']){
    const r=skip(4);r[3].message=answer;
    assert.equal(recap.missingField(r),'HOLD');
  }
  for(const text of ['Stop.','No texts please.','There is smoke.','It is in Welland.']){
    assert.equal(recap.missingField([...skip(4),{role:'user',message:text}]),'HOLD');
  }
  for(const text of [summary,guard.previewAsk,'Have a great day.']){
    assert.equal(recap.missingField([...skip(4),{role:'bot',message:text}]),'HOLD');
  }
  for(const [index,other] of [[3,'Yes.'],[7,'Do not text me.'],[9,'There is smoke.']]){
    const r=turns();r[index].metadata={llmConsumedTranscript:other};
    assert.equal(recap.missingField(r),'HOLD');
  }
  const service=structuredClone(pairs);
  service[0][1]='I need a service visit to check a tripping breaker.';
  service.splice(3,1,['The minimum service visit is 500 dollars. Labour is 50 dollars per hour. We assess the work. Would you like to continue?','Yes.'],['Your name?','Alex.']);
  assert.equal(recap.missingField(turns(service)),'READY');
  service[3][1]='Next Tuesday.';
  assert.equal(recap.missingField(turns(service)),'HOLD');
});

const {questions}=require('./firstryDisputes');
function afterCheck(rows,id,result,question,reply){
  const end=rows.at(-1).endTime;
  return [...rows,...record(id,result,end),...atEnd(turns([[question,reply]]),end+2500)];
}
test('installation regression: resolve Alex vs Hello, collect just the missing street, preserve history',()=>{
  const r=skip(4);
  r[7].metadata={llmConsumedTranscript:'Hello.'};
  const check=recap.create();
  assert.equal(ask(check,'a',r),'CLARIFY name');
  assert.equal(ask(check,'a',r),'CLARIFY name');
  const named=afterCheck(r,'a','CLARIFY name',questions.name,'Alex.');
  assert.equal(ask(check,'b',named),'MISSING streetAddress');
  const repaired=afterCheck(named,'b','MISSING streetAddress',...pairs[4]);
  assert.equal(ask(check,'c',repaired),'READY');
  const result=check.previewHistory([...repaired,...record('c','READY',repaired.at(-1).endTime)]);
  assert.deepEqual(result,[...r,...named.slice(-2),...repaired.slice(-2)]);
  assert.equal(result[7].metadata.llmConsumedTranscript,'Hello.');
  assert.equal(check.resolutions(result).get(7),'alex');
  // Standalone transcript review cannot invent a verified resolution.
  assert.throws(()=>guard.previewProof([...result,...turns([[summary,'Yep.'],[guard.previewAsk,'Yes.']])]),
    e=>e.safe.includes('conflicting-transcript'));
});

test('never loop, replay a different session, accept injected values or discard unrelated tools',()=>{
  const check=recap.create(),r=skip(4),end=r.at(-1).endTime;
  assert.equal(ask(check,'a',r),'MISSING streetAddress');
  const missing=[...r,...record('a','MISSING streetAddress',end)];
  assert.throws(()=>check.previewHistory(missing));
  assert.throws(()=>ask(recap.create(),'other',[...missing,...turns().slice(-2)]));
  assert.throws(()=>check.answer({id:'b',function:{name:recap.name,arguments:'{"address":"invented"}'}},r,end+1,0,0));
  assert.equal(ask(check,'b',[...missing,...turns().slice(-2)]),'HOLD');
  const ready=recap.create(),full=turns();
  assert.equal(ask(ready,'a',full),'READY');
  assert.throws(()=>ready.previewHistory([...full,...record('a','MISSING name',full.at(-1).endTime)]));
  assert.throws(()=>ready.previewHistory([...full,...record('different','READY',full.at(-1).endTime)]));
  assert.throws(()=>ready.previewHistory(full));
  for(const [delta,interrupt,spoken] of [[6000,0,0],[50,end,0],[50,0,end+10]]){
    assert.equal(recap.create().answer(tool('a'),r,end+delta,interrupt,spoken),'HOLD');
  }
});

// Exercise the actual private-live dispatcher, including consent, with an
// in-memory transport and simulated audio. No external provider is contacted.
async function session(t,scenario='install'){
  const crypto=require('node:crypto');
  const host='https://example.onrender.com',id=crypto.randomUUID();
  const clip=Buffer.alloc(0),digest=crypto.createHash('sha256').update(clip).digest('hex');
  const call={id,type:'vapi.websocketCall',transport:{provider:'vapi.websocket',websocketCallUrl:'wss://example.vapi.ai/mock'}};
  let auth;
  t.mock.method(globalThis,'WebSocket',function MockSocket(){return {};});
  const run=lab.create({firstryHybrid:true,host,clips:{confirm:digest,approve:digest}},host,async(path,method,p)=>{
    assert.equal(path,'call');assert.equal(method,'POST');
    auth=p.assistant.server.headers['x-private-call'];
    return call;
  });
  t.after(()=>run.close());
  for(const name of ['confirm','approve'])await run({action:'sample',name,pcm:clip.toString('base64')});
  await run({action:'simulate',scenario});
  const event=(m,key=auth)=>run.live({message:{call,timestamp:Date.now(),...m}},key);
  const invoke=(fn,history,key)=>event({type:'tool-calls',toolCallList:[fn],artifact:{messages:history}},key);
  const play=name=>run({action:'play',id,name});
  const log=async()=>(await run({action:'observe',id,offset:0})).events;
  return {event,invoke,play,log};
}
function atEnd(rows,end){
  const delta=end-rows.at(-1).endTime;
  return rows.map(r=>({...r,time:r.time+delta,endTime:r.endTime+delta}));
}
const previewTool={id:'preview',type:'function',function:{name:guard.stage,arguments:'{}'}};
async function playback(s,q){
  const edge={role:'assistant',type:'speech-update'};
  await s.event({...edge,status:'started',timestamp:q.time});
  await s.event({type:'transcript',role:'assistant',timestamp:q.endTime-1,transcriptType:'final',transcript:q.message});
  await s.event({...edge,status:'stopped',timestamp:q.endTime});
}
test('a paid visit keeps the silent callback reminder after the rates tool',async t=>{
  const s=await session(t,'repair');
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const before=turns([['How can I help?','My ceiling fan needs repair in Fort Erie.'],pairs[1]]);
  async function speak(r){
    now=r.endTime+100;
    await s.event({type:'transcript',role:r.role==='bot'?'assistant':'user',transcriptType:'final',transcript:r.message});
  }
  for(const r of before)await speak(r);
  const rate={id:'rates',function:{name:rates.name,arguments:{}}};
  const result=(await s.invoke(rate,before)).results[0];
  const rest=turns([[result.message.content,'Yes.'],['Your name?','Alex.'],...pairs.slice(4,6)]);
  for(const r of atEnd(rest,now+10000))await speak(r);
  const hints=(await s.log()).filter(e=>e.kind==='hint');
  assert.deepEqual(hints.map(e=>e.note),['callback']);
});
for(const scenario of ['install','service','repair']){
 test(scenario+' WebSocket lab asks once on uncertain evidence and waits for a separate answer',async t=>{
  const s=await session(t,scenario);
  const inputs=structuredClone(pairs);
  let recapText=summary;
  if(scenario!=='install'){
    inputs[0][1]=scenario==='service'?'I need a service visit to check my breaker.':'I need a breaker repair.';
    inputs.splice(3,1,[rates.quote,'Yes.'],['Your name?','Alex.']);
    recapText=summary.replace('Kitchen lights','Breaker '+(scenario==='service'?'service visit':'repair'));
  }
  const initial=atEnd(turns(inputs),Date.now()-300);
  if(scenario!=='install'){
    const quote={id:'price',function:{name:rates.name,arguments:'{}'}};
    const at=initial[5].endTime+50;
    const clock=t.mock.method(Date,'now',()=>at);
    const {result,message}=(await s.invoke(quote,initial.slice(0,6))).results[0];
    clock.mock.restore();
    assert.equal(message.content,rates.quote);
    await playback(s,initial[6]);
    initial.splice(6,0,{role:'tool_calls',time:at,toolCalls:[quote]},
      {role:'tool_call_result',time:at+30,toolCallId:quote.id,result});
    assert.deepEqual((await s.log()).filter(e=>e.kind==='rates').map(e=>e.result),['RATES_ISSUED']);
  }
  assert.equal((await s.invoke(tool('ready'),initial)).results[0].result,'READY');
  const head=[...initial,...record('ready','READY',initial.at(-1).endTime)];
  let now=Date.now()+5500;
  t.mock.method(Date,'now',()=>now);
  const first=atEnd(turns([[recapText,'Yep.'],[guard.previewAsk,'Yes. You may.']]),now-750);
  async function say(a,partial){
    const edge={type:'speech-update',role:'user'},tr={type:'transcript',role:'user'};
    await s.event({...edge,status:'started',timestamp:a.time});
    if(partial)await s.event({...tr,transcriptType:'partial',timestamp:a.time+200,transcript:partial});
    await s.event({...edge,status:'stopped',timestamp:a.endTime});
    await s.event({...tr,transcriptType:'final',timestamp:a.endTime+100,transcript:a.message});
    now+=550;
  }
  await s.play('confirm');
  // The real conflicting fragment was not retained. This is a synthetic example.
  await playback(s,first.at(-2));
  await say(first.at(-1),'Yea');
  const receipt=(await s.invoke(previewTool,[...head,...first])).results[0];
  assert.equal(receipt.result,'CLARIFY_SMS');
  assert.equal(receipt.message.content,guard.clarifyAsk);
  const history=[...head,...first,{role:'tool_calls',time:now,toolCalls:[previewTool]},
    {role:'tool_call_result',time:now+100,toolCallId:previewTool.id,result:receipt.result}];
  now+=4000;
  const refused=scenario==='service';
  const second=atEnd(turns([[guard.clarifyAsk,refused?'No, do not text me.':'Sure, go ahead.']]),now-750);
  if(!refused)await s.play('approve');
  await playback(s,second.at(-2));
  await say(second.at(-1));
  const out=await s.invoke({...previewTool,id:'after-clarification'},[...history,...second]);
  assert.notEqual(out.results[0].result,'CLARIFY_SMS');
  const events=(await s.log()).filter(e=>e.kind==='verdict');
  assert.deepEqual(events.map(e=>[e.clarification,e.copies]),[[true,0],[false,refused?0:2]]);
 });
}
test('check, targeted answer, recheck and two simulated receipts require separate explicit consent',async t=>{
  const s=await session(t),now=Date.now();
  const rows=atEnd(skip(4),now-3300);
  await assert.rejects(s.invoke(tool('a'),rows,'bad'));
  const attempt={...tool('bad'),function:{name:recap.name,arguments:{name:'fake'}}};
  await assert.rejects(s.invoke(attempt,rows));
  const first=await s.invoke(tool('a'),rows);
  assert.deepEqual(first,{results:[{toolCallId:'a',result:'MISSING streetAddress'}]});
  const extra=atEnd(turns([pairs[4]]),now-2650);
  extra[0].time=now-3000;extra[0].endTime=now-2900;extra[1].time=now-2800;
  const next=[...rows,...record('a',first.results[0].result,rows.at(-1).endTime),...extra];
  const answer=await s.invoke(tool('b'),[...next,{role:'tool_calls',toolCalls:[tool('b')],time:now-2550}]);
  assert.deepEqual(answer,{results:[{toolCallId:'b',result:'READY'}]});
  assert(!(await s.log()).some(x=>x.kind==='verdict'));
  assert.deepEqual((await s.log()).filter(x=>x.kind==='intake-check').map(x=>x.result),['MISSING streetAddress','READY']);
  const end=turns([[summary,'Yep.'],[guard.previewAsk,'Yes.']]).map((r,i)=>({...r,time:now-2400+i*500,endTime:now-2000+i*500}));
  const history=[...next,...record('b','READY',next.at(-1).endTime),...end];
  await s.play('confirm');await s.play('approve');
  await playback(s,end.at(-2));
  await s.event({type:'speech-update',role:'user',status:'started',timestamp:now-800});
  await s.event({type:'speech-update',role:'user',status:'stopped',timestamp:now-490});
  await s.event({type:'transcript',role:'user',transcriptType:'final',transcript:'Yes.',timestamp:now-450});
  const out=await s.invoke(previewTool,history);
  assert.match(out.results[0].result,/Two previews simulated/);
  assert.equal((await s.log()).find(x=>x.kind==='verdict').copies,2);
});

test('READY is never consent and a refusal still blocks both previews',async t=>{
  const s=await session(t),now=Date.now(),rows=atEnd(turns(),now-4000);
  await s.invoke(tool('a'),rows);
  const tail=atEnd(turns([[summary,'Yep.'],[guard.previewAsk,'No. Do not text me.']]),now-50);
  const out=await s.invoke(previewTool,[...rows,...record('a','READY',rows.at(-1).endTime),...tail]);
  assert.match(out.results[0].result,/Held/);
  assert.equal((await s.log()).find(x=>x.kind==='verdict').copies,0);
});

test('a duplicate ID cannot turn an old READY into a decision about new speech',()=>{
  const c=recap.create(),r=turns();
  assert.equal(ask(c,'request',r),'READY');
  assert.equal(ask(c,'request',r),'READY');
  const changed=structuredClone(r);changed[3].message='Yes, smoke.';
  assert.throws(()=>ask(c,'request',changed));
  const late={role:'user',message:'No texts',time:14100,endTime:14500};
  assert.throws(()=>ask(c,'request',[...r,late]));
  assert.throws(()=>c.answer(tool('request'),r,14600,14000,14100));
});

test('two timing preferences can be volunteered together in either order',()=>{
  for(const answer of ['Call me after six, start Tuesday.', 'Start on Tuesday and call me after six.']){
    const rows=skip(5,6);
    rows[1].message+=' '+answer;
    assert.equal(recap.missingField(rows),'READY');
  }
  const r=skip(6);r[7].message='Alex, call me after 6 PM.';
  assert.equal(recap.missingField(r),'READY');
});

function confirmed(lines){
  return turns([...lines,[summary,'Yep.'],[guard.previewAsk,'Yes. You may.']]);
}
test('use only an adjacent, explicitly requested address part and a matching confirmed recap',()=>{
  for(const [first,question,answer] of [
    ['Sample Street.',"What's the house number?",'12.'],
    ['12.',"What's the street name?",'Sample Street.']
  ]){
    const lines=structuredClone(pairs);
    lines[4][1]=first;
    lines.splice(5,0,[question,answer]);
    const full=confirmed(lines),original=structuredClone(full);
    assert.ok(guard.previewProof(full));
    assert.deepEqual(full,original);
    for(const [index,message] of [[10,'What is the estimate?'],[11,'Never mind.'],[11,'12?'],
      [-4,summary.replace('12','13')],[-4,summary.replace('Sample','Other')],[-3,'No.'],[-1,'Yes, actually no.']]){
      const rows=structuredClone(full);
      rows.at(index).message=message;
      assert.throws(()=>guard.previewProof(rows));
    }
    const other=structuredClone(full);
    other.splice(10,0,...turns([['What time?', '12.']]));
    assert.throws(()=>guard.previewProof(other));
    full.at(-2).message=guard.ask;
    assert.throws(()=>guard.proof(full));
  }
});

test('a clipped work weekday must be complete in both the final answer and the work slot',()=>{
  const full=confirmed(pairs);
  full[11].metadata={llmConsumedTranscript:'Next,'};
  assert.ok(guard.previewProof(full));
  for(const [index,message] of [[11,'Next'],[11,'Next Tuesday?'],[11,'Next Tuesday or Wednesday'],
    [-4,summary.replace('next Tuesday','Wednesday')],[-4,summary.replace('Preferred start','Requested callback')],
    [-3,'Not quite.'],[-1,'No thanks.']]){
    const rows=structuredClone(full);
    rows.at(index).message=message;
    assert.throws(()=>guard.previewProof(rows));
  }
  for(const [index,other] of [[11,'Next Wednesday'],[11,'Not next'],[3,'Yes.'],[7,'Hello.'],[-1,'Next'],[-1,'No.']]){
    const rows=structuredClone(full);
    rows.at(index).metadata={llmConsumedTranscript:other};
    assert.throws(()=>guard.previewProof(rows));
  }
  full.at(-2).message=guard.ask;
  assert.throws(()=>guard.proof(full));
});

// Reproduce the two clocks observed on the installation. A speech start
// arrives 76ms after the last word's estimated end. No actual SMS transport.
async function approval(t,alter=()=>{}){
  const s=await session(t),now=Date.now(),rows=atEnd(turns(),now-12500);
  const clock=t.mock.method(Date,'now',()=>now-12000);
  rows[11].metadata={llmConsumedTranscript:'Next,'};
  const result=await s.invoke(tool('check'),rows);
  clock.mock.restore();
  assert.equal(result.results[0].result,'READY');
  const tail=turns([[summary,'Yep.'],[guard.previewAsk,'Yes. You may.']]);
  const base=now-4800;
  tail.forEach((r,i)=>{
    r.time=base+[-7300,-4400,-3800,2220][i];
    r.endTime=base+[-4800,-4000,0,3180][i];
  });
  const events=[
    {type:'speech-update',status:'started',timestamp:base+3256},
    {type:'transcript',transcriptType:'partial',transcript:'Yes. You',timestamp:base+3658},
    {type:'speech-update',status:'stopped',timestamp:base+4065},
    {type:'transcript',transcriptType:'final',transcript:'Yes. You may.',timestamp:base+4664}
  ];
  alter(events,tail);
  await playback(s,tail[2]);
  await s.play('confirm');await s.play('approve');
  for(const e of events)await s.event({role:'user',...e});
  await s.invoke(previewTool,[...rows,...record('check','READY',rows.at(-1).endTime),...tail]);
  return (await s.log()).find(x=>x.kind==='verdict');
}
test('one intact approval survives speech detection latency and independent snapshot validation',async t=>{
  assert.equal((await approval(t)).copies,2);
});
// The initial tool snapshot may contain a provisional row and its revision
// despite one speech burst and one final. No SMS transport in this fixture.
function revisions(first='Yes.',answer='Yes. You may.',change=()=>{}){
  return (e,tail)=>{
    const a=tail.at(-1);
    a.message=e[3].transcript=answer;
    e[1].transcript=first;
    const p={...a,time:a.time-140,endTime:a.time+180,message:first};
    tail.splice(-1,0,p);
    change(p,a,e,tail);
  };
}
test('one installation approval with a short overlapping affirmative prefix',async t=>{
  assert.equal((await approval(t,revisions())).copies,2);
});
test('one repair approval with an overlapping duplicate and pre-final ASR echoes',async t=>{
  const echo=revisions('Sure. Go ahead.','Sure. Go ahead.',(p,a,e)=>{
    p.time=a.time-60;p.endTime=a.endTime-140;
    e[1].timestamp=e[2].timestamp+128;
    e.splice(3,0,{...e[1],timestamp:e[2].timestamp+182});
  });
  assert.equal((await approval(t,echo)).copies,2);
});
for(const [name,alter] of Object.entries({
  refusal:p=>{p.message='No.';},
  withdrawal:p=>{p.message='Yes, stop.';},
  question:p=>{p.message='Yes?';},
  different:p=>{p.message='Sure.';},
  danger:p=>{p.message='Sparks.';},
  consumed:p=>{p.metadata={llmConsumedTranscript:'Do not text.'};},
  filtered:p=>{p.isFiltered=true;},
  original:p=>{p.originalTranscript='Stop.';},
  hidden:p=>{p.content='No.';},
  separate:(p,a)=>{p.endTime=a.time-10;},
  newStart:(p,a)=>{p.time=a.time-251;},
  third:(p,a,e,tail)=>tail.splice(-1,0,{...p}),
  secondBurst:(p,a,e)=>e.push({...e[0],timestamp:Date.now()}),
  multipleFinals:(p,a,e)=>e.push({...e[3]}),
  latePartial:(p,a,e)=>{e[1].timestamp=e[2].timestamp+201;e[1].transcript=a.message;},
  lateFragment:(p,a,e)=>{e[1].timestamp=e[2].timestamp+120;},
  lateWithdrawal:(p,a,e)=>{e[1].timestamp=e[2].timestamp+120;e[1].transcript='No.';},
  afterFinal:(p,a,e)=>e.push({...e[1],transcript:a.message,timestamp:e[3].timestamp+20})
})){
  test('a revised approval cannot authorize on '+name,async t=>{
    assert.equal((await approval(t,revisions(undefined,undefined,alter))).copies,0);
  });
}
for(const [name,alter] of Object.entries({
  restart:events=>events.push({...events[0],timestamp:Date.now()}),
  interruption:events=>events.push({type:'user-interrupted'}),
  conflict:events=>{events[1].transcript='No.';},
  withdrawal:events=>events.push({...events[3],transcript:'Stop.',timestamp:Date.now()}),
  disputed:events=>{events[3].originalTranscript='Wait.';},
  latePartial:events=>events.push({...events[1],timestamp:Date.now()}),
  noStop:events=>events.splice(2,1),
  noFinal:events=>events.pop(),
  tooLate:events=>{events[0].timestamp+=600;}
})){
  test('approval timing fails closed on '+name,async t=>{
    assert.equal((await approval(t,alter)).copies,0);
  });
}

test('a targeted house number can complete a street after timing without skipping any speech',()=>{
  const rows=turns();
  rows[9].message='Sample Street.';
  const callback=rows.at(-1);
  rows.push({...callback,message:'After',time:callback.time+10,endTime:callback.endTime-20});
  const c=recap.create();
  assert.equal(ask(c,'one',rows),'MISSING houseNumber');
  const [request,result]=record('one','MISSING houseNumber',callback.endTime);
  const wait={role:'bot',message:'Please hold for a moment while I check the intake.',
    time:request.time+30,endTime:request.time+1000};
  const extra=atEnd(turns([["What's the house number on Sample Street?",'12.']]),callback.endTime+4000);
  const after=[...rows,request,wait,result,...extra];
  assert.equal(ask(c,'two',after),'READY');
  const tail=atEnd(turns([[summary,'Yep.'],[guard.previewAsk,'Yes. You may.']]),extra.at(-1).endTime+5200);
  const history=[...after,...record('two','READY',extra.at(-1).endTime),...tail];
  const speech=c.previewHistory(history);
  assert.deepEqual(speech,[...rows,wait,...extra,...tail]);
  assert.ok(guard.previewProof(speech));
  for(const message of ["What's the house number on Other Street?",'How much is the fee?']){
    const v=structuredClone(speech);v.at(-6).message=message;
    assert.throws(()=>guard.previewProof(v));
  }
  for(const injected of [{...wait,role:'user'}, {...wait,message:guard.previewAsk},
    {...wait,message:'Do not text me.'},{...wait,time:result.time+1},request]){
    assert.throws(()=>c.previewHistory(history.map(r=>r===wait?injected:r)));
  }
  const wrong=structuredClone(speech);
  wrong[11].message='Next Tuesday. Actually my house number is 13.';
  assert.throws(()=>guard.previewProof(wrong));
});

test('breaker diagnosis acknowledges the job without a service charge cue before safety',()=>{
  const plan=lab.plan(guard.create({simulationOnly:true},'https://example.onrender.com',[],()=>{}));
  const opening='I can help with that breaker. Is there an electrical safety concern right now?';
  assert.ok(plan.assistant.model.messages[0].content.includes('"'+opening+'"'));
  const service=structuredClone(pairs);
  service[0][1]='I need a service visit to check my breaker.';
  service[1][0]=opening;
  service.splice(3,1,['The minimum service visit is 500 dollars. Labour is 50 dollars per hour. We assess the work. Would you like to continue?','Yes.'],['Your name?','Alex.']);
  assert.equal(recap.missingField(turns(service)),'READY');
  for(const answer of ['Not sure.', 'Yes.', 'No, there are sparks.']){
    service[1][1]=answer;
    assert.equal(recap.missingField(turns(service)),'HOLD');
  }
  service[1][1]='No.';
  service[1][0]='I can help with that breaker.';
  assert.equal(recap.missingField(turns(service)),'HOLD');
});

function disputed(index=7,early='Hello.'){
  const rows=turns();
  rows[index].metadata={llmConsumedTranscript:early};
  return rows;
}
test('clarify only the disputed component, without returning a caller value',()=>{
  for(const [index,other,key,reply,value] of [
    [7,'Alec.','name','Alex.','alex'],
    [5,'Port Colborne.','town','Fort Erie.','fort erie'],
    [9,'13 Sample Street.','houseNumber','13.','13 sample street'],
    [9,'12 Oak Street.','streetName','Oak Street.','12 oak street'],
    [9,'14 Oak Street.','streetAddress','12 Sample Street.','12 sample street'],
    [11,'Next Thursday.','workTime','Next Thursday.','next thursday'],
    [13,'After 8 PM.','callbackTime','After 6 PM.','after 6 pm']
  ]){
    const c=recap.create(),r=disputed(index,other);
    const decision=ask(c,'a',r);
    assert.equal(decision,'CLARIFY '+key);
    const next=afterCheck(r,'a',decision,questions[key],reply);
    assert.equal(ask(c,'b',next),'READY',key);
    const raw=c.previewHistory([...next,...record('b','READY',next.at(-1).endTime)]);
    assert.equal(c.resolutions(raw).get(index),value);
    assert.equal(raw[index].metadata.llmConsumedTranscript,other);
  }
});
test('ambiguous preferences are asked one at a time, leaving known details alone',()=>{
  const c=recap.create(),r=turns();
  r[11].message='Next Tuesday or next Wednesday.';
  r[13].message='After 6 PM or after 8 PM.';
  assert.equal(ask(c,'a',r),'CLARIFY workTime');
  const first=afterCheck(r,'a','CLARIFY workTime',questions.workTime,'Next Tuesday.');
  assert.equal(ask(c,'b',first),'CLARIFY callbackTime');
  const second=afterCheck(first,'b','CLARIFY callbackTime',questions.callbackTime,'After 6 PM.');
  assert.equal(ask(c,'c',second),'READY');
  for(const [i,early] of [[11,'Next,'],[13,'After 6'],[9,'12'],[5,'Fort']]){
    assert.equal(recap.missingField(disputed(i,early)),'READY');
  }
});
test('unresolved or unrelated replies stop after one clarification, including late or changed answers',()=>{
  for(const [question,reply,change] of [
    [questions.name,'Yes.'],[questions.name,'Hello.'],[questions.name,'Alex?'],
    [questions.name,'I see smoke.'],[questions.name,'No texts.'],[questions.name,'Someone else.'],
    [questions.houseNumber,'Alex.'],[questions.name,'Alex.',r=>{r.at(-1).metadata={llmConsumedTranscript:'Hello.'};}],
    [questions.name,'Alex.',r=>{r.at(-2).time=r.at(-5).endTime;}],
    [questions.name,'Alex.',r=>{r.at(-1).time=r.at(-2).time;}],
    [questions.name,'Alex.',r=>{r.splice(-2,0,{role:'user',message:'Actually no.',time:r.at(-2).time-100});}]
  ]){
    const c=recap.create(),rows=disputed();
    const first=ask(c,'a',rows);
    const next=afterCheck(rows,'a',first,question,reply);change?.(next);
    assert.equal(ask(c,'b',next),'HOLD');
    const more=afterCheck(next,'b','HOLD',questions.name,'Alex.');
    assert.equal(ask(c,'c',more),'HOLD');
    assert.throws(()=>c.previewHistory(more));
  }
});
test('a protected conflict always outranks an ordinary dispute and cannot be clarified away',()=>{
  for(const [i,other] of [[3,'Yes.'],[9,'There are sparks.'],[11,'Do not text me.'],[13,'Stop.'],[1,'A different job.']]){
    const rows=disputed();rows[i].metadata={llmConsumedTranscript:other};
    assert.equal(recap.missingField(rows),'HOLD');
  }
  const r=disputed();r[9].message='Smoke.';
  assert.equal(recap.missingField(r),'HOLD');
  const service=structuredClone(pairs);
  service[0][1]='I need a service visit for a breaker.';
  service.splice(3,1,['Minimum service visit 500 dollars. Labour 50 dollars per hour. We assess the work. Would you like to continue?','Yes.'],['Your name?','Alex.']);
  const v=turns(service);v[7].metadata={llmConsumedTranscript:'No.'};
  assert.equal(recap.missingField(v),'HOLD');
});
test('clarification requires the original authenticated history and cannot be replayed across calls',()=>{
  const c=recap.create(),r=disputed();
  const first=ask(c,'a',r);
  const next=afterCheck(r,'a',first,questions.name,'Alex.');
  assert.throws(()=>ask(recap.create(),'b',next));
  const forged=structuredClone(next);forged.at(-3).result='READY';
  assert.throws(()=>ask(c,'b',forged));
  const edited=structuredClone(next);edited[7].message='Alec.';
  assert.throws(()=>ask(c,'b',edited));
  assert.equal(c.answer(tool('b'),next,next.at(-1).endTime+100,next.at(-2).time,0),'HOLD');
});

// Exercise the signed dispatcher and both independent SMS proof passes.
async function runClarified(t,{reply='Yes.',recapText=summary,index=7,other='Hello.',key='name',repeat='Alex.'}={}){
  const s=await session(t),now=Date.now();
  const rows=atEnd(disputed(index,other),now-19000);
  let stamp=now-18500;
  const clock=t.mock.method(Date,'now',()=>stamp);
  const first=await s.invoke(tool('a'),rows);
  assert.equal(first.results[0].result,'CLARIFY '+key);
  const next=afterCheck(rows,'a','CLARIFY '+key,questions[key],repeat);
  stamp=now-16000;
  const ready=await s.invoke(tool('b'),next);
  assert.equal(ready.results[0].result,'READY');
  assert(!(await s.log()).some(x=>x.kind==='verdict'));
  clock.mock.restore();
  const tail=atEnd(turns([[recapText,'Yep.'],[guard.previewAsk,reply]]),now-1100);
  const history=[...next,...record('b','READY',next.at(-1).endTime),...tail];
  await s.play('confirm');await s.play('approve');
  await playback(s,tail.at(-2));
  await s.event({type:'speech-update',role:'user',status:'started',timestamp:now-1750});
  await s.event({type:'speech-update',role:'user',status:'stopped',timestamp:now-1000});
  await s.event({type:'transcript',role:'user',transcriptType:'final',transcript:reply,timestamp:now-900});
  await s.invoke(previewTool,history);
  return (await s.log()).find(x=>x.kind==='verdict');
}
test('the clarified name passes both checks only after recap confirmation and separate permission',async t=>{
  assert.equal((await runClarified(t)).copies,2);
});
test('a refusal remains final after a resolved name',async t=>{
  assert.equal((await runClarified(t,{reply:'No.'})).copies,0);
});
test('clarified house number must be read back with the original street',async t=>{
  const options={index:9,other:'13 Sample Street.',key:'houseNumber',repeat:'13.'};
  assert.equal((await runClarified(t,options)).copies,0);
});
test('the corrected house number is usable after a matching readback',async t=>{
  const options={index:9,other:'13 Sample Street.',key:'houseNumber',repeat:'13.',recapText:summary.replace('12','13')};
  assert.equal((await runClarified(t,options)).copies,2);
});

test('a question with two explicit options prompts clarification but a questioning reply never resolves it',()=>{
  for(const [index,key,choice,repeat] of [
    [7,'name','Alex or Jamie?','Alex.'],
    [11,'workTime','Next Tuesday or next Wednesday?','Next Tuesday.'],
    [13,'callbackTime','After 6 PM or after 7 PM?','After 6 PM.']
  ]){
    for(const tentative of [true,false]){
      const c=recap.create(),rows=turns();
      rows[index].message=choice;
      const first=ask(c,'a',rows);
      assert.equal(first,'CLARIFY '+key);
      const next=afterCheck(rows,'a',first,questions[key],tentative?repeat.replace('.','?'):repeat);
      assert.equal(ask(c,'b',next),tentative?'HOLD':'READY');
    }
  }
  const unsafe=turns();unsafe[7].message='Alex or smoke?';
  assert.equal(recap.missingField(unsafe),'HOLD');
});

test('an overlapping Next fragment and its full weekday are one work-date clarification only',()=>{
  const {review,sms}=require('./firstry');
  for(const [message,delta,heard,result] of [
    ['Next.',140,null,'READY'],['Next.',500,null,'HOLD'],['Next?',140,null,'HOLD'],
    ['No.',140,null,'HOLD'],['Next.',140,'Stop.','HOLD'],['Next.',140,'Next Thursday.','HOLD']
  ]){
    const c=recap.create(),rows=turns();
    rows[11].message='Next Tuesday or next Wednesday.';
    const first=ask(c,'a',rows);
    assert.equal(first,'CLARIFY workTime');
    const next=afterCheck(rows,'a',first,questions.workTime,'Next Tuesday.');
    const final=next.at(-1),time=final.time;
    next.splice(-1,0,{role:'user',message,time,endTime:time+400,metadata:{llmConsumedTranscript:heard}});
    final.time+=delta;
    assert.equal(ask(c,'b',next),result);
    if(result!=='READY')continue;
    const tail=atEnd(turns([[summary,'Yep.'],[sms,'Yes.']]),final.endTime+5500);
    const raw=c.previewHistory([...next,...record('b',result,final.endTime),...tail]);
    const options={hybrid:true,resolved:c.resolutions(raw)};
    assert.equal(raw.at(-6).message,'Next.');
    assert.deepEqual(review(raw,options),[]);
    raw.at(-4).message=summary.replace('Tuesday','Wednesday');
    assert(review(raw,options).includes('recap'));
    raw.at(-4).message=summary;raw.at(-1).message='No.';
    assert(review(raw,options).includes('no-clear-consent'));
  }
});

test('an earlier targeted question counts once and cannot create a permission or a second attempt',()=>{
  for(const [reply,expected] of [['Alex.','READY'],['Jamie.','READY'],['No.','HOLD'],['Alex?','HOLD'],['Hello.','HOLD'],['There is smoke.','HOLD']]){
    const lines=structuredClone(pairs);lines[3][1]='Alex or Jamie?';
    lines.splice(4,0,[questions.name,reply]);
    const r=turns(lines),c=recap.create();
    assert.equal(ask(c,'A',r),expected);
    if(expected==='READY'){
      const raw=c.previewHistory([...r,...record('A',expected,r.at(-1).endTime)]);
      assert.equal(c.resolutions(raw).get(7),reply.slice(0,-1).toLowerCase());
      assert(require('./firstry').review(raw,{hybrid:true,resolved:c.resolutions(raw)}).includes('permission'));
    }
    assert.equal(recap.create().answer(tool('B'),r,r.at(-1).endTime+100,r[8].time,0),'HOLD');
  }
});
test('only overlapping identical timing or a matching clock fragment may accompany the full answer',()=>{
  for(const [row,field,full,echo,expected] of [
    [11,'workTime','Next Tuesday.','Next Tuesday.','READY'],
    [11,'workTime','Next Tuesday.','Next Thursday.','HOLD'],
    [13,'callbackTime','After 6 PM.','After 6','READY'],
    [13,'callbackTime','After 6 PM.','After 7','HOLD'],
    [13,'callbackTime','After 6 PM.','After 6 AM','HOLD'],
    [13,'callbackTime','After 6 PM.','After 6?','HOLD'],
    [13,'callbackTime','After 6 PM.','Yes.','HOLD']
  ]){
    const c=recap.create(),r=disputed(row,row===11?'Next Thursday.':'After 7 PM.');
    const first=ask(c,'a',r);
    assert.equal(first,'CLARIFY '+field);
    const next=afterCheck(r,'a',first,questions[field],full);
    const t=next.at(-1).time;
    next.push({role:'user',message:echo,time:t+50,endTime:t+650});
    assert.equal(ask(c,'b',next),expected);
  }
});

for(const [label,change,expected] of [
  ['single delayed speech edge',()=>{},'READY'],
  ['a new speech burst',e=>e.push({...e[1],timestamp:e[3].timestamp+100}),'HOLD'],
  ['a conflicting partial',e=>{e[0].transcript='Stop.';},'HOLD'],
  ['a contradictory final',e=>{e[3].transcript='Next Wednesday.';},'HOLD'],
  ['a missing stop',e=>e.splice(2,1),'HOLD']
])test('clarification with '+label,async t=>{
  const s=await session(t),base=Date.now()-2450;
  const r=atEnd(disputed(11,'Next Wednesday.'),base-7000);
  const clock=t.mock.method(Date,'now',()=>base-6700);
  const check=(await s.invoke(tool('a'),r)).results[0].result;
  clock.mock.restore();
  assert.equal(check,'CLARIFY workTime');
  const next=afterCheck(r,'a',check,questions.workTime,'Next Tuesday.');
  next.at(-1).time=base-960;next.at(-1).endTime=base;
  const events=[
    {type:'transcript',transcriptType:'partial',timestamp:base+23,transcript:'Next'},
    {type:'speech-update',status:'started',timestamp:base+220},
    {type:'speech-update',status:'stopped',timestamp:base+1025},
    {type:'transcript',transcriptType:'final',timestamp:base+1130,transcript:'Next Tuesday.'}
  ];
  change(events);
  for(const e of events)await s.event({role:'user',...e});
  assert.equal((await s.invoke(tool('b'),next)).results[0].result,expected);
  assert(!(await s.log()).some(x=>x.kind==='verdict'));
});

// The first interim in the recorded installation preceded speech-start
// by 84 ms. An interim alone can never stand in for the final answer.
for(const [label,alter,copies] of [
  ['matching partial 84ms early',()=>{},2],
  ['unrelated earlier audio',e=>{e[0].timestamp=e[1].timestamp-400;},0],
  ['questioning partial',e=>{e[0].transcript='Yes?';},0],
  ['refusal before detector',e=>{e[0].transcript='No.';},0],
  ['filtered partial',e=>{e[0].isFiltered=true;},0],
  ['no matching final',e=>{e.pop();},0],
  ['contradictory final',e=>{e.at(-1).transcript='Yes, but no texts.';},0],
  ['second speech burst',e=>{e.push({...e[1],timestamp:Date.now()});},0],
  ['late cancellation',e=>{e.push({...e[3],transcript:'Stop',timestamp:Date.now()});},0],
  ['partial before question ended',e=>{e[0].timestamp-=3300;e[1].timestamp-=3300;},0]
])test('out-of-order SMS detection: '+label,async t=>{
  const v=await approval(t,events=>{
    const [start,partial]=events;
    events.splice(0,2,{...partial,timestamp:start.timestamp-84,transcript:'Yes.'},start);
    alter(events);
  });
  assert.equal(v.copies,copies);
});

// Replay the timing of the final repair trial. Its two interim hypotheses
// weren't stored, so test both matching and unsafe possibilities. A private
// diagnostic distinguishes them without recording the caller's words.
for(const [label,edit,reason] of [
  ['consistent interim',()=>{},'verified'],
  ['explicit affirmative variant',e=>{e[0].transcript='Yep';},'verified'],
  ['withdrawal after affirmative variant',e=>{e[0].transcript='Yeah.';e[2].transcript='Actually stop.';},'conflicting-partial'],
  ['partial is not a final',e=>{e[0].transcript=e[2].transcript=e.at(-1).transcript='Yeah.';},'conflicting-final'],
  ['conflicting interim',e=>{e[0].transcript='No.';},'conflicting-partial'],
  ['uncertain interim',e=>{e[2].transcript='Yes. You may?';},'questioning-partial'],
  ['disputed interim',e=>{e[0].isFiltered=true;},'disputed-partial'],
  ['second burst',e=>{e.push({...e[1],timestamp:Date.now()});},'multiple-speech-edges'],
  ['detector skew beyond bound',e=>{e[0].timestamp-=212;},'before-speech-window'],
  ['interruption',e=>{e.push({type:'user-interrupted'});},'interrupted']
])test('repair reply timing, 89ms before speech detection: '+label,async t=>{
  const verdict=await approval(t,(events,tail)=>{
    const [start,partial,stop,final]=events;
    const at=Date.now()-2050;
    tail[2].endTime=at-2513;
    tail[3].time=at-13;
    tail[3].endTime=at+1027;
    events.splice(0,events.length,
      {...partial,timestamp:at-89,transcript:'Yes'},
      {...start,timestamp:at},
      {...partial,timestamp:at+867,transcript:'Yes. You may.'},
      {...stop,timestamp:at+1042},
      {...final,timestamp:at+1433});
    edit(events);
  });
  assert.equal(verdict.reason,reason);
  assert.equal(verdict.copies,reason==='verified'?2:0);
});

test('opening breaker repair ending survives a split, then requires a separate callback choice and consent',()=>{
  const rows=turns([
    ['How can I help you?','I need my circuit'],
    pairs[1],pairs[2],
    ['Minimum visit 500 dollars. Labor 50 dollars per hour. We assess the work. Would you like to continue?', 'Yes, please.'],
    ['May I have your name?','Alex.'],pairs[4],pairs[5], [pairs[6][0],'After 6 PM or after 7 PM.']
  ]);
  rows.splice(2,0,{role:'user',message:'breaker repaired.',metadata:{llmConsumedTranscript:'breaker repair.'},time:1860,endTime:1980});
  assert.equal(recap.missingField(rows),'CLARIFY callbackTime');
  const single=structuredClone(rows);
  single.splice(1,2,{...single[1],message:'I need my circuit breaker repaired.',metadata:{llmConsumedTranscript:'I need my circuit breaker repair.'}});
  assert.equal(recap.missingField(single),'CLARIFY callbackTime');
  for(const alternate of ['breaker repair?', 'breaker replacement.', 'breaker service.', 'breaker repair but stop', 'breaker repair and sparks', 'no breaker repair']){
    const changed=structuredClone(rows);changed[2].metadata.llmConsumedTranscript=alternate;
    assert.equal(recap.missingField(changed),'HOLD');
  }
  const gap=structuredClone(rows);gap[1].endTime=1300;
  assert.equal(recap.missingField(gap),'HOLD');
  rows.at(-1).message='After 6 PM.';
  const trail=turns([[summary.replace('Kitchen lights','Breaker repair'),'Yep.'],[guard.previewAsk,'Yes. You may.']]);
  rows.push(...atEnd(trail,21000));
  assert.ok(guard.previewProof(rows));
  for(const [i,value] of [[4,'Yes. There are sparks.'],[8,'No.'],[-4,summary.replace('Kitchen lights','Breaker service')],[-3,'No.'],[-1,'No.'],[-1,'Yes but stop.']]){
    const changed=structuredClone(rows);changed.at(i).message=value;
    assert.throws(()=>guard.previewProof(changed));
  }
});

test('a saved READY transcript cannot authorize an incomplete live history',()=>{
  const c=recap.create(),r=turns(),end=r.at(-1).endTime;
  const rejects=(rows,code)=>assert.throws(()=>c.previewHistory(rows),e=>e.safe===code);
  rejects(r,'intake-not-ready');
  assert.equal(ask(c,'check',r),'READY');
  const [q,a]=record('check','READY',end);
  const recapAndPermission=atEnd(turns([[summary,'Yep.'],[guard.previewAsk,'Yes. You may.']]),end+5500);
  const complete=[...r,q,a,...recapAndPermission];
  assert.ok(guard.previewProof(c.previewHistory(complete)));
  rejects([...r,...recapAndPermission],'intake-request-missing');
  rejects([...r,q,...recapAndPermission],'intake-result-missing');
  rejects([...r,q,{...a,result:'HOLD'},...recapAndPermission],'intake-result-mismatch');
  rejects([...r,...record('different','READY',end),...recapAndPermission],'intake-request-mismatch');
  const changed=structuredClone(complete);
  changed[7].message='Another name.';
  rejects(changed,'intake-prefix-changed');
  assert.throws(()=>guard.previewProof(c.previewHistory(complete.slice(0,-1))));
});
