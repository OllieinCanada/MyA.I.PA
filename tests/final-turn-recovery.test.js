'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const runtime=require('../server/controlledCallRuntime'),audit=require('../server/callConversationAudit'),timeline=require('../server/callEventTimeline');
const turns=require('../server/controlledTurnEvidence');
const {fixture,installation}=require('./helpers/controlled-call-fixture');
function opening(f){const now=Date.now()-20;f.rows.push({role:'bot',message:'How can I help you today?',time:now,endTime:now+5});}
async function refine(f,suffix,{observed=true,retime=false}={}){
 const a=f.rows.at(-1);a.message+=' '+suffix;a.endTime+=5;if(retime)a.time+=1;
 if(observed){await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:suffix,timestamp:a.endTime});await f.observe({type:'conversation-update',artifact:{messages:structuredClone(f.rows)},timestamp:a.endTime});}
 const body={call:f.call,messages:f.rows.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message}))};
 return runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
}
test('a longer same-turn answer is corroborated from final fragments and updates the original field, never the next field',async()=>{
 const f=fixture();opening(f);await f.input('I need a ceiling fan installed.');
 const result=await refine(f,'Please use the existing ceiling fan fixture.');
 assert.equal(result.row.revision,2);assert.equal(result.row.fields.requestType,'installation');
 assert.match(result.row.fields.jobDetails,/existing ceiling fan fixture/);assert.equal(result.row.fields.safetyConcern,undefined);
 assert.equal(result.row.fixtureFlow.fixture,'ceiling fan');assert.equal(result.row.pending.field,'safetyConcern');
 assert.equal(result.row.audit.at(-1).decision.rule,'answer_refined');assert.equal(result.row.audit.at(-1).decision.turn.refinesRevision,1);
 assert.equal(f.posts.length,0);
 const next=await f.input('No.');assert.equal(next.row.fields.safetyConcern,'none');assert.equal(next.row.pending.field,'name');
});
test('an already-spoken next question is not asked again for a refinement; the pending identity is preserved',async()=>{
 const f=fixture();opening(f);const first=await f.input('Installed. This is a test only.');const pending=structuredClone(first.row.pending);
 await f.observe({type:'assistant.speechStarted',text:pending.text,turn:2,timestamp:pending.at+1});
 const result=await refine(f,'Do not dispatch anyone.');
 assert.equal(result.text,'');assert.equal(result.plannedQuestion,pending.text);assert.equal(result.row.pending.id,pending.id);
 assert.equal(result.row.fields.jobDetails,'Installed. This is a test only. Do not dispatch anyone.');
 assert.equal(result.row.fields.safetyConcern,undefined);assert.equal(result.row.fixtureFlow,undefined);assert.equal(f.posts.length,0);
});
test('a new turn, changed words, different scope or missing provider completion cannot authorize a same-turn update',async()=>{
 const f=fixture();opening(f);await f.input('I need a ceiling fan installed.');
 await assert.rejects(refine(f,'Please fit it next week.',{retime:true}),/controlled_answer_question_mismatch/);
 assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.revision,1);assert.equal(f.posts.length,0);
 const g=fixture();opening(g);await g.input('I need a ceiling fan installed.');
 await assert.rejects(refine(g,'Please fit it next week.',{observed:false}),/controlled_final_transcript_pending/);
 const h=fixture();opening(h);await h.input('I need a ceiling fan installed.');h.rows.at(-1).message='My name is Different.';
 await h.observe({type:'transcript',role:'user',transcriptType:'final',transcript:h.rows.at(-1).message,timestamp:h.rows.at(-1).endTime+1});await h.observe({type:'conversation-update',artifact:{messages:h.rows},timestamp:h.rows.at(-1).endTime+1});
 await assert.rejects(runtime.run({prisma:h.stub.db,authenticated:true,body:{call:h.call,messages:h.rows},readContext:h.readContext,env:h.env,waitMs:0}),/controlled_answer_question_mismatch/);
});
async function httpFixture(extra={}){
 const f=fixture(),express=require('express'),app=express();app.use(express.json());
 require('../server/controlledVoiceRoutes').registerControlledVoice({app,authenticate:(req,res,next)=>{req.vapiWebhookAuthenticated=true;next();},prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender,logFailure:()=>{},...extra});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 return {...f,request:body=>fetch('http://127.0.0.1:'+server.address().port+require('../server/controlledConversationPolicy').BASE_PATH+'/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...body,stream:false})}),
 close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
test('HTTP missing completion waits without an intake write, then stops politely after a bounded three attempts',async()=>{
 const f=await httpFixture();try{
  const body=await f.prepare('I need a ceiling fan installed.',{observed:false});
  for(let i=0;i<3;i++){
   const r=await f.request(body);assert.equal(r.status,200);const message=(await r.json()).choices[0].message;
   if(i<2){assert.equal(message.content,'');assert.equal(message.tool_calls,undefined);}else{assert.match(message.content,/could not confirm/);assert.equal(message.tool_calls[0].function.name,'endCall');}
  }
  assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);assert.equal(f.posts.length,0);
  const captures=f.stub.rows.get(audit.keyFor(f.call.id)).data.captures;assert.equal(captures.length,3);
  assert.deepEqual(captures.map(c=>c.rejection.outcome),['waiting','waiting','stopped_waiting']);
 }finally{await f.close();}
});
test('HTTP accepts a genuinely late final provider event within the wait window',async()=>{
 const f=await httpFixture();try{
  const body=await f.prepare('I need a ceiling fan installed.',{observed:false});
  const arrived=new Promise((resolve,reject)=>setTimeout(()=>Promise.resolve().then(async()=>{
   const a=f.rows.at(-1);await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:a.message,timestamp:a.endTime});await f.observe({type:'conversation-update',artifact:{messages:f.rows},timestamp:a.endTime});resolve();
  }).catch(reject),60));
  const r=await f.request(body);await arrived;assert.equal(r.status,200);assert.match((await r.json()).choices[0].message.content,/safety concern/);assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.revision,1);assert.equal(f.posts.length,0);
 }finally{await f.close();}
});
test('Call310-shaped timeless refinement is linked by original input, provider times and unchanged saved revision, never words alone',async()=>{
 const f=await httpFixture();try{
  opening(f);let r=await f.request(await f.prepare('Installed. This is a test only.'));assert.equal(r.status,200);await r.text();
  f.rows[0].message+=' How can I help you today?';f.rows[0].endTime+=2;f.rows.at(-1).message+=' Do not dispatch anyone.';f.rows.at(-1).endTime+=5;
  r=await f.request({call:f.call,messages:f.rows.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message}))});assert.equal(r.status,200);await r.text();
  const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data,report=audit.buildAudit({...f.call,artifact:{messages:f.rows}},{journal,businessId:7});
  const file=audit.exportAudit({id:1,businessId:7,externalId:f.call.id,status:'ABANDONED',toolCallSummary:{intakeReport:{version:1,audit:report}}});
  const linked=timeline.project(file);assert.equal(linked.turns.length,2);assert.equal(linked.coverage.unlinkedAnswers,0);assert.equal(linked.turns[1].decision.status,'waiting');assert.equal(linked.turns[1].next.state,'waiting');assert.equal(linked.turns[1].saved.state,'not_saved');assert.equal(linked.turns[1].saved.fields.jobDetails,'Installed. This is a test only.');assert.ok(linked.turns[1].linkage.anchorCapture);
  const ambiguous=structuredClone(file);const turn=ambiguous.providerEvents.findLast(e=>e.role==='user');ambiguous.providerEvents.push({...turn,id:turn.id+'-other'});assert.equal(timeline.project(ambiguous).coverage.unlinkedAnswers,2);
  const late=structuredClone(file);late.captures.at(-1).receivedAt=new Date(Date.now()+60000).toISOString();assert.equal(timeline.project(late).coverage.unlinkedAnswers,1);
  const altered=structuredClone(file);altered.captures.at(-1).database.fields.jobDetails='Different';assert.equal(timeline.project(altered).coverage.unlinkedAnswers,1);
 }finally{await f.close();}
});
test('final-fragment joining cannot manufacture text permission or resend a closed request',async()=>{
 const f=fixture();for(const x of installation)await f.input(x);
 const body=await f.prepare('Yes.');f.rows.at(-1).message='Yes. No.';f.rows.at(-1).endTime+=5;
 await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'No.',timestamp:f.rows.at(-1).endTime});await f.observe({type:'conversation-update',artifact:{messages:f.rows},timestamp:f.rows.at(-1).endTime});
 await assert.rejects(runtime.run({prisma:f.stub.db,authenticated:true,body:{...body,messages:f.rows},readContext:f.readContext,env:f.env,send:f.sender,waitMs:0}),/controlled_final_transcript_pending/);assert.equal(f.posts.length,0);
 const g=fixture();for(const x of installation)await g.input(x);await g.input('Yes, you may.');assert.equal(g.posts.length,2);
 await assert.rejects(refine(g,'No, do not send.'),/controlled_final_transcript_pending/);assert.equal(g.posts.length,2);
});
test('a refinement containing a hazard stops before ordinary intake or messages',async()=>{
 const f=fixture();opening(f);await f.input('I need a ceiling fan installed.');
 const result=await refine(f,'There is smoke.');assert.equal(result.endCall,true);assert.equal(result.row.fields.safetyConcern,'reported_hazard');assert.equal(f.posts.length,0);
});
test('joining requires a complete timed conversation and exact final fragments, including punctuation and numeric values',()=>{
 const h=[{role:'user',content:'Part one. Part two.',time:Date.now(),endTime:Date.now()+20}],events=[{type:'transcript',text:'Part one.',timestamp:h[0].time+5},{type:'transcript',text:'Part two.',timestamp:h[0].endTime}];
 const b={history:h,historyAt:h[0].endTime,events,final:{text:'Part two.',timestamp:h[0].endTime}};assert.equal(turns.fragmentsCorroborate(b,h),true);
 for(const change of [x=>x.clipped=true,x=>x.events[1].text='Part three.',x=>x.history[0].time=null]){const v=structuredClone(b);change(v);assert.equal(turns.fragmentsCorroborate(v,h),false);}
 assert.equal(turns.extendsAnswer('Yes','Yesterday'),false);assert.equal(turns.extendsAnswer('125.50','12550 more'),false);
});
test('the full HTTP refinement flow saves the final job, sends only two mock texts, and produces a one-page UPDATED report',async()=>{
 const f=await httpFixture();try{
  opening(f);let response=await f.request(await f.prepare(installation[0]));assert.equal(response.status,200);await response.text();
  const a=f.rows.at(-1),suffix='Please use the existing ceiling fan fixture.';a.message+=' '+suffix;a.endTime+=5;
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:suffix,timestamp:a.endTime});
  await f.observe({type:'conversation-update',artifact:{messages:f.rows},timestamp:a.endTime});
  response=await f.request({call:f.call,messages:f.rows.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message}))});assert.equal(response.status,200);await response.text();
  for(const input of [...installation.slice(1),'Yes, you may.']){response=await f.request(await f.prepare(input));assert.equal(response.status,200);await response.text();}
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;assert.equal(row.phase,'closed');assert.equal(f.posts.length,2);
  assert.equal(row.fixtureFlow.fixture,'ceiling fan');assert.match(row.fields.jobDetails,/existing ceiling fan fixture/);assert.equal(row.fields.safetyConcern,'none');
  const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data,report=audit.buildAudit({...f.call,artifact:{messages:f.rows}},{journal,businessId:7});
  const file=audit.exportAudit({id:1,businessId:7,externalId:f.call.id,status:'COMPLETED',toolCallSummary:{intakeReport:{version:1,audit:report}}});
  const linked=timeline.project(file);assert.equal(linked.coverage.unlinkedAnswers,0);assert.equal(linked.turns.filter(t=>t.refines).length,1);
  const pdf=require('../server/callAuditPdf').renderPdf({...file,demonstration:true}).toString('latin1');assert.match(pdf,/UPDATED/);assert.equal((pdf.match(/\/Type \/Page\b/g)||[]).length,1);
 }finally{await f.close();}
});
test('silent waiting cannot be forged or recovered after call authority changes',async()=>{
 const f=fixture();assert.equal(await runtime.recoverPending({error:Object.assign(Error('forged'),{code:'controlled_final_transcript_pending'}),prisma:f.stub.db,readContext:f.readContext,env:f.env}),null);
 let error;try{await f.input('I need a ceiling fan installed.',{observed:false});}catch(e){error=e;}
 assert.ok(error);f.context.owner='+19055550999';
 await assert.rejects(runtime.recoverPending({error,prisma:f.stub.db,readContext:f.readContext,env:f.env}),/controlled_authority_changed/);
 assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);assert.equal(f.posts.length,0);
});

test('an unrelated question with reused provider timestamps cannot refine the earlier job answer',async()=>{
 const f=fixture();opening(f);await f.input('I need a ceiling fan installed.');
 f.rows[0].message='What is your name?';
 await assert.rejects(refine(f,'Please use the existing fixture.'),/controlled_answer_question_mismatch/);
 assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.revision,1);assert.equal(f.posts.length,0);
});

test('a next question cut short by interruption is spoken again after saving the completed original answer',async()=>{
 const f=fixture();opening(f);const first=await f.input('I need a ceiling fan installed.');const pending=first.row.pending;
 await f.observe({type:'assistant.speechStarted',text:pending.text,turn:2,timestamp:pending.at+1});
 await f.observe({type:'user-interrupted',timestamp:pending.at+2});
 const result=await refine(f,'Please use the existing ceiling fan fixture.');
 assert.match(result.text,/Is there an electrical safety concern right now/);assert.equal((result.text.match(/\?/g)||[]).length,1);
 assert.notEqual(result.row.pending.id,pending.id);assert.equal(result.row.fields.safetyConcern,undefined);assert.equal(f.posts.length,0);
});
