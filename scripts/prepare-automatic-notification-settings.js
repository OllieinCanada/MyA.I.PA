'use strict';
const { sealEvidence } = require('./postrelease-evidence-envelope');
const { checkPrivateBackendAccess, SERVICE_ID } = require('./check-private-backend-access');
const NAMES = ['SMS_AUTOMATIC_NOTIFICATION_ENABLED', 'SMS_NOTIFICATION_DISPATCH_ENABLED', 'SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS'];

async function prepare({ apiKey, publicKey, fetchImpl = fetch }) {
  // Validate the encryption destination before contacting any private API.
  sealEvidence({ validation: true }, publicKey);
  const access = await checkPrivateBackendAccess({ apiKey, fetchImpl });
  if (!access.serviceVerified) throw Error('SERVICE_ACCESS_UNVERIFIED');
  const selected = {}, seen = new Set();
  let cursor = '', complete = false;
  for (let page = 0; page < 10; page++) {
    const response = await fetchImpl(`https://api.render.com/v1/services/${SERVICE_ID}/env-vars?limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`, {
      method: 'GET', headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 200) throw Error('SETTINGS_READ_UNAVAILABLE');
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length > 100) throw Error('SETTINGS_RESPONSE_INVALID');
    for (const row of rows) {
      const item = row?.envVar;
      if (typeof item?.key !== 'string' || seen.has(item.key)) throw Error('SETTINGS_RESPONSE_INVALID');
      seen.add(item.key);
      // Do not read credential values. Only these three non-secret controls
      // are selected, and their result is emitted exclusively as ciphertext.
      if (NAMES.includes(item.key)) selected[item.key] = item.value;
    }
    if (rows.length < 100) { complete = true; break; }
    const next = rows.at(-1)?.cursor;
    if (typeof next !== 'string' || !/^[a-zA-Z0-9_-]{1,500}$/.test(next) || next === cursor) throw Error('SETTINGS_PAGINATION_UNVERIFIED');
    cursor = next;
  }
  if (!complete) throw Error('SETTINGS_INVENTORY_INCOMPLETE');
  let ids = [];
  if (selected[NAMES[2]] != null) {
    try { ids = JSON.parse(selected[NAMES[2]]); } catch { throw Error('ALLOWLIST_INVALID'); }
  }
  if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw Error('ALLOWLIST_INVALID');
  for (const name of NAMES.slice(0, 2)) if (selected[name] != null && !['true', 'false'].includes(selected[name])) throw Error('FLAG_INVALID');
  const otherTargetsWouldActivate = selected[NAMES[0]] !== 'true' && ids.some(id => id !== 51);
  const report = {
    mode: 'preparation_only', configuredSettings: selected,
    desiredSettings: { [NAMES[0]]: 'true', [NAMES[1]]: 'true', [NAMES[2]]: JSON.stringify([...new Set([...ids, 51])]) },
    otherTargetsWouldActivate,
    providerCredentialVariablePresent: seen.has('VAPI_API_KEY'),
    adminCredentialVariablePresent: seen.has('ADMIN_PASSWORD'),
    applyAllowed: false, providerWrites: 0, configurationWrites: 0, messagesSent: 0,
    remaining: ['Exact live assistant/tool and signup/gate eligibility inspection', 'Configuration-preserving assistant migration', 'Scoped runtime activation and readback', 'Separately authorized fresh-call delivery verification'],
    qualification: 'Render configured values only; not proof of the running process settings, live account eligibility or SMS readiness.',
  };
  return sealEvidence(report, publicKey);
}
if (require.main === module) prepare({ apiKey: process.env.RENDER_DIAGNOSTICS_API_KEY, publicKey: process.env.INSPECTION_PUBLIC_KEY })
  .then(report => console.log(JSON.stringify(report)))
  .catch(() => { console.error('Encrypted notification preparation stopped; no configuration or provider changes were made.'); process.exitCode = 1; });
module.exports = { prepare };
