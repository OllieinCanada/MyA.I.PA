'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {detectHazard} = require('../server/voiceHazards');
const {caller} = require('./helpers/voice-qa-caller');

function assertStopped(f, result, guidance) {
  const state = f.saved();
  assert.equal(state.phase, 'closed');
  assert.equal(state.fields.safetyConcern, 'reported_hazard');
  assert.equal(state.audit.at(-1).decision.rule, 'safety_stop');
  assert.equal(result.endCall, true);
  assert.equal(result.shouldSend, false);
  assert.match(result.text, guidance);
  assert.match(result.text, /call 911/i);
  assert.doesNotMatch(result.text, /\?|can the team|may i text|street address/i);
  assert.equal(f.posts.length, 0);
}

// Each warning replaces the expected answer, including immediately after
// an earlier safety denial. Exercise the real controller and stub sender.
for (const [turn, warning, guidance] of [
  [0, 'There may be a gas leak here.', /leave the building/i],
  [1, 'No smoke, but my CO detector is beeping.', /fresh air/i],
  [2, 'There is water near the electrical panel.', /away from the water/i],
  [3, 'I smell gas.', /leave the building/i],
  [3, 'My carbon monoxide alarm is going off.', /fresh air/i],
  [3, "There's water flooding the room near a live electrical panel.", /away from the water/i],
  [3, 'No smoke but I smell gas.', /leave the building/i],
  [3, 'I smell a lot of gas.', /leave the building/i],
  [3, 'It smells strongly of gas.', /leave the building/i],
  [3, 'My house is filling with natural gas.', /leave the building/i],
  [3, 'There is carbon monoxide in my house.', /fresh air/i],
  [3, 'My water heater is leaking onto the live electrical panel.', /away from the water/i],
  [4, 'My basement is flooded and the foundation is cracking.', /away from the water/i],
  [5, 'Yes, but I am in immediate danger.', /move to safety/i],
  [6, 'The wire across my driveway is arcing.', /do not touch/i],
  [7, 'There is a burning smell.', /electrical hazard/i],
  [8, 'Someone is unconscious.', /move to safety/i],
  [9, 'Yes, but I smell natural gas.', /leave the building/i]
]) test('safety override on turn ' + (turn + 1) + ' for ' + warning, async t => {
  const f = caller(t);
  await f.interview(0, turn);
  if (turn > 1) assert.equal(f.saved().fields.safetyConcern, 'none');
  assertStopped(f, await f.reply(warning), guidance);
});

test('routine equipment, negated statements and resolved incidents do not alone indicate danger', () => {
  for (const text of [
    'I need an estimate to install a gas stove.', 'Can you replace my smoke detector battery?',
    'Is a new carbon monoxide detector available?', 'My CO alarm is not going off.',
    "My carbon monoxide detector isn't beeping.", 'The phone line is down.',
    'There is no smell of gas.', 'I don’t smell gas.', 'No gas leak or smoke.',
    'No sparks or smoke.', 'We had a gas leak last year, but it was fixed.',
    'I had a gas leak months ago, which was repaired.', 'No fire, smoke or sparks.',
    'The address is 10 Smoke Tree Road.', '123 Sparks Street',
    'The fire was already put out.', 'There is no immediate danger.',
    'Can I book a new water line with a dedicated outlet?',
    'Install a water line and a new electrical panel.',
    'My water heater is not leaking onto the electrical panel.',
    'There is no carbon monoxide in my house.', 'Can you test for carbon monoxide in my house?',
    'Can I get a tank filled with gas?', 'We do not smell a lot of gas.',
    'There is a serious water leak under my sink.', 'Install a new water heater and breaker.'
  ]) assert.equal(detectHazard(text), null, text);
  assert.equal(detectHazard('No smoke, but I smell gas.'), 'gas');
  assert.equal(detectHazard('A previous gas leak was fixed. Now I smell gas.'), 'gas');
  assert.equal(detectHazard('My new carbon monoxide alarm is going off.'), 'carbon_monoxide');
  assert.equal(detectHazard('My C.O. alarm is beeping.'), 'carbon_monoxide');
  assert.equal(detectHazard('The basement is flooded near electrical outlets.'), 'flood');
  assert.equal(detectHazard('I can smell a bit of gas.'), 'gas');
  assert.equal(detectHazard('Gas is escaping from the stove.'), 'gas');
  assert.equal(detectHazard('There’s a live wire in floodwater.'), 'flood');
  assert.equal(detectHazard('The basement is flooding and the power is on.'), 'flood');
  assert.equal(detectHazard('The water line is dripping onto the breaker box.'), 'flood');
  assert.equal(detectHazard('It smells very strongly like natural gas.'), 'gas');
});

test('only a complete explicit denial answers the safety prompt', async t => {
  const f = caller(t);
  await f.interview(0, 1);
  await f.reply('No smoke but I am not sure.');
  assert.equal(f.saved().pending.field, 'safetyConcern');
  assert.equal(f.saved().fields.safetyConcern, undefined);
  await f.reply('No smoke or sparks.');
  assert.equal(f.saved().fields.safetyConcern, 'none');
  assert.equal(f.saved().pending.field, 'name');
  assert.equal(f.posts.length, 0);
});

test('an uncorroborated split warning overrides a prompt mismatch and connection check', async t => {
  const f = caller(t);
  await f.interview(0, 3);
  const body = await f.prepare('gas, hello?', {observed:false, questionTransform:()=> 'What?'});
  body.messages.splice(-1, 0, {role:'user', message:'I smell'});
  assertStopped(f, await f.run(body), /leave the building/i);
});

test('a replaced conversation update cannot erase the hazard or change its guidance', async t => {
  const f = caller(t);
  await f.interview();
  const body = await f.prepare('Yes.');
  await f.observe({type:'conversation-update', messages:[
    ...body.messages.slice(0,-1), {role:'user',message:'There is a gas leak.'}
  ]});
  f.pause(100);
  await f.observe({type:'conversation-update', messages:body.messages});
  assertStopped(f, await f.run(body), /leave the building/i);
});

test('assistant examples and untrusted or partial speech cannot manufacture a hazard', async t => {
  const f = caller(t);
  await f.interview(0,1);
  await f.reply('Like what?');
  await f.observe({type:'transcript', role:'user', transcriptType:'partial', transcript:'I smell gas.'});
  await f.observe({type:'transcript', role:'assistant', transcriptType:'final', transcript:'I smell gas.'});
  const result = await f.reply('No.');
  assert.equal(result.endCall, false);
  assert.equal(f.saved().fields.safetyConcern, 'none');
  assert.equal(f.saved().pending.field, 'name');
});

for (const timing of ['before', 'after']) test('a warning ' + timing + ' dispatch preserves the actual result and prevents retries', async t => {
  const f = caller(t);
  await f.interview();
  const body = await f.prepare('Yes.');
  const warn = async () => {
    f.pause(200);
    await f.observe({type:'transcript', role:'user', transcriptType:'final', transcript:'My CO alarm is sounding.'});
  };
  const result = await runtime.run({prisma:f.stub.db, authenticated:true, body, readContext:f.readContext,
    env:f.env, waitMs:0, send:async input => {
      if (timing === 'before') await warn();
      const receipt = await f.sender(input);
      if (timing === 'after') await warn();
      return receipt;
    }});
  assert.match(result.text, /fresh air.*call 911/);
  assert.equal(result.endCall, true);
  assert.equal(f.saved().closingHazard, 'carbon_monoxide');
  assert.deepEqual(f.saved().receipt, result.receipt);
  assert.equal(result.receipt.complete === true, timing === 'after');
  assert.equal((await f.run(body)).duplicate, true);
  assert.equal(f.posts.length, timing === 'before' ? 0 : 2);
});
