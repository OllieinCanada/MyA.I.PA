'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const timeline=require('../server/callEventTimeline'),audit=require('../server/callConversationAudit'),pdf=require('../server/callAuditPdf');
const runtime=require('../server/controlledCallRuntime');
const {fixture}=require('./helpers/controlled-call-fixture');
const {registerControlledVoice}=require('../server/controlledVoiceRoutes');
const {BASE_PATH}=require('../server/controlledConversationPolicy');
let folder,failed,successful;
test.before(()=>{
 folder=fs.mkdtempSync(path.join(os.tmpdir(),'connected-timeline-test-'));
 for(const scenario of ['timeline-rejection','timeline-success']){
  const r=spawnSync(process.execPath,['scripts/replay-controlled-voice.js','--scenario='+scenario,'--out='+path.join(folder,scenario)],{
   cwd:path.resolve(__dirname,'..'),env:{PATH:process.env.PATH,NODE_ENV:'test',TZ:'UTC'},encoding:'utf8',timeout:15000});
  assert.equal(r.status,0,r.stderr);const meta=JSON.parse(r.stdout);assert.equal(meta.actualSmsSent,0);
 }
 failed=JSON.parse(fs.readFileSync(path.join(folder,'timeline-rejection/full-record.json'))).audit;
 successful=JSON.parse(fs.readFileSync(path.join(folder,'timeline-success/full-record.json'))).audit;
});
test.after(()=>{if(folder)fs.rmSync(folder,{recursive:true,force:true});});
test('actual HTTP rejection connects original question, answer, guard, unchanged saved revision, next step and no-send proof',()=>{
 const t=timeline.project(failed);assert.equal(t.turns.length,2);
 const [a,r]=t.turns;assert.equal(a.question.text,'How can I help you today?');assert.equal(a.decision.status,'accepted');
 assert.equal(a.saved.fields.requestType,'installation');assert.equal(a.next.state,'different_transcript');
 assert.equal(r.question.text,'Is the ceiling fan already installed?');assert.equal(r.answer.text,'No.');
 assert.match(r.expected.question,/electrical safety concern right now/);
 assert.equal(r.decision.status,'rejected');assert.equal(r.decision.httpStatus,200);assert.equal(r.decision.rule,'controlled_answer_question_mismatch');
 assert.equal(r.saved.state,'not_saved');assert.equal(r.saved.revision,1);assert.equal(r.saved.fields.safetyConcern,undefined);
 assert.equal(r.saved.fields.jobDetails,'I need a ceiling fan installed.');assert.equal(r.next.state,'recovery_question_returned');
 assert.equal(t.delivery.owner.state,'not_attempted');assert.equal(t.delivery.customer.state,'not_attempted');
 assert.equal(t.coverage.unlinkedAnswers,0);assert.equal(t.coverage.completeForRetainedEvidence,true);
 assert.equal(failed.findings.some(f=>f.code==='CONTROLLED_FAILURE_DETAIL_UNAVAILABLE'),false);
 assert.ok(failed.findings.some(f=>f.code==='CONTROLLED_TURN_REJECTED'&&f.status==='review'));
});
test('complete flow links the saved decisions and labels send acceptance separately from delivery',()=>{
 const t=timeline.project(successful);assert.equal(t.turns.length,11);assert.equal(t.coverage.unlinkedAnswers,0);
 assert.equal(t.turns.find(t=>t.answer.text==='Hi').decision.status,'stayed');
 assert.equal(t.turns.find(t=>t.answer.text==='Welland').saved.fields.city,'Welland');
 assert.equal(t.delivery.owner.state,'accepted');assert.equal(t.delivery.customer.state,'accepted');
 assert.match(t.delivery.owner.label,/delivery not yet proven/);
 const ending=t.turns.at(-1);assert.equal(ending.decision.rule,'fresh_permission');assert.equal(ending.next.state,'planned_not_observed');
});
test('a late or unlinked answer is retained without guessing its save, rejection or reason',()=>{
 const f=structuredClone(failed);f.captures=f.captures.slice(0,1);
 const t=timeline.project(f);assert.equal(t.turns.length,2);assert.equal(t.turns.at(-1).answer.text,'No.');
 assert.equal(t.turns.at(-1).decision.status,'unknown');assert.equal(t.turns.at(-1).saved.state,'unknown');
 assert.equal(t.delivery.owner.state,'unconfirmed');assert.equal(t.coverage.completeForRetainedEvidence,false);
 const later={...f.providerEvents.findLast(e=>e.role==='user'),id:'later-answer',providerTime:Date.now()+10000,at:new Date(Date.now()+10000).toISOString()};
 f.providerEvents.push(later);assert.equal(timeline.project(f).turns.length,3,'Repeated words at another time stay separate.');
});
test('changed rejection metadata, saved values, revision, clipped coverage or prior dispatch cannot prove no texts',()=>{
 for(const change of [c=>c.rejection.revision++,c=>c.database.fields.jobDetails='Changed value',c=>c.rejection.dispatchInvoked=true,c=>c.rejection.version=2,c=>c.handlerFailure.code='unknown']){
  const f=structuredClone(failed);change(f.captures.at(-1));assert.notEqual(timeline.project(f).delivery.owner.state,'not_attempted');
 }
 const f=structuredClone(failed);f.truncated=true;assert.notEqual(timeline.project(f).delivery.owner.state,'not_attempted');
 f.captures.push({name:'send_call_summaries_unknown'});assert.notEqual(timeline.project(f).delivery.owner.state,'not_attempted');
});
test('receipt evidence keeps provider acceptance, delivery failure and attachment acknowledgement distinct',()=>{
 const f=structuredClone(successful);f.notifications={owner:{state:'delivered',receiptStatus:'delivered'},customer:{state:'failed',receiptStatus:'undelivered',errorCode:'30003'}};
 f.reportDelivery={pdf:{state:'accepted',documentAcknowledged:true,providerMessageId:123},record:{state:'accepted',documentAcknowledged:false,providerMessageId:124}};
 const t=timeline.project(f);assert.equal(t.delivery.owner.state,'delivered');assert.equal(t.delivery.customer.state,'failed');
 assert.match(t.delivery.customer.label,/reported error 30003/);
 assert.equal(t.delivery.telegram.pdf.state,'accepted');assert.equal(t.delivery.telegram.record.state,'unconfirmed');
 assert.match(t.delivery.telegram.pdf.label,/opening is not proven/);
 const body=pdf.renderPdf(f).toString();assert.match(body,/Caller text: Failed: reported error 30003/);
 assert.match(body,/Telegram PDF: acknowledged/);assert.match(body,/Telegram full record: unconfirmed/);
});
test('the readable one-page report has a safe full-record link, expected/actual quotes and no hidden executable action',()=>{
 const s=fs.readFileSync(path.join(folder,'timeline-rejection/call-check.pdf'),'latin1');
 for(const term of ['QUESTION REPEATED','Correct question returned','CONNECTED TIMELINE','Asked:','Expected:','Answer:','Why:','Saved:','Next:','Not attempted','full-record.txt'])assert.ok(s.includes(term),term);
 assert.equal((s.match(/\/Type \/Page\b/g)||[]).length,1);assert.ok(!/\/JavaScript|\/OpenAction|\/Launch/.test(s));
 const f={...failed,demonstration:false,call:{...failed.call,id:309},recordLinks:{fullRecord:'javascript:evil'}};
 assert.match(pdf.renderPdf(f).toString(),/https:\/\/api.myaipa.ca\/api\/admin\/calls\/309\/audit\?format=markdown/);
 assert.match(pdf.renderPdf(f,{audience:'customer'}).toString(),/https:\/\/api.myaipa.ca\/api\/customer\/dashboard\/calls\/309\/audit\?format=markdown/);
 assert.ok(!pdf.renderPdf(f).toString().includes('javascript:evil'));
 assert.match(audit.markdown(f),/Connected event timeline/);assert.match(audit.markdown(f),/controlled_answer_question_mismatch/);
});
test('expiry clears cached timeline values, links, rejection inputs and saved values',()=>{
 const f=structuredClone(failed);f.eventTimeline={turns:[{answer:'PRIVATE_CACHED_VALUE'}]};f.recordLinks={fullRecord:'PRIVATE_CACHED_VALUE'};
 const stripped=audit.stripAudit(f);assert.equal(Object.hasOwn(stripped,'eventTimeline'),false);assert.equal(Object.hasOwn(stripped,'recordLinks'),false);
 const t=timeline.project({...f,valuesExpired:true});assert.deepEqual(t.turns,[]);assert.ok(!JSON.stringify(t).includes('installed'));
 const bytes=pdf.renderPdf({...f,valuesExpired:true}).toString();assert.ok(!bytes.includes('PRIVATE_CACHED_VALUE'));assert.ok(!bytes.includes('No new save'));
});
async function httpFixture(extra={}){
 const f=fixture(),express=require('express'),app=express();app.use(express.json());
 registerControlledVoice({app,authenticate:(req,res,next)=>{if(req.headers['x-vapi-secret']!=='synthetic')return res.sendStatus(401);req.vapiWebhookAuthenticated=true;next();},
  prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender,logFailure:()=>{},...extra});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 return {...f,request:body=>fetch('http://127.0.0.1:'+server.address().port+BASE_PATH+'/chat/completions',{method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic'},body:JSON.stringify(body)}),
  close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
test('reporting failure preserves the exact rejection and never retries the save or sender',async()=>{
 let broken=false;
 const f=await httpFixture({captureExchange:args=>{if(broken)throw Error('synthetic reporting failure');return audit.captureExchange(args);}});
 try{
  let response=await f.request(await f.prepare('I need a ceiling fan installed.'));assert.equal(response.status,200);await response.text();broken=true;
  response=await f.request(await f.prepare('No.',{questionTransform:()=> 'A different question?'}));
  assert.equal(response.status,200);assert.match(await response.text(),/electrical safety concern right now/);
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.revision,1);assert.equal(f.posts.length,0);
 }finally{await f.close();}
});
test('unverified authority and forged error metadata never create a rejection capture',async()=>{
 const e=Object.assign(Error('SECRET_FAILURE'),{code:'controlled_answer_question_mismatch',rejection:{version:1}});
 assert.equal(runtime.rejectionEvidence(e),null);
 let captures=0;const f=await httpFixture({readContext:async()=>{throw e;},captureExchange:()=>{captures++;}});
 try{const response=await f.request({call:f.call,messages:[{role:'user',content:'PRIVATE_UNVERIFIED_INPUT'}]});assert.equal(response.status,409);assert.equal(captures,0);assert.equal(f.stub.rows.size,0);}
 finally{await f.close();}
});
test('an uncorroborated final answer records the guard without inventing a provider time or a save',async()=>{
 const captures=[],f=await httpFixture({captureExchange:args=>{captures.push(args);return audit.captureExchange(args);}});
 try{
  const body=await f.prepare('I need a ceiling fan installed.',{observed:false});body.stream=false;const response=await f.request(body);
  assert.equal(response.status,200);const completion=await response.json();assert.match(completion.choices[0].message.content,/missed part of that.*What work/);assert.equal(captures[0].rejection.recoveryText,completion.choices[0].message.content);assert.equal(completion.choices[0].message.tool_calls,undefined);assert.equal(captures[0].rejection.code,'controlled_final_transcript_pending');
  assert.equal(captures.length,1);assert.equal(captures[0].rejection.timestampSource,'server_received');
  assert.equal(captures[0].rejection.providerTimestamp,null);assert.equal(captures[0].rejection.expectedQuestion,null);
  assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);assert.equal(f.posts.length,0);
 }finally{await f.close();}
});
test('a changed runtime scope cannot attach caller values as an authenticated rejection',async()=>{
 let captures=0;const f=await httpFixture({captureExchange:args=>{captures++;return audit.captureExchange(args);}});
 try{
  let response=await f.request(await f.prepare('I need a ceiling fan installed.'));assert.equal(response.status,200);await response.text();
  f.stub.rows.get(runtime.keyFor(f.call.id)).data.scope='another-business';
  response=await f.request(await f.prepare('No.',{questionTransform:()=> 'A different question?'}));
  assert.equal(response.status,409);assert.equal((await response.json()).error.code,'controlled_scope_changed');
  assert.equal(captures,1);assert.equal(f.posts.length,0);
 }finally{await f.close();}
});

test('ELI10 rehearsal links recovery choice to a later saved safety answer without claiming it hung up',()=>{
 const out=path.join(folder,'confusion-recovery');const r=spawnSync(process.execPath,['scripts/replay-controlled-voice.js','--scenario=confusion-recovery','--out='+out],{cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:15000});assert.equal(r.status,0,r.stderr);
 const f=JSON.parse(fs.readFileSync(path.join(out,'full-record.json'))).audit,t=timeline.project(f);
 assert.equal(t.coverage.completeForRetainedEvidence,true);assert.equal(t.coverage.unlinkedAnswers,0);
 const selected=timeline.highlights(t);assert.equal(selected[0].decision.rule,'recovery_offered');assert.equal(selected[1].saved.fields.safetyConcern,'none');
 const text=pdf.renderPdf(f).toString();assert.match(text,/HELP OFFERED/);assert.match(text,/without submitting or ending the call/);assert.equal((text.match(/\/Type \/Page\b/g)||[]).length,1);
});
