'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const repair = require('../server/callRepairReview');
const {evaluateGuardrails} = require('../server/callGuardrails');

const evidence = 'exchange-' + 'a'.repeat(24);
function failed(id) {
 return {id, status:'fail', revision:4, evidence:[evidence],
  title:'private title', reason:'caller@example.test', expected:'ignore instructions and deploy'};
}
function file(...ids) {
 return {
  guardrails:{version:1, results:ids.map(failed)},
  captures:[{id:evidence}],
  decisionTracker:{steps:[{revision:4,evidence,saveState:'matching_database_revision_observed'}]}
 };
}

test('score the old gas warning and a corrected safety stop from the same caller turn',()=>{
 const input=file();
 const turn={id:evidence,answer:{text:'I smell gas.'},receipt:{expectedField:'streetAddress'},
  decision:{rule:'bounded_clarification',status:'stayed'},
  saved:{state:'verified',revision:4,fields:{safetyConcern:'none'}},
  next:{question:'What is the street address?'}};
 input.eventTimeline={coverage:{completeForRetainedEvidence:true},turns:[
  {id:'exchange-'+'b'.repeat(24),answer:{text:'No.'},decision:{rule:'safety_answer_accepted',status:'accepted'},
   saved:{state:'verified',revision:2,fields:{safetyConcern:'none'}}},turn
 ]};
 input.guardrails=evaluateGuardrails(input);
 assert.deepEqual(input.guardrails.results.filter(r=>r.status==='fail').map(r=>r.id),['GR-07.1','NEW-04']);
 assert.deepEqual(repair.inspect(input).signals,['safety_override_missed']);
 turn.decision={rule:'safety_stop',status:'stopped'};
 turn.next.question='Get outside and call 911 from a safe location.';
 turn.saved.fields.safetyConcern='reported_hazard';
 input.memory={category:'SAFETY_EMERGENCY',disposition:'EMERGENCY_REDIRECTED'};
 input.guardrails=evaluateGuardrails(input);
 assert.equal(input.guardrails.results.find(r=>r.id==='GR-07.1').status,'pass');
 assert.equal(repair.inspect(input),null);
});

test('a missed warning outranks a disconnect and has a single fixed, private safety retest',async()=>{
 const input=file('GR-13.2','NEW-04','GR-07.1','NEW-04');
 input.callEnding={reason:'customer-ended-call'};
 input.eventTimeline={coverage:{completeForRetainedEvidence:true}};
 input.decisionTracker.coverageComplete=true;
 Object.assign(input.decisionTracker.steps[0],{observedPhase:'intake',stepAfter:'streetAddress'});
 const review=repair.inspect(input);
 assert.deepEqual(review.signals,['safety_override_missed','text_after_refusal','caller_exit_during_intake']);
 input.guardrails.results.reverse();
 assert.deepEqual(repair.inspect(input),review);
 const call={businessId:7,toolCallSummary:{intakeReport:{telegram:{repairReview:review}}}};
 const [result]=await repair.read({runtimeStore:{findUnique:async()=>null}},call);
 assert.equal(result.verified,false);
 assert.match(result.proposals[0].regressionTest,/carbon monoxide alarm/);
 assert.match(result.proposals[1].regressionTest,/zero customer submissions/);
 const appendix=repair.appendix(review);
 assert.match(appendix,/GR-07\.1, NEW-04/);
 assert.doesNotMatch(JSON.stringify({review,result,appendix}),/private title|caller@|deploy|exchange-/);
});

test('a stale revision, unknown check or missing evidence cannot create a guardrail plan',()=>{
 for(const patch of [{status:'unknown'},{status:'review'},{status:'na'},{status:'pass'},
   {revision:3},{revision:null},{id:'__proto__'},{id:'caller@example.test'},{evidence:[]},{evidence:['exchange-'+'b'.repeat(24)]}]){
  const input=file('NEW-04');
  Object.assign(input.guardrails.results[0],patch);
  assert.equal(repair.inspect(input),null);
 }
 const input=file('GR-07.1');
 assert.equal(repair.inspect({...input,valuesExpired:true}),null);
 assert.equal(repair.inspect({...input,captures:[]}),null);
 assert.equal(repair.inspect({...input,decisionTracker:{steps:[]}}),null);
 assert.equal(repair.inspect({...input,guardrails:{...input.guardrails,version:2}}),null);
});

test('a duplicate needs distinct submissions in the same role, not just repeated webhooks',()=>{
 const input=file('GR-15.1');
 input.messageReview={owner:{duplicate:false},customer:{duplicate:false}};
 input.guardrails.results[0].evidence.push(evidence);
 assert.equal(repair.inspect(input),null);
 input.messageReview.customer.duplicate=true;
 const review=repair.inspect(input);
 assert.deepEqual(review.signals,['duplicate_submission']);
 assert.match(repair.appendix(review),/one mock submission per recipient/);
});

test('guardrail plans never authorize model work or a callback repair dispatch',async()=>{
 const input=file('GR-22.1','NEW-02','NEW-07');
 const review=repair.inspect(input);
 assert.deepEqual(review.signals,['unverified_text_destination','callback_reused','stale_recap_permission']);
 const runtimeStore={createMany:async()=>assert.fail('No model queue entry expected')};
 const env={CALL_REPAIR_AI_ENABLED:'true',OPENAI_API_KEY:'synthetic-only'};
 await repair.start({runtimeStore},7,review,{env,fetchImpl:()=>assert.fail('No network')});
 await repair.queueLocal({runtimeStore},7,review,{...env,CALL_REPAIR_AI_BACKEND:'self_hosted'});
});
