'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { allowedAsset, publicAssetTarget, readPinnedAsset, assetUrlMetadata } = require('../scripts/public-provider-asset');
const publicAddress = { address: '93.184.216.34', family: 4 };
test('unreadable URL diagnostics retain shape and hostname without credentials, paths or signatures', () => {
  const p = assetUrlMetadata('http://SECRET_USER:SECRET_PASSWORD@provider.example:444/SECRET_PATH?token=SECRET_QUERY#SECRET_FRAGMENT');
  assert.deepEqual(p, { urlValid: true, protocol: 'http:', hostname: 'provider.example',
    credentialsPresent: true, customPortPresent: true, fragmentPresent: true });
  assert.equal(JSON.stringify(p).includes('SECRET'), false);
  assert.deepEqual(assetUrlMetadata('invalid'), { urlValid: false });
});
test('exact-call provider URL accepts different public storage hosts without permitting local targets', async () => {
  for (const host of ['storage.vapi.ai', 'custom-storage.example', 's3.us-west-2.amazonaws.com']) {
    const t = await publicAssetTarget('https://' + host + '/log?signature=synthetic', {
      lookup: async (h, options) => { assert.equal(h, host); assert.equal(options.family, 4); return [publicAddress]; } });
    assert.equal(t.url.hostname, host); assert.deepEqual(t.addresses, [publicAddress]);
  }
  for (const url of ['http://example.com/log','https://127.0.0.1/log','https://[::ffff:7f00:1]/log',
    'https://u:p@example.com/log','https://example.com:444/log','https://example.com/log#part']) {
    assert.equal(allowedAsset(url), false);
    await assert.rejects(publicAssetTarget(url));
  }
  for (const host of ['localhost','foo.local','foo.internal']) await assert.rejects(publicAssetTarget('https://' + host));
});
test('DNS failure, mixed public/private results, reserved and non-IPv4 answers cannot be read', async () => {
  for (const rows of [[], [{ address: '10.0.0.1', family: 4 }],
    [publicAddress, { address: '169.254.169.254', family: 4 }],
    [{ address: '::ffff:7f00:1', family: 6 }], [{ address: '192.0.2.1', family: 4 }]]) {
    await assert.rejects(publicAssetTarget('https://provider.example/log', { lookup: async () => rows }));
  }
  await assert.rejects(publicAssetTarget('https://provider.example/log', { lookup: async () => { throw Error('DNS failure'); } }));
});
test('HTTPS GET uses the validated addresses without a second DNS query or credential headers', async () => {
  let lookups = 0, sends = 0;
  const target = await publicAssetTarget('https://provider.example/log?signature=synthetic', {
    lookup: async () => { lookups++; return lookups === 1 ? [publicAddress] : [{ address: '127.0.0.1', family: 4 }]; } });
  const controller = new AbortController();
  const result = await readPinnedAsset(target, { signal: controller.signal }, { requestImpl: (url, options, respond) => {
    assert.equal(url.hostname, 'provider.example'); assert.equal(options.method, 'GET');
    assert.equal(options.agent, false); assert.equal(options.headers, undefined); assert.equal(options.signal, controller.signal);
    options.lookup(url.hostname, {}, (err, address, family) => { assert.equal(err, null); assert.equal(address, publicAddress.address); assert.equal(family, 4); });
    options.lookup(url.hostname, { all: true }, (err, addresses) => { assert.equal(err, null); assert.deepEqual(addresses, [publicAddress]); });
    options.lookup('foreign.example', {}, err => assert.ok(err));
    const req = new EventEmitter(); req.end = () => { sends++; respond({ statusCode: 200, headers: { 'content-length': '12' } }); }; return req;
  } });
  assert.equal(result.ok, true); assert.equal(result.headers.get('Content-Length'), '12');
  assert.equal(lookups, 1); assert.equal(sends, 1);
});
test('redirects are refused and transport failures propagate to the diagnostic unavailable result', async () => {
  const target = { url: new URL('https://provider.example/log'), addresses: [publicAddress] };
  let destroyed = false;
  const r = await readPinnedAsset(target, {}, { requestImpl: (url, options, respond) => {
    const req = new EventEmitter(); req.end = () => respond({ statusCode: 302,
      headers: { location: 'https://127.0.0.1/private' }, destroy: () => { destroyed = true; } }); return req;
  } });
  assert.equal(r.ok, false); assert.equal(destroyed, true);
  await assert.rejects(readPinnedAsset(target, {}, { requestImpl: () => {
    const req = new EventEmitter(); req.end = () => req.emit('error', Error('transport failed')); return req;
  } }));
});
