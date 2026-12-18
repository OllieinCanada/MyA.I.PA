'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture,installation} = require('./helpers/controlled-call-fixture');
const state = f => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
const run = (f,body) => runtime.run({prisma:f.stub.db,authenticated:true,body,
  readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});

async function ready(count) {
  const f = fixture();
  f.context.turnPolicy = 2;
  for (const text of [...installation,'Yes.'].slice(0,count)) await f.input(text);
  return f;
}

// Vapi's model request and timed history are independently captured.
// Keep full speech events separate, including duplicate cumulative segments.
async function fragment(f, answer, mode='tail') {
  const planned = state(f).pending.text;
  const body = await f.prepare(answer,{
    interrupted:mode==='interrupted',
    questionTransform:q => mode==='358 safety' ? q.replace('safety','safe')
      : mode==='different history' ? 'Would you like a quote?' : q,
    speechTransform:q => mode==='changed speech' ? q+' Do you agree?' : q
  });
  const q = body.messages.at(-2), a = body.messages.at(-1);
  const turn = f.rows.length-1;
  if (mode!=='no start') await f.observe({type:'speech-update',role:'assistant',status:'started',
    turn:mode==='wrong turn'?turn+1:turn,timestamp:q.time-1});
  await f.observe({type:'assistant.speechStarted',turn,text:planned,timestamp:q.time+1,
    ...(mode==='partial playback'?{timing:{type:'word-progress',wordsSpoken:1,totalWords:9}}:{})});
  if (mode==='conflict') await f.observe({type:'transcript',role:'user',transcriptType:'final',
    transcript:'Yes.',timestamp:q.endTime});
  if (mode==='failure') await f.observe({type:'provider.failed',timestamp:q.time+1});
  q.message = planned.split(' ').slice(0,2).join(' ');
  q.endTime = q.time+1;
  if (mode==='358 safety') {
    q.message='Got it. A ceiling fan installation. Is there an electrical safe';
    body.messages=body.messages.map(({role,message})=>({role,message}));
  }
  if (mode==='358 confirmation') q.message='Thanks. The city spelling matches.';
  if (mode==='middle') q.message=planned.replace('electrical ','');
  if (mode==='beginning') q.message=planned.slice(planned.indexOf(' ')+1);
  if (mode==='wrong prompt') q.message='Do you want a callback?';
  if (mode==='stale') body.messages[0].message='Other work.';
  if (mode==='late') q.endTime=a.endTime;
  if (mode==='different reply') a.message='Yes.';
  return body;
}

for (const allow of [false,true]) test('358 recovers both first replies, keeps permission independent / '+allow,async()=>{
  const f=await ready(1);
  const safety=await fragment(f,'No.','358 safety');
  const first=await run(f,safety);
  assert.equal(first.row.fields.safetyConcern,'none');
  assert.equal(first.row.pending.field,'name');
  assert.equal(first.row.audit.at(-1).decision.questionEvidence,'speech_turn');
  assert.equal((await run(f,safety)).duplicate,true);
  for (const text of installation.slice(2)) await f.input(text);
  await f.input('Actually, the city is Thorold.');
  const spelling=await f.prepare('The spelling is t h o r o l d.');
  await f.observe({type:'speech-update',role:'assistant',status:'started',
    turn:f.rows.length-1,timestamp:spelling.messages.at(-2).time-1});
  await run(f,spelling);
  assert.equal(state(f).audit.at(-1).decision.rule,'city_spelling_matched');
  const confirmation=await fragment(f,'Yes.','358 confirmation');
  const result=await run(f,confirmation);
  assert.equal(result.row.pending.field,'permission');
  assert.equal(result.row.fields.city,'Thorold');
  assert.equal(result.row.audit.at(-1).decision.rule,'details_confirmed');
  assert.equal((await run(f,confirmation)).duplicate,true);
  assert.equal(f.posts.length,0);
  const end=await f.input(allow?'Yes, you may.':'No.');
  if (!allow) assert.equal(end.reason,'text_permission_declined');
  assert.deepEqual(f.posts.map(p=>p.To).sort(),allow?[f.call.customer.number,f.context.owner].sort():[]);
});

for (const [step,answer] of [...installation,'Yes.'].entries()) {
  if (!step) continue;
  test('shared proof advances step '+step+' once with a shorter model interval',async()=>{
    const f=await ready(step);
    const body=await fragment(f,answer);
    const result=await run(f,body);
    assert.equal(result.row.revision,step+1);
    assert.equal(result.row.audit.at(-1).decision.questionEvidence,'speech_turn');
    assert.equal((await run(f,body)).duplicate,true);
    assert.equal(f.posts.length,0);
  });
}
for (const mode of ['beginning','middle']) test('complete independent safety question / '+mode,async()=>{
  const f=await ready(1);
  assert.equal((await run(f,await fragment(f,'No.',mode))).row.pending.field,'name');
});
for (const step of [1,9]) for (const mode of ['no start','wrong turn','changed speech','interrupted',
  'partial playback','different history','failure','wrong prompt','stale','late','different reply']) {
  test('no recovery with conflicting evidence / '+step+' / '+mode,async()=>{
    const f=await ready(step);
    const body=await fragment(f,step===1?'No.':'Yes.',mode);
    if(mode==='different reply' && step===9) body.messages.at(-1).message='No.';
    await assert.rejects(run(f,body),e=>['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(e.code));
    assert.equal(state(f).revision,step);
    assert.equal(f.posts.length,0);
  });
}
test('second final prevents safety recovery',async()=>{
  const f=await ready(1);
  await assert.rejects(run(f,await fragment(f,'No.','conflict')));
  assert.equal(state(f).fields.safetyConcern,undefined);
});
test('a danger report preempts fragment recovery',async()=>{
  const f=await ready(1);
  const result=await run(f,await fragment(f,'No, there are sparks.'));
  assert.equal(result.reason,'safety_stop');
  assert.equal(f.posts.length,0);
});
test('a short generic fragment cannot authorize SMS',async()=>{
  const f=await ready(10);
  await assert.rejects(run(f,await fragment(f,'Yes.')),{code:'controlled_answer_question_mismatch'});
  assert.equal(f.posts.length,0);
});
