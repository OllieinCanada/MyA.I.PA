'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {operator}=require('./service');
const {ask,proof,label,stage,bodies}=require('./firstryLive');
const cfg=require('./firstry.json');
const id=crypto.randomUUID;
function playback(live,q,override={}){
 const edge={role:'assistant',type:'speech-update'};
 live({...edge,status:'started',timestamp:q.time});
 live({role:'assistant',type:'transcript',transcriptType:'final',timestamp:q.endTime-1,transcript:q.message,...override});
 live({...edge,status:'stopped',timestamp:q.endTime});
}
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
 assert.equal(opts.model.tools.length,hybridPhone?3:1);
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
 rows[20].message=ask.replace('two','2');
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
test('a complete callback time can revise an overlapping prefix only with exact readback',()=>{
 const {previewProof}=require('./firstryLive');
 const rows=fixture(),a=rows[17];
 a.message='After 6 PM.';
 rows[18].message=rows[18].message.replace('between 3 and 4 PM','after 6 PM');
 rows.splice(17,0,{...a,message:'After',time:a.time-60,endTime:a.time+420});
 assert.ok(previewProof(rows));
 assert.throws(()=>proof(rows));
 for(const alter of [
   r=>{r[17].message='After 7';},r=>{r[17].message='Before';},
   r=>{r[17].message='After?';},r=>{r[17].endTime=r[18].time;},
   r=>{r[18].message='After 6';},r=>{r[18].message='After 6 AM.';},
   r=>{r[18].metadata={llmConsumedTranscript:'Do not text me.'};},
   r=>{r[18].message='After 6 PM, sparks.';},
   r=>{r[19].message=r[19].message.replace('after 6 PM','after 7 PM');}
 ]){
  const v=structuredClone(rows);alter(v);assert.throws(()=>previewProof(v));
 }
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
 ['unrelated words','Guess',0],['uncertain','Maybe',0],
 ['ceiling fan repair','Yes.',2],['ceiling fan repair with withdrawal','No.',0]]){
 test('isolated phone uses the hybrid intake and independent final SMS proof: '+label,async t=>{
  const {run,live,request,auth,sent,opts}=await setup(true);
  const {name}=require('./firstryRecap');
  const {previewAsk}=require('./firstryLive');
  assert.equal(opts.model.model,'gpt-4o');
  assert.equal(opts.model.tools[1].function.name,name);
  assert(opts.model.messages[0].content.includes(ask));
  assert.equal(previewAsk,ask);
  assert.match(opts.model.messages[0].content,/Wait for the entire reply.*courtesy followed by a question/);
  assert.throws(()=>live({call:{type:'vapi.websocketCall'},type:'speech-update',role:'assistant',status:'started'}));
  assert(!/mock receipts|No real texts/.test(opts.model.messages[0].content));
  assert(opts.transcriber.keyterm.includes('lighting installation'));
  const rows=fixture('Yes. You may.'),head=rows.slice(0,-4);
  if(label.startsWith('ceiling fan')){
   assert.match(opts.model.messages[0].content,/including ceiling fan repair/);
   head[1].message='Yes. I’m looking to get a ceiling fan repair.';
   head[2].message='I can take your ceiling fan repair request. Is there an electrical safety concern right now?';
   head[3].message='No.';
   head.splice(4,6,head[8],head[9],
    {...head[6],message:'The minimum service visit is 500 dollars. Labour is 50 dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?'},
    {...head[7],message:'Yes, please.'});
   head[8].message='May I have your name?';
   rows.at(-4).message=rows.at(-4).message.replace('Kitchen lights','Ceiling fan repair');
  }
  const now=Date.now();
  head.forEach((r,i)=>{r.time=now-26500+i*1000;r.endTime=r.time+750;});
  const check={id:id(),function:{name,arguments:{}}};
  if(label.startsWith('ceiling fan')){
   const rate={id:id(),function:{name:require('./firstryRates').name,arguments:{}}};
   const at=head[5].endTime+50;
   const clock=t.mock.method(Date,'now',()=>at);
   const quote=(await live({type:'tool-calls',toolCallList:[rate],artifact:{messages:head.slice(0,6)}})).results[0];
   clock.mock.restore();
   assert.equal(quote.result,'RATES_ISSUED');
   head[6].message=quote.message.content.replace('five hundred','500').replace('fifty','50');
   playback(live,head[6]);
   head.splice(6,0,{role:'tool_calls',time:at,toolCalls:[rate]});
   head.splice(8,0,{role:'tool_call_result',time:head[7].endTime+10,toolCallId:rate.id,result:quote.result});
  }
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
  playback(live,tail.at(-2));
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

// Replay two independent transcript clocks through the real isolated phone
// operator. All calls and both SMS submissions use the fakes in setup().
async function revisedHistory(t,{change=()=>{},late,expect=true,early=false}={}){
 const {run,live,request,auth,sent,call}=await setup(true);
 const head=fixture().slice(0,-4),base=Date.now();
 let now=base;
 t.mock.method(Date,'now',()=>now);
 head.forEach((r,i)=>{r.time=base-18000+i*1000;r.endTime=r.time+750;});
 const tool={id:id(),function:{name:require('./firstryRecap').name,arguments:{}}};
 const result=await live({type:'tool-calls',toolCallList:[tool],artifact:{messages:structuredClone(head)}});
 assert.equal(result.results[0].result,'READY');
 const summary={role:'bot',message:'Kitchen lights at 12 Main Street in Fort Erie. Preferred start next Tuesday. Requested callback between three and four PM. Is that correct?',time:base+300,endTime:base+8000};
 const yep={role:'user',message:'Yep.',time:base+9700,endTime:base+10100};
 const offer={role:'bot',message:ask,time:base+11500,endTime:base+15400};
 const answer={role:'user',message:'Sure. Go ahead.',time:base+17500,endTime:base+18540};
 const prefix={...answer,time:answer.time-140,endTime:answer.time+260,message:'Sure.'};
 const history=[...head,{role:'tool_calls',toolCalls:[tool],time:base+10},
   {role:'tool_call_result',toolCallId:tool.id,result:'READY',time:base+170},
   summary,yep,{...yep,time:yep.time+60,endTime:yep.endTime+60},offer,prefix,answer];
 // Vapi dropped a provisional intake row and rewrote punctuation and times.
 history[11].message='Dave.';history[13].message='12 Main St.';
 history[13].originalTranscript='12 Maine Street.';
 history[17].message='Between three and four p.m.';
 history.splice(16,0,{...history[15],message:'Next',endTime:history[15].endTime-200});
 change(history);
 const invoke=rows=>live({...request,artifact:{messages:structuredClone(rows)}});
 now=offer.endTime;playback(live,offer);
 let pending;
 if(early){
   now+=80;
   const first=history.slice(0,-2);
   first[11].message='Dave';
   pending=invoke(first);
 }
 const edge={role:'user',type:'speech-update'};
 now=answer.time+710;live({...edge,status:'started'});
 now+=170;live({type:'transcript',role:'user',transcriptType:'partial',transcript:'Sure.'});
 now+=730;live({...edge,status:'stopped'});
 now+=700;
 if(early)live({type:'conversation-update',messages:history});
 else pending=invoke(history);
 const watch=()=>run({action:'watch'});
 const send=()=>run({action:'pair',...auth,checkedAt:now});
 assert.equal((await watch()).ready,false);
 assert.deepEqual(sent,[]);
 // The final arrived 92 ms after the tool and 42 ms after the old hold.
 now+=92;live({type:'transcript',role:'user',transcriptType:'final',transcript:answer.message});
 now+=499;assert.equal((await watch()).ready,false);
 now+=1;
 if(late){
   assert((await watch()).ready);
   live(late(history,now));
 }
 assert.equal((await watch()).ready,expect);
 if(expect){
   assert.throws(()=>live({type:'status-update',call:{...call,customer:{number:'+14165550199'}}}));
   await send();
   assert.equal(sent.length,2);
 }else assert.equal(sent.length,0);
 await assert.rejects(send);
 assert.equal(sent.length,expect?2:0);
 await run({action:'hold'});
 await pending;
}
test('intake edits, an overlapping recap echo and a late final allow exactly the authorized pair',t=>revisedHistory(t));
test('an early request waits for a verified reply even if intake formatting changes',t=>revisedHistory(t,{early:true}));
test('the local intake receipt survives an omitted echo from the same call',t=>
 revisedHistory(t,{change:r=>r.splice(-8,2)}));
for(const [name,change] of Object.entries({
  mismatchedReceipt:r=>{r.at(-7).toolCallId=id();},
  forgedResult:r=>{r.at(-7).result='HOLD';},
  halfReceipt:r=>{r.splice(-8,1);},
  earlierWithdrawal:r=>{r[11].message='Do not text me.';},
  wrongNumber:r=>{r[11].message='Wrong number.';},
  changedSafety:r=>{r[5].message='Yes.';},
  changedOriginal:r=>{r[5].originalTranscript='Yes.';},
  alternateDanger:r=>{r[13].originalTranscript='There is smoke.';},
  hiddenWithdrawal:r=>{r[13].originalTranscript='Please stop.';},
  extraSafetyAnswer:r=>{r.splice(6,0,{...r[5],message:'Yes.'});},
  missingSafety:r=>{r.splice(2,4);},
  newDanger:r=>{r[13].message='There are sparks.';},
  hiddenDanger:r=>{r[13].metadata={llmConsumedTranscript:'I see smoke.'};},
  recapDisagreement:r=>{r.at(-4).message='No.';},
  separateReply:r=>{r.at(-4).time+=500;r.at(-4).endTime+=500;},
  noOffer:r=>{r.splice(-3,1);},
  differentOffer:r=>{r.at(-3).message='May I send you something?';},
  noConsent:r=>{r.splice(-2,2);},
  withdrawal:r=>{r.at(-1).message='No thanks.';}
}))test('revised history cannot grant permission on '+name,t=>revisedHistory(t,{change,expect:false}));
test('a late stop revokes a pair even after a matching final',t=>revisedHistory(t,{expect:false,
 late:()=>({type:'transcript',role:'user',transcriptType:'final',transcript:'Stop.'})}));
test('new danger in a later update revokes the pair',t=>revisedHistory(t,{expect:false,
 late:rows=>({type:'conversation-update',messages:[...rows,{role:'user',message:'There are sparks.'}]})}));
test('an updated safety answer alone revokes the pair',t=>revisedHistory(t,{expect:false,
 late:rows=>{rows[5].message='Yes.';return {type:'conversation-update',messages:rows};}}));
test('a street spelling change during settlement leaves the authorized pair alone',t=>revisedHistory(t,{
 late:rows=>{rows[13].message='12 Main Street.';return {type:'conversation-update',messages:rows};}}));

// Drive the actual isolated phone operator with fake Vapi and Twilio. Keep
// the original offer, first reply and tool receipt in all follow-up turns.
async function consentSession(t,{reply='Maybe.',partial,final=reply,heard,edit=()=>{},earlyStart=false,overlap,spoken={}}={}){
 const {live,run,sent,opts}=await setup(true);
 const {clarifyAsk}=require('./firstryLive');
 const {name}=require('./firstryRecap');
 const start=Date.now();
 let now=start;
 t.mock.method(Date,'now',()=>now);
 const rows=fixture(reply),head=rows.slice(0,-4);
 head.forEach((r,i)=>{r.time=start-18500+i*1000;r.endTime=r.time+750;});
 const check={id:id(),function:{name,arguments:{}}};
 function invoke(tool,history){
  return live({type:'tool-calls',toolCallList:[tool],artifact:{messages:structuredClone(history)}});
 }
 const ready=await invoke(check,head);
 assert.equal(ready.results[0].result,'READY');
 function receipt(tool,result,time){
  return [{role:'tool_calls',time,toolCalls:[tool]},
   {role:'tool_call_result',time:now+10,toolCallId:tool.id,result}];
 }
 function speech(a,text,interim){
  const edge={type:'speech-update',role:'user'},tr={type:'transcript',role:'user'};
  live({...edge,status:'started',timestamp:a.time});
  for(const [i,transcript] of [interim].flat().filter(Boolean).entries())
   live({...tr,transcriptType:'partial',transcript,timestamp:a.time+100+i*80});
  live({...edge,status:'stopped',timestamp:a.endTime});
  if(text!=null)live({...tr,transcriptType:'final',transcript:text,timestamp:a.endTime+50});
 }
 const tail=rows.slice(-4);
 tail.forEach((r,i)=>{r.time=now+500+i*1100;r.endTime=r.time+800;});
 if(heard!=null)tail.at(-1).metadata={llmConsumedTranscript:heard};
 const first={id:id(),function:{name:stage,arguments:{}}};
 const history=[...head,...receipt(check,'READY',now),...tail];
 edit(history);
 let at,response;
 now=tail.at(-2).endTime;
 if(spoken)playback(live,tail.at(-2),spoken);
 if(earlyStart){
  now=at=tail.at(-2).endTime+50;
  response=invoke(first,history.slice(0,-1));
 }
 now=tail.at(-1).endTime+100;
 if(overlap)live({type:'transcript',role:'user',transcriptType:'partial',transcript:overlap,timestamp:tail.at(-2).endTime-50});
 speech(tail.at(-1),final,partial);
 if(earlyStart)live({type:'conversation-update',messages:history});
 else {at=now;response=invoke(first,history);}
 const watch=()=>run({action:'watch'});
 const send=()=>run({action:'pair',appEnabled:true,checkedAt:now});
 now+=550;
 const state=await watch();
 assert.equal(state.ready,false);
 await assert.rejects(send);
 assert.equal(sent.length,0);
 if(state.reason==='settling'){now+=3000;await watch();}
 const firstResult=(await response).results[0];
 const firstPair=receipt(first,firstResult.result,at);
 async function second({answer='Yes, please.',last=answer,interim,change=()=>{},early=false,spoken={}}={}){
  const q={role:'bot',message:clarifyAsk,time:now+300,endTime:now+1800};
  const a={role:'user',message:answer,time:now+2100,endTime:now+2900};
  const tool={id:id(),function:{name:stage,arguments:{}}};
  const messages=structuredClone([...history,...firstPair,q,a]);
  if(earlyStart){
   const [request]=messages.splice(-4,1);
   messages.splice(-4,0,request);
  }
  change(messages,tool);
  if(spoken)playback(live,q,spoken);
  let result;
  if(early){
   now=q.endTime+50;
   result=invoke(tool,messages.slice(0,-1));
  }
  now=a.endTime+100;
  speech(a,last,interim);
  if(early)live({type:'conversation-update',messages});
  else result=invoke(tool,messages);
  now+=550;
  const state=await watch();
  if(state.reason==='settling'){now+=5500;await watch();}
  return {result,state,messages};
 }
 return {firstResult,live,watch,send,second,sent,opts};
}
for(const [label,options] of [
 ['an uncertain caller',{}],
 ['the interim May becoming Maybe',{partial:'May'}],
 ['an early tool request',{earlyStart:true}],
 ['a questioning reply',{reply:'Yes?'}],
 ['a provisional ASR fragment',{reply:'Yes. You may.',partial:['Yea','Yes.']}],
 ['an uncertain model transcript',{reply:'Sure.',heard:'Okay?'}],
 ['an uncertain independent final',{reply:'Yes.',final:'Yes?'}]
]){
 test('one short clarification, then fresh permission for both copies after '+label,async t=>{
  const {firstResult,second,send,sent,opts}=await consentSession(t,options);
  assert.equal(firstResult.result,'CLARIFY_SMS');
  assert.equal(firstResult.message.content,'May I send both texts to this number?');
  assert.equal(firstResult.message.endCallAfterSpokenEnabled,false);
  const prompt=opts.model.messages[0].content;
  assert(prompt.includes(firstResult.message.content));
  assert(!prompt.includes('After refusal or doubt'));
  const {state,result}=await second({early:label==='an uncertain caller'});
  assert.equal(state.reason,'verified');
  assert.equal(sent.length,0);
  await send();
  assert.equal(sent.length,2);
  assert.match((await result).results[0].message.content,/Thank you for calling/);
  await assert.rejects(send);
 });
}
for(const [label,options] of [
 ['no assistant playback',{reply:'Yes.',spoken:null}],
 ['a clipped spoken offer',{reply:'Yes.',spoken:{transcript:'Can I send two texts?'}}],
 ['an assistant partial only',{reply:'Yes.',spoken:{transcriptType:'partial'}}],
 ['a filtered offer',{reply:'Yes.',spoken:{isFiltered:true}}],
 ['no',{reply:'No.'}],['mixed permission',{reply:'Yes, but only one.'}],
 ['withdrawal',{reply:'Actually, stop.'}],['a safety concern',{reply:'There are sparks.'}],
 ['a refusal overlapping the original offer',{reply:'Yes.',overlap:'No.'}],
 ['a withdrawal overlapping the original offer',{overlap:'Do not text me.'}],
 ['a negative interim',{reply:'Yes.',partial:['Yea','No','Yes.']}],
 ['May followed by a yes',{reply:'Yes.',partial:'May'}],
 ['a refusal before Maybe',{partial:['No','May']}],
 ['an unknown partial before Maybe',{partial:'Mud'}],
 ['a conflicting final after May',{partial:'May',final:'Yes.'}],
 ['a withdrawn final',{reply:'Yes.',partial:'Yea',final:'Do not text me.'}],
 ['negative model input',{heard:'No thanks.'}],['a missing final',{final:null}],
 ['a missing recap confirmation',{edit:r=>{r.at(-3).message='Maybe.';}}],
 ['a changed intake',{edit:r=>{r[5].message='There is smoke.';}}],
 ['a changed offer',{edit:r=>{r.at(-2).message='Can I text?';}}]
])test('no clarification or messaging after '+label,async t=>{
 const {firstResult,sent,second}=await consentSession(t,options);
 assert.notEqual(firstResult.result,'CLARIFY_SMS');
 await assert.rejects(second());
 assert.equal(sent.length,0);
});
test('the exact clarification can be spoken before its matching tool result',async t=>{
 const s=await consentSession(t);
 const {state,result}=await s.second({change:rows=>{
  const [receipt]=rows.splice(-3,1);
  receipt.time=rows.at(-2).endTime+10;
  rows.splice(-1,0,receipt);
 }});
 assert.equal(state.ready,true);
 await s.send();
 await result;
 assert.equal(s.sent.length,2);
});
test('a refusal while the clarification is being spoken is final even when the model omits it',async t=>{
 const s=await consentSession(t);
 s.live({type:'transcript',role:'user',transcriptType:'partial',transcript:'No.'});
 const {state,result}=await s.second();
 assert.equal(state.ready,false);
 await result;
 await assert.rejects(s.send());
 assert.equal(s.sent.length,0);
});
for(const [label,options] of [
 ['missing clarification audio',{spoken:null}],
 ['mismatched clarification audio',{spoken:{transcript:'May I send one text?'}}],
 ['a second unclear answer',{answer:'Maybe.'}],['refusal',{answer:'No.'}],
 ['a withdrawal',{interim:'Stop.'}],['an uncertain partial',{interim:'Yea'}],
 ['missing final',{last:null}],['a different question',{change:r=>{r.at(-2).message=ask;}}],
 ['a changed first reply',{change:r=>{r.at(-5).message='No';}}],
 ['missing tool pair',{change:r=>{r.splice(-4,2);}}],
 ['a mismatched result',{change:r=>{r.at(-3).result='READY';}}],
 ['replayed tool id',{change:(r,f)=>{f.id=r.at(-3).toolCallId;}}],
 ['an extra turn',{change:r=>{r.splice(-2,0,{...r.at(-1),message:'Wait.'});}}],
 ['an overlapping yes',{change:r=>{r.at(-1).time=r.at(-2).endTime-1;}}]
])test('no third question and no copies after '+label,async t=>{
 const {firstResult,second,send,sent}=await consentSession(t);
 assert.equal(firstResult.result,'CLARIFY_SMS');
 const {result,state}=await second(options);
 assert.equal(state.ready,false);
 assert.notEqual((await result).results[0].result,'CLARIFY_SMS');
 await assert.rejects(send);
 await assert.rejects(second());
 assert.equal(sent.length,0);
});
for(const [label,withdraw] of [
 ['late final',s=>s.live({type:'transcript',role:'user',transcriptType:'final',transcript:'Cancel.'})],
 ['interruption',s=>s.live({type:'user-interrupted'})],
 ['a revised answer',(s,messages)=>{messages.at(-1).message='Maybe.';s.live({type:'conversation-update',messages});}],
 ['updated history',(s,messages)=>s.live({type:'conversation-update',messages:[...messages,
   {role:'user',message:'Stop.',time:Date.now()-100,endTime:Date.now()}]})]
])test('withdrawal via '+label+' revokes a verified clarification before dispatch',async t=>{
 const s=await consentSession(t);
 const {state,result,messages}=await s.second();
 assert.equal(state.ready,true);
 withdraw(s,messages);
 assert.equal((await s.watch()).ready,false);
 await assert.rejects(s.send());
 assert.equal(s.sent.length,0);
 await result;
});
