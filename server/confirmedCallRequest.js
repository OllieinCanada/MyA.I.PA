'use strict';
// Database-only bridge. Never imports a provider, sends a notification or replays one.
const crypto = require('node:crypto');
const { buildOwnerBody } = require('./compositeCallNotifications');
// JSONB does not preserve object insertion order. Array order remains semantic.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  return value;
}
const hash = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const fail = suffix => Object.assign(new Error('Confirmed request requires inspection.'), { code: 'notification_request_' + suffix });
const keyFor = callId => 'confirmed-call-request:v1:' + hash(callId);
const phone = value => /^\+[1-9]\d{7,14}$/.test(value || '');

function requestFields(args, context, call) {
  if (!Number.isSafeInteger(context?.businessId) || context.businessId <= 0
    || context.eligible !== true || context.assistantId !== call?.assistantId
    || context.phoneNumberId !== call?.phoneNumberId || !context.businessName
    || !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{1,179}$/.test(call?.id || '') || !phone(call?.customer?.number)) throw fail('scope_invalid');
  const work = ['installation','new installation','new_installation','service','repair','maintenance','quote'].includes(args.requestType);
  if (typeof args.pricingDiscussed !== 'boolean' || !String(args.name || '').trim()
    || args.requestType === 'message' && !String(args.message || '').trim()
    || work && args.safetyConcern !== 'reported_hazard' && (args.workDetailsConfirmed !== true
      || ['jobDetails','streetAddress','city','preferredStartDate','bestCallbackTime'].some(k => !String(args[k] || '').trim()))) throw fail('intake_incomplete');
  // Same server-owned business/caller bindings as the existing text workflow.
  return { name: String(args.name).trim().slice(0,120), callbackNumber: call.customer.number,
    summary: buildOwnerBody({ ...args, businessName: context.businessName, rawPhoneNumber: call.customer.number,
      ...(context.pricingOptions || {}) }), intent: 'GENERAL', urgency: 'MEDIUM' };
}
async function transaction(prisma, callId, work) {
  if (!prisma?.runtimeStore || !prisma?.$transaction) throw fail('store_unavailable');
  return prisma.$transaction(async tx => {
    if (!tx.$queryRaw || !tx.call || !tx.lead) throw fail('store_unavailable');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${keyFor(callId)}))::text`;
    // Coordinate with ordinary canonical-call updates, not only this bridge.
    await tx.$queryRaw`SELECT id FROM "Call" WHERE "externalProvider" = 'vapi' AND "externalId" = ${callId} FOR UPDATE`;
    return work(tx);
  }, { maxWait: 500, timeout: 3000 });
}
async function canonicalCall(tx, callId, businessId, callbackHash) {
  const call = await tx.call.findUnique({ where: { externalProvider_externalId: { externalProvider: 'vapi', externalId: callId } }, include: { caller: true } });
  if (call && (call.externalProvider !== 'vapi' || call.externalId !== callId || call.businessId !== businessId
    || !Number.isSafeInteger(call.id) || call.callerId !== call.caller?.id || !phone(call.caller?.phone)
    || hash(call.caller.phone) !== callbackHash)) throw fail('call_conflict');
  return call;
}
async function link(tx, key, row, call) {
  if (!call && row.status === 'linked') throw fail('linked_call_changed');
  if (!call) return { state: 'pending_call', requestSaved: true, leadSaved: false };
  const existing = await tx.lead.findUnique({ where: { callId: call.id } });
  if (row.status === 'linked') {
    // A deleted/changed lead is an inspection case, never a resurrection.
    if (!existing || existing.id !== row.leadId || existing.businessId !== row.businessId
      || existing.callerId !== call.callerId) throw fail('linked_lead_changed');
    return { state: 'linked', requestSaved: true, leadSaved: true, leadId: existing.id };
  }
  if (row.status !== 'pending_call' || !row.fields) throw fail('receipt_invalid');
  if (row.fingerprint !== hash([row.businessId, row.callId, row.assistantId, row.phoneNumberId, row.routeHash, row.fields])
    || !phone(row.fields.callbackNumber) || row.callbackHash !== hash(row.fields.callbackNumber)) throw fail('receipt_invalid');
  let lead;
  if (existing) {
    // A terminal report can beat a valid in-flight confirmed capture. Only
    // upgrade the untouched review row created for this exact canonical call.
    const review = await tx.runtimeStore.findUnique({ where: { key: reviewKey(row.callId) } });
    if (review?.data?.leadId !== existing.id || existing.status !== 'NEW' ||
        existing.businessId !== row.businessId || existing.callerId !== call.callerId ||
        review.data.fingerprint !== reviewFingerprint(existing)) throw fail('unowned_lead_conflict');
    lead = await tx.lead.update({ where: { id: existing.id, status: 'NEW', summary: existing.summary,
      name: existing.name, callbackNumber: existing.callbackNumber, businessId: existing.businessId,
      callId: call.id, callerId: call.callerId, intent: existing.intent, urgency: existing.urgency }, data: row.fields });
  } else {
    lead = await tx.lead.create({ data: { ...row.fields, businessId: row.businessId, callerId: call.callerId, callId: call.id } });
  }
  // Keep only binding/receipt information once the request is in its normal lead store.
  const { fields, ...receipt } = row;
  await tx.runtimeStore.update({ where: { key }, data: { data: { ...receipt, status: 'linked', leadId: lead.id } } });
  return { state: 'linked', requestSaved: true, leadSaved: true, leadId: lead.id };
}
async function captureConfirmedRequest({ prisma, call, context, args, authorization, assertFresh }) {
  const fields = requestFields(args, context, call), key = keyFor(call.id);
  if (typeof assertFresh !== 'function' || authorization?.source !== 'authenticated_vapi_conversation'
    || !Number.isSafeInteger(authorization.providerTimestamp)
    || Date.now() - authorization.providerTimestamp > 60000 || authorization.providerTimestamp - Date.now() > 5000
    || !['conversationHash','toolCallHash'].every(k => /^[a-f0-9]{64}$/.test(authorization[k] || ''))) throw fail('authorization_required');
  const routeHash = hash(context);
  const fingerprint = hash([context.businessId, call.id, context.assistantId, context.phoneNumberId, routeHash, fields]);
  const captured = await transaction(prisma, call.id, async tx => {
    await assertFresh(); // Recheck after waiting for both locks.
    const stored = await tx.runtimeStore.findUnique({ where: { key } });
    const row = stored?.data;
    if (row && (row.version !== 1 || row.businessId !== context.businessId || row.callId !== call.id
      || row.fingerprint !== fingerprint || row.callbackHash !== hash(fields.callbackNumber))) throw fail('context_conflict');
    const savedCall = await canonicalCall(tx, call.id, context.businessId, hash(fields.callbackNumber));
    if (!row && savedCall && (savedCall.status !== 'STARTED'
      && (!savedCall.endedAt || new Date(savedCall.endedAt).getTime() < authorization.providerTimestamp - 5000))) throw fail('historical_call_refused');
    await assertFresh();
    if (row) { const result = await link(tx, key, row, savedCall); await assertFresh(); return result; }
    const data = { version: 1, status: 'pending_call', businessId: context.businessId, callId: call.id,
      assistantId: context.assistantId, phoneNumberId: context.phoneNumberId,
      callbackHash: hash(fields.callbackNumber), routeHash, fingerprint, fields, authorization };
    await tx.runtimeStore.create({ data: { key, data } });
    const result = await link(tx, key, data, savedCall);
    await assertFresh();
    return result;
  });
  // If call creation committed while this request was still invisible, its
  // post-call reader could legitimately see no request. Re-read after commit.
  // Conversely, a later call commit sees this receipt in logCall. No sending.
  return captured.state === 'pending_call' ? reconcileConfirmedRequest({ prisma, callId: call.id }) : captured;
}
async function reconcileConfirmedRequest({ prisma, callId }) {
  // No historical backfill and no extra locked transaction for ordinary calls.
  if (!prisma?.runtimeStore) throw fail('store_unavailable');
  if (!await prisma.runtimeStore.findUnique({ where: { key: keyFor(callId) }, select: { key: true } }))
    return { state: 'no_confirmed_request', requestSaved: false, leadSaved: false };
  return transaction(prisma, callId, async tx => {
    const key = keyFor(callId), row = (await tx.runtimeStore.findUnique({ where: { key } }))?.data;
    // Existing historical calls have no newly authorized request. Do not backfill them.
    if (!row) return { state: 'no_confirmed_request', requestSaved: false, leadSaved: false };
    if (row.version !== 1 || row.callId !== callId || !Number.isSafeInteger(row.businessId)
      || !/^[a-f0-9]{64}$/.test(row.callbackHash || '') || row.authorization?.source !== 'authenticated_vapi_conversation') throw fail('receipt_invalid');
    return link(tx, key, row, await canonicalCall(tx, callId, row.businessId, row.callbackHash));
  });
}

// A terminal call can document a request even if the caller declines texts or
// the permission tool never runs. This receipt has no authority to send.
const reviewKey = id => 'call-review-lead:v1:' + hash(id);
const reviewFingerprint = lead => hash([lead.businessId, lead.callId, lead.callerId,
  lead.name, lead.summary, lead.callbackNumber, lead.intent, lead.urgency]);

function reviewFields(messages, number) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 1000) return null;
  const callers = [];
  let collectingName = false, name;
  for (const row of messages) {
    if (!row || typeof row.role !== 'string') return null;
    if (row.role === 'bot' || row.role === 'assistant') {
      collectingName = /\b(?:your (?:full |first )?name|who (?:am i speaking|is calling))\b/i.test(row.message ?? row.content ?? '');
      continue;
    }
    if (row.role !== 'user') continue;
    const text = row.message ?? row.content;
    if (typeof text !== 'string' || text.length > 5000 ||
        (row.content != null && row.content !== text)) return null;
    if (collectingName) {
      const candidate = text.trim().replace(/^(?:my name is|this is|i am|i['’]m)\s+/i, '').replace(/[.!]$/, '');
      if (/^[\p{L}][\p{L}’'-]*(?: [\p{L}][\p{L}’'-]*){0,3}$/u.test(candidate) &&
          !/^(?:no|yes|yeah|okay|yep|i|please|sorry|don't|not|never|can|why|what)\b/i.test(candidate)) name = candidate.slice(0,120);
    }
    collectingName = false;
    callers.push(text.replace(/\s+/g, ' ').replaceAll('’', "'").trim());
  }
  const all = callers.join(' ');
  const withdrawn = /\b(?:cancel(?:led)?|never ?mind|forget (?:it|that)|wrong number|no longer (?:need|want)|not interested|delete my|erase my|no (?:calls|contact|callback|recording))\b/i;
  const noRetention = /\b(?:don't|do not|never|stop|don't want (?:you |this )?to|rather not|please not|can you not) (?:save|submit|record|call|contact|store|keep|pass|share|recording|saving|calling|contacting)\b/i;
  if (withdrawn.test(all) || noRetention.test(all) || /\b(?:test call|just testing|do not want to be recorded|don't want (?:this|to be) recorded)\b/i.test(all)) return null;
  const request = callers.find(text => /\b(?:(?:i|we) (?:need|want|would like)|(?:i'm|i am|we're) looking (?:for|to)|(?:can|could) i get|(?:can|could) (?:you|someone) (?:come|fix|help|call)|call me back|leave a message|repair|install(?:ation)?|quote|estimate|book (?:a|an)|not working|stopped working|broken|rewir(?:e|ing))\b/i.test(text)
    && !/\b(?:just (?:testing|checking)|test call|no thanks|don't need|do not need|i need (?:a )?(?:minute|second))\b/i.test(text)
    && text.length >= 8);
  if (!request) return null;
  const hazard = callers.some(text => require('./voiceHazards').detectHazard(text));
  return { name: name || 'Caller – review required', callbackNumber: number,
    intent: 'GENERAL', urgency: hazard ? 'URGENT' : 'MEDIUM',
    summary: (hazard ? 'Possible safety concern. ' : '') +
      'Internal review only. Verify details and contact preferences in the call before follow-up. No text permission granted by this record. Caller said “' +
      request.replace(/[\u0000-\u001f]/g, '').slice(0, 240) + '”' };
}

async function captureReviewLead({ prisma, message, authenticated, result, readGate }) {
  const call = message?.call;
  if (authenticated !== true || message?.type !== 'end-of-call-report' || call?.type !== 'inboundPhoneCall'
    || !call.id || call.id !== result.vapiCallId || !call.assistantId || !call.phoneNumberId
    || !phone(call.customer?.number) || result.requestCapture?.state !== 'no_confirmed_request'
    || !Number.isSafeInteger(result.businessId) || result.businessId <= 0) return null;
  const fields = reviewFields(message.artifact?.messages ?? call.artifact?.messages ?? message.messages ?? call.messages, call.customer.number);
  if (!fields) return null;
  const gate = await readGate(call);
  if (!gate || gate.status !== 'active' || gate.businessId !== result.businessId ||
      gate.phoneNumberId !== call.phoneNumberId || gate.assistantId !== call.assistantId) return null;
  return transaction(prisma, call.id, async tx => {
    const saved = await canonicalCall(tx, call.id, result.businessId, hash(call.customer.number));
    const age = Date.now() - new Date(saved?.endedAt).getTime();
    if (!saved || saved.id !== result.localCallId || saved.status !== 'COMPLETED' ||
        !Number.isFinite(age) || age < -5000 || age > 15 * 60000) return null;
    const key = reviewKey(call.id);
    // Share the confirmed-request lock. Never adopt an unrelated lead, resurrect
    // a deleted one, or convert a review receipt into an authorization.
    if (await tx.runtimeStore.findUnique({ where: { key: keyFor(call.id) } })) return null;
    const prior = await tx.runtimeStore.findUnique({ where: { key } });
    const existing = await tx.lead.findUnique({ where: { callId: saved.id } });
    if (prior || existing) {
      if (!existing || prior?.data?.leadId !== existing.id || existing.businessId !== saved.businessId ||
          existing.callerId !== saved.callerId) return null;
      return { state: 'review_only', leadSaved: true, leadId: existing.id };
    }
    const lead = await tx.lead.create({ data: { ...fields, businessId: saved.businessId,
      callId: saved.id, callerId: saved.callerId } });
    await tx.runtimeStore.create({ data: { key, data: { leadId: lead.id, fingerprint: reviewFingerprint(lead) } } });
    return { state: 'review_only', leadSaved: true, leadId: lead.id };
  });
}

module.exports = { captureReviewLead, captureConfirmedRequest, reconcileConfirmedRequest, requestFields, keyFor };
