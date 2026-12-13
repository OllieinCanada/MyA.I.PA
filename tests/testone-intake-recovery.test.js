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
test('verified v5 inline repair preserves prices, voice and explicit consent while using one permission question', () => {
  const source = sourcePrompt(), assistant = {model: {messages: [{role: 'system', content: source}], tools: [{inert: true}]}, voice: {provider: 'existing'}, serverMessages: ['tool-calls']};
  const gate = {...TARGET, assistantSnapshot: structuredClone(assistant)}, before = JSON.stringify(assistant);
  const result = recovery.configureAssistant(assistant, gate), prompt = result.model.messages[0].content;
  assert.notEqual(result, assistant); assert.ok(prompt.includes(recovery.MARKER));
  const pricing = s => s.slice(s.indexOf('## Selected pricing'), s.indexOf(record.MARKER));
  assert.equal(pricing(prompt), pricing(source)); assert.deepEqual(result.model.tools, assistant.model.tools); assert.deepEqual(result.voice, assistant.voice);
  assert.deepEqual(result.serverMessages, assistant.serverMessages); assert.equal(JSON.stringify(assistant), before);
  assert.ok(prompt.includes(QUESTIONS[0])); assert.ok(prompt.includes('No old prepared record survives a correction'));
  assert.ok(prompt.includes('Ask this one question, then stop and wait'));
  assert.ok(!prompt.includes("ask 'Is that right?' Wait for a clear answer"));
  assert.ok(!prompt.includes('After the prepared recap is confirmed'));
  assert.ok(prompt.includes('ONCE with empty arguments {}'));
  assert.ok(prompt.includes("A clearly stated ceiling-fan repair goes straight to the electrical safety check"));
  assert.ok(prompt.includes("fixtureAction and fixture are read-only server outputs"));assert.ok(prompt.includes("Missing is different from unclear")); assert.ok(!prompt.includes("For a city/street use spelling"));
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

test('exact ceiling-fan repair wording saves the fixture, intent and symptom and advances without reclassification',async()=>{
 const f=fixture();f.say("My ceiling fan isn't working.");const x=await f.run('update',{requestType:'installation',jobDetails:'Ceiling patch'});
 assert.equal(x.fields.requestType,'repair');assert.equal(x.fields.jobDetails,"My ceiling fan isn't working.");assert.deepEqual(x.fixtureAction,{fixture:'ceiling fan',intent:'repair',symptom:'not working',jobDuty:'repair',acknowledgement:'Got it, a ceiling fan repair.',question:null,advance:'next_missing_step'});assert.equal(x.nextQuestion,null);assert.ok(!x.missingFields.includes('requestType'));assert.ok(!x.missingFields.includes('jobDetails'));
 const inspect=await f.run('inspect');assert.equal(inspect.fixtureAction,undefined);assert.equal(inspect.fixture.name,'ceiling fan');assert.equal(inspect.fields.requestType,'repair');
});
test('exact ceiling-fan installation wording saves and advances with its one sentence',async()=>{
 const f=fixture();f.say('I need a ceiling fan installed.');const x=await f.run('update',{});
 assert.equal(x.fields.requestType,'installation');assert.equal(x.fields.jobDetails,'I need a ceiling fan installed.');assert.equal(x.fixtureAction.acknowledgement,'Got it, a ceiling fan installation.');assert.equal(x.fixtureAction.question,null);assert.equal(x.fixtureAction.advance,'next_missing_step');
});
test('a fixture alone asks exactly one work question, refuses invented intent and accepts the next work answer',async()=>{
 const f=fixture();f.say('Ceiling fan.');const x=await f.run('update',{requestType:'repair',jobDetails:'Fan motor is broken'},'fan-only');
 assert.equal(x.fields.requestType,undefined);assert.equal(x.fields.jobDetails,'Ceiling fan');assert.equal(x.fixtureAction.acknowledgement,null);assert.equal(x.nextQuestion,'What would you like done to the ceiling fan?');assert.equal(x.ready,false);
 const blocked=await f.run('prepare');assert.equal(blocked.ok,false);assert.equal(blocked.nextQuestion,null);
 const replay=await record.execute({...f.options,toolCall:{name:record.TOOL,id:'fan-only',parameters:{action:'update',expectedRevision:0,fields:{requestType:'repair',jobDetails:'Fan motor is broken'}}}});assert.equal(replay.fixtureAction,undefined);assert.equal(replay.nextQuestion,null);assert.match(replay.instruction,/already asked/);
 const repeated=await f.run('update',{});assert.equal(repeated.fixtureAction,undefined);assert.equal(repeated.nextQuestion,null);
 f.say('Installation.');const saved=await f.run('update',{});assert.equal(saved.fields.requestType,'installation');assert.equal(saved.fixtureAction.acknowledgement,'Got it, a ceiling fan installation.');assert.equal(saved.nextQuestion,null);
});
for(const [text,intent]of [['I need maintenance on my ceiling fan.','maintenance'],['I need my ceiling fan serviced.','service']])test('explicit fan work retains '+intent,async()=>{
 const f=fixture();f.say(text);const x=await f.run('update',{});assert.equal(x.fields.requestType,intent);assert.equal(x.fixtureAction.intent,intent);assert.equal(x.fixtureAction.question,null);
});
for(const text of ["My ceiling fan isn't working, and there are sparks.","My ceiling isn't working.","I do not need a ceiling fan installed."])test('exact fan controller does not guess from negation, hazards or different wording: '+text,()=>{
 const row={fields:{},intakeRecoveryMode:true};assert.equal(recovery.fixtureTurn(row,row,[{role:'user',content:text}]).action,undefined);
});

test('a subsequent ordinary work description can complete bare-fan intake without a repeated fixture question',async()=>{
 const f=fixture();f.say('Ceiling fan.');await f.run('update',{});f.say('Lubricate and balance it.');const x=await f.run('update',{requestType:'maintenance',jobDetails:'Ceiling fan: lubricate and balance it'});assert.equal(x.fixture.intent,'maintenance');assert.equal(x.fields.requestType,'maintenance');assert.doesNotMatch(x.instruction,/work question was already asked/);
});
test('a caller correction to a different fixture removes the old fan-specific metadata',async()=>{
 const f=fixture();f.say("My ceiling fan isn't working.");await f.run('update',{});f.say('Actually, it is the porch light.');const x=await f.run('update',{jobDetails:'Porch light repair'});assert.equal(x.fixture,undefined);assert.equal(x.fields.jobDetails,'Porch light repair');
});
test('an unknown or prototype-named work answer does not become an invented job type',()=>{
 const prior={fields:{jobDetails:'Ceiling fan'},fixtureFlow:{awaitingWork:true,userCount:1}};
 const x=recovery.fixtureTurn(prior,prior,[{role:'user',content:'Ceiling fan.'},{role:'user',content:'__proto__'}]);assert.equal(x.action,undefined);assert.equal(x.row.fields.requestType,undefined);
});

test('repeated clear fan statements and concurrent saves issue the acknowledgement once',async()=>{
 const f=fixture();f.say("My ceiling fan isn't working.");const outcomes=await Promise.all([f.run('update',{},'first-fan'),f.run('update',{},'second-fan')]);assert.equal(outcomes.filter(x=>x.fixtureAction).length,1);assert.equal(outcomes.filter(x=>x.ok).length,1);
 f.say("My ceiling fan isn't working.");const repeated=await f.run('update',{});assert.equal(repeated.fixtureAction,undefined);assert.equal(repeated.fields.requestType,'repair');
});
test('failed persistence cannot return a successful fan acknowledgement',async()=>{
 const f=fixture();f.say('I need a ceiling fan installed.');f.gate.db.runtimeStore.create=async()=>{throw Error('synthetic persistence failure');};const x=await f.run('update',{});assert.equal(x.ok,false);assert.equal(x.fixtureAction,undefined);assert.equal(x.actionAttempted,false);
});


test('a recorded active hazard keeps priority over the exact fan acknowledgement',async()=>{
 const f=fixture();f.say("My ceiling fan isn't working.");const x=await f.run('update',{safetyConcern:'reported_hazard'});assert.equal(x.fixtureAction,undefined);assert.equal(x.fields.safetyConcern,'reported_hazard');
});


test('an established general-message request is not converted into a repair interview by a fan statement',async()=>{
 const f=fixture();f.say('Please just take a message.');await f.run('update',{requestType:'message',message:'Please call me.'});f.say("My ceiling fan isn't working.");const x=await f.run('update',{});assert.equal(x.fields.requestType,'message');assert.equal(x.fixtureAction,undefined);
});

for(const text of ['Yes, you may.','Yes. You may.','Yes, of course.','You may.','You can.'])test('ordinary callback accepts '+text+' while sending still needs explicit text permission',async()=>{
 const f=fixture();f.message.artifact.messages.at(-1).message=text;f.say('The fan needs repair.');const x=await f.run('update',{...job,city:'Fixture Town'});
 assert.equal(x.callbackNumberConfirmed,true);assert.equal(x.nextField,'preferredStartDate');
 const result=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'no-sms-permission',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false,fetchImpl:async()=>{throw Error('must not send');}});
 assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);
});
for(const text of ['Yes, but use another number.','You may, if I am home.','Yes, you may not.','Can you?','Yes, I have'])test('callback assent stays closed to corrections and uncertainty: '+text,()=>{
 const f=fixture();f.message.artifact.messages.at(-1).message=text;assert.equal(record.numberConfirmed(f.message),false);
});
for(const bare of [false,true])test('a later unrelated caller answer cannot overwrite saved fan facts: bare='+bare,async()=>{
 const f=fixture();f.say(bare?'Ceiling fan.':"My ceiling fan isn't working.");await f.run('update',{});
 f.say('Fixture Caller.');const x=await f.run('update',{name:'Fixture Caller',requestType:'installation',jobDetails:'Ceiling fan installation'});
 assert.equal(x.fields.name,'Fixture Caller');assert.equal(x.fields.requestType,bare?undefined:'repair');assert.equal(x.fields.jobDetails,bare?'Ceiling fan':"My ceiling fan isn't working.");assert.equal(x.fixture.intent,bare?null:'repair');
});
test('a stale shortened history cannot replace newer proven work',async()=>{
 const f=fixture();f.say('Ceiling fan.');await f.run('update',{});const short=structuredClone(f.message.artifact.messages);
 f.say('Installation.');await f.run('update',{});f.message.artifact.messages=short;
 const x=await f.run('update',{requestType:'repair',jobDetails:'Ceiling fan repair'});assert.equal(x.fields.requestType,'installation');assert.equal(x.fixture.intent,'installation');
});
test('repeating the bare fixture retains its proven symptom without another acknowledgement',async()=>{
 const f=fixture();f.say("My ceiling fan isn't working.");await f.run('update',{});f.say('Ceiling fan.');const x=await f.run('update',{});
 assert.equal(x.fixture.symptom,'not working');assert.equal(x.fields.jobDetails,"My ceiling fan isn't working.");assert.equal(x.fixtureAction,undefined);
});
test('the verified send tool takes no copied fields; unknown custom schemas are not rewritten',()=>{
 const source=sourcePrompt(),send=structuredClone(require('../server/compositeCallNotifications').getVapiCompositeToolDefinition());send.function.name='send_call_summaries_auto_6636_1f3e13e8_v1';
 const assistant={model:{messages:[{role:'system',content:source}],tools:[send,record.quietToolDefinition()]}};
 const gate={...TARGET,assistantSnapshot:structuredClone(assistant)},before=JSON.stringify(assistant);
 const x=recovery.configureAssistant(assistant,gate);assert.equal(JSON.stringify(assistant),before);
 assert.deepEqual(x.model.tools[0].function.parameters,{type:'object',properties:{},additionalProperties:false});assert.match(x.model.tools[0].function.description,/empty arguments/);
 assert.deepEqual(x.model.tools[1],assistant.model.tools[1]);
 assistant.model.tools[0].function.parameters.properties.customField={type:'string'};assert.equal(recovery.configureAssistant(assistant,gate),assistant);
});
async function preparedFan(){
 const f=fixture();f.message.artifact.messages.at(-1).message='Yes, you may.';
 f.say("My ceiling fan isn't working.");await f.run('update',{});
 f.say('Fixture Caller, 1 Test Street, Welland.');await f.run('update',{name:'Fixture Caller',streetAddress:'1 Test Street',city:'Welland',pricingDiscussed:true,safetyConcern:'none'});
 for(const [key,text]of [['preferredStartDate','Next week.'],['bestCallbackTime','After six.']]){f.message.artifact.messages.push(a(record.TIMING_QUESTIONS[key]),u(text));await f.run('update',{[key]:text});}
 const prepared=await f.run('prepare');assert.equal(prepared.prepared,true);assert.match(prepared.instruction,/Ask this one question/);
 const inspected=await f.run('inspect');assert.equal(inspected.instruction,prepared.instruction);
 return f;
}
const recap='Ceiling fan repair: not working. 1 Test Street, Welland. Preferred work start next week; preferred callback after six. ';
function sender(f,provided={}){const posts=[],captured=[];return{posts,captured,options:{...f.options,toolCall:{id:'single-question-send',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:provided},suppressionChecker:async()=>false,
 captureRequest:async input=>{await input.assertFresh();captured.push({args:structuredClone(input.args),stored:require('../server/confirmedCallRequest').requestFields(input.args,input.context,input.call)});return{state:'saved',requestSaved:true,leadSaved:true};},
 fetchImpl:async(url,request)=>{posts.push(Object.fromEntries(new URLSearchParams(request.body)));return{ok:true,status:201,json:async()=>({sid:'SM'+String(posts.length).padStart(32,'0'),status:'queued'})};}}};}
test('complete fan intake through real record and sender uses one question, frozen fields and two idempotent texts',async()=>{
 const f=await preparedFan();f.message.artifact.messages.push(a(recap+QUESTIONS[0]),u('Yes, you may.'));
 const s=sender(f),send=require('../server/automaticCallNotifications').executeAutomaticCallNotifications;
 const result=await send(s.options);assert.equal(result.complete,true,JSON.stringify(result));assert.equal(result.deliveryProven,false);
 assert.deepEqual(s.posts.map(x=>x.To),[f.context.owner,f.message.call.customer.number]);assert.ok(s.posts.every(x=>x.Body.includes("My ceiling fan isn't working.")));
 assert.match(s.captured[0].stored.summary,/Welland/);assert.equal(s.captured[0].args.city,'Welland');assert.equal(s.captured[0].args.bestCallbackTime,'After six.');assert.equal(s.captured[0].args.requestType,'repair');
 await send({...s.options,toolCall:{...s.options.toolCall,id:'another-send'}});assert.equal(s.posts.length,2);
});
for(const kind of ['lowercase question','split recap','two yes segments'])test('one spoken permission remains valid across transcript formatting: '+kind,async()=>{
 const f=await preparedFan();
 if(kind==='split recap')f.message.artifact.messages.push(a(recap.trim()),a(QUESTIONS[0]),u('Yes, you may.'));
 else f.message.artifact.messages.push(a(recap+(kind==='lowercase question'?QUESTIONS[0].toLowerCase():QUESTIONS[0])),u(kind==='two yes segments'?'Yes.':'Yes, you may.'));
 if(kind==='two yes segments')f.message.artifact.messages.push(u('Yes.'));
 const s=sender(f),result=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications(s.options);
 assert.equal(result.complete,true,JSON.stringify(result));assert.equal(s.posts.length,2);
});
for(const kind of ['no recap','cutoff','no','correction','two questions','stale preparation','wrong copied field'])test('single-question flow refuses '+kind+' before saving or sending',async()=>{
 const f=await preparedFan();let question=recap+QUESTIONS[0],answer='Yes, you may.';
 if(kind==='no recap')question=QUESTIONS[0];if(kind==='cutoff')question=recap+'May I text the business these details';
 if(kind==='no')answer='No.';if(kind==='correction')answer='Yes, but change the city.';if(kind==='two questions')question=recap+'Is that right? '+QUESTIONS[0];
 f.message.artifact.messages.push(a(question),u(answer));if(kind==='stale preparation')f.message.artifact.messages.push(u('Actually, the street is different.'));
 const s=sender(f,kind==='wrong copied field'?{jobDetails:'Panel installation'}:{}),result=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications(s.options);
 assert.equal(result.complete,false,JSON.stringify(result));assert.equal(result.actionAttempted,false);assert.equal(s.posts.length,0);assert.equal(s.captured.length,0);
 if(kind==='no recap'){assert.equal(result.nextAction,'recap_prepared_facts_then_one_text_permission');assert.match(result.message,/single complete two-text permission question/);}
});
for(const kind of ['complete','changed recap','withdrawal'])test('delayed single-question transcript stays bound to the prepared facts: '+kind,async()=>{
 const f=await preparedFan(),now=Date.now();f.message.timestamp=now;f.message.type='tool-calls';
 f.message.artifact.messages.push({...a(recap+QUESTIONS[0].slice(0,-' you a confirmation?'.length)),time:now-4000,endTime:now-2500},{...u('Yes, you may.'),time:now-2000,endTime:now-1500});
 const history=require('../server/testonePermissionHistory').createPermissionHistory({waitMs:100}),s=sender(f);
 const pending=require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...s.options,permissionHistory:history});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(s.posts.length,0);
 if(kind==='withdrawal')history.observe({authenticated:true,message:{type:'transcript',role:'user',transcriptType:'final',transcript:'No, do not send it.',call:f.message.call,timestamp:now+1}});
 const update=structuredClone(f.message);update.type='conversation-update';update.timestamp=now+2;
 update.artifact.messages.at(-2).message=(kind==='changed recap'?recap.replace('Welland','Different City'):recap)+QUESTIONS[0];update.artifact.messages.at(-2).endTime=now-2200;
 history.observe({authenticated:true,message:update});const result=await pending;
 assert.equal(result.complete,kind==='complete',JSON.stringify(result));assert.equal(s.posts.length,kind==='complete'?2:0);assert.equal(s.captured.length,kind==='complete'?1:0);
});
