'use strict';
// Exercise the actual send gate against contradictory evidence, with only the
// network replaced by the existing in-memory Twilio stub.
const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture, installation} = require('./helpers/controlled-call-fixture');

async function permissionAttempt({progress = 23, speechOffset = 0, stopOffset = 150,
  finalOffset = 420, historyOffset = 0, wrongCall = false, wrongTurn = false,
  outOfOrder = false, beforeSend} = {}) {
  const f = fixture();
  for (const text of installation) await f.input(text);
  const prompt = f.last().text;
  const start = Date.now() + 100;
  const turn = 80;
  const transcript = [
    ...f.rows,
    {role:'bot', message:prompt, time:start + historyOffset, endTime:start + historyOffset + 150},
    {role:'user', message:'Yes.', time:start + historyOffset + 260, endTime:start + historyOffset + 420}
  ];
  const speech = {
    type:'assistant.speechStarted', text:prompt, turn, timestamp:start + speechOffset, source:'model',
    timing:{type:'word-progress', wordsSpoken:progress, totalWords:23}
  };
  const stop = {
    type:'speech-update', role:'assistant', status:'stopped', turn:wrongTurn ? turn + 1 : turn,
    timestamp:start + stopOffset, ...(wrongCall ? {call:{...f.call, id:'different-controlled-call'}} : {})
  };
  for (const event of outOfOrder ? [stop, speech, stop] : [speech, stop]) await f.observe(event);
  await f.observe({type:'transcript', role:'user', transcriptType:'final', transcript:'Yes.', timestamp:start + finalOffset});
  await f.observe({type:'conversation-update', messages:transcript, timestamp:start + 750});
  const attempts = [];
  const result = await runtime.run({
    prisma:f.stub.db, authenticated:true, body:{call:f.call, messages:transcript},
    readContext:f.readContext, env:f.env, waitMs:0,
    send:async input => {
      attempts.push(input.toolCall.id);
      if (beforeSend) await beforeSend(f, speech);
      return f.sender(input);
    }
  });
  return {f, attempts, result};
}

for (const [scenario, options] of [
  ['partial word progress followed by a stop', {progress:2}],
  ['assistant started after the consent reply ended', {speechOffset:500, stopOffset:600}],
  ['assistant kept speaking into the consent reply', {stopOffset:300}],
  ['final consent event belongs before the question', {finalOffset:-20}],
  ['historical question and answer predate the pending permission', {historyOffset:-9000}],
  ['speech stop from a different call', {wrongCall:true}],
  ['speech stop from a different turn', {wrongTurn:true}]
]) test('QA-07/09 consent remains unproven with ' + scenario, async () => {
  const {f, attempts, result} = await permissionAttempt(options);
  assert.equal(f.posts.length, 0, 'no stub messages');
  assert.equal(attempts.length, 0, 'do not invoke the notification tool');
  assert.equal(result.shouldSend, false);
  assert.equal(result.row.fields.city, 'Welland');
  assert.equal(result.row.pending.field, 'permission');
});

test('QA-08 valid reordered and repeated delivery yields exactly one text per recipient', async () => {
  const {f, attempts, result} = await permissionAttempt({outOfOrder:true});
  assert.equal(result.receipt.complete, true);
  assert.equal(attempts.length, 1);
  assert.deepEqual(f.posts.map(post => post.To).sort(), [f.context.owner, f.call.customer.number].sort());
});

test('QA-07 partial progress arriving between preparation and dispatch invalidates permission', async () => {
  const {f, attempts, result} = await permissionAttempt({beforeSend:async (f, speech) => {
    await f.observe({...speech, timestamp:speech.timestamp + 100,
      timing:{type:'word-progress', wordsSpoken:23, totalWords:31}});
  }});
  assert.equal(attempts.length, 1, 'late evidence was delivered during the send callback');
  assert.equal(f.posts.length, 0, 'no provider request after contradictory evidence');
  assert.equal(result.receipt.complete, false);
});

// A realistic 13-second spoken recap, 400ms pause, one second of speech.
// Vary the event stream independently from the final conversation history.
// Provider times and server arrival order need not agree.
for (const [scenario, extra, allow] of [
  ['two opposite final answers at the same instant', {text:'No.', offset:1100}, false],
  ['a refusal earlier in the same reply', {text:'No.', offset:430}, false],
  ['an earlier refusal delivered after the affirmative final', {text:'No.', offset:430, late:true}, false],
  ['a different assistant turn stops during the reply', {otherStop:true, offset:240}, false],
  ['an overlapping affirmative refinement', {text:'Yes.', offset:430, refinement:true}, true],
  ['an identical affirmative retransmission', {text:'Yes, you may.', offset:1100}, true]
]) test('QA-07/08 current consent evidence with ' + scenario, async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.UTC(2026,11,15)});
  const f = fixture();
  for (const text of installation) {
    t.mock.timers.tick(2000);
    await f.input(text);
  }
  const start = Date.now() + 300, end = start + 13000, answer = end + 400;
  const prompt = f.last().text;
  const transcript = [
    ...f.rows,
    {role:'bot', message:prompt, time:start, endTime:end},
    ...(extra.refinement ? [{role:'user',message:'Yes.',time:answer,endTime:answer+370}] : []),
    {role:'user', message:'Yes, you may.', time:answer, endTime:answer + 1000}
  ];
  const final = (message, offset) => ({type:'transcript',role:'user',transcriptType:'final',
    transcript:message,timestamp:answer + offset});
  const additional = extra.otherStop
    ? {type:'speech-update',role:'assistant',status:'stopped',turn:81,timestamp:answer + extra.offset}
    : final(extra.text, extra.offset);
  const yes = final('Yes, you may.',1100);
  for (const event of [
    {type:'assistant.speechStarted',source:'model',text:prompt,turn:80,timestamp:start},
    {type:'speech-update',role:'assistant',status:'stopped',turn:80,timestamp:end},
    ...(extra.late ? [yes, additional] : [additional, yes]),
    {type:'conversation-update',messages:transcript,timestamp:answer+1250}
  ]) {
    t.mock.timers.tick(Math.max(5,event.timestamp-Date.now()));
    assert.equal((await f.observe(event)).captured,true);
  }
  let attempted = 0;
  const result = await runtime.run({prisma:f.stub.db, authenticated:true,
    body:{call:f.call, messages:transcript}, readContext:f.readContext, env:f.env,
    waitMs:0, send:input=>{attempted++;return f.sender(input);}});
  assert.equal(f.posts.length, allow ? 2 : 0);
  assert.equal(attempted, allow ? 1 : 0);
  assert.equal(result.shouldSend, allow);
  if (allow) {
    assert.equal(result.receipt.complete,true);
    assert.deepEqual(f.posts.map(post=>post.To).sort(),[f.context.owner,f.call.customer.number].sort());
  }
});
