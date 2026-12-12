'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { allowedAsset, projectEntries, callLogConfirmationEvidence: inspect } = require('../scripts/call-log-confirmation-evidence');
const callLogConfirmationEvidence = (call, options = {}) => inspect(call, {
  lookup: async () => [{ address: '93.184.216.34', family: 4 }], ...options });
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
test('unavailable assets, unsafe URLs, redirects and failures remain unknown, never proof of absence', async () => {
  for (const url of ['http://storage.vapi.ai/log', 'https://127.0.0.1/log', 'https://[::1]/log',
    'https://storage.vapi.ai/log#fragment', 'https://u:p@storage.vapi.ai/log', 'https://storage.vapi.ai:444/log']) {
    assert.equal(allowedAsset(url), false);
    const p = await callLogConfirmationEvidence({ ...call, artifact: { logUrl: url } }, {
      fetchImpl: () => { throw Error('Must not fetch'); } });
    assert.equal(p.status, 'log_asset_url_not_allowed');
  }
  assert.equal((await callLogConfirmationEvidence(call)).status, 'log_asset_unavailable');
  const p = await callLogConfirmationEvidence({ ...call, artifact: { logUrl: asset } }, {
    fetchImpl: () => { throw Error('SECRET_URL_FAILURE'); } });
  assert.deepEqual(p, { status: 'log_asset_read_unavailable', assetHost: 'storage.vapi.ai', snapshots: [] });
});
test('provider storage host can vary, while private DNS is refused and only hostname metadata is returned', async () => {
  let reads = 0;
  const c = { ...call, artifact: { presignedLogUrl: 'https://provider-storage.example/call.log?signature=SECRET' } };
  const p = await callLogConfirmationEvidence(c, { fetchImpl: async () => {
    reads++; return response(Buffer.from(JSON.stringify({ message: envelope() })));
  } });
  assert.equal(p.status, 'snapshots_found'); assert.equal(reads, 1);
  assert.equal(p.assetHost, 'provider-storage.example'); assert.equal(JSON.stringify(p).includes('SECRET'), false);
  const blocked = await callLogConfirmationEvidence(c, {
    lookup: async () => [{ address: '169.254.169.254', family: 4 }],
    fetchImpl: async () => { throw Error('Must not fetch'); } });
  assert.equal(blocked.status, 'log_asset_network_unavailable');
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
test('linked custom-controller diagnostics retain error codes and request shape without words, credentials or authority claims', () => {
  const request={model:'myaipa-controlled-v1',call:{...call,assistantId:undefined},phoneNumber:{id:'p',secret:'SECRET_PHONE'},customer:{number:'SECRET_NUMBER'},
    messages:[{role:'system',content:'SECRET_SYSTEM'},{role:'user',content:'SECRET_CALLER_WORDS'}],headers:{authorization:'SECRET_HEADER'}};
  const error={status:409,data:JSON.stringify({error:{code:'controlled_final_transcript_pending',message:'SECRET_DETAIL'}})};
  const p=projectEntries([{request,response:error},{headers:{code:'controlled_secret_header'},assistant:{code:'controlled_secret_prompt'}},
    {model:'myaipa-controlled-v1',call:{...call,id:'foreign'},messages:[]}],call);
  assert.deepEqual(p.controllerErrors,[{source:'linked_provider_log',code:'controlled_final_transcript_pending',httpStatus:409,backendReceiptProven:false}]);
  assert.equal(p.controllerRequests.length,1);assert.equal(p.controllerRequests[0].assistantIdPresent,false);
  assert.equal(p.controllerRequests[0].phoneNumberIdMatches,true);assert.equal(p.controllerRequests[0].lastRole,'user');
  assert.equal(p.controllerRequests[0].timestampKind,'absent');assert.equal(p.backendReceiptProven,false);
  assert.ok(!JSON.stringify(p).includes('SECRET'));assert.ok(!JSON.stringify(p).includes('+1555'));
  assert.equal(projectEntries([{code:'UNRECOGNIZED_SECRET',message:'controlled_caller_utterance'}],call).controllerErrors.length,0);
});
