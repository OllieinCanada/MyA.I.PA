'use strict';
// Forensic candidate only. Never used as a completed receipt or as permission
// to dispatch/retry. Independent immutable records can survive a receipt error.
const pending = new Set();
async function preservePurchaseResult({ prisma, key, claimToken, contextHash, result, budgetMs = 1500 }) {
  if (pending.size >= 8 || !/^signup-provisioning:twilio-number:[a-f0-9]{64}$/.test(key || '')
    || !/^[a-f0-9-]{36}$/i.test(claimToken || '') || !/^[a-f0-9]{64}$/.test(contextHash || '')
    || !/^PN[a-f0-9]{32}$/i.test(result?.sid || result?.twilioSid || '')
    || !/^\+1[2-9]\d{9}$/.test(result?.twilioPhoneNumber || result?.phoneNumber || '')) return false;
  const data = { version: 1, kind: 'twilio-number', contextHash, receiptKey: key, claimToken,
    providerOutcome: 'success_observed', retryAllowed: false, capturedAt: new Date().toISOString(),
    result: { sid: result.sid || result.twilioSid, twilioPhoneNumber: result.twilioPhoneNumber || result.phoneNumber } };
  const write = Promise.resolve().then(() => prisma.runtimeStore.upsert({ where: { key: key+':result:'+claimToken },
    create: { key: key+':result:'+claimToken, data }, update: {} })).then(() => true, () => false);
  pending.add(write); write.finally(() => pending.delete(write));
  let timer;
  try { return await Promise.race([write, new Promise(resolve => { timer = setTimeout(() => resolve(false), budgetMs); })]); }
  finally { clearTimeout(timer); }
}
function receiptFailureEnvelope(error) {
  if (error?.provisioningReceiptSaveFailed !== true) return null;
  return { error: 'A successful provider result could not be saved as completed. Reconcile the existing resource; do not repeat the provider action.',
    code: 'PROVISIONING_RECEIPT_SAVE_FAILED',
    ...(/^P\d{4}$/.test(error.code || '') ? { databaseCode: error.code } : {}),
    providerOutcome: 'success_observed', retryable: false, resultEvidenceSaved: error.resultEvidenceSaved === true };
}
module.exports = { preservePurchaseResult, receiptFailureEnvelope };
