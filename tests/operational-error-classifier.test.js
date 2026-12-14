const assert = require("node:assert/strict");
const test = require("node:test");

const { classifyOperationalError } = require("../server/operationalErrorClassifier");
const { buildRuntimeIncident } = require("../server/runtimeAlerts");

test('routing-blocked sync is a known quarantine cause, not an unknown provider outage', () => {
  const error = Object.assign(new Error('unresolved coverage'), {code:'VAPI_CALL_SYNC_ROUTING_BLOCKED'});
  const classified = classifyOperationalError(error, {area:'Vapi call sync background job'});
  assert.equal(classified.reasonCode, 'VAPI_CALL_SYNC_ROUTING_BLOCKED');
  assert.equal(classified.known, true);
  assert.equal(classified.retryable, false);
  assert.match(classified.reason, /provider identifiers/);
  assert.match(classified.nextAction, /never guess a business/);
  assert.notEqual(classifyOperationalError(error).category, 'call_sync_routing');
  const {humanizeIncidentReason,buildIncidentTelegramAlert}=require('../server/incidentAlerts');
  assert.doesNotMatch(humanizeIncidentReason(classified.reasonCode,classified.reason), /Cause not confirmed/);
  const alert=buildIncidentTelegramAlert(buildRuntimeIncident(error,{area:'Vapi call sync background job'}));
  assert.match(alert,/business-routing safety check/);
  assert.doesNotMatch(alert,/Cause not confirmed/);
});

test('post-call save failures distinguish CRM persistence from conversation and SMS delivery', () => {
  const error = Object.assign(new Error('expired transaction'), { code: 'P2028', callPersistenceFailure: true });
  const classified = classifyOperationalError(error);
  assert.equal(classified.reasonCode, 'CALL_RECORD_SAVE_FAILED');
  assert.match(classified.impact, /does not prove the conversation or texts failed/i);
  assert.match(classified.nextAction, /database-only/);
  const incident = buildRuntimeIncident(error, { reasonCode: 'CALL_RECORD_SAVE_FAILED',
    whatFailed: 'POST /api/webhooks/voice returned an error', impact: classified.impact });
  const { buildIncidentTelegramAlert } = require('../server/incidentAlerts');
  const alert = buildIncidentTelegramAlert(incident);
  assert.match(alert, /post-call record/i);
  assert.match(alert, /may already have succeeded/i);
  assert.doesNotMatch(alert, /request did not finish for the person|receptionist could not answer/i);
});

test('terminal and final-report save failures correlate to one call, not their changing timeout text', () => {
  const context = { reasonCode: 'CALL_RECORD_SAVE_FAILED', area: 'voice webhook', route: '/api/webhooks/voice',
    dedupeFingerprint: 'synthetic-same-call:call-record-save' };
  const make = elapsed => buildRuntimeIncident(Object.assign(new Error('expired transaction after '+elapsed+' ms'),
    { code: 'P2028', callPersistenceFailure: true }), context);
  assert.equal(make(5907).incidentId, make(4968).incidentId);
  assert.notEqual(make(5907).incidentId, buildRuntimeIncident(Object.assign(new Error('expired'),
    { code: 'P2028', callPersistenceFailure: true }), { ...context, dedupeFingerprint: 'other-call:call-record-save' }).incidentId);
  const fs = require('node:fs'), path = require('node:path');
  assert.match(fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8'), /dedupeFingerprint: `\$\{String\(req\.body\.message\.call\.id\)\.slice\(0, 120\)\}:call-record-save`/);
});

test('notification rejection alerts identify the exact call and never blame signup duplicates or funding',()=>{
  for(const code of ['SMS_CONFIRMATION_REJECTED','CALL_NOTIFICATION_UNCONFIRMED']){
    const incident=buildRuntimeIncident(Object.assign(new Error('notification failed'),{code}),{
      provider:'Vapi',businessName:'Synthetic Electric',area:'call notifications',method:'POST',route:'/api/webhooks/voice',
      snapshot:{'Call ID':'synthetic-call','Business ID':37}});
    assert.equal(incident.reasonCode,code);assert.equal(incident.snapshot['Failure category'],'call_notification_failure');
    assert.equal(incident.snapshot.Business,'Synthetic Electric');assert.equal(incident.snapshot['Call ID'],'synthetic-call');
    assert.match(incident.whatFailed,/notification handoff/);assert.match(incident.nextAction,/never blindly resend/);
    assert.doesNotMatch(incident.reason+' '+incident.nextAction,/duplicate signup|archive|add funds|billing/i);
    if(code==='SMS_CONFIRMATION_REJECTED')assert.match(incident.reason,/Neither message was submitted/);
    else assert.match(incident.reason,/unknown outcome/);
  }
});

test('expired transactions are not mislabeled as an unsupported advisory-lock value', () => {
  const error = Object.assign(new Error('Invalid prisma.$queryRaw invocation: Transaction already closed after 4000 ms; pg_advisory_xact_lock'), { code: 'P2028' });
  const classified = classifyOperationalError(error, { provider: 'database', operation: 'saved Twilio delivery reports' });
  assert.equal(classified.reasonCode, 'DATABASE_TRANSACTION_TIMEOUT');
  assert.equal(classified.retryable, true);
  assert.doesNotMatch(classified.reason, /deserialize|unsupported.*value/i);
  assert.match(classified.reason, /not proof that a text failed/);
});

test("a reset hidden in fetch's cause is classified as a network failure", () => {
  const error = new TypeError("terminated", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
  assert.equal(classifyOperationalError(error, { provider: "Vapi" }).reasonCode, "PROVIDER_CONNECTION_FAILED");
});

test("explicit Twilio balance errors become platform-funding instructions", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("Twilio account balance is insufficient; add funds"), { statusCode: 402 }),
    { provider: "twilio", operation: "purchase Canadian number" }
  );
  assert.equal(classified.category, "platform_funding");
  assert.equal(classified.reasonCode, "PROVIDER_ACCOUNT_FUNDING_REQUIRED");
  assert.match(classified.nextAction, /Add funds.*Twilio Billing/i);
  assert.equal(classified.retryable, false);
});

test("Twilio 401 and 20003 incidents require a billing-first account check before credential changes", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("Twilio could not deliver the SMS request."), {
      providerStatus: 401,
      providerCode: 20003,
      providerSignal: "TWILIO_ACCOUNT_ACCESS_AMBIGUOUS",
    }),
    { provider: "twilio", operation: "send dashboard login code" }
  );
  assert.equal(classified.category, "account_access");
  assert.equal(classified.reasonCode, "TWILIO_ACCOUNT_ACCESS_REJECTED");
  assert.match(classified.nextAction, /First open Twilio Billing/i);
  assert.match(classified.nextAction, /Only when billing is healthy.*Account status is active.*credential/i);
  assert.match(classified.reason, /does not by itself prove.*credentials/i);
  assert.doesNotMatch(classified.reason, /rejected.*configured credential/i);

  const incident = buildRuntimeIncident(
    Object.assign(new Error("Twilio could not deliver the SMS request."), {
      providerStatus: 401,
      providerCode: 20003,
      providerSignal: "TWILIO_ACCOUNT_ACCESS_AMBIGUOUS",
    }),
    { provider: "twilio", operation: "send dashboard login code" }
  );
  assert.equal(incident.reasonCode, "TWILIO_ACCOUNT_ACCESS_REJECTED");
  assert.equal(incident.snapshot["Provider signal"], "TWILIO_ACCOUNT_ACCESS_AMBIGUOUS");
  assert.match(incident.signInDestination, /Billing overview.*Account status/i);
});

test("an explicit Twilio billing signal wins before ambiguous 401 authentication handling", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("Twilio could not deliver the SMS request."), {
      providerStatus: 401,
      providerCode: 20003,
      providerSignal: "TWILIO_BILLING_RESTRICTED",
    }),
    { provider: "twilio", operation: "send dashboard login code" }
  );
  assert.equal(classified.category, "platform_funding");
  assert.equal(classified.reasonCode, "PROVIDER_ACCOUNT_FUNDING_REQUIRED");
  assert.match(classified.nextAction, /Add funds.*Twilio Billing/i);
});

test("non-Twilio 401 failures remain credential incidents", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("Unauthorized"), { providerStatus: 401 }),
    { provider: "vapi", operation: "create assistant" }
  );
  assert.equal(classified.category, "authentication");
  assert.equal(classified.reasonCode, "PROVIDER_AUTHENTICATION_FAILED");
});

test("Stripe card declines are customer-payment failures, not platform funding", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("card declined"), { code: "card_declined", statusCode: 402 }),
    { provider: "stripe", operation: "start subscription" }
  );
  assert.equal(classified.category, "customer_payment");
  assert.equal(classified.reasonCode, "CUSTOMER_PAYMENT_FAILED");
  assert.match(classified.nextAction, /Do not add funds to Vapi or Twilio/i);
});

test("Stripe HTTP 402 remains a customer-payment issue even when the decline code is absent", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("payment request failed"), { statusCode: 402 }),
    { provider: "stripe", operation: "confirm checkout payment" }
  );
  assert.equal(classified.category, "customer_payment");
  assert.match(classified.signInDestination, /Stripe Dashboard.*Payments/i);
});

test("an unattributed HTTP 402 never invents a provider-account funding instruction", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("payment required"), { statusCode: 402 }),
    { operation: "unidentified upstream request" }
  );
  assert.equal(classified.category, "unknown");
  assert.doesNotMatch(`${classified.reason} ${classified.nextAction}`, /add funds/i);
});

test("rate limits never claim that adding money is the fix", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("Too Many Requests"), { statusCode: 429 }),
    { provider: "vapi", operation: "create assistant" }
  );
  assert.equal(classified.category, "rate_limit");
  assert.equal(classified.reasonCode, "PROVIDER_RATE_LIMITED");
  assert.doesNotMatch(`${classified.reason} ${classified.nextAction}`, /add funds/i);
});

test("OpenAI insufficient-quota codes are billing/credit failures, not ordinary rate limits", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("AI responses are temporarily unavailable."), {
      provider: "openai",
      providerCode: "insufficient_quota",
      providerStatus: 429,
    }),
    { operation: "assistant response" }
  );
  assert.equal(classified.category, "platform_funding");
  assert.equal(classified.reasonCode, "PROVIDER_ACCOUNT_FUNDING_REQUIRED");
  assert.match(classified.nextAction, /OpenAI.*Billing/i);
});

test("missing provider configuration is not mislabeled as an outage", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("VAPI_API_KEY is not configured."), { statusCode: 503 }),
    { provider: "vapi", operation: "create assistant" }
  );
  assert.equal(classified.category, "configuration");
  assert.match(classified.signInDestination, /Render.*Environment/i);
  assert.doesNotMatch(classified.reason, /unavailable|outage/i);
});

test("email authentication, timeout, and recipient rejection remain distinct", () => {
  assert.equal(classifyOperationalError(
    Object.assign(new Error("email provider delivery failed"), { code: "SMTP_AUTH_FAILED", provider: "smtp" })
  ).category, "authentication");
  assert.equal(classifyOperationalError(
    Object.assign(new Error("email provider delivery failed"), { code: "SMTP_TIMEOUT", provider: "smtp" })
  ).category, "timeout");
  assert.equal(classifyOperationalError(
    Object.assign(new Error("email provider delivery failed"), { code: "SMTP_RECIPIENT_REJECTED", provider: "smtp" })
  ).category, "delivery");
});

test("Twilio inventory and delivery codes retain their distinct causes", () => {
  assert.equal(classifyOperationalError(
    Object.assign(new Error("Twilio rejected inventory request"), { code: 21452 }),
    { provider: "twilio" }
  ).category, "inventory");
  assert.equal(classifyOperationalError(
    Object.assign(new Error("Twilio message failed"), { code: 30003 }),
    { provider: "twilio" }
  ).category, "delivery");
});

test("observed Twilio destination, compliance, and daily-limit codes get exact categories", () => {
  for (const code of [21211, 21265, 21266]) {
    assert.equal(classifyOperationalError(
      Object.assign(new Error("Twilio rejected the message request"), { code }),
      { provider: "twilio" }
    ).category, "configuration");
  }
  for (const code of [21268, 21608, 21610, 30034]) {
    assert.equal(classifyOperationalError(
      Object.assign(new Error("Twilio blocked this destination"), { code }),
      { provider: "twilio" }
    ).category, "permission_or_compliance");
  }
  const dailyLimit = classifyOperationalError(
    Object.assign(new Error("Twilio daily limit reached"), { code: 63038 }),
    { provider: "twilio" }
  );
  assert.equal(dailyLimit.category, "rate_limit");
  assert.match(dailyLimit.reason, /rolling daily message limit/i);
  assert.doesNotMatch(`${dailyLimit.reason} ${dailyLimit.nextAction}`, /add funds/i);

  const invalidDestination = classifyOperationalError(
    Object.assign(new Error("Twilio rejected the message request"), { code: 21211 }),
    { provider: "twilio" }
  );
  assert.match(invalidDestination.reason, /To number.*E\.164/i);
  const landline = classifyOperationalError(
    Object.assign(new Error("Twilio delivery failed"), { code: 30006 }),
    { provider: "twilio" }
  );
  assert.match(landline.reason, /landline|carrier cannot receive/i);
  const unknownCarrier = classifyOperationalError(
    Object.assign(new Error("Twilio delivery failed"), { code: 30008 }),
    { provider: "twilio" }
  );
  assert.match(unknownCarrier.reason, /without enough detail/i);
});

test("the production Prisma void result is identified as a database implementation error", () => {
  const classified = classifyOperationalError(new Error(
    "Invalid prisma.$queryRaw() invocation: Failed to deserialize column of type 'void' from pg_advisory_xact_lock"
  ), { operation: "signup idempotency lock" });
  assert.equal(classified.category, "database_implementation");
  assert.equal(classified.reasonCode, "DATABASE_QUERY_IMPLEMENTATION_FAILED");
  assert.match(classified.nextAction, /supported advisory-lock query/i);
});

test("signup identity defects are not mislabeled as billing, credentials, or provider outages", () => {
  const incomplete = classifyOperationalError(
    Object.assign(new Error("Agent test setup is incomplete"), { code: "AGENT_TEST_SETUP_INCOMPLETE", statusCode: 502 }),
    { provider: "vapi", operation: "new agent delivery test" }
  );
  assert.equal(incomplete.category, "signup_identity_defect");
  assert.equal(incomplete.reasonCode, "AGENT_TEST_SETUP_INCOMPLETE");
  assert.match(incomplete.reason, /record-selection defect/i);
  assert.doesNotMatch(incomplete.nextAction, /billing|credentials/i);

  const route = classifyOperationalError(
    Object.assign(new Error("Vapi binding mismatch"), { code: "SIGNUP_RECOVERY_VAPI_BINDING_MISMATCH", statusCode: 409 }),
    { provider: "vapi", operation: "guarded signup recovery" }
  );
  assert.equal(route.category, "signup_route_reconciliation_defect");
  assert.equal(route.reasonCode, "SIGNUP_RECOVERY_VAPI_BINDING_MISMATCH");
  assert.match(route.nextAction, /trial-gate/i);
});

test("timeouts require reconciliation before a retry", () => {
  const classified = classifyOperationalError(
    Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" }),
    { provider: "make", operation: "signup handoff" }
  );
  assert.equal(classified.category, "timeout");
  assert.equal(classified.retryable, true);
  assert.match(classified.nextAction, /reconcile/i);
});

test("database outages, network failures, and provider outages remain distinct", () => {
  assert.equal(classifyOperationalError(
    Object.assign(new Error("Cannot reach the database"), { code: "P1001" }),
    { provider: "database", operation: "save signup" }
  ).category, "database_unavailable");
  assert.equal(classifyOperationalError(
    Object.assign(new Error("connection reset"), { code: "ECONNRESET" }),
    { provider: "twilio", operation: "purchase number" }
  ).category, "network");
  assert.equal(classifyOperationalError(
    Object.assign(new Error("upstream unavailable"), { statusCode: 503 }),
    { provider: "vapi", operation: "create assistant" }
  ).category, "provider_outage");
});

test("duplicate conflicts and compliance blocks never recommend an automatic retry", () => {
  const duplicate = classifyOperationalError(
    Object.assign(new Error("provisioning already in progress"), { code: "PROVISIONING_ALREADY_IN_PROGRESS" }),
    { operation: "signup provisioning" }
  );
  const compliance = classifyOperationalError(
    Object.assign(new Error("recipient opted out"), { code: "21610" }),
    { provider: "twilio", operation: "send confirmation" }
  );
  assert.equal(duplicate.category, "duplicate_conflict");
  assert.equal(duplicate.retryable, false);
  assert.match(duplicate.reason, /safety gate worked/i);
  assert.match(duplicate.reason, /not proof that the SMS text test itself is broken/i);
  assert.match(duplicate.nextAction, /canonical signup/i);
  assert.equal(compliance.category, "permission_or_compliance");
  assert.equal(compliance.retryable, false);
  assert.match(compliance.nextAction, /consent|compliance|permission|opt-out|opts back/i);
});

test("signup duplicate conflicts do not keep a misleading text-test-failed headline", () => {
  const incident = buildRuntimeIncident(
    Object.assign(new Error("provisioning already in progress for this signup"), {
      code: "PROVISIONING_ALREADY_IN_PROGRESS",
      statusCode: 409,
    }),
    {
      area: "new agent delivery test",
      operation: "verify business mapping and send owner/customer sample texts",
      whatFailed: "A newly built signup agent did not pass its mandatory text test",
      impact: "The number and assistant may exist, but the agent was not marked ready for customer calls.",
    }
  );
  assert.equal(incident.reasonCode, "DUPLICATE_OR_STATE_CONFLICT");
  assert.equal(incident.snapshot["Failure category"], "duplicate_conflict");
  assert.match(incident.whatFailed, /duplicate or conflicting signup/i);
  assert.doesNotMatch(incident.whatFailed, /mandatory text test/i);
  assert.match(incident.reason, /safety gate worked/i);
  assert.match(incident.nextAction, /archive or supersede stale duplicates/i);
});

test("unknown failures remain explicitly unconfirmed", () => {
  const classified = classifyOperationalError(new Error("unfamiliar result"), { operation: "new workflow" });
  assert.equal(classified.category, "unknown");
  assert.equal(classified.known, false);
  assert.match(classified.reason, /do not establish a specific cause/i);
});

test("runtime Telegram incidents include exact safe category and provider instructions", () => {
  const incident = buildRuntimeIncident(
    Object.assign(new Error("insufficient credits for private@example.com"), { statusCode: 402 }),
    { provider: "vapi", operation: "create assistant", route: "/api/signup" }
  );
  const serialized = JSON.stringify(incident);
  assert.equal(incident.reasonCode, "PROVIDER_ACCOUNT_FUNDING_REQUIRED");
  assert.equal(incident.snapshot["Failure category"], "platform_funding");
  assert.equal(incident.snapshot.Provider, "Vapi");
  assert.match(incident.nextAction, /Add funds.*Vapi Billing/i);
  assert.doesNotMatch(serialized, /private@example\.com/);
});

test("a generic route action cannot replace a known provider funding instruction", () => {
  const incident = buildRuntimeIncident(
    Object.assign(new Error("account balance is insufficient"), { statusCode: 402 }),
    {
      provider: "twilio",
      operation: "purchase Canadian number",
      reason: "The request failed for a generic reason.",
      nextAction: "Open generic logs and retry.",
    }
  );
  assert.match(incident.nextAction, /Add funds.*Twilio Billing/i);
  assert.doesNotMatch(incident.nextAction, /generic logs/i);
  assert.match(incident.reason, /Twilio account does not have enough/i);
  assert.doesNotMatch(incident.reason, /generic reason/i);
});
