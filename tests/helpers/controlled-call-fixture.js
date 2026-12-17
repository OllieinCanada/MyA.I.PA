'use strict';
const assert=require('node:assert/strict');
const runtime=require('../../server/controlledCallRuntime');
const {createDispatchStub}=require('../../scripts/stub-notification-dispatch');
const {executeAutomaticCallNotifications}=require('../../server/automaticCallNotifications');
const {individualPricingPolicy}=require('../../src/features/signup/pricingPolicy');
function fixture(businessId = 7) {
  const stub = createDispatchStub(), posts = [], rows = [];
  const call = {id: 'synthetic-controlled-' + businessId, assistantId: 'synthetic-assistant-' + businessId,
    phoneNumberId: 'synthetic-phone-' + businessId, customer: {number: '+19055550102'}};
  const context = {businessId, businessName: 'Synthetic Electric', assistantId: call.assistantId, phoneNumberId: call.phoneNumberId,
    from: '+19055550100', owner: '+19055550101', eligible: true, controlledVoiceEligible: true,
    controlledSummaryToolName: 'send_call_summaries_auto_0100_deadbeef_v1', automaticSignupEnrolled: true,
    automaticSignupToolName: 'send_call_summaries_auto_0100_deadbeef_v1',
    controlledPolicy: {version: 1, residentialElectrical: true, pricing: individualPricingPolicy({includeVisitFee: true, repairVisitFee: '125.50',
      includeHourlyRate: true, repairHourlyRate: '10.25', includePartsExtra: true, includeAssessment: true, installationFreeEstimate: true})},
    pricingOptions: {includePartsExtra: true, includeAssessment: true}};
  const env = {SMS_AUTOMATIC_NOTIFICATION_ENABLED: 'true', SMS_NOTIFICATION_DISPATCH_ENABLED: 'true', SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS: '[]',
    TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32), TWILIO_AUTH_TOKEN: 'INERT'};
  const readContext = async () => structuredClone(context);
  const sender = input => executeAutomaticCallNotifications({...input, prisma: stub.db, authenticated: true, readContext,
    suppressionChecker: async () => false, env, fetchImpl: async (url, options) => {
      assert.match(url, /^https:\/\/api\.twilio\.com\//); posts.push(Object.fromEntries(new URLSearchParams(options.body)));
      return {ok: true, status: 201, json: async () => ({sid: 'SM' + String(posts.length).padStart(32, '0'), status: 'queued'})};
    }});
  const observe = patch => runtime.observe({prisma: stub.db, authenticated: true, message: {call, timestamp: Date.now(), ...patch}, readContext, env});
  let previous;
  async function prepare(text, {interrupted = false, final = true, observed = true,
    questionTransform = value => value, speechTransform = value => value, after = 0} = {}) {
    const stored = stub.rows.get(runtime.keyFor(call.id))?.data;
    const prior = stored?.pending;
    // Rapid in-memory turns can share the same millisecond. Keep the prior
    // caller's final outside the new permission answer's time window.
    const lastEnd = rows.at(-1)?.endTime || 0;
    const at = Math.max(Date.now() + 10, (prior?.at || 0) + 10, after + 10, lastEnd + 1);
    if (prior?.text) {
      rows.push({role: 'bot', message: questionTransform(prior.text), time: at, endTime: at + 3});
      await observe({type: 'assistant.speechStarted', text: speechTransform(prior.text), turn: rows.length, source: 'model', timestamp: at});
      await observe({type: 'speech-update', role: 'assistant', status: 'stopped', turn: rows.length, timestamp: at + 3});
      if (interrupted) await observe({type: 'user-interrupted', timestamp: at + 2});
    }
    rows.push({role: 'user', message: text, time: at + 4, endTime: at + 5});
    if (observed) {
      await observe({type: 'transcript', role: 'user', transcriptType: final ? 'final' : 'partial', transcript: text, timestamp: at + 5});
      await observe({type: 'conversation-update', artifact: {messages: structuredClone(rows)}, timestamp: at + 5});
    }
    return {call, messages: structuredClone(rows), stream: true};
  }
  async function input(text, options) {
    const body = await prepare(text, options);
    previous = await runtime.run({prisma: stub.db, authenticated: true, body, readContext, env, send: sender, waitMs: 0});
    return previous;
  }
  return {stub, posts, call, context, env, readContext, sender, observe, prepare, input, rows, last: () => previous};
}
const installation = ['I need a ceiling fan installed.', 'No.', 'Synthetic Caller', '1 Synthetic Street', 'Welland', 'Yes, you may.', 'Next week.', 'After lunch.', 'No.'];
module.exports={fixture,installation};
