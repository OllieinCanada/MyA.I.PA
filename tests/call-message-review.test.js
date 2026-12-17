'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, installation} = require('./helpers/controlled-call-fixture');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const {notificationEvidence} = require('../server/callNotificationEvidence');
const audit = require('../server/callConversationAudit');
const {reviewMessages} = require('../server/callMessageReview');

// Use the real handler, scoped journal, saved decisions and audit exporter.
// The fixture replaces the datastore and message transport. No network.
async function replay(inputs, repeat = false) {
  const f = fixture();
  let handler, body;
  registerControlledVoice({app: {post: (_path, _auth, fn) => {handler = fn;}},
    prisma: f.stub.db, readContext: f.readContext, env: f.env, send: f.sender});
  const send = () => handler({vapiWebhookAuthenticated: true, body}, {
    setHeader() {}, type() {}, send() {}, status(code) {assert.equal(code, 200); return this;}
  });
  for (const text of inputs) {
    body = await f.prepare(text);
    await send();
  }
  if (repeat) await send();
  const businessId = f.context.businessId;
  const journal = f.stub.rows.get(audit.keyFor(f.call.id)).data;
  const retained = audit.buildAudit({...f.call, artifact: {messages: f.rows}}, {businessId, journal});
  const file = audit.exportAudit({id: 1, businessId, externalId: f.call.id, toolCallSummary: {intakeReport: {audit: retained}}});
  return {file, posts: f.posts};
}

test('approved turn replay submits one per role and never promotes queued messages to delivery', async () => {
  const {file, posts} = await replay([...installation, 'Yes, you may.'], true);
  assert.equal(posts.length, 2);
  assert.equal(new Set(posts.map(p => p.To)).size, 2);
  const before = structuredClone(file);
  const r = reviewMessages(file);
  assert.deepEqual(file, before);
  assert.deepEqual(file.messageReview, r);
  assert.equal(r.callback, 'confirmed');
  assert.equal(r.permission, 'granted');
  for (const leg of [r.owner, r.customer]) {
    assert.equal(leg.submitted, 1);
    assert.equal(leg.delivery, 'accepted');
    assert.equal(leg.duplicate, false);
    assert.equal(leg.evidence.length, 2); // nested receipt + tool capture
    assert.ok(leg.evidence.every(id => file.captures.some(c => c.id === id)));
  }
  assert.doesNotMatch(JSON.stringify(r), /SM[a-f0-9]{32}|555010|Synthetic Caller/);
});

test('explicit refusal has a verified stop with zero submissions', async () => {
  const {file, posts} = await replay([...installation, 'No.']);
  assert.equal(posts.length, 0);
  const r = reviewMessages(file);
  assert.equal(r.callback, 'confirmed');
  assert.equal(r.permission, 'declined');
  for (const leg of [r.owner, r.customer]) {
    assert.equal(leg.submitted, 0);
    assert.equal(leg.delivery, 'not_submitted');
  }
  // Incomplete evidence about an earlier attempt prevents a no-send claim.
  const unknown = notificationEvidence({results: [{...send, customer: {attempted: true, sent: false, status: 'transport_error'}}]});
  assert.equal(reviewMessages({...file, notifications: unknown}).customer.submitted, null);
  // Stale derived steps must not hide a broken evidence link.
  file.captures.at(-1).database.fields.city = 'Different city';
  assert.notEqual(reviewMessages(file).permission, 'declined');
  assert.equal(reviewMessages(file).customer.submitted, null);
});

test('callback approval and refusal never imply a decision on SMS', async () => {
  const beforeCallback = installation.slice(0, 5);
  const yes = await replay([...beforeCallback, 'Yes, you may.']);
  assert.equal(yes.posts.length, 0);
  assert.equal(reviewMessages(yes.file).callback, 'confirmed');
  assert.equal(reviewMessages(yes.file).permission, 'not_reached');
  const no = await replay([...beforeCallback, 'No.']);
  assert.equal(no.posts.length, 0);
  assert.equal(reviewMessages(no.file).callback, 'declined');
  assert.equal(reviewMessages(no.file).permission, 'not_reached');
  const pending = await replay(installation);
  assert.equal(reviewMessages(pending.file).permission, 'unconfirmed');
});

function result(number) {
  return {attempted: true, sent: true, messageIdSet: true, messageId: 'SM' + String(number).padStart(32, '0'), status: 'queued'};
}
const send = {name: 'send_call_summaries_auto_0100_deadbeef_v1', owner: result(1), customer: result(2)};
const summary = {results: [send], count: 1, countIsExact: true};

test('carrier receipts are independent, replayable and never change a saved decision', () => {
  const file = {notifications: notificationEvidence(summary)};
  assert.equal(reviewMessages(file, summary).customer.delivery, 'accepted');
  file.notifications = notificationEvidence(summary, new Map([
    [send.owner.messageId, {status: 'failed'}], [send.customer.messageId, {status: 'delivered'}]
  ]), true);
  const late = reviewMessages(file, summary);
  assert.equal(late.owner.delivery, 'failed');
  assert.equal(late.customer.delivery, 'delivered');
  assert.equal(late.customer.submitted, 1);
  assert.equal(late.permission, 'unknown');
  assert.deepEqual(reviewMessages(file, summary), late);
  delete file.notifications.customer.receiptStatus;
  assert.equal(reviewMessages(file, summary).customer.delivery, 'accepted');
});

test('different accepted message IDs show a duplicate in the affected role only', () => {
  const repeat = {results: [send, send, {...send, customer: result(3)}]};
  const r = reviewMessages({}, repeat);
  assert.equal(r.owner.submitted, 1);
  assert.equal(r.owner.duplicate, false);
  assert.equal(r.customer.submitted, 2);
  assert.equal(r.customer.duplicate, true);
});

test('missing, partial, expired or transcript-only evidence never proves submission or consent', () => {
  const captures = [{name: send.name, result: send}];
  for (const file of [{}, {permissionObservation: {allowed: true}}, {captures, valuesExpired: true},
    {captures, truncated: true}, {notifications: notificationEvidence(summary)},
    {captures: [{name: send.name, result: {customer: {attempted: true, sent: false, requiresReconciliation: true}}}]},
    {captures: [{name: send.name, result: {customer: {sent: true, messageId: 'invalid'}}}]}]) {
    const r = reviewMessages(file);
    assert.equal(r.permission, 'unknown');
    assert.equal(r.customer.submitted, null);
    assert.equal(r.customer.duplicate, null);
    assert.notEqual(r.customer.delivery, 'delivered');
  }
});

test('a verified pre-execution rejection never erases an earlier uncertain or accepted submission', () => {
  const rejected = {name: send.name, result: {ok: false, complete: false, actionAttempted: false,
    needsClarification: true, errorCode: 'FRESH_SEND_CONFIRMATION_REQUIRED'}};
  const uncertain = {name: send.name, result: {customer: {attempted: true, sent: false, status: 'transport_error'}}};
  assert.equal(reviewMessages({captures: [rejected]}).customer.submitted, 0);
  assert.equal(reviewMessages({captures: [uncertain, rejected]}).customer.submitted, null);
  assert.equal(reviewMessages({captures: [{name: send.name, result: send}, rejected]}).customer.submitted, 1);
});
