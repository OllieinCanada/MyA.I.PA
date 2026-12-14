const { noticeRequest } = require('./telegramNotice');
const MAX_TELEGRAM_TEXT_LENGTH = 950;

const INCIDENT_REASON_CATALOG = Object.freeze({
  PROVISIONING_RECEIPT_SAVE_FAILED: 'The provider operation succeeded, but My AI PA could not save its completion receipt. Reconcile the existing resource; do not repeat the provider action.',
  SIGNUP_VALIDATION_FAILED: "The signup did not pass the required validation checks.",
  SIGNUP_DUPLICATE: "A matching signup already exists, so automatic setup was stopped to prevent duplicate resources or charges.",
  SIGNUP_VERIFICATION_REQUIRED: "The signup is waiting for the required customer verification.",
  SIGNUP_VERIFICATION_EXPIRED: "The signup verification expired before setup could continue.",
  SIGNUP_REVIEW_REQUIRED: "The signup was held for manual review before any live resources were created.",
  SIGNUP_PROVISIONING_FAILED: "The signup reached provisioning, but setup did not complete.",
  SIGNUP_PROVISIONING_PENDING: "Provisioning has not returned a verified phone number and assistant yet.",
  SIGNUP_COMPLETION_DELIVERY_FAILED: "The assigned number is ready, but the setup-complete message could not be delivered to the customer.",
  SIGNUP_COMPLETION_NO_DELIVERY_CHANNEL: "The assigned number is ready, but no customer SMS or email delivery channel was available.",
  SMTP_NOT_CONFIGURED: "The assigned number is ready, but setup-complete email delivery is not configured.",
  SMTP_AUTH_FAILED: "The assigned number is ready, but the email provider rejected My AI PA's configured credential.",
  SMTP_RECIPIENT_REJECTED: "The assigned number is ready, but the email provider rejected the customer's email destination.",
  SMTP_TIMEOUT: "The assigned number is ready, but the email provider did not respond before the delivery timeout.",
  SMTP_CONNECTION_FAILED: "The assigned number is ready, but My AI PA could not connect to the email provider.",
  MANUAL_APPROVAL_ENABLED: "Automatic provisioning is paused, so this signup requires an approved manual review.",
  MAKE_SIGNUP_INVALID_URL: "The configured signup automation URL is missing or invalid.",
  MAKE_SIGNUP_TIMEOUT: "The signup automation did not answer before the request timed out.",
  MAKE_SIGNUP_UNREACHABLE: "The signup automation could not be reached.",
  MAKE_SIGNUP_REJECTED: "The signup automation explicitly rejected the provisioning request.",
  SIGNUP_BUSINESS_MIGRATION_REQUIRED: "An older active setup owns resources. Reconcile it before creating another.",
  SIGNUP_ARCHIVED_RESOURCES_STILL_OWNED: "The old signup is archived, but its phone, assistant or billing still exists. Reconcile it first.",
  SIGNUP_ARCHIVED_RESOURCES_UNVERIFIED: "The old signup is archived. Its live resources could not be checked; setup paused to prevent duplicates.",
  MAKE_SIGNUP_RESPONSE_EMPTY: "The signup automation returned an empty response, so no setup success could be verified.",
  MAKE_SIGNUP_RESPONSE_INCOMPLETE: "The signup automation responded without all verified phone and assistant identifiers.",
  PHONE_NUMBER_PENDING: "A callable Canadian forwarding number has not been verified yet.",
  CANADIAN_PHONE_REQUIRED: "The assigned number failed the Canadian-number safety check.",
  PHONE_VALIDATION_UNAVAILABLE: "The assigned number could not be validated with the configured phone providers.",
  PHONE_NOT_OWNED: "The assigned number was not confirmed in the My AI PA Twilio account.",
  VOICE_ROUTING_MISSING: "The assigned number was not confirmed with the required voice routing.",
  VAPI_BUSINESS_ROUTE_REQUIRED: "The call result did not include a trusted business or mapped call route, so My AI PA stopped before creating a lead.",
  VAPI_BUSINESS_ROUTE_INVALID: "The call result included an invalid business route, so My AI PA rejected it.",
  VAPI_BUSINESS_ROUTE_NOT_FOUND: "The routed business does not exist, so My AI PA stopped before creating a lead.",
  VAPI_BUSINESS_ROUTE_CONFLICT: "The supplied business and call ownership resolved to different customers, so My AI PA blocked the cross-business handoff.",
  VAPI_BUSINESS_ROUTE_UNAVAILABLE: "The business-routing validation service was unavailable, so My AI PA stopped before creating a lead.",
  VAPI_CALL_ROUTE_NOT_FOUND: "The supplied call could not be matched to a stored or mapped business, so My AI PA stopped before creating a lead.",
  PROVISIONING_NOT_READY: "Provisioning did not produce a verified phone and assistant before the safety timeout.",
  PAYMENT_FAILED: "The payment attempt was marked as failed.",
  SMS_ROUTING_FAILED: "The signup's SMS routing could not be verified.",
  SMS_DISPATCH_READINESS_TIMEOUT: "My AI PA's SMS-backend readiness check timed out. This does not prove that Vapi or Twilio rejected a message.",
  SMS_DISPATCH_READINESS_UNAVAILABLE: "My AI PA's SMS-backend readiness check could not connect. No sending readiness was verified.",
  SMS_DISPATCH_READINESS_HTTP_ERROR: "My AI PA's SMS-backend readiness check received an unsuccessful HTTP response. Inspect the saved status and timing.",
  SMS_DISPATCH_READINESS_INVALID_RESPONSE: "My AI PA's SMS-backend readiness check returned an unreadable response. Sending readiness remains unverified.",
  SMS_DISPATCH_READINESS_UNREADY: "My AI PA's SMS backend did not confirm its required readiness contract. Draft saving is not automatic text delivery.",
  OWNER_TEXT_DELIVERY_FAILED: "The owner lead-summary text ended in a failed delivery state.",
  OWNER_TEXT_RETRY_DUE: "The owner lead-summary text did not complete and is eligible for a guarded retry.",
  CALL_TEXT_RESULT_INCOMPLETE: "One or more expected call follow-up texts did not return a successful result.",
  CALL_TOOL_EXECUTION_FAILED: "A call-side action stopped before it completed.",
  CALL_TOOL_EXECUTION_STUCK: "A call-side action remained in progress beyond the safety window.",
  DATABASE_UNAVAILABLE: "The application could not reach its production database.",
  DATABASE_QUERY_IMPLEMENTATION_FAILED: "A database query could not be processed safely by the application, so the protected operation stopped.",
  DATABASE_TRANSACTION_TIMEOUT: 'A database transaction exceeded its safe time limit. Check saved work before repeating any provider action.',
  AGENT_TEST_SETUP_INCOMPLETE: "The pre-delivery test received a signup record that did not contain the exact owner, AI number, and assistant pairing.",
  AGENT_TEST_SIGNUP_ATTEMPT_MISSING: "The pre-delivery test could not find the exact signup attempt and refused to use another record with the same email.",
  SIGNUP_RECOVERY_VAPI_BINDING_MISMATCH: "The guarded recovery could not prove that the live Vapi route belongs to the expected phone, assistant, and business.",
  PROVIDER_ACCOUNT_FUNDING_REQUIRED: "The affected provider explicitly reported that the My AI PA platform account needs funds or credits.",
  TWILIO_ACCOUNT_ACCESS_REJECTED: "Twilio denied account access. Check Twilio Billing and Account status first because a suspended or unpaid account can look like a credential failure.",
  CUSTOMER_PAYMENT_FAILED: "The customer's Stripe payment failed. This is not a Twilio or Vapi account-funding issue.",
  PROVIDER_AUTHENTICATION_FAILED: "The affected provider rejected My AI PA's configured credential.",
  PROVIDER_INVENTORY_UNAVAILABLE: "The affected provider could not supply a valid resource from the required inventory.",
  LOCAL_CANADIAN_NUMBER_INVENTORY_UNAVAILABLE: "Twilio could not supply a voice and SMS-capable Canadian number in the business's required local area code.",
  PROVISIONED_NUMBER_AREA_CODE_MISMATCH: "The existing provisioned number does not match the business's required local area code, so My AI PA stopped before creating another paid number.",
  PROVIDER_CONNECTION_FAILED: "My AI PA could not establish or keep a network connection to the affected provider.",
  DUPLICATE_OR_STATE_CONFLICT: "My AI PA stopped because durable state indicates a duplicate, concurrent operation, or conflicting provisioning context.",
  PROVIDER_PERMISSION_OR_COMPLIANCE_BLOCK: "The affected provider blocked the operation because of a permission, consent, or compliance rule.",
  PROVIDER_CONFIGURATION_INVALID: "The affected provider rejected a missing, invalid, or unsupported configuration value.",
  MESSAGE_DELIVERY_FAILED: "The provider accepted the message attempt but could not deliver it to the destination.",
  UNKNOWN_OPERATIONAL_FAILURE: "The available safe diagnostics do not establish a specific cause.",
  VAPI_CALL_SYNC_ROUTING_BLOCKED: "Call sync stopped because supplied call identifiers could not be matched safely to a business. The affected calls remain quarantined.",
  SERVICE_TIMEOUT: "The monitored service did not answer before the health check timed out.",
  SERVICE_UNREACHABLE: "The monitored service could not be reached.",
  INVALID_HEALTH_RESPONSE: "The monitored health endpoint responded without confirming that the service was healthy.",
  TWILIO_AUTH_FAILED: "Twilio rejected the configured credentials.",
  TWILIO_AUTHENTICATION_FAILED: "Twilio rejected the configured credentials.",
  "20003": "Twilio denied account access. Check Billing and Account status first; this response can also result from invalid credentials.",
  TWILIO_RESOURCE_NOT_FOUND: "Twilio could not find the requested resource.",
  "20404": "Twilio could not find the requested resource.",
  TWILIO_INVALID_PHONE_NUMBER: "Twilio rejected an invalid telephone number.",
  "21211": "Twilio rejected an invalid destination telephone number.",
  TWILIO_NUMBER_UNAVAILABLE: "Twilio could not find an available number matching the requested area.",
  "21452": "Twilio could not find an available number matching the requested area.",
  TWILIO_SMS_OPTED_OUT: "Twilio blocked the message because the recipient previously opted out.",
  "21610": "Twilio blocked the message because the recipient previously opted out.",
  TWILIO_MESSAGE_UNDELIVERED: "Twilio could not deliver the message to the destination handset.",
  "30003": "Twilio could not reach the destination handset.",
  "30005": "Twilio reported an unknown destination handset.",
  "30006": "Twilio reported a landline or unreachable destination.",
  "30007": "Twilio or the carrier filtered the message.",
  "30008": "Twilio could not confirm a more specific delivery failure.",
  PROVIDER_AUTH_FAILED: "The provider rejected the configured credentials.",
  PROVIDER_RATE_LIMITED: "The provider temporarily rejected the request because its request limit was reached.",
  PROVIDER_REJECTED: "The provider rejected the request.",
  PROVIDER_UNAVAILABLE: "The provider was unavailable when My AI PA attempted the operation.",
  PROVIDER_TIMEOUT: "The provider did not answer before the request timed out.",
  HTTP_TIMEOUT: "The remote service did not answer before the HTTP request timed out.",
  FETCH_TIMEOUT: "The remote service did not answer before the request timed out.",
  REQUEST_TIMEOUT: "The remote service did not answer before the request timed out.",
  ETIMEDOUT: "The network request timed out before a response was received.",
  ABORT_ERR: "The request was stopped after exceeding its allowed response time.",
  ABORTERROR: "The request was stopped after exceeding its allowed response time.",
  FATAL_PROCESS_ERROR: "The My AI PA API process stopped unexpectedly and was restarted by the hosting platform.",
  TELEGRAM_OUTBOX_DELIVERY_RETRYING: "Telegram did not accept a saved incident alert, so My AI PA kept it on disk for automatic retry.",
  TELEGRAM_OUTBOX_MESSAGE_REJECTED: "Telegram rejected a saved incident alert because the message format was not accepted.",
  TELEGRAM_OUTBOX_DRAIN_FAILED: "My AI PA could not process its saved Telegram incident queue.",
  TELEGRAM_OUTBOX_CAPACITY_EXCEEDED: "The saved Telegram incident queue reached its safety limit. Existing alerts were preserved instead of being silently deleted.",
});

function normalizeReasonCode(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100);
}

function capText(value, maxLength, suffix = "…") {
  const text = String(value || "");
  const limit = Math.max(1, Number(maxLength) || 1);
  if (text.length <= limit) return text;
  if (limit <= suffix.length) return text.slice(0, limit);
  return `${text.slice(0, limit - suffix.length).trimEnd()}${suffix}`;
}

function stripUrlQueries(value) {
  let text = String(value || "");
  text = text.replace(/https?:\/\/[^\s<>"']+/gi, (rawUrl) => {
    const punctuation = rawUrl.match(/[),.;!?]+$/)?.[0] || "";
    const candidate = punctuation ? rawUrl.slice(0, -punctuation.length) : rawUrl;
    try {
      const url = new URL(candidate);
      url.username = "";
      url.password = "";
      url.search = "";
      url.hash = "";
      return `${url.toString()}${punctuation}`;
    } catch (_error) {
      return rawUrl.replace(/\?.*$/, "?[query removed]");
    }
  });
  return text
    .replace(/(^|\s)(\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+)\?[^\s]+/g, "$1$2?[query removed]")
    .replace(/\?[A-Za-z0-9_.%-]+=[^\s]+/g, "?[query removed]");
}

function redactIncidentText(value, options = {}) {
  // Credentials must be removed before broader patterns (such as a street
  // address) can consume the credential label and leave its value exposed.
  value = String(value == null ? "" : value)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "[identifier removed]")
    .replace(/\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/gi, "[postal code removed]")
    .replace(/"([a-z0-9_.-]*(?:token|secret|password|cookie|authorization|api[_ -]?key|private[_ -]?key|database[_ -]?url|connection[_ -]?string)[a-z0-9_.-]*)"\s*:\s*"[^"\r\n]*"/gi, '"$1":"[removed]"')
    .replace(/'([a-z0-9_.-]*(?:token|secret|password|cookie|authorization|api[_ -]?key|private[_ -]?key|database[_ -]?url|connection[_ -]?string)[a-z0-9_.-]*)'\s*:\s*'[^'\r\n]*'/gi, "'$1':'[removed]'")
    .replace(/\bauthorization\b\s*[:=]\s*(?:bearer|basic)\s+[^\s,;]+/gi, "Authorization: [removed]")
    .replace(/\b([a-z0-9_.-]*(?:token|secret|password|cookie|authorization|api[_ -]?key|private[_ -]?key|database[_ -]?url|connection[_ -]?string)[a-z0-9_.-]*)\b(\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi, "$1$2[removed]")
    .replace(/\b((?:https?|ftp|postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss):\/\/)[^@\s/]+@/gi, "$1[credentials removed]@");
  const multiline = Boolean(options.multiline);
  const maxLength = Math.max(1, Number(options.maxLength) || 1_200);
  let text = stripUrlQueries(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email removed]")
    .replace(/(?:\+?1[\s.-]?)?\(?[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "[phone removed]")
    .replace(/\+\d{8,15}\b/g, "[phone removed]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "[identifier removed]")
    .replace(/\b[A-Z]{2}[A-F0-9]{32}\b/gi, "[provider id removed]")
    .replace(/\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|boulevard|blvd|court|ct|way|place|pl|highway|hwy)\b(?:\s*,?\s*[A-Za-z.'-]+(?:\s+[A-Za-z.'-]+){0,3})?/gi, "[street address removed]")
    .replace(/\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/gi, "[postal code removed]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[token removed]")
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, "[token removed]")
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{12,}\b/gi, "[secret removed]")
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/gi, "[secret removed]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}={0,2}/gi, "Bearer [token removed]")
    .replace(/\b(authorization|auth[_ -]?token|access[_ -]?token|refresh[_ -]?token|api[_ -]?key|api[_ -]?secret|client[_ -]?secret|password|secret|token)\b(\s*[:=]\s*)(?:["']?)[^\s,;"']{4,}(?:["']?)/gi, "$1$2[secret removed]");

  if (multiline) {
    text = text
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[\t ]+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  } else {
    text = text.replace(/[\r\n\t ]+/g, " ").trim();
  }
  return capText(text.trim(), maxLength);
}

function humanizeIncidentReason(code, fallback = "") {
  const normalizedCode = normalizeReasonCode(code);
  const knownReason = INCIDENT_REASON_CATALOG[normalizedCode];
  const safeFallback = redactIncidentText(fallback, { maxLength: 360 });
  if (knownReason) {
    if (!safeFallback || safeFallback.toLowerCase() === knownReason.toLowerCase()) return knownReason;
    return `${knownReason} Observed detail: ${safeFallback}`;
  }
  return safeFallback
    ? `Cause not confirmed yet. Reported detail: ${safeFallback}`
    : "Cause not confirmed yet. The available diagnostics do not establish a specific root cause.";
}

function incidentReference(value) {
  const incidentId = redactIncidentText(value, { maxLength: 100 }) || "Not assigned";
  return /^[a-f0-9]{24}$/i.test(incidentId)
    ? `INC-${incidentId.slice(0, 8).toUpperCase()}`
    : incidentId;
}

function affectedCustomer(input = {}) {
  const direct = redactIncidentText(input.affectedCustomer || input.businessName, { maxLength: 120 });
  if (direct) return direct;
  const snapshot = input.snapshot && typeof input.snapshot === "object" && !Array.isArray(input.snapshot)
    ? input.snapshot
    : {};
  return redactIncidentText(snapshot.Business || snapshot.business, { maxLength: 120 })
    || "No customer confirmed";
}

function buildIncidentTelegramAlert(input = {}) {
  const severity = redactIncidentText(input.severity, { maxLength: 20 }).toUpperCase() || "WARNING";
  const title = redactIncidentText(input.title || input.whatFailed || "My AI PA incident", { maxLength: 100 });
  const briefReasons = {
    PROVISIONING_RECEIPT_SAVE_FAILED: 'The provider succeeded; saving its completion receipt failed. Reconcile the existing resource; do not repeat it.',
    MAKE_SIGNUP_RESPONSE_INCOMPLETE: 'Make replied without a verified phone and assistant.',
    MAKE_SIGNUP_RESPONSE_EMPTY: 'Make returned no setup result.',
    MAKE_SIGNUP_TIMEOUT: 'Make did not respond in time.',
    SIGNUP_VERIFICATION_REQUIRED: 'Waiting for the customer to verify their contact details.',
    SIGNUP_REVIEW_REQUIRED: 'Setup is paused for review.',
    SIGNUP_DUPLICATE: 'A matching signup exists. Duplicate setup was blocked.',
    DUPLICATE_OR_STATE_CONFLICT: 'A duplicate or conflicting setup was blocked.',
    VOICE_ASSISTANT_SELECTION_FAILED: 'Assistant selection failed before the AI conversation began. The exact trigger needs the webhook response.',
    VOICE_ASSISTANT_REQUEST_DEADLINE: 'Assistant selection exceeded the call-setup time budget.',
    VOICE_TRIAL_RESERVATION_BUSY: 'The call could not reserve trial allowance promptly.',
    VOICE_ROUTE_IDENTITY_UNPROVEN: 'The phone route could not be proven for exactly one business and assistant.',
    CALL_RECORD_IDENTITY_CONFLICT: 'Saved call identifiers conflict. This is not a duplicate-signup diagnosis.',
    CALL_RECORD_DUPLICATE_WRITE_FAILED: 'Saving a repeated call/caller event failed. This does not prove the earlier call failed for the same reason.',
    CALL_RECORD_SAVE_FAILED: 'Saving the post-call record failed. The conversation and texts may already have succeeded; do not resend.',
    SMS_CONFIRMATION_REJECTED: 'Confirmation was rejected before the notification ran. Neither text was submitted by this attempt.',
    CALL_NOTIFICATION_UNCONFIRMED: 'Notification submission is not fully confirmed. Inspect provider evidence before any resend.',
    SIGNUP_RECOVERY_VAPI_BINDING_MISMATCH: 'The AI number could not be matched to this business’s assistant.',
    PROVIDER_ACCOUNT_FUNDING_REQUIRED: 'The provider account needs funds or credits.',
    UNKNOWN_OPERATIONAL_FAILURE: 'Cause not confirmed. Check the saved error.',
    VAPI_CALL_SYNC_ROUTING_BLOCKED: 'Call sync stopped at the business-routing safety check. Open the quarantined calls.',
    SMTP_RECIPIENT_REJECTED: 'The email provider rejected the customer’s email address.',
    '30007': 'The carrier filtered the text.',
    '30003': 'The recipient’s phone was unreachable.',
    '20003': 'Twilio denied access. Check account status and credentials.',
  };
  const code = normalizeReasonCode(input.reasonCode);
  if (code === "TRIAL_ENDED_AWAITING_PAYMENT") {
    return [
      "🟡 MY AI PA — TRIAL ENDED · PAYMENT NEEDED",
      `Business: ${capText(affectedCustomer(input), 80)}`,
      "Status: Trial ended. Subscription paused; payment method not confirmed.",
      "This is billing follow-up, not a signup or provider failure.",
      "Impact: Paid service cannot continue while paused.",
      "Next: Help the customer add payment securely, then confirm active billing before restoring service. Archive only abandoned tests; do not delete resources.",
      `Reference: ${incidentReference(input.incidentId)}`,
    ].join("\n");
  }
  // Lazy require avoids the existing signup/incident modules' dependency cycle.
  // Only a server-owned, read-verified projection can replace canned guidance.
  const savedDiagnosis = require('./signupSavedDiagnosis').describeSavedSignupDiagnosis(input.savedDiagnosis);
  const reason = capText(savedDiagnosis ? savedDiagnosis.reason : ['INVALID_HEALTH_RESPONSE', 'CLIENT_RESOURCE_ERROR'].includes(code) && input.reason
    ? redactIncidentText(input.reason, { maxLength: 160 })
    : briefReasons[code] || INCIDENT_REASON_CATALOG[code] || 'Cause not confirmed. Open details for the recorded error.', 160);
  const impact = redactIncidentText(input.impact, { multiline: true, maxLength: 300 }) || "The customer or operational impact has not been confirmed yet.";
  const nextAction = redactIncidentText(input.nextAction, { multiline: true, maxLength: 300 }) || "Open the incident in the admin dashboard and inspect it before retrying or changing live resources.";
  const reference = incidentReference(input.incidentId);
  const icon = severity === "CRITICAL" || severity === "HIGH" ? "🔴" : "🟡";

  const text = [
    `${icon} MY AI PA — ${severity}`,
    `Issue: ${title}`,
    "",
    `Cause: ${reason}`,
    ...(savedDiagnosis ? [`Saved diagnosis: ${savedDiagnosis.reference}`] : []),
    `Business: ${capText(affectedCustomer(input), 80)}`,
    ...(input.snapshot?.["Call ID"] ? [`Call: ${redactIncidentText(String(input.snapshot["Call ID"]), { maxLength: 120 })}`] : []),
    `Impact: ${capText(impact, 120)}`,
    `Next: ${nextAction.length > 180 ? 'Open details before retrying or changing live resources.' : nextAction}`,
    "",
    `Reference: ${reference}`,
  ].join("\n");

  return capText(text, MAX_TELEGRAM_TEXT_LENGTH, "\n…");
}

function buildIncidentRemediationUpdate(input = {}) {
  const status = ["resolved", "recovered", "cleared", "repair_dispatched", "repair_ready", "needs_user", "failed"].includes(String(input.status || ""))
    ? String(input.status)
    : "failed";
  const statusLabels = {
    resolved: "VERIFIED FIXED",
    recovered: "SERVICE HEALTHY AGAIN",
    cleared: "NO LONGER DETECTED",
    repair_dispatched: "REPAIR JOB STARTED",
    repair_ready: "CODE REPAIR DRAFT READY",
    needs_user: "NEEDS YOU",
    failed: "AUTOMATIC REPAIR STOPPED",
  };
  const incidentId = redactIncidentText(input.incidentId, { maxLength: 100 }) || "Not assigned";
  const actionTaken = redactIncidentText(input.actionTaken, { multiline: true, maxLength: 620 })
    || "No repair action was recorded.";
  const verification = redactIncidentText(input.verification, { multiline: true, maxLength: 620 })
    || "No verification evidence was recorded.";
  const nextAction = redactIncidentText(input.nextAction, { multiline: true, maxLength: 620 })
    || (["resolved", "recovered", "cleared"].includes(status)
      ? "No immediate action is required. The original operation was not replayed."
      : "Open the exact incident and review the repair result.");
  const eli10 = redactIncidentText(input.eli10 || input.diagnosis || actionTaken, { multiline: true, maxLength: 520 });
  const recovered = ["resolved", "recovered", "cleared"].includes(status);
  const summary = status === 'cleared'
    ? `Alert no longer appears. Repair is not confirmed.${/did not replay|not retried/i.test(actionTaken) ? ' Customer work was not retried.' : ''}`
    : status === 'recovered'
      ? 'Service responds again. The original customer request is not confirmed complete.'
      : capText(eli10, 150);
  const text = [
    `${recovered ? "✅" : "🟡"} MY AI PA — ${statusLabels[status]}`,
    ...(input.title ? [`Issue: ${redactIncidentText(input.title, { maxLength: 100 })}`] : []),
    `Reference: ${incidentReference(incidentId)}`,
    "",
    `Summary: ${summary}`,
    ...(!['cleared', 'recovered'].includes(status) && actionTaken !== eli10 ? [`Done: ${capText(actionTaken, 150)}`] : []),
    ...(!['cleared', 'recovered'].includes(status) ? [`Check: ${capText(verification, 150)}`] : []),
    `Next: ${nextAction.length > 180 ? 'Open details before retrying or changing live resources.' : nextAction}`,
  ].join("\n");
  return capText(text, MAX_TELEGRAM_TEXT_LENGTH, "\n…");
}

function validAdminUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 2_048) return "";
  try {
    const url = new URL(raw);
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !localHttp) return "";
    if (url.username || url.password) return "";
    return url.toString();
  } catch (_error) {
    return "";
  }
}

async function sendIncidentNotice(input, text, { token, chatId, fetchImpl = fetch, replyMarkup = null } = {}) {
  const safeToken = String(token || "").trim();
  const safeChatId = String(chatId || "").trim();
  if (!safeToken || !safeChatId) {
    return { sent: false, skipped: true, reason: "telegram_not_configured" };
  }

  const adminUrl = validAdminUrl(input?.adminUrl);
  const buttonText = redactIncidentText(input?.buttonText, { maxLength: 40 }) || "Open exact issue";
  const body = {
    chat_id: safeChatId,
    text,
    ...(replyMarkup?.inline_keyboard ? {
      reply_markup: replyMarkup,
    } : adminUrl ? {
      reply_markup: {
        inline_keyboard: [[{ text: buttonText, url: adminUrl }, { text: 'Open dashboard', url: 'https://www.myaipa.ca/#/admin' }]],
      },
    } : {}),
  };
  const response = await fetchImpl(`https://api.telegram.org/bot${safeToken}/sendPhoto`, noticeRequest(body.text, {
    chatId: safeChatId, replyMarkup: body.reply_markup,
  }));
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok !== true || !Number.isSafeInteger(data?.result?.message_id) || data.result.message_id <= 0) {
    const error = new Error(data?.description || `Telegram incident alert failed (${response.status}).`);
    error.statusCode = 502;
    throw error;
  }
  return {
    sent: true,
    skipped: false,
    messageId: data?.result?.message_id || null,
  };
}

function sendIncidentTelegramAlert(input, options = {}) {
  return sendIncidentNotice(input, buildIncidentTelegramAlert(input), options);
}

function sendIncidentRemediationUpdate(input, options = {}) {
  return sendIncidentNotice(input, buildIncidentRemediationUpdate(input), options);
}

module.exports = {
  INCIDENT_REASON_CATALOG,
  MAX_TELEGRAM_TEXT_LENGTH,
  buildIncidentTelegramAlert,
  buildIncidentRemediationUpdate,
  humanizeIncidentReason,
  redactIncidentText,
  sendIncidentTelegramAlert,
  sendIncidentRemediationUpdate,
  validAdminUrl,
};
