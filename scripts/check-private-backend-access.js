'use strict';

// Operator-only GET probe. No CLI credential files, application login, provider
// mutations, environment writes, dispatch, retries, or response-body logging.
const SERVICE_ID = 'srv-d92503a8qa3s73crdpog';
const WORKSPACE_ID = 'tea-d9247q1o3t8c73avjscg';
const ORIGIN = 'https://api.render.com/v1';

async function checkPrivateBackendAccess({ apiKey, fetchImpl = fetch, now = () => new Date(), checkControlAccess = false }) {
  const report = {
    checkedAt: now().toISOString(),
    status: 'blocked',
    serviceVerified: false,
    reads: [],
    productionWrites: 0,
    messagesSent: 0,
    liveSmsVerified: false,
    limitation: 'Verifies Render access to one service only; does not inspect private settings, install a tool or prove sending or delivery.',
  };
  if (typeof apiKey !== 'string' || !/^[a-zA-Z0-9_-]{8,256}$/.test(apiKey)) {
    return { ...report, error: 'protected_secret_missing_or_invalid' };
  }
  async function get(path, name, readBody = true) {
    try {
      const response = await fetchImpl(ORIGIN + path, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + apiKey },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const status = Number.isInteger(response.status) ? response.status : null;
      report.reads.push({ name, http: status });
      // Never read or print an error body: providers can reflect credentials.
      if (status !== 200) return { ok: false };
      return { ok: true, ...(readBody ? { value: await response.json() } : {}) };
    } catch {
      if (!report.reads.some(r => r.name === name)) report.reads.push({ name, http: null });
      return { ok: false };
    }
  }
  const service = await get('/services/' + SERVICE_ID, 'service');
  if (!service.ok) return { ...report, error: 'service_read_failed' };
  const data = service.value?.service || service.value;
  if (data?.id !== SERVICE_ID || data?.ownerId !== WORKSPACE_ID) {
    return { ...report, error: 'service_or_workspace_mismatch' };
  }
  report.serviceVerified = true;
  if (checkControlAccess) {
    // Probe permission for one named non-secret control only. Do not consume
    // its body or expose its value, even when the API grants access.
    await get('/services/' + SERVICE_ID + '/env-vars/SMS_AUTOMATIC_NOTIFICATION_ENABLED', 'notification_control_access', false);
    const status = report.reads.at(-1).http;
    report.notificationControlReadAccess = status === 200 ? 'verified' : status === 403 ? 'denied' : 'unverified';
    if (status === 404) {
      // A missing named control is not a permission failure. Check the
      // collection's HTTP status without consuming any environment values.
      await get('/services/' + SERVICE_ID + '/env-vars?limit=1', 'environment_collection_access', false);
      const collectionStatus = report.reads.at(-1).http;
      report.environmentReadAccess = collectionStatus === 200 ? 'verified' : collectionStatus === 403 ? 'denied' : 'unverified';
    }
  }
  report.status = 'verified';
  return report;
}

async function main() {
  const report = await checkPrivateBackendAccess({ apiKey: process.env.RENDER_DIAGNOSTICS_API_KEY,
    checkControlAccess: process.argv.includes('--check-control-access') });
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'verified') process.exitCode = 1;
}

if (require.main === module) main().catch(() => {
  console.error('Private backend access check stopped; no production changes were made.');
  process.exitCode = 1;
});

module.exports = { checkPrivateBackendAccess, SERVICE_ID, WORKSPACE_ID };
