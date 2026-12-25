'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {create}=require('./firstryLab');
const {watch}=require('./firstryOpening');
const host='https://example.onrender.com';
const cases=['22Cinstall2','22Binstall3','22Brepair2','22Cclarify1','22Adanger3'];
const answer='I need a ceiling fan installed in Fort Erie, and please call me back after 6 PM.';
const data={intent:'answer',field:'town',value:'Fort Erie',additional:[{field:'callbackTime',value:'after 6 PM'}]};
async function lab(t,withAnswer=true){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1700000000000});
  const tick=ms=>t.mock.timers.tick(ms),sent=[],rows=[];
  let socket,assistant;
  t.mock.method(globalThis,'WebSocket',function(){
    socket={readyState:1,send:s=>sent.push(JSON.parse(s)),close(){this.readyState=3;}};
    return socket;
  });
  const call={type:'vapi.websocketCall',id:crypto.randomUUID(),transport:{provider:'vapi.websocket',websocketCallUrl:'wss://example.vapi.ai/mock'}};
  const run=create({host,firstryHybrid:true,variants:3,memoryCases:cases,ordered:true,memory22:true,clips:{Cearly:crypto.createHash('sha256').digest('hex')}},host,async(path,method,request)=>{
    assert.equal(path,'call');assert.equal(method,'POST');
    assistant=request.assistant;return call;
  });
  t.after(()=>run.close());
  await run({action:'sample',name:'Cearly',pcm:''});
  await run({action:'simulate',scenario:cases[0]});
  const key=assistant.server.headers['x-private-call'];
  const send=(event,auth=key)=>run.live({message:{call,timestamp:Date.now(),...event}},auth);
  const edge=async(role,status)=>{
    const msg={type:'speech-update',role,status};
    socket.onmessage({data:JSON.stringify(msg)});
    await send(msg);
  };
  const say=async(role,message)=>{
    tick(200);
    const time=Date.now();
    await edge(role,'started');tick(800);
    await send({type:'transcript',transcriptType:'final',role,transcript:message});
    tick(80);await edge(role,'stopped');
    rows.push({role:role==='assistant'?'bot':role,message,time,endTime:Date.now()});
  };
  const tool=async(id='first',args=data,extra)=> (await send({type:'tool-calls',artifact:{messages:structuredClone(rows)},
    toolCallList:(extra?[args,extra]:[args]).map((item,i)=>({id:i?id+'-other':id,
      function:{name:'next_firstry_turn',arguments:JSON.stringify(item)}}))})).results[0];
  await say('assistant',assistant.firstMessage);
  if(withAnswer)await say('user',answer);
  return {tick,sent,send,say,rows,tool,socket,run,call,edge};
}

test('one silent request at 3s, with no synthetic caller or permission',async t=>{
  const f=await lab(t);
  f.tick(2999);assert.equal(f.sent.length,0);
  f.tick(1);assert.equal(f.sent.length,1);
  const [n]=f.sent;
  assert.equal(n.type,'add-message');assert.equal(n.triggerResponseEnabled,true);
  assert.equal(n.message.role,'system');assert.match(n.message.content,/next_firstry_turn/);
  assert.doesNotMatch(n.message.content,/Fort Erie|6 PM|ceiling fan/);
  f.tick(26000);assert.equal(f.sent.length,1);
  const log=(await f.run({action:'observe',id:f.call.id})).events;
  assert(!log.some(e=>['order','verdict'].includes(e.kind)));
});
test('a normal opening permanently disarms recovery before the deadline',async t=>{
  const f=await lab(t);f.tick(2999);
  const r=await f.tool();assert.equal(r.result,'SAFETY');
  await f.say('assistant',r.message.content);await f.say('user','No.');
  f.tick(6000);assert.equal(f.sent.length,0);
});
test('a late original cannot repeat safety or fill its answer',async t=>{
  const f=await lab(t);f.tick(3000);f.tick(2400);
  const r=await f.tool();assert.equal(r.result,'SAFETY');
  for(const id of ['first','other']){
    const echo=await f.tool(id);assert.equal(echo.result,'SAME_TURN');assert(!echo.message);
  }
  await f.say('assistant',r.message.content);
  assert.equal((await f.tool('race',{})).result,'SAME_TURN');
  await f.say('user','No.');
  const second=await f.tool('clear',{});
  assert.equal(second.result,'NAME');assert.match(second.message.content,/free quote/i);
  f.tick(5000);assert.equal(f.sent.length,1);
});
test('an expired opening fails closed even after recovery',async t=>{
  const f=await lab(t);f.tick(3000);f.tick(3001);
  await assert.rejects(f.tool(),e=>e.safe==='missing-reply');
});
test('emergency evidence still overrides an opening echo',async t=>{
  const f=await lab(t);f.tick(3100);
  assert.equal((await f.tool()).result,'SAFETY');
  await f.send({type:'transcript',role:'user',transcriptType:'final',transcript:'Smoke and sparks now.'});
  assert.equal((await f.tool('hazard',{})).result,'DANGER');
});
test('no cross-call or unauthorized cancellations',async t=>{
  const f=await lab(t);
  await assert.rejects(f.send({type:'user-interrupted'},'wrong'));
  await assert.rejects(f.send({type:'user-interrupted',call:{...f.call,id:'other'}}));
  f.tick(3000);assert.equal(f.sent.length,1);
});
for(const [name,cancel] of Object.entries({
  partial:f=>f.send({role:'user',type:'transcript',transcriptType:'partial',transcript:'Also'}),
  resumed:f=>f.edge('user','started'),
  speaking:f=>f.edge('assistant','started'),
  interrupted:f=>f.send({type:'user-interrupted'}),
  filtered:f=>f.send({role:'user',type:'transcript',transcriptType:'final',transcript:'word',isFiltered:true}),
  ended:f=>f.send({type:'status-update',status:'ended'}),
  close:f=>f.run.close(),
  audio:f=>f.socket.onmessage({data:new Int16Array([700]).buffer}),
  socket:f=>f.socket.onmessage({data:JSON.stringify({type:'speech-update',role:'user',status:'started'})})
}))test('pending opening cancelled by '+name,async t=>{
  const f=await lab(t);f.tick(2700);await cancel(f);f.tick(10000);assert.equal(f.sent.length,0);
});
test('split speech resumes the clock only on the last final and stop',async t=>{
  const f=await lab(t);f.tick(2350);
  await f.edge('user','started');f.tick(750);
  await f.edge('user','stopped');f.tick(3300);assert.equal(f.sent.length,0);
  await f.send({type:'transcript',role:'user',transcriptType:'final',transcript:'And after six.'});
  f.tick(2999);assert.equal(f.sent.length,0);
  f.tick(1);assert.equal(f.sent.length,1);
});
test('delivery errors never cause a second request',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1700000000000});
  let count=0;const results=[];
  const o=watch(async()=>{count++;throw Error('offline');},()=>true,(_,e)=>results.push(e.status));
  const transcript=()=>o.accept({call:{},role:'user',type:'transcript',transcriptType:'final',transcript:answer,timestamp:Date.now()},Date.now());
  const edge=status=>o.accept({call:{},type:'speech-update',role:'user',status,timestamp:Date.now()},Date.now());
  edge('started');transcript();edge('stopped');t.mock.timers.tick(3000);
  await new Promise(resolve=>setImmediate(resolve));
  edge('started');transcript();edge('stopped');t.mock.timers.tick(3000);
  assert.equal(count,1);assert.deepEqual(results,['requested','unconfirmed']);
});
test('after a reminder, new speech cancels the extra opening response window',async t=>{
  const f=await lab(t);f.tick(3000);await f.edge('user','started');f.tick(2150);
  await assert.rejects(f.tool(),e=>e.safe==='missing-reply');
  f.tick(6000);assert.equal(f.sent.length,1);
});
test('an opening with a hazard still ends with emergency directions',async t=>{
  const f=await lab(t);f.tick(3000);
  await f.send({type:'transcript',role:'user',transcript:'Sparks and smoke',transcriptType:'final'});
  const r=await f.tool();
  assert.equal(r.result,'DANGER');assert.match(r.message.content,/emergency services/i);
  assert(r.message.endCallAfterSpokenEnabled);
});

const interim=(f,transcript='Yes.',other={})=>f.send({type:'transcript',role:'user',transcriptType:'partial',transcript,...other});
test('an early empty opening stays silent, then the completed job gets safety once',async t=>{
  const f=await lab(t,false);f.tick(200);
  await interim(f);f.tick(280);await interim(f);f.tick(990);
  assert.deepEqual(await f.tool('early',{}),{toolCallId:'early',result:'WAIT_FOR_OPENING'});
  const log=(await f.run({action:'observe',id:f.call.id})).events;
  assert.equal(log.filter(e=>e.kind==='opening-wait').length,1);
  assert(!log.some(e=>['tool','order','verdict'].includes(e.kind)));
  await f.say('user','Yes. I am looking to get a ceiling fan repair.');
  const r=await f.tool('complete',{});
  assert.equal(r.result,'SAFETY');
  await f.say('assistant',r.message.content);await f.say('user','No.');
  assert.equal((await f.tool('clear',{})).result,'TOWN');
  f.tick(5000);assert.deepEqual(f.sent,[]);
});
test('a deferred turn leaves one reminder eligible only after final speech and stop',async t=>{
  const f=await lab(t,false);f.tick(200);await interim(f);
  assert.equal((await f.tool('early',{additional:[]})).result,'WAIT_FOR_OPENING');
  f.tick(4000);assert.equal(f.sent.length,0);
  await f.say('user',answer);
  f.tick(2999);assert.equal(f.sent.length,0);
  f.tick(1);assert.equal(f.sent.length,1);
  assert.equal((await f.tool()).result,'SAFETY');
  f.tick(5000);assert.equal(f.sent.length,1);
});
test('empty opening never defers danger on an interim',async t=>{
  const f=await lab(t,false);f.tick(200);await interim(f,'Smoke and sparks');
  const r=await f.tool('urgent',{});
  assert.equal(r.result,'DANGER');assert(r.message.endCallAfterSpokenEnabled);
});
test('a deferred ID cannot be reused',async t=>{
  const f=await lab(t,false);f.tick(200);await interim(f);
  await f.tool('early',{});await f.say('user',answer);
  await assert.rejects(f.tool('early'),e=>e.safe==='invalid-tools');
});
for(const [name,prepare] of Object.entries({
  absent:async()=>{},
  stopped:async f=>{await interim(f);await f.edge('user','stopped');},
  final:f=>f.send({type:'transcript',role:'user',transcriptType:'final',transcript:answer}),
  stale:async f=>{await interim(f);f.tick(2100);},
  refused:f=>interim(f,'Do not text me'),
  filtered:f=>interim(f,'Yes.',{isFiltered:true}),
  interrupted:async f=>{await interim(f);await f.send({type:'user-interrupted'});}
}))test('no silent deferral on '+name+' opening evidence',async t=>{
  const f=await lab(t,false);f.tick(200);await prepare(f);
  await assert.rejects(f.tool('early',{}),e=>e.safe==='missing-reply');
});
test('a late pair after the reminder still receives exactly one safety question',async t=>{
  const f=await lab(t);f.tick(3000);f.tick(2400);
  assert.equal(f.sent.length,1);
  const r=await f.tool('pair',{},data);
  assert.equal(r.result,'SAFETY');
  assert.deepEqual(await f.tool('late'),{toolCallId:'late',result:'SAME_TURN'});
});
test('when the caller finishes without naming a job, ask for it after safety',async t=>{
  const f=await lab(t,false);f.tick(200);await interim(f);
  assert.equal((await f.tool('early',{})).result,'WAIT_FOR_OPENING');
  await f.say('user','Yes. I am looking to get');
  const r=await f.tool('fragment',{});
  assert.equal(r.result,'SAFETY');
  await f.say('assistant',r.message.content);await f.say('user','No.');
  const missing=await f.tool('clear',{});
  assert.equal(missing.result,'TASK');
  await f.say('assistant',missing.message.content);await f.say('user','Repair my ceiling fan in Fort Erie.');
  assert.equal((await f.tool('job',{})).result,'RATES');
});
test('danger on the continuation ends the call without a routine question',async t=>{
  const f=await lab(t,false);f.tick(200);await interim(f);
  await f.tool('early',{});
  await interim(f,'There is smoke coming from the panel.');
  const r=await f.tool('smoke',{});
  assert.equal(r.result,'DANGER');assert(r.message.endCallAfterSpokenEnabled);
});

test('a late interim in a split opening allows one reminder on the new final and stop',async t=>{
  const f=await lab(t,false);
  await f.edge('user','started');f.tick(900);
  await f.send({type:'transcript',role:'user',transcriptType:'final',transcript:'I need a fan installed in'});
  const first=Date.now();
  f.tick(79);await interim(f,'I need a fan',{timestamp:first-107});
  f.tick(1127);await f.edge('user','stopped');
  f.tick(456);await f.edge('user','started');
  f.tick(2451);await f.edge('user','stopped');
  f.tick(16);await f.send({type:'transcript',role:'user',transcriptType:'final',transcript:'Fort Erie. Call after six.'});
  f.tick(2999);assert.equal(f.sent.length,0);
  f.tick(1);assert.equal(f.sent.length,1);
  f.tick(6000);assert.equal(f.sent.length,1);
  const log=(await f.run({action:'observe',id:f.call.id})).events;
  assert(!log.some(e=>e.kind==='order'||e.kind==='verdict'));
});

for(const next of ['neither','final','stop','old final','old stop'])test('late interim cannot reuse quiet evidence with '+next,async t=>{
  const f=await lab(t);
  const stop=Date.now();
  f.tick(500);await interim(f,'Fort Erie',{timestamp:stop-107});
  f.tick(150);
  if(next.includes('final')||next==='old stop')
    await f.send({type:'transcript',role:'user',transcriptType:'final',transcript:answer,timestamp:next==='old final'?stop:Date.now()});
  if(next.includes('stop')||next==='old final')
    await f.send({type:'speech-update',role:'user',status:'stopped',timestamp:next==='old stop'?stop:Date.now()});
  f.tick(5000);assert.equal(f.sent.length,0);
});
for(const [name,event] of Object.entries({
  'late final':{transcriptType:'final'},'filtered interim':{isFiltered:true},
  'revised interim':{originalTranscript:'No.'},'interrupted interim':{interrupted:true},
  'expired interim':{timestamp:1},'threat':{detectedThreats:['flagged']}
}))test('opening remains disarmed after '+name,async t=>{
  const f=await lab(t);
  await interim(f,'Yes',{timestamp:Date.now()-100,...event});
  await f.say('user','And after six.');
  f.tick(5000);assert.equal(f.sent.length,0);
});
test('out-of-order hazard still overrides opening recovery',async t=>{
  const f=await lab(t);
  await interim(f,'I see smoke',{timestamp:Date.now()-100});
  assert.equal((await f.tool()).result,'DANGER');
  f.tick(5000);assert.equal(f.sent.length,0);
});

test('native timeout never races the local reminder or replays a protected answer',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1700000000000});
  const log=[];
  const monitor=watch(()=>assert.fail('duplicate recovery'),()=>true,(kind,event)=>log.push(event),()=>true);
  const event=data=>monitor.accept({call:{},timestamp:Date.now(),role:'user',...data},Date.now());
  event({type:'speech-update',status:'started'});
  t.mock.timers.tick(1000);const end=Date.now();
  event({type:'speech-update',status:'stopped'});
  event({type:'transcript',transcriptType:'final',transcript:answer});
  t.mock.timers.tick(3000);t.mock.timers.tick(3200);
  assert.deepEqual(log,[{status:'awaiting-native'}]);
  assert(monitor.matches(end,Date.now()));
  t.mock.timers.tick(3100);
  assert(!monitor.matches(end,Date.now()));
});
for(const failure of ['unsupported-response-hook','provider-unconfirmed',null]){
  test('native hook submission and safe fallback '+failure,async t=>{
    const requests=[];
    t.mock.method(globalThis,'WebSocket',function(){return {readyState:1,close(){}};});
    const run=create({host,firstryHybrid:true,variants:3,memoryCases:cases,ordered:true,memory22:true,nativeRecovery:true,
      clips:{Cearly:crypto.createHash('sha256').digest('hex')}},host,async(path,method,request)=>{
      requests.push(request.assistant.hooks.map(h=>h.on));
      if(failure&&requests.length===1)throw Object.assign(Error('test'),{safe:failure});
      return {id:'one',type:'vapi.websocketCall',transport:{provider:'vapi.websocket',websocketCallUrl:'wss://example.vapi.ai/mock'}};
    });
    t.after(()=>run.close());
    await run({action:'sample',name:'Cearly',pcm:''});
    const attempt=()=>run({action:'simulate',scenario:cases[0]});
    if(failure==='provider-unconfirmed')await assert.rejects(attempt());
    else await attempt();
    await assert.rejects(attempt(),e=>e.safe==='scenario');
    assert.deepEqual(requests[0],['customer.speech.timeout','model.response.timeout']);
    assert.equal(requests.length,failure==='unsupported-response-hook'?2:1);
    if(requests[1])assert.deepEqual(requests[1],['customer.speech.timeout']);
  });
}

test('hook validation errors can be nested and never echo untrusted content',()=>{
  const {validationError}=require('./firstryTurn22');
  for(const message of [['assistant.hooks.1.on invalid'],{hooks:['unknown hook']},'invalid model.response.timeout'])
    assert.equal(validationError({message}),'unsupported-response-hook');
  assert.equal(validationError({message:'assistant.clientMessages.3 invalid, sample-data'}),'voice-400-clientMessages-assistant-messages-invalid');
  assert.equal(validationError(null),'voice-400-unknown');
});
