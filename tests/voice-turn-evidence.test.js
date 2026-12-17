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

// Call 336. The model request and the live conversation update are different
// inputs. Use synthetic identities and offsets from the start of each turn.
async function turn336(f, {safety=false, retry=false, update=true, mutate=()=>{}}={}) {
  f.pause(1600);
  const start = Date.now();
  const line = (retry ? 'Sorry, I missed part of that. ' : '') + f.saved().pending.text;
  const answer = safety ? 'No.' : 'Yes.';
  const [stop,final,qt,qe,at,ae] = safety ? [5128,6764,1132,5832,6752,7232]
    : retry ? [3758,5812,1310,2750,5700,6100] : [2103,4084,1285,3125,3855,4335];
  const transcript = safety ? 'Got it. A ceiling fan installation. Is there an electrical safety concern right now?'
    : retry ? 'Sorry. I missed part of that.' : line;
  const rows = [...f.rows, {role:'bot',message:transcript,time:start+qt,endTime:start+qe},
    {role:'user',message:answer,time:start+at,endTime:start+ae}];
  const messages = structuredClone(rows);
  if (safety) {
    messages.at(-2).message = 'Got it. A ceiling fan installation.';
    for (const r of messages) { delete r.time; delete r.endTime; }
  } else if (!retry) {
    messages.splice(-3,3,{role:'user',message:rows.at(-3).message+' '+answer});
    for (const r of messages) { delete r.time; delete r.endTime; }
  }
  const events = [
    {type:'speech-update',role:'assistant',status:'started',turn:6,timestamp:start},
    {type:'assistant.speechStarted',turn:6,text:line,timestamp:start+2},
    {type:'speech-update',role:'assistant',status:'stopped',turn:6,timestamp:start+stop},
    {type:'transcript',role:'user',transcriptType:'final',transcript:answer,timestamp:start+final}
  ];
  mutate({events,messages,rows,start});
  f.pause(final+100);
  for (const event of events) await f.observe(event);
  if (update) await f.observe({type:'conversation-update',messages:rows,timestamp:start+final-3});
  return {body:{call:f.call,messages},rows};
}

test('336 clipped safety uses the live answer times despite the 704 ms stop offset', async t => {
  const f = caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const {body} = await turn336(f,{safety:true});
  await f.run(body);
  assert.equal(f.saved().fields.safetyConcern,'none');
  assert.equal(f.saved().pending.field,'name');
  assert.equal(f.saved().audit.at(-1).decision.questionEvidence,'speech_turn');
  assert.equal(f.posts.length,0);
});

test('336 separate a saved city from a new callback yes, then require fresh SMS permission', async t => {
  const f = caller(t);
  await f.interview(0,4);
  await beforeTurn(f,'Welland.');
  const {body,rows} = await turn336(f);
  assert.equal(body.messages.at(-1).message,'Welland. Yes.');
  const result = await f.run(body);
  assert.equal(result.message.messages.at(-1).content,'Welland. Yes.');
  assert.equal(result.message.artifact.messages.at(-1).content,'Yes.');
  assert.equal((await f.run({call:f.call,messages:rows})).duplicate,true);
  assert.equal(f.saved().callbackConfirmed,true);
  assert.equal(f.saved().fields.city,'Welland');
  assert.equal(f.saved().audit.at(-1).decision.questionEvidence,'speech_turn');
  assert.equal((await f.run(body)).duplicate,true);
  f.rows.push(...rows.slice(-2));
  await f.interview(6);
  assert.equal(f.posts.length,0);
  await f.reply('Yes, you may.');
  f.assertSubmitted('Welland');
});

test('336 a timed retry clipped to the apology recovers only with full matching speech', async t => {
  const f = caller(t);
  await f.interview(0,4);
  await beforeTurn(f,'Welland.');
  const first = await turn336(f,{update:false});
  await f.blocked(first.body,'controlled_final_transcript_pending');
  f.rows.push(...first.rows.slice(-2));
  const {body} = await turn336(f,{retry:true});
  await f.run(body);
  assert.equal(f.saved().pending.field,'preferredStartDate');
  assert.equal(f.saved().callbackConfirmed,true);
  assert.equal(f.posts.length,0);
});

test('336 two callback yeses refer to separate turns when the retry has fresh proof', async t => {
  const f = caller(t);
  await f.interview(0,4);
  await beforeTurn(f,'Welland.');
  const first = await turn336(f,{update:false});
  await f.blocked(first.body,'controlled_final_transcript_pending');
  f.rows.push(...first.rows.slice(-2));
  const {body} = await turn336(f);
  assert.equal(body.messages.at(-1).message,'Yes. Yes.');
  await f.run(body);
  assert.equal(f.saved().pending.field,'preferredStartDate');
  assert.equal(f.posts.length,0);
});

for (const [why, mutate] of [
  ['a changed city', ({messages})=>{messages.at(-1).message='Toronto. Yes.';}],
  ['an interruption', ({events,start})=>events.push({type:'user-interrupted',timestamp:start+1500})],
  ['a different question', ({events})=>{events[1].text='Do you agree to a quote?';}],
  ['no stop', ({events})=>events.splice(2,1)],
  ['no live timing', ({rows})=>{delete rows.at(-1).time;}],
  ['overlap', ({rows,start})=>{rows.at(-1).time=start+1500;}],
  ['a conflicting answer', ({events,start})=>events.push({type:'transcript',role:'user',transcriptType:'final',transcript:'No.',timestamp:start+3500})],
  ['a separate question in history', ({rows})=>{rows.at(-2).message='May I send texts?';}],
  ['a different earlier answer', ({rows})=>{rows[1].message='A different request.';}]
]) test('336 do not split a callback answer with '+why, async t=>{
  const f = caller(t);
  await f.interview(0,4);
  await beforeTurn(f,'Welland.');
  const {body} = await turn336(f,{mutate});
  await f.blocked(body,'controlled_final_transcript_pending');
  assert.notEqual(f.saved().callbackConfirmed,true);
});

test('336 merged words cannot grant SMS permission even with matching speech and history', async t=>{
  const f = caller(t);
  await f.interview();
  const {body} = await turn336(f);
  await f.blocked(body,'controlled_final_transcript_pending');
});

for (const [why,mutate] of [
  ['apology alone', ({events})=>{events[1].text='Sorry. I missed part of that.';}],
  ['wrong turn', ({events})=>{events[2].turn++;}],
  ['user speech during playback', ({events,start})=>events.push({
    type:'speech-update',role:'user',status:'started',turn:7,timestamp:start+3000})]
]) test('336 cannot confirm from a clipped callback retry with '+why, async t=>{
  const f = caller(t);
  await f.interview(0,4);
  await beforeTurn(f,'Welland.');
  const first = await turn336(f,{update:false});
  await f.blocked(first.body,'controlled_final_transcript_pending');
  f.rows.push(...first.rows.slice(-2));
  const {body} = await turn336(f,{retry:true,mutate});
  await f.blocked(body,'controlled_answer_question_mismatch');
  assert.notEqual(f.saved().callbackConfirmed,true);
});

test('336 an overlapping live safety reply cannot rescue a clipped prompt', async t=>{
  const f = caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const {body} = await turn336(f,{safety:true,mutate({rows,start}) {rows.at(-1).time=start+5000;}});
  await f.blocked(body,'controlled_answer_question_mismatch');
  assert.equal(f.saved().fields.safetyConcern,undefined);
});
