'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { operate } = require('../scripts/inspect-exact-call-forensics');
const { conversation, readTwilioMessage, findWindowMessages } = require('../server/callForensics');
const { makeReferences } = require('../server/callRecordVerification');
const id = '11111111-1111-4111-8111-111111111111', sid = 'SM' + 'a'.repeat(32);
const refs = makeReferences(id, 7), tool = 'send_call_summaries_auto_2026_abcdef12_v1';
const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' });
function decrypt(envelope) {
  const e = envelope.encryptedEvidence;
  const key = crypto.privateDecrypt({ key: pair.privateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(e.encryptedKey, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(e.iv, 'base64'));
  d.setAAD(Buffer.from('myaipa-postrelease-evidence:v1')); d.setAuthTag(Buffer.from(e.authTag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(e.ciphertext, 'base64')), d.final()]).toString());
}
function fixture(options = {}) {
  const requests = [], env = { CALL_REF: refs.callRef, BUSINESS_REF: refs.businessRef,
    INSPECTION_PUBLIC_KEY: publicKey, RENDER_DIAGNOSTICS_API_KEY: 'SECRET_CONTROL' };
  const call = { id, assistantId: 'assistant-1', phoneNumberId: 'phone-1', createdAt: '2026-12-03T12:00:00.000Z' };
  const success = { name: tool, toolCallId: 'first', owner: { sent: true, attempted: true, messageId: sid, status: 'queued' } };
  const fetchImpl = async (url, init) => {
    requests.push({ url, method: init.method }); const u = new URL(url);
    // An unexpected network surface or a send/mutation must fail this test.
    assert.equal(init.redirect, 'error');
    assert.ok(init.method === 'GET' || url === 'https://api.myaipa.ca/api/admin/login' && init.method === 'POST');
    let data;
    if (u.origin === 'https://api.render.com' && u.pathname.endsWith('/env-vars')) data = [
      ['ADMIN_PASSWORD','SECRET_ADMIN'],['VAPI_API_KEY','SECRET_VAPI'],['TWILIO_ACCOUNT_SID','AC' + 'c'.repeat(32)],
      ['TWILIO_AUTH_TOKEN','SECRET_TWILIO'],['UNRELATED_SECRET','SECRET_UNRELATED']].map(([key,value]) => ({ envVar: { key,value } }));
    else if (u.origin === 'https://api.render.com') data = { id: 'srv-d92503a8qa3s73crdpog', ownerId: options.wrongWorkspace ? 'wrong' : 'tea-d9247q1o3t8c73avjscg', branch: 'main', repo: 'https://github.com/OllieinCanada/MyA.I.PA' };
    else if (u.pathname === '/api/admin/login') data = { ok: true };
    else if (u.origin === 'https://api.vapi.ai' && u.pathname === '/call') data = [call];
    else if (u.origin === 'https://api.vapi.ai' && u.pathname === '/call/' + id) data = { ...call, transcript: 'Caller: Install two fixtures. Assistant: May I send your confirmation?',
      artifact: { presignedLogUrl: options.logs ? 'https://storage.vapi.ai/synthetic.jsonl?signature=SECRET_URL' : undefined,
      messages: [{ role: 'system', message: 'SECRET_SYSTEM' }, { role: 'bot', toolCalls: [{ id: 'second', function: { name: tool,
        arguments: JSON.stringify({ jobDetails: 'Install two fixtures', headers: 'SECRET_ARGUMENT' }) } }] },
      { role: 'tool', toolCallId: 'second', message: JSON.stringify({ errorCode: 'notification_conversation_required', actionAttempted: false, headers: 'SECRET_RESULT', requestCapture: { state: 'unconfirmed', errorCode: 'notification_request_store_unavailable', token: 'SECRET_CAPTURE' } }) },
      { role: 'user', message: 'Yes, please.' }] }, assistant: { environmentVariables: 'SECRET_CONFIG' } };
    else if (u.pathname === '/api/admin/signups') data = { signups: [{ businessId: options.wrongBusiness ? 8 : 7, businessName: 'Synthetic Electric', vapiAssistantId: call.assistantId, vapiPhoneNumberId: call.phoneNumberId }] };
    else if (u.pathname === '/api/admin/calls') data = { calls: [{ externalProvider: 'vapi', externalId: id, businessId: 7,
      business: { name: 'Synthetic Electric' }, toolCallSummary: { results: [success] }, caller: { phone: 'SECRET_IGNORED_PHONE' } }] };
    else if (u.pathname === '/api/admin/call-notification-outcomes') data = { complete: true, alerts: [{ callReference: crypto.createHash('sha256').update(id).digest('hex'), recipientRole: 'owner', receiptStatus: 'delivered', deliveryProven: true },
      { callReference: 'foreign', recipientRole: 'owner', body: 'SECRET_FOREIGN' }] };
    else if (u.origin === 'https://storage.vapi.ai') {
      assert.equal(init.headers, undefined);
      const log = JSON.stringify({ message: { type: 'tool-calls', call,
        toolCallList: [{ id: 'second', name: tool }],
        artifact: { messages: [{ role: 'user', message: 'Yes.' }] },
        headers: { authorization: 'SECRET_LOG_HEADER' } } });
      return { ok: true, headers: { get: () => null }, body: (async function* () { yield Buffer.from(log); })() };
    }
    else if (u.origin === 'https://api.twilio.com' && u.pathname.endsWith('/Messages/' + sid + '.json')) {
      if (options.messageUnavailable) throw Error('SECRET_FAILURE');
      data = { sid, status: 'delivered', body: 'Job: Install two fixtures', to: '+15555551234', auth_token: 'SECRET_PROVIDER' };
    } else throw Error('Unexpected read ' + url);
    return { ok: true, headers: { get: () => 'admin_session=SECRET_COOKIE; HttpOnly' }, json: async () => data };
  };
  return { env, fetchImpl, requests, logFetchImpl: fetchImpl,
    logLookup: async () => [{ address: '93.184.216.34', family: 4 }], now: Date.parse('2026-12-03T19:00:00Z') };
}
test('exact-call investigation keeps accepted and later rejected attempts, job, receipts and provider body; ciphertext only', async () => {
  const f = fixture(), envelope = await operate(f), p = decrypt(envelope);
  assert.equal(envelope.schemaVersion, 1); assert.equal(Object.keys(envelope).length, 2);
  assert.equal(p.businessId, 7); assert.equal(p.businessName, 'Synthetic Electric');
  assert.equal(p.savedSummary.results[0].result.owner.messageId, sid);
  assert.equal(p.conversation.tools[1].result.errorCode, 'notification_conversation_required');
  assert.equal(p.conversation.tools[1].result.requestCapture.errorCode, 'notification_request_store_unavailable');
  assert.equal(p.conversation.tools[0].arguments.jobDetails, 'Install two fixtures');
  assert.ok(p.transcript.startsWith('Caller: Install two fixtures.')); assert.equal(p.transcriptTruncated, false);
  assert.equal(p.messages[0].body, 'Job: Install two fixtures'); assert.equal(p.messages[0].status, 'delivered');
  assert.equal(p.receipts.length, 1); assert.equal(p.receipts[0].deliveryProven, true);
  assert.equal(p.messagesSent, 0); assert.equal(p.routingChanged, false);
  assert.equal(JSON.stringify(p).includes('SECRET'), false); assert.equal(JSON.stringify(envelope).includes('Synthetic Electric'), false);
});
test('invalid encryption key fails before any private request', async () => {
  const f = fixture(); f.env.INSPECTION_PUBLIC_KEY = 'bad';
  await assert.rejects(operate(f)); assert.equal(f.requests.length, 0);
});
test('retained-log projection stays encrypted and is fetched only after exact saved identity verification', async () => {
  const f = fixture({ logs: true }), envelope = await operate(f), p = decrypt(envelope);
  assert.equal(p.retainedLogEvidence.status, 'snapshots_found');
  const assetIndex = f.requests.findIndex(r => new URL(r.url).origin === 'https://storage.vapi.ai');
  assert.ok(assetIndex > f.requests.findIndex(r => r.url.includes('/api/admin/calls')));
  assert.equal(JSON.stringify(p).includes('SECRET'), false);
  assert.equal(JSON.stringify(envelope).includes('snapshots_found'), false);
  const wrong = fixture({ logs: true, wrongBusiness: true });
  await assert.rejects(operate(wrong));
  assert.equal(wrong.requests.some(r => new URL(r.url).origin === 'https://storage.vapi.ai'), false);
});
test('foreign workspace stops before credential access', async () => {
  const f = fixture({ wrongWorkspace: true }); await assert.rejects(operate(f)); assert.equal(f.requests.length, 1);
});
test('wrong business proof stops before saved call or receipt reads', async () => {
  const f = fixture({ wrongBusiness: true }); await assert.rejects(operate(f));
  assert.equal(f.requests.some(r => r.url.includes('/api/admin/calls')), false);
  assert.equal(f.requests.some(r => new URL(r.url).origin === 'https://api.twilio.com'), false);
});
test('Twilio read failure is unknown, never a failed or delivered message claim', async () => {
  const p = decrypt(await operate(fixture({ messageUnavailable: true })));
  assert.deepEqual(p.messages, [{ sid, linkage: 'recorded_tool_message_id', status: 'read_unavailable' }]);
});
test('unrelated tools and system prompts are excluded', () => {
  assert.deepEqual(conversation([{ role: 'system', content: 'SECRET' }, { role: 'tool', name: 'other', content: 'SECRET' }]), { turns: [], tools: [], truncated: false });
});
test('malformed message IDs cannot become provider paths', async () => {
  let read = false;
  await assert.rejects(readTwilioMessage('../Messages', { fetchImpl: () => { read = true; } }));
  assert.equal(read, false);
});
test('window lookup filters by exact account, sender, recipient and time without assuming call linkage', async () => {
  const env = { TWILIO_ACCOUNT_SID: 'AC' + 'c'.repeat(32), TWILIO_AUTH_TOKEN: 'synthetic' };
  const from = '+15555550001', to = '+15555550002', start = Date.parse('2026-12-03T12:00:00Z'), end = start + 60000;
  let reads = 0;
  const base = { account_sid: env.TWILIO_ACCOUNT_SID, from, to, date_sent: new Date(start).toISOString() };
  const found = await findWindowMessages({ env, from, recipients: [to,to], start, end, fetchImpl: async (url, init) => {
    assert.equal(init.method, 'GET'); assert.equal(new URL(url).searchParams.get('To'), to); reads++;
    return { ok: true, json: async () => ({ next_page_uri: '/more', messages: [
      { ...base, sid }, { ...base, sid: 'SM' + 'b'.repeat(32), from: '+15555559999' },
      { ...base, sid: 'SM' + 'd'.repeat(32), date_sent: new Date(end + 1).toISOString() },
      { ...base, sid: 'SM' + 'e'.repeat(32), account_sid: 'foreign' },
    ] }) };
  } });
  assert.equal(reads, 1); assert.equal(found.messages.length, 1); assert.equal(found.truncated, true);
  await assert.rejects(findWindowMessages({ env, from, recipients: [to], start, end: start + 26 * 60000 }));
});
