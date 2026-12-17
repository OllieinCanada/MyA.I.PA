'use strict';
// Read-only audit evidence. Neither a transcript nor this projection can
// authorize a send. Callers supply only the summary from the same Call row.
const {project} = require('./callDecisionTracker');
const {parseToolResult} = require('./callNotificationEvidence');

const isSend = value => /^send_call_summaries_/i.test(value?.name || '');
const sid = /^(?:SM|MM)[a-f0-9]{32}$/i;
const exchange = /^exchange-[a-f0-9]{24}$/;
const noSend = new Set(['not_submitted', 'disabled', 'needs_number']);
const terminalFailure = new Set(['failed', 'undelivered', 'canceled']);

function decisions(tracker) {
  // Only use rules joined to a matching saved revision. A "yes" at
  // callbackNumber never supplies permission for a customer confirmation.
  const answer = (field, accept, decline) => {
    const last = tracker.steps.findLast(s => s.stepBefore === field || s.rule === decline);
    if (last?.rule === decline && last.stepAfter === 'closed') return 'declined';
    if (last && accept(last)) return field === 'permission' ? 'granted' : 'confirmed';
    if (last || tracker.steps.some(s => s.stepAfter === field)) return 'unconfirmed';
    return tracker.coverageComplete ? 'not_reached' : 'unknown';
  };
  return {
    callback: answer('callbackNumber', s => s.rule === 'callback_assent_accepted'
      && s.saved.some(f => f.field === 'callbackNumberConfirmed' && f.value === true), 'callback_declined'),
    permission: answer('permission', s => s.rule === 'fresh_permission' && s.stepAfter === 'submission', 'text_permission_declined')
  };
}

function recipient(role, records, file, stopEvidence) {
  const n = file.notifications?.[role], ids = new Set(), evidence = new Set();
  if (exchange.test(stopEvidence)) evidence.add(stopEvidence);
  let uncertain = Boolean(file.truncated || file.notifications?.available && n?.state === 'unconfirmed');
  let rejected = false, blocked = false;
  for (const {result, id} of records) {
    if (exchange.test(id)) evidence.add(id);
    const leg = result?.[role];
    if (leg?.sent === true && sid.test(leg.messageId)) {
      ids.add(leg.messageId.toLowerCase());
    } else if (leg?.requiresReconciliation || leg?.messageIdSet || leg?.messageId || leg?.sent === true) {
      uncertain = true;
    } else if (leg?.status === 'rejected') {
      rejected = true;
    } else if (leg?.attempted === false) {
      blocked = true;
    } else {
      uncertain = true;
    }
  }
  // Only the authenticated receipt projection may establish delivery.
  // It covers one message per role, not all messages in a duplicate group.
  const delivered = n?.state === 'delivered' && ['delivered', 'read'].includes(n.receiptStatus);
  const failed = n?.state === 'failed' && terminalFailure.has(n.receiptStatus);
  const accepted = ids.size > 0 || n?.accepted === true || n?.state === 'accepted' || delivered || failed;
  const none = !accepted && !uncertain && !rejected && n?.state !== 'failed'
    && (stopEvidence || blocked || noSend.has(n?.state));
  const submitted = uncertain ? null : ids.size || (none ? 0 : null);
  let delivery = 'unknown';
  if (ids.size <= 1 && delivered) delivery = 'delivered';
  else if (ids.size <= 1 && failed) delivery = 'failed';
  else if (accepted) delivery = 'accepted';
  else if (rejected || n?.state === 'failed') delivery = 'failed';
  else if (none) delivery = 'not_submitted';
  return {submitted, delivery, duplicate: ids.size > 1 ? true : submitted === null ? null : false,
    evidence: [...evidence]};
}

function reviewMessages(file = {}, summary) {
  const tracker = project(file);
  const records = [];
  if (!file.valuesExpired) {
    // One controlled send appears nested in the turn, as a tool result,
    // and sometimes in the saved summary. Count a provider ID only once.
    for (const c of file.captures || []) {
      if (isSend(c)) records.push({result: parseToolResult(c.result), id: c.id});
      else if (c.source === 'controlled_runtime' && c.name === 'manage_controlled_request' && c.result?.notificationResult)
        records.push({result: parseToolResult(c.result.notificationResult), id: c.id});
    }
    for (const r of summary?.results || []) if (isSend(r)) records.push({result: r});
  }
  const last = tracker.steps.at(-1);
  const stopEvidence = tracker.coverageComplete && !records.length && last?.observedPhase === 'closed'
    && last.stepAfter === 'closed' && !tracker.steps.some(s => s.stepAfter === 'submission') && last.evidence;
  return {...decisions(tracker),
    owner: recipient('owner', records, file, stopEvidence),
    customer: recipient('customer', records, file, stopEvidence)};
}

module.exports = {reviewMessages};
