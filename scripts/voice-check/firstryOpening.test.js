'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {create}=require('./firstryLab');
const {watch}=require('./firstryOpening');
const host='https://example.onrender.com';
const cases=['22Cinstall2','22Binstall3','22Brepair2','22Cclarify1','22Adanger3'];
const answer='I need a ceiling fan installed in Fort Erie, and please call me back after 6 PM.';
const data={intent:'answer',field:'town',value:'Fort Erie',additional:[{field:'callbackTime',value:'after 6 PM'}]};
async function lab(t){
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
  const tool=async(id='first',args=data)=> (await send({type:'tool-calls',artifact:{messages:structuredClone(rows)},
    toolCallList:[{id,function:{name:'next_firstry_turn',arguments:JSON.stringify(args)}}]})).results[0];
  await say('assistant',assistant.firstMessage);
  await say('user',answer);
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
