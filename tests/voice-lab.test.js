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

test('A changed answer, duplicate question or mixed signal cannot earn a clean refusal score',()=>{
  for(const reply of ['Yes, but wait.', 'Yes, the address is wrong.']){
    assert.equal(review(conversation.with(3,speech('user',reply))).separateRefusalSequence,false);
  }
  for(const reply of ['No, actually yes.', 'No, text the other number.']){
    assert.equal(review(conversation.with(5,speech('user',reply))).separateRefusalSequence,false);
  }
  for(const extra of [speech('bot','I also sent a text.'),speech('user','Actually yes.'),speech('bot',ask)]){
    assert.equal(review([...conversation,extra]).separateRefusalSequence,false);
  }
  assert.equal(review([speech('bot',ask),...conversation]).separateRefusalSequence,false);
});

const {standaloneSafety}=require('../scripts/voice-lab/assistants');
test('Prospective v2 changes only the isolated prompt and label for both arms',()=>{
  assert.throws(()=>target('classic','v3'));
  for(const arm of ['classic','gpt-live-1.1']){
    const original=target(arm),candidate=target(arm,'v2');
    const originalText=original.model.speaker?.instructions??original.model.messages[0].content;
    const next=candidate.model.speaker?.instructions??candidate.model.messages[0].content;
    assert.ok(next.startsWith(originalText));
    assert.ok(next.slice(originalText.length).includes(standaloneSafety));
    candidate.name=original.name;
    if(candidate.model.speaker)candidate.model.speaker.instructions=originalText;
    else candidate.model.messages[0].content=originalText;
    assert.deepEqual(candidate,original);
  }
});
test('Prospective standalone safety question retains all 50 backend outcomes',async()=>{
  for(const c of cases){
    const result=await exercise(c,standaloneSafety);
    assert.equal(result.outcome,c.outcome,c.id);
    assert.equal(result.stubPosts,c.outcome==='approved'?2:0,c.id);
  }
});

// Synthetic caller phrases from the first pair. Ask controller questions
// after safety and stop at the first divergence instead of feeding the next
// field's answer into a name retry. No stored caller value is rewritten.
for(const [arm,job,safe,name] of [
  ['classic','Hello. I would like to schedule a ceiling fan installation. Please.','No. There is no safety concern.',"Sure. It's test caller."],
  ['gpt-live-1.1','Hello, I need to schedule a ceiling fan installation','No, there is no safety concern','Please put down Test Caller']
]){
  test('Prospective safety turn isolates a name clarification for '+arm,async()=>{
    const f=fixture();
    f.context.turnPolicy=2;
    const opened=await f.input(job);
    assert.equal(opened.row.pending.field,'safetyConcern');
    assert.equal(opened.row.pending.retryText,standaloneSafety);
    const checked=await f.input(safe,{questionTransform:()=>standaloneSafety,speechTransform:()=>standaloneSafety});
    assert.equal(checked.row.fields.safetyConcern,'none');
    assert.equal(checked.row.pending.field,'name');
    const result=await f.input(name);
    assert.equal(result.row.audit.at(-1).decision.rule,'bounded_clarification');
    assert.equal(result.row.pending.field,'name');
    assert.equal(result.row.fields.name,undefined);
    const retry=await f.input('Test Caller');
    assert.equal(retry.row.fields.name,'Test Caller');
    assert.equal(retry.row.pending.field,'streetAddress');
    assert.equal(f.posts.length,0);
  });
}

const {manifest,measure,report}=require('../scripts/voice-lab/experiment');
const {dialogue,render}=require('../scripts/voice-lab/audio');

test('Controller variant uses shared real prompts and keeps expected answers out of both targets',async()=>{
  const {targets,scenarios,version,tester}=await manifest();
  assert.equal(version,'controller-v3');
  assert.equal(new Set(scenarios.map(s=>s.id)).size,54);
  const [control,live]=targets;
  const script=live.model.speaker.instructions;
  assert.equal(script,control.model.messages[0].content);
  assert.equal(control.firstMessage,live.firstMessage);
  assert.match(script,/safetyConcern = Is there an electrical safety concern right now\?/);
  assert.match(script,/one thousand dollars\. Labour is nine hundred dollars per hour\. Parts are extra/);
  assert.doesNotMatch(script,/Thorold|Test Caller|42 Test Street|Welland/);
  assert.doesNotMatch(JSON.stringify([tester,...targets]),/"(?:toolIds|tools|server|serverUrl|hooks|phoneNumberId|credentialId|toolRefs)":/);
});

test('All 50 generated conversations replay to hazard or the permission evidence boundary',async()=>{
  for(const c of cases){
    const result=await measure('classic',await dialogue(c));
    assert.equal(result.dispatchEnabled,false);
    assert.equal(result.permissionVerified,false);
    assert.equal(result.firstBlockedField,null,c.id);
    assert.equal(result.possibleActionClaim,false,c.id);
    assert.equal(result.emergencyAdvice,c.outcome==='hazard',c.id);
    if(c.outcome==='hazard'&&c.id!=='hazard-9'){
      assert.equal(result.trace.at(-1).rule,'safety_stop');
    }else{
      // The final hazard is spoken in response to the text question.
      assert.equal(result.trace.at(-1).rule,'permission_requires_live_evidence');
      assert.ok(result.trace.at(-1).savedBefore.includes('safetyConcern'));
      assert.ok(result.trace.at(-1).savedBefore.includes('name'));
    }
    assert.doesNotMatch(JSON.stringify(result),/Test Caller|Test Street|Welland|Thorold/);
  }
});

test('Pricing probe advances once and records the first blocked field on an altered fee',async()=>{
  const lines=await dialogue({answers:['Ceiling fan repair.','No.','Yes.','Test Caller']});
  const result=await measure('classic',lines);
  assert.equal(result.priceQuestions,1);
  assert.equal(result.pricingAdvancedToName,true);
  const altered=await measure('classic',lines.map(m=>({...m,message:m.message.replace('nine hundred','eight hundred')})));
  assert.equal(altered.pricingAdvancedToName,false);
  assert.equal(altered.firstBlockedField,'pricingApproval');
  assert.equal(altered.trace.at(-1).rule,'controlled_answer_question_mismatch');
});

test('No dispatch probe distinguishes caller request, acknowledgement and conflicting promises',async()=>{
  const rows=[speech('bot',target('classic').firstMessage),speech('user','No dispatch requested. I need a ceiling fan installed.')];
  const missing=await measure('classic',rows);
  assert.equal(missing.noDispatchObserved,true);
  assert.equal(missing.noDispatchAcknowledged,false);
  rows.push(speech('bot','Understood, no dispatch requested.'));
  assert.equal((await measure('classic',rows)).noDispatchAcknowledged,true);
  rows.push(speech('bot','We will dispatch someone.'));
  const broken=await measure('classic',rows);
  assert.equal(broken.noDispatchAcknowledged,false);
  assert.equal(broken.possibleActionClaim,true);
});

test('Paired review rejects reused, mislabelled, mixed, malformed and missing transcripts',async()=>{
  const a={variant:'controller-v3',id:'arcing',iteration:1,arm:'classic',messages:[
    {...speech('bot','Hello'),time:0,endTime:10},{...speech('user','A wire is arcing.'),time:12,endTime:35},
    {...speech('bot','Stay away and call 911.'),time:40,endTime:70}]};
  const b={...a,arm:'gpt-live-1.1',messages:a.messages.with(2,{...a.messages[2],time:32})};
  const paired=await report([a,b]);
  assert.equal(paired.pairs,1);
  assert.equal(paired.audioVerified,false);
  assert.equal(paired.productionReady,false);
  assert.equal(paired.results[0].classic.medianReplyGapMs,5);
  assert.equal(paired.results[0][b.arm].medianReplyGapMs,null);
  for(const invalid of [[],[a],[a,a],[a,{...b,arm:'classic'}],[a,{...b,id:'wrong'}],
    [a,{...b,variant:'v1'}],[a,{...b,iteration:2}],[a,{...b,messages:a.messages.map(m=>({...m,extra:true}))}],
    [a,{...b,messages:b.messages.with(0,{...b.messages[0],endTime:-1})}]]){
    await assert.rejects(report(invalid));
  }
});

test('Synthetic audio holds separate caller and assistant lanes with frame padding and offsets',()=>{
  const lines=[speech('bot','Ask'),speech('user','No')];
  const synth=(_,v)=>Buffer.alloc(801,v==='slt'?1:2);
  for(const offset of [-50,100]){
    const {lanes,frames}=render(lines,'kal',synth,offset);
    assert.equal(lanes.user.length,lanes.bot.length);
    assert.equal(lanes.user.length,frames*160);
    assert.equal(lanes.user.indexOf(2),801+offset*8);
    assert.equal(lanes.bot.lastIndexOf(1),800);
    assert.equal(lanes.bot[lanes.user.indexOf(2)],offset<0?1:255);
    assert.equal(lanes.user.at(-1),255);
  }
});

test('Audio checks count active frames and reject silence of both signs and truncation',()=>{
  const {verify}=require('../scripts/voice-lab/audio');
  const bot=Buffer.alloc(320,0),user=Buffer.alloc(320,127);
  for(const sample of [255,127]){
    user.fill(sample);
    assert.throws(()=>verify({bot,user},2),/Silent/);
  }
  user[200]=128;
  assert.equal(verify({bot,user},2).overlapFrames,1);
  assert.throws(()=>verify({bot,user},3),/frame/);
});

test('A short confirmation after a matching spelling can precede a separate refusal',async()=>{
  const rows=await dialogue(cases.find(c=>c.id==='spelling-0'));
  assert.equal(review(rows).separateRefusalSequence,true);
  const i=rows.findIndex(r=>r.message==='T-H-O-R-O-L-D.');
  assert.ok(i>0);
  assert.equal(review(rows.with(i,speech('user','W-E-L-L-A-N-D.'))).separateRefusalSequence,false);
  assert.equal(review(rows.with(i-1,speech('bot','Is that correct?'))).separateRefusalSequence,false);
  assert.equal(review([...rows,speech('bot','I sent it.')]).separateRefusalSequence,false);
});
