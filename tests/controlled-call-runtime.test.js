'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture,installation}=require('./helpers/controlled-call-fixture');

for (const businessId of [7, 8]) test('full durable signup call ' + businessId + ' saves, asks one question, and submits both texts once', async () => {
  const f = fixture(businessId), spoken = [];
  for (const text of installation) {
    const result = await f.input(text); spoken.push(result.text);
    assert.ok((result.text.match(/\?/g) || []).length <= 1);
    assert.equal(f.posts.length, 0, 'No send before the single complete permission question');
  }
  assert.match(spoken[0], /^Got it, a ceiling fan installation\./);
  assert.match(spoken.at(-1), /May I text the business these details and send you a confirmation\?$/);
  assert.doesNotMatch(spoken.join(' '), /spell|callbackNumber|bestCallbackTime|preferredStartDate/);
  const sent = await f.input('Yes, you may.');
  assert.equal(sent.receipt.complete, true, JSON.stringify(sent.receipt));
  assert.equal(f.posts.length, 2);
  assert.deepEqual(new Set(f.posts.map(x => x.To)), new Set([f.context.owner, f.call.customer.number]));
  const saved = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  assert.equal(saved.fields.city, 'Welland'); assert.equal(saved.fields.preferredStartDate, 'Next week.');
  assert.equal(saved.fields.bestCallbackTime, 'After lunch.'); assert.equal(saved.fields.requestType, 'installation');
  assert.equal(saved.phase, 'closed');
  const retry = await runtime.run({prisma: f.stub.db, authenticated: true, body: {call: f.call, messages: f.rows},
    readContext: f.readContext, env: f.env, send: () => {throw Error('must not resend');}, waitMs: 0});
  assert.equal(retry.duplicate, true); assert.equal(retry.text, ''); assert.equal(f.posts.length, 2);
});
test('repair paraphrase saves work before speech, applies saved prices once, then advances', async () => {
  const f = fixture();
  assert.equal((await f.input("I'm looking to get a ceiling fan fixed.")).text, 'Got it, a ceiling fan repair. Is there an electrical safety concern right now?');
  const price = await f.input('No.');
  assert.match(price.text, /one hundred twenty-five dollars and fifty cents/);
  assert.match(price.text, /ten dollars and twenty-five cents per hour/);
  assert.match(price.text, /Would you like to continue\?$/);
  assert.equal((await f.input('Yes.')).text, 'What is your name?');
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.fields.pricingDiscussed, true);
  assert.equal(f.posts.length, 0);
});
test('fixture, intent, symptom and job duty are saved as server-derived state', async () => {
  const f = fixture(); await f.input("My ceiling fan isn't working.");
  const row = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  assert.deepEqual(row.fixtureFlow, {fixture:'ceiling fan',intent:'repair',jobDuty:'repair',symptom:"isn't working",source:'caller_work_description'});
});
test('bare fan gets exactly one work question and clear repair answer advances', async () => {
  const f = fixture(); assert.equal((await f.input('Ceiling fan.')).text, 'What would you like done to the ceiling fan?');
  assert.match((await f.input('Repair.')).text, /^Got it, a ceiling fan repair\. Is there an electrical safety concern/);
});
test('refusal prevents sending; interrupted permission cannot authorize either text', async () => {
  for (const mode of ['refused', 'interrupted']) {
    const f = fixture(); for (const text of installation) await f.input(text);
    const answer = await f.input(mode === 'refused' ? 'No.' : 'Yes.', {interrupted: mode === 'interrupted'});
    assert.equal(f.posts.length, 0); assert.equal(answer.shouldSend, false);
    if (mode === 'refused') assert.equal(answer.endCall, true);
    else assert.equal(answer.reason, 'permission_completion_unproven');
  }
});
test('matching callback readbacks advance intake without authorizing texts', async () => {
  for (const reply of [
    "Yeah. It's 9 0 5 5 5 5 0 1 0 2. You can call me back on that number.",
    "Yeah, it's (905) 555-0102. You can call me back on that number.",
    'Yes. It is +1 905 555 0102.',
    "Yes, it's 9055550102."
  ]) {
    const f = fixture();
    for (const answer of installation.slice(0, 5)) await f.input(answer);
    const callback = await f.input(reply);
    assert.equal(callback.row.callbackConfirmed, true, reply);
    assert.equal(callback.row.pending.field, 'preferredStartDate');
    assert.equal(callback.endCall, false);
    for (const answer of installation.slice(6)) await f.input(answer);
    assert.equal(f.posts.length, 0);

    const result = await f.input('Yes, you may.');
    assert.equal(result.receipt.complete, true);
    const customerTexts = f.posts.filter(message => message.To === f.call.customer.number);
    assert.equal(customerTexts.length, 1);
    assert.equal(customerTexts[0].From, f.context.from);
    assert.match(customerTexts[0].Body, /Synthetic Electric/);
  }
});
test('callback retries preserve intake and never adopt a different or uncertain number', async () => {
  const f = fixture();
  for (const answer of installation.slice(0, 5)) await f.input(answer);
  for (const [reply, pending] of [
    ["Yes, it's 905-555-0103.", 'callbackNumber'],
    ["Yes, it's 905-555-0102, but use my other number.", 'recoveryChoice'],
    ['Yes.', 'callbackNumber']
  ]) {
    const result = await f.input(reply);
    assert.equal(result.row.callbackConfirmed ?? false, false, reply);
    assert.equal(result.row.pending.field, pending);
    assert.equal(result.row.fields.city, 'Welland');
    assert.equal(result.endCall, false);
    assert.equal(f.posts.length, 0);
  }
  const confirmed = await f.input("Yes, it's 905-555-0102.");
  assert.equal(confirmed.row.callbackConfirmed, true);
  for (const answer of installation.slice(6)) await f.input(answer);
  await f.input('No.');
  assert.equal(f.posts.length, 0);
});
test('unknown greeting gets bounded clarification, retains known facts and never becomes city', async () => {
  const f = fixture(); for (const text of installation.slice(0, 4)) await f.input(text);
  assert.equal((await f.input('Hi')).text, 'Please tell me the city or town for the work.');
  const help=await f.input('Hi');assert.equal(help.endCall, false);assert.equal(help.reason,'recovery_offered');assert.equal(help.row.pending.field,'recoveryChoice');
  const row = f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  assert.equal(row.fields.city, undefined); assert.equal(row.fields.name, 'Synthetic Caller'); assert.equal(f.posts.length, 0);
});
test('partial or uncorroborated input cannot save a new answer', async () => {
  for (const options of [{final: false}, {observed: false}]) {
    const f = fixture(); await assert.rejects(f.input('I need a ceiling fan installed.', options), /controlled_final_transcript_pending/);
    assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)), false); assert.equal(f.posts.length, 0);
  }
});
test('recording objection and a reported hazard close without notification or routine intake', async () => {
  const objection = fixture(); assert.equal((await objection.input("Don't record this call.")).endCall, true);
  assert.equal(objection.posts.length, 0);
  const hazard = fixture(); const result = await hazard.input('My ceiling fan is sparking.');
  assert.match(result.text, /call 911/); assert.equal(result.endCall, true); assert.equal(hazard.posts.length, 0);
});
test('correction replaces only that field, recaps again and invalidates the earlier permission', async () => {
  const f = fixture(); for (const text of installation) await f.input(text);
  const corrected = await f.input('Actually, city is Thorold');
  assert.equal(corrected.row.audit.at(-1).decision.rule,'caller_correction_saved');
  assert.equal(corrected.row.audit.at(-1).decision.outcome,'stayed');
  assert.deepEqual(corrected.row.audit.at(-1).decision.changedFields,['city']);
  assert.match(corrected.text, /in Thorold/); assert.match(corrected.text, /May I text/); assert.equal(f.posts.length, 0);
  assert.equal(corrected.row.fields.bestCallbackTime, 'After lunch.');
  assert.equal((await f.input('Yes.')).receipt.complete, true);
});
test('a fresh process can continue from database state; losing send acknowledgement never retries', async () => {
  const f = fixture(); for (const text of installation) await f.input(text);
  // Inject a send crash after the durable sending claim. It is never requeued.
  const original = f.sender;
  const at = Math.max(Date.now(), f.rows.at(-1).endTime) + 30, q = f.last().text;
  f.rows.push({role: 'bot', message: q, time: at, endTime: at + 2}, {role: 'user', message: 'Yes.', time: at + 3, endTime: at + 5});
  await f.observe({type: 'assistant.speechStarted', turn: 99, text: q, timestamp: at});
  await f.observe({type: 'speech-update', role: 'assistant', status: 'stopped', turn: 99, timestamp: at + 2});
  await f.observe({type: 'transcript', role: 'user', transcriptType: 'final', transcript: 'Yes.', timestamp: at + 5});
  await f.observe({type: 'conversation-update', messages: f.rows, timestamp: at + 5});
  const options = {prisma: f.stub.db, authenticated: true, body: {call: f.call, messages: f.rows}, readContext: f.readContext, env: f.env, waitMs: 0};
  await assert.rejects(runtime.run({...options, send: async () => {throw Error('lost response');}}), /lost response/);
  const recovered = await runtime.run({...options, send: original});
  assert.equal(recovered.duplicate, true); assert.equal(f.posts.length, 0);
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.phase, 'sending');
});
test('wrong binding, missing authentication and client-supplied approval cannot create state', async () => {
  const f = fixture();
  await assert.rejects(runtime.run({prisma: f.stub.db, authenticated: false, body: {}, readContext: f.readContext, env: f.env}), /controlled_auth/);
  await assert.rejects(runtime.run({prisma: f.stub.db, authenticated: true, body: {call: {...f.call, assistantId: 'other'}}, readContext: f.readContext, env: f.env}), /controlled_route/);
  assert.equal(f.stub.rows.size, 0);
});
test('a general message retains its content as both message and work description', async () => {
  const f = fixture();
  for(const text of ['I want to leave a message.','Synthetic Caller','Please call about the invoice.','Yes.','No preference.','No.']) await f.input(text);
  const result=await f.input('Yes, you may.');assert.equal(result.receipt.complete,true,JSON.stringify(result.receipt));
  assert.equal(result.row.fields.message,'Please call about the invoice.');assert.equal(result.row.fields.jobDetails,result.row.fields.message);
  assert.equal(result.row.fields.streetAddress,undefined);assert.equal(f.posts.length,2);
});
test('Testone uses the same controller without weakening its existing record/recipient gates', async () => {
  const f = fixture(57), {TARGET, MODE} = require('../server/testoneTextConsent');
  Object.assign(f.call, TARGET); Object.assign(f.context, TARGET, {textPermissionMode: MODE, requestRecordMode: true,
    timingQuestionsMode: true, intakeRecoveryMode: true, automaticSignupEnrolled: false});
  f.env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS = '[57]';
  for (const text of installation) await f.input(text);
  assert.equal((await f.input('Yes, you may.')).receipt.complete, true); assert.equal(f.posts.length, 2);
});
test('controlled send result is scoped into call details; setup receipts cannot prove delivery', async () => {
  const f = fixture(); for (const text of installation) await f.input(text); await f.input('Yes.');
  const result = await runtime.notificationResultFor({prisma: f.stub.db, call: f.call, businessId: f.context.businessId});
  assert.equal(result.source, 'controlled_runtime'); assert.equal(result.owner.sent, true);
  const {notificationEvidence} = require('../server/callNotificationEvidence');
  const evidence = notificationEvidence({results: [result]}, new Map([['SM'+'a'.repeat(32), {status: 'delivered'}]]), true);
  assert.equal(evidence.owner.state, 'accepted'); assert.equal(evidence.customer.state, 'accepted');
  assert.equal(await runtime.notificationResultFor({prisma: f.stub.db, call: {...f.call, assistantId: 'other'}, businessId: 7}), null);
  assert.equal(await runtime.notificationResultFor({prisma: f.stub.db, call: f.call, businessId: 8}), null);
});
test('a positive overlapping final refinement is one permission answer, not another question', async () => {
  const f = fixture(); for (const text of installation) await f.input(text);
  const body = await f.prepare('Yes.');
  const last = f.rows.at(-1); f.rows.push({...last, message: 'Yes, please.', time: last.time + 0.2});
  await f.observe({type:'conversation-update',messages:f.rows,timestamp:last.endTime+30});
  const result = await runtime.run({prisma:f.stub.db,authenticated:true,body:{...body,messages:f.rows},readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
  assert.equal(result.receipt.complete,true,JSON.stringify(result.receipt));assert.equal(f.posts.length,2);
});
test('a late correction invalidates a prepared send even after the first permission check', async () => {
  const f = fixture(); for (const text of installation) await f.input(text);
  const body = await f.prepare('Yes.'); let rejected;
  const result = await runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,env:f.env,waitMs:0,
    send:async input=>{
      await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'No, change the city.',timestamp:f.rows.at(-1).endTime+40});
      rejected=await f.sender(input); return rejected;
    }});
  assert.equal(rejected.complete,false);assert.equal(f.posts.length,0);assert.match(result.text,/could not submit/);
});

 test('explanation is not a failed safety answer; repeated clear no advances without closing', async()=>{
 for(const no of ['No.','No. No. There’s no'.replace('’',"'"),'No, no safety concerns.']) {
 const f=fixture(); await f.input('I need a ceiling fan installed.');
 const explanation=await f.input('Like what?');assert.match(explanation.text,/sparks, smoke/);assert.equal(explanation.reason,'explanation_requested');assert.equal(explanation.endCall,false);
 const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;assert.equal(row.attempts.safetyConcern,undefined);
 const answer=await f.input(no);assert.equal(answer.row.fields.safetyConcern,'none');assert.equal(answer.endCall,false);assert.equal(f.posts.length,0);
 }
});
 test('explanation requests do not become caller names and hazards still stop intake',async()=>{
 const f=fixture();await f.input('I need a ceiling fan installed.');await f.input('No.');
 const e=await f.input("What's that?");assert.equal(e.reason,'explanation_requested');assert.equal(e.row.fields.name,undefined);
 const hazard=fixture();await hazard.input('I need a ceiling fan installed.');const result=await hazard.input('No, but there is smoke.');assert.equal(result.reason,'safety_stop');assert.equal(result.endCall,true);
 });

test('explanation requests at each intake question never become saved values or failed attempts',async()=>{
 const f=fixture();for(const answer of installation){
 if(f.last()){const field=f.last().row.pending.field;const prior=structuredClone(f.last().row.fields);const e=await f.input('Can you explain that?');assert.equal(e.reason,'explanation_requested');assert.deepEqual(e.row.fields,prior);assert.equal(e.row.attempts[field],undefined);assert.equal(e.endCall,false);}
 await f.input(answer);
 }assert.equal(f.posts.length,0);
});

test('confusion phrases across required fields explain without saving or consuming attempts',async()=>{
 const phrases=["I don't understand",'Can you say it another way?',"I'm confused",'Pardon?','Huh?'];
 const f=fixture();
 for(const answer of installation){
  if(f.last())for(const phrase of phrases){
   const before=structuredClone(f.last().row.fields);const field=f.last().row.pending.field;
   const r=await f.input(phrase);assert.equal(r.reason,'explanation_requested');assert.equal(r.endCall,false);assert.deepEqual(r.row.fields,before);assert.equal(r.row.pending.field,field);assert.equal(r.row.attempts[field],undefined);assert.equal(f.posts.length,0);
  }
  await f.input(answer);
 }
});
test('unclear safety answer offers help, retry choice is not a safety answer, fresh no advances',async()=>{
 const f=fixture();await f.input(installation[0]);const fields=structuredClone(f.last().row.fields);
 assert.equal((await f.input('Maybe.')).reason,'bounded_clarification');
 let r=await f.input('Maybe.');assert.equal(r.reason,'recovery_offered');assert.equal(r.endCall,false);assert.deepEqual(r.row.fields,fields);
 r=await f.input('I need my garage rewired.');assert.equal(r.reason,'recovery_choice_needed');assert.deepEqual(r.row.fields,fields);
 r=await f.input('Yes.');assert.equal(r.reason,'recovery_resumed');assert.equal(r.row.fields.safetyConcern,undefined);assert.equal(r.row.pending.field,'safetyConcern');
 r=await f.input('No.');assert.equal(r.row.fields.safetyConcern,'none');assert.equal(r.row.pending.field,'name');assert.equal(f.posts.length,0);
});
test('permission recovery requires a fresh complete question and separate assent, never retries a send',async()=>{
 const f=fixture();for(const answer of installation)await f.input(answer);
 await f.input('Maybe.');let r=await f.input('Maybe.');assert.equal(r.reason,'recovery_offered');assert.equal(r.endCall,false);
 r=await f.input('Yes.');assert.equal(r.reason,'recovery_resumed');assert.equal(r.row.phase,'intake');assert.equal(r.row.prepared,null);assert.match(r.text,/May I text/);assert.equal(f.posts.length,0);
 r=await f.input('Yes.',{interrupted:true});assert.equal(r.shouldSend,false);assert.equal(f.posts.length,0);
});
test('recovery can be declined explicitly; a reported hazard still takes priority',async()=>{
 for(const answer of ['No.','There is smoke.']){
  const f=fixture();await f.input(installation[0]);await f.input('Maybe.');await f.input('Maybe.');
  const r=await f.input(answer);assert.equal(r.endCall,true);assert.equal(r.reason,answer==='No.'?'recovery_declined':'safety_stop');assert.equal(f.posts.length,0);
 }
});
test('rewiring intent advances and unclear corrections keep saved values',async()=>{
 const first=await fixture(9).input('Actually, city is ?');assert.equal(first.reason,'correction_clarification');assert.equal(first.endCall,false);assert.equal(first.row.pending.field,'requestType');
 const f=fixture();let r=await f.input('I need my swimming pool pump rewired.');assert.equal(r.row.fields.requestType,'repair');assert.equal(r.row.pending.field,'safetyConcern');
 r=await f.input('Actually, city is ?');assert.equal(r.reason,'correction_clarification');assert.equal(r.row.fields.city,undefined);assert.equal(r.endCall,false);assert.equal(f.posts.length,0);
});

test('repeated permission explanations stay bounded and fresh assent can still submit once',async()=>{
 const f=fixture();for(const input of installation)await f.input(input);
 const e=await f.input('Like what?');for(let i=0;i<4;i++){const r=await f.input('Like what?');assert.equal(r.text,e.text);assert.equal(r.endCall,false);assert.equal(f.posts.length,0);}
 const sent=await f.input('Yes.');assert.equal(sent.receipt.complete,true);assert.equal(f.posts.length,2);
});

test('every installation step can recover from unknown words without dropping the call or corrupting saved answers',async()=>{
 const f=fixture();
 for(const answer of installation){
  if(f.last()){
   const prior=structuredClone(f.last().row.fields),field=f.last().row.pending.field;
   let r=await f.input('Hi');assert.equal(r.endCall,false);assert.deepEqual(r.row.fields,prior);
   r=await f.input('Hi');assert.equal(r.reason,'recovery_offered');assert.equal(r.endCall,false);assert.deepEqual(r.row.fields,prior);
   r=await f.input('Try again');assert.equal(r.reason,'recovery_resumed');assert.equal(r.row.pending.field,field);assert.deepEqual(r.row.fields,prior);assert.equal(f.posts.length,0);
  }
  await f.input(answer);
 }
});
test('unknown extra detail never finishes additions or becomes a saved message',async()=>{
 const f=fixture();for(const input of installation.slice(0,-1))await f.input(input);
 await f.input('Yes.');let r=await f.input('Hi');assert.equal(r.row.fields.message,undefined);assert.equal(r.row.additionsDone,undefined);assert.equal(r.endCall,false);
 r=await f.input('Hi');assert.equal(r.reason,'recovery_offered');assert.equal(f.posts.length,0);
});

test('320: garage panel retry accepts a complete short safety question and natural negative', async () => {
  for (const short of [true, false]) {
    const f = fixture();
    const start = await f.input('Well, I need a a a new panel installed in my garage.');
    assert.match(start.text, /panel installation in the garage\. Is anything unsafe right now\?/);
    const help = await f.input('Like what?');
    assert.match(help.text, /sparks.*Is anything unsafe right now\?/);
    await f.input('Maybe.', short ? {questionTransform: () => 'Is anything unsafe right now?'} : {});
    const retry = await f.input('Maybe.');
    assert.doesNotMatch(retry.text, /kept|saved|submitted|details/i);
    assert.equal(retry.reason, 'recovery_offered');
    assert.equal((await f.input('Try again.')).text, 'Is anything unsafe right now?');
    const answer = await f.input('No. No. There’s not.');
    assert.equal(answer.row.fields.safetyConcern, 'none');
    assert.equal(answer.row.pending.field, 'name');
    assert.equal(answer.endCall, false);
    assert.equal(f.posts.length, 0);
  }
});

test('safety clarification still protects against mismatches and explicit hazards', async () => {
  for (const hazard of ['No, but I see sparks.', 'There are exposed live wires.']) {
    const f = fixture();
    await f.input('I need a panel installed.');
    await f.input('Like what?');
    assert.equal((await f.input(hazard)).reason, 'safety_stop');
  }
  const f = fixture();
  await f.input('I need a panel installed.');
  await assert.rejects(f.input('No.', {questionTransform: () => 'Is anything safe right now?'}), /controlled_answer_question_mismatch/);
});

async function fragmented(f, parts, {split=false, change, question, extra=[]}={}) {
  const at = Date.now() + 50;
  const speech = (role,status,turn,offset) => ({type:'speech-update',role,status,turn,timestamp:at+offset});
  const events = [speech('assistant','stopped',2,0),speech('user','started',1,100),
    ...parts.map((transcript,i)=>({type:'transcript',role:'user',transcriptType:'final',transcript,timestamp:at+1200+i*1100})),
    speech('user','stopped',1,2100),...extra.map(e=>({...e,timestamp:at+1600}))];
  for (const event of events) await f.observe(event);
  const messages = [{role:'assistant',content:question || f.last().text},
    ...(split ? parts : [change || parts.join(' ')]).map(content=>({role:'user',content}))];
  return runtime.run({prisma:f.stub.db,authenticated:true,body:{call:f.call,messages},readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
}

const panelParts = ['Well, I I wanna put an electrical panel in and maybe a few outlets','around the workbench.'];
test('321: two finals in one speaking turn match combined and separate history, including late final after stop', async () => {
  for (const split of [true,false]) {
    const f=fixture();
    await f.input('Hi. I need help with my garage.');
    assert.equal(f.last().row.pending.field,'requestType');
    const answer=await fragmented(f,panelParts,{split});
    assert.equal(answer.row.fields.requestType,'installation');
    assert.equal(answer.row.fields.jobDetails,panelParts.join(' '));
    assert.equal(answer.row.pending.field,'safetyConcern');
    assert.match(answer.text,/panel installation.*unsafe/);
    assert.equal(answer.endCall,false);
    assert.equal(f.posts.length,0);
  }
});

test('a partial match, interruption, or new turn cannot corroborate an aggregate', async()=>{
  for(const options of [{change:panelParts[0]+' somewhere else.'},{extra:[{type:'user-interrupted'}]},
    {extra:[{type:'speech-update',role:'user',status:'started',turn:2}]},
    {extra:[{type:'speech-update',role:'assistant',status:'started',turn:3}]}]){
    const f=fixture();
    await assert.rejects(fragmented(f,panelParts,{...options,question:'What work would you like done?'}),/controlled_final_transcript_pending/);
    assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);
    assert.equal(f.posts.length,0);
  }
});

test('fragmented yes never authorizes notification dispatch',async()=>{
  const f=fixture();
  for(const text of installation) await f.input(text);
  const revision=f.last().row.revision;
  await assert.rejects(fragmented(f,['Yes,','please.']),/controlled_final_transcript_pending/);
  assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.revision,revision);
  assert.equal(f.posts.length,0);
});

test('joining is unavailable for safety decisions and callback approval', async () => {
  for (const [index,parts] of [[1,['No,','no danger.']], [5,['Yes,','please.']]]) {
    const f=fixture();
    for (const text of installation.slice(0,index)) await f.input(text);
    const before=structuredClone(f.last().row);
    await assert.rejects(fragmented(f,parts),/controlled_final_transcript_pending/);
    assert.deepEqual(f.stub.rows.get(runtime.keyFor(f.call.id)).data,before);
    assert.equal(f.posts.length,0);
  }
});

test('a fresh complete permission question with the connection acknowledgement can advance', async () => {
  const f=fixture();
  for (const text of installation) await f.input(text);
  let prompt;
  await assert.rejects(f.input('Can you hear me?',{observed:false}), error => {
    prompt=runtime.rejectionEvidence(error).rejection.recoveryText;
    return prompt==="I'm here. "+f.last().text;
  });
  assert.equal(f.posts.length,0);
  const result=await f.input('Yes, please.',{questionTransform:()=>prompt,speechTransform:()=>prompt});
  assert.equal(result.receipt.complete,true);
  assert.equal(f.posts.length,2);
});

const panelRequest = 'I need a new electrical panel installed in my garage.';
const panelPrefix = "I'm here. Got it. A panel installation in the garage.";
async function clippedSafety({answer='No.',progress=true,change=()=>{},extra=[],interrupted=false}={}) {
  const f=fixture();
  const first=await f.input(panelRequest);
  const expected="I'm here. "+first.text;
  await assert.rejects(f.input('Hello?'),/controlled_final_transcript_pending/);
  const base=Date.now()+100;
  const q={role:'assistant',content:panelPrefix,time:base,endTime:base+300};
  const user={role:'user',content:answer,time:base+1000,endTime:base+1200};
  const messages=[...f.rows,q,user];
  const events=[
    {type:'assistant.speechStarted',source:'model',turn:4,text:expected,timestamp:base+100,
     ...(progress?{timing:{type:'word-progress',wordsSpoken:15,totalWords:15}}:{})},
    {type:'speech-update',role:'assistant',status:'stopped',turn:4,timestamp:base+800},
    {type:'speech-update',role:'user',status:'started',turn:3,timestamp:base+950},
    {type:'transcript',role:'user',transcriptType:'final',transcript:answer,timestamp:base+1100},
    {type:'conversation-update',messages:structuredClone(messages),timestamp:base+1210},
    ...extra.map(p=>({...p,timestamp:base+500})),
  ];
  if(interrupted)events.push({type:'user-interrupted',timestamp:base+450});
  change(events,messages,expected);
  for(const event of events)await f.observe(event);
  const run=(waitMs=0)=>runtime.run({prisma:f.stub.db,authenticated:true,body:{call:f.call,messages},readContext:f.readContext,env:f.env,send:f.sender,waitMs});
  const state=()=>f.stub.rows.get(runtime.keyFor(f.call.id)).data;
  const complete=async()=>{const full=structuredClone(messages);full.at(-2).content=expected;full.at(-2).endTime=base+760;
    await f.observe({type:'conversation-update',messages:full,timestamp:base+1250});};
  return {f,run,state,complete,expected,base};
}

test('326: scoped full speech progress and matching stop reconcile a clipped connection reply only once',async()=>{
  const {f,run,state}=await clippedSafety({change(events){events.reverse();}});
  const result=await run();
  assert.equal(state().fields.safetyConcern,'none');
  assert.equal(state().pending.field,'name');
  assert.equal(state().audit.at(-1).decision.questionEvidence,'speech_progress');
  assert.equal(result.message.artifact.messages.at(-2).content,panelPrefix);
  assert.equal(result.endCall,false);assert.equal(result.shouldSend,false);
  assert.equal((await run()).duplicate,true);
  assert.equal(state().revision,2);assert.equal(f.posts.length,0);
});

test('326: timed conversation update may arrive after the clipped request, before the bounded recheck',async()=>{
  const {run,complete,state}=await clippedSafety({progress:false});
  const pending=run(500);
  await new Promise(resolve=>setTimeout(resolve,30));
  await complete();
  assert.equal((await pending).row.pending.field,'name');
  assert.equal(state().audit.at(-1).decision.questionEvidence,'conversation_update');
});

test('326: failed, conflicting, stale or incomplete speech evidence cannot clear a safety check',async t=>{
  for(const [name,options] of Object.entries({
    'text only with a stop':{progress:false},
    'partial playback':{change:e=>{e[0].timing.wordsSpoken=8;}},
    'zero sentinel':{change:e=>{e[0].timing.wordsSpoken=e[0].timing.totalWords=0;}},
    'force say':{change:e=>{e[0].source='force-say';}},
    'missing stop':{change:e=>e.splice(1,1)},
    'other turn':{change:e=>{e[1].turn=3;}},
    'changed words':{change:e=>{e[0].text=e[0].text.replace('unsafe','safe');}},
    'crossed speech':{change:e=>{e[1].timestamp=e[2].timestamp+100;}},
    'no evidence for this turn':{change:e=>{e[0].timestamp-=200;e[1].timestamp-=900;}},
    'caller interruption':{interrupted:true},
    'provider failure':{extra:[{type:'provider.failed'}]},
    'another final':{extra:[{type:'transcript',role:'user',transcriptType:'final',transcript:'Maybe.'}]},
    'different question':{change:(e,h)=>{h.at(-2).content='Is the panel already installed?';}},
    'ambiguous answer':{answer:'Maybe.'},
    'different conversation':{change:e=>{e[4].messages[0].message='I need an outlet.';}},
    'same words from an earlier answer':{change:e=>{e[4].messages.at(-1).time-=30;}},
    'missing timestamps':{change:e=>{e[4].messages.at(-2).time=null;}},
  })) await t.test(name,async()=>{
    const {run,state,f}=await clippedSafety(options),before=structuredClone(state());
    await assert.rejects(run(),/controlled_answer_question_mismatch/);
    assert.deepEqual(state(),before);assert.equal(f.posts.length,0);
  });
});

test('326: conflicting speech overrides a seemingly complete transcript and a hazard still stops intake',async()=>{
  const blocked=await clippedSafety({interrupted:true});
  await blocked.complete();
  await assert.rejects(blocked.run(),/controlled_answer_question_mismatch/);
  const hazard=await clippedSafety({answer:'Yes.'});
  assert.equal((await hazard.run()).reason,'safety_stop');
  assert.equal(hazard.state().fields.safetyConcern,'reported_hazard');
  assert.equal(hazard.f.posts.length,0);
});

test('a richer transcript can resolve a clipped name question but never grant callback, pricing or SMS authority',async()=>{
  for(const [field,inputs,answer] of [
    ['name',installation.slice(0,2),'Synthetic Caller'],
    ['callbackNumber',installation.slice(0,5),'Yes.'],
    ['pricingApproval',['I need a ceiling fan repaired.','No.'],'Yes.'],
    ['permission',installation,'Yes, please.']
  ]){
    const f=fixture();for(const input of inputs)await f.input(input);
    assert.equal(f.last().row.pending.field,field);
    const body=await f.prepare(answer,{after:f.rows.at(-1).endTime});
    body.messages.at(-2).message=body.messages.at(-2).message.split(' ').slice(0,3).join(' ');
    const attempt=runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
    if(field==='name')assert.equal((await attempt).row.fields.name,answer);
    else await assert.rejects(attempt,/controlled_answer_question_mismatch/);
    assert.equal(f.posts.length,0);
  }
});
