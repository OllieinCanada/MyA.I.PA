'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {operator}=require('./service');
const {ask,proof,label,stage,bodies}=require('./firstryLive');
const cfg=require('./firstry.json');
const id=crypto.randomUUID;
function fixture(reply='Sure, go ahead.'){
 const now=Date.now()-22000;
 return ['How can I help?', 'I need some wiring','Is there an electrical safety concern right now?', "I don't think so.", 'Is there any immediate danger, yes or no?', 'No.', 'What needs wiring?', 'New kitchen lights installed.', 'Which town?', 'Fort Erie', 'We offer a free quote. May I have your name?', 'Dave','What is the house number and street name?', '12 Maple Street','When should the work start?', 'Next Tuesday', 'What time is best for the team to call you back?', 'Between 3 and 4 PM','Kitchen lights at 12 Maple Street in Fort Erie. Preferred start next Tuesday. Requested callback between 3 and 4 PM. Is that correct?', 'Yep.',ask,reply]
 .map((message,i)=>({role:i%2?'user':'bot',message,time:now+1000*i,endTime:now+1000*i+750}));
}
test('full permission and separate callback are mandatory',()=>{
 assert.ok(proof(fixture()));
 for(const s of ['No','Sure, go ahead but wait','Maybe','Yes?','Yes, actually no','No thanks','Sure go ahead only one'])assert.throws(()=>proof(fixture(s)));
 for(const [idx,s] of [[5,'Maybe'],[7,'sparks'],[9,'Fonthill'],[19,'Not sure'],[20,'Is it okay?'],[20,'Details. '+ask]]){
  const r=fixture();r[idx].message=s;assert.throws(()=>proof(r));
 }
});
async function setup(hybridPhone=false){
 const c={firstry:true,hybridPhone,inCallSms:true,prior:id(),assistant:id(),phone:id(),toolIds:[id()],
  from:'+14165550121',to:'+14165550122',stage,permission:ask,qaLabel:label,
  name:cfg.name,first:cfg.firstMessage,prompt:crypto.createHash('sha256').update(cfg.instructions).digest('hex')};
 const call={type:'outboundPhoneCall',id:id(),assistantId:c.assistant,phoneNumberId:c.phone,customer:{number:c.to},status:'in-progress'};
 const sent=[];let plan;
 const sid='test';
 async function vapi(path,method,body){
  if(path==='call'){plan=body;return call;}
  if(path==='call/'+c.prior)return {...call,id:c.prior,status:'ended'};
  if(path==='call/'+call.id)return call;
  if(path==='phone-number/'+c.phone)return {id:c.phone,number:c.from,status:'active',provider:'twilio'};
  if(path==='assistant/'+c.assistant)return {id:c.assistant,name:cfg.name,voice:cfg.voice,firstMessage:cfg.firstMessage,
    model:{provider:'openai',model:'gpt-4o',toolIds:c.toolIds,messages:[{content:cfg.instructions}]}};
  if(path==='tool/'+c.toolIds[0])return {...cfg.llm.tools[1],id:c.toolIds[0]};
  throw Error('unsafe route');
 }
 async function twilio(path,params,send){
  if(path==='IncomingPhoneNumbers')return {incoming_phone_numbers:[{account_sid:sid,phone_number:c.from,capabilities:{sms:true,voice:true}}]};
  if(path==='Messages'&&!send)return {messages:[]};
  if(send){
   assert.equal(params.To,c.to);assert.equal(params.From,c.from);assert.equal(params.Body,bodies[sent.length]);
   sent.push(params);return {account_sid:sid,sid:'SM'+String(sent.length).padStart(32,'0'),from:c.from,to:c.to,status:'queued'};
  }
  return {account_sid:sid,sid:path.split('/')[1],from:c.from,to:c.to,status:'delivered'};
 }
 const run=operator(c,'https://example.onrender.com',{sid,vapi,twilio});
 const auth={appEnabled:true,checkedAt:Date.now()};
 await run({action:'preflight',...auth});await run({action:'dial',...auth});
 await assert.rejects(run({action:'dial',...auth}));
 const opts=plan.assistantOverrides;
 assert(!opts.model.messages[0].content.includes('preview_pair'));
 assert(opts.model.messages[0].content.includes(ask));
 assert.equal(opts.model.tools.length,hybridPhone?2:1);
 const key=opts.server.headers['x-private-call'];
 const live=m=>run.live({message:{call,timestamp:Date.now(),...m}},key);
 const rows=fixture(),tool={id:id(),function:{name:stage,arguments:{}}};
 const request={type:'tool-calls',artifact:{messages:rows},toolCallList:[tool]};
 const transcript={type:'transcript',role:'user',transcriptType:'final',transcript:rows.at(-1).message};
 return {run,live,request,transcript,auth,sent,call,opts};
}
test('signed control gates both test copies and verifies independent receipts',async()=>{
 const {run,live,request,transcript,auth,sent}=await setup();
 live(transcript);const response=live(request);
 assert(!((await run({action:'watch'})).ready));
 await new Promise(r=>setTimeout(r,550));assert((await run({action:'watch'})).ready);
 assert.equal(sent.length,0);await run({action:'pair',...auth});
 assert.equal(sent.length,2);
 assert((await response).results[0].message.content.includes('First Try Electrical'));
 assert((await run({action:'receipts'})).every(r=>r.status==='delivered'&&r.deliveredBy));
 await assert.rejects(run({action:'pair',...auth}));
});
test('withdrawal or missing final never enables either leg',async()=>{
 const {run,live,request,transcript,auth,sent}=await setup();
 const response=live(request);await assert.rejects(run({action:'pair',...auth}));
 live({...transcript,transcript:'No'});await response;
 await assert.rejects(run({action:'pair',...auth}));assert.equal(sent.length,0);
});

// Reproduce Vapi's observed 343 ms lead and overlapping transcripts with
// invented contact data. No message, phone or live event is sent to a provider.
async function earlyRequest(){
 const ctx=await setup();
 const {request,live}=ctx;
 const rows=request.artifact.messages;
 rows.pop();
 rows.splice(8,4,rows[10],rows[11],rows[8],rows[9]);
 rows[11].metadata={llmConsumedTranscript:'Fort Erie. Erie.'};
 rows[17].message='Uh, between 3 and 4 PM.';
 rows[20].message=ask.replace('two texts','2 texts');
 const at=Date.now()-1600;
 rows.forEach((r,i)=>{r.time=at-21800+i*1000;r.endTime=r.time+750;});
 const stageRow={role:'tool_calls',time:at,toolCalls:request.toolCallList};
 const first={role:'user',message:'Sure.',time:at+343,endTime:at+583};
 const answer={role:'user',message:'Sure. Go ahead.',time:at+483,endTime:at+1363};
 const update={type:'conversation-update',messages:structuredClone([...rows,stageRow,first,answer])};
 const response=live({...request,artifact:{messages:[...rows,stageRow]}});
 return {...ctx,update,response,at};
}
test('early request waits for the same question, updated reply and final transcript',async()=>{
 const {live,run,update,transcript,response,auth,sent,at}=await earlyRequest();
 await assert.rejects(run({action:'pair',...auth}));
 live({...transcript,transcript:'Sure.',timestamp:at+583});
 live(update);
 assert.equal((await run({action:'watch'})).ready,false);
 live(transcript);
 assert.equal((await run({action:'watch'})).ready,false);
 await new Promise(r=>setTimeout(r,550));
 assert.equal((await run({action:'watch'})).ready,true);
 assert.equal(sent.length,0);
 await run({action:'pair',...auth});
 await response;
 assert.equal(sent.length,2);
 await assert.rejects(run({action:'pair',...auth}));
});
test('a final alone cannot authorize an early request, nor can a snapshot alone',async()=>{
 for(const mode of ['snapshot','transcript']){
  const {live,run,update,transcript,response,auth,sent}=await earlyRequest();
  live(mode==='snapshot'?update:transcript);
  await new Promise(r=>setTimeout(r,550));
  await assert.rejects(run({action:'pair',...auth}));
  await run({action:'hold'});await response;assert.equal(sent.length,0);
 }
});
test('an early tool never overrides safety, mixed speech, a different turn, opt-out or a changed history',async()=>{
 for(const change of [
  rows=>{rows[5].message='There is smoke.';},
  rows=>{rows[20].message='May I send something?';},
  rows=>{rows.at(-2).message='No';},
  rows=>{rows.at(-1).message='Sure, but no texts';},
  rows=>{rows.at(-1).time=rows.at(-2).endTime+1;},
  rows=>{rows.at(-1).metadata={llmConsumedTranscript:'Stop'};},
  rows=>{rows.at(-3).toolCalls[0].id=id();},
  rows=>{rows.push({...rows.at(-1),message:'No'});}
 ]){
  const {live,run,update,transcript,response,auth,sent}=await earlyRequest();
  change(update.messages);live(update);live(transcript);
  await assert.rejects(run({action:'pair',...auth}));
  assert.notEqual((await run({action:'watch'})).reason,'settling');
  await response;assert.equal(sent.length,0);
 }
});
test('user interruption or late refusal withdraws readiness before submission',async()=>{
 for(const event of [{type:'user-interrupted'},{type:'transcript',role:'user',transcriptType:'final',transcript:'Actually stop.'}]){
  const {live,run,update,transcript,response,auth,sent}=await earlyRequest();
  live(update);live(transcript);
  await new Promise(r=>setTimeout(r,550));
  assert((await run({action:'watch'})).ready);
  live(event);
  await assert.rejects(run({action:'pair',...auth}));
  await response;assert.equal(sent.length,0);
 }
});
test('a late town must still be supported and independently confirmed, even with a harmless echo',()=>{
 const rows=fixture();
 rows.splice(8,4,rows[10],rows[11],rows[8],rows[9]);
 rows[11].metadata={llmConsumedTranscript:'Fort Erie. Erie.'};
 rows[17].message='Um, between 3 and 4 PM.';
 assert.ok(proof(rows));
 for(const [i,message] of [[5,'Not sure'],[11,''],[11,'Welland'],[11,'Fort Erie?'],[11,'Port Colborne'],
     [17,'Uh, between 4 and 5 PM'],[19,'No'],[21,'Sure, go ahead?']]){
  const r=structuredClone(rows);r[i].message=message;assert.throws(()=>proof(r));
 }
 rows[11].metadata.llmConsumedTranscript='Fort Erie. Actually Welland.';
 assert.throws(()=>proof(rows));
});
test('number prefix and plural callback still require an exact street, confirmed timing and explicit consent',()=>{
 const r=fixture();
 r[13].metadata={llmConsumedTranscript:'12'};
 r[18].message=r[18].message.replace('Requested callback','Requested callbacks');
 assert.ok(proof(r));
 for(const [idx,msg] of [[13,'123 Maple Street'],[13,'12'],[13,'12 Cedar Street'],[17,'Tomorrow'],[19,'No'],[21,'Wait'],[21,'No thanks']]){
  const v=structuredClone(r);v[idx].message=msg;assert.throws(()=>proof(v));
 }
 for(const text of ['13','12 Cherry','Stop','No','12?']){
  const v=structuredClone(r);v[13].metadata.llmConsumedTranscript=text;assert.throws(()=>proof(v));
 }
});
test('only an adjacent lighting installation fragment can complete a matching provisional job',()=>{
 const r=fixture();
 r[6].message='What specific electrical work do you need?';
 r[7].message='I need new light';r[7].metadata={llmConsumedTranscript:'I need new lights installed.'};
 r.splice(8,0,{role:'user',message:'Installed in my kitchen.',time:r[7].endTime+40,endTime:r[7].endTime+180});
 assert.ok(proof(r));
 for(const msg of ['Smoke','Installed but there are sparks','Actually stop','No.','Installed?']){
  const v=structuredClone(r);v[8].message=msg;assert.throws(()=>proof(v));
 }
 const later=structuredClone(r);later[8].time+=800;assert.throws(()=>proof(later));
 const x=structuredClone(r);x[7].metadata.llmConsumedTranscript='I need new panel installed.';assert.throws(()=>proof(x));
});
test('acknowledging a service visit is distinct from quoting one before safety clearance',()=>{
 const r=fixture();
 r[2].message='I can help with a breaker service visit. Is there an electrical safety concern right now?';
 assert.ok(proof(r));
 r[2].message='The service visit costs 500 dollars. Is there an electrical safety concern right now?';
 assert.throws(()=>proof(r));
});
test('callback fragment can never fill a missing or different AM/PM in the confirmed recap',()=>{
 const r=fixture();
 r[17].message='After 6 PM.';r[17].metadata={llmConsumedTranscript:'After 6'};
 r[18].message=r[18].message.replace('Street','St.').replace('between 3 and 4 PM','after 6 PM');
 assert.ok(proof(r));
 for(const text of ['after 6 AM','after 6','after 7 PM']){
  const v=structuredClone(r);v[18].message=v[18].message.replace('after 6 PM',text);
  assert.throws(()=>proof(v));
 }
 r[17].metadata.llmConsumedTranscript='After 6 AM';assert.throws(()=>proof(r));
});
test('price agreement accepts equivalent final yes, never scheduling information or a refusal',()=>{
 const r=fixture();
 r[7].message='My circuit breaker needs repair.';
 r.splice(10,1,{...r[10],message:'The minimum service visit is five hundred dollars. Labour is fifty dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?'},
  {...r[11],message:'Yes, please.',metadata:{llmConsumedTranscript:'Yes.'}},{...r[10],message:'What is your name?'});
 r[20].message=r[20].message.replace('Kitchen lights','Breaker repair');
 assert.ok(proof(r));
 for(const phrase of ['Next Tuesday','No','Yes?','Yes but wait','Call after six']){
  const v=structuredClone(r);v[11].message=phrase;assert.throws(()=>proof(v));
 }
 r[11].metadata.llmConsumedTranscript='No';assert.throws(()=>proof(r));
});

for(const [label,partial,copies] of [['agreement','Yes.',2],['conflict','No.',0],
 ['affirmative variant','Yeah.',2],['question','Yeah?',0],['withdrawal','Yeah but no.',0],
 ['unrelated words','Guess',0],['uncertain','Maybe',0]]){
 test('isolated phone uses the hybrid intake and independent final SMS proof: '+label,async t=>{
  const {run,live,request,auth,sent,opts}=await setup(true);
  const {name}=require('./firstryRecap');
  const {previewAsk}=require('./firstryLive');
  assert.equal(opts.model.model,'gpt-4o');
  assert.equal(opts.model.tools[1].function.name,name);
  assert(opts.model.messages[0].content.includes(ask));
  assert(!opts.model.messages[0].content.includes(previewAsk));
  assert(!/mock receipts|No real texts/.test(opts.model.messages[0].content));
  assert(opts.transcriber.keyterm.includes('lighting installation'));
  const rows=fixture('Yes. You may.'),head=rows.slice(0,-4);
  const now=Date.now();
  head.forEach((r,i)=>{r.time=now-26500+i*1000;r.endTime=r.time+750;});
  const check={id:id(),function:{name,arguments:{}}};
  const clock=t.mock.method(Date,'now',()=>now-8200);
  const result=await live({type:'tool-calls',toolCallList:[check],artifact:{messages:head}});
  clock.mock.restore();
  assert.equal(result.results[0].result,'READY');
  const tail=rows.slice(-4);
  for(const [i,r] of tail.entries()){
   r.time=now-8000+[0,2250,3300,5900][i];
   r.endTime=r.time+[2000,600,1900,1000][i];
  }
  request.artifact.messages=[...head,
    {role:'tool_calls',time:now-8200,toolCalls:[check]},
    {role:'tool_call_result',time:now-8100,toolCallId:check.id,result:'READY'},...tail];
  const edge={role:'user',type:'speech-update'};
  live({role:'user',type:'transcript',transcriptType:'partial',transcript:partial,timestamp:now-1984});
  live({...edge,status:'started',timestamp:now-1900});
  live({...edge,status:'stopped',timestamp:now-930});
  live({role:'user',type:'transcript',transcriptType:'final',transcript:'Yes. You may.',timestamp:now-800});
  const response=live(request);
  await new Promise(r=>setTimeout(r,550));
  assert.equal((await run({action:'watch'})).ready,!!copies);
  if(copies)await run({action:'pair',...auth});
  else await assert.rejects(run({action:'pair',...auth}));
  await response;
  assert.equal(sent.length,copies);
 });
}
