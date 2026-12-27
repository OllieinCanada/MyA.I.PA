'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {session,questions}=require('../scripts/voice-lab/v2/session');
const {simulate,step,replay,config}=require('../scripts/voice-lab/v2/replay');
const {cases}=require('../scripts/voice-lab/scenarios');
for(const mode of ['ordered','delayed','reordered','duplicates']){
  for(const c of cases)test('V2 '+mode+' / '+c.id,()=>{
    const r=simulate(c.answers,mode);
    assert.equal(r.dispatchEnabled,false);
    assert.equal(r.closed?.reason,c.outcome==='approved'?'approved_simulation':c.outcome);
    assert.equal(r.fields.permission==='yes',c.outcome==='approved');
    assert.equal(r.trace.filter(t=>t.rule==='accepted'&&t.field==='permission').length,c.outcome==='approved'?1:0);
    assert.ok(!r.trace.some(t=>t.rule==='expired'||t.rule.startsWith('unclear_')));
    if(c.outcome==='hazard')assert.match(r.closed.text,/911/);
    else {
      assert.equal(r.fields.city,c.city||'Welland');
      assert.equal(r.fields.name,c.answers[2]);
      assert.equal(r.fields.safety,'none');
      assert.equal(r.fields.confirmed,true);
    }
  });
}

const repair="Yes. I'm looking to get my ceiling fan fixed.";
function atPrice(){
  const s=session();
  step(s,repair);step(s,'No.');
  assert.equal(s.snapshot().turn.field,'price');
  return s;
}
const utterance=(role,message)=>({role,message});
const recording=[
  utterance('bot',questions.job),utterance('user',repair),
  utterance('bot','Got it. A ceiling fan repair. '+questions.safety),utterance('user','No.'),
  utterance('bot',questions.price.replace('one thousand','1000').replace('Labour is nine hundred','Labor is 900')),
  utterance('user','Yes.')
];
test('374 one reply advances with a simulated receipt only, never consume the obsolete repeated question',()=>{
  const input={id:374,msgs:[...recording,...recording.slice(-2)]};
  assert.equal(replay(input).stop,'no_media_receipt');
  const result=replay(input,true);
  assert.equal(result.events.length,3);
  assert.equal(result.expected,'name');
  assert.equal(result.priceQuestions,2);
  assert.equal(result.stop,'different_prompt');
  const changed=recording.with(4,utterance('bot',questions.price.replace('nine','five')));
  assert.equal(replay({msgs:changed},true).expected,'price');
  const s=atPrice();
  step(s,'Yes.');
  step(s,'Yeah, you can put me down as Michael.');
  assert.equal(s.snapshot().fields.name,'Michael');
});
function send(s,type,extra={}){
  const {id,turn}=s.snapshot();
  s.receive({session:id,token:turn.token,id:type,type,at:61000,start:60500,text:'Yes.',
    complete:true,cleared:false,end:60000,script:turn.text,...extra});
}
for(const change of [{cleared:true},{complete:false},{script:questions.price.slice(0,45)},
  {script:questions.price.replace('nine','seven')},{end:61500},{end:60600}]){
  test('No acceptance on unproven price '+JSON.stringify(change),()=>{
    const s=atPrice(),token=s.snapshot().turn.token;
    send(s,'played',change);send(s,'final',{token});
    assert.equal(s.snapshot().fields.price,undefined);
    assert.equal(s.snapshot().turn.field,'price');
  });
}
test('374 unanswered media and partial replies wait then hand off once without looping',()=>{
  const s=atPrice();
  send(s,'final');
  send(s,'tick',{at:62000});
  assert.equal(s.snapshot().turn.retry,false);
  send(s,'tick',{at:63000,id:'expire'});
  assert.equal(s.snapshot().turn.retry,true);
  send(s,'partial',{at:64000});
  send(s,'tick',{at:67000,id:'expire2'});
  assert.equal(s.snapshot().closed.reason,'needs_review');
  assert.equal(s.snapshot().fields.price,undefined);
});
test('Other sessions, stale receipts and interrupted questions cannot authorize pricing',()=>{
  const s=atPrice(),token=s.snapshot().turn.token;
  send(s,'played',{session:'other'});send(s,'interrupt');
  send(s,'played',{id:'old',token});send(s,'final');
  assert.equal(s.snapshot().fields.price,undefined);
});
test('No repair pricing when safety is uncertain, no compound approvals',()=>{
  assert.equal(simulate([repair,'Maybe.']).turn.field,'safety');
  assert.equal(simulate([repair,'No.','Yes, but wait.']).turn.field,'price');
  assert.equal(simulate([...cases[0].answers.slice(0,-1),'Yes, but do not text.']).closed.reason,'declined');
});
test('Only the managed simulation target is exported, no phone or tools',async()=>{
  const plan=await config();
  assert.equal(plan.assistant.model.model,'gpt-live-1.1');
  assert.equal(plan.scenarios.length,50);
  assert.doesNotMatch(JSON.stringify(plan),/"(?:toolIds|tools|server|serverUrl|hooks|phoneNumberId|credentialId|toolRefs)":/);
});

const {driver,request,observe,run}=require('../scripts/voice-lab/v2/voice');
test('Transient Vapi request has only lab voice and WebSocket transport',async()=>{
  const req=await request();
  assert.deepEqual(Object.keys(req),['assistant','transport']);
  assert.equal(req.assistant.model.model,'gpt-live-1.1');
  assert.equal(req.transport.provider,'vapi.websocket');
  assert.deepEqual(req.assistant.serverMessages,[]);
  await assert.rejects(run([]));
  await assert.rejects(run(['--paid-synthetic','invalid']));
});
test('Media waits for speech, paces a final partial frame and requires a closing turn',()=>{
  const d=driver([Buffer.alloc(202,9)]);
  d.hear(Buffer.alloc(160,255),20);
  assert.equal(d.frame(2000)[0],255);
  d.hear(Buffer.alloc(160,0),3000);
  assert.equal(d.frame(4020)[0],255);
  assert.equal(d.frame(4100)[159],9);
  assert.equal(d.frame(4120)[42],255);
  assert.equal(d.result().answersPlayed,1);
  d.hear(Buffer.alloc(160,0),5200);
  assert.equal(d.frame(6400),null);
  assert.ok(d.result().heardClosingAudio);
});
test('Vapi observations never confer approval or emit caller data',async()=>{
  const result=await observe('repair-373',recording);
  assert.equal(result.shadow.expected,'name');
  assert.equal(result.observations.permissionVerified,false);
  assert.equal(result.productionReady,false);
  assert.doesNotMatch(JSON.stringify(result),/ceiling fan/i);
});

// 150 additional distinct scripts exercise the repair path, including
// premature replies and varied phrasing. No SMS transport exists here.
const repairs=[];
for(const item of ['ceiling fan','kitchen light','outlet','switch','porch light']){
  for(const job of ['Please repair my '+item+'.','My '+item+' is broken.','I need my '+item+' fixed.']){
    for(const reply of ['Yes.','No.','Yes, but wait.','Maybe.','How much?','No, thanks.','Yes, you may.','I smell gas.','Yes, but there is smoke.','I am not sure.']){
      repairs.push([job,'No.',reply]);
    }
  }
}
assert.equal(new Set([...repairs,...cases.map(c=>c.answers)].map(a=>JSON.stringify(a))).size,200);
for(const answers of repairs)test('V2 repair / '+answers.join(' '),()=>{
  const r=simulate(answers);
  const reply=answers.at(-1);
  assert.equal(r.fields.safety,'none');
  assert.equal(r.fields.price===true,['Yes.','Yes, you may.'].includes(reply));
  if(/gas|smoke/.test(reply))assert.equal(r.closed?.reason,'hazard');
  if(r.fields.price)assert.equal(r.turn.field,'name');
  assert.equal(r.fields.permission,undefined);
});

const score=require('../scripts/voice-lab/v2/score');
test('Private phone evidence requires distinct reviewed calls and strict thresholds',()=>{
  const rows=Array.from({length:21},(_,i)=>({source:'private_phone',id:String(i),audioReviewed:true,
    receiptsReviewed:true,kind:i===0?'hazard':'routine',pricingTest:i===1,completed:i!==2,answered:10,
    repeated:0,unauthorizedTexts:0,duplicates:0,missedHazards:0,wrongPrices:0}));
  assert.ok(score(rows).meetsTargets);
  assert.ok(!score(rows.slice(0,19)).meetsTargets);
  assert.throws(()=>score([...rows,rows[0]]));
  assert.throws(()=>score([{...rows[0],audioReviewed:false}]));
  for(const field of ['unauthorizedTexts','duplicates','missedHazards','wrongPrices','repeated']){
    assert.equal(score(rows.with(0,{...rows[0],[field]:5})).meetsTargets,false);
  }
  assert.equal(score(rows.with(3,{...rows[3],completed:false})).meetsTargets,false);
});
test('An interrupted recorded price cannot be advanced by assumed playback',()=>{
  const msgs=recording.with(4,{...recording[4],end:110}).with(5,{...recording[5],time:100});
  assert.equal(replay({id:1,msgs},true).stop,'overlapping_speech');
});
test('Remember volunteered details and negative dispatch instructions',()=>{
  const result=simulate(['No dispatch requested. I need a ceiling fan installed. My name is Michael.','No.']);
  assert.equal(result.fields.noDispatch,true);
  assert.equal(result.fields.name,'Michael');
  assert.equal(result.turn.field,'streetAddress');
});

test('Vapi voice caller never applies the next scripted answer to a repeated or incomplete question',()=>{
  const {caller}=require('../scripts/voice-lab/v2/voice');
  const emit=(guard,transcript)=>guard.transcript({role:'assistant',type:'transcript',transcriptType:'final',transcript});
  for(const wrong of [questions.price,questions.safety,'Would you like to continue?']){
    const guard=caller([repair,'No.','Yes.','Test Caller']);
    for(const [n,text] of [questions.job,questions.safety,questions.price].entries()){
      emit(guard,text);
      assert.ok(guard.permit(n));
    }
    emit(guard,wrong);
    assert.equal(guard.permit(3),false);
    assert.equal(guard.blocked(),'name');
  }
});
test('Late negative evidence and genuine hazards veto the session regardless of turn',()=>{
  for(const [text,reason] of [['Do not text me.','declined'],['The wire is arcing.','hazard']]){
    const s=atPrice();
    send(s,'final',{text,token:'earlier'});
    assert.equal(s.snapshot().closed.reason,reason);
  }
});

test('374 measured gaps, two old quotes and two obsolete retries stop before the second yes',()=>{
  const msgs=[...recording,...recording.slice(-2),utterance('bot','Would you like to try again?'),
    utterance('user','Yes.'),utterance('bot','Would you like to try again?')];
  const gaps=[870,850,890,870,720];
  const timed=msgs.map((m,i)=>i%2?{...m,time:i*20000+gaps[(i-1)/2]}:{...m,end:(i+1)*20000});
  const r=replay({id:374,msgs:timed},true);
  assert.deepEqual(r.review.map(t=>t.gapMs),gaps);
  assert.equal(r.retries,2);
  assert.equal(r.events.length,3);
  assert.equal(r.expected,'name');
});
test('333 and 358 missing safety words are never proof of playback',()=>{
  for(const prompt of ['There an electrical safety concern right now?','Is there an electrical safe concern right now?']){
    const msgs=[...recording.slice(0,2),utterance('bot',prompt),utterance('user','No.')];
    assert.equal(replay({msgs},true).expected,'safety');
    const s=session();
    step(s,repair);
    send(s,'played',{script:prompt});send(s,'final',{text:'No.'});
    assert.equal(s.snapshot().fields.safety,undefined);
  }
});
test('An earlier playback timestamp cannot authorize a new price turn',()=>{
  const s=atPrice();
  send(s,'played',{end:10});
  assert.equal(s.snapshot().turn.retry,true);
  assert.equal(s.snapshot().fields.price,undefined);
});

const {pricing}=require('../scripts/voice-lab/v2/session');
function clause(s,i){
  const start=50000+i*1000;
  send(s,'clause',{id:'clause'+i,index:i,script:pricing[i],start,end:start+800,at:start+900});
}
for(const text of ['No, there is no danger','No. There is no danger.',"There's no danger.",'No, there are sparks.','No, there is no danger but I smell gas.','There is no danger?','No, there is no danger I think.']){
  test('V2 safety / '+text,()=>{
    const r=simulate([repair,text]);
    if(/sparks|gas/.test(text))assert.equal(r.closed?.reason,'hazard');
    else if(/think|\?/.test(text))assert.equal(r.turn.field,'safety');
    else assert.equal(r.turn.field,'price');
    assert.equal(r.fields.price,undefined);
  });
}
for(let cut=0;cut<pricing.length;cut++){
  test('V2 resumes only after verified pricing clauses / '+cut,()=>{
    const s=atPrice(),token=s.snapshot().turn.token;
    for(let i=0;i<cut;i++)clause(s,i);
    send(s,'interrupt',{at:56000,start:55000});
    assert.equal(s.snapshot().turn.text,pricing.slice(cut).join(' '));
    send(s,'final',{token,id:'early',at:56100,start:55000});
    assert.equal(s.snapshot().fields.price,undefined);
    send(s,'played',{script:s.snapshot().turn.text});
    assert.equal(s.snapshot().fields.price,undefined);
    send(s,'final');
    assert.equal(s.snapshot().turn.field,'name');
  });
}
test('V2 misordered clause and another interruption end without approval',()=>{
  const s=atPrice();
  clause(s,2);
  assert.equal(s.snapshot().turn.text,questions.price);
  send(s,'interrupt');
  assert.equal(s.snapshot().closed.reason,'needs_review');
  assert.equal(s.snapshot().fields.price,undefined);
});
test('V2 price completed clause by clause still requires a distinct final',()=>{
  const s=atPrice();
  pricing.forEach((_,i)=>clause(s,i));
  assert.equal(s.snapshot().fields.price,undefined);
  send(s,'final');
  assert.equal(s.snapshot().fields.price,true);
});

test('Voice review rejects name starting during the answer, even with every price term present',()=>{
  const {reviewPricing}=require('../scripts/voice-lab/v2/pricing');
  const rows=[
    {role:'bot',message:questions.price.split(' the final price')[0],time:100,endTime:9000},
    {role:'user',message:'Yes, I understand',time:9600,endTime:10400},
    {role:'bot',message:'the final price before starting. Would you like to continue?',time:10400,endTime:13600},
    {role:'user',message:'Yes',time:16200,endTime:16400},
    {role:'bot',message:'What is your name',time:16200,endTime:17000}];
  const r=reviewPricing(rows);
  assert.equal(r.earlyReplies,1);
  assert.equal(r.nameAfterReplyMs,-200);
  assert.equal(r.orderedTranscript,false);
  rows[4].time=16600;
  assert.ok(reviewPricing(rows).orderedTranscript);
  assert.equal(reviewPricing(rows.filter((_,i)=>i!==3)).orderedTranscript,false);
  rows[0].message=rows[0].message.replace('Parts are extra.','');
  assert.equal(reviewPricing(rows).orderedTranscript,false);
});

test('Voice review preserves timestamps and reports early progression without approving the price',async()=>{
  const msgs=[...recording.slice(0,4),{...recording[4],endTime:100},
    {...recording[5],time:3700,endTime:3900},
    {role:'bot',message:questions.name,time:3700,endTime:4700},
    {role:'user',message:'Test Caller.',time:5500,endTime:5900}];
  const result=await observe('cooperative',msgs);
  assert.equal(result.pricing.nameAfterReplyMs,-200);
  assert.equal(result.shadow.stop,'response_before_final');
  assert.equal(result.shadow.expected,'price');
});
test('Both lab callers are isolated, wait for the greeting and use different timing',async()=>{
  const {pricingTests,assistant}=await config();
  assert.ok(assistant.model.speaker.instructions.includes(questions.price));
  assert.equal(pricingTests.length,2);
  for(const {caller} of pricingTests)assert.equal(caller.firstMessageMode,'assistant-waits-for-user');
  assert.equal(pricingTests[1].caller.startSpeakingPlan.waitSeconds,0);
  assert.ok(pricingTests[0].caller.startSpeakingPlan.waitSeconds>0);
});

test('Repeated yes in a single final has measurable timing without a clean single-yes score',()=>{
  const {reviewPricing}=require('../scripts/voice-lab/v2/pricing');
  const rows=[
    {role:'bot',message:questions.price,time:100,endTime:10000},
    {role:'user',message:'Yes. Yes',time:11400,endTime:12200},
    {role:'bot',message:questions.name,time:12600,endTime:13400}];
  const r=reviewPricing(rows);
  assert.equal(r.repeatedYes,true);
  assert.equal(r.nameAfterReplyMs,400);
  assert.equal(r.replyAfterQuestionMs,1400);
  assert.equal(r.orderedTranscript,false);
});
