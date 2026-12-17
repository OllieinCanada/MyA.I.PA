'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {caller} = require('./helpers/voice-qa-caller');
const runtime = require('../server/controlledCallRuntime');

const {beforeTurn,exchange} = require('./helpers/voice-turn-exchange');

test('335 clipped safety question and one verified caller turn advance directly to name',async t=>{
  const f=caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const {body}=await exchange(f,{safety:true});
  await f.run(body);
  const s=f.saved();
  assert.equal(s.fields.safetyConcern,'none');
  assert.equal(s.pending.field,'name');
  assert.equal(s.audit.at(-1).decision.questionEvidence,'speech_turn');
  assert.equal(f.posts.length,0);
});

for(const [reason,mutate] of [
  ['interruption',(e,at)=>e.push({type:'user-interrupted',timestamp:at+10000})],
  ['conflicting final',(e,at)=>e.push({...e.at(-1),transcript:'Yes.',timestamp:at+16500})],
  ['changed question',e=>{e[2].text='Do you agree to a quote?';}],
  ['wrong turn',e=>{e[3].turn++;}],
  ['incomplete speech',e=>{e[2].timing={type:'word-progress',wordsSpoken:2,totalWords:12};}],
  ['overlap',(e,at)=>{e[4].timestamp=at+14000;}],
  ['missing stop',e=>e.splice(3,1)]
]) test('335 rejects clipped safety and untimed consent with '+reason, async t=>{
  const f=caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const safety=await exchange(f,{safety:true,mutate});
  await f.blocked(safety.body,'controlled_answer_question_mismatch');
  await f.interview(1,8);
  await beforeTurn(f,'No.');
  const consent=await exchange(f,{userEvents:true,mutate});
  await f.run(consent.body);
  assert.equal(f.posts.length,0);
  assert.equal(f.saved().pending.field,'permission');
});

for(const [label,options] of [['1.127s clock offset',{timed:true}],['independent caller boundaries',{userEvents:true}]]) {
  test('335 accepts fresh permission once with '+label, async t=>{
    const f=caller(t);
    await f.interview();
    await beforeTurn(f,'Actually, city is Thorold.');
    const {body}=await exchange(f,options);
    await f.run(body);
    f.assertSubmitted('Thorold');
    assert.equal(f.saved().audit.at(-1).decision.diagnostics.questionSource,'speech_turn');
    assert.equal((await f.run(body)).duplicate,true);
    f.assertSubmitted('Thorold');
  });
}

test('335 untimed yes without caller boundaries or live timing still requires clarification',async t=>{
  const f=caller(t);
  await f.interview(0,8);
  await beforeTurn(f,'No.');
  const {body}=await exchange(f);
  const r=await f.run(body);
  assert.equal(r.reason,'permission_completion_unproven');
  assert.equal(f.posts.length,0);
});

test('335 waits outside the lock for a matching live update and rechecks before submission',async t=>{
  const f=caller(t);
  await f.interview(0,8);
  await beforeTurn(f,'No.');
  const {body,withTimes}=await exchange(f);
  const late = new Promise(resolve=>setTimeout(resolve,10)).then(()=>f.observe({type:'conversation-update',messages:withTimes}));
  await runtime.run({prisma:f.stub.db, authenticated:true, body, readContext:f.readContext,
    env:f.env, send:f.sender, waitMs:150});
  await late;
  f.assertSubmitted('Welland');
});

test('late correction in history vetoes recovered consent even with a matching final',async t=>{
  const f=caller(t);
  await f.interview(0,8);
  await beforeTurn(f,'No.');
  const {body}=await exchange(f,{timed:true});
  const messages=[...body.messages,{role:'user',message:'Actually, change the city.'}];
  await f.observe({type:'conversation-update',messages});
  await f.run(body);
  assert.equal(f.posts.length,0);
  assert.equal(f.saved().pending.field,'permission');
});

test('a new speaker before dispatch invalidates previously verified turn evidence',async t=>{
  const f=caller(t);
  await f.interview(0,8);
  await beforeTurn(f,'No.');
  const {body}=await exchange(f,{userEvents:true});
  let rechecked=false;
  await runtime.run({prisma:f.stub.db, authenticated:true, body, readContext:f.readContext,
    env:f.env, waitMs:0, send:async input=>{
      assert.ok(f.saved().prepared.turnHash);
      await f.observe({type:'speech-update',role:'user',status:'started',turn:19});
      await assert.rejects(runtime.preparedArguments({prisma:f.stub.db,message:input.message,
        context:f.context,provided:{}}),/notification_record_prepare_required/);
      rechecked=true;
      return {complete:false};
    }});
  assert.equal(rechecked,true);
  assert.equal(f.posts.length,0);
});

test('335 speech spacing recovers safety then a clipped name and finishes with fresh consent',async t=>{
  const f=caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  for (const [turn,fragment,reply,field] of [
    [3,'Got it. A ceiling fan installation.','No.','name'],
    [7,'The team offers a free installation quote.','Michael.','streetAddress']
  ]) {
    const {text}=f.saved().pending;
    f.pause(500);
    const start=Date.now();
    // The first safety exchange had 4.974s of assistant speech, then
    // 1.468s before the caller started. Repeat that spacing for the name.
    const events=[
      {type:'speech-update',role:'assistant',status:'started',turn,timestamp:start},
      ...[50,52].map(offset=>({type:'assistant.speechStarted',turn,text,timestamp:start+offset})),
      {type:'speech-update',role:'assistant',status:'stopped',turn,timestamp:start+4974},
      {type:'speech-update',role:'user',status:'started',turn:turn-1,timestamp:start+6442},
      {type:'speech-update',role:'user',status:'stopped',turn:turn-1,timestamp:start+7042},
      {type:'transcript',role:'user',transcriptType:'final',transcript:reply,timestamp:start+7182}
    ];
    for(const e of events) {
      f.pause(e.timestamp-Date.now());
      await f.observe(e);
    }
    f.rows.push({role:'bot',message:fragment},{role:'user',message:reply});
    await f.observe({type:'conversation-update',messages:f.rows});
    f.pause(100);
    await f.run({call:f.call,messages:f.rows});
    assert.equal(f.saved().pending.field,field);
    assert.equal(f.saved().audit.at(-1).decision.questionEvidence,'speech_turn');
    assert.equal(f.posts.length,0);
  }
  assert.equal(f.saved().fields.name,'Michael');
  assert.equal(f.saved().fields.safetyConcern,'none');
  await f.interview(3);
  await beforeTurn(f,'Actually, city is Thorold.');
  assert.equal(f.posts.length,0);
  const {body}=await exchange(f,{timed:true});
  await f.run(body);
  f.assertSubmitted('Thorold');
});

test('a repeated webhook cannot use up a retry or confirm a missing safety answer', async t => {
  const f = caller(t);
  await beforeTurn(f, 'I need a ceiling fan installed.');
  const first = await f.prepare('No.', {observed:false});
  const repeat = await f.blocked(first, 'controlled_final_transcript_pending');
  assert.equal(await f.blocked(first, 'controlled_final_transcript_pending'), repeat);
  const recovery = await f.reply('No.', {observed:false, questionTransform:()=>repeat, speechTransform:()=>repeat});
  assert.equal(recovery.reason, 'recovery_offered');
  assert.equal(f.saved().pending.field, 'recoveryChoice');
  assert.equal(f.saved().fields.safetyConcern, undefined);
  const retry = await f.reply('Yes.');
  assert.equal(retry.reason, 'recovery_resumed');
  assert.equal(f.saved().pending.field, 'safetyConcern');
  assert.equal(f.saved().fields.safetyConcern, undefined);
  await f.reply('No.');
  assert.equal(f.saved().fields.safetyConcern, 'none');
  assert.equal(f.saved().pending.field, 'name');
  assert.equal(f.posts.length, 0);
});

test('lost finals even at the recovery choice stop without claiming a refusal', async t => {
  const f = caller(t);
  await f.interview();
  for (const step of ['permission','recoveryChoice']) {
    assert.equal(f.saved().pending.field, step);
    const retry = await f.blocked(await f.prepare('Yes.', {observed:false}), 'controlled_final_transcript_pending');
    await f.reply('Yes.', {observed:false, questionTransform:()=>retry, speechTransform:()=>retry});
  }
  assert.equal(f.saved().phase, 'closed');
  assert.equal(f.saved().audit.at(-1).decision.rule, 'clarification_limit');
  assert.equal(f.posts.length, 0);
});

test('a shorter replacement history cannot erase an untimed hazard', async t => {
  const f = caller(t);
  await beforeTurn(f, 'I need a ceiling fan installed.');
  const {body} = await exchange(f, {safety:true});
  body.messages.at(-2).message = f.saved().pending.text;
  await f.observe({type:'conversation-update', messages:[...body.messages.slice(0,-1), {role:'user',message:'I see smoke.'}]});
  f.pause(20);
  await f.observe({type:'conversation-update', messages:body.messages});
  const result = await f.run(body);
  assert.equal(result.reason, 'safety_stop');
  assert.equal(f.saved().fields.safetyConcern, 'reported_hazard');
  assert.equal(f.posts.length, 0);
});

test('an untimed refusal between approval and dispatch survives a stale history refresh', async t => {
  const f = caller(t);
  await f.interview(0,8);
  await beforeTurn(f, 'No.');
  const {body} = await exchange(f, {timed:true});
  let rechecked = false;
  await runtime.run({prisma:f.stub.db, authenticated:true, body, readContext:f.readContext,
    env:f.env, waitMs:0, send:async input=>{
      await f.observe({type:'conversation-update',messages:[...body.messages,{role:'user',message:'Do not text me.'}]});
      f.pause(20);
      await f.observe({type:'conversation-update',messages:body.messages});
      await assert.rejects(runtime.preparedArguments({prisma:f.stub.db, message:input.message,
        context:f.context, provided:{}}), /notification_record_prepare_required/);
      rechecked = true;
      return {complete:false};
    }});
  assert.equal(rechecked, true);
  assert.equal(f.posts.length, 0);
});

for (const [problem, mutate] of [
  ['backward word counts', events=>{
    events[1].timing = {type:'word-progress',wordsSpoken:15,totalWords:30};
    events[2].timing = {type:'word-progress',wordsSpoken:10,totalWords:10};
  }],
  ['a changed prefix', events=>{events[1].text = 'Another address.';}],
  ['a different speaker turn', events=>{events[1].turn--;}]
]) test('a complete last segment cannot override ' + problem, async t => {
  const f = caller(t);
  await f.interview(0,8);
  await beforeTurn(f, 'No.');
  const {body} = await exchange(f, {timed:true,mutate});
  const result = await f.run(body);
  assert.equal(result.shouldSend, false);
  assert.equal(f.posts.length, 0);
});

test('two separate caller replies still trigger the safety response before any retry', async t => {
  const f = caller(t);
  await beforeTurn(f, 'I need a ceiling fan installed.');
  const {body} = await exchange(f, {safety:true, userEvents:false, mutate(events, at) {
    events.splice(-1, 0, {type:'transcript', role:'user', transcriptType:'final',
      transcript:'I see smoke.', timestamp:at+17000});
  }});
  body.messages.splice(-1, 0, {role:'user', message:'I see smoke.'});
  const result = await f.run(body);
  assert.equal(result.reason, 'safety_stop');
  assert.equal(result.endCall, true);
  assert.equal(f.saved().fields.safetyConcern, 'reported_hazard');
  assert.equal(f.posts.length, 0);
});
