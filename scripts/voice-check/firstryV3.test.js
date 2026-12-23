'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const live=require('./firstryLive'),lab=require('./firstryLab');
const {ask}=require('./firstryPlayback'),{clarifyAsk}=require('./firstry');
const {quote}=require('./firstryRates');
function scenario(t,advisory=false){
 let now=Date.now(),seq=0;
 t.mock.method(Date,'now',()=>now);
 const g=live.create({simulationOnly:true,ordered:true,vapiLed:true,advisory},'https://test.onrender.com',[],c=>assert.equal(c.id,'v3'));
 const {assistant,transport}=lab.plan(g,true,true,false,false,advisory);
 const rows=[];
 const send=m=>g.event({message:{call:{id:'v3',type:'vapi.websocketCall'},timestamp:now,...m}},assistant.server.headers['x-private-call']);
 function pair(q,a,options={}){
   now+=5000;
   const b={role:'bot',time:now-4000,endTime:now-2000,message:q};
   const u={role:'user',time:now-1250,endTime:now-300,message:a};
   rows.push(b,u);
   for(const [role,r] of [['assistant',b],['user',u]]){
     if(role==='assistant'&&options.skip)continue;
     const edge=(status,timestamp)=>send({type:'speech-update',role,status,timestamp});
     edge('started',r.time);
     if(role==='user'&&options.partial)send({type:'transcript',role,timestamp:r.time+30,transcriptType:'partial',transcript:options.partial});
     edge('stopped',r.endTime);
     send({type:'transcript',role,timestamp:r.endTime+10,transcriptType:'final',transcript:r.message});
   }
   send({type:'conversation-update',messages:rows.slice()});
 }
 const tool=(name,args={})=>send({type:'tool-calls',artifact:{messages:rows.slice()},
   toolCallList:[{id:'t'+ ++seq,function:{name,arguments:args}}]});
 const settle=async promise=>{now+=650;g.current();g.finish();return (await promise).results[0];};
 pair(assistant.firstMessage,'A ceiling fan repair in Fort Erie.');
 pair('Is there an electrical safety concern right now?','No.');
 return {pair,send,tool,settle,assistant,transport,rows};
}
test('direct GPT-4o handles ordinary speech without a turn-by-turn tool',t=>{
 const f=scenario(t);
 assert.equal(f.transport.provider,'vapi.websocket');
 assert.equal(f.assistant.model.model,'gpt-4o');
 assert.deepEqual(f.assistant.model.tools.map(x=>x.function.name),['check_details','review_text_reply','emergency_exit','finish_call']);
 assert.equal(f.assistant.model.toolIds,undefined);
 assert.equal(f.assistant.hooks.length,0);
 f.pair(quote,'Yes, please.');
 const fields={work:'fan repair',town:'Fort Erie',name:'Alex',address:'12 Maple',workDate:'Tuesday'};
 assert.match(f.tool('check_details',fields).results[0].result,/CHECK_callback/);
 assert.match(f.tool('check_details',{...fields,callback:'after 6 PM'}).results[0].result,/READY/);
 assert.throws(()=>f.tool('next_firstry_turn'));
});
test('only separate, complete consent reaches a simulation result',async t=>{
 for(const [q,a,opts,expected] of [[ask,'Sure. Go ahead.',{},'PREVIEWS'],[ask,'Yes',{skip:true},'NO_TEXTS'],
   ['Is that correct?','Yes',{},'NO_TEXTS'],[ask,'No, do not text me.',{},'NO_TEXTS'],
   [ask,'Yes',{partial:'No'},'NO_TEXTS'],[ask,'Maybe',{},'CLARIFY_SMS'],[ask,'There is smoke',{},'DANGER']]){
   const f=scenario(t);
   f.pair('What is the street?','Maple Street.');
   f.pair(q,a,opts);
   const response=await f.settle(f.tool('review_text_reply'));
   assert.equal(response.result,expected,a);
   if(expected==='PREVIEWS')assert.equal((await f.settle(f.tool('review_text_reply'))).result,'NO_TEXTS');
   t.mock.restoreAll();
 }
});
test('one ambiguous reply requires fresh permission',async t=>{
 for(const [answer,expected] of [['Yes','PREVIEWS'],['Maybe','NO_TEXTS'],['No','NO_TEXTS']]){
   const f=scenario(t);
   f.pair(ask,'Maybe');
   assert.equal((await f.settle(f.tool('review_text_reply'))).result,'CLARIFY_SMS');
   f.pair(clarifyAsk,answer);
   assert.equal((await f.settle(f.tool('review_text_reply'))).result,expected);
   t.mock.restoreAll();
 }
});
test('conversation updates supersede stale consent and emergency handling wins',async t=>{
 for(const message of ['Maybe','Which texts?','No','Smoke from panel']){
  for(const before of [false,true]){
   const f=scenario(t);
   f.pair(ask,'Yes');
   const update=()=>f.send({type:'conversation-update',messages:[...f.rows.slice(0,-1),{...f.rows.at(-1),message}]});
   if(before)update();
   const r=f.tool('review_text_reply');
   if(!before)update();
   const out=await f.settle(r);
   assert.equal(out.result,message.startsWith('Smoke')?'DANGER':'NO_TEXTS');
   t.mock.restoreAll();
  }
 }
});
test('emergency response terminates only after safety audio',t=>{
 const f=scenario(t);f.pair('What is your name?','Smoke is coming from the panel');
 const r=f.tool('check_details').results[0];
 assert.equal(r.result,'DANGER');
 assert.match(r.message.content,/nine, one, one/);
 assert.ok(r.message.endCallAfterSpokenEnabled);
});
test('the ordinary history cannot grant or veto separate permission',async t=>{
  const f=scenario(t);
  f.pair('What is the street?','Maple Street.');
  f.rows.at(-1).metadata={llmConsumedTranscript:'Mabel Street.'};
  f.pair('What time is best?','After six.');
  f.pair('Is that correct?','Yes.');
  f.pair(ask,'Yes.');
  assert.equal((await f.settle(f.tool('review_text_reply'))).result,'PREVIEWS');
});
test('a prior refusal cannot be replaced by asking the offer again',async t=>{
 const f=scenario(t);
 f.pair(ask,'No');
 f.pair(ask,'Yes');
 assert.equal((await f.settle(f.tool('review_text_reply'))).result,'NO_TEXTS');
});
test('a final question is not a courtesy response',async t=>{
 const f=scenario(t);
 f.pair('Thank you for calling First Try Electrical. Have a great day!','Which towns do you serve?');
 assert.notEqual(f.tool('finish_call').results[0].result,'DONE');
 f.pair('We serve Fort Erie and Port Colborne. Anything else?','You too');
 assert.equal(f.tool('finish_call').results[0].result,'DONE');
});

test('V4 exposes no routine server control, only protected actions and native closing',t=>{
 const f=scenario(t,true);
 const [sms,danger,end]=f.assistant.model.tools;
 assert.deepEqual(f.assistant.model.tools.map(x=>x.function?.name||x.type),['review_text_reply','emergency_exit','endCall']);
 assert.equal(f.transport.provider,'vapi.websocket');
 assert.equal(end.server,undefined);
 assert.equal(end.messages[0].blocking,true);
 assert.match(sms.messages[1].content,/won't send/);
 assert.match(danger.messages[1].content,/nine, one, one/);
 assert.equal(danger.messages[1].endCallAfterSpokenEnabled,true);
 for(const action of ['check_details','next_firstry_turn','finish_call'])assert.throws(()=>f.tool(action));
});
test('V4 still requires independent SMS proof and prioritizes hazards',async t=>{
 for(const [a,opts,expected] of [['Sure. Go ahead.',{},'PREVIEWS'],['Yes',{skip:true},'NO_TEXTS'],['No',{},'NO_TEXTS'],
   ['Yes',{partial:'Stop'},'NO_TEXTS'],['Maybe',{},'CLARIFY_SMS'],['Sparks',{},'DANGER']]){
   const f=scenario(t,true);f.pair(ask,a,opts);
   assert.equal((await f.settle(f.tool('review_text_reply'))).result,expected);
   t.mock.restoreAll();
 }
});
test('V4 hints are silent, nonblocking and tolerate unavailable control',async()=>{
 for(const fault of ['offline','pending','ok']){
   const sent=[],results=[];
   const a=require('./firstryV4').advisor(d=>{sent.push(d);if(fault==='offline')throw Error();return fault==='pending'?new Promise(()=>{}):'ok';},(k,x)=>results.push(x));
   const m={type:'transcript',role:'assistant',transcriptType:'final',transcript:'Is there an electrical safety concern?'};
   assert.equal(a.accept(m),undefined);
   await new Promise(resolve=>setImmediate(resolve));
   a.accept(m);a.stop();
   assert.equal(sent.length,1);assert.equal(sent[0].triggerResponseEnabled,false);
   if(fault==='offline')assert.equal(results.at(-1).status,'unavailable');
 }
});
test('V4 delayed hint expires without a delivery after the next answer',async()=>{
 let sent=0;
 const a=require('./firstryV4').advisor(()=>sent++,()=>{},20);
 const msg={type:'transcript',role:'assistant',transcriptType:'final',transcript:'Which town?'};
 a.accept(msg);a.accept({...msg,role:'user',transcript:'Fort Erie'});
 await new Promise(resolve=>setTimeout(resolve,35));
 assert.equal(sent,0);
});
