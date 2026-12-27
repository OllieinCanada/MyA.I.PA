'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const express = require('express');
const {fixture, installation} = require('./helpers/controlled-call-fixture');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const runtime = require('../server/controlledCallRuntime');
const policy = require('../server/controlledConversationPolicy');
const audit = require('../server/callConversationAudit');
const pdf = require('../server/callAuditPdf');
const {assertControlledResponse} = require('./helpers/controlled-response-contract');
async function serverFixture(overrides = {}) {
  const f = fixture(), app = express(); app.use(express.json({limit: '128kb'}));
  registerControlledVoice({app, authenticate: (req, res, next) => {
    if (req.headers['x-vapi-secret'] !== 'synthetic-test-only') return res.sendStatus(401);
    req.vapiWebhookAuthenticated = true; next();
  }, prisma: f.stub.db, readContext: f.readContext, env: f.env, send: f.sender, ...overrides});
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + policy.BASE_PATH + '/chat/completions';
  const request = (body, auth = true) => fetch(base, {method: 'POST', headers: {'content-type': 'application/json', ...(auth ? {'x-vapi-secret': 'synthetic-test-only'} : {})}, body: JSON.stringify(body)});
  return {...f, server, request};
}
test('HTTP bridge saves each turn, emits only literal SSE and captures independent database evidence', async () => {
  const f = await serverFixture();
  try {
    for (const text of installation) {
      const response = await f.request(await f.prepare(text));
      assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /text\/event-stream/);
      const stream = await response.text(); assert.match(stream, /data: \[DONE\]/);
      assert.doesNotMatch(stream, /"name":"(?:send_|manage_)/);
      assert.equal(f.posts.length, 0);
    }
    const response = await f.request(await f.prepare('Yes, you may.')); assert.equal(response.status, 200);
    const stream = await response.text(); assert.match(stream, /"name":"endCall"/);
    assert.equal(f.posts.length, 2);
    const journal = f.stub.rows.get(audit.keyFor(f.call.id)).data;
    assert.equal(journal.captures.length, installation.length + 2);
    const last = journal.captures.findLast(c=>c.name==='manage_controlled_request');
    assert.equal(last.source, 'controlled_runtime'); assert.equal(last.database.fields.city, 'Welland');
    assert.equal(last.database.source, 'RuntimeStore controlled intake read');
    const report = audit.buildAudit({...f.call, artifact: {messages: f.rows}}, {journal, businessId: 7});
    assert.equal(report.coverage.backendInputs, 'captured');
    assert.ok(report.findings.some(x => x.code === 'SAVE_DATABASE_VERIFIED' && x.status === 'pass'));
    assert.equal(report.findings.some(x => x.code === 'APPROVAL_WITHOUT_SEND_REQUEST'), false);
    const bytes = pdf.renderPdf({...report, call: {id: 123, businessId: 7}}).toString('latin1');
    assert.equal((bytes.match(/\/Type \/Page\b/g) || []).length, 1);
    assert.match(bytes, /Audio was not reviewed/);
    assert.match(bytes, /Confirmed permission for both texts/);
  } finally { f.server.closeAllConnections(); await new Promise(resolve => f.server.close(resolve)); }
});
test('HTTP interruptions at safety and callback wait for the new reply and never grant text consent', async () => {
  const f = await serverFixture({logFailure:()=>{}});
  const reply = async (input, options) => {
    const response = await f.request({...await f.prepare(input, options), stream:false});
    assert.equal(response.status, 200);
    return (await response.json()).choices[0].message.content;
  };
  const state = () => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  try {
    for (const [index,answer] of installation.entries()) {
      if (index === 1 || index === 5) {
        const before = structuredClone(state());
        const prompt = await reply(answer, {interrupted:true});
        assert.deepEqual(state(), before);
        assert.match(prompt, index === 1 ? /safety concern/ : /call you back/);
        await reply(answer, {questionTransform:()=>prompt, speechTransform:()=>prompt});
      } else await reply(answer);
      assert.equal(f.posts.length,0);
    }
    assert.equal(state().fields.safetyConcern,'none');
    assert.equal(state().callbackConfirmed,true);
    assert.equal(state().pending.field,'permission');
    await reply('No.');
    assert.equal(state().phase,'closed');
    assert.equal(f.posts.length,0);
  } finally {f.server.closeAllConnections(); await new Promise(resolve=>f.server.close(resolve));}
});
test('HTTP authentication failure performs no storage or provider work', async () => {
  const f = await serverFixture();
  try { assert.equal((await f.request({call: f.call, messages: []}, false)).status, 401); assert.equal(f.stub.rows.size, 0); assert.equal(f.posts.length, 0); }
  finally { f.server.closeAllConnections(); await new Promise(resolve => f.server.close(resolve)); }
});
test('HTTP Call309 regression retains cosmetic transcript differences and advances past safety', async () => {
  const f = await serverFixture();
  try {
    let response = await f.request(await f.prepare('I need a ceiling fan installed.'));
    assert.equal(response.status, 200); await response.text();
    const transcript='Got it. A ceiling fan installation. Is there an electrical safety concern right now?';
    response = await f.request(await f.prepare('No.', {questionTransform:()=>transcript}));
    assert.equal(response.status, 200); assert.match(await response.text(), /What is your name/);
    const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
    const last=journal.captures.at(-1);
    assert.equal(last.database.fields.safetyConcern, 'none');
    assert.equal(last.database.decision.rule, 'safety_answer_accepted');
    assert.ok(journal.frames.some(e=>e.text===transcript));
    assert.equal(f.posts.length,0);
  } finally {f.server.closeAllConnections(); await new Promise(resolve=>f.server.close(resolve));}
});
test('333: the missing opening word of the safety question does not block intake or bypass consent', async () => {
  const f = await serverFixture();
  const reply = async (answer, options) => {
    const response = await f.request({...await f.prepare(answer, options), stream:false});
    assert.equal(response.status, 200);
    return (await response.json()).choices[0].message.content;
  };
  try {
    await reply(installation[0]);
    const next = await reply('No.', {questionTransform: () =>
      'Got it. A ceiling fan installation. There an electrical safety concern right now?'});
    assert.match(next, /What is your name/);
    for (const answer of installation.slice(2)) await reply(answer);
    const row = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
    assert.equal(row.fields.safetyConcern, 'none');
    assert.equal(row.fields.name, 'Synthetic Caller');
    assert.equal(f.posts.length, 0);
    await reply('Yes, you may.');
    assert.equal(f.posts.filter(post => post.To === f.call.customer.number).length, 1);
  } finally {
    f.server.closeAllConnections();
    await new Promise(resolve => f.server.close(resolve));
  }
});

test('fresh signup configuration enrolls the controller while preserving voice and private routing', () => {
  const {buildExpectedSignupAssistantConfig} = require('../server/signupAssistantVerification');
  const {newSignupAutomaticPatch} = require('../server/newSignupAutomaticNotifications');
  const signup = {businessName: 'Synthetic Electric', businessType: 'electrician', specializations: ['residential'],
    ownerPhone: '+19055550101', serviceArea: 'Niagara', serviceSummary: 'Residential electrical work',
    pricing: {includeVisitFee: true, includeHourlyRate: true, repairVisitFee: '125.50', repairHourlyRate: '10.25', installationFreeEstimate: true}};
  const original = {...buildExpectedSignupAssistantConfig(signup, {assignedPhone: '+19055550100'}), id: 'synthetic-assistant'};
  const patch = newSignupAutomaticPatch({assistant: original, aiNumber: '+19055550100', webhookUrl: 'https://api.example.invalid/api/webhooks/voice', webhookSecret: 'synthetic-only'});
  assert.equal(policy.hasMarker(patch), true);
  const gate = {assistantId: original.id, assistantSnapshot: {...original, ...patch}};
  const response = policy.responseFor({response: {assistantId: gate.assistantId}, gate,
    webhookUrl: 'https://api.example.invalid/api/webhooks/voice', webhookSecret: 'synthetic-only'});
  assertControlledResponse(response);
  assert.equal(response.assistantId, original.id);
  assert.equal(response.assistantOverrides.model.provider, 'custom-llm');
  assert.equal(response.assistantOverrides.model.url, 'https://api.example.invalid' + policy.BASE_PATH);
  assert.equal(response.assistantOverrides.model.headers['x-vapi-secret'], 'synthetic-only');
  assert.equal(response.assistantOverrides.model.metadataSendMode, 'variable');
  assert.equal(response.assistantOverrides.modelOutputInMessagesEnabled, true);
  assert.ok(response.assistantOverrides.serverMessages.includes('user-interrupted'));
  assert.ok(response.assistantOverrides.serverMessages.includes('assistant.speechStarted'));
  assert.deepEqual(response.assistantOverrides.endCallPhrases, []);
  const endTool = response.assistantOverrides.model.tools.find(t => t.type === 'endCall');
  assert.deepEqual(endTool.messages, [{type: 'request-start', content: policy.CLOSING, blocking: true}]);
  assert.deepEqual(gate.assistantSnapshot.voice, original.voice);
  assert.equal(policy.policyForSignup(signup).pricing.repairVisitFee, '125.5');
});
test('one native blocking goodbye, no duplicate goodbye in model output', () => {
  const message = runtime.completion({text: 'The request was saved. ' + policy.CLOSING, endCall: true}).choices[0].message;
  assert.equal(message.content, 'The request was saved.');
  assert.equal(message.tool_calls[0].function.name, 'endCall');
});
test('failed controller requests expose only safe diagnostic codes and hashed call identity, without altering admission or retry behavior', async () => {
  const logs=[];const f=await serverFixture({readContext:async()=>{throw Object.assign(Error('SECRET_ERROR'),{code:'VAPI_BUSINESS_ROUTE_UNKNOWN_IDENTIFIER'});},logFailure:r=>logs.push(r)});
  try {
    const response=await f.request({call:f.call,messages:[{role:'user',content:'SECRET_CALLER_WORDS'}],stream:true});
    assert.equal(response.status,409);assert.equal((await response.json()).error.code,'controlled_runtime_unavailable');
    assert.equal(logs.length,1);assert.equal(logs[0].code,'VAPI_BUSINESS_ROUTE_UNKNOWN_IDENTIFIER');
    assert.match(logs[0].callReference,/^[a-f0-9]{64}$/);assert.equal(logs[0].assistantIdPresent,true);
    assert.equal(JSON.stringify(logs).includes(f.call.id),false);assert.equal(JSON.stringify(logs).includes('SECRET'),false);
    assert.equal(f.posts.length,0);
  } finally {await new Promise(resolve=>f.server.close(resolve));}
});

test('uncorroborated answer returns a spoken clarification without saving, sending or hanging up',async()=>{
 const f=await serverFixture();try {
 const body=await f.prepare('I need a ceiling fan installed.',{observed:false});
 const r=await f.request(body);assert.equal(r.status,200);const text=await r.text();assert.match(text,/\[DONE\]/);assert.match(text,/missed part of that/);assert.doesNotMatch(text,/endCall|Please clarify/);assert.equal(f.posts.length,0);assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);
 const latest=f.rows.at(-1);await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:latest.message,timestamp:latest.endTime});await f.observe({type:'conversation-update',artifact:{messages:structuredClone(f.rows)},timestamp:latest.endTime});
 const resumed=await f.request(body);assert.equal(resumed.status,200);await resumed.text();assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields.requestType,'installation');assert.equal(f.posts.length,0);
 }finally{f.server.close();}
});

test('clipped question recovers in JSON and SSE without saving the mismatched answer; a fresh answer advances',async()=>{
 for(const stream of [false,true]){
  const f=await serverFixture();try{
   const start=await f.request(await f.prepare('I need a ceiling fan installed.'));assert.equal(start.status,200);await start.text();
   const before=structuredClone(f.stub.rows.get(runtime.keyFor(f.call.id)).data);
   const body={...await f.prepare('No.',{questionTransform:()=> 'Please clarify your Please clarify your'}),stream};
   for(let retry=0;retry<2;retry++){
    const response=await f.request(body);assert.equal(response.status,200);
    const text=await response.text();assert.ok(text.includes('Is there an electrical safety concern right now?'));assert.doesNotMatch(text,/endCall|tool_calls|ceiling fan installation/);
    assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data,before);
   }
   const retryPrompt=()=> 'Is there an electrical safety concern right now?';
   const fresh=await f.request(await f.prepare('No.',{questionTransform:retryPrompt,speechTransform:retryPrompt}));
   assert.equal(fresh.status,200);assert.match(await fresh.text(),/What is your name/);
   const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;assert.equal(row.revision,before.revision+1);assert.equal(row.fields.requestType,'installation');assert.equal(f.posts.length,0);
  }finally{f.server.closeAllConnections();await new Promise(resolve=>f.server.close(resolve));}
 }
});

test('question recovery cannot turn a mismatched yes into text permission or dispatch',async()=>{
 const f=await serverFixture();try{
  for(const answer of ['I need a ceiling fan installed.','No.','Synthetic Caller','1 Synthetic Street','Welland']){
   const r=await f.request(await f.prepare(answer));assert.equal(r.status,200);await r.text();
  }
  const before=structuredClone(f.stub.rows.get(runtime.keyFor(f.call.id)).data);
  const body={...await f.prepare('Yes, you may.',{questionTransform:()=> 'A different question?'}),stream:false};
  const r=await f.request(body);assert.equal(r.status,200);const result=await r.json();assert.equal(result.choices[0].message.content,before.pending.text);assert.equal(result.choices[0].message.tool_calls,undefined);
  assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data,before);assert.equal(f.posts.length,0);
 }finally{f.server.closeAllConnections();await new Promise(resolve=>f.server.close(resolve));}
});

test('confusion help is returned through HTTP without an endCall tool and fresh retry continues',async()=>{
 const f=await serverFixture();try{
  for(const input of ['I need a ceiling fan installed.','Maybe.','Maybe.']){
   const r=await f.request({...await f.prepare(input),stream:false});assert.equal(r.status,200);const m=(await r.json()).choices[0].message;assert.equal(m.tool_calls,undefined);
  }
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.pending.field,'recoveryChoice');
  for(const input of ['Try again.','No.']){const r=await f.request({...await f.prepare(input),stream:false});assert.equal(r.status,200);assert.equal((await r.json()).choices[0].message.tool_calls,undefined);}
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields.safetyConcern,'none');assert.equal(f.posts.length,0);
 }finally{f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});

test('verified turn budget returns help without automatic hangup or a write',async()=>{
 const f=await serverFixture();try{
  const start=await f.request(await f.prepare('I need a ceiling fan installed.'));await start.text();
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;row.revision=80;
  const before=structuredClone(row);const r=await f.request({...await f.prepare('No.'),stream:false});assert.equal(r.status,200);const m=(await r.json()).choices[0].message;assert.match(m.content,/cannot safely continue/);assert.equal(m.tool_calls,undefined);assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data,before);assert.equal(f.posts.length,0);
 }finally{f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});

test('pending submission help never dispatches again or claims success',async()=>{
 const f=await serverFixture();try{
  const start=await f.request(await f.prepare('I need a ceiling fan installed.'));await start.text();
  f.stub.rows.get(runtime.keyFor(f.call.id)).data.phase='sending';
  const before=structuredClone(f.stub.rows.get(runtime.keyFor(f.call.id)).data);
  const r=await f.request({...await f.prepare('Yes.'),stream:false});assert.equal(r.status,200);const m=(await r.json()).choices[0].message;assert.match(m.content,/cannot confirm its outcome/);assert.equal(m.tool_calls,undefined);assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data,before);assert.equal(f.posts.length,0);
 }finally{f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});

test('connection checks reply immediately without a final, consuming an attempt or changing the pending field', async () => {
  const f = await serverFixture();
  try {
    const start = await f.input(installation[0]);
    const before = structuredClone(start.row);
    let reply;
    for (const text of ['Hello?', 'Do you hear me? Did you hear me?', 'My answer. Can you hear me?']) {
      const body = await f.prepare(text, {observed:false});
      const response = await f.request({...body, stream:false});
      assert.equal(response.status, 200);
      const message = (await response.json()).choices[0].message;
      assert.equal(message.tool_calls, undefined);
      reply = message.content;
      assert.equal(reply, "I'm here. " + before.pending.text);
      assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data, before);
    }
    const journal = f.stub.rows.get(audit.keyFor(f.call.id)).data;
    const report = audit.buildAudit({...f.call, artifact:{messages:f.rows}}, {journal,businessId:7});
    const last = require('../server/callEventTimeline').project(report).turns.at(-1);
    assert.equal(last.next.state,'clarification_returned');
    assert.equal(last.next.question,reply);
    assert.match(last.decision.why,/checked the connection/);
    const page = pdf.renderPdf(report).toString();
    assert.match(page,/ASKED AGAIN/);
    assert.doesNotMatch(page,/No next reply from this attempt/);
    const resumed = await f.input('No.', {questionTransform:()=>reply});
    assert.equal(resumed.row.pending.field, 'name');
    assert.equal(f.posts.length, 0);
  } finally { f.server.close(); }
});

test('a connection check during consent requires the full prompt to be spoken and fresh consent', async () => {
  const f = await serverFixture();
  try {
    for (const text of installation) await f.input(text);
    const body = await f.prepare('Yes. Hello?', {observed:false});
    const response = await f.request({...body,stream:false});
    const prompt = (await response.json()).choices[0].message.content;
    assert.match(prompt,/^I'm here.*May I text/);
    assert.equal(f.posts.length,0);
    const clipped = await f.input('Yes.', {questionTransform:()=>prompt,speechTransform:()=> "I'm here."});
    assert.equal(clipped.shouldSend,false);
    assert.equal(f.posts.length,0);
    const sent = await f.input('Yes, please.');
    assert.equal(sent.receipt.complete,true);
    assert.equal(f.posts.length,2);
  } finally { f.server.close(); }
});

test('326: a timed full question recovers the clipped HTTP prompt and preserves the original input in the audit', async()=>{
 for(const stream of [true,false]){
  const f=await serverFixture({logFailure:()=>{}});
  try{
   const ask=async text=>{
    const body=await f.prepare(text,{after:f.rows.at(-1)?.endTime||0});
    const response=await f.request({...body,stream:false});
    return (await response.json()).choices[0].message.content;
   };
   const original=await ask('I need a new electrical panel installed in my garage.');
   const repeated=await ask('Hello?');
   assert.equal(repeated,"I'm here. "+original);
   const body=await f.prepare('No.',{questionTransform:()=>repeated,speechTransform:()=>repeated,after:f.rows.at(-1).endTime});
   const prefix="I'm here. Got it. A panel installation in the garage.";
   body.messages.at(-2).message=prefix;
   const response=await f.request({...body,stream});
   const text=await response.text();
   assert.equal(response.status,200);assert.match(text,/What is your name/);assert.doesNotMatch(text,/endCall|tool_calls/);
   const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
   const report=audit.buildAudit({...f.call,artifact:{messages:f.rows}},{journal,businessId:7});
   const turn=require('../server/callEventTimeline').project(report).turns.at(-1);
   assert.equal(turn.question.text,prefix);assert.equal(turn.answer.text,'No.');
   assert.match(turn.decision.why,/timed transcript/);assert.equal(turn.saved.fields.safetyConcern,'none');
   assert.equal(turn.decision.questionEvidence,'conversation_update');
   const page=pdf.renderPdf(report).toString();
   assert.match(page,/The caller checked the connection/);assert.match(page,/Clipped transcript/);
   assert.doesNotMatch(page,/A question may have been repeated/);
   assert.equal(turn.next.step,'Get caller name');assert.equal(f.posts.length,0);
  }finally{f.server.closeAllConnections();f.server.close();}
 }
});

test('326: without complete evidence ask just the safety question and wait for a fresh reply',async()=>{
 const f=await serverFixture({logFailure:()=>{}});
 try{
  await f.input('I need a new panel installed in my garage.');
  const before=structuredClone(f.last().row);
  const body=await f.prepare('No.',{questionTransform:()=> 'Got it, a panel installation in the garage.',after:f.rows.at(-1).endTime});
  const response=await f.request({...body,stream:false});
  const message=(await response.json()).choices[0].message;
  assert.equal(message.content,'Is anything unsafe right now?');assert.equal(message.tool_calls,undefined);
  assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data,before);
  const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
  const report=audit.buildAudit({...f.call,artifact:{messages:f.rows}},{journal,businessId:7});
  const turn=require('../server/callEventTimeline').project(report).turns.at(-1);
  assert.equal(turn.next.question,message.content);assert.equal(turn.saved.state,'not_saved');
  const fresh=await f.input('No.',{questionTransform:()=>message.content,speechTransform:()=>message.content});
  assert.equal(fresh.row.pending.field,'name');assert.equal(f.posts.length,0);
 }finally{f.server.closeAllConnections();f.server.close();}
});

test('331: a clipped quote or recap recovers the pending question across intake through SMS consent', async () => {
  const f = await serverFixture({logFailure: () => {}});
  const reply = async (answer, options) => {
    const response = await f.request({...await f.prepare(answer, options), stream:false});
    assert.equal(response.status, 200);
    return (await response.json()).choices[0].message;
  };
  const state = () => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  async function retry(answer, clip, expected) {
    const before = structuredClone(state());
    const message = await reply(answer, {questionTransform: () => clip});
    assert.equal(message.content, expected);
    assert.equal(message.tool_calls, undefined);
    assert.deepEqual(state(), before, 'An unverified reply must leave the pending step and saved facts alone');
    assert.equal(f.posts.length, 0);
    return message.content;
  }
  try {
    await reply('I need an electrical panel installed.');
    const name = await reply('No.');
    assert.match(name.content, /^The team offers a free installation quote\. What is your name\?$/);
    const before = structuredClone(state());
    const readback = await reply('All over.', {questionTransform: () => 'The team offers a free installation quote.'});
    assert.equal(readback.content, 'Is your name All over?');
    assert.equal(readback.tool_calls, undefined);
    assert.deepEqual(state().fields, before.fields);
    assert.equal(state().fields.name, undefined);
    assert.equal(f.posts.length, 0);
    const journal = f.stub.rows.get(audit.keyFor(f.call.id)).data;
    const report = audit.buildAudit({...f.call, artifact:{messages:f.rows}}, {journal, businessId:7});
    assert.match(pdf.renderPdf({...report, call: {id:331, endedAt:new Date().toISOString()}}).toString(), /NAME CHECK/);
    const confirmed = await reply('Yes.');
    assert.match(confirmed.content, /street address/);
    assert.equal(state().fields.name, 'All over');
    assert.equal(f.posts.length, 0);

    for (const answer of installation.slice(3, -1)) await reply(answer);
    const additions = await retry('No.', 'I have collected all the information we need.', 'Is there anything else you would like to add?');
    await reply('No.', {questionTransform: () => additions, speechTransform: () => additions});

    const fullPermission = state().pending.text;
    assert.match(fullPermission, /May I text the business these details and send you a confirmation\?$/);
    const consent = await retry('Yes, you may.', fullPermission.split('. ')[0] + '.', fullPermission);
    const result = await reply('Yes, you may.', {questionTransform: () => consent, speechTransform: () => consent});
    assert.match(result.content, /both texts were submitted/i);
    assert.equal(f.posts.length, 2);
    assert.equal(f.posts.filter(message => message.To === f.call.customer.number).length, 1);
  } finally {
    f.server.closeAllConnections();
    await new Promise(resolve => f.server.close(resolve));
  }
});

test('331: a clipped or declined name readback and a different question leave the name open', async () => {
  for (const mode of ['clipped', 'declined', 'wrong question']) {
    const f = await serverFixture({logFailure: () => {}});
    const reply = async (answer, options) => {
      const response = await f.request({...await f.prepare(answer, options), stream:false});
      assert.equal(response.status, 200);
      return (await response.json()).choices[0].message;
    };
    try {
      await reply('I need an electrical panel installed.');
      await reply('No.');
      const earlier = f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields;
      let retry;
      if (mode === 'wrong question') {
        retry = await reply('All over.', {questionTransform: () => 'Where is the work?'});
      } else {
        await reply('All over.', {questionTransform: () => 'The team offers a free installation quote.'});
        retry = mode === 'declined' ? await reply('No.') : await reply('Yes.', {questionTransform: () => 'Is your'});
      }
      assert.equal(retry.content, 'What is your name?');
      assert.equal(retry.tool_calls, undefined);
      assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields, earlier);
      const next = await reply('Oliver.');
      assert.match(next.content, /street address/);
      assert.match(f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields.name, /^Oliver\.?$/);
      assert.equal(f.posts.length, 0);
    } finally {
      f.server.closeAllConnections();
      await new Promise(resolve => f.server.close(resolve));
    }
  }
});

test('the PDF shows the correction, fresh permission and delivery as separate facts, even with unmatched transcript rows', async () => {
  const f = await serverFixture();
  try {
    for (const answer of [...installation, 'Actually, city is Thorold.', 'Yes, you may.']) {
      const response = await f.request(await f.prepare(answer));
      assert.equal(response.status, 200);
      await response.text();
    }
    const journal = f.stub.rows.get(audit.keyFor(f.call.id)).data;
    const saved = audit.buildAudit({...f.call, artifact:{messages:f.rows}}, {journal, businessId:7});
    const summary = {intakeReport:{audit:saved}, results:[{
      name:'send_call_summaries_fixture', customer:{sent:true, messageIdSet:true, toLast4:'1234'}
    }]};
    const call = {id:123, businessId:7, toolCallSummary:summary};
    const file = audit.exportAudit(call);
    const {renderedPageCount} = require('../server/callAuditVerification');
    const first = pdf.renderPdf(file);
    assert.equal(renderedPageCount(first), 1);
    for (const phrase of ['Welland', 'Thorold', 'Ask before texting', 'May I text', 'Yes, you may.',
      'Confirmed permission for both texts', 'Caller text ending in 1234']) {
      assert.ok(first.includes(phrase), phrase);
    }
    assert.doesNotMatch(first.toString(), /carrier receipt confirms/);
    assert.equal(audit.exportAudit(call, {audience:'customer'}).recipientEndings, undefined);
    assert.equal(pdf.renderPdf(file, {audience:'customer'}).includes('ending in 1234'), false);
    const extras = Array.from({length:21}, (_, index) => ({
      id:'transcript-'+index, role:'user', kind:'speech', text:'Private +19055550112 ' + index, at:null
    }));
    file.providerEvents.push(...extras);
    const two = pdf.renderPdf(file);
    assert.equal(renderedPageCount(two), 2);
    assert.ok(two.includes('Shown: 32 of 32'));
    assert.ok(two.includes('Extra transcript entries: 21'));
    assert.equal(two.includes('19055550112'), false);
    file.providerEvents.push(...extras, ...extras);
    const three = pdf.renderPdf(file);
    assert.equal(renderedPageCount(three), 3);
    assert.ok(three.includes('Shown: 61 of 74'));
    assert.ok(three.includes('Confirmed permission for both texts'));
    assert.equal(three.includes('19055550112'), false);
    assert.equal(pdf.renderPdf({...file,valuesExpired:true}).includes('Thorold'), false);
  } finally {
    f.server.closeAllConnections();
    await new Promise(resolve => f.server.close(resolve));
  }
});

test('442 inbound replay: one safety question, recorded No advances to saved prices, redelivery is silent', async t => {
  const f = await serverFixture();
  t.after(()=>f.server.close());
  f.context.turnPolicy=2;
  Object.assign(f.context.controlledPolicy,{directSafety:true});
  Object.assign(f.context.controlledPolicy.pricing,{repairVisitFee:'800',repairHourlyRate:'80'});
  // Retained turns relative to call start. Shift the clock and simulate final
  // transcript/update webhooks, which were not stored in the original call.
  const start=Date.now()-19000;
  const turns=[
    ['bot','Thanks for calling Secondary Electrical. This call will be recorded for service quality and accurate follow-up. We handle residential electrical work. How can we help you today?',1135,10574.999],
    ['user','Yes. I need a ceiling fan repair.',11475,13315],
    ['bot','Is there an electrical safety concern right now?',14965,17445],
    ['user','No.',18465,18865],
  ].map(([role,message,time,endTime])=>({role,message,time:start+time,endTime:start+endTime}));
  const body=n=>({call:f.call,stream:false,messages:turns.slice(0,n).map(({role,message})=>({
    role:role==='bot'?'assistant':role,content:message}))});
  const step=async n=>{
    const {message,endTime:timestamp}=turns[n-1];
    await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:message,timestamp});
    await f.observe({type:'conversation-update',artifact:{messages:turns.slice(0,n)},timestamp});
    const response=await f.request(body(n));
    assert.equal(response.status,200);
    return (await response.json()).choices[0].message.content;
  };
  t.mock.method(Date,'now',()=>start+13500);
  assert.equal(await step(2),turns[2].message);
  Date.now.mock.mockImplementation(()=>start+19000);
  const pricing=await step(4);
  assert.match(pricing,/eight hundred dollars.*eighty dollars per hour.*Parts are extra.*confirm the final price.*Would you like to continue\?/);
  assert.doesNotMatch(pricing,/safety|unsafe/i);
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  assert.equal(row.fields.safetyConcern,'none');
  assert.equal(row.pending.field,'pricingApproval');
  assert.equal((await (await f.request(body(4))).json()).choices[0].message.content,'');
  assert.equal(f.posts.length,0);
});

test('442 keeps unclear answers open and gives danger priority even after a denial',async()=>{
  for(const [answers,expectation] of [
    [['Not sure.'],'clarify'],[['Yes.'],'stop'],[['No, there are sparks.'],'stop'],
    [['No.','Now I smell burning.'],'stop'],[['No.','No.'],'decline'],
    [['Yes, there is a concern.'],'stop'],[['No.','Actually I do have a safety concern.'],'stop'],
    [['No.','Yes.','There is an electrical safety concern.'],'stop'],
    [['No, nothing like that, but I see sparks.'],'stop'],[['No, I am not sure.'],'clarify']]) {
    const f=fixture(77);
    f.context.turnPolicy=2;
    f.context.controlledPolicy.directSafety=true;
    await f.input('Yes. I need a ceiling fan repair.');
    for(const answer of answers) await f.input(answer);
    const result=f.last();
    if(expectation==='clarify') {
      assert.equal(result.row.pending.field,'safetyConcern');
      assert.equal(result.row.fields.safetyConcern,undefined);
      assert.match((await f.input('No.')).text,/minimum service visit/);
    } else if(expectation==='stop') {
      assert.match(result.text,/911/);
      assert.equal(result.row.fields.safetyConcern,'reported_hazard');
    } else assert.equal(result.reason,'pricing_declined');
    assert.doesNotMatch(result.text,/dollars/);
    assert.equal(f.posts.length,0);
  }
});

test('442 keeps callback before address and needs separate consent after pricing and recap',async()=>{
  for(const consent of ['No.','Yes.']) {
    const f=fixture(77);
    f.context.turnPolicy=2;
    f.context.controlledPolicy.directSafety=true;
    const fields=[];
    for(const reply of ['I need a ceiling fan repair.','No.','Yes.','Sam Smith','Yes.',
      '123 Main Street','Welland','Next week','After lunch','No.','Yes.']) {
      fields.push((await f.input(reply)).row.pending.field);
      assert.equal(f.posts.length,0);
    }
    assert.deepEqual(fields,['safetyConcern','pricingApproval','name','callbackNumber','streetAddress',
      'city','preferredStartDate','bestCallbackTime','additions','recap','permission']);
    await f.input(consent);
    assert.equal(f.posts.length,consent==='Yes.'?2:0);
  }
});

test('442 accepts a complete conversational denial but never treats it as pricing approval',async()=>{
  const f=fixture(77);
  f.context.turnPolicy=2;
  f.context.controlledPolicy.directSafety=true;
  await f.input('I need a ceiling fan repair.');
  const result=await f.input('No, nothing like that.');
  assert.equal(result.row.pending.field,'pricingApproval');
  assert.equal(result.row.fields.safetyConcern,'none');
  assert.equal(f.posts.length,0);
});
