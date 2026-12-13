'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {sameSpokenQuestion} = require('../server/spokenQuestionMatch');
const runtime = require('../server/controlledCallRuntime');
const {fixture, installation} = require('./helpers/controlled-call-fixture');

const cosmeticallyTranscribed = text => text.replace(/, /g, '. ').replace(/\?/g, '.').toUpperCase().replace(/ /g, '  ');
test('all dash types, sentence punctuation, case and whitespace compare without rewriting input', () => {
  const expected = 'Got it, a ceiling fan installation. Is there an electrical safety concern right now?';
  for (const dash of ['-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '.', ',']) {
    const actual = expected.replace(', a', dash + ' A');
    assert.equal(sameSpokenQuestion(actual, expected), true, dash);
    assert.equal(sameSpokenQuestion(actual.toUpperCase().replace(/ /g, '\n '), expected), true);
  }
  assert.equal(sameSpokenQuestion('What\u2019s your name?', "What's your name?"), true);
  assert.equal(sameSpokenQuestion('Can we call 9055550102.', 'Can we call 9055550102?'), true);
});
test('different meaning, words, digits, prices, signs, order and incomplete questions cannot match', () => {
  for (const [actual, expected] of [
    ['Do send these texts?', 'Do not send these texts?'],
    ["Don't send these texts?", 'Do send these texts?'],
    ['Is there an electrical safety concern?', 'Is there an electrical safety concern right now?'],
    ['Can we call 9055550103?', 'Can we call 9055550102?'],
    ['The price is $12550.', 'The price is $125.50.'],
    ['The price is $1.25.', 'The price is $1,25.'],
    ['The price is $-125.', 'The price is $125.'],
    ['The price is $125.', 'The price is $+125.'],
    ['At 123125 Test Street.', 'At 123-125 Test Street.'],
    ['After 12 30.', 'After 12:30.'],
    ['Send your confirmation and text the team?', 'Text the team and send your confirmation?'],
    ['Call me after lunch.', 'Call me before lunch.'],
    ['Can we call 905 555 0102?', 'Can we call 9055550102?'],
    ['', ''], [null, null], ['???', '...'], ['x'.repeat(5001), 'x'.repeat(5001)]
  ]) assert.equal(sameSpokenQuestion(actual, expected), false, JSON.stringify([actual, expected]));
});
test('Call309 question variants save the safety answer once and advance without a repeated question', async () => {
  for (const dash of ['-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015']) {
    const f = fixture();
    await f.input('Anyone.'); await f.input('I need a ceiling fan installed.');
    // Recover a pre-release pending sentence exactly as stored for Call309.
    const row = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
    row.pending.text = row.pending.text.replace('Got it, a', 'Got it' + dash + 'a');
    const transcript = 'Got it. A ceiling fan installation. Is there an electrical safety concern right now?';
    const result = await f.input('No.', {questionTransform: () => transcript});
    assert.equal(result.row.revision, 3); assert.equal(result.row.fields.safetyConcern, 'none');
    assert.equal(result.text, 'The team offers a free installation quote. What is your name?'); assert.equal(f.posts.length, 0);
    assert.equal(f.rows.at(-2).message, transcript, 'Original provider transcript remains unchanged');
    assert.equal(result.row.audit.at(-1).decision.rule, 'safety_answer_accepted');
    const duplicate = await runtime.run({prisma:f.stub.db,authenticated:true,body:{call:f.call,messages:f.rows},
      readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
    assert.equal(duplicate.duplicate, true); assert.equal(duplicate.row.revision, 3);
  }
});
for (const businessId of [7, 8]) test('shared signup flow survives cosmetic transcript changes and sends both texts once: ' + businessId, async () => {
  const f = fixture(businessId), options = {questionTransform:cosmeticallyTranscribed, speechTransform:cosmeticallyTranscribed};
  for (const text of installation) {
    const result = await f.input(text, options);
    assert.doesNotMatch(result.text, /[\u2010-\u2015]/u);
    assert.equal(f.posts.length, 0);
  }
  const sent = await f.input('Yes, you may.', options);
  assert.equal(sent.receipt.complete, true); assert.equal(f.posts.length, 2);
  assert.equal(sent.row.fields.jobDetails, 'I need a ceiling fan installed.');
  assert.equal(sent.row.fields.bestCallbackTime, 'After lunch.');
  assert.equal(sent.row.fields.preferredStartDate, 'Next week.');
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.phase, 'closed');
});
test('semantic change or missing words in the question rejects the answer before any save', async () => {
  for (const transform of [s=>s.replace('safety concern', 'safety inspection'),s=>s.replace(' right now', '')]) {
    const f = fixture(); await f.input('I need a ceiling fan installed.');
    const before = structuredClone(f.stub.rows.get(runtime.keyFor(f.call.id)).data);
    await assert.rejects(f.input('No.', {questionTransform:transform}), /controlled_answer_question_mismatch/);
    assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data, before); assert.equal(f.posts.length, 0);
  }
});
test('cosmetic matching never waives refusal, interruption, stale recap or speech completion proof', async () => {
  for (const mode of ['refusal','interrupted','missing_stop','clipped','wrong_speech','stale_recap']) {
    const f=fixture(); for(const text of installation) await f.input(text);
    if(mode==='stale_recap') await f.input('Actually, city is Thorold');
    const opts={questionTransform:cosmeticallyTranscribed,speechTransform:cosmeticallyTranscribed,interrupted:mode==='interrupted'};
    if(mode==='wrong_speech')opts.speechTransform=s=>s.replace('text the business','do not text the business');
    if(mode==='stale_recap')opts.questionTransform=s=>cosmeticallyTranscribed(s.replace('Thorold','Welland'));
    const body=await f.prepare(mode==='refusal'?'No.':'Yes, you may.',opts);
    if(mode==='missing_stop'){
      const broker=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
      broker.events=broker.events.filter(e=>e.type!=='speech-update');
    }
    if(mode==='clipped')f.stub.rows.get(runtime.eventKey(f.call.id)).data.clipped=true;
    if(mode==='stale_recap')await assert.rejects(runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,env:f.env,send:f.sender,waitMs:0}),/controlled_answer_question_mismatch/);
    else {
      const result=await runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
      assert.equal(result.shouldSend,false,mode);
      assert.equal(result.reason,mode==='refusal'?'text_permission_declined':'permission_completion_unproven',mode);
    }
    assert.equal(f.posts.length,0,mode);
  }
});
