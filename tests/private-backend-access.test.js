'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkPrivateBackendAccess, SERVICE_ID, WORKSPACE_ID } = require('../scripts/check-private-backend-access');
const fakeKey = 'fixture_credential_not_a_real_key';

function fixture(override) {
  const requests = [];
  return { requests, fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return override ? override() : { status: 200, json: async () => ({ id: SERVICE_ID, ownerId: WORKSPACE_ID, ignoredSecret: fakeKey }) };
  } };
}

test('uses exactly one fixed GET; does not read secret variables or mutate anything', async () => {
  const f = fixture();
  const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl });
  assert.equal(r.status, 'verified'); assert.equal(r.serviceVerified, true);
  assert.equal(r.productionWrites, 0); assert.equal(r.messagesSent, 0); assert.equal(r.liveSmsVerified, false);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].url, `https://api.render.com/v1/services/${SERVICE_ID}`);
  const { options } = f.requests[0];
  assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer ' + fakeKey);
  assert.ok(options.signal instanceof AbortSignal);
});

test('private response fields and credential contents never enter the projected report', async () => {
  const f = fixture(() => ({ status: 200, json: async () => ({ id: SERVICE_ID, ownerId: WORKSPACE_ID, name: fakeKey, environmentVariables: [fakeKey], metadata: fakeKey }) }));
  const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl });
  assert.equal(r.status, 'verified'); assert.ok(!JSON.stringify(r).includes(fakeKey));
});

test('missing or header-invalid credentials stop before network access', async () => {
  for (const apiKey of [undefined, '', 'value\nheader']) {
    const f = fixture(); const r = await checkPrivateBackendAccess({ apiKey, fetchImpl: f.fetchImpl });
    assert.equal(r.error, 'protected_secret_missing_or_invalid'); assert.equal(f.requests.length, 0);
  }
});

test('wrong or missing service and workspace identity cannot establish access', async () => {
  for (const data of [{ id: 'other', ownerId: WORKSPACE_ID }, { id: SERVICE_ID, ownerId: 'other' }, { id: SERVICE_ID }, null]) {
    const f = fixture(() => ({ status: 200, json: async () => data }));
    const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl });
    assert.equal(r.error, 'service_or_workspace_mismatch'); assert.equal(r.serviceVerified, false);
    assert.equal(f.requests.length, 1);
  }
});

test('documented service wrapper is accepted without copying extra fields', async () => {
  const f = fixture(() => ({ status: 200, json: async () => ({ service: { id: SERVICE_ID, ownerId: WORKSPACE_ID }, extra: fakeKey }) }));
  const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl });
  assert.equal(r.status, 'verified'); assert.ok(!JSON.stringify(r).includes(fakeKey));
});

test('HTTP rejection never reads an error body and does not retry', async () => {
  for (const status of [301, 401, 403, 404, 429, 500]) {
    const f = fixture(() => ({ status, json: async () => { throw Error('must not read'); } }));
    const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl });
    assert.equal(r.status, 'blocked'); assert.equal(r.reads[0].http, status); assert.equal(f.requests.length, 1);
  }
});

test('transport and response-parse exceptions are sanitized and stop without retry', async () => {
  for (const override of [() => { throw Error(fakeKey); }, () => ({ status: 200, json: async () => { throw Error(fakeKey); } })]) {
    const f = fixture(override); const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl });
    assert.equal(r.status, 'blocked'); assert.equal(f.requests.length, 1); assert.ok(!JSON.stringify(r).includes(fakeKey));
  }
});

test('optional control access probe never consumes a control value or private error body', async () => {
  for (const status of [200, 403, 404, 500]) {
    let calls = 0;
    const f = fixture(() => ++calls === 1
      ? { status: 200, json: async () => ({ id: SERVICE_ID, ownerId: WORKSPACE_ID }) }
      : { status, json: async () => { throw Error('control body must not be read'); } });
    const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl, checkControlAccess: true });
    assert.equal(r.status, 'verified');
    assert.equal(r.notificationControlReadAccess, status === 200 ? 'verified' : status === 403 ? 'denied' : 'unverified');
    assert.equal(f.requests.length, status === 404 ? 3 : 2);
    assert.equal(f.requests[1].url, `https://api.render.com/v1/services/${SERVICE_ID}/env-vars/SMS_AUTOMATIC_NOTIFICATION_ENABLED`);
    assert.ok(!JSON.stringify(r).includes(fakeKey));
  }
});

test('a missing control can still have readable environment access without consuming the collection', async () => {
  let n = 0;
  const f = fixture(() => ++n === 1
    ? { status: 200, json: async () => ({ id: SERVICE_ID, ownerId: WORKSPACE_ID }) }
    : { status: n === 2 ? 404 : 200, json: async () => { throw Error('must not consume environment values'); } });
  const r = await checkPrivateBackendAccess({ apiKey: fakeKey, fetchImpl: f.fetchImpl, checkControlAccess: true });
  assert.equal(r.notificationControlReadAccess, 'unverified');
  assert.equal(r.environmentReadAccess, 'verified');
  assert.equal(f.requests.length, 3);
  assert.equal(f.requests[2].url, `https://api.render.com/v1/services/${SERVICE_ID}/env-vars?limit=1`);
  assert.ok(!JSON.stringify(r).includes(fakeKey));
});
