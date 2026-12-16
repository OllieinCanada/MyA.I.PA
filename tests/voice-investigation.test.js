'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const reviewer = require('../server/callRepairReview');
const audit = require('../server/callConversationAudit');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const {fixture, installation} = require('./helpers/controlled-call-fixture');

// Exercise the actual controller, journal, independent state read and exported
// timeline in memory. The notification sender uses the fixture's fake transport.
function rehearsal() {
 const f = fixture();
 let handle;
 registerControlledVoice({
  app:{post(_path, _auth, route) {handle = route;}},
  prisma:f.stub.db, readContext:f.readContext, env:f.env, send:f.sender, logFailure:()=>{}
 });
 const wrong = {questionTransform:()=> 'An unrelated question?'};
 async function say(text, options) {
  const body = await f.prepare(text, {after:f.rows.at(-1)?.endTime || 0, ...options});
  await handle({vapiWebhookAuthenticated:true,body}, {
   setHeader(){}, type(){}, send(){}, status(n){assert.equal(n,200);return this;}
  });
 }
 function report(endedReason='customer-ended-call', mutate=()=>{}) {
  const businessId=f.context.businessId;
  const journal=structuredClone(f.stub.rows.get(audit.keyFor(f.call.id)).data);
  mutate(journal);
  const evidence=audit.buildAudit({...f.call, endedReason, artifact:{messages:f.rows}}, {businessId,journal});
  return audit.exportAudit({id:1,businessId,endedReason,toolCallSummary:{intakeReport:{audit:evidence}}});
 }
 return {say,report,wrong,posts:f.posts,rows:f.rows};
}
const codes = file => reviewer.inspect(file)?.signals || [];

test('a successful final consent preserves the four recovered problems in a synthetic #334 sequence',async()=>{
 const {say,report,wrong,posts}=rehearsal();
 await say('Hi');
 for(const [i,answer] of installation.entries()){
  if([0,1,5].includes(i)){await say(answer,wrong);await say(answer,wrong);}
  await say(answer);
 }
 // The first two blocked answers cannot prove the caller's intended correction.
 await say('A change.',wrong);
 await say('Pardon me, I mean my city.');
 await say('One correction.',wrong);
 await say('Actually, city is Testville.');
 assert.equal(posts.length,0);
 assert.ok(codes(report()).includes('caller_exit_during_intake'));
 await say('Yes, you may.');
 const file=report();
 assert.equal(file.decisionTracker.steps.at(-1).rule,'fresh_permission');
 const review=reviewer.inspect(file);
 assert.deepEqual(review.signals,[
  'work_saved_after_retries','safety_saved_after_retries',
  'callback_confirmed_after_retries','city_corrected_after_retries'
 ]);
 assert.doesNotMatch(JSON.stringify(review)+reviewer.appendix(review),/Testville|Synthetic Caller|Welland|1 Synthetic Street|exchange-/);
 assert.match(reviewer.appendix(review),/Related offline checks — QA-04, QA-05/);
 const reordered={...file,eventTimeline:{...file.eventTimeline,turns:[...file.eventTimeline.turns].reverse()}};
 assert.deepEqual(codes(reordered),review.signals);
 const queued=new Map();
 const db={runtimeStore:{async createMany({data:[row],skipDuplicates}){
  assert.equal(skipDuplicates,true);queued.set(row.key,row);
 }}};
 const env={CALL_REPAIR_AI_ENABLED:'true',CALL_REPAIR_AI_BACKEND:'self_hosted'};
 await reviewer.queueLocal(db,7,review,env);
 await reviewer.queueLocal(db,7,reviewer.inspect(reordered),env);
 assert.equal(queued.size,1);
 assert.equal(posts.length,2,'one simulated submission to each role');
});

test('replayed deliveries, unlinked transcripts and stale state cannot prove a recovered rejection',async()=>{
 const {say,report,wrong}=rehearsal();
 await say(installation[0]);
 await say('No.',wrong);
 await say('No.',wrong);
 await say('No.');
 const standard=report();
 const code='safety_saved_after_retries';
 assert.ok(codes(standard).includes(code));
 for(const mutate of [
  ([,a,b])=>{b.toolCallId=a.toolCallId;},
  ([,a])=>{a.database.fields.city='Changed';},
  ([,a])=>{a.rejection.expectedField='city';},
  ([,a])=>{a.rejection.dispatchInvoked=true;},
  ([,,,save])=>{save.result.revision++;},
  ([,,,save])=>{save.database.decision.changedFields=[];},
  captures=>captures.splice(1,1)
 ]){
  const file=report('assistant-ended-call',journal=>mutate(journal.captures));
  assert.ok(!codes(file).includes(code));
 }
 assert.deepEqual(codes({...standard,valuesExpired:true}),[]);
});

test('QA-11 distinguishes a caller exit with an open step from an intentional stop or unknown ending',async()=>{
 const {say,report,wrong,rows}=rehearsal();
 await say(installation[0]);
 await say('No.',wrong);
 const code='caller_exit_during_intake';
 const unfinished=report();
 assert.ok(codes(unfinished).includes(code));
 assert.match(reviewer.appendix(reviewer.inspect(unfinished)),/reason for leaving is unknown/);
 assert.ok(!codes(report('assistant-ended-call')).includes(code));
 assert.ok(!codes(report('')).includes(code));
 assert.ok(!codes(report('customer-ended-call',journal=>{journal.truncated=true;})).includes(code));
 rows.push({role:'user',message:'An unlinked reply.',time:rows.at(-1).time+1000});
 assert.ok(!codes(report()).includes(code));
 assert.ok(codes(report()).includes('incomplete'));
 rows.pop();
 await say('Cancel.');
 assert.ok(!codes(report()).includes(code));
});

test('rejections without a matching earlier saved revision leave the retry history unknown',async()=>{
 const {say,report,wrong}=rehearsal();
 await say('Hi');
 await say(installation[0],wrong);
 await say(installation[0],wrong);
 await say(installation[0]);
 const noAnchor=report('assistant-ended-call',journal=>journal.captures.shift());
 assert.ok(codes(noAnchor).includes('incomplete'));
 assert.ok(!codes(noAnchor).includes('work_saved_after_retries'));
});
