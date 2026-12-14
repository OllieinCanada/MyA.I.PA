const PROVIDER_LABELS = Object.freeze({
  DATABASE: "Render PostgreSQL",
  DEEPGRAM: "Deepgram",
  MAKE: "Make.com",
  OPENAI: "OpenAI",
  SMTP: "email provider",
  STRIPE: "Stripe",
  TELEGRAM: "Telegram",
  TWILIO: "Twilio",
  VAPI: "Vapi",
});

const PROVIDER_DESTINATIONS = Object.freeze({
  DATABASE: "Render → PostgreSQL metrics and API logs",
  DEEPGRAM: "Deepgram Console → Usage, Billing, and API logs",
  MAKE: "Make.com → Signup scenario run history",
  OPENAI: "OpenAI Platform → Usage, Billing, and API logs",
  SMTP: "Configured email provider → Activity and authentication logs",
  STRIPE: "Stripe Dashboard → Payments and subscriptions",
  TELEGRAM: "Telegram Bot settings and My AI PA Telegram outbox",
  TWILIO: "Twilio Console → Billing, Monitor, and phone numbers",
  VAPI: "Vapi Dashboard → Billing, Logs, and phone numbers",
});

const TWILIO_CODE_CATEGORIES = Object.freeze({
  "10001": "account_access",
  "20003": "account_access",
  "20005": "account_access",
  "20404": "configuration",
  "21211": "configuration",
  "21265": "configuration",
  "21266": "configuration",
  "21268": "compliance",
  "21452": "inventory",
  "21608": "compliance",
  "21610": "compliance",
  "30003": "delivery",
  "30005": "delivery",
  "30006": "delivery",
  "30007": "compliance",
  "30008": "delivery",
  "30002": "account_access",
  "30034": "compliance",
  "63038": "rate_limit",
});

const TWILIO_CODE_GUIDANCE = Object.freeze({
  "21211": {
    reason: "Twilio rejected the destination because the To number is invalid or is not in full E.164 format.",
    nextAction: "Correct the destination to +country-code and subscriber number with no spaces or punctuation, then send one new message.",
  },
  "21265": {
    reason: "Twilio rejected the destination because the To value is a short code rather than a full recipient phone number.",
    nextAction: "Replace the short-code destination with the recipient's full SMS-capable phone number before retrying.",
  },
  "21266": {
    reason: "Twilio rejected the message because the To and From numbers are the same.",
    nextAction: "Correct the owner/customer routing so the assigned Twilio sender and recipient are different, then retry once.",
  },
  "21268": {
    reason: "Twilio does not allow messages to this premium-rate or information-service destination.",
    nextAction: "Do not retry this destination. Ask for a standard SMS-capable contact number and use that instead.",
  },
  "21608": {
    reason: "Twilio blocked the message because the recipient is unverified for the current account or the required Primary Compliance Profile is not approved.",
    nextAction: "Open Twilio Trust Hub and Verified Caller IDs. Complete the Primary Compliance Profile or verify this test recipient before sending again.",
  },
  "21610": {
    reason: "Twilio blocked the message because the recipient opted out of messages from this sender.",
    nextAction: "Do not bypass the opt-out. Use another permitted contact method unless the recipient explicitly opts back in through the supported flow.",
  },
  "30003": {
    reason: "Twilio could not deliver the message because the destination handset was unreachable.",
    nextAction: "Open Twilio Messaging logs to confirm code 30003, then verify the mobile number or use another permitted contact method. Retry only if the recipient confirms the handset can receive SMS.",
  },
  "30005": {
    reason: "Twilio could not deliver the message because the destination handset is unknown or may no longer exist.",
    nextAction: "Verify the recipient's current mobile number before sending another message.",
  },
  "30006": {
    reason: "Twilio could not deliver the message because the destination is a landline or its carrier cannot receive this SMS.",
    nextAction: "Do not keep retrying the same SMS. Confirm an SMS-capable mobile number or use another permitted contact method.",
  },
  "30007": {
    reason: "Twilio or the destination carrier filtered the message under messaging or carrier policy.",
    nextAction: "Review consent, content, sender verification, and Twilio Messaging logs. Correct the compliance cause before sending again.",
  },
  "30008": {
    reason: "Twilio received a generic carrier delivery failure without enough detail to identify a more specific cause.",
    nextAction: "Open Twilio Messaging logs, verify the handset and carrier path, and retry only after checking that this was not a persistent destination or sender issue.",
  },
  "30034": {
    reason: "Twilio blocked a US-bound message because the sending 10DLC number is not attached to an approved A2P campaign.",
    nextAction: "Complete A2P 10DLC registration and attach the sender to the approved Messaging Service before sending to US recipients again.",
  },
  "63038": {
    reason: "Twilio stopped outbound messages because the account reached its rolling daily message limit.",
    nextAction: "Pause outbound messages, review the Twilio usage limit and Primary Compliance Profile, then resume only after the rolling limit resets or Twilio raises it.",
  },
});

function normalizeToken(value, maxLength = 100) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]+/g, "_")
    .slice(0, maxLength);
}

function numericStatus(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isInteger(number) && number >= 100 && number <= 599) return number;
  }
  return 0;
}

function providerFromSource(source, code) {
  if (/\b(?:PRISMA|POSTGRES|POSTGRESQL|DATABASE)\b/i.test(source) || /^P\d{4}$/i.test(code)) return "DATABASE";
  if (/\bTWILIO\b/i.test(source) || TWILIO_CODE_CATEGORIES[code]) return "TWILIO";
  if (/\bVAPI\b/i.test(source)) return "VAPI";
  if (/\bMAKE(?:\.COM)?\b|MAKE_SIGNUP/i.test(source)) return "MAKE";
  if (/\bSTRIPE\b|CARD_DECLINED|PAYMENT_INTENT|INVOICE\.PAYMENT_FAILED/i.test(source)) return "STRIPE";
  if (/\bOPENAI\b|GPT[_ -]?\d|CHAT_COMPLETION/i.test(source)) return "OPENAI";
  if (/\bDEEPGRAM\b|NOVA[_ -]?3|FLUX/i.test(source)) return "DEEPGRAM";
  if (/\bTELEGRAM\b/i.test(source)) return "TELEGRAM";
  if (/\bSMTP\b|\bEAUTH\b|NODEMAILER|EMAIL PROVIDER/i.test(source)) return "SMTP";
  return "";
}

function providerDetails(error = {}, context = {}) {
  const nested = error?.response?.data && typeof error.response.data === "object" ? error.response.data : {};
  const code = normalizeToken(
    context.providerCode
      || error.providerCode
      || nested.code
      || nested?.error?.code
      || error.code
      || error?.cause?.code
  );
  const status = numericStatus(
    context.upstreamStatus,
    context.providerStatus,
    error.upstreamStatus,
    error.providerStatus,
    error.statusCode,
    error.status,
    error?.response?.status
  );
  const signal = normalizeToken(context.providerSignal || error.providerSignal);
  const source = [
    context.provider,
    context.operation,
    context.area,
    context.workflow,
    code,
    signal,
    error.name,
    error.message,
  ].filter(Boolean).join(" ");
  const explicitProvider = normalizeToken(context.provider || error.provider);
  const provider = PROVIDER_LABELS[explicitProvider]
    ? explicitProvider
    : providerFromSource(source, code);
  return { code, provider, signal, source, status };
}

function providerName(provider) {
  return PROVIDER_LABELS[provider] || "the affected provider";
}

function providerDestination(provider) {
  return PROVIDER_DESTINATIONS[provider] || "My AI PA admin → Needs Attention and provider logs";
}

function fundingDestination(provider) {
  if (provider === "TWILIO") return "Twilio Console → Billing overview";
  if (provider === "VAPI") return "Vapi Dashboard → Billing";
  if (provider === "OPENAI") return "OpenAI Platform → Billing and usage limits";
  if (provider === "DEEPGRAM") return "Deepgram Console → Billing and usage";
  if (provider === "MAKE") return "Make.com → Organization plan and usage";
  return providerDestination(provider);
}

function result(details, category, overrides = {}) {
  const provider = details.provider;
  const label = providerName(provider);
  return {
    known: category !== "unknown",
    category,
    provider,
    providerLabel: label,
    providerStatus: details.status || 0,
    providerCode: details.code || "",
    providerSignal: details.signal || "",
    signInDestination: providerDestination(provider),
    ...overrides,
  };
}

function classifyOperationalError(error = {}, context = {}) {
  const details = providerDetails(error, context);
  if (details.code === 'VAPI_CALL_SYNC_ROUTING_BLOCKED' && context.area === 'Vapi call sync background job') {
    return result({...details, provider:'VAPI'}, 'call_sync_routing', {
      reasonCode:'VAPI_CALL_SYNC_ROUTING_BLOCKED', retryable:false,
      reason:'Call sync refused records whose supplied provider identifiers could not be safely assigned to a business.',
      whatFailed:'Call sync is blocked by unresolved business routing',
      impact:'Some call records remain quarantined. This does not establish a failed conversation, text delivery, or provider outage.',
      nextAction:'Inspect the exact quarantined calls and registered identifiers. Verify customer ownership or independent test-call evidence before reconciliation; never guess a business, bypass routing, or replay calls and texts.',
    });
  }
  if (error.provisioningReceiptSaveFailed === true || details.code === 'PROVISIONING_RECEIPT_SAVE_FAILED') {
    return result({...details, provider:'DATABASE'}, 'provisioning_receipt_save', {
      reasonCode:'PROVISIONING_RECEIPT_SAVE_FAILED', retryable:false,
      reason:'The provider operation succeeded, but its completion receipt could not be saved.',
      whatFailed:'Saving the provisioning completion receipt failed',
      impact:'An existing provider resource needs reconciliation; later setup remains unverified.',
      nextAction:'Verify the existing resource and reconcile the exact signup receipt. Do not buy another number or replay signup.',
    });
  }
  const readiness=require('./smsDispatchReadiness').safeReadinessDiagnostic(error.readinessDiagnostic);
  if(readiness&&error.code===readiness.code)return result({...details,provider:'MYAIPA',code:readiness.code,status:readiness.httpStatus},'sms_backend_readiness',{
    reasonCode:readiness.code,providerLabel:'My AI PA SMS backend',retryable:false,
    reason:`My AI PA's SMS-backend readiness GET failed (${readiness.phase}${readiness.httpStatus?', HTTP '+readiness.httpStatus:''}; ${readiness.elapsedMs} ms / ${readiness.timeoutMs} ms limit). This does not prove a Vapi or Twilio message rejection.`,
    whatFailed:'The signup text-routing readiness check did not pass',
    impact:'Signup finalization is unverified. Existing delivered receipts and saved notification drafts remain separate evidence.',
    nextAction:'Inspect this exact signup and saved check timing. A read-only readiness check is safe; do not replay signup, provisioning or message sends.',
    signInDestination:'My AI PA signup tracker → Text routing; Render → request timing',
  });
  if (context.reasonCode === 'CALL_RECORD_SAVE_FAILED' || error.callPersistenceFailure === true) {
    return result(details, 'call_record_persistence', {
      reasonCode: 'CALL_RECORD_SAVE_FAILED', retryable: true,
      reason: 'The post-call database record could not be saved within the bounded recovery attempt. Conversation and SMS outcomes must be checked separately.',
      whatFailed: 'The post-call record could not be saved',
      impact: 'Call history and trial-usage reconciliation may be incomplete. This does not prove the conversation or texts failed.',
      nextAction: 'Match this exact Vapi call and provider receipts, then recover database-only ingestion. Do not resend texts, place another call or recreate signup.',
      signInDestination: 'My AI PA Admin → exact call; Render → API persistence timings; Vapi → exact call',
    });
  }
  if (context.reasonCode === 'VAPI_CALL_SYNC_DELAYED' && context.area === 'Vapi call sync background job') {
    return result(details, 'call_sync_delay', {
      reasonCode: 'VAPI_CALL_SYNC_DELAYED',
      reason: `Call-record synchronization did not finish (${normalizeToken(error?.code || error?.cause?.code || error?.name || 'UNKNOWN')}). The saved error needs review; this is not proof that a live call failed.`,
      retryable: true,
      nextAction: 'The next scheduled sync will try again. Investigate persistent delays; do not resend texts or redo signup. Only a complete sync confirms recovery.',
    });
  }
  const { code, provider, source, status } = details;
  const label = providerName(provider);
  const exactTwilio = provider === "TWILIO" ? TWILIO_CODE_GUIDANCE[code] : null;
  if (['SMS_CONFIRMATION_REJECTED', 'CALL_NOTIFICATION_UNCONFIRMED'].includes(code)) return result(details, 'call_notification_failure', {
    reasonCode: code, retryable: false,
    reason: code === 'SMS_CONFIRMATION_REJECTED'
      ? 'Vapi rejected the confirmation before notification execution. Neither message was submitted by this attempt.'
      : 'The conversation ended, but notification submission was not fully confirmed. A transport failure can leave an unknown outcome.',
    whatFailed: 'The call request did not complete its notification handoff',
    impact: 'A completed phone call does not prove the owner received the request or the customer received a text.',
    nextAction: 'Inspect this call’s unique tool results and Twilio message IDs. Only recover a proven pre-execution rejection after fresh consent; never blindly resend.',
    signInDestination: 'My AI PA Admin → exact call; Vapi → call tool results',
  });

  if (/^VOICE_(?:ASSISTANT_REQUEST_DEADLINE|TRIAL_RESERVATION_BUSY|ASSISTANT_SELECTION_FAILED|ROUTE_IDENTITY_UNPROVEN)$/.test(code)) {
    const timedOut = code === 'VOICE_ASSISTANT_REQUEST_DEADLINE';
    return result(details, 'voice_call_setup', {
      reasonCode: code,
      reason: timedOut
        ? 'The assistant-selection request exceeded the application call-setup time budget. This is not a duplicate signup or proof of insufficient credits.'
        : code === 'VOICE_TRIAL_RESERVATION_BUSY'
          ? 'The call could not reserve trial allowance promptly because its database reservation was busy. No late authorization was issued.'
          : code === 'VOICE_ROUTE_IDENTITY_UNPROVEN'
            ? 'The incoming phone route could not be matched to exactly one active business and assistant. The call was not authorized for an unproven identity.'
            : 'Vapi reported that assistant selection failed before an AI conversation began. The original webhook response and timing are needed to establish the precise cause.',
      retryable: false,
      whatFailed: 'The AI receptionist could not answer this call',
      impact: 'This caller did not reach the AI receptionist. Website health and a completed carrier leg do not prove successful answering.',
      nextAction: 'Open this call’s Vapi webhook response and Render stage timings. Repair the failed stage, then test once. Do not recreate the signup or buy another number.',
      signInDestination: 'Vapi → Logs → Webhooks → exact call; Render → API logs',
    });
  }

  if (code === 'CALL_RECORD_IDENTITY_CONFLICT'
    || (code === 'P2002' && (['Call', 'Caller'].includes(error?.meta?.modelName)
      || /twilioCallSid|externalProvider|externalId/.test(String(error?.meta?.target || ''))))) {
    return result(details, 'call_record_conflict', {
      reasonCode: code === 'CALL_RECORD_IDENTITY_CONFLICT' ? code : 'CALL_RECORD_DUPLICATE_WRITE_FAILED',
      reason: 'Call/caller persistence could not reconcile the saved identifiers safely. This is a call-record problem, not evidence of duplicate customer signup or the cause of an earlier answering failure.',
      retryable: false,
      whatFailed: 'A call record could not be saved safely',
      impact: 'Call history or usage reconciliation may be incomplete. Answering must be checked separately using the provider call result.',
      nextAction: 'Match the Vapi ID, Twilio SID, business and caller, then reconcile database-only ingestion. Do not archive a signup, replace its assistant or resend texts.',
      signInDestination: 'My AI PA Admin → exact call; Render → PostgreSQL and API logs',
    });
  }

  if (["AGENT_TEST_SETUP_INCOMPLETE", "AGENT_TEST_SIGNUP_ATTEMPT_MISSING"].includes(code)) {
    return result(details, "signup_identity_defect", {
      reasonCode: code,
      reason: code === "AGENT_TEST_SIGNUP_ATTEMPT_MISSING"
        ? "The pre-delivery test could not find the exact signup attempt. My AI PA refused to borrow another signup that happened to use the same email."
        : "The pre-delivery test received a signup record without the exact owner, phone, and assistant identity. This is an application record-selection defect, not evidence of a Twilio billing problem.",
      retryable: false,
      whatFailed: "The exact signup identity could not be proven before delivery",
      impact: "The agent remains contained and is not marked ready for customer calls.",
      nextAction: "Repair the exact-attempt lookup, verify its saved owner/phone/assistant pairing, and rerun only that same signup attempt.",
      signInDestination: "My AI PA Admin → Needs Attention → exact signup attempt",
    });
  }

  if (code === "SIGNUP_RECOVERY_VAPI_BINDING_MISMATCH") {
    return result(details, "signup_route_reconciliation_defect", {
      reasonCode: code,
      reason: "The guarded recovery saw a Vapi route that did not match its expected direct binding. A protected trial-gate route must be verified against its saved gate configuration before it is called a mismatch.",
      retryable: false,
      whatFailed: "The signup recovery could not prove the phone-to-assistant route",
      impact: "Recovery stopped before rewiring a phone or changing another customer's assistant.",
      nextAction: "Verify the exact phone, assistant, business, and protected trial-gate record together. Accept only an exact direct or trial-gate match.",
      signInDestination: "My AI PA Admin → Needs Attention → exact signup route",
    });
  }

  if (provider === 'DATABASE' && code === 'P2028'
    && context.reasonCode === 'PROVIDER_STATUS_SAVE_TIMEOUT'
    && context.route === '/background/public-provider-status') {
    return result(details, 'public_status_persistence', {
      reasonCode: 'PROVIDER_STATUS_SAVE_TIMEOUT',
      reason: 'Saving public provider-status observations exceeded the database transaction budget.',
      retryable: true,
      whatFailed: 'Public maintenance information could not be saved',
      impact: 'Maintenance information may be stale; no customer failure or external mutation is established.',
      nextAction: 'Inspect public-status persistence and its bounded scheduled refresh. Do not replay customer operations. An isolated code investigation may propose a tested draft only.',
    });
  }

  if (provider === 'DATABASE' && code === 'P2028') {
    return result(details, 'database_transaction_timeout', {
      reasonCode: 'DATABASE_TRANSACTION_TIMEOUT',
      reason: 'A database transaction exceeded its safe time limit or was already closed. This is not proof that a text failed to send.',
      retryable: true,
      whatFailed: 'The database transaction did not complete within its time limit',
      impact: 'Saved delivery processing may be delayed. A provider action must be reconciled before any resend.',
      nextAction: 'Check receipt backlog, worker leases and database latency; retry only database work and verify provider receipts before replaying any external action.',
    });
  }

  if (
    provider === "DATABASE"
    && /FAILED TO DESERIALIZE COLUMN OF TYPE ['\"]?VOID/i.test(source)
  ) {
    return result(details, "database_implementation", {
      reasonCode: "DATABASE_QUERY_IMPLEMENTATION_FAILED",
      reason: "A production database query returned a PostgreSQL value that Prisma could not deserialize. The duplicate-protection lock stopped before any provider work could be trusted.",
      retryable: false,
      whatFailed: "The database-backed duplicate-protection lock failed",
      impact: "The operation was stopped before its protected work completed. A retry must wait for a code fix so it cannot create duplicate paid resources.",
      nextAction: "Deploy the supported advisory-lock query, verify the database-backed idempotency tests, then rerun one guarded canary.",
    });
  }

  if (
    provider === "DATABASE"
    && (/^(?:P1001|P1002|P1017|DATABASE_UNAVAILABLE)$/i.test(code)
      || /DATABASE (?:IS )?(?:UNAVAILABLE|UNREACHABLE)|CAN(?:NOT|'T) REACH (?:THE )?DATABASE/i.test(source))
  ) {
    return result(details, "database_unavailable", {
      reasonCode: "DATABASE_UNAVAILABLE",
      reason: "My AI PA could not establish or keep a usable connection to the production database.",
      retryable: true,
      whatFailed: "The production database connection failed",
      impact: "The affected operation stopped because its durable state could not be read or saved safely.",
      nextAction: "Check Render PostgreSQL status, connections, and API logs. Retry only after database readiness is healthy.",
    });
  }

  if (
    /(?:_NOT_CONFIGURED|_CONFIGURATION_MISSING|_INVALID_URL|_REQUIRED)$/i.test(code)
    || /NOT CONFIGURED|CONFIGURATION (?:IS )?MISSING|MISSING REQUIRED|INVALID (?:WEBHOOK )?URL/i.test(source)
  ) {
    return result(details, "configuration", {
      reasonCode: "PROVIDER_CONFIGURATION_INVALID",
      reason: `${label} is missing a required My AI PA configuration value or received an invalid one.`,
      retryable: false,
      whatFailed: `${label} configuration validation failed`,
      impact: "The provider operation did not start successfully.",
      nextAction: `Compare the Render environment and ${label} configuration with the production checklist, correct the missing or invalid value, redeploy if needed, then retry once.`,
      signInDestination: `Render → Environment; then ${providerDestination(provider)}`,
    });
  }

  if (provider === "STRIPE" && (
    status === 402
    ||
    /^(?:CARD_DECLINED|INSUFFICIENT_FUNDS|BALANCE_INSUFFICIENT|INVOICE.PAYMENT_FAILED|PAYMENT_FAILED)$/i.test(code)
    || /CARD (?:WAS )?DECLINED|CUSTOMER(?:'S)? PAYMENT|INVOICE\.PAYMENT_FAILED|INSUFFICIENT FUNDS/i.test(source)
  )) {
    return result(details, "customer_payment", {
      reasonCode: "CUSTOMER_PAYMENT_FAILED",
      reason: "The customer's Stripe payment failed or was declined. This is separate from My AI PA's Twilio and Vapi balances.",
      retryable: false,
      whatFailed: "The customer payment did not complete",
      impact: "The related paid signup or subscription step cannot be treated as complete.",
      nextAction: "Review the payment or decline in Stripe. Do not add funds to Vapi or Twilio for this issue; have the customer update their payment method if Stripe requires it.",
      signInDestination: "Stripe Dashboard → Payments and subscriptions",
    });
  }

  const platformFundingProvider = ["TWILIO", "VAPI", "OPENAI", "DEEPGRAM", "MAKE"].includes(provider);
  if (
    platformFundingProvider
    && (
      status === 402
      || /^(?:INSUFFICIENT_FUNDS|INSUFFICIENT_BALANCE|INSUFFICIENT_QUOTA|BALANCE_INSUFFICIENT|BILLING_HARD_LIMIT_REACHED|BILLING_LIMIT_REACHED|CREDITS_EXHAUSTED|PAYMENT_REQUIRED)$/i.test(code)
      || /TWILIO_BILLING_RESTRICTED|INSUFFICIENT (?:FUNDS|BALANCE|CREDITS)|ACCOUNT BALANCE|ADD FUNDS|BILLING QUOTA|PAYMENT REQUIRED|OUT OF CREDITS/i.test(source)
    )
  ) {
    return result(details, "platform_funding", {
      reasonCode: "PROVIDER_ACCOUNT_FUNDING_REQUIRED",
      reason: `My AI PA's ${label} account does not have enough funds or credits for this operation.`,
      retryable: false,
      whatFailed: `${label} stopped the operation because the platform account needs funds`,
      impact: "The provider action did not complete, so setup or service remains safely incomplete.",
      nextAction: `Add funds or credits in ${label} Billing, confirm the account is active, then retry the operation once.`,
      signInDestination: fundingDestination(provider),
    });
  }

  if (
    provider === "TWILIO"
    && (
      status === 401
      || code === "20003"
      || TWILIO_CODE_CATEGORIES[code] === "account_access"
      || /TWILIO_ACCOUNT_(?:ACCESS_AMBIGUOUS|INACTIVE_OR_SUSPENDED)/i.test(source)
    )
  ) {
    return result(details, "account_access", {
      reasonCode: "TWILIO_ACCOUNT_ACCESS_REJECTED",
      reason: "Twilio denied access to the account. This response can mean the account is suspended or closed, including for billing, and does not by itself prove that the credentials are wrong.",
      retryable: false,
      whatFailed: "Twilio account access was rejected",
      impact: "Twilio calls, messages, number management, or reporting may remain unavailable until the account restriction is resolved.",
      nextAction: "First open Twilio Billing and confirm the balance and payment state, then confirm Account status is active. If billing is healthy but the account remains suspended, follow Twilio Support's reactivation guidance. Only when billing is healthy and Account status is active should you verify or rotate the Twilio credential in Render, redeploy, and retry once.",
      signInDestination: "Twilio Console → Billing overview and Account status; then Render → Environment only if Billing is healthy",
    });
  }

  if (
    status === 401
    || /^(?:20003|EAUTH|SMTP_AUTH_FAILED|AUTHENTICATION_FAILED|AUTH_FAILED|INVALID_API_KEY|UNAUTHORIZED)$/i.test(code)
    || /UNAUTHORI[ZS]ED|INVALID API KEY|INVALID CREDENTIAL|AUTHENTICATION FAILED|SMTP 535/i.test(source)
  ) {
    return result(details, "authentication", {
      reasonCode: "PROVIDER_AUTHENTICATION_FAILED",
      reason: `${label} rejected My AI PA's configured credential.`,
      retryable: false,
      whatFailed: `${label} authentication failed`,
      impact: "The provider operation was rejected before My AI PA could verify completion.",
      nextAction: `Verify the active ${label} credential in Render and the provider dashboard. Rotate it only if required, redeploy, then retry once.`,
      signInDestination: `Render → Environment; then ${providerDestination(provider)}`,
    });
  }

  if (
    status === 429
    || TWILIO_CODE_CATEGORIES[code] === "rate_limit"
    || /SMTP_RATE_LIMITED|RATE[_ -]?LIMIT|TOO MANY REQUESTS|CONCURRENCY LIMIT|RETRY_AFTER|QUOTA EXCEEDED/i.test(source)
  ) {
    return result(details, "rate_limit", {
      reasonCode: "PROVIDER_RATE_LIMITED",
      reason: exactTwilio?.reason || `${label} temporarily refused the operation because a request, usage, or concurrency limit was reached. This alone does not prove a billing problem.`,
      retryable: true,
      whatFailed: `${label} rate-limited the operation`,
      impact: "The operation did not complete during this attempt.",
      nextAction: exactTwilio?.nextAction || `Check ${label} usage and concurrency, wait for the provider retry window, verify no duplicate resource was created, then retry once.`,
    });
  }

  if (
    TWILIO_CODE_CATEGORIES[code] === "inventory"
    || /CANADIAN_NUMBER_INVENTORY_UNAVAILABLE|TWILIO_NUMBER_UNAVAILABLE|NO (?:PHONE )?NUMBERS? AVAILABLE|INVENTORY UNAVAILABLE/i.test(source)
  ) {
    return result(details, "inventory", {
      reasonCode: "PROVIDER_INVENTORY_UNAVAILABLE",
      reason: `${label} could not supply a valid number or resource from the required inventory.`,
      retryable: true,
      whatFailed: `${label} inventory could not satisfy the request`,
      impact: "No substitute resource should be presented as ready.",
      nextAction: "Check Canadian inventory and the approved regional fallback. Retry only with a valid Canadian result; never substitute an unintended country or territory.",
    });
  }

  if (
    /^(?:ABORT_ERR|ABORTERROR|ETIMEDOUT|SMTP_TIMEOUT|TIMEOUTERROR|HTTP_TIMEOUT|FETCH_TIMEOUT|REQUEST_TIMEOUT|MAKE_SIGNUP_TIMEOUT)$/i.test(code)
    || /\bTIMED? OUT\b|TIMEOUT|ABORTERROR/i.test(source)
  ) {
    return result(details, "timeout", {
      reasonCode: "PROVIDER_TIMEOUT",
      reason: `${label} did not answer before the safe timeout expired.`,
      retryable: true,
      whatFailed: `${label} timed out`,
      impact: "Completion is unknown, so retrying without reconciliation could duplicate a provider action.",
      nextAction: `Check ${label} status and logs, reconcile whether a resource was already created, then retry once only if the durable state is safe.`,
    });
  }

  if (
    /^(?:UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|SMTP_CONNECTION_FAILED|MAKE_SIGNUP_UNREACHABLE)$/i.test(code)
    || /UND_ERR_SOCKET|OTHER SIDE CLOSED|CONNECTION (?:RESET|REFUSED)|DNS|COULD NOT BE REACHED|NETWORK (?:ERROR|FAIL)/i.test(source)
  ) {
    return result(details, "network", {
      reasonCode: "PROVIDER_CONNECTION_FAILED",
      reason: `My AI PA could not establish or keep a network connection to ${label}.`,
      retryable: true,
      whatFailed: `The connection to ${label} failed`,
      impact: "The provider result could not be verified during this attempt.",
      nextAction: `Check ${label} and Render network status, reconcile any possible partial provider action, then retry once.`,
    });
  }

  if (provider && [500, 502, 503, 504].includes(status)) {
    return result(details, "provider_outage", {
      reasonCode: "PROVIDER_UNAVAILABLE",
      reason: `${label} returned a server-availability failure.`,
      retryable: true,
      whatFailed: `${label} was unavailable`,
      impact: "The provider operation did not return a verified successful result.",
      nextAction: `Check ${label} status and logs, confirm no partial resource exists, then retry after service recovery.`,
    });
  }

  if (
    status === 409
    || /^(?:P2002|P2034|PROVISIONING_ALREADY_IN_PROGRESS|PROVISIONING_CONTEXT_MISMATCH|VAPI_.*_RECONCILIATION_AMBIGUOUS)$/i.test(code)
    || /DUPLICATE|ALREADY IN PROGRESS|CONTEXT MISMATCH|RECONCILIATION AMBIGUOUS|CONFLICT/i.test(source)
  ) {
    return result(details, "duplicate_conflict", {
      reasonCode: "DUPLICATE_OR_STATE_CONFLICT",
      reason: "The safety gate worked: My AI PA found duplicate, concurrent, or conflicting signup state and stopped before pretending the agent was ready. This is not proof that the SMS text test itself is broken.",
      retryable: false,
      whatFailed: "A duplicate or conflicting signup was safely held before going live",
      impact: "The customer is not live yet, but the stop prevents duplicate phone numbers, assistants, billing actions, or wrong-customer routing.",
      nextAction: "Pick the one canonical signup, archive or supersede stale duplicates, verify its saved phone and assistant pairing, then rerun only that one guarded setup/test.",
    });
  }

  if (
    status === 403
    || TWILIO_CODE_CATEGORIES[code] === "compliance"
    || /SMS_RECIPIENT_SUPPRESSED|OPTED OUT|CARRIER FILTER|COMPLIANCE|PERMISSION DENIED|FORBIDDEN/i.test(source)
  ) {
    return result(details, "permission_or_compliance", {
      reasonCode: "PROVIDER_PERMISSION_OR_COMPLIANCE_BLOCK",
      reason: exactTwilio?.reason || `${label} blocked the operation because of a permission, consent, or compliance rule.`,
      retryable: false,
      whatFailed: `${label} blocked the operation`,
      impact: "The provider action did not complete and must not be bypassed automatically.",
      nextAction: exactTwilio?.nextAction || `Open ${label} compliance or permission details, correct the authorized configuration or consent state, then retry only if permitted.`,
    });
  }

  if (
    TWILIO_CODE_CATEGORIES[code] === "delivery"
    || /^(?:SMTP_RECIPIENT_REJECTED|SMTP_DELIVERY_FAILED)$/i.test(code)
    || /MESSAGE (?:FAILED|UNDELIVERED)|DELIVERY (?:FAILED|FAILURE)|UNREACHABLE HANDSET|UNKNOWN DESTINATION|LANDLINE/i.test(source)
  ) {
    return result(details, "delivery", {
      reasonCode: "MESSAGE_DELIVERY_FAILED",
      reason: exactTwilio?.reason || `${label} accepted the message attempt but could not deliver it to the destination.`,
      retryable: false,
      whatFailed: "A text-message delivery failed",
      impact: "The intended recipient may not have received the message.",
      nextAction: exactTwilio?.nextAction || `Review the allowlisted delivery code in ${label}, verify the destination and consent state, then choose a safe follow-up method.`,
      signInDestination: provider === "TWILIO"
        ? "Twilio Console → Monitor → Messaging logs"
        : providerDestination(provider),
    });
  }

  if (
    [400, 404, 422].includes(status)
    || TWILIO_CODE_CATEGORIES[code] === "configuration"
    || /(?:_NOT_CONFIGURED|_INVALID_URL|_REQUIRED|INVALID REQUEST|MISSING REQUIRED|RESOURCE NOT FOUND)$/i.test(code)
    || /NOT CONFIGURED|INVALID (?:URL|REQUEST|NUMBER)|MISSING REQUIRED|COULD NOT FIND THE REQUESTED RESOURCE/i.test(source)
  ) {
    return result(details, "configuration", {
      reasonCode: "PROVIDER_CONFIGURATION_INVALID",
      reason: exactTwilio?.reason || `${label} rejected a missing, invalid, or unsupported configuration value.`,
      retryable: false,
      whatFailed: `${label} configuration or request validation failed`,
      impact: "The provider operation did not complete.",
      nextAction: exactTwilio?.nextAction || `Compare the Render environment and ${label} configuration with the expected production contract, correct the invalid value, redeploy if needed, then retry once.`,
    });
  }

  return result(details, "unknown", {
    reasonCode: "UNKNOWN_OPERATIONAL_FAILURE",
    reason: "The available safe diagnostics do not establish a specific cause. Billing, credentials, provider availability, and configuration must each be checked before retrying.",
    retryable: false,
    whatFailed: context.whatFailed || "A My AI PA operation failed for an unconfirmed reason",
    impact: "The affected operation did not finish and its provider state may need reconciliation.",
    nextAction: "Open the exact incident and provider-safe logs. Confirm the failed stage and provider state before changing funds, credentials, configuration, or retrying.",
  });
}

module.exports = {
  PROVIDER_DESTINATIONS,
  PROVIDER_LABELS,
  TWILIO_CODE_CATEGORIES,
  TWILIO_CODE_GUIDANCE,
  classifyOperationalError,
  normalizeToken,
};
