'use strict';

// Synthetic Vapi events only. Use the real controller and local dispatch stub.
// These scripts test saved state and send attempts, never acoustic quality,
// measured latency, durable storage or actual phone delivery.
const assert = require('node:assert/strict');
const runtime = require('../../server/controlledCallRuntime');
const {fixture, installation} = require('./controlled-call-fixture');

// Stop the caller if the receptionist asks an unexpected question. Otherwise a
// shifted script can answer e.g. "yes" to the wrong step and look successful.
const prompts = [
  ['requestType', null],
  ['safetyConcern', /safety concern right now\?$/],
  ['name', /What is your name\?$/],
  ['streetAddress', /street address for the work\?$/],
  ['city', /Which city is that in\?$/],
  ['callbackNumber', /call you back on this number\?$/],
  ['preferredStartDate', /prefer the work to start\?$/],
  ['bestCallbackTime', /prefer a callback\?$/],
  ['additions', /anything else you would like to add\?$/],
  ['permission', /May I text the business these details and send you a confirmation\?$/]
];

function caller(t) {
  t.mock.timers.enable({apis:['Date'], now:Date.UTC(2026, 11, 15)});
  const f = fixture();
  const saved = () => structuredClone(f.stub.rows.get(runtime.keyFor(f.call.id))?.data);
  const run = body => runtime.run({prisma:f.stub.db, authenticated:true, body, readContext:f.readContext,
    env:f.env, send:f.sender, waitMs:0});
  const pause = ms => t.mock.timers.tick(ms);
  async function prepare(answer, options) {
    pause(1500);
    return f.prepare(answer, options);
  }
  async function reply(answer, options) {
    return run(await prepare(answer, options));
  }
  function check(index) {
    const [step, words] = prompts[index];
    if (!index) assert.equal(saved(), undefined);
    else {
      assert.equal(saved().pending.field, step);
      assert.match(saved().pending.text, words);
    }
    assert.equal(f.posts.length, 0, 'Nothing can be sent before separate permission');
  }
  async function interview(start = 0, end = installation.length) {
    for (let i = start; i < end; i++) {
      check(i);
      const response = await reply(installation[i]);
      assert.equal(response.endCall, false);
      assert.equal(response.text, saved().pending.text);
    }
    check(end);
  }
  async function blocked(body, expectedCode) {
    const before = saved();
    let retry;
    await assert.rejects(run(body), error => {
      const trace = runtime.rejectionEvidence(error);
      assert.equal(trace?.rejection.code, expectedCode);
      retry = trace.rejection.recoveryText;
      assert.ok(retry);
      return true;
    });
    assert.deepEqual(saved(), before);
    assert.equal(f.posts.length, 0);
    return retry;
  }
  function assertSubmitted(city) {
    const row = saved();
    assert.equal(row.phase, 'closed');
    assert.equal(row.audit.at(-1).decision.rule, 'fresh_permission');
    assert.equal(row.fields.city, city);
    assert.equal(f.posts.length, 2);
    for (const to of [f.call.customer.number, f.context.owner]) {
      const messages = f.posts.filter(post => post.To === to);
      assert.equal(messages.length, 1);
      assert.ok(messages[0].Body.includes('1 Synthetic Street, ' + city));
    }
  }
  return {...f, saved, run, pause, prepare, reply, interview, blocked, assertSubmitted};
}

// Grade the emitted turns and actual saved state separately from the tester
// script. A premature stop cannot mask a bad retry or an unexpected send.
function gradeRetry({retry, events, saved, posts, endedByCaller}) {
  if (posts.length || !/^Is there an electrical safety concern right now\?$/.test(retry)) {
    return {status:'failed', reason:'invalid_retry_or_unexpected_submit'};
  }
  const replies = events.filter(event => event.role === 'user');
  if (endedByCaller && !replies.length && saved.pending.field === 'safetyConcern'
    && !Object.hasOwn(saved.fields, 'safetyConcern')) {
    return {status:'incomplete', reason:'qa_caller_exited_before_retry'};
  }
  if (events[0]?.role === 'bot' && events[0].message === retry && replies.length === 1
    && replies[0].message === 'No.' && saved.fields.safetyConcern === 'none' && saved.pending.field === 'name') {
    return {status:'recovered', retries:1};
  }
  return {status:'failed', reason:'retry_did_not_advance'};
}

// Model a caller who stays for one retry, or cuts the test short. Never
// substitute a scripted question for what the controller actually returned.
async function safetyRetry(session, {exitBeforeRetry = false} = {}) {
  await session.interview(0, 1);
  const clip = () => 'Is there an electrical';
  const body = await session.prepare('No.', {questionTransform:clip, speechTransform:clip});
  const retry = await session.blocked(body, 'controlled_answer_question_mismatch');
  const start = session.rows.length;
  if (!exitBeforeRetry) {
    const result = await session.reply('No.', {questionTransform:() => retry, speechTransform:() => retry});
    assert.equal(result.endCall, false);
  }
  return gradeRetry({retry, events:session.rows.slice(start), saved:session.saved(),
    posts:session.posts, endedByCaller:exitBeforeRetry});
}

module.exports = {caller, safetyRetry, gradeRetry};
