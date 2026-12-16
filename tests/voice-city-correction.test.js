'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture, installation} = require('./helpers/controlled-call-fixture');

// Call 334 reconstruction. Recorded customer details are replaced by the
// synthetic installation fixture. The transport only records local requests.
const missingWord = text => text.replace('these details', 'these');
const correction = 'Actually, city is Thorold.';
const mismatch = {questionTransform: missingWord, speechTransform: missingWord};

async function atRecap() {
  const f = fixture();
  for (const answer of installation) await f.input(answer);
  assert.equal(f.last().row.pending.field, 'permission');
  assert.equal(f.last().row.fields.city, 'Welland');
  return f;
}

const state = f => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
const replay = (f, body) => runtime.run({prisma:f.stub.db, authenticated:true, body,
  readContext:f.readContext, env:f.env, send:f.sender, waitMs:0});

test('334: a self-contained correction survives a missing recap word and requires separate consent', async () => {
  const f = await atRecap();
  const before = structuredClone(state(f));
  const body = await f.prepare(correction, mismatch);
  const result = await replay(f, body);
  assert.deepEqual(state(f).fields, {...before.fields, city: 'Thorold'});
  assert.equal(state(f).revision, before.revision + 1);
  const decision = state(f).audit.at(-1).decision;
  assert.equal(decision.rule, 'caller_correction_saved');
  assert.deepEqual(decision.changedFields, ['city']);
  assert.equal(decision.questionEvidence, undefined, 'The missing question was never reconstructed');
  assert.equal(result.shouldSend, false);
  assert.equal(state(f).prepared, null);
  assert.match(result.text, /in Thorold\. Your preferred start/);
  assert.match(result.text, /May I text the business these details and send you a confirmation\?$/);
  assert.equal((await replay(f, body)).duplicate, true);
  assert.equal(f.posts.length, 0);

  await assert.rejects(f.input('Yes.', {questionTransform: () => before.pending.text}), /controlled_answer_question_mismatch/);
  assert.equal(f.posts.length, 0);
  const sent = await f.input('Yes. You may.');
  assert.equal(sent.receipt.complete, true);
  assert.equal(state(f).audit.at(-1).decision.rule, 'fresh_permission');
  assert.equal(f.posts.filter(post => post.To === f.call.customer.number).length, 1);
  const owner = f.posts.filter(post => post.To === f.context.owner);
  assert.equal(owner.length, 1);
  assert.match(owner[0].Body, /Thorold/);
  assert.doesNotMatch(owner[0].Body, /Welland/);
});

test('334: uncertain or competing cities keep the old city until a single clear answer', async () => {
  for (const [answer, opts] of [
    ['Actually, city is Thorold or Grimsby.', {}],
    ['Actually, city is unknown.', {}],
    ['Actually, city is I forgot.', mismatch],
    ['Actually, city is I dunno.', mismatch],
    ['Change the city to maybe Thorold.', mismatch],
    ['Actually, the city is not Welland.', mismatch],
    ['Actually, city is Thorold. Yes, you may.', mismatch],
    ['Actually, city is Toronto and the name is Alex.', {}]
  ]) {
    const f = await atRecap();
    const before = structuredClone(state(f).fields);
    const result = await f.input(answer, opts);
    assert.equal(result.reason, 'correction_clarification', answer);
    assert.deepEqual(state(f).fields, before);
    assert.equal(state(f).pending.field, 'city');
    assert.doesNotMatch(result.text, /May I text/);
    assert.equal(f.posts.length, 0);
    const updated = await f.input('St. Catharines.');
    assert.deepEqual(state(f).fields, {...before, city:'St. Catharines'});
    assert.equal(updated.row.pending.field, 'permission');
    assert.match(updated.text, /in St\. Catharines\. Your/);
    assert.equal(f.posts.length, 0);
  }
});

test('334: assent and uncertainty during a city clarification cannot become a city or grant consent', async () => {
  for (const reply of ['Yes, please.', 'I forgot.', 'Unknown.', 'I dunno.']) {
    const f = await atRecap();
    await f.input('Actually, city is Thorold or Toronto.');
    await f.input(reply);
    assert.equal(state(f).fields.city, 'Welland');
    assert.equal(state(f).pending.field, 'recoveryChoice');
    assert.equal(f.posts.length, 0);
  }
});

test('334: require a fresh single final for a standalone city correction', async () => {
  for (const mode of ['partial', 'missing', 'clipped', 'stale', 'superseded']) {
    const f = await atRecap();
    const before = structuredClone(state(f));
    const body = await f.prepare(correction, {...mismatch, final: mode !== 'partial', observed: mode !== 'missing'});
    const broker = f.stub.rows.get(runtime.eventKey(f.call.id)).data;
    if (mode === 'clipped') broker.clipped = true;
    if (mode === 'stale') broker.final.timestamp = before.pending.at - 1;
    if (mode === 'superseded') await f.observe({type:'transcript', role:'user', transcriptType:'final',
      transcript:'Wait.', timestamp:broker.final.timestamp + 1});
    await assert.rejects(replay(f, body), /controlled_final_transcript_pending/, mode);
    assert.deepEqual(state(f), before);
    assert.equal(f.posts.length, 0);
  }
});

test('334: the correction exception never authorizes a mismatched yes or changes other fields', async () => {
  for (const answer of ['Yes. You may.', 'Thorold.', 'Actually, name is Sam.', 'Change the work to repair.']) {
    const f = await atRecap();
    const before = structuredClone(state(f));
    await assert.rejects(f.input(answer, mismatch), /controlled_answer_question_mismatch/);
    assert.deepEqual(state(f), before);
    assert.equal(f.posts.length, 0);
  }
});

test('334: safety, recording objections and text refusal override city changes', async () => {
  for (const [answer, reason] of [
    ['Actually, city is Thorold and I see sparks.', 'safety_stop'],
    ["Actually, city is Thorold. Don't record me.", 'recording_objection'],
    ["Actually, city is Thorold. Don't text me.", 'text_permission_declined']
  ]) {
    const f = await atRecap();
    const result = await f.input(answer, mismatch);
    assert.equal(result.reason, reason);
    assert.equal(result.endCall, true);
    assert.equal(state(f).fields.city, 'Welland');
    assert.equal(f.posts.length, 0);
  }
});

test('QA-04 voice replay keeps the raw final but accepts one trailing city comma', async () => {
  const f = fixture();
  for (const answer of [...installation.slice(0,4), 'Welland,']) await f.input(answer);
  assert.equal(state(f).fields.city, 'Welland');
  assert.equal(state(f).audit.at(-1).input, 'Welland,');
  assert.equal(state(f).pending.field, 'callbackNumber');
  assert.equal(f.posts.length, 0);
  for (const text of ['Yes,', 'No,', 'Wait,', 'Welland, Thorold,', 'Maybe,', 'I don’t know,']) {
    assert.equal(runtime.extract(text, 'city', {}).city, undefined, text);
  }
});

test('QA-04 voice replay asks for letters instead of guessing a city from a homophone', async () => {
  for (const [spelling, city] of [['T H O R O L D.', 'Thorold'], ['T-H-O-R-O-L-D', 'Thorold'],
    ['G, R, I, M, S, B, Y.', 'Grimsby'], ['B. A. R. R. I. E.', 'Barrie']]) {
    const f = await atRecap();
    const first = await f.input('Actually, Citi is Thurled.');
    assert.equal(first.reason,'correction_clarification');
    assert.equal(first.text, 'Could you spell the corrected city for me?');
    assert.equal(state(f).fields.city, 'Welland');
    assert.equal(f.posts.length,0);
    const next = await f.input(spelling);
    assert.equal(state(f).fields.city, city);
    assert.equal(state(f).audit.at(-1).decision.rule,'caller_correction_saved');
    assert.equal(state(f).pending.field,'permission');
    assert.ok(next.text.includes('in ' + city + '.'));
    assert.equal(f.posts.length,0);
    const sent = await f.input('Yes. You may.');
    assert.equal(sent.receipt.complete,true);
    assert.equal(f.posts.filter(post=>post.To===f.call.customer.number).length,1);
    assert.equal(f.posts.filter(post=>post.To===f.context.owner).length,1);
    assert.ok(f.posts.every(post=>post.Body.includes(city)));
  }
});

test('QA-04 neither the wrong recap nor a missing or mixed spelling can authorize a text', async () => {
  for (const text of ['Yes. You may.', 'Y-E-S', 'No.', 'T-H-O or Toronto', 'T-H-O-R-O-L-D. Yes.', 'Welland', 'T-H-O-R-O-L-D?']) {
    const f = await atRecap();
    const before = state(f).pending.text;
    await f.input('Actually, Citi is Thurled.');
    await assert.rejects(f.input('Yes.',{questionTransform:()=>before.replace('Welland','Thorold')}),/controlled_answer_question_mismatch/);
    await f.input(text);
    assert.equal(state(f).fields.city, 'Welland',text);
    assert.notEqual(state(f).pending.field,'permission',text);
    assert.equal(f.posts.length,0);
  }
});

test('QA-04 voice replay requires the complete additions question after a clipped preface', async () => {
  const f = fixture();
  for (const answer of installation.slice(0,-1)) await f.input(answer);
  assert.equal(state(f).pending.field,'additions');
  const before = structuredClone(state(f));
  for (const change of [q => q.replace('anything else','anything'),
    q => q.replace('I have collected','I have not collected'), q => q.replace('like to add','like to cancel')]) {
    await assert.rejects(f.input('No.',{questionTransform:change,speechTransform:change}),
      /controlled_answer_question_mismatch/);
    assert.deepEqual(state(f),before);
  }
  const clipped = q => q.replace(/^I have /,'Have ');
  await f.input('No.',{questionTransform:clipped,speechTransform:clipped});
  assert.equal(state(f).pending.field,'permission');
  assert.equal(f.posts.length,0);
  await assert.rejects(f.input('Yes.', {questionTransform:q=>q.replace(/^Your /,'')}),
    /controlled_answer_question_mismatch/);
  assert.equal(f.posts.length,0);
});

test('QA-04 disputed recap needs the spelling and new assent, never a yes to the old address', async () => {
  const f = await atRecap();
  const before = state(f).pending.text;
  const clarify = await f.input('No. The city is wrong. Actually, city is Thorold.');
  assert.equal(clarify.text,'Could you spell the corrected city for me?');
  assert.equal(state(f).fields.city,'Welland');
  assert.equal(f.posts.length,0);
  await f.input('T h o r o l d.');
  assert.equal(state(f).fields.city,'Thorold');
  assert.equal(state(f).pending.field,'permission');
  await assert.rejects(f.input('Yes.',{questionTransform:()=>before}),/controlled_answer_question_mismatch/);
  assert.equal(f.posts.length,0);
  await f.input('Yes. You may.');
  assert.equal(f.posts.length,2);
  assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.call.customer.number,f.context.owner].sort());
  for(const p of f.posts)assert.match(p.Body,/Thorold/);
});

test('QA-04 explicit text refusal still closes a disputed recap',async()=>{
  const f=await atRecap();
  const result=await f.input('No. The city is wrong. Do not text me.');
  assert.equal(result.endCall,true);
  assert.equal(result.reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});
