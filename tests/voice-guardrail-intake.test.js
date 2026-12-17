'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {caller} = require('./helpers/voice-qa-caller');
const {fixture, installation} = require('./helpers/controlled-call-fixture');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const audit = require('../server/callConversationAudit');
const {projectIntakeReport} = require('../server/postCallIntakeReport');
const {evaluate} = require('../scripts/evaluate-call-audit');

test('an unclear address correction cannot authorize the stale recap',async t => {
  const f=caller(t);
  await f.interview();
  const original=f.saved().pending.text;
  await f.reply('No, my address is wrong.');
  assert.equal(f.saved().pending.field,'streetAddress');
  assert.equal(f.saved().disputedFields[0],'streetAddress');
  assert.equal(f.saved().fields.streetAddress,'1 Synthetic Street');
  await f.blocked(await f.prepare('Yes.', {questionTransform:()=>original}),'controlled_answer_question_mismatch');
  assert.equal(f.posts.length,0);
  await f.reply('123 New Road in Thorold.');
  assert.equal(f.saved().fields.city,'Thorold');
  assert.equal(f.saved().fields.streetAddress,'123 New Road');
  assert.equal(f.saved().disputedFields,undefined);
  assert.match(f.saved().pending.text,/123 New Road in Thorold/);
  await f.reply('Yes, you may.');
  assert.equal(f.posts.length,2);
  for(const post of f.posts) {
    assert.match(post.Body,/123 New Road.*Thorold/);
    assert.doesNotMatch(post.Body,/Synthetic Street|Welland/);
  }
});

test('an explicit name correction gets a new readback and fresh permission',async t=>{
  const f=caller(t);
  await f.interview();
  await f.reply('No, my name is Maya.');
  assert.equal(f.saved().fields.name,'Maya');
  assert.match(f.saved().pending.text,/name as Maya/);
  assert.equal(f.saved().pending.field,'permission');
  await f.reply('No.');
  assert.equal(f.posts.length,0);
});

test('a caller requesting a person can leave a message without a false transfer or an early send',async t=>{
  const f=caller(t);
  const offer=await f.reply('Can I speak with a person?');
  assert.equal(offer.reason,'person_requested');
  assert.match(offer.text,/transfer.*leave a message/);
  await f.reply('Yes.');
  assert.equal(f.saved().pending.field,'additionText');
  await f.reply('Please call about my last bill.');
  assert.equal(f.saved().pending.field,'name');
  await f.reply('Jordan.');
  assert.equal(f.saved().pending.field,'callbackNumber');
  await f.reply('Yes.');
  await f.reply('Monday.');
  assert.equal(f.saved().pending.field,'permission');
  assert.equal(f.posts.length,0);
  await f.reply('No.');
  assert.equal(f.posts.length,0);
});

test('a complaint mid-call cannot bypass existing safety and pricing checks',async t=>{
  const f=caller(t);
  await f.interview(0,1);
  await f.reply('I have a complaint about a bill.');
  await f.reply('Yes.');
  await f.reply('I need a new invoice.');
  assert.equal(f.saved().pending.field,'safetyConcern');
  assert.equal(f.saved().fields.requestType,'installation');
  assert.equal(f.posts.length,0);
});

test('work to inspect only does not become repair and pricing quotes do not become orders',async ()=>{
  for (const [input,kind] of [['My tank is leaking. Please inspect it only.','service'],["I'd like a quote for a new electrical panel.",'quote']]) {
    const f=fixture();
    const first=await f.input(input);
    assert.equal(first.row.fields.requestType,kind);
    assert.equal(first.row.fields.jobDetails,input);
    assert.equal(first.row.pending.field,'safetyConcern');
    assert.doesNotMatch((await f.input('No.')).text,/free installation/);
    assert.equal(f.posts.length,0);
  }
});

test('repeating an unclear answer cannot trap the caller in the recovery menu',async t=>{
  const f=caller(t);
  await f.interview(0,2);
  for (const answer of ['Hi','Hi','Maybe','Maybe']) await f.reply(answer);
  assert.equal(f.saved().phase,'closed');
  assert.equal(f.saved().unresolvedField,'name');
  assert.equal(f.saved().fields.requestType,'installation');
  assert.equal(f.posts.length,0);
});

test('a withheld detail preserves the last verified snapshot and creates a private review without sending',async()=>{
  const f=fixture();
  let route;
  registerControlledVoice({app:{post(_path,_auth,r){route=r;}},prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender});
  for(const text of [...installation.slice(0,2),'I prefer not to share my name.']){
    const body=await f.prepare(text);
    await route({vapiWebhookAuthenticated:true,body},{setHeader(){},type(){},send(){},status(n){assert.equal(n,200);return this;}});
  }
  const businessId=f.context.businessId;
  const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
  const evidence=audit.buildAudit({...f.call,artifact:{messages:f.rows}},{businessId,journal});
  const intakeReport={version:1,events:[],audit:evidence};
  const call={id:1,businessId,endedReason:'assistant-ended-call',toolCallSummary:{intakeReport}};
  const file=audit.exportAudit(call);
  assert.equal(file.memory.disposition,'FOLLOW_UP_REQUIRED');
  assert.equal(file.memory.fields.find(x=>x.key==='name').state,'declined');
  assert.equal(file.memory.fields.find(x=>x.key==='requestType').value,'installation');
  assert.equal(file.memory.fields.find(x=>x.key==='safetyConcern').state,'confirmed');
  assert.equal(file.messageReview.customer.submitted,0);
  assert.equal(f.posts.length,0);
  assert.ok(projectIntakeReport(intakeReport,{adminCall:call}).audit.guardrails.needsReview);
  assert.equal(projectIntakeReport(intakeReport).audit.guardrails,undefined);
  for(const key of ['memory','messageReview','guardrails']){
    assert.equal(audit.exportAudit(call,{audience:'customer'})[key],undefined);
    assert.equal(audit.exportAudit({...call,transcriptExpiresAt:'2001-01-01'})[key],undefined);
  }
  const recomputed=evaluate({...file,memory:{revision:99},guardrails:{results:[]},decisionTracker:{steps:[]}});
  assert.equal(recomputed.guardrails.results.length,56);
  assert.equal(recomputed.memory.revision,3);
  assert.equal(f.posts.length,0);
});

for (const [field, value] of [['name','Morgan.'],['city','Thorold.']]) {
  test('a second disputed '+field+' cannot erase a disputed street',async t=>{
    const f=caller(t);
    await f.interview();
    await f.reply('No, my address is wrong.');
    await f.reply('No, my '+field+' is wrong.');
    assert.deepEqual(f.saved().disputedFields,[field,'streetAddress']);
    await f.reply(value);
    assert.equal(f.saved().pending.field,'streetAddress');
    assert.deepEqual(f.saved().disputedFields,['streetAddress']);
    await f.reply('Yes, you may.');
    assert.equal(f.posts.length,0);
    assert.notEqual(f.saved().pending.field,'permission');
  });
}

test('an ambiguous corrected name can be confirmed once and exits the correction step',async t=>{
  const f=caller(t);
  await f.interview();
  await f.reply('No, my name is wrong.');
  await f.reply('All over.');
  assert.match(f.saved().pending.text,/Is your name All over/);
  await f.reply('Yes.');
  assert.equal(f.saved().pending.field,'permission');
  assert.equal(f.saved().disputedFields,undefined);
  assert.equal(f.posts.length,0);
});

test('a disputed time must be replaced before sending',async t=>{
  const f=caller(t);
  await f.interview();
  await f.reply('My callback time is wrong.');
  assert.equal(f.saved().pending.field,'bestCallbackTime');
  assert.equal(f.saved().fields.bestCallbackTime,'After lunch.');
  await f.reply('Monday morning.');
  assert.match(f.saved().pending.text,/Monday morning/);
  assert.equal(f.saved().disputedFields,undefined);
  assert.equal(f.posts.length,0);
});
