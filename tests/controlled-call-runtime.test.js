'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture,installation}=require('./helpers/controlled-call-fixture');

for (const businessId of [7, 8]) test('full durable signup call ' + businessId + ' saves, asks one question, and submits both texts once', async () => {
  const f = fixture(businessId), spoken = [];
  for (const text of installation) {
    const result = await f.input(text); spoken.push(result.text);
    assert.ok((result.text.match(/\?/g) || []).length <= 1);
    assert.equal(f.posts.length, 0, 'No send before the single complete permission question');
  }
  assert.match(spoken[0], /^Got it—a ceiling fan installation\./);
  assert.match(spoken.at(-1), /May I text the business these details and send you a confirmation\?$/);
  assert.doesNotMatch(spoken.join(' '), /spell|callbackNumber|bestCallbackTime|preferredStartDate/);
  const sent = await f.input('Yes, you may.');
  assert.equal(sent.receipt.complete, true, JSON.stringify(sent.receipt));
  assert.equal(f.posts.length, 2);
  assert.deepEqual(new Set(f.posts.map(x => x.To)), new Set([f.context.owner, f.call.customer.number]));
  const saved = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  assert.equal(saved.fields.city, 'Welland'); assert.equal(saved.fields.preferredStartDate, 'Next week.');
  assert.equal(saved.fields.bestCallbackTime, 'After lunch.'); assert.equal(saved.fields.requestType, 'installation');
  assert.equal(saved.phase, 'closed');
  const retry = await runtime.run({prisma: f.stub.db, authenticated: true, body: {call: f.call, messages: f.rows},
    readContext: f.readContext, env: f.env, send: () => {throw Error('must not resend');}, waitMs: 0});
  assert.equal(retry.duplicate, true); assert.equal(retry.text, ''); assert.equal(f.posts.length, 2);
});
test('repair paraphrase saves work before speech, applies saved prices once, then advances', async () => {
  const f = fixture();
  assert.equal((await f.input("I'm looking to get a ceiling fan fixed.")).text, 'Got it—a ceiling fan repair. Is there an electrical safety concern right now?');
  const price = await f.input('No.');
  assert.match(price.text, /one hundred twenty-five dollars and fifty cents/);
  assert.match(price.text, /ten dollars and twenty-five cents per hour/);
  assert.match(price.text, /Would you like to continue\?$/);
  assert.equal((await f.input('Yes.')).text, 'What is your name?');
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields.pricingDiscussed, true);
  assert.equal(f.posts.length, 0);
});
test('bare fan gets exactly one work question and clear repair answer advances', async () => {
  const f = fixture(); assert.equal((await f.input('Ceiling fan.')).text, 'What would you like done to the ceiling fan?');
  assert.match((await f.input('Repair.')).text, /^Got it—a ceiling fan repair\. Is there an electrical safety concern/);
});
test('refusal prevents sending; interrupted permission cannot authorize either text', async () => {
  for (const mode of ['refused', 'interrupted']) {
    const f = fixture(); for (const text of installation) await f.input(text);
    const answer = await f.input(mode === 'refused' ? 'No.' : 'Yes.', {interrupted: mode === 'interrupted'});
    assert.equal(f.posts.length, 0); assert.equal(answer.shouldSend, false);
    if (mode === 'refused') assert.equal(answer.endCall, true);
    else assert.equal(answer.reason, 'permission_completion_unproven');
  }
});
test('unknown greeting gets bounded clarification, retains known facts and never becomes city', async () => {
  const f = fixture(); for (const text of installation.slice(0, 4)) await f.input(text);
  assert.equal((await f.input('Hi')).text, 'Please tell me the city or town for the work.');
  assert.equal((await f.input('Hi')).endCall, true);
  const row = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  assert.equal(row.fields.city, undefined); assert.equal(row.fields.name, 'Synthetic Caller'); assert.equal(f.posts.length, 0);
});
test('partial or uncorroborated input cannot save a new answer', async () => {
  for (const options of [{final: false}, {observed: false}]) {
    const f = fixture(); await assert.rejects(f.input('I need a ceiling fan installed.', options), /controlled_final_transcript_pending/);
    assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)), false); assert.equal(f.posts.length, 0);
  }
});
test('recording objection and a reported hazard close without notification or routine intake', async () => {
  const objection = fixture(); assert.equal((await objection.input("Don't record this call.")).endCall, true);
  assert.equal(objection.posts.length, 0);
  const hazard = fixture(); const result = await hazard.input('My ceiling fan is sparking.');
  assert.match(result.text, /call 911/); assert.equal(result.endCall, true); assert.equal(hazard.posts.length, 0);
});
test('correction replaces only that field, recaps again and invalidates the earlier permission', async () => {
  const f = fixture(); for (const text of installation) await f.input(text);
  const corrected = await f.input('Actually, city is Thorold');
  assert.match(corrected.text, /in Thorold/); assert.match(corrected.text, /May I text/); assert.equal(f.posts.length, 0);
  assert.equal(corrected.row.fields.bestCallbackTime, 'After lunch.');
  assert.equal((await f.input('Yes.')).receipt.complete, true);
});
test('a fresh process can continue from database state; losing send acknowledgement never retries', async () => {
  const f = fixture(); for (const text of installation) await f.input(text);
  // Inject a send crash after the durable sending claim. It is never requeued.
  const original = f.sender;
  const at = Date.now() + 30, q = f.last().text;
  f.rows.push({role: 'bot', message: q, time: at, endTime: at + 2}, {role: 'user', message: 'Yes.', time: at + 3, endTime: at + 5});
  await f.observe({type: 'assistant.speechStarted', turn: 99, text: q, timestamp: at});
  await f.observe({type: 'speech-update', role: 'assistant', status: 'stopped', turn: 99, timestamp: at + 2});
  await f.observe({type: 'transcript', role: 'user', transcriptType: 'final', transcript: 'Yes.', timestamp: at + 5});
  await f.observe({type: 'conversation-update', messages: f.rows, timestamp: at + 5});
  const options = {prisma: f.stub.db, authenticated: true, body: {call: f.call, messages: f.rows}, readContext: f.readContext, env: f.env, waitMs: 0};
  await assert.rejects(runtime.run({...options, send: async () => {throw Error('lost response');}}), /lost response/);
  const recovered = await runtime.run({...options, send: original});
  assert.equal(recovered.duplicate, true); assert.equal(f.posts.length, 0);
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.phase, 'sending');
});
test('wrong binding, missing authentication and client-supplied approval cannot create state', async () => {
  const f = fixture();
  await assert.rejects(runtime.run({prisma: f.stub.db, authenticated: false, body: {}, readContext: f.readContext, env: f.env}), /controlled_auth/);
  await assert.rejects(runtime.run({prisma: f.stub.db, authenticated: true, body: {call: {...f.call, assistantId: 'other'}}, readContext: f.readContext, env: f.env}), /controlled_route/);
  assert.equal(f.stub.rows.size, 0);
});
