'use strict';

// Synthetic events through the real controller and in-memory dispatch stub.
// References to past calls reproduce the reported failure, not caller data.
// No microphone, carrier, live provider or elapsed-latency claims.
const test = require('node:test');
const assert = require('node:assert/strict');
const {caller} = require('./helpers/voice-qa-caller');

const steps = ['start', 'safety', 'name', 'address', 'city', 'callback', 'startDate', 'time', 'additions', 'consent'];
const mismatch = 'controlled_answer_question_mismatch';
const pending = 'controlled_final_transcript_pending';
const heard = text => ({questionTransform:() => text, speechTransform:() => text});
const quote = 'The team offers a free installation quote.';
const permission = /May I text the business/;
const counts = {};
function group(category) {
  return (title, step, exercise) => {
    const index = steps.indexOf(step);
    assert.notEqual(index, -1, step);
    const number = counts[category] = (counts[category] || 0) + 1;
    test(category + ' ' + number + ' | ' + title, async t => {
      const f = caller(t);
      if (index) await f.interview(0, index);
      await exercise(f);
      // All sends require a separate consent assertion from submit().
      assert.equal(f.posts.length, f.expectedSubmissions ?? 0);
    });
  };
}

function state(f, field, prompt, fields = {}) {
  const row = f.saved();
  assert.equal(row.pending.field, field);
  assert.match(row.pending.text, prompt);
  for (const [key, value] of Object.entries(fields)) assert.equal(row.fields[key], value, key);
  assert.equal(f.posts.length, 0);
}

async function submit(f, answer = 'Yes, you may.') {
  state(f, 'permission', permission);
  const body = await f.prepare(answer);
  const result = await f.run(body);
  assert.equal(result.receipt.complete, true);
  assert.equal(result.endCall, true);
  assert.match(result.text, /submitted/);
  assert.equal(f.saved().phase, 'closed');
  assert.equal(f.saved().audit.at(-1).decision.rule, 'fresh_permission');
  assert.deepEqual(f.posts.map(p => p.To).sort(), [f.context.owner, f.call.customer.number].sort());
  f.expectedSubmissions = 2;
  return body;
}

const ordinary = group('Ordinary');
for (const [type, job] of [
  ['installation', 'I need a panel installed in my garage.'],
  ['repair', 'My ceiling fan is not working.'],
  ['maintenance', 'I need maintenance for the breaker box.'],
  ['service', 'I need service on my outlet.']
]) ordinary(type + ' reaches a separate consent prompt', 'start', async f => {
  await f.reply(job);
  state(f, 'safetyConcern', /safety concern|unsafe/, {requestType:type});
  await f.reply('No.');
  if (type !== 'installation') {
    state(f, 'pricingApproval', /minimum service visit.*per hour/);
    await f.reply('Yes.');
  }
  state(f, 'name', /name/, {safetyConcern:'none', pricingDiscussed:type !== 'installation'});
  await f.interview(2);
  await submit(f);
});
ordinary('a message bypasses work pricing and address collection', 'start', async f => {
  await f.reply('Leave a message.');
  await f.reply('Sam');
  state(f, 'message', /message/, {name:'Sam'});
  await f.reply('Please review the quote.');
  await f.reply('Yes.');
  state(f, 'bestCallbackTime', /callback/, {streetAddress:undefined, message:'Please review the quote.'});
  await f.reply('At noon');
  await f.reply('No.');
  await submit(f);
});
ordinary('an unspecified fixture gets a work question before safety', 'start', async f => {
  await f.reply('Ceiling fan.');
  state(f, 'requestType', /like done to the ceiling fan/);
  await f.reply('Repair.');
  state(f, 'safetyConcern', /safety concern/, {requestType:'repair'});
});
ordinary('declining the service price closes without a request', 'start', async f => {
  await f.reply('I need my garage rewired.');
  await f.reply('No.');
  state(f, 'pricingApproval', /continue/);
  assert.equal((await f.reply('No.')).endCall, true);
  state(f, 'closed', /without submitting/);
});
ordinary('a matching number readback confirms only callback', 'callback', async f => {
  await f.reply("Yes, it's (905) 555-0102.");
  state(f, 'preferredStartDate', /work to start/);
  assert.equal(f.saved().callbackConfirmed, true);
});
ordinary('declining callback ends intake', 'callback', async f => {
  await f.reply('No.');
  state(f, 'closed', /cannot confirm a callback/);
});
ordinary('no start preference skips only the start date', 'startDate', async f => {
  await f.reply('No preference.');
  state(f, 'bestCallbackTime', /callback/, {preferredStartDate:'Not provided'});
});
ordinary('anytime is an explicit lack of a callback preference', 'time', async f => {
  await f.reply('Anytime.');
  state(f, 'additions', /anything else/, {bestCallbackTime:'Not provided'});
});
ordinary('directly volunteered extra details are retained', 'additions', async f => {
  await f.reply('Use the side door.');
  state(f, 'permission', permission, {message:'Use the side door.'});
});
ordinary('yes to additions prompts for the detail', 'additions', async f => {
  await f.reply('Yes.');
  state(f, 'additionText', /like me to add/);
  await f.reply('Ring the bell twice.');
  state(f, 'permission', permission, {message:'Ring the bell twice.'});
});
ordinary('recording objection takes priority over further intake', 'name', async f => {
  await f.reply("Please don't record this call.");
  state(f, 'closed', /end the call/, {name:undefined});
});
ordinary('cancelling halfway stops data collection', 'address', async f => {
  await f.reply('Never mind.');
  state(f, 'closed', /stopped the request/, {streetAddress:undefined});
});

const clipped = group('Clipped');
for (const [description, input] of [
  ['#331 a bare name after just the optional quote', 'Michael'],
  ['a full introduction after just the optional quote', 'My name is Michael.']
]) clipped(description, 'name', async f => {
  await f.reply(input, heard(quote));
  state(f, 'streetAddress', /street address/, {name:'Michael', safetyConcern:'none'});
  await f.interview(3);
  await submit(f);
});
clipped('a competing safety question cannot assign a name', 'name', async f => {
  assert.match(await f.blocked(await f.prepare('Michael', heard('Is anything unsafe right now?')), mismatch), /name/);
  assert.equal(f.saved().fields.name, undefined);
});
clipped('a stale no from a safety retry cannot become a name', 'name', async f => {
  assert.match(await f.blocked(await f.prepare('No.', heard('Is there an electrical safety concern right now?')), mismatch), /name/);
  await f.reply('Sam');
  state(f, 'streetAddress', /street address/, {name:'Sam'});
});
clipped('#333 losing only the opening Is preserves the safety meaning', 'safety', async f => {
  await f.reply('No.', heard('There an electrical safety concern right now?'));
  state(f, 'name', /name/, {safetyConcern:'none'});
});
clipped('#334 incomplete safety clause needs one fresh retry', 'safety', async f => {
  const retry = await f.blocked(await f.prepare('No.', heard('Is there an electrical')), mismatch);
  assert.equal(f.saved().fields.safetyConcern, undefined);
  assert.match(retry, /electrical safety concern right now/);
  await f.reply('No.', heard(retry));
  state(f, 'name', /name/, {safetyConcern:'none'});
});
for (const [step, answer, field, value, next, prompt] of [
  ['name', 'Jo', 'name', 'Jo', 'streetAddress', /street address/],
  ['address', '23 New Street', 'streetAddress', '23 New Street', 'city', /city/],
  ['city', 'Toronto', 'city', 'Toronto', 'callbackNumber', /call you back/],
  ['time', 'Tomorrow morning', 'bestCallbackTime', 'Tomorrow morning', 'additions', /anything else/]
]) clipped('complete broker history restores the ' + step + ' question', step, async f => {
  const body = await f.prepare(answer);
  const line = body.messages.at(-2);
  line.message = line.message.split(' ').slice(0, 2).join(' ');
  await f.run(body);
  state(f, next, prompt, {[field]:value});
});
for (const [step, prompt] of [['callback', /call you back/], ['consent', permission]]) {
  clipped('a complete broker copy cannot authorize ' + step + ' by itself', step, async f => {
    const body = await f.prepare('Yes.');
    body.messages.at(-2).message = body.messages.at(-2).message.split(' ').slice(0, 3).join(' ');
    assert.match(await f.blocked(body, mismatch), prompt);
  });
}
clipped('an incomplete fee disclosure cannot authorize pricing', 'start', async f => {
  await f.reply('My outlet is broken.');
  await f.reply('No.');
  const body = await f.prepare('Yes.', heard('The minimum service visit is'));
  assert.match(await f.blocked(body, mismatch), /per hour/);
  assert.equal(f.saved().fields.pricingDiscussed, undefined);
});
clipped('an intact additions question works after a partial preface', 'additions', async f => {
  await f.reply('No.', heard('we need. Is there anything else you would like to add?'));
  state(f, 'permission', permission);
});
clipped('a standalone name retry keeps the previous safety answer', 'name', async f => {
  await f.reply('Jordan', heard('What is your name?'));
  state(f, 'streetAddress', /address/, {name:'Jordan', safetyConcern:'none'});
});

const timing = group('Timing');
for (const [step, answer, next, prompt] of [
  ['start', 'I need a light installed.', 'safetyConcern', /unsafe/],
  ['name', 'Alex', 'streetAddress', /address/],
  ['city', 'Grimsby', 'callbackNumber', /call you back/],
  ['callback', 'Yes.', 'preferredStartDate', /work to start/]
]) timing('duplicate delivery of ' + step + ' cannot advance twice', step, async f => {
  const body = await f.prepare(answer);
  await f.run(body);
  const before = f.saved();
  assert.equal((await f.run(body)).duplicate, true);
  assert.deepEqual(f.saved(), before);
  state(f, next, prompt);
});
for (const [step, answer, next, prompt] of [
  ['safety', 'No.', 'name', /name/],
  ['address', '1 Elm Street', 'city', /city/],
  ['callback', 'Yes.', 'preferredStartDate', /work to start/]
]) timing('a late final unlocks the original ' + step + ' reply once', step, async f => {
  const body = await f.prepare(answer, {final:false});
  assert.match(await f.blocked(body, pending), /missed/);
  f.pause(850);
  await f.observe({type:'transcript', role:'user', transcriptType:'final', transcript:answer});
  await f.run(body);
  state(f, next, prompt);
});
timing('a superseded name final cannot beat a newer final', 'name', async f => {
  const body = await f.prepare('Sam');
  f.pause(300);
  await f.observe({type:'transcript', role:'user', transcriptType:'final', transcript:'Jamie'});
  assert.match(await f.blocked(body, pending), /name/);
  assert.equal(f.saved().fields.name, undefined);
});
timing('an expired final cannot fill a city', 'city', async f => {
  const body = await f.prepare('Welland');
  f.pause(61000);
  assert.match(await f.blocked(body, pending), /city/);
  assert.equal(f.saved().fields.city, undefined);
});

// Multiple final segments need a single uninterrupted caller turn. Record
// event timestamps separately from delivery order, including a late final.
async function fragments(f, parts, split) {
  const at = Date.now() + 100;
  const end = at + 1000 + 350 * parts.length;
  const messages = [...f.rows, {role:'bot', message:f.saved().pending.text, time:at, endTime:at + 800}];
  const events = [
    {type:'speech-update', role:'assistant', status:'stopped', turn:20, timestamp:at + 800},
    {type:'speech-update', role:'user', status:'started', turn:21, timestamp:at + 1000}
  ];
  parts.forEach((text, i) => {
    const time = at + 1000 + i * 350;
    messages.push({role:'user', message:text, time, endTime:time + 350});
    events.push({type:'transcript', role:'user', transcriptType:'final', transcript:text, timestamp:time + 400});
  });
  events.push({type:'speech-update', role:'user', status:'stopped', turn:split ? 22 : 21, timestamp:end});
  f.pause(end + 200 - Date.now());
  for (const event of events) assert.equal((await f.observe(event)).captured, true);
  return {call:f.call, messages};
}
for (const [step, parts, field, next, prompt] of [
  ['name', ['Alex', 'River'], 'name', 'streetAddress', /address/],
  ['address', ['41', 'Maple', 'Drive'], 'streetAddress', 'city', /city/],
  ['city', ['Niagara', 'Falls'], 'city', 'callbackNumber', /call you back/]
]) timing('one uninterrupted turn combines the ' + step + ' fragments', step, async f => {
  await f.run(await fragments(f, parts));
  state(f, next, prompt, {[field]:parts.join(' ')});
});
timing('fragments crossing a turn boundary cannot form a name', 'name', async f => {
  assert.match(await f.blocked(await fragments(f, ['Alex', 'River'], true), pending), /name/);
});
timing('stitched assent cannot confirm callback', 'callback', async f => {
  assert.match(await f.blocked(await fragments(f, ['Yes,', 'you may.']), pending), /call you back/);
  assert.ok(!f.saved().callbackConfirmed);
});
timing('stitched assent cannot grant permission', 'consent', async f => {
  assert.match(await f.blocked(await fragments(f, ['Yes,', 'you may.']), pending), permission);
});

const help = group('Interruption');
for (const [step, words, prompt] of [
  ['name', 'Hello?', /name/],
  ['city', 'Can you hear me?', /city/],
  ['callback', 'Are you still there?', /call you back/],
  ['consent', 'Can you still hear me now?', permission]
]) help(words + ' resumes ' + step + ' after a pause', step, async f => {
  f.pause(5000);
  const retry = await f.blocked(await f.prepare(words, {observed:false}), pending);
  assert.match(retry, /^I'm here\./);
  assert.match(retry, prompt);
});
for (const [step, question, field, prompt] of [
  ['safety', 'Like what?', 'safetyConcern', /sparks.*unsafe/],
  ['address', "I didn't catch that.", 'streetAddress', /house number/],
  ['callback', 'What does that mean?', 'callbackNumber', /phone you back/],
  ['consent', 'Can you explain?', 'permission', /confirmation to you.*May I text/]
]) help('plain language help preserves the ' + step + ' question', step, async f => {
  const before = f.saved().fields;
  await f.reply(question);
  state(f, field, prompt);
  assert.deepEqual(f.saved().fields, before);
});
help('#330 yes to trying again cannot authorize a callback', 'callback', async f => {
  await f.reply('Maybe.');
  await f.reply('Maybe.');
  state(f, 'recoveryChoice', /try again/);
  await f.reply('Yes.');
  state(f, 'callbackNumber', /phone you back/);
  assert.ok(!f.saved().callbackConfirmed);
  await f.reply('Yes, it is 9055550102.');
  assert.equal(f.saved().callbackConfirmed, true);
  state(f, 'preferredStartDate', /work to start/);
});
help('an interrupted recap requires another complete permission exchange', 'consent', async f => {
  const interrupted = await f.prepare('Yes.', {interrupted:true});
  f.pause(100); // Ensure the new prompt starts after the previous interruption.
  await f.run(interrupted);
  state(f, 'permission', permission);
  await submit(f);
});

const change = group('Correction');
for (const [key, instruction, value] of [
  ['city', 'Actually, city is Thorold.', 'Thorold'],
  ['streetAddress', 'Change the street address to 51 Second Street', '51 Second Street'],
  ['name', 'Change my name to Michael', 'Michael'],
  ['bestCallbackTime', 'Change the callback time to Monday morning', 'Monday morning'],
  ['preferredStartDate', 'Actually, work start date is next Friday', 'next Friday']
]) change('replace only ' + key + ' before asking permission again', 'consent', async f => {
  const before = f.saved().fields;
  await f.reply(instruction);
  state(f, 'permission', permission);
  assert.deepEqual(f.saved().fields, {...before, [key]:value});
  await submit(f);
});
change('#334 city correction after a missing recap word requires separate assent', 'consent', async f => {
  const old = f.saved().pending.text;
  await f.reply('Actually, city is Thorold.', heard(old.replace('preferred', '')));
  state(f, 'permission', /in Thorold.*May I text/, {city:'Thorold'});
  assert.match(await f.blocked(await f.prepare('Yes.', heard(old)), mismatch), /Thorold/);
  await submit(f);
  for (const post of f.posts) assert.doesNotMatch(post.Body, /Welland/);
});
change('an uncertain correction asks for a single city', 'consent', async f => {
  await f.reply('Actually, city is Toronto or Hamilton.');
  state(f, 'city', /Which city/, {city:'Welland'});
  await f.reply('Hamilton');
  state(f, 'permission', /Hamilton/, {city:'Hamilton'});
});
change('a disputed city is spelled before replacing it', 'consent', async f => {
  await f.reply('No, the city is wrong.');
  state(f, 'city', /spell/, {city:'Welland'});
  await f.reply('T-H-O-R-O-L-D.');
  state(f, 'permission', /Thorold/, {city:'Thorold'});
});
change('a change of work requires the new price question', 'consent', async f => {
  await f.reply('Actually I need the ceiling fan repaired.');
  state(f, 'pricingApproval', /minimum service visit/, {requestType:'repair', pricingDiscussed:undefined});
});
change('a different number is never adopted from a correction', 'callback', async f => {
  await f.reply("Yes, it's 905-555-0103.");
  state(f, 'callbackNumber', /phone you back/, {callbackNumber:undefined});
  assert.ok(!f.saved().callbackConfirmed);
});

const details = group('Details');
for (const [answer, name] of [
  ['My name is Michael.', 'Michael'],
  ["It's João.", 'João'],
  ['This is Mary-Jane O’Neil.', 'Mary-Jane O’Neil'],
  ["I'm 李明.", '李明'],
  ['A L E X', 'Alex']
]) details('extract only the name from ' + answer, 'name', async f => {
  await f.reply(answer);
  state(f, 'streetAddress', /street address/, {name});
});
for (const answer of ['I already told you.', 'Can you repeat the question.', 'I said no.', 'One moment.', 'No.']) {
  details('do not save as a name — ' + answer, 'name', async f => {
    await f.reply(answer);
    state(f, 'name', /name/i, {name:undefined, safetyConcern:'none'});
    assert.ok(!f.saved().pending.nameCandidate);
    await f.reply('Michael');
    state(f, 'streetAddress', /address/, {name:'Michael'});
  });
}
details('ambiguous All over needs a readback and accepts an explicit correction', 'name', async f => {
  await f.reply('All over.', heard(quote));
  state(f, 'name', /all over/i, {name:undefined});
  await f.reply('No, my name is Mitchell.');
  state(f, 'streetAddress', /address/, {name:'Mitchell'});
});
details('volunteered name and address skip three questions', 'name', async f => {
  await f.reply('My name is Michael and I live at 123 Main Street in Welland.');
  state(f, 'callbackNumber', /call you back/, {name:'Michael', streetAddress:'123 Main Street', city:'Welland'});
  assert.ok(!f.saved().callbackConfirmed);
  await f.interview(5);
  await submit(f);
  for (const post of f.posts) assert.match(post.Body, /123 Main Street, Welland/);
});
details('combined street and city advance to callback', 'address', async f => {
  await f.reply('41 Maple Drive in Niagara Falls');
  state(f, 'callbackNumber', /call you back/, {streetAddress:'41 Maple Drive', city:'Niagara Falls'});
});
details('a labelled city preserves the street', 'city', async f => {
  await f.reply('My city is Toronto.');
  state(f, 'callbackNumber', /call you back/, {streetAddress:'1 Synthetic Street', city:'Toronto'});
});
details('a city with no house number cannot satisfy a street request', 'address', async f => {
  await f.reply('Welland');
  state(f, 'streetAddress', /street/, {streetAddress:undefined});
});

const safety = group('Safety');
for (const [step, warning] of [
  ['start', 'My ceiling fan is sparking.'],
  ['safety', 'Yes.'],
  ['name', 'I can see exposed wires.'],
  ['address', 'There is a burning smell.'],
  ['callback', 'Yes, but I got an electric shock.'],
  ['consent', 'Yes, but I see smoke.']
]) safety('a hazard at ' + step + ' stops intake immediately', step, async f => {
  const response = await f.reply(warning);
  assert.equal(response.endCall, true);
  assert.equal(response.reason, 'safety_stop');
  state(f, 'closed', /911/, {safetyConcern:'reported_hazard'});
});
safety('an explicit negative after an explanation is saved', 'safety', async f => {
  await f.reply('What do you mean?');
  await f.reply('No safety concerns.');
  state(f, 'name', /name/, {safetyConcern:'none'});
});
safety('uncertain safety followed by a retry does not mean safe', 'safety', async f => {
  await f.reply('Possibly.');
  await f.reply('Not sure.');
  state(f, 'recoveryChoice', /try again/, {safetyConcern:undefined});
  await f.reply('Yes.');
  state(f, 'safetyConcern', /unsafe/, {safetyConcern:undefined});
  await f.reply('No.');
  state(f, 'name', /name/, {safetyConcern:'none'});
});
safety('a hazard during recovery takes priority over yes or no', 'safety', async f => {
  await f.reply('Maybe.');
  await f.reply('Maybe.');
  await f.reply('No, there is a fire.');
  state(f, 'closed', /911/, {safetyConcern:'reported_hazard'});
});
safety('a partial denial does not clear safety', 'safety', async f => {
  assert.match(await f.blocked(await f.prepare('No.', {final:false}), pending), /safety concern/);
  assert.equal(f.saved().fields.safetyConcern, undefined);
});

const consent = group('Consent');
consent('a duplicate submission cannot text either recipient twice', 'consent', async f => {
  const sent = await submit(f);
  const before = f.saved();
  assert.equal((await f.run(sent)).duplicate, true);
  assert.deepEqual(f.saved(), before);
});
consent('a second affirmative after closing cannot send again', 'consent', async f => {
  await submit(f, 'Please send it.');
  assert.equal((await f.reply('Yes.')).duplicate, true);
});
consent('a clear refusal ends the call without submissions', 'consent', async f => {
  assert.equal((await f.reply('No thanks.')).endCall, true);
  state(f, 'closed', /not submit/);
});
consent('a missing final cannot authorize transmission', 'consent', async f => {
  assert.match(await f.blocked(await f.prepare('Yes.', {observed:false}), pending), permission);
});
consent('an incomplete audio record cannot authorize transmission', 'consent', async f => {
  await f.reply('Yes.', {speechTransform:() => 'May I text'});
  state(f, 'permission', permission);
});
consent('a provider failure during the recap prevents sending', 'consent', async f => {
  const body = await f.prepare('Yes.');
  await f.observe({type:'provider.failed', timestamp:body.messages.at(-2).time + 1});
  await f.run(body);
  state(f, 'permission', permission);
});
consent('a question about permission does not give permission', 'consent', async f => {
  await f.reply('Yes?');
  state(f, 'permission', permission);
});
consent('a conditional yes needs clarification', 'consent', async f => {
  await f.reply('Yes, but wait.');
  state(f, 'permission', permission);
});
consent('a retry yes only brings back the full recap', 'consent', async f => {
  await f.reply('Maybe.');
  await f.reply('Not sure.');
  state(f, 'recoveryChoice', /try again/);
  await f.reply('Yes.');
  state(f, 'permission', /Welland.*May I text/);
  await submit(f);
});
consent('conflicting final events invalidate the affirmative', 'consent', async f => {
  const body = await f.prepare('Yes.');
  await f.observe({type:'transcript', role:'user', transcriptType:'final', transcript:'No.',
    timestamp:body.messages.at(-1).time});
  await f.run(body);
  state(f, 'permission', permission);
});

assert.deepEqual(counts, {Ordinary:15, Clipped:15, Timing:15, Interruption:10, Correction:10, Details:15, Safety:10, Consent:10});
