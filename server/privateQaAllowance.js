'use strict';

const {createHash} = require('node:crypto');
const {setupError} = require('./voiceCallReliability');
const digest = text => createHash('sha256').update(text).digest('hex');
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MAX_CALLS = 6;
const MAX_SECONDS = 300;

// Reviewed pins for one internal trial only. Never select via a signup flag,
// a display name, caller ID alone or the post-call reporting classifier.
const ACCOUNT = '9fbb66107038ba2ab1559ce385b49b76c8794e0c409e2d8062c37df02eaaa7c2';
const ROUTE = '4707fa4db9061d0029436aacc1a572379452402e0da0e6f95af8130290b9edc0';
function isPrivateAccount(key) {
  return digest(key) === ACCOUNT;
}

function matchesRoute({authenticated, call, callId, config}, pin = ROUTE) {
  if (authenticated !== true || config.status !== 'active' || call?.type !== 'inboundPhoneCall'
    || !UUID.test(callId) || call.id !== callId || (call.callId && call.callId !== callId)
    || call.forwardedFrom || call.transport?.forwardedFrom
    || (call.phoneNumberId || call.phoneNumber?.id) !== config.phoneNumberId
    || (call.phoneNumber?.id && call.phoneNumber.id !== config.phoneNumberId)
    || (call.phoneNumber?.number && call.phoneNumber.number !== config.phoneNumber)
    || (call.assistantId && call.assistantId !== config.assistantId)
    || (call.assistant?.id && call.assistant.id !== config.assistantId)) return false;
  const parts = [String(config.businessId), config.subscriptionId, config.signupAttemptId,
    config.assistantId, config.phoneNumberId, config.phoneNumber, call.customer?.number];
  if (!parts.every(s => typeof s === 'string' && s && !s.includes('|'))) return false;
  return digest(['qa-v1', ...parts].join('|')) === pin;
}

// The same snapshot drives admission and trial reporting. Only IDs recorded
// during admission are excluded. Retain all prior usage and unlinked calls.
async function readUsage(db, key, businessId, start, end) {
  const rows = await db.$queryRaw`WITH ledger AS (
    SELECT (SELECT "data" FROM "RuntimeStore" WHERE "key" = ${key}) AS data
  ) SELECT ledger.data, usage.* FROM ledger CROSS JOIN LATERAL (
    SELECT COALESCE(SUM("durationSec"), 0)::text AS "usedSeconds", COUNT(*)::text AS "callCount"
    FROM "Call" WHERE "businessId" = ${Number(businessId)} AND "externalProvider" = 'vapi'
      AND "startedAt" >= ${start}::timestamp
      AND (${end}::timestamp IS NULL OR "startedAt" <= ${end}::timestamp)
      AND jsonb_exists(ledger.data->'privateQaCallIds', "externalId") IS NOT TRUE
  ) AS usage`;
  const row = rows[0];
  if (rows.length !== 1 || !/^\d+$/.test(row.usedSeconds) || !/^\d+$/.test(row.callCount))
    throw setupError('VOICE_TRIAL_USAGE_UNPROVEN');
  const ids = row.data?.privateQaCallIds;
  if (ids !== undefined && (!Array.isArray(ids) || ids.length > MAX_CALLS
    || new Set(ids).size !== ids.length || !ids.every(id => typeof id === 'string' && UUID.test(id))))
    throw setupError('VOICE_TRIAL_USAGE_UNPROVEN');
  return rows;
}

// Called under the normal account lock. Each admitted call consumes one slot
// even if it ends early. Ending a call releases concurrency, never the slot.
function decide({eligible, callId, data, reservations, lifecycle, now, maxSeconds}) {
  const ids = data.privateQaCallIds || [];
  const block = reason => ({action:'block', reason, privateQa:true});
  const existing = reservations[callId];
  if (!eligible && !ids.includes(callId)) return null;
  if (!eligible || lifecycle.state !== 'trial' || !(lifecycle.startAt > 0 && lifecycle.startAt <= now && now < lifecycle.endAt)
    || !Number.isSafeInteger(maxSeconds) || maxSeconds < 15) return block('qa-route-unavailable');
  const allowanceSeconds = Math.min(MAX_SECONDS, maxSeconds);
  if (ids.includes(callId)) {
    if (existing?.allowanceSeconds !== allowanceSeconds) return block('qa-replay-closed');
    return {action:'allow-saved', allowanceSeconds, privateQa:true, duplicateReservation:true};
  }
  if (existing || ids.some(id => reservations[id])) return block('qa-in-progress');
  if (ids.length >= MAX_CALLS) return block('qa-limit-reached');
  return {action:'allow-saved', allowanceSeconds, privateQa:true};
}

module.exports = {isPrivateAccount, matchesRoute, readUsage, decide};
