'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { allowedAsset, projectEntries, callLogConfirmationEvidence } = require('../scripts/call-log-confirmation-evidence');
const call = { id: 'synthetic-call', assistantId: 'a', phoneNumberId: 'p', customer: { number: '+15555551234' } };
const tool = { id: 'synthetic-tool', name: 'send_call_summaries_auto_2026_abcdef12_v1' };
const envelope = () => ({ type: 'tool-calls', timestamp: 123, call,
  toolCallList: [tool], artifact: { messages: [
    { role: 'system', message: 'SECRET_SYSTEM' },
    { role: 'bot', message: 'May I text the team and your confirmation?' },
    { role: 'user', message: 'Yes.' }, { role: 'bot', message: '1 moment.' },
  ] }, headers: { authorization: 'SECRET_HEADER' } });
const asset = 'https://storage.vapi.ai/synthetic.jsonl.gz?signature=SECRET_URL';
function response(body, headers = {}) {
  return { ok: true, body: (async function* () { yield body; })(), headers: { get: k => headers[k] || null } };
}
test('finds exact request envelopes in nested/JSON bodies, preserves decision-time order, deduplicates and drops secrets', () => {
  const p = projectEntries([{ attributes: { requestBody: JSON.stringify({ message: envelope() }) } }, envelope()], call);
  assert.equal(p.status, 'snapshots_found'); assert.equal(p.snapshots.length, 1);
  assert.deepEqual(p.snapshots[0].conversation.turns.map(t => t.content), [
    'May I text the team and your confirmation?', 'Yes.', '1 moment.' ]);
  assert.equal(p.snapshots[0].callerMatchesFinalCall, true);
  assert.equal(p.backendReceiptProven, false);
  assert.equal(JSON.stringify(p).includes('SECRET'), false);
  assert.equal(JSON.stringify(p).includes('+1555'), false);
});
test('foreign call, assistant, number identity and unrelated tools cannot become snapshots', () => {
  for (const key of ['id','assistantId','phoneNumberId']) {
    const e = envelope(); e.call = { ...call, [key]: 'foreign' };
    assert.equal(projectEntries([e], call).snapshots.length, 0);
  }
  const e = envelope(); e.toolCallList = [{ id: 'other', name: 'unrelated' }];
  assert.equal(projectEntries([e], call).snapshots.length, 0);
});
test('missing or different decision-time caller stays explicit without exporting it', () => {
  const e = envelope(); e.call = { ...call, customer: {} };
  let s = projectEntries([e], call).snapshots[0];
  assert.equal(s.callerNumberPresent, false); assert.equal(s.callerMatchesFinalCall, false);
  e.call.customer.number = '+15555559999'; s = projectEntries([e], call).snapshots[0];
  assert.equal(s.callerNumberPresent, true); assert.equal(s.callerMatchesFinalCall, false);
});
test('asset GET has no credentials, no redirect following, and supports gzip JSONL', async () => {
  let reads = 0;
  const p = await callLogConfirmationEvidence({ ...call, artifact: { presignedLogUrl: asset } }, {
    fetchImpl: async (url, init) => {
      reads++; assert.equal(url, asset); assert.equal(init.method, 'GET');
      assert.equal(init.headers, undefined); assert.equal(init.redirect, 'error');
      return response(zlib.gzipSync(Buffer.from(JSON.stringify({ message: envelope() }) + '\ninvalid\n')));
    } });
  assert.equal(reads, 1); assert.equal(p.status, 'snapshots_found'); assert.equal(p.malformedLines, 1);
  assert.equal(JSON.stringify(p).includes('SECRET'), false);
});
test('unavailable assets, blocked hosts, redirects and failures remain unknown, never proof of absence', async () => {
  for (const url of ['http://storage.vapi.ai/log', 'https://127.0.0.1/log', 'https://api.vapi.ai/log',
    'https://storage.vapi.ai.evil.example/log', 'https://u:p@storage.vapi.ai/log', 'https://storage.vapi.ai:444/log']) {
    assert.equal(allowedAsset(url), false);
    const p = await callLogConfirmationEvidence({ ...call, artifact: { logUrl: url } }, {
      fetchImpl: () => { throw Error('Must not fetch'); } });
    assert.equal(p.status, 'log_asset_host_not_allowed');
  }
  assert.equal((await callLogConfirmationEvidence(call)).status, 'log_asset_unavailable');
  const p = await callLogConfirmationEvidence({ ...call, artifact: { logUrl: asset } }, {
    fetchImpl: () => { throw Error('SECRET_URL_FAILURE'); } });
  assert.deepEqual(p, { status: 'log_asset_read_unavailable', snapshots: [] });
});
test('bounded input, decompression, traversal and snapshot counts report limits', async () => {
  for (const r of [response(Buffer.from(''), { 'content-length': String(21 * 1024 * 1024) }),
    response(zlib.gzipSync(Buffer.alloc(21 * 1024 * 1024)))]) {
    assert.equal((await callLogConfirmationEvidence({ ...call, artifact: { logUrl: asset } }, {
      fetchImpl: async () => r })).status, 'log_asset_read_unavailable');
  }
  let nested = envelope(); for (let i = 0; i < 20; i++) nested = { nested };
  assert.equal(projectEntries([nested], call).traversalLimited, true);
  const entries = Array.from({ length: 14 }, (_, i) => ({ ...envelope(), timestamp: i }));
  const p = projectEntries(entries, call);
  assert.equal(p.snapshots.length, 12); assert.equal(p.traversalLimited, true);
});
