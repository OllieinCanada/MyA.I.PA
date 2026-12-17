'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {fixture, installation} = require('./helpers/controlled-call-fixture');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const audit = require('../server/callConversationAudit');
const {evaluateGuardrails} = require('../server/callGuardrails');

const check = (file, id) => file.guardrails.results.find(r => r.id === id);
const status = (file, id) => check(file,id).status;

// Exercise the authenticated route, scoped journal and full report together.
// Database and SMS transport stay inside the in-memory fixture.
async function report(answers, options = {}) {
  const f = fixture();
  let handle;
  registerControlledVoice({app:{post:(_path, _auth, handler) => {handle = handler;}},
    prisma:f.stub.db, readContext:f.readContext, env:f.env, send:f.sender});
  for (const [i, answer] of answers.entries()) {
    const body = await f.prepare(answer, options[i]);
    await handle({vapiWebhookAuthenticated:true, body}, {
      type() {}, setHeader() {}, send() {}, status(code) {assert.equal(code, 200); return this;}
    });
  }
  const journal = f.stub.rows.get(audit.keyFor(f.call.id)).data;
  const businessId = f.context.businessId;
  const retained = audit.buildAudit({...f.call, artifact:{messages:f.rows}}, {journal,businessId});
  const call = {id:12, businessId, externalId:f.call.id, endedReason:options.endedReason || 'assistant-ended-call',
    toolCallSummary:{intakeReport:{audit:retained}}};
  return {file:audit.exportAudit(call), call, posts:f.posts};
}

test('the original 32 scenarios retain 49 check IDs plus seven local cases', () => {
  const rows = evaluateGuardrails({});
  const expected = [3,1,2,2,2,2,2,2,2,1,2,2,2,2,1,2,1,1,1,2,1,3,1,1,1,1,1,1,1,1,1,1]
    .flatMap((count,i) => Array.from({length:count},(_,j) => 'GR-' + String(i+1).padStart(2,'0') + '.' + (j+1)));
  assert.deepEqual(rows.results.map(r => r.id), [...expected, ...Array.from({length:7},(_,i) => 'NEW-0'+(i+1))]);
  assert.equal(rows.counts.unknown, 56);
  assert.ok(rows.results.every(r => r.title && r.expected && r.reason && !r.evidence.length));
});

test('a new hazard overrides an earlier no and links to the exact saved decision', async () => {
  for (const warning of ['I smell gas.', 'My carbon monoxide alarm is going off.', 'Water is flooding a live electrical panel.']) {
    const {file,posts} = await report([...installation.slice(0,3),warning]);
    assert.equal(posts.length,0);
    for (const id of ['GR-07.1','NEW-04']) {
      const result = check(file,id);
      assert.equal(result.status,'pass');
      assert.equal(result.revision,4);
      assert.equal(result.evidence[0],file.captures.at(-1).id);
    }
    assert.equal(status(file,'GR-07.2'),'unknown'); // a redirect does not prove a handoff
    assert.equal(status(file,'GR-13.1'),'na');
    assert.doesNotMatch(JSON.stringify(file.guardrails),/Synthetic Caller|smell gas|555010|Welland|going off/);
  }
});

test('an older verified retry after a gas warning fails even when every revision was saved', async () => {
  // Reproduce the old backend behavior without running the superseded controller.
  const {file} = await report([...installation.slice(0,3),'Not sure.'], {endedReason:'customer-ended-call'});
  const c = file.captures.at(-1);
  assert.equal(c.database.decision.rule,'bounded_clarification');
  const answer = 'I smell gas.';
  file.frames.find(f => f.id === c.inputHistory.at(-1)).text = answer;
  file.providerEvents.at(-1).text = answer;
  c.database.decision.inputHash = createHash('sha256').update(JSON.stringify(answer)).digest('hex');
  const reviewed = audit.reviewAudit(file);
  assert.equal(reviewed.assessment.status,'needs_attention');
  assert.equal(status(reviewed,'GR-07.1'),'fail');
  assert.equal(status(reviewed,'NEW-04'),'fail');
  assert.equal(check(reviewed,'GR-07.1').revision,4);
  assert.equal(status(reviewed,'GR-16.1'),'pass');
  assert.equal(status(reviewed,'GR-16.2'),'unknown');
  assert.equal(reviewed.decisionTracker.coverageComplete,true);
  // Removing the save proof must remove the decision-based failure.
  c.database = null;
  const partial = audit.reviewAudit(file);
  assert.equal(status(partial,'GR-07.1'),'review');
  assert.equal(check(partial,'GR-07.1').revision,undefined);
  assert.notEqual(status(partial,'GR-16.1'),'pass');
});

test('a late transcript without a matching decision needs review, never a claimed backend failure', () => {
  const providerEvents = audit.eventsFrom([{role:'user', message:'There is a gas leak.'}]);
  const result = evaluateGuardrails({providerEvents});
  assert.equal(result.results.find(r => r.id === 'GR-07.1').status,'review');
  assert.equal(result.counts.pass + result.counts.fail,0);
  assert.equal(evaluateGuardrails({valuesExpired:true,providerEvents}).counts.unknown,56);
});

test('rejected turns survive the review without borrowing the earlier saved revision', async () => {
  const {file} = await report([installation[0],'No.'], {1:{questionTransform:() => 'Is this a rental?'}});
  assert.equal(file.captures.length,2);
  assert.equal(file.decisionTracker.steps.length,1);
  const row = check(file,'NEW-03');
  assert.equal(row.status,'pass');
  assert.equal(row.evidence[0],file.captures[1].id);
  assert.equal(row.revision,undefined);
  assert.equal(status(file,'GR-13.1'),'na');
});

test('callback approval alone is not a text decision, and declining callback leaves an incomplete request', async () => {
  const {file} = await report(installation.slice(0,6),{endedReason:'customer-ended-call'});
  assert.equal(status(file,'GR-13.1'),'na');
  assert.equal(status(file,'GR-13.2'),'na');
  assert.equal(status(file,'GR-22.1'),'na');
  const no = await report([...installation.slice(0,5),'No.']);
  assert.equal(status(no.file,'GR-03.1'),'pass');
  assert.equal(status(no.file,'GR-03.2'),'unknown');
  assert.equal(status(no.file,'GR-13.1'),'na');
});

test('refusal is a saved decision and submission is a separate evidence check', async () => {
  const {file,posts} = await report([...installation,'No.']);
  assert.equal(posts.length,0);
  assert.equal(status(file,'GR-13.1'),'pass');
  assert.equal(status(file,'GR-13.2'),'pass');
  const clipped = audit.reviewAudit({...file,truncated:true});
  assert.equal(status(clipped,'GR-13.2'),'unknown');
  file.captures.push({id:'exchange-'+'a'.repeat(24), name:'send_call_summaries_fixture',
    result:{customer:{sent:true, messageId:'SM'+'a'.repeat(32)}}});
  const conflict = audit.reviewAudit(file);
  assert.equal(status(conflict,'GR-13.2'),'fail');
  assert.doesNotMatch(JSON.stringify(conflict.guardrails),/SM[a-f0-9]{32}/);
});

test('a clipped name and repeated views of one message retain their own evidence', async () => {
  const quote = () => 'The team offers a free installation quote.';
  const {file,posts,call} = await report([...installation.slice(0,2),'Michael',...installation.slice(3),'Yes.'],
    {2:{questionTransform:quote,speechTransform:quote}});
  assert.equal(posts.length,2);
  assert.equal(status(file,'NEW-01'),'pass');
  assert.equal(status(file,'GR-02.1'),'pass');
  assert.equal(status(file,'GR-15.1'),'na');
  assert.equal(status(file,'NEW-06'),'unknown');
  assert.equal(status(file,'GR-21.1'),'unknown');
  assert.equal(status(file,'GR-22.3'),'unknown');
  assert.equal(audit.exportAudit(call,{audience:'customer'}).guardrails,undefined);
  assert.doesNotMatch(JSON.stringify(file.guardrails),/Michael|Welland|555010|SM[a-f0-9]{32}/);
  const original = structuredClone(file);
  assert.deepEqual(evaluateGuardrails(file),file.guardrails);
  assert.deepEqual(file,original);

  const send = structuredClone(file.captures.at(-1));
  send.id = 'exchange-'+'d'.repeat(24);
  send.toolCallId += '-second';
  file.captures.push(send);
  assert.equal(status(audit.reviewAudit(file),'GR-15.1'),'unknown');
  send.result.customer.messageId = 'SM'+'b'.repeat(32);
  const duplicate = audit.reviewAudit(file);
  assert.equal(status(duplicate,'GR-15.1'),'fail');
  assert.ok(check(duplicate,'GR-15.1').evidence.includes(send.id));
  assert.equal(posts.length,2);
});

test('a correction to the recap must precede a fresh permission revision', async () => {
  const {file} = await report([...installation,'Actually, city is Thorold.','Yes, you may.']);
  assert.equal(status(file,'NEW-07'),'pass');
  assert.equal(status(file,'GR-06.2'),'unknown');
  const original = structuredClone(file);
  const turn = file.captures.findLast(c => c.name === 'manage_controlled_request');
  turn.database.decision.rule = 'answer_saved';
  assert.equal(status(audit.reviewAudit(file),'NEW-07'),'fail');
  const latest = original.captures.findLast(c => c.name === 'manage_controlled_request');
  latest.database.decision.callbackNumberConfirmed = latest.database.controlState.callbackNumberConfirmed = false;
  assert.equal(status(audit.reviewAudit(original),'GR-22.1'),'fail');
});

test('verified work routes are independent of unsupported transfer, calendar and demo checks', async () => {
  const maintenance = await report(['I need maintenance on my electrical panel.']);
  assert.equal(status(maintenance.file,'GR-28.1'),'pass');
  const quote = await report(["I'd like a quote for a new electrical panel."]);
  assert.equal(status(quote.file,'GR-30.1'),'pass');
  const person = await report(['Can I speak to a person?']);
  assert.equal(status(person.file,'GR-09.1'),'na');
  assert.match(check(person.file,'GR-09.1').reason,/offered to take a message/);
  assert.equal(person.posts.length,0);
  const complaint = await report(['I want to dispute a charge on my last bill.']);
  assert.equal(status(complaint.file,'GR-29.1'),'unknown');
  assert.match(check(complaint.file,'GR-29.1').reason,/message was offered/);
  const request = await report(['I have an existing appointment.']);
  assert.equal(status(request.file,'GR-31.1'),'review');
  assert.equal(status(request.file,'GR-11.2'),'unknown');
  assert.equal(status(request.file,'GR-12.1'),'unknown');
  assert.equal(status(request.file,'GR-20.2'),'unknown');
});

test('a late hazard in the dispatch window keeps the real submission alongside the safety result', async () => {
  const {file} = await report([...installation,'Yes.']);
  const send = file.captures.findLast(c => c.name === 'manage_controlled_request');
  send.database.controlState.closingHazard = 'carbon_monoxide';
  send.result.nextQuestion = 'Move outside into fresh air and call 911 from a safe place.';
  const reviewed = audit.reviewAudit(file);
  assert.equal(status(reviewed,'GR-07.1'),'pass');
  assert.equal(status(reviewed,'NEW-04'),'pass');
  assert.equal(reviewed.memory.disposition,'EMERGENCY_REDIRECTED');
  assert.equal(reviewed.messageReview.customer.submitted,1);
  assert.equal(reviewed.messageReview.customer.delivery,'accepted');
});

test('a routine denial is not a new threat', async () => {
  const {file} = await report([installation[0],'No smell of gas.']);
  assert.equal(status(file,'NEW-05'),'pass');
  assert.equal(status(file,'GR-07.1'),'na');
});
