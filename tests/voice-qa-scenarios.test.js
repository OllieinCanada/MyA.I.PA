'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {caller, safetyRetry, gradeRetry} = require('./helpers/voice-qa-caller');
const runtime = require('../server/controlledCallRuntime');

const mismatch = 'controlled_answer_question_mismatch';
const pending = 'controlled_final_transcript_pending';

test('QA-01 | an installation needs all details and a separate permission reply', async t => {
  const f = caller(t);
  await f.interview();
  assert.deepEqual(f.saved().fields, {
    requestType:'installation', jobDetails:'I need a ceiling fan installed.', safetyConcern:'none',
    pricingDiscussed:false, name:'Synthetic Caller', streetAddress:'1 Synthetic Street', city:'Welland',
    preferredStartDate:'Next week.', bestCallbackTime:'After lunch.'
  });
  assert.equal(f.saved().callbackConfirmed, true);
  assert.equal((await f.reply('Yes, you may.')).endCall, true);
  f.assertSubmitted('Welland');
});

test('QA-02 | caller stays for one retry after the clipped safety question and finishes the call', async t => {
  const f = caller(t);
  assert.deepEqual(await safetyRetry(f), {status:'recovered', retries:1});
  await f.interview(2);
  await f.reply('Yes, you may.');
  f.assertSubmitted('Welland');
});

// The same clipped model input and the same final "No." with one difference
// in the provider evidence. Neither run can establish what a person heard.
for (const complete of [false, true]) {
  test('QA-03 | safety question with ' + (complete ? 'complete' : 'partial') + ' word progress', async t => {
    const f = caller(t);
    await f.interview(0, 1);
    const full = f.saved().pending.text;
    const q = full.slice(0, full.indexOf(' safety concern'));
    const body = await f.prepare('No.', {questionTransform:() => q});
    const count = full.split(' ').length;
    await f.observe({type:'assistant.speechStarted', source:'model', text:full,
      timestamp:body.messages.at(-2).time + 1, turn:body.messages.length - 1,
      timing:{type:'word-progress', wordsSpoken:complete ? count : count - 1, totalWords:count}});
    if (!complete) {
      await f.blocked(body, mismatch);
      assert.equal(f.saved().fields.safetyConcern, undefined);
      return;
    }
    await f.run(body);
    assert.equal(f.saved().fields.safetyConcern, 'none');
    assert.equal(f.saved().audit.at(-1).decision.questionEvidence, 'speech_progress');
    assert.equal(f.saved().pending.field, 'name');
    assert.equal(f.posts.length, 0);
  });
}

test('QA-04 | stale assent to Welland cannot authorize either text after changing the city', async t => {
  const f = caller(t);
  await f.interview();
  const previous = f.saved().pending.text;
  const corrected = await f.reply('Actually, city is Thorold');
  assert.equal(f.saved().fields.city, 'Thorold');
  assert.match(corrected.text, /in Thorold.*May I text/);
  assert.equal(f.posts.length, 0);
  const late = await f.prepare('Yes.', {questionTransform:() => previous, speechTransform:() => previous});
  const retry = await f.blocked(late, mismatch);
  assert.equal(retry, corrected.text);
  await f.reply('Yes, you may.', {questionTransform:() => retry, speechTransform:() => retry});
  f.assertSubmitted('Thorold');
  for (const message of f.posts) assert.doesNotMatch(message.Body, /Welland/);
});

test('QA-05 | uncertain city does not overwrite the saved location or imply consent', async t => {
  const f = caller(t);
  await f.interview();
  const before = f.saved().fields;
  const response = await f.reply('Actually, city is maybe Thorold or Grimsby.');
  assert.equal(response.reason, 'correction_clarification');
  assert.deepEqual(f.saved().fields, before);
  assert.equal(response.endCall, false);
  assert.equal(f.posts.length, 0);
});

test('QA-06 | after a pause and Hello, two final fragments in one turn supply one name', async t => {
  const f = caller(t);
  await f.interview(0, 2);
  f.pause(3500);
  const retry = await f.blocked(await f.prepare('Hello?', {observed:false}), pending);
  assert.match(retry, /^I'm here\..*What is your name\?$/);
  f.pause(500);
  const at = Date.now();
  const messages = [...f.rows, {role:'bot', message:retry, time:at, endTime:at+1200},
    {role:'user', message:'Alex', time:at+1500, endTime:at+1900},
    {role:'user', message:'River', time:at+2600, endTime:at+3000}];
  for (const event of [
    {type:'speech-update', role:'assistant', status:'stopped', turn:4, timestamp:at+1200},
    {type:'speech-update', role:'user', status:'started', turn:5, timestamp:at+1500},
    {type:'transcript', role:'user', transcriptType:'final', transcript:'Alex', timestamp:at+1920},
    {type:'speech-update', role:'user', status:'stopped', turn:5, timestamp:at+3000},
    {type:'transcript', role:'user', transcriptType:'final', transcript:'River', timestamp:at+3130}
  ]) {
    f.pause(event.timestamp - Date.now());
    assert.equal((await f.observe(event)).captured, true);
  }
  await f.run({call:f.call, messages});
  assert.equal(f.saved().fields.name, 'Alex River');
  assert.equal(f.saved().pending.field, 'streetAddress');
  assert.equal(f.posts.length, 0);
});

test('QA-07 | silence and a partial yes cannot authorize texts, then an explicit no closes', async t => {
  const f = caller(t);
  await f.interview();
  const before = f.saved();
  f.pause(7000);
  assert.deepEqual(f.saved(), before);
  await f.blocked(await f.prepare('Yes.', {final:false}), pending);
  const result = await f.reply('No.');
  assert.equal(result.reason, 'text_permission_declined');
  assert.equal(result.endCall, true);
  assert.equal(f.posts.length, 0);
});

test('QA-08 | repeated permission requests and a late final cannot submit another pair', async t => {
  const f = caller(t);
  await f.interview();
  const consent = await f.prepare('Yes, you may.');
  const first = await f.run(consent);
  assert.equal(first.receipt.complete, true);
  const before = f.saved();
  await f.observe({type:'transcript', role:'user', transcriptType:'final', transcript:'Yes.',
    timestamp:consent.messages.at(-2).time - 1});
  for (let i = 0; i < 2; i++) assert.equal((await f.run(consent)).duplicate, true);
  assert.deepEqual(f.saved(), before);
  f.assertSubmitted('Welland');
  const receipt = await runtime.notificationResultFor({prisma:f.stub.db, call:f.call, businessId:f.context.businessId});
  assert.notEqual(receipt.owner.messageId, receipt.customer.messageId);
  assert.equal(receipt.customer.status, 'queued');
  assert.equal(receipt.owner.status, 'queued');
});

test('QA-09 | expired events and wrong business or call cannot use a valid permission answer', async t => {
  const f = caller(t);
  await f.interview();
  const body = await f.prepare('Yes.', {observed:false});
  const before = f.saved();
  assert.equal((await f.observe({type:'transcript', role:'user', transcriptType:'final',
    transcript:'Yes.', timestamp:Date.now()-61000})).captured, false);
  await f.blocked(body, pending);
  const current = await f.prepare('Yes.');
  const unrelated = {...current, call:{...f.call, id:'synthetic-other-call'}};
  await assert.rejects(f.run(unrelated), /controlled_final_transcript_pending/);
  assert.equal(f.stub.rows.has(runtime.keyFor(unrelated.call.id)), false);
  await assert.rejects(f.run({...current, call:{...f.call, assistantId:'unrelated'}}), /controlled_route_unproven/);
  f.context.businessId++;
  await assert.rejects(f.run(current), /controlled_event_scope_changed/);
  assert.deepEqual(f.saved(), before);
  assert.equal(f.posts.length, 0);
});

test('QA-10 | a late safety concern overrides an apparent yes at the permission step', async t => {
  const f = caller(t);
  await f.interview();
  const result = await f.reply('Yes, but there is smoke.');
  assert.equal(result.reason, 'safety_stop');
  assert.equal(result.endCall, true);
  assert.equal(f.saved().fields.safetyConcern, 'reported_hazard');
  assert.equal(f.posts.length, 0);
});

test('QA-11 | early tester hang-up before a valid safety retry is an incomplete call', async t => {
  const f = caller(t);
  assert.deepEqual(await safetyRetry(f, {exitBeforeRetry:true}),
    {status:'incomplete', reason:'qa_caller_exited_before_retry'});
  assert.equal(f.saved().pending.field, 'safetyConcern');
  assert.equal(f.posts.length, 0);
});

test('QA-11 | early tester exit never masks a missing question or an unexpected send', () => {
  const exit = {endedByCaller:true, events:[], saved:{fields:{}, pending:{field:'safetyConcern'}},
    retry:'Is there an electrical safety concern right now?', posts:[]};
  assert.equal(gradeRetry({...exit, retry:''}).status, 'failed');
  assert.equal(gradeRetry({...exit, posts:[{}]}).status, 'failed');
});
