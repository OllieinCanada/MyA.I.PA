'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {caller} = require('./helpers/voice-qa-caller');

// Vary webhook evidence separately from the last two model messages. These
// timings simulate a caller replying 300 ms after the assistant stopped.
const quote = 'The team offers a free installation quote.';
async function clippedName(t, change = () => {}) {
  const f = caller(t);
  await f.interview(0, 2);
  const start = Date.now() + 300;
  const speech = {type:'assistant.speechStarted', source:'model', turn:3, timestamp:start, text:quote};
  const stop = {type:'speech-update', role:'assistant', status:'stopped', turn:3, timestamp:start+1800};
  const question = {role:'bot', message:quote, time:start, endTime:stop.timestamp};
  const answer = {role:'user', message:'Michael.', time:start+2100, endTime:start+2700};
  const final = {type:'transcript', role:'user', transcriptType:'final', transcript:answer.message, timestamp:start+2780};
  const events = [speech, stop, final];
  const observed = [...f.rows, question, answer];
  const messages = structuredClone(observed);
  change({start, speech, stop, question, answer, final, events, messages});
  events.push({type:'conversation-update', messages:observed, timestamp:start+2850});
  for (const event of events) {
    f.pause(Math.max(1, event.timestamp-Date.now()));
    assert.equal((await f.observe(event)).captured, true);
  }
  f.rows.push(...messages.slice(-2));
  return {f, body:{call:f.call, messages}};
}

test('A fresh name after the clipped quote advances once and cannot bypass either confirmation', async t => {
  const {f, body} = await clippedName(t);
  const answer = await f.run(body);
  assert.equal(f.saved().fields.name, 'Michael');
  assert.equal(f.saved().pending.field, 'streetAddress');
  assert.match(answer.text, /street address/i);
  assert.equal((await f.run(body)).duplicate, true);
  await f.interview(3, 5);
  const clipped = {questionTransform:()=>'Can the team call', speechTransform:()=>'Can the team call'};
  await f.blocked(await f.prepare('Yes.', clipped), 'controlled_answer_question_mismatch');
  assert.notEqual(f.saved().callbackConfirmed, true);
  await f.interview(5);
  assert.equal(f.saved().callbackConfirmed, true);
  const recap = f.saved().pending.text.split(' May I text')[0];
  await f.blocked(await f.prepare('Yes.', {questionTransform:()=>recap, speechTransform:()=>recap}),
    'controlled_answer_question_mismatch');
  const consent = await f.prepare('Yes, you may.');
  assert.equal((await f.run(consent)).receipt.complete, true);
  assert.equal((await f.run(consent)).duplicate, true);
  f.assertSubmitted('Welland');
});

for (const [reason, change] of [
  ['an interruption during the quote', ({events, start}) =>
    events.push({type:'user-interrupted', timestamp:start+1100})],
  ['a provider failure during speech', ({events, start}) =>
    events.push({type:'provider.failed', timestamp:start+1200})],
  ['no assistant stop after the quote', ({events}) => { events.splice(1, 1); }],
  ['the stop came from a different turn', ({stop}) => { stop.turn++; }],
  ['partial word progress', ({speech}) => {
    speech.timing = {type:'word-progress', wordsSpoken:4, totalWords:12};
  }],
  ['speech asked for another field', ({speech}) => { speech.text = 'Which city is that in?'; }],
  ['a competing question without punctuation', ({speech, question, messages}) => {
    speech.text = question.message = messages.at(-2).message = 'Which city is that in';
  }],
  ['the provider history shows a different question', ({question}) => { question.message = 'Where is the job?'; }],
  ['a late final belongs to the previous step', ({final, start}) => { final.timestamp = start-100; }],
  ['a delayed answer started before this question', ({answer, messages, start}) => {
    for (const row of [answer, messages.at(-1)]) Object.assign(row, {time:start-350, endTime:start-50});
  }],
  ['two contradictory final answers', ({events, final}) => {
    events.splice(2, 0, {...final, transcript:'No.', timestamp:final.timestamp-180});
  }],
  ['a newer transcript superseded the name', ({events, final}) => {
    events.push({...final, transcript:'Actually, Mitchell.', timestamp:final.timestamp+30});
  }]
]) test('Clipped name stays unconfirmed — ' + reason, async t => {
  const {f, body} = await clippedName(t, change);
  const before = f.saved().fields;
  let prompt;
  try {
    prompt = (await f.run(body)).text;
  } catch (error) {
    assert.ok(['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(error.code), error.message);
    prompt = runtime.rejectionEvidence(error).rejection.recoveryText;
  }
  assert.match(prompt, /name/i);
  assert.deepEqual(f.saved().fields, before);
  assert.equal(f.saved().pending.field, 'name');
  assert.equal(f.posts.length, 0);
});

for (const [text, reason] of [
  ['I need help, there are sparks.', 'safety_stop'],
  ['I see smoke.', 'safety_stop'],
  ['My name is Alex and I do not consent to a text.', 'text_permission_declined'],
  ['Cancel.', 'caller_cancelled'],
  ['Please stop recording.', 'recording_objection']
]) test('An explicit stop takes priority over a clipped name prompt — ' + text, async t => {
  const {f, body} = await clippedName(t, ({answer, final, messages}) => {
    answer.message = messages.at(-1).message = final.transcript = text;
  });
  const result = await f.run(body);
  assert.equal(result.reason, reason);
  assert.equal(result.endCall, true);
  assert.equal(f.saved().fields.name, undefined);
  if (reason === 'safety_stop') assert.equal(f.saved().fields.safetyConcern, 'reported_hazard');
  assert.equal(f.posts.length, 0);
});

for (const [steps, answer, field, next] of [
  [1,'No.','safetyConcern','name'], [5,'Yes.','callbackNumber','preferredStartDate']
]) test('An interruption needs a fresh answer for ' + field, async t => {
  const f = caller(t);
  await f.interview(0, steps);
  const prompt = await f.blocked(await f.prepare(answer, {interrupted:true}), 'controlled_final_transcript_pending');
  assert.equal(f.saved().pending.field, field);
  await f.reply(answer, {questionTransform:()=>prompt, speechTransform:()=>prompt});
  assert.equal(f.saved().pending.field, next);
  assert.equal(f.posts.length, 0);
});

for (const mode of ['absent', 'empty']) test('A complete timed update restores an ' + mode + ' name question once', async t => {
  const f = caller(t);
  await f.interview(0,2);
  const body = await f.prepare('My name is Michael.');
  const full = structuredClone(body);
  if (mode === 'absent') body.messages.splice(-2,1);
  else body.messages.at(-2).message = '';
  await f.run(body);
  const decision = f.saved().audit.at(-1).decision;
  assert.equal(decision.questionEvidence, 'conversation_update');
  assert.equal(decision.diagnostics.questionSource, 'conversation_update');
  assert.equal(f.saved().fields.name, 'Michael');
  assert.equal(f.saved().pending.field, 'streetAddress');
  assert.equal((await f.run(full)).duplicate, true);
  assert.equal(f.posts.length,0);
});

for (const [step,answer,change] of [
  [1,'No.','safety'], [5,'Yes.','callback'], [9,'Yes, you may.','consent'],
  [2,'Michael','interrupted'], [2,'Michael','unrelated history'], [2,'Michael','different time']
]) test('Omitted question recovery cannot authorize or ignore ' + change, async t => {
  const f = caller(t);
  await f.interview(0,step);
  const body = await f.prepare(answer,{interrupted:change==='interrupted'});
  body.messages.splice(-2,1);
  if (change === 'unrelated history') body.messages[0].message = 'Another request';
  if (change === 'different time') body.messages.at(-1).time -= 1000;
  await f.blocked(body,'controlled_final_transcript_pending');
});

test('Repeated ambiguous names prompt a choice and spelling, without losing the job', async t => {
  const f = caller(t);
  await f.interview(0, 2);
  await f.reply('All over.');
  await f.reply('No.');
  await f.reply('All over.');
  assert.equal(f.saved().pending.field, 'recoveryChoice');
  assert.equal(f.saved().fields.name, undefined);
  assert.match((await f.reply('Try again.')).text, /spell your name/i);
  await f.reply('O-L-I-V-E-R.');
  assert.equal(f.saved().fields.name, 'Oliver');
  assert.equal(f.saved().fields.safetyConcern, 'none');
  assert.equal(f.saved().pending.field, 'streetAddress');
  assert.equal(f.posts.length, 0);
});

test('An unrelated question cannot turn a city correction into a name', async t => {
  const f = caller(t);
  await f.interview(0, 2);
  await f.reply('All over.');
  await f.reply('Actually, Toronto.', {questionTransform:()=>'Which city is that in?'});
  assert.equal(f.saved().fields.name, undefined);
  assert.equal(f.saved().pending.text, 'What is your name?');
  assert.equal(f.posts.length, 0);
});

test('A polite request for an explanation keeps the recap open without recording consent', async t => {
  const f = caller(t);
  await f.interview();
  assert.doesNotMatch(f.saved().pending.text, /\.\./);
  const help = await f.reply('Could you explain?');
  assert.equal(help.reason, 'explanation_requested');
  assert.match(help.text,/sends your request to the business by text/i);
  assert.match(help.text,/May I text the business/);
  assert.equal(f.saved().pending.field,'permission');
  assert.equal(f.posts.length,0);
  await f.reply('No.');
  assert.equal(f.posts.length,0);
});

test('Street and city can each recover from a clipped matching question', async t => {
  const f = caller(t);
  await f.interview(0, 3);
  for (const [prompt, reply, field] of [
    ['What is the street','15 Main Street','streetAddress'], ['Which city','Welland','city']
  ]) {
    await f.reply(reply, {questionTransform:()=>prompt, speechTransform:()=>prompt});
    assert.equal(f.saved().fields[field], reply);
    assert.equal(f.saved().audit.at(-1).decision.rule, 'context_recovered');
  }
  assert.equal(f.saved().pending.field, 'callbackNumber');
  assert.equal(f.posts.length, 0);
});

// An omitted turn can change the meaning of a later one-word answer. Exercise
// each source independently, preserving the same model input in both variants.
for (const source of ['final transcript', 'conversation update']) {
  for (const [field, steps, first, second] of [
    ['permission', 9, 'Wait, do not text me.', 'Yes.'],
    ['permission', 9, 'I see smoke.', 'Yes.'],
    ['callbackNumber', 5, 'No.', 'Yes.'],
    ['safetyConcern', 1, 'I see smoke.', 'No.']
  ]) test(field + ' checks for "' + first + '" in the ' + source, async t => {
    const f = caller(t);
    await f.interview(0, steps);
    assert.equal(f.saved().pending.field, field);
    const start = Date.now() + 300, end = start + (field === 'permission' ? 13000 : 2800);
    const prompt = {role:'bot', message:f.saved().pending.text, time:start, endTime:end};
    const omitted = {role:'user', message:first, time:end+200, endTime:end+1100};
    const latest = {role:'user', message:second, time:end+1600, endTime:end+2100};
    const final = row => ({type:'transcript', transcriptType:'final', role:'user',
      transcript:row.message, timestamp:row.endTime+100});
    const observed = [...f.rows, prompt, ...(source==='conversation update' ? [omitted] : []), latest];
    for (const event of [
      {type:'assistant.speechStarted', source:'model', text:prompt.message, turn:12, timestamp:start},
      {type:'speech-update', role:'assistant', status:'stopped', turn:12, timestamp:end},
      ...(source==='final transcript' ? [final(omitted)] : []),
      final(latest),
      {type:'conversation-update', messages:observed, timestamp:latest.endTime+200}
    ]) {
      f.pause(event.timestamp-Date.now());
      assert.equal((await f.observe(event)).captured, true);
    }
    const body = {call:f.call, messages:[...f.rows, prompt, latest]};
    if (field === 'callbackNumber') {
      const retry = await f.blocked(body, 'controlled_final_transcript_pending');
      assert.match(retry, /call you back on this number/i);
      assert.notEqual(f.saved().callbackConfirmed, true);
      return;
    }
    const result = await f.run(body);
    assert.equal(result.shouldSend, false);
    assert.equal(f.posts.length, 0);
    assert.equal(f.saved().prepared ?? null, null);
    if (first === 'I see smoke.') {
      assert.equal(f.saved().fields.safetyConcern, 'reported_hazard');
      assert.equal(result.endCall, true);
    } else {
      assert.equal(result.reason, 'permission_completion_unproven');
      assert.equal(f.saved().pending.field, 'permission');
    }
  });
}
