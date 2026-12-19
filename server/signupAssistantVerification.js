const crypto = require("crypto");

const { buildSignupAssistantConfig } = require("./signupAssistantTemplate");
const { RECORDING_NOTICE } = require("./vapiIsolatedSmsProvisioning");
const { hasIndividualPricingChoices, individualPricingPolicy } = require("../src/features/signup/pricingPolicy");

function clean(value) {
  return String(value ?? "").replace(/\r\n/g, "\n").trim();
}

function normalizePhone(value) {
  const raw = clean(value);
  const digits = raw.replace(/\D/g, "");
  const normalized = raw.startsWith("+") ? `+${digits}` : digits.length === 10 ? `+1${digits}` : `+${digits}`;
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : "";
}

function buildNormalizedPayloadFromSignupRecord(signup = {}) {
  const ownerPhone = normalizePhone(signup.ownerPhone || signup.businessPhone);
  const services = clean(signup.serviceSummary || signup.services);
  const serviceArea = clean(signup.serviceArea);
  return {
    businessProfile: {
      businessName: clean(signup.businessName),
      services,
    },
    owner: {
      phone: ownerPhone,
    },
    setupDetails: {
      businessType: clean(signup.businessType || signup.trade),
      serviceArea,
      services,
      ownerPhone,
      freeEstimateAnswer: clean(signup.freeEstimateAnswer || signup.installationFreeEstimateAnswer),
      offersServiceCalls: typeof signup.offersServiceCalls === "boolean" ? signup.offersServiceCalls : undefined,
      repairVisitFee: clean(signup.repairVisitFee),
      repairHourlyRate: clean(signup.repairHourlyRate),
    },
    pricing: hasIndividualPricingChoices(signup.pricing || {}) ? individualPricingPolicy(signup.pricing) : {
      ...(signup.pricing || {}),
      freeEstimateAnswer: clean(signup.freeEstimateAnswer || signup.installationFreeEstimateAnswer || signup.pricing?.freeEstimateAnswer),
      offersServiceCalls: typeof signup.offersServiceCalls === "boolean" ? signup.offersServiceCalls : signup.pricing?.offersServiceCalls,
      repairVisitFee: clean(signup.repairVisitFee || signup.pricing?.repairVisitFee),
      repairHourlyRate: clean(signup.repairHourlyRate || signup.pricing?.repairHourlyRate),
      pricingScript: clean(signup.pricingScript || signup.pricing?.pricingScript),
    },
    specializations: Array.isArray(signup.specializations) ? signup.specializations : [],
    businessName: clean(signup.businessName),
    businessType: clean(signup.businessType || signup.trade),
    serviceArea,
    services,
    ownerPhone,
  };
}

function getSystemPrompt(assistant = {}) {
  const messages = Array.isArray(assistant?.model?.messages) ? assistant.model.messages : [];
  const prompt = clean(messages.find((message) => message?.role === "system")?.content);
  return prompt
    .replace(/\n+## MYAIPA ISOLATED SMS ROUTING[\s\S]*$/i, "")
    .replace(/\n+## MYAIPA AUTOMATIC CONFIRMATION[\s\S]*?## END MYAIPA AUTOMATIC CONFIRMATION/i, "")
    .replace(/\n+## MYAIPA PILOT SMS ROUTING[\s\S]*$/i, "")
    .trim();
}

function getFirstMessage(assistant = {}) {
  const message = clean(assistant.firstMessage);
  const hardenedPrefix = `${RECORDING_NOTICE} `;
  return message.startsWith(hardenedPrefix)
    ? message.slice(hardenedPrefix.length).trim()
    : message;
}

function canonicalAssistantContent(assistant = {}) {
  return {
    name: clean(assistant.name),
    // The protected SMS-routing step installs this exact server-owned
    // recording notice after assistant creation. Treat only that known prefix
    // as infrastructure hardening; any other greeting change still fails.
    firstMessage: getFirstMessage(assistant),
    systemPrompt: getSystemPrompt(assistant),
    model: {
      provider: clean(assistant?.model?.provider),
      model: clean(assistant?.model?.model),
      temperature: Number(assistant?.model?.temperature ?? 0),
    },
    voice: {
      provider: clean(assistant?.voice?.provider),
      voiceId: clean(assistant?.voice?.voiceId),
      version: Number(assistant?.voice?.version ?? 0),
      model: clean(assistant?.voice?.model),
      cachingEnabled: assistant?.voice?.cachingEnabled ?? null,
    },
    firstMessageMode: clean(assistant.firstMessageMode),
    firstMessageInterruptionsEnabled: assistant.firstMessageInterruptionsEnabled ?? null,
    modelOutputInMessagesEnabled: assistant.modelOutputInMessagesEnabled ?? null,
  };
}

function fingerprintAssistantContent(assistant = {}) {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalAssistantContent(assistant))).digest("hex");
}

function assessSignupAssistantContent({ expectedConfig, liveAssistant } = {}) {
  const expectedFingerprint = fingerprintAssistantContent(expectedConfig);
  const liveFingerprint = fingerprintAssistantContent(liveAssistant);
  return {
    passed: expectedFingerprint === liveFingerprint,
    expectedFingerprint,
    liveFingerprint,
    expected: canonicalAssistantContent(expectedConfig),
    live: canonicalAssistantContent(liveAssistant),
  };
}

function assessSignupAssistantContentWithReceipt({
  expectedConfig,
  liveAssistant,
  durableReceipt,
  assistantId,
} = {}) {
  const receiptData = durableReceipt?.data && typeof durableReceipt.data === "object"
    ? durableReceipt.data
    : durableReceipt && typeof durableReceipt === "object"
      ? durableReceipt
      : {};
  const result = receiptData?.result && typeof receiptData.result === "object" ? receiptData.result : {};
  const receiptAssistantId = clean(result.assistantId);
  const expectedAssistantId = clean(assistantId || liveAssistant?.id);
  const receiptFingerprint = clean(result.contentFingerprint);
  const automatic = receiptData.status === 'completed' && result.notificationMode === 'automatic_after_caller_approval'
    && receiptAssistantId === expectedAssistantId && /^\+1[2-9]\d{9}$/.test(result.assignedPhone || '');
  const originalExpectedConfig = expectedConfig;
  const direct = automatic && result.receptionistVersion === require('./directSignupReceptionist').DIRECT_VERSION;
  if (automatic) expectedConfig = require('./newSignupAutomaticNotifications').automaticExpectedConfig(expectedConfig, expectedAssistantId, result.assignedPhone, {direct});
  const assessment = assessSignupAssistantContent({ expectedConfig, liveAssistant });
  if (direct) {
    // Content fingerprints omit tool bindings. A direct assistant must also keep
    // the tenant's only authorized SMS function, endCall and silent invocation.
    const { isDeepStrictEqual } = require('node:util');
    const passed = assessment.passed && isDeepStrictEqual(expectedConfig.model.messages, liveAssistant.model.messages)
      && isDeepStrictEqual(expectedConfig.model.tools, liveAssistant.model.tools)
      && isDeepStrictEqual(expectedConfig.model.toolIds, liveAssistant.model.toolIds);
    return {...assessment,passed,verificationSource:passed?'durable_automatic_signup_receipt':'mismatch'};
  }
  if (assessment.passed) return {...assessment,verificationSource:automatic?'durable_automatic_signup_receipt':'dashboard_reconstruction'};
  // Accept only the exact previous managed automatic template, reconstructed
  // from the same current business facts. A prompt upgrade must not disable an
  // existing assistant or trust an arbitrary stored/model-provided fingerprint.
  if (automatic) {
    const {automaticExpectedConfig} = require('./newSignupAutomaticNotifications');
    const {legacyIntakeAssistant} = require('./serviceIntakePrompt');
    const separateExpected = automaticExpectedConfig(originalExpectedConfig, expectedAssistantId, result.assignedPhone, {combined:false});
    const previousCombined = automaticExpectedConfig(originalExpectedConfig, expectedAssistantId, result.assignedPhone, {legacyCombined:true});
    for (const legacyExpected of [previousCombined, legacyIntakeAssistant(previousCombined), separateExpected, legacyIntakeAssistant(expectedConfig), legacyIntakeAssistant(separateExpected)]) {
      const legacyAssessment = assessSignupAssistantContent({expectedConfig:legacyExpected,liveAssistant});
      if (legacyAssessment.passed) return {...legacyAssessment,verificationSource:'durable_legacy_automatic_signup_receipt'};
    }
  }
  const receiptVerified = (
    !automatic && receiptData.status === "completed"
    && receiptAssistantId
    && expectedAssistantId
    && receiptAssistantId === expectedAssistantId
    && receiptFingerprint
    && receiptFingerprint === assessment.liveFingerprint
  );
  return {
    ...assessment,
    passed: receiptVerified,
    verificationSource: receiptVerified ? "durable_provisioning_receipt" : "mismatch",
  };
}

function buildExpectedSignupAssistantConfig(signup, { assignedPhone, resourceName } = {}) {
  return buildSignupAssistantConfig(buildNormalizedPayloadFromSignupRecord(signup), {
    assignedPhone: normalizePhone(assignedPhone || signup?.twilioPhoneNumber),
    resourceName: clean(resourceName || signup?.assistantName || "My AI PA Agent"),
  });
}

module.exports = {
  assessSignupAssistantContent,
  assessSignupAssistantContentWithReceipt,
  buildExpectedSignupAssistantConfig,
  buildNormalizedPayloadFromSignupRecord,
  canonicalAssistantContent,
  fingerprintAssistantContent,
  getFirstMessage,
  getSystemPrompt,
};
