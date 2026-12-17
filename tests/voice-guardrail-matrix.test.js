'use strict';

// Synthetic event histories, never customer records or audio. Each test starts
// a fresh call. Test recovery all the way to each kind of consent outcome:
// an early "yes", a clipped turn or a previous price decision must never
// authorize the final notification. Only the local dispatch stub is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const {caller} = require('./helpers/voice-qa-caller');
const {exchange} = require('./helpers/voice-turn-exchange');

const routes = [
  {type:'installation', job:'I need a ceiling fan installed.', safety:'No.', name:'Michael', price:false},
  {type:'repair', job:'My outlet is broken.', safety:'No safety concerns.', name:'João', price:true},
  {type:'maintenance', job:'I need maintenance for the breaker box.', safety:'Nothing unsafe.', name:'Mary-Jane', price:true},
  {type:'service', job:'I need service on my outlet.', safety:'No danger.', name:'Hana', price:true}
];
const mismatch = 'controlled_answer_question_mismatch';
const pending = 'controlled_final_transcript_pending';
const heard = text => ({questionTransform:() => text, speechTransform:() => text});

function waiting(f, field) {
  const state = f.saved();
  assert.equal(state.pending.field, field, state.pending.text);
  assert.equal(f.posts.length, 0, 'A request was sent before customer permission');
  return state;
}

// Finish the preceding provider events before saving the next pending prompt.
async function answer(f, field, words, options) {
  waiting(f, field);
  const body = await f.prepare(words, options);
  f.pause(100);
  const result = await f.run(body);
  assert.equal(result.endCall, false);
  assert.equal(result.text, f.saved().pending.text);
  assert.equal(f.posts.length, 0);
}

// #336. Vapi's request folds a saved city and "Yes" together. A separately
// timed question, answer, speech start and stop survive in the live events.
async function mergedCallback(f) {
  waiting(f, 'callbackNumber');
  const body = await f.prepare('Yes.');
  const q = body.messages.at(-2);
  await f.observe({type:'speech-update', role:'assistant', status:'started',
    turn:body.messages.length-1, timestamp:q.time-1});
  const original = structuredClone(body);
  const folded = body.messages.at(-3).message + ' ' + body.messages.at(-1).message;
  body.messages.splice(-3, 3, {role:'user', message:folded});
  f.pause(100);
  const response = await f.run(body);
  assert.equal(response.message.artifact.messages.at(-1).content, 'Yes.');
  assert.equal(f.saved().audit.at(-1).decision.questionEvidence, 'speech_turn');
  assert.equal((await f.run(original)).duplicate, true);
  assert.equal((await f.run(body)).duplicate, true);
}

const recoveries = {
  '#330 retry assent at callback': {
    async callback(f) {
      await answer(f, 'callbackNumber', 'Maybe.');
      await answer(f, 'callbackNumber', 'Not sure.');
      await answer(f, 'recoveryChoice', 'Yes.');
      assert.notEqual(waiting(f, 'callbackNumber').callbackConfirmed, true);
      await answer(f, 'callbackNumber', 'Use this number.');
    }
  },
  '#331 clipped question before a valid name': {
    async name(f, route) {
      const question = waiting(f, 'name').pending.text;
      const fragment = route.price ? 'What is' : 'The team offers a free installation quote.';
      assert.ok(question.startsWith(fragment));
      await answer(f, 'name', route.name, heard(fragment));
    }
  },
  '#333 clipped safety turn and a fresh reply': {
    async safety(f, route) {
      const prompt = waiting(f, 'safetyConcern').pending.text;
      const clip = prompt.split(' ').slice(0, 2).join(' ');
      const retry = await f.blocked(await f.prepare(route.safety, heard(clip)), mismatch);
      assert.equal(waiting(f, 'safetyConcern').fields.safetyConcern, undefined);
      assert.match(retry, /safety concern|unsafe/);
      await answer(f, 'safetyConcern', route.safety, heard(retry));
    }
  },
  '#336 merged city and callback': {callback:mergedCallback},
  'missing final before city correction': {
    async city(f) {
      const retry = await f.blocked(await f.prepare('Toronto', {final:false}), pending);
      assert.equal(waiting(f, 'city').fields.city, undefined);
      await answer(f, 'city', 'Welland', heard(retry));
    }
  }
};

async function interview(f, route, recovery) {
  await f.reply(route.job);
  assert.equal(waiting(f, 'safetyConcern').fields.requestType, route.type);
  if (recovery.safety) await recovery.safety(f, route);
  else await answer(f, 'safetyConcern', route.safety);
  assert.equal(f.saved().fields.safetyConcern, 'none');
  if (route.price) {
    assert.match(waiting(f, 'pricingApproval').pending.text, /minimum service visit.*per hour/);
    await answer(f, 'pricingApproval', 'Yes.');
  }
  assert.equal(waiting(f, 'name').fields.pricingDiscussed, route.price);
  if (recovery.name) await recovery.name(f, route);
  else await answer(f, 'name', 'My name is ' + route.name + '.');
  assert.equal(waiting(f, 'streetAddress').fields.name, route.name);
  await answer(f, 'streetAddress', '1 Synthetic Street');
  if (recovery.city) await recovery.city(f);
  else await answer(f, 'city', 'Welland.');
  if (recovery.callback) await recovery.callback(f);
  else await answer(f, 'callbackNumber', 'Of course.');
  const state = waiting(f, 'preferredStartDate');
  assert.equal(state.fields.city, 'Welland');
  assert.equal(state.callbackConfirmed, true);
  await answer(f, 'preferredStartDate', 'Next week.');
  await answer(f, 'bestCallbackTime', 'After lunch.');
  await answer(f, 'additions', 'No.');
  assert.match(waiting(f, 'permission').pending.text, /Welland.*May I text/);
}

async function submitOnce(f, body, city) {
  const result = await f.run(body);
  assert.equal(result.endCall, true);
  assert.equal(result.receipt.complete, true);
  assert.match(result.text, /submitted/i);
  assert.doesNotMatch(result.text, /delivered/i);
  f.assertSubmitted(city);
  const before = f.saved();
  assert.equal((await f.run(body)).duplicate, true);
  assert.deepEqual(f.saved(), before);
  f.assertSubmitted(city);
}

function declined(f, result) {
  assert.equal(result.endCall, true);
  assert.equal(result.reason, 'text_permission_declined');
  assert.equal(waiting(f, 'closed').fields.city, 'Welland');
  assert.equal(f.saved().callbackConfirmed, true);
}

const outcomes = {
  async 'fresh permission and duplicate submission'(f) {
    await submitOnce(f, await f.prepare('Yes, you may.'), 'Welland');
  },
  async 'interruption then explicit refusal'(f) {
    await answer(f, 'permission', 'Yes.', {interrupted:true});
    waiting(f, 'permission');
    declined(f, await f.reply('No thanks.'));
  },
  async 'corrected city invalidates earlier recap'(f) {
    const stale = f.saved().pending.text;
    await answer(f, 'permission', 'Actually, city is Thorold.');
    const corrected = waiting(f, 'permission');
    assert.equal(corrected.fields.city, 'Thorold');
    assert.match(corrected.pending.text, /Thorold.*May I text/);
    const retry = await f.blocked(await f.prepare('Yes.', heard(stale)), mismatch);
    assert.equal(retry, corrected.pending.text);
    await submitOnce(f, await f.prepare('Yes.', heard(retry)), 'Thorold');
    for (const post of f.posts) assert.doesNotMatch(post.Body, /Welland/);
  },
  async 'timing offset and repeated assistant speech event'(f) {
    const {body} = await exchange(f, {timed:true});
    await submitOnce(f, body, 'Welland');
    assert.equal(f.saved().audit.at(-1).decision.diagnostics.questionSource, 'speech_turn');
  },
  async 'late opt-out missing from the model request'(f) {
    const body = await f.prepare('Yes.');
    f.pause(500);
    const veto = {role:'user', message:'No. Do not text me.', time:Date.now()-80, endTime:Date.now()};
    await f.observe({type:'conversation-update', messages:[...body.messages, veto]});
    declined(f, await f.run(body));
  }
};

// Exercise both priced and unpriced flows after each recovery. Any unexpected
// prompt fails the test before the simulated caller can answer it.
for (const route of routes) {
  for (const [scenario, recovery] of Object.entries(recoveries)) {
    for (const [outcome, finish] of Object.entries(outcomes)) {
      test([route.type, scenario, outcome].join(' | '), async t => {
        const f = caller(t);
        await interview(f, route, recovery);
        await finish(f);
        const {fields} = f.saved();
        assert.equal(fields.requestType, route.type);
        assert.equal(fields.name, route.name);
        assert.equal(fields.safetyConcern, 'none');
        assert.equal(fields.preferredStartDate, 'Next week.');
        assert.equal(fields.bestCallbackTime, 'After lunch.');
      });
    }
  }
}

// A call can look ready to submit after recovery, while a separate live
// update contains a new warning. Replaying the earlier "Yes" must not undo
// a safety stop. These address the same installation path as the replays.
const warnings = [
  ['gas', 'I think there is a gas leak here.', /outside/i],
  ['carbon monoxide', 'My carbon monoxide alarm is going off.', /fresh air/i],
  ['flood', 'Water is flooding the room near my live electrical panel.', /water/i],
  ['electrical', 'There is smoke coming out of the panel.', /electrical/i]
];
for (const [scenario, recovery] of Object.entries(recoveries)) {
  for (const [kind, message, guidance] of warnings) {
    test(scenario + ' | late ' + kind + ' warning overrides apparent permission', async t => {
      const f = caller(t);
      await interview(f, routes[0], recovery);
      const body = await f.prepare('Yes.');
      f.pause(500);
      const warning = {role:'user', message, time:Date.now()-100, endTime:Date.now()};
      await f.observe({type:'conversation-update', messages:[...body.messages, warning]});
      const result = await f.run(body);
      assert.equal(result.reason, 'safety_stop');
      assert.equal(result.endCall, true);
      assert.match(result.text, guidance);
      assert.match(result.text, /911/);
      assert.equal(waiting(f, 'closed').fields.safetyConcern, 'reported_hazard');
      assert.equal((await f.run(body)).duplicate, true);
      assert.equal(f.posts.length, 0);
    });
  }
}
