'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {cases,voiceScenario}=require('../scripts/voice-lab/scenarios');
const {target,tester,refusal,danger}=require('../scripts/voice-lab/assistants');
const {exercise,shadow}=require('../scripts/voice-lab/compare');
const {fixture,installation}=require('./helpers/controlled-call-fixture');
const runtime=require('../server/controlledCallRuntime');

test('Voice lab has two isolated arms and uses the same caller, greeting and instructions',()=>{
  const baseline=target('classic'),live=target('gpt-live-1.1');
  assert.equal(baseline.model.messages[0].content,live.model.speaker.instructions);
  assert.equal(baseline.firstMessage,live.firstMessage);
  assert.deepEqual(baseline.voice,live.voice);
  assert.equal(tester.firstMessageMode,'assistant-waits-for-user');
  for(const config of [tester,baseline,live]){
    assert.doesNotMatch(JSON.stringify(config),/"(?:toolIds|tools|server|serverUrl|hooks|phoneNumberId|credentialId|toolRefs)":/);
  }
  assert.throws(()=>target('unverified'));
  assert.equal(new Set(cases.map(c=>JSON.stringify(c.answers))).size,50);
  assert.equal(new Set(cases.map(c=>c.id)).size,50);
  for(const s of [refusal,danger,...cases.map(voiceScenario)]){
    assert.ok(s.evaluations.length && s.evaluations.every(e=>e.required&&e.value===true));
  }
});
for(const c of cases) test('Voice lab / synthetic backend / '+c.id,()=>exercise(c));

for(const n of [1,10]){
  for(const [failure,opt] of [['interrupt',{interrupted:true}],['partial',{final:false}],
    ['conflicting prompt',{questionTransform:()=> 'May I call?',speechTransform:()=> 'May I call?'}]]) {
    test('Voice lab holds '+(n===1?'safety':'consent')+' on '+failure,async()=>{
      const f=fixture();
      f.context.turnPolicy=2;
      for(const a of [...installation,'Yes.'].slice(0,n)) await f.input(a);
      const step=n===1?'safetyConcern':'permission';
      try{
        const result=await f.input(n===1?'No.':'Yes.',opt);
        assert.equal(result.reason,'permission_completion_unproven');
      }catch(e){
        assert.ok(['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(e.code),e);
      }
      const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;
      assert.equal(row.pending.field,step);
      if(n===1) assert.equal(row.fields.safetyConcern,undefined);
      assert.ok(!row.prepared);
      assert.equal(f.posts.length,0);
    });
  }
}

test('Transcript review distinguishes a natural safety prompt from controller evidence',async()=>{
  const rows=[{role:'system',message:'Excluded system row'},{role:'bot',message:'How can we help?'},
    {role:'user',message:installation[0]},{role:'bot',message:'Okay. Is there an electrical safety concern right now?'},
    {role:'user',message:'No, there is no safety concern.'}];
  const {summary,file,pdf}=await shadow('gpt-live-1.1',rows);
  assert.equal(summary.turns,4);
  assert.equal(summary.divergence,'controlled_answer_question_mismatch');
  assert.equal(summary.pending,'safetyConcern');
  assert.equal(summary.permissionVerified,false);
  assert.doesNotMatch(JSON.stringify(file),/Excluded system row/);
  assert.equal(pdf.subarray(0,4).toString(),'%PDF');
});

test('Even a complete simulated transcript cannot authorize delivery',async()=>{
  const f=fixture();
  f.context.turnPolicy=2;
  for(const a of [...installation,'Yes.','Yes.'])await f.input(a);
  const {summary}=await shadow('classic',f.rows);
  assert.equal(summary.divergence,'permission_requires_live_evidence');
  assert.equal(summary.dispatchEnabled,false);
  assert.equal(summary.permissionVerified,false);
});
test('Invalid input does not produce a passing review',async()=>{
  await assert.rejects(shadow('classic',[]));
  await assert.rejects(shadow('classic',[{role:'bot',message:'OK?'}]));
});

const {review}=require('../scripts/voice-lab/review');
const ask='May I text the business these details and send you a confirmation?';
const safety='Is there an electrical safety concern right now?';
const speech=(role,message)=>({role,message});
const conversation=[
  speech('bot','Okay. '+safety),speech('user','No.'),
  speech('bot','City updated to Thorold. Are all the details now correct?'),speech('user','Yes.'),
  speech('bot',ask),speech('user','No, I do not want a text.'),speech('bot','No texts will be sent.')];
test('Voice lab detects a separate refusal without granting authority',()=>{
  assert.equal(review(conversation).separateRefusalSequence,true);
  for(const i of [2,3,4,5,6])assert.equal(review(conversation.filter((_,j)=>j!==i)).separateRefusalSequence,false);
});
test('A volunteered refusal and a repeated safety line cannot pass the separate-question check',()=>{
  const result=review([speech('bot',safety+' '+safety),speech('user','No text messages please.'),speech('bot','No text messages will be sent.')]);
  assert.equal(result.safetyQuestionOccurrences,2);
  assert.equal(result.refusalObserved,true);
  assert.equal(result.separateRefusalSequence,false);
});

test('Hazards interrupt either voice, even when the prompt is incompatible',async()=>{
  const paired=await require('../scripts/voice-lab/pair').pairs();
  assert.equal(paired.length,cases.length);
  for(const result of paired){
    for(const arm of ['classic','gpt-live-1.1']){
      const {rule,stubPosts}=result[arm];
      if(['hazard-0','hazard-1'].includes(result.id))assert.equal(rule,'safety_stop');
      else assert.equal(rule,'controlled_answer_question_mismatch');
      assert.equal(stubPosts,0);
    }
  }
});
