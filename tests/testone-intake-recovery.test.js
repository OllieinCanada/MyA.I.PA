'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const recovery = require('../server/testoneIntakeRecovery');
const record = require('../server/testoneRequestRecord');
const {TARGET, MODE, QUESTIONS} = require('../server/testoneTextConsent');
const {createDispatchStub} = require('../scripts/stub-notification-dispatch');
const a = content => ({role: 'bot', message: content}), u = content => ({role: 'user', message: content});
function sourcePrompt() {
  const source = `You are a synthetic electrician.\n## Business context\n- Signup repair visit fee: 100 dollars\n- Signup repair hourly rate: 10 dollars\n## Voice and flow\nold\n## Safety and priority gate before pricing\nPreserve safety.\n## Pricing: owner's individual choices\nMYAIPA_PRICING_CHOICES: {"includeVisitFee":true,"includeHourlyRate":true,"includeAssessment":true,"includePartsExtra":true,"installationFreeEstimate":true}\nTESTONE OBJECTIVE INTAKE PILOT v1`;
  return ['v2', 'v3', 'v4', 'v5'].reduce((p, v) => require('../scripts/testone-conversation-' + v).buildPrompt(p), source);
}
function fixture({legacy = false} = {}) {
  const gate = createDispatchStub(), call = {id: 'synthetic-city-fixture', ...TARGET, customer: {number: '+19055550102'}};
  const context = {...TARGET, businessName: 'Fixture Electric', from: '+19055550100', owner: '+19055550101', eligible: true,
    textPermissionMode: MODE, requestRecordMode: true, timingQuestionsMode: true, pricingOptions: {includePartsExtra: true, includeAssessment: true}, ...(!legacy ? {intakeRecoveryMode: true} : {})};
  const message = {timestamp: Date.now(), call, toolCallList: [{}], artifact: {messages: [a('Can the team call you back on this number?'), u('Yes.')]}};
  const options = {prisma: gate.db, authenticated: true, message, readContext: async () => structuredClone(context),
    env: {SMS_AUTOMATIC_NOTIFICATION_ENABLED: 'true', SMS_NOTIFICATION_DISPATCH_ENABLED: 'true', SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS: '[57]', TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32), TWILIO_AUTH_TOKEN: 'INERT'}};
  let rev = 0, id = 0;
  async function run(action, fields = {}, toolId) {
    const result = await record.execute({...options, toolCall: {name: record.TOOL, id: toolId || 'recovery-' + (++id), parameters: {action, expectedRevision: rev, fields}}});
    if (result.ok) rev = result.revision;
    return result;
  }
  return {gate, context, message, options, run, say: text => message.artifact.messages.push(u(text))};
}
const job = {name: 'Synthetic Caller', requestType: 'repair', jobDetails: 'Ceiling fan motor not working', streetAddress: '1 Test Street', pricingDiscussed: true, safetyConcern: 'none'};
test('verified v5 inline repair changes only intake instructions and preserves prices, tools, voice and consent', () => {
  const source = sourcePrompt(), assistant = {model: {messages: [{role: 'system', content: source}], tools: [{inert: true}]}, voice: {provider: 'existing'}, serverMessages: ['tool-calls']};
  const gate = {...TARGET, assistantSnapshot: structuredClone(assistant)}, before = JSON.stringify(assistant);
  const result = recovery.configureAssistant(assistant, gate), prompt = result.model.messages[0].content;
  assert.notEqual(result, assistant); assert.ok(prompt.includes(recovery.MARKER));
  const pricing = s => s.slice(s.indexOf('## Selected pricing'), s.indexOf(record.MARKER));
  assert.equal(pricing(prompt), pricing(source)); assert.deepEqual(result.model.tools, assistant.model.tools); assert.deepEqual(result.voice, assistant.voice);
  assert.deepEqual(result.serverMessages, assistant.serverMessages); assert.equal(JSON.stringify(assistant), before);
  assert.ok(prompt.includes(QUESTIONS[0])); assert.ok(prompt.includes('No old prepared record survives a correction'));
  assert.ok(prompt.includes("A clearly stated ceiling-fan repair goes straight to the electrical safety check"));
  assert.ok(prompt.includes("Missing is different from unclear")); assert.ok(!prompt.includes("For a city/street use spelling"));
});
test('wrong route, business, source layout and legacy snapshots cannot opt into the inline change', () => {
  const source = sourcePrompt(), assistant = {model: {messages: [{role: 'system', content: source}]}};
  for (const gate of [{...TARGET, businessId: 8}, {...TARGET, assistantId: 'other'}, {...TARGET, phoneNumberId: 'other'}, {...TARGET, assistantSnapshot: {model: {messages: [{role: 'system', content: source.replace(record.TIMING_MARKER, 'OLD')}]}}}]) {
    if (!gate.assistantSnapshot) gate.assistantSnapshot = structuredClone(assistant);
    assert.equal(recovery.configureAssistant(assistant, gate), assistant);
  }
  for (const source of ['unknown', sourcePrompt().replace('## END MYAIPA AUTOMATIC CONFIRMATION', 'changed'), recovery.buildPrompt(sourcePrompt())]) assert.equal(recovery.buildPrompt(source), null);
});
test('actual route/lifecycle reader enables recovery only from the eligible verified v5 snapshot', async () => {
  const {createAutomaticNotificationContextReader} = require('../server/automaticNotificationContext');
  const f = fixture(), gate = {...TARGET, status: 'active', phoneNumber: f.context.from, subscriptionId: 'fixture-sub',
    assistantSnapshot: {model: {messages: [{role: 'system', content: sourcePrompt()}]}}};
  const signup = {status: 'setup_ready', businessId: 57, vapiAssistantId: TARGET.assistantId, vapiPhoneNumberId: TARGET.phoneNumberId,
    twilioPhoneNumber: f.context.from, ownerPhone: f.context.owner, subscriptionId: 'fixture-sub', subscriptionStatus: 'active'};
  const read = createAutomaticNotificationContextReader({prisma: {business: {findUnique: async () => ({id: 57, name: 'Fixture Electric', settings: {ownerPhone: f.context.owner}})}},
    readGate: async () => gate, listSignups: () => [signup], resolveBusinessId: async () => 57});
  assert.equal((await read(f.message.call)).intakeRecoveryMode, true);
  gate.assistantSnapshot.model.messages[0].content = gate.assistantSnapshot.model.messages[0].content.replace(record.TIMING_MARKER, 'legacy timing');
  assert.equal((await read(f.message.call)).intakeRecoveryMode, undefined);
  signup.subscriptionStatus = 'paused'; await assert.rejects(read(f.message.call), /eligibility_unproven/);
});
test('street-only answer asks for the city normally; clear city completes collection with no spelling', async () => {
  const f = fixture(); f.say('The ceiling fan motor is not working. The street is 1 Test Street.');
  let x = await f.run('update', job); assert.equal(x.nextField, 'city'); assert.equal(x.nextQuestion, 'Which city is that in?');
  f.say('Fixture Town.'); x = await f.run('update', {city: 'Fixture Town'}); assert.equal(x.fields.city, 'Fixture Town');
  assert.equal(x.nextField, 'preferredStartDate'); assert.equal(x.nextQuestion, record.TIMING_QUESTIONS.preferredStartDate);
  assert.equal(x.intakeRecovery.attempts, 0);
});
test('city supplied with street is reused without demanding spelling of an unfamiliar place', async () => {
  const f = fixture(); f.say('My ceiling fan is broken at 1 Test Street, Unfamiliar Municipality.');
  const x = await f.run('update', {...job, city: 'Unfamiliar Municipality'});
  assert.equal(x.nextField, 'preferredStartDate'); assert.notEqual(x.nextQuestion, recovery.CITY_QUESTIONS[0]);
});
test('unclear city progresses once through spelling and postal clarification, then pauses without prepare or send', async () => {
  const f = fixture(); f.say('The ceiling fan is broken at 1 Test Street.');
  let x = await f.run('update', job); assert.equal(x.nextQuestion, recovery.CITY_QUESTIONS[0]);
  f.say('Unclear city reply.'); x = await f.run('update'); assert.equal(x.nextQuestion, recovery.CITY_QUESTIONS[1]);
  f.say('The spelling is still unclear.'); x = await f.run('update'); assert.equal(x.nextQuestion, recovery.CITY_QUESTIONS[2]);
  f.say('I do not know the postal code.'); x = await f.run('update'); assert.equal(x.nextQuestion, null); assert.equal(x.intakeRecovery.paused, true);
  assert.equal((await f.run('prepare')).prepared, false);
  const sent = await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,
    toolCall: {id: 'must-not-send', name: 'send_call_summaries_auto_6636_1f3e13e8_v1', parameters: {}},
    suppressionChecker: async () => false, captureRequest: async () => {throw Error('must not capture');}, fetchImpl: async () => {throw Error('must not send');}});
  assert.equal(sent.actionAttempted, false); assert.equal(sent.complete, false);
});
test('inspect, duplicate tool operations, delayed or shortened history cannot restart or consume city questions', async () => {
  const f = fixture(); f.say('The ceiling fan is broken at 1 Test Street.');
  let x = await f.run('update', job, 'initial'); assert.equal(x.nextQuestion, recovery.CITY_QUESTIONS[0]);
  const replay = await record.execute({...f.options, toolCall: {id: 'initial', name: record.TOOL, parameters: {action: 'update', expectedRevision: 0, fields: job}}});
  assert.equal(replay.nextQuestion, null); assert.equal(replay.intakeRecovery.attempts, 1);
  x = await f.run('inspect'); assert.equal(x.nextQuestion, null); assert.equal(x.intakeRecovery.attempts, 1);
  // A distinct tool ID with the same caller turn is still not another answer.
  x = await f.run('update'); assert.equal(x.nextQuestion, null); assert.equal(x.intakeRecovery.attempts, 1);
  const full = structuredClone(f.message.artifact.messages);
  f.message.artifact.messages = full.slice(0, 2); x = await f.run('update'); assert.equal(x.nextQuestion, null); assert.equal(x.intakeRecovery.attempts, 1);
  f.message.artifact.messages = full; f.say('Unclear city.'); x = await f.run('update'); assert.equal(x.nextQuestion, recovery.CITY_QUESTIONS[1]);
  // Assistant transcript finalization can arrive later; it cannot reset the durable counter.
  f.message.artifact.messages.splice(-1, 0, a(recovery.CITY_QUESTIONS[0]));
  x = await f.run('update'); assert.equal(x.nextQuestion, null); assert.equal(x.intakeRecovery.attempts, 2);
  const saved = (await f.gate.db.runtimeStore.findUnique({where: {key: record.keyFor(f.message.call)}})).data;
  assert.equal(JSON.stringify(saved.intakeRecovery).includes('Unclear city'), false);
});
test('wait does not advance clarification; a later clear city can recover after the pause', async () => {
  const f = fixture(); f.say('The ceiling fan is broken.'); await f.run('update', job);
  f.say('Wait.'); let x = await f.run('update'); assert.equal(x.nextQuestion, null); assert.equal(x.intakeRecovery.attempts, 1);
  for (const text of ['unclear', 'still unclear', 'no postal code']) {f.say(text); x = await f.run('update');}
  assert.equal(x.intakeRecovery.paused, true);
  f.say('The city is Fixture Town.'); x = await f.run('update', {city: 'Fixture Town'}); assert.equal(x.nextField, 'preferredStartDate'); assert.equal(x.fields.name, job.name);
});
for (const details of ['Ceiling fixed', 'Ceiling patch repair', 'Ceiling fan repair']) test('actual ambiguous ceiling phrase cannot become a guessed electrical job: ' + details, async () => {
  const f = fixture(); f.say("Yes. I'm gonna get my ceiling fixed.");
  let x = await f.run('update', {...job, jobDetails: details, city: 'Fixture Town'});
  assert.equal(x.ready, false); assert.equal(x.nextField, 'jobDetails'); assert.equal(x.nextQuestion, recovery.FIXTURE_QUESTION);
  f.say('Yes.'); x = await f.run('update'); assert.equal(x.intakeRecovery.paused, true); assert.equal(x.nextQuestion, null);
  assert.equal((await f.run('prepare')).prepared, false);
  f.say('The ceiling fan motor needs repair.'); x = await f.run('update', {jobDetails: 'Ceiling fan motor repair'});
  assert.equal(x.intakeRecovery.jobScope, 'clear'); assert.equal(x.nextField, 'preferredStartDate');
});
test('explicit non-electrical patching stays unresolved as an electrical job; a caller-selected general message remains possible', async () => {
  const f = fixture(); f.say('Not the fan. I need the ceiling drywall patched.');
  let x = await f.run('update', {...job, jobDetails: 'Ceiling drywall patch', city: 'Fixture Town'});
  assert.equal(x.nextField, 'jobDetails'); assert.equal((await f.run('prepare')).prepared, false);
  f.say('Please leave the team a message about the drywall instead.'); x = await f.run('update', {requestType: 'message', message: 'Caller asks about ceiling drywall'});
  assert.equal(x.intakeRecovery.jobScope, 'clear'); assert.equal(x.nextField, 'bestCallbackTime');
});
for (const text of ['No power to the ceiling fan.', 'It is not working, the ceiling fan.', 'My ceiling fans are broken.', 'The ceiling lights need repair.']) test('clear electrical objects and negative symptoms stay understood: ' + text, async () => {
  const f = fixture(); f.say(text); const x = await f.run('update', {...job, jobDetails: text, city: 'Fixture Town'});
  assert.equal(x.intakeRecovery.jobScope, 'clear'); assert.equal(x.nextField, 'preferredStartDate'); assert.notEqual(x.nextQuestion, recovery.FIXTURE_QUESTION);
});
test('negating the fan does not manufacture electrical fixture evidence', async () => {
  const f = fixture(); f.say('It is not the ceiling fan. The ceiling needs a patch.');
  const x = await f.run('update', {...job, jobDetails: 'Ceiling fan repair', city: 'Fixture Town'});
  assert.equal(x.intakeRecovery.jobScope, 'clarify'); assert.equal(x.nextQuestion, recovery.FIXTURE_QUESTION);
});
test('legacy record mode and unrelated routes do not gain recovery behavior', async () => {
  const f = fixture({legacy: true}); f.say('The ceiling needs a patch.'); const x = await f.run('update', {...job, jobDetails: 'Ceiling patch repair'});
  assert.equal(x.intakeRecovery, undefined); assert.equal(x.nextQuestion, null);
  const other = fixture(); other.context.businessId = 8; assert.equal((await other.run('update', job)).ok, false);
});
test('clear fan request and normal city answer still prepare and dispatch exactly one message per recipient', async () => {
  const f = fixture(); f.say('I want a ceiling fan fixed. It is not working when I turn it on.'); await f.run('update', job);
  f.say('Fixture City.'); await f.run('update', {city: 'Fixture City'});
  for (const [key, value] of [['preferredStartDate', 'Next week'], ['bestCallbackTime', 'After six']]) {
    f.message.artifact.messages.push(a(record.TIMING_QUESTIONS[key]), u(value)); await f.run('update', {[key]: value});
  }
  assert.equal((await f.run('prepare')).prepared, true);
  f.message.artifact.messages.push(a('Your ceiling fan repair is in Fixture City. Is that right?'), u('Yes.'), a(QUESTIONS[0]), u('Yes.'));
  let posts = 0;
  const options = {...f.options, toolCall: {id: 'fan-send', name: 'send_call_summaries_auto_6636_1f3e13e8_v1', parameters: {}},
    suppressionChecker: async () => false, captureRequest: async () => ({state: 'saved', requestSaved: true, leadSaved: true}),
    fetchImpl: async () => ({ok: true, status: 201, json: async () => ({sid: 'SM' + String(++posts).padStart(32, '0'), status: 'queued'})})};
  const send = require('../server/automaticCallNotifications').executeAutomaticCallNotifications;
  const sent = await send(options); assert.equal(sent.complete, true, JSON.stringify(sent)); assert.equal(posts, 2);
  await send({...options, toolCall: {...options.toolCall, id: 'duplicate-send'}}); assert.equal(posts, 2);
});
