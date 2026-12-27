const {MODE: NEW_SIGNUP_SMS_MODE, MARKER: NEW_SIGNUP_SMS_MARKER, DIRECT_VERSION, newSignupAutomaticEnrollment, provisionNewSignupAutomaticNotifications} = require('./newSignupAutomaticNotifications');
const dotenv = require("dotenv");
if (process.env.DISABLE_LOCAL_ENV_FILES !== "1") {
  dotenv.config();
  dotenv.config({ path: ".env.local", override: false });
}

const crypto = require("crypto");
const { createProvisioningRequestTrace } = require('./provisioningRequestTrace');
const { rejectCompressedRequests } = require('./requestSecurity');
const { dispatchHandler: notificationDispatchHandler, dispatchReadinessHandler } = require('./smsNotificationDispatch');
const testoneRequestRecord = require('./testoneRequestRecord');
const {permissionHistory:testonePermissionHistory,signupPermissionHistory,configureAssistant:configureTestonePermissionHistory}=require('./testonePermissionHistory');
const {configureAssistant:configureTestoneIntakeRecovery}=require('./testoneIntakeRecovery');
const { executeAutomaticCallNotifications, SUMMARY_TOOL: AUTOMATIC_SUMMARY_TOOL } = require('./automaticCallNotifications');
const { createAutomaticNotificationContextReader } = require('./automaticNotificationContext');
const { automaticNotificationAlert, listNotificationOutcomeAlerts } = require('./notificationOutcomes');
const { safeReadinessDiagnostic } = require('./smsDispatchReadiness');
const {safelyRecordSignupBug,registerSignupBugRoutes,runtimeBugStage,shouldCaptureRuntimeBug}=require('./signupBugHistory');
const {readSavedSignupDiagnosis}=require('./signupSavedDiagnosis');
const {assistantErrorEvidence,privateStrings}=require('./signupAssistantError');
const {provisioningErrorEvidence,createProvisioningAuthFailureCapture}=require('./signupProvisioningError');
const {registerProviderStatusRoutes,refreshProviderStatuses}=require('./providerMaintenance');
const { createFinanceService, registerFinanceRoutes } = require('./providerFinance');
const { trackProgress: trackAdminSignupProgress, registerTrackerRoutes, createStallProcessor, createTrackerBatchSaver } = require('./adminSignupTracker');
const { readSetupEvidence, createNumberSearchTracker } = require('./adminSignupSetup');
const { createSignupLiveDiagnostics } = require('./signupLiveDiagnostics');
const { registerLiveDiagnosticRoutes } = require('./signupLiveDiagnosticRoutes');
const { inspectSignup } = require('./signupDiagnosticCheck');
const { createAssociationFence, createAssociationRepairService, atomicCommitAssociationFile,
  registerAssociationRepairRoutes } = require('./signupAssociationRepair');
const signupAssociationFence = createAssociationFence();
const { createBoundedMappingControl, registerBoundedMappingControlRoutes, readOperatorPolicy } = require('./boundedMappingControl');
const { createActivationControl, registerActivationControl, readActivationPolicy } = require('./signupActivationControl');
const {createConnectionControl,registerConnectionControl,readConnectionPolicy}=require('./signupConnectionControl');
const {createConnectionTransport}=require('./signupConnectionTransport');
const {PATH:SIGNUP_PENDING_GATE_PATH,registerPendingSetupGate}=require('./signupPendingConnection');
const signupNumberSearchTracker = createNumberSearchTracker();
const { createPrismaObservationStore, createObservationService, registerObservationRoutes, observationBodyGuard } = require('./signupFormObservation');
const { runtimeDependencySecurity } = require('./runtimeDependencySecurity');
const { signupReviewPolicy } = require("./signupReviewPolicy");
const { buildSignupProgress } = require("./signupProgress");
const { resolveSignupResume, resumedSignupStatus } = require("./signupResume");
const { readMakeSignupHandoff } = require("./makeSignupHandoff");
const { enqueueSignupSetupJob, drainSignupSetupJobs, isSetupDatabaseError, isPreHandoffDatabaseRetry } = require("./signupSetupJobs");
const { buildTwilioImportRequest } = require('./vapiTwilioImportRequest');
const { providerFailureDetail } = require("./providerFailureDetail");
const { TOOL_NAME: STAGING_INTAKE_TOOL, handleStagingIntakeTool } = require('./stagingIntake');
const { stagingWorkerEnabled, drainStagingIntakeQueue } = require('./stagingIntakeWorker');
const { configuredCaptchaProvider, verifySignupCaptcha } = require("./signupCaptcha");
const { checkSignupAdmission, signupSecurityResponse } = require("./signupAdmission");
const { hasIndividualPricingChoices, individualPricingPolicy } = require("../src/features/signup/pricingPolicy");
const cors = require("cors");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const fs = require("fs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const path = require("path");
const { Readable } = require("stream");
const Stripe = require("stripe");
const { prisma } = require("./prisma");
const { receiptFailureEnvelope } = require('./provisioningResultEvidence');
const { createPendingSignupVerificationStore, tokenHash: hashPendingSignupToken } = require("./pendingSignupVerifications");
const { createSignupAttemptStore, deriveSignupStatusAccess } = require("./signupAttemptStore");
const { assertSignupOpen, isClosedSignup, signupBusinessKey } = require("./signupBusinessIdentity");
const { assertTrialGateOwnership, assertRoutableGate, verifyCurrentRoute } = require("./trialGateOwnership");
const { identityFor: businessEditorIdentity, ownedReadyForwardingSetupUrl, publishedBusinessRevision, readBusinessDetails, readinessSignupForRevision, updateBusinessDetails } = require('./customerBusinessDetails');
const { renderOnboardingReadyPage } = require('./onboardingReadyPage');
const { verificationPageClientScript } = require("./signupVerificationPageClient");
const { verificationProgressScript, verificationProgressMarkup, verificationNumberMarkup } = require("./signupVerificationProgress");
const { ensureSignupBusinessBindings, closeSignupBusinessIdentity, upsertOwnedProviderMapping } = require("./signupBusinessRegistry");
const { buildBackendRootPage } = require("./backendRootPage");
const {
  createSandboxScenarioToken,
  createSandboxSessionToken,
  deriveSandboxPasswordVerifier,
  hasValidSandboxSession,
  readSandboxScenarioToken,
  renderSandboxLogin,
  renderSandboxTestPage,
} = require("./stripeSandboxTester");
const {
  inspectCanadianNumber,
  validateProvisionedCanadianNumber,
} = require("./canadianPhoneNumber");
const { fetchPublicWebsite } = require("./safeWebsiteFetch");
const {
  SEND_CONFIRMATION: OUTREACH_SEND_CONFIRMATION,
  createBusinessOutreachPackage,
  importBusinessOutreachPackage,
  resolveAudioFile,
  saveOutreachPackage,
  sendStoredOutreachPackage,
} = require("./outreach");
const { normalizeE164, sendSmsViaTwilio, fetchSmsStatusViaTwilio, fetchSmsReceiptViaTwilio } = require("./twilioSms");
const {verifyDeliveredCompletionReceipt,findStoredCompletionReceipt,reconcileSignupCompletionReceipt,reconciledCompletionDelivery,dispatchCompletionEmail,completionRecordFields,completionDeliveryUpdate}=require('./signupCompletionReconciliation');
const { enqueueTwilioStatus, drainTwilioStatuses } = require('./twilioStatusInbox');
const { readTwilioReceiptHealth, withTwilioReceiptAttention } = require('./twilioReceiptHealth');
const { receiptInspectionHandler } = require('./twilioReceiptInspection');
const { prepareNumberFallbackRecovery } = require('./signupNumberFallbackRecovery');
const { selectTrialSignup } = require("./trialSignupSelection");
const { fetchProviderReadText } = require("./providerRead");
const { dispatchSignupSms } = require("./signupSmsDispatch");
const { deliverSignupVerificationText, verificationDeliveryFields, verificationDeliveryUpdate } = require("./signupSmsVerification");
const {
  deliverSignupCompletion,
  formatAssignedPhone,
} = require("./signupCompletion");
const {
  persistSignupBusinessId,
  resolveBusinessForSignup,
} = require("./signupBusinessResolution");
const { buildSignupTelegramAlert, sendSignupTelegramAlert } = require("./signupAlerts");
const { resolveLegacyOwnerSmsBusinessRoute } = require("./legacyOwnerSmsRouting");
const {
  buildIncidentTelegramAlert,
  buildIncidentRemediationUpdate,
  redactIncidentText,
  sendIncidentTelegramAlert,
} = require("./incidentAlerts");
const {
  canRemoveSignupAlias,
  findSignupDashboardExistingKey,
  createSignupReminderLookup,
  getSignupAliases,
  getSignupDashboardKey,
  normalizeSignupSubmissionId,
  preserveSignupWorkflowForBilling,
  withoutBillingAliases,
  selectSignupDashboardRecordForProvisioning,
} = require("./signupDashboardIdentity");
const { buildRuntimeIncident } = require("./runtimeAlerts");
const { REASON: INVESTIGATION_REASON, providerStatusFailureContext, registerInvestigationNoticeRoute } = require('./incidentInvestigationBridge');
const { createCallSyncMonitor, isCallSyncRoutingRefusal } = require("./callSyncHealth");
const { createCallSyncWorkload } = require('./callSyncWorkload');
const callSyncWorkload = createCallSyncWorkload();
const { readSimulationEvidence, attestCallSyncExclusion, summarizeCallSyncReporting } = require('./callSyncReporting');
const { assessIncidentSlo } = require("./incidentSlo");
const {
  createIncidentRemediationPlan,
  dispatchCodexIncidentRepair,
  findCodexIncidentRepairRun,
  runIncidentRemediation,
} = require("./incidentRemediation");
const {
  installFatalIncidentCapture,
  reportStoredFatalIncident,
} = require("./fatalIncidentCapture");
const {
  acknowledgeRuntimeIncident: acknowledgeRuntimeIncidentFile,
  listRuntimeIncidents: listRuntimeIncidentsFile,
  recordRuntimeIncident: recordRuntimeIncidentFile,
  updateRuntimeIncidentRemediation: updateRuntimeIncidentRemediationFile,
} = require("./runtimeIncidentStore");
const {
  enqueueTelegramMessage: enqueueTelegramMessageFile,
  getTelegramDeliveryReceipt: getTelegramDeliveryReceiptFile,
  processTelegramOutbox: processTelegramOutboxFile,
} = require("./telegramOutbox");
const {
  acknowledgeRuntimeIncidentDb,
  listRuntimeIncidentsDb,
  recordRuntimeIncidentDb,
  updateRuntimeIncidentRemediationDb,
} = require("./runtimeIncidentRepository");
const {
  enqueueTelegramMessageDb,
  getTelegramDeliveryReceiptDb,
  processTelegramOutboxDb,
} = require("./telegramOutboxRepository");
const {
  authorizeTelegramCallback,
  bindTelegramMessage,
  buildApprovalKeyboard,
  claimTelegramApproval,
  createTelegramApproval,
  finalizeProcessingTelegramApproval,
  finishTelegramApproval,
  normalizeTelegramIdentity,
  prLandingAuthorization,
  verifyTelegramWebhookSecret,
} = require("./telegramApprovalActions");
const {
  answerTelegramCallback,
  clearTelegramApprovalButtons,
  ensureTelegramActionWebhook,
  telegramWebhookFailureDiagnostics,
  sendTelegramOwnerStatus,
} = require("./telegramBotApi");
const { createTelegramWebhookState } = require('./telegramWebhookState');
const {
  dispatchTelegramApprovedPrLanding,
  inspectPullRequestLandingReadiness,
  markPullRequestReadyForReview,
} = require("./telegramPrLanding");
const {
  getGitHubAppInstallationToken,
  hasGitHubAppCredentials,
} = require("./githubAppToken");
const {
  buildMakeSignupEventKey,
  buildMakeSignupHeaders,
  classifyMakeSignupResponse,
  createTimeoutSignal,
  getMakeRequestId,
  parseMakeSignupTimeoutMs,
  sanitizeMakeFailureEnvelope,
  validateMakeWebhookUrl,
} = require("./makeSignupWebhook");
const {
  buildProvisioningAccountKey,
  buildProvisioningResourceName,
  normalizeSignupProvisioningPayload,
  verifyProvisioningContextToken,
  verifySignupProvisioningAuthorization,
} = require("./signupProvisioning");
const { buildSignupAssistantConfig } = require("./signupAssistantTemplate");
const { assertMissingAssistantRecovery } = require('./signupAssistantRecovery');
const {
  assessSignupAssistantContent,
  assessSignupAssistantContentWithReceipt,
  buildExpectedSignupAssistantConfig,
  fingerprintAssistantContent,
} = require("./signupAssistantVerification");
const {
  assessAgentRouteBinding,
  buildAgentReadiness,
  buildAgentRouteFingerprint,
  enforceAgentTestReadyStatus,
  getAgentTestDeliveryUpdate,
  runAgentTextTest,
} = require("./signupAgentTesting");
const { verifyVapiPhoneAssistantBinding } = require("./vapiPhoneImportVerification");
const {
  assessRepeatedMakeCanaryResults,
  buildSignupProvisioningCanaryPayload,
  isTrustedSignupProvisioningCanary,
} = require("./signupProvisioningCanary");
const { provisioningStateKey, readProvisioningStep, runProvisioningStep, verifyCompletedProvisioningResult } = require("./provisioningState");
const { assertLegacyBusinessResourcesSafe, inspectArchivedSignupResources } = require("./signupLegacyResourceSafety");
const { reconcileSignupSupersessionResources } = require("./signupSupersessionReconciliation");
const {
  applyTwilioDecommissionPolicy,
  assertExclusiveResourceOwnership,
  assertSharedSignupIdentity,
  collectSignupResourceReferences,
  hashOperationalTarget: hashSignupDecommissionTarget,
  normalizePhone: normalizeDecommissionPhone,
  removeSignupTargetsFromStore,
  selectCanonicalSignupAttempt,
  selectNewestPendingSignup,
} = require("./signupDecommission");
const {
  completeSignupProvisioningContext,
  contextStoreKey,
  loadSignupProvisioningContextForAttempt,
  registerSignupProvisioningContextForAttempt,
  registeredSignupEventKey,
} = require("./signupProvisioningContext");
const {
  classifySmsPreference,
  forwardSmsToUpstream,
  getSmsSuppression,
  hasValidSuppressionApiKey,
  isSmsSuppressed,
  normalizeSmsPhone,
  recordSmsPreference,
  verifyTwilioWebhookRequest,
} = require("./smsSuppression");
const { buildTwilioMessageStatusIncident } = require("./twilioMessageStatus");
const { buildTwilioReplayIdentity } = require("./twilioWebhookReplay");
const {
  getTwilioWebhookOAuthConfig,
  getTwilioWebhookStagingUrls,
  issueTwilioWebhookAccessToken,
  processTwilioStagingCallStatus,
  verifyTwilioWebhookBearer,
} = require("./twilioWebhookOAuth");
const { buildForwardingInstructions } = require("./forwardingInstructions");
const {
  applyVerificationStatusCallback,
  getSetupFromToken,
  initializeForwardingSetup,
  issueShortSetupToken,
  createSetupToken,
  signupKeyFor,
  isForwardingVerificationCall,
  markDialerOpened,
  recordEvent: recordForwardingEvent,
  sanitizeSetup: sanitizeForwardingSetup,
  updateSelections: updateForwardingSelections,
} = require("./callForwardingService");
const { FORWARDING_TEST_CALLS_DISABLED } = require("./twilioCallVerification");
const { VERSION:TRIAL_CALENDAR_VERSION, prepareEnrollment: prepareTrialCalendarEnrollment, metadataForCalendar,
  policyFromSubscription: trialCalendarFromSubscription, policyFromSignup: trialCalendarFromSignup,
  calendarTrialCopy, subscriptionPolicyFields } = require('./trialCalendarPolicy');
const {
  buildTrialReminderSchedule,
  buildTrialPaymentCheckoutParams,
  completeTrialPaymentSetup,
  getTrialPaymentState,
  getStoredTrialPaymentState,
  hasActiveStoredSubscription,
  hasPaymentMethod,
  isSubscriptionEnding,
  isTrialPaymentSetupSession,
  scheduleTrialCancellation,
} = require("./stripeTrialBilling");
const {
  hasCompletedSignupForCall,
  signupOnlyMessageResult,
} = require("./vapiSignupMessagingGuard");
const {
  formatAppointmentDate,
  createStaffMember,
  deactivateStaffMember,
  getAppointmentProposal,
  getCalendarInvite,
  getManagedAppointment,
  getSchedulingSettings,
  manageCustomerAppointment,
  processAppointmentReminders,
  respondToAppointment,
  respondToAppointmentProposal,
  updateSchedulingSettings,
} = require("./appointmentRequests");
const {
  buildCustomerCalendarLinks,
  completeOAuthConnection,
  disconnectCalendar,
  getAuthorizationUrl,
  isProviderConfigured,
  sanitizeCalendarConnection,
} = require("./calendarIntegrations");
const {
  createLead,
  logCall,
  searchFaq,
  createBooking,
  escalateToHuman,
} = require("./agentTools");
const {
  acknowledgeLeadByToken,
  applyProviderEvent,
  createAndDispatchLeadHandoff,
  dispatchLeadHandoff,
  getLeadHandoffDashboard,
  parseAcknowledgementToken,
  processDueLeadHandoffs,
  recordExternalOwnerSmsResult,
} = require("./leadHandoffs");
const {
  inspectIsolatedConfiguration,
  isManagedIsolatedTool,
  provisionIsolatedSmsRouting,
} = require("./vapiIsolatedSmsProvisioning");
const {
  buildTrustedVapiLeadInput,
  claimVapiToolExecution,
  completeVapiToolExecution,
  failVapiToolExecution,
  isVapiNotificationTool,
} = require("./vapiToolSecurity");
const {
  buildVapiAppointmentExecutionResult,
  normalizeVapiToolCall,
  validateVapiToolArguments,
} = require("./vapiToolCalls");
const {
  recordLeadOutcome,
  summarizeRevenueRescue,
} = require("./revenueRescue");
const {
  DEFAULT_MAX_CALL_SECONDS,
  buildTrialFallbackDestination,
  buildTrialUsageNotification,
  decideTrialCall,
  getPendingTrialMilestone,
  getTrialLifecycle,
  getTrialUsage,
  sanitizeTransientAssistant,
} = require("./trialUsagePolicy");
const {
  completeOAuth: completeJobberOAuth,
  disconnectJobber,
  getAuthorizationUrl: getJobberAuthorizationUrl,
  isConfigured: isJobberConfigured,
  sanitizeConnection: sanitizeJobberConnection,
  syncLeadToJobber,
} = require("./jobberIntegration");
const { resolveVapiWebhookSecret } = require("./vapiWebhookAuth");
const { mapCallStatus, runAssistantRequest, shouldReportCallSetupFailure, withCallSetupFailureHook } = require("./voiceCallReliability");
const { reserveCall } = require("./trialCallReservation");
const privateQa = require("./privateQaAllowance");
const { parseToolResult, notificationEvidence, enrichNotificationEvidence } = require('./callNotificationEvidence');
const postCallIntakeReport = require('./postCallIntakeReport');
const { publishTrialSnapshot } = require('./trialSnapshotPublication');
const {
  buildVoiceSignupPayload,
  isVapiVoiceSignupTool,
} = require("./voiceSignup");
const {
  buildVerificationState,
  createVerificationChannelProof,
  createVerificationConfirmationProof,
  isContactVerified,
  normalizeVerificationChannel,
  verifyVerificationChannelProof,
  verifyVerificationConfirmationProof,
} = require("./signupVerificationChannel");
const {
  executeVapiDemoFollowup,
  isVapiDemoFollowupTool,
} = require("./vapiDemoFollowup");
const {
  claimWebhookReplay,
  completeWebhookReplay,
  consumeRateLimit,
  releaseWebhookReplay,
  storeDashboardLoginCode,
  verifyDashboardLoginCode,
} = require("./persistentSecurityState");
const {
  AUDIT_PREFIX,
  listAdminAuditEvents,
  recordAdminAuditEvent,
  verifyTotpCode,
} = require("./adminSecurity");
const {
  getOperationalAttentionInbox,
  hashTarget: hashOperationalTarget,
  signupIdentity: signupOperationalIdentity,
} = require("./operationalAttention");

if (process.env.DISABLE_LOCAL_ENV_FILES !== "1") loadPowerShellEnvAssignments(path.join(__dirname, "..", ".env.local"));

const app = express();
const executionEvidence = require('./signupExecutionEvidence').createExecutionEvidence({
  enabled:()=>process.env.SIGNUP_EXECUTION_EVIDENCE_ENABLED === 'true',
  getSecret:()=>getProvisioningSigningSecret(),getPrisma:()=>prisma,
});
const observedProvisioningFetch = (url,options) => executionEvidence.observedFetch(url,options);
const captureProviderBody = (response,data) => executionEvidence.responseBody(response,data);
const provisioningRequestTrace = createProvisioningRequestTrace({executionEvidence});
// Before body parsing, compressed-request rejection and process admission. No
// database dependency: even parser/auth failures leave a redacted breadcrumb.
app.use(provisioningRequestTrace.middleware);
const PORT = Number(process.env.PORT || 8787);
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, "..", "data");
const signupDuplicateSubmissions = new Map();
const legacyPendingSignupPath = path.join(dataDir, "pending-signup-verifications.json");
const { readRecoveryFileStore } = require("./recoveryFileStore");
const { registerOwnerLinkRoutes } = require("./adminOwnerLinks");
const pendingStripeSignupPath = path.join(dataDir, "pending-stripe-signups.json");
const trialReminderPath = path.join(dataDir, "trial-reminders.json");
const signupDashboardPath = path.join(dataDir, "signup-dashboard.json");
const vapiCallSyncPath = path.join(dataDir, "vapi-call-sync.json");
const ASSISTANT_MAX_CHARS = 2000;
const ASSISTANT_WINDOW_MS = 60 * 1000;
const ASSISTANT_MAX_REQUESTS_PER_WINDOW = 12;
const PUBLIC_ROUTE_WINDOW_MS = parsePositiveInt(process.env.PUBLIC_ROUTE_WINDOW_MS, 15 * 60 * 1000);
const BUSINESS_ENRICH_IP_MAX_REQUESTS = parsePositiveInt(process.env.BUSINESS_ENRICH_IP_MAX_REQUESTS, 10);
const STRIPE_CHECKOUT_IP_MAX_REQUESTS = parsePositiveInt(process.env.STRIPE_CHECKOUT_IP_MAX_REQUESTS, 5);
const ADMIN_LOGIN_IP_MAX_REQUESTS = parsePositiveInt(process.env.ADMIN_LOGIN_IP_MAX_REQUESTS, 10);
// Cheap process-level ceiling before auth/DB work; the existing shared 120-hit
// limiter below remains authoritative across instances. No endpoint is enabled.
const smsNotificationDispatchProcessRateLimiter = rateLimit({
  windowMs: PUBLIC_ROUTE_WINDOW_MS,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many notification-dispatch requests. Try again later." },
});
// Only failed/unknown provisioning authentication consumes this process limit.
// Valid connection keys plus signed proof (where required) bypass it, so a busy
// Make egress IP cannot starve unrelated valid signup callbacks. This performs
// no database/provider work and preserves the existing public refusal response.
const provisioningRequestProcessRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: req => {
    if (req.method !== 'POST') return true;
    if (!hasValidProvisioningConnectionKey(req)) return false;
    const route = String(req.originalUrl || req.path || '').split('?')[0].replace(/\/$/, '').toLowerCase();
    if (!/^\/api\/integrations\/(?:twilio\/purchase-number|vapi\/(?:create-signup-assistant|import-twilio-number))$/.test(route)) return true;
    const input = getProvisioningAuthorizationInput(req);
    return /^[a-f0-9]{64}$/.test(input.idempotencyKey) && /^[a-f0-9]{64}$/.test(input.contextHash)
      && verifyProvisioningContextToken(input.contextHash, input.idempotencyKey, input.authorizationToken, getProvisioningSigningSecret());
  },
  handler: (req, res) => {
    const configured = INTEGRATION_API_KEY || getMakeSignupWebhookConfig().apiKey || getMakeSignupWebhookToken();
    if (!configured) {
      provisioningRequestTrace.failure(req, { code: 'PROVISIONING_AUTH_NOT_CONFIGURED' });
      return res.status(503).json({ error: 'Provisioning authentication is not configured.' });
    }
    if (!hasValidProvisioningConnectionKey(req)) {
      provisioningRequestTrace.failure(req, { code: 'PROVISIONING_AUTH_INVALID' });
      return res.status(401).json({ error: 'Invalid provisioning key.' });
    }
    provisioningRequestTrace.failure(req, { code: getProvisioningSigningSecret() ? 'PROVISIONING_AUTHORIZATION_INVALID' : 'PROVISIONING_SIGNING_NOT_CONFIGURED' });
    return res.status(getProvisioningSigningSecret() ? 401 : 503).json({ error: getProvisioningSigningSecret()
      ? 'Invalid signed provisioning request.' : 'Provisioning request signing is not configured.' });
  },
});
const adminLoginProcessRateLimiter = rateLimit({
  windowMs: PUBLIC_ROUTE_WINDOW_MS,
  limit: ADMIN_LOGIN_IP_MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many login attempts. Wait a few minutes and try again." },
});
const formObservationCreateLimiter = rateLimit({ windowMs: PUBLIC_ROUTE_WINDOW_MS, limit: 12, standardHeaders: true, legacyHeaders: false,
  message: { code: 'FORM_OBSERVATION_RATE_LIMITED', coverage: 'unavailable' } });
const formObservationUpdateLimiter = rateLimit({ windowMs: PUBLIC_ROUTE_WINDOW_MS, limit: 240, standardHeaders: true, legacyHeaders: false,
  message: { code: 'FORM_OBSERVATION_RATE_LIMITED', coverage: 'unavailable' } });
const stripeSandboxLoginRateLimiter = rateLimit({
  windowMs: PUBLIC_ROUTE_WINDOW_MS,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: "Too many sandbox login attempts. Wait a few minutes and try again.",
});
const stripeSandboxActionRateLimiter = rateLimit({
  windowMs: PUBLIC_ROUTE_WINDOW_MS,
  limit: 24,
  standardHeaders: true,
  legacyHeaders: false,
  message: "Too many sandbox actions. Wait a few minutes and try again.",
});
const signupVerificationProcessRateLimiter = rateLimit({
  windowMs: PUBLIC_ROUTE_WINDOW_MS,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many verification attempts. Wait a few minutes and try again." },
});
const forwardingVerificationCallbackProcessRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many forwarding verification callbacks." },
});
const adminOutreachProcessRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: parsePositiveInt(process.env.ADMIN_OUTREACH_MAX_REQUESTS, 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many outreach requests. Wait a few minutes and try again." },
});
const adminSignupRepairProcessRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: parsePositiveInt(process.env.ADMIN_SIGNUP_REPAIR_MAX_REQUESTS, 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many signup repair requests. Wait a few minutes and try again." },
});
const clientErrorProcessRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: parsePositiveInt(process.env.CLIENT_ERROR_MAX_REQUESTS, 12),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many browser error reports." },
});
const CLIENT_ERROR_GLOBAL_MAX_REQUESTS = parsePositiveInt(process.env.CLIENT_ERROR_GLOBAL_MAX_REQUESTS, 30);
const CLIENT_RESOURCE_ERROR_ALERT_THRESHOLD = Math.max(2, parsePositiveInt(process.env.CLIENT_RESOURCE_ERROR_ALERT_THRESHOLD, 3));
let clientErrorGlobalWindowStartedAt = 0;
let clientErrorGlobalWindowCount = 0;
const clientResourceErrorCounts = new Map();
const JSON_BODY_LIMIT = String(process.env.JSON_BODY_LIMIT || "1mb").trim() || "1mb";
const SIGNUP_IP_WINDOW_MS = parsePositiveInt(process.env.SIGNUP_IP_WINDOW_MS, 15 * 60 * 1000);
const SIGNUP_IP_MAX_REQUESTS = parsePositiveInt(process.env.SIGNUP_IP_MAX_REQUESTS, 5);
const SIGNUP_IDENTITY_WINDOW_MS = parsePositiveInt(process.env.SIGNUP_IDENTITY_WINDOW_MS, 60 * 60 * 1000);
const SIGNUP_IDENTITY_MAX_REQUESTS = parsePositiveInt(process.env.SIGNUP_IDENTITY_MAX_REQUESTS, 2);
const SIGNUP_DUPLICATE_WINDOW_MS = parsePositiveInt(process.env.SIGNUP_DUPLICATE_WINDOW_MS, 10 * 60 * 1000);
const SIGNUP_MIN_ELAPSED_MS = parsePositiveInt(process.env.SIGNUP_MIN_ELAPSED_MS, 2500);
const CUSTOMER_DASHBOARD_IP_WINDOW_MS = parsePositiveInt(process.env.CUSTOMER_DASHBOARD_IP_WINDOW_MS, 15 * 60 * 1000);
const CUSTOMER_DASHBOARD_IP_MAX_REQUESTS = parsePositiveInt(process.env.CUSTOMER_DASHBOARD_IP_MAX_REQUESTS, 30);
const CUSTOMER_DASHBOARD_LOOKUP_WINDOW_MS = parsePositiveInt(process.env.CUSTOMER_DASHBOARD_LOOKUP_WINDOW_MS, 60 * 60 * 1000);
const CUSTOMER_DASHBOARD_LOOKUP_MAX_REQUESTS = parsePositiveInt(process.env.CUSTOMER_DASHBOARD_LOOKUP_MAX_REQUESTS, 8);
const CUSTOMER_DASHBOARD_SESSION_COOKIE = "myaipa_customer_dashboard_session";
const CUSTOMER_DASHBOARD_SESSION_TTL_MS = parsePositiveInt(process.env.CUSTOMER_DASHBOARD_SESSION_TTL_MS, 12 * 60 * 60 * 1000);
const CUSTOMER_DASHBOARD_CODE_TTL_MS = parsePositiveInt(process.env.CUSTOMER_DASHBOARD_CODE_TTL_MS, 10 * 60 * 1000);
const CUSTOMER_DASHBOARD_CODE_MAX_ATTEMPTS = Math.max(1, Math.min(10, parsePositiveInt(process.env.CUSTOMER_DASHBOARD_CODE_MAX_ATTEMPTS, 5)));
const CUSTOMER_SUPPORT_SUGGESTION_WINDOW_MS = 15 * 60 * 1000;
const CUSTOMER_SUPPORT_SUGGESTION_MAX_REQUESTS = 6;
const CUSTOMER_SUPPORT_REPORT_WINDOW_MS = 60 * 60 * 1000;
const CUSTOMER_SUPPORT_REPORT_MAX_REQUESTS = 6;
const WEBSITE_FETCH_TIMEOUT_MS = 8000;
const WEBSITE_MAX_HTML_CHARS = 250000;
const WEBSITE_MAX_EXTRA_PAGES = 3;
const ADMIN_SESSION_COOKIE = "myaipa_admin_session";
const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 12;
const ADMIN_TOTP_SECRET = String(process.env.ADMIN_TOTP_SECRET || "").trim();
const EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN = /^(1|true|yes|on)$/i.test(String(process.env.EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN || ""));
const EXPOSE_RECORDING_URLS_IN_ADMIN = /^(1|true|yes|on)$/i.test(String(process.env.EXPOSE_RECORDING_URLS_IN_ADMIN || ""));
const CALL_TRANSCRIPT_RETENTION_DAYS = Math.max(0, Number(process.env.CALL_TRANSCRIPT_RETENTION_DAYS || 0) || 0);
const CALL_RECORDING_RETENTION_DAYS = Math.max(0, Number(process.env.CALL_RECORDING_RETENTION_DAYS || 0) || 0);
const ADMIN_AUDIT_RETENTION_DAYS = Math.max(30, Number(process.env.ADMIN_AUDIT_RETENTION_DAYS || 365) || 365);
const SENSITIVE_CALL_CLEANUP_INTERVAL_MS = 1000 * 60 * 60 * 6;
const SIGNUP_VERIFICATION_TTL_MS = parsePositiveInt(process.env.SIGNUP_VERIFICATION_TTL_MS, 24 * 60 * 60 * 1000);
const pendingSignupVerifications = createPendingSignupVerificationStore({
  prisma,
  minimumTtlMs: SIGNUP_VERIFICATION_TTL_MS,
});
const SIGNUP_STATUS_SECRET = String(
  process.env.SIGNUP_STATUS_SECRET
    || process.env.PROVISIONING_SIGNING_SECRET
    || (process.env.NODE_ENV === "production" ? "" : "local-development-signup-status-secret-v1")
).trim();
const signupAttempts = SIGNUP_STATUS_SECRET
  ? createSignupAttemptStore({ prisma, secret: SIGNUP_STATUS_SECRET })
  : null;
const signupStatusProcessRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many signup status requests. Wait a few minutes and try again." },
});
const twilioWebhookOAuthTokenRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many webhook token requests." },
});
const twilioStagingWebhookProcessRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many staging webhook requests." },
});
const twilioStatusCallbackProcessRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  // Separate from customer form limits: provider IPs can deliver bursts.
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many delivery callbacks. Retry later.' },
});
const telegramActionsProcessRateLimiter = rateLimit({
  windowMs: PUBLIC_ROUTE_WINDOW_MS,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many Telegram approval requests. Wait a few minutes and try again." },
});
const TRIAL_REMINDER_CHECK_INTERVAL_MS = parsePositiveInt(process.env.TRIAL_REMINDER_CHECK_INTERVAL_MS, 60 * 60 * 1000);
const TRIAL_USAGE_LIMIT_ENABLED = isEnabled(process.env.TRIAL_USAGE_LIMIT_ENABLED);
const TRIAL_USAGE_WARNING_SECONDS = parsePositiveInt(process.env.TRIAL_USAGE_WARNING_SECONDS, 20 * 60);
const TRIAL_USAGE_LIMIT_SECONDS = Math.max(
  TRIAL_USAGE_WARNING_SECONDS,
  parsePositiveInt(process.env.TRIAL_USAGE_LIMIT_SECONDS, 60 * 60)
);
const TRIAL_USAGE_COMPLETION_RESERVE_SECONDS = Math.min(
  TRIAL_USAGE_LIMIT_SECONDS,
  parsePositiveInt(process.env.TRIAL_USAGE_COMPLETION_RESERVE_SECONDS, 5 * 60)
);
const TRIAL_USAGE_POLICY_INTERVAL_MS = parsePositiveInt(process.env.TRIAL_USAGE_POLICY_INTERVAL_MS, 5 * 60 * 1000);
const TRIAL_USAGE_MIN_CALL_SECONDS = parsePositiveInt(process.env.TRIAL_USAGE_MIN_CALL_SECONDS, 15);
const TRIAL_USAGE_RESERVATION_GRACE_SECONDS = parsePositiveInt(process.env.TRIAL_USAGE_RESERVATION_GRACE_SECONDS, 120);
const TRIAL_USAGE_GATE_WEBHOOK_URL = String(
  process.env.TRIAL_USAGE_GATE_WEBHOOK_URL
    || `${String(process.env.PUBLIC_APP_URL || "https://api.myaipa.ca").trim().replace(/\/+$/, "")}/api/webhooks/voice`
).trim();
const STRIPE_SECRET_KEY = String(process.env.STRIPE_SECRET_KEY || "").trim();
const STRIPE_PRICE_ID = String(process.env.STRIPE_PRICE_ID || "").trim();
const STRIPE_WEBHOOK_SECRET = String(process.env.STRIPE_WEBHOOK_SECRET || "").trim();
const STRIPE_TRIAL_DAYS = Math.max(0, Number(process.env.STRIPE_TRIAL_DAYS || 14) || 0);
const STRIPE_PLAN_DISPLAY = String(process.env.STRIPE_PLAN_DISPLAY || "$79/month plus applicable tax").trim();
const STRIPE_SANDBOX_TEST_PASSWORD = String(process.env.STRIPE_SANDBOX_TEST_PASSWORD || "").trim();
const STRIPE_SANDBOX_TEST_PASSWORD_SCRYPT = String(
  process.env.STRIPE_SANDBOX_TEST_PASSWORD_SCRYPT
  || "3ee648c2a91b198dd5e3ca8bf18d4fba38f3b2bea4dd2fffe2f089d87e94a274"
).trim().toLowerCase();
const STRIPE_SANDBOX_SESSION_COOKIE = "myaipa_stripe_sandbox_session";
const STRIPE_SANDBOX_SCENARIO_COOKIE = "myaipa_stripe_sandbox_scenario";
const STRIPE_ADMIN_SUBSCRIPTION_LIMIT = Math.max(1, Math.min(500, Number(process.env.STRIPE_ADMIN_SUBSCRIPTION_LIMIT || 100) || 100));
const WEBHOOK_REPLAY_RETENTION_MS = Math.min(
  30 * 24 * 60 * 60 * 1000,
  parsePositiveInt(process.env.WEBHOOK_REPLAY_RETENTION_MS, 7 * 24 * 60 * 60 * 1000)
);
const WEBHOOK_PROCESSING_LEASE_MS = Math.min(
  30 * 60 * 1000,
  parsePositiveInt(process.env.WEBHOOK_PROCESSING_LEASE_MS, 5 * 60 * 1000)
);
const WEBHOOK_REPLAY_MAX_ENTRIES = Math.min(50000, parsePositiveInt(process.env.WEBHOOK_REPLAY_MAX_ENTRIES, 5000));
const stripe = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;
const VAPI_API_KEY = String(process.env.VAPI_API_KEY || "").trim();
const VAPI_API_BASE_URL = String(process.env.VAPI_API_BASE_URL || "https://api.vapi.ai").trim().replace(/\/+$/, "");
const VAPI_PREVIEW_ASSISTANT_ID = String(process.env.VAPI_PREVIEW_ASSISTANT_ID || "").trim();
const VAPI_PREVIEW_MAX_DURATION_SECONDS = Math.max(
  15,
  Math.min(60, Number(process.env.VAPI_PREVIEW_MAX_DURATION_SECONDS || 60) || 60)
);
const VAPI_CALL_LIMIT = Math.max(1, Math.min(1000, Number(process.env.VAPI_CALL_LIMIT || 100) || 100));
const VAPI_DEFAULT_BUSINESS_ID = parsePositiveInt(process.env.VAPI_DEFAULT_BUSINESS_ID, 1);
const VAPI_VOICE_SIGNUP_PHONE = normalizePhoneForMatch(
  process.env.VAPI_VOICE_SIGNUP_PHONE || "+12495033301"
);
const VAPI_VOICE_SIGNUP_SMS_FROM = normalizePhoneForMatch(
  process.env.VAPI_VOICE_SIGNUP_SMS_FROM || VAPI_VOICE_SIGNUP_PHONE
);
const VAPI_VOICE_SIGNUP_PHONE_NUMBER_ID = String(
  process.env.VAPI_VOICE_SIGNUP_PHONE_NUMBER_ID || "236c7331-e3a4-4061-b304-8b551f1ca064"
).trim();
const VAPI_VOICE_SIGNUP_ASSISTANT_ID = String(
  process.env.VAPI_VOICE_SIGNUP_ASSISTANT_ID || "6f734a42-2d3a-47db-b883-e5d147dffb63"
).trim();
const VAPI_REQUIRE_BUSINESS_MAPPING = process.env.VAPI_REQUIRE_BUSINESS_MAPPING == null
  ? String(process.env.NODE_ENV || "").toLowerCase() === "production"
  : isEnabled(process.env.VAPI_REQUIRE_BUSINESS_MAPPING);
const VAPI_AUTO_SYNC_INTERVAL_MS = parsePositiveInt(process.env.VAPI_AUTO_SYNC_INTERVAL_MS, 15 * 60 * 1000);
const VAPI_AUTO_SYNC_ENABLED = isEnabled(process.env.VAPI_AUTO_SYNC_ENABLED);
const LEAD_HANDOFF_CHECK_INTERVAL_MS = parsePositiveInt(process.env.LEAD_HANDOFF_CHECK_INTERVAL_MS, 60 * 1000);
const TWILIO_ACCOUNT_SID = String(process.env.TWILIO_ACCOUNT_SID || "").trim();
const TWILIO_AUTH_TOKEN = String(process.env.TWILIO_AUTH_TOKEN || "").trim();
const TWILIO_API_KEY_SID = String(process.env.TWILIO_API_KEY_SID || "").trim();
const TWILIO_API_KEY_SECRET = String(process.env.TWILIO_API_KEY_SECRET || "").trim();
const TWILIO_STATUS_CALLBACK_URL = String(process.env.TWILIO_STATUS_CALLBACK_URL || "").trim();
const TWILIO_API_BASE_URL = String(process.env.TWILIO_API_BASE_URL || "https://api.twilio.com").trim().replace(/\/+$/, "");
const SMS_SUPPRESSION_API_KEY = String(process.env.SMS_SUPPRESSION_API_KEY || "").trim();
const SMS_SUPPRESSION_CHECK_URL = String(
  process.env.SMS_SUPPRESSION_CHECK_URL || "https://api.myaipa.ca/api/integrations/sms/suppression/check"
).trim();
const INTEGRATION_API_KEY = String(process.env.INTEGRATION_API_KEY || process.env.MAKE_SIGNUP_WEBHOOK_API_KEY || "").trim();
const MONITOR_API_KEY = String(process.env.MONITOR_API_KEY || "").trim();
const VAPI_WEBHOOK_SECRET = String(process.env.VAPI_WEBHOOK_SECRET || "").trim();
const FIXED_MONTHLY_COSTS_JSON = String(process.env.FIXED_MONTHLY_COSTS_JSON || "").trim();
const FIXED_MONTHLY_COST_USD = numberOrNull(process.env.FIXED_MONTHLY_COST_USD) || 0;
const MISSED_CALL_ALERT_ENABLED = isEnabled(process.env.MISSED_CALL_ALERT_ENABLED);
const DAILY_DIGEST_ENABLED = isEnabled(process.env.DAILY_DIGEST_ENABLED);
const FRONTEND_APP_URL = String(process.env.FRONTEND_APP_URL || "https://www.myaipa.ca").trim().replace(/\/+$/, "");
const CUSTOMER_SUPPORT_PHONE = normalizePhoneForMatch(process.env.CUSTOMER_SUPPORT_PHONE || "+12495033301") || "+12495033301";
const FORWARDING_VERIFICATION_STATUS_CALLBACK_URL = String(
  process.env.FORWARDING_VERIFICATION_STATUS_CALLBACK_URL
  || `${String(process.env.PUBLIC_API_BASE_URL || process.env.BACKEND_PUBLIC_URL || process.env.PUBLIC_APP_URL || "").replace(/\/+$/, "")}/api/webhooks/twilio/forwarding-verification-status`
).trim();
const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || "").trim();
const TELEGRAM_ADMIN_USER_ID = normalizeTelegramIdentity(
  process.env.TELEGRAM_ADMIN_USER_ID || (/^[1-9][0-9]{0,19}$/.test(TELEGRAM_CHAT_ID) ? TELEGRAM_CHAT_ID : "")
);
const TELEGRAM_WEBHOOK_SECRET = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
const TELEGRAM_ACTION_SIGNING_SECRET = String(process.env.TELEGRAM_ACTION_SIGNING_SECRET || "");
const TELEGRAM_WEBHOOK_URL = String(
  process.env.TELEGRAM_WEBHOOK_URL || "https://api.myaipa.ca/api/webhooks/telegram/actions"
).trim();
const TELEGRAM_GUARDED_ACTIONS_ENABLED = isEnabled(process.env.TELEGRAM_GUARDED_ACTIONS_ENABLED)
  && Boolean(TELEGRAM_BOT_TOKEN)
  && TELEGRAM_WEBHOOK_SECRET.length >= 32
  && TELEGRAM_ACTION_SIGNING_SECRET.length >= 32
  && Boolean(TELEGRAM_ADMIN_USER_ID && TELEGRAM_CHAT_ID);
const RUNTIME_TELEGRAM_ALERTS_ENABLED = process.env.RUNTIME_TELEGRAM_ALERTS_ENABLED == null
  ? String(process.env.NODE_ENV || "").toLowerCase() === "production"
  : isEnabled(process.env.RUNTIME_TELEGRAM_ALERTS_ENABLED);
const INCIDENT_SAFE_AUTO_REPAIR_ENABLED = process.env.INCIDENT_SAFE_AUTO_REPAIR_ENABLED == null
  ? false
  : isEnabled(process.env.INCIDENT_SAFE_AUTO_REPAIR_ENABLED);
const INCIDENT_CODE_REPAIR_ENABLED = isEnabled(process.env.INCIDENT_CODE_REPAIR_ENABLED);
// Separate opt-in; deploying code does not activate hosted investigations.
const INCIDENT_INVESTIGATION_ENABLED = process.env.INCIDENT_INVESTIGATION_ENABLED === 'true';
const INCIDENT_CODE_REPAIR_MAX_DAILY = parsePositiveInt(process.env.INCIDENT_CODE_REPAIR_MAX_DAILY, 3);
const INCIDENT_CODE_REPAIR_COOLDOWN_MS = parsePositiveInt(
  process.env.INCIDENT_CODE_REPAIR_COOLDOWN_MS,
  60 * 60 * 1000
);
const INCIDENT_READINESS_TIMEOUT_MS = Math.min(
  15_000,
  parsePositiveInt(process.env.INCIDENT_READINESS_TIMEOUT_MS, 5_000)
);
const fatalIncidentPath = path.join(dataDir, "fatal-incident.json");
const runtimeIncidentPath = path.join(dataDir, "runtime-incidents.json");
const telegramOutboxPath = path.join(dataDir, "telegram-outbox.json");
const USE_DATABASE_OPERATIONAL_STATE = String(
  process.env.OPERATIONAL_STATE_BACKEND
  || (String(process.env.NODE_ENV || "").toLowerCase() === "production" ? "database" : "file")
).trim().toLowerCase() === "database";

async function recordRuntimeIncident(_filePath, incident) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? recordRuntimeIncidentDb(prisma, incident)
    : recordRuntimeIncidentFile(runtimeIncidentPath, incident);
}

async function listRuntimeIncidents(_filePath, options) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? listRuntimeIncidentsDb(prisma, options)
    : listRuntimeIncidentsFile(runtimeIncidentPath, options);
}

async function acknowledgeRuntimeIncident(_filePath, incidentId) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? acknowledgeRuntimeIncidentDb(prisma, incidentId)
    : acknowledgeRuntimeIncidentFile(runtimeIncidentPath, incidentId);
}

async function updateRuntimeIncidentRemediation(_filePath, incidentId, transition) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? updateRuntimeIncidentRemediationDb(prisma, incidentId, transition)
    : updateRuntimeIncidentRemediationFile(runtimeIncidentPath, incidentId, transition);
}

async function enqueueTelegramMessage(options) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? enqueueTelegramMessageDb(prisma, options)
    : enqueueTelegramMessageFile(options);
}

async function getTelegramDeliveryReceipt(_filePath, itemId) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? getTelegramDeliveryReceiptDb(prisma, itemId)
    : getTelegramDeliveryReceiptFile(telegramOutboxPath, itemId);
}

async function processTelegramOutbox(options) {
  return USE_DATABASE_OPERATIONAL_STATE
    ? processTelegramOutboxDb(prisma, options)
    : processTelegramOutboxFile(options);
}
const GITHUB_SUPPORT_TOKEN = String(process.env.GITHUB_SUPPORT_TOKEN || "").trim();
const GITHUB_SUPPORT_REPO = String(process.env.GITHUB_SUPPORT_REPO || "OllieinCanada/MyA.I.PA").trim();
const GITHUB_SUPPORT_LABELS = parseCsv(process.env.GITHUB_SUPPORT_LABELS || "");
const GITHUB_INCIDENT_REPAIR_REPO = String(
  process.env.GITHUB_INCIDENT_REPAIR_REPO || GITHUB_SUPPORT_REPO || "OllieinCanada/MyA.I.PA"
).trim();
const INCIDENT_REPAIR_DISPATCH_SECRET = String(process.env.INCIDENT_REPAIR_DISPATCH_SECRET || "");
const GITHUB_INCIDENT_REPAIR_APP_CONFIGURED = hasGitHubAppCredentials(process.env);

async function getIncidentRepairGitHubToken() {
  return getGitHubAppInstallationToken({ env: process.env });
}

function incidentRepairCredentialConfigured() {
  return GITHUB_INCIDENT_REPAIR_APP_CONFIGURED;
}
const DEFAULT_ALLOWED_ORIGINS = [
  "https://www.myaipa.ca",
  "https://myaipa.ca",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];
const ALLOWED_ORIGINS = parseCsv(process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGINS);
let vapiPreviewJwtMaterialCache = null;
const vapiPreviewCallLeases = new Map();
const VAPI_PREVIEW_MAX_CONCURRENT_CALLS = 2;

installFatalIncidentCapture({
  filePath: fatalIncidentPath,
  enabled: RUNTIME_TELEGRAM_ALERTS_ENABLED && String(process.env.NODE_ENV || "").toLowerCase() === "production",
  release: process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || "",
});

app.set("trust proxy", 1);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || isAllowedOrigin(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
  })
);

app.use(applySecurityHeaders);
app.use(noStoreSensitiveApiResponses);
app.use(rejectCompressedRequests);

app.post("/api/payments/stripe-webhook", express.raw({ type: "application/json" }), asyncRoute(async (req, res) => {
  if (!stripe || !STRIPE_WEBHOOK_SECRET) {
    return res.status(503).json({ error: "Stripe webhook is not configured." });
  }

  const signature = req.headers["stripe-signature"];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, signature, STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.error("[stripe:webhook] signature verification failed", { message: error?.message || String(error) });
    return res.status(400).send(`Webhook Error: ${error.message}`);
  }

  const replayClaim = await claimWebhookEvent({ provider: "stripe", eventId: event.id, eventType: event.type });
  if (replayClaim.duplicate) {
    return res.json({ received: true, duplicate: true });
  }
  if (!replayClaim.claimed) {
    const error = new Error("The webhook replay claim could not be established.");
    error.statusCode = 503;
    throw error;
  }

  try {
    const object = event.data?.object || {};
    if (
      event.type === "checkout.session.completed" ||
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted" ||
      event.type === "customer.subscription.trial_will_end" ||
      event.type === "invoice.paid" ||
      event.type === "invoice.payment_failed"
    ) {
      console.log("[stripe:webhook] received", {
        type: event.type,
        objectRefHash: hashKey(String(object.id || "")).slice(0, 16),
        customerRefHash: hashKey(String(object.customer?.id || object.customer || object.customer_email || "")).slice(0, 16),
        status: object.status || object.payment_status || null,
        metadataKeyCount: Object.keys(object.metadata || {}).length,
      });
    }

    if (event.type === "checkout.session.completed") {
      if (isTrialPaymentSetupSession(object)) {
        try {
          const paymentSetup = await completeTrialPaymentSetup({ stripe, session: object });
          upsertSignupDashboardFromSubscription(paymentSetup.subscription, {
            paymentMethodReady: paymentSetup.paymentReady,
            paymentMethodAddedAt: new Date().toISOString(),
            paymentStatus: "payment_method_ready",
          });
        } catch (error) {
          safelyNotifyRuntimeFailure(error, {
            area: "billing and trial workflow",
            provider: "stripe",
            operation: "save trial payment method",
            snapshot: {
              "Checkout reference": hashKey(String(object.id || event.id || "")).slice(0, 16),
              "Customer linked": Boolean(object.customer) ? "Yes" : "No",
              "Subscription linked": Boolean(object.metadata?.subscriptionId) ? "Yes" : "No",
            },
            dedupeFingerprint: `stripe-trial-payment-setup:${hashKey(String(object.id || event.id || "unknown"))}`,
            lastCheckpoint: "Stripe authenticated the Checkout completion, but My AI PA could not attach it to the existing trial.",
          });
          throw error;
        }
      } else {
      await scheduleTrialReminderFromCheckoutSession(object);
      const pendingSignup = takePendingStripeSignup(object.id);
      const checkoutRecord = upsertSignupDashboardFromCheckoutSession(object, {
        status: "checkout_completed",
        ...(pendingSignup?.summary || {}),
      });
      if (pendingSignup?.payload) {
        const makePayload = buildStripeSignupMakePayload(pendingSignup.payload, object);
        try {
          const makeResult = await sendMakeSignupCompleted(makePayload);
          const makeData = makeResult.data || {};
          const makeAssessment = classifyMakeSignupResponse(makeResult.body, makeData);
          if (!makeAssessment.complete) {
            await createPendingSignupVerification({
              payload: makePayload,
              ownerEmail: pendingSignup.summary?.ownerEmail || checkoutRecord?.ownerEmail || "",
              businessName: pendingSignup.summary?.businessName || checkoutRecord?.businessName || "",
              reviewReasons: ["provisioning_incomplete"],
              ipHash: "",
              purpose: "manual_review_recovery",
              ttlMs: 7 * 24 * 60 * 60 * 1000,
            });
            const incompleteRecord = upsertSignupDashboardRecord({
              ...checkoutRecord,
              ...(pendingSignup.summary || {}),
              status: "setup_error",
              makeStatus: makeResult.status,
              makeError: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
              makeResponseKind: makeAssessment.kind,
              ...makeFailureRecordFields(makeAssessment),
              makeEventKey: makeResult.eventKey,
              makeRequestId: makeResult.requestId,
              makeDurationMs: makeResult.durationMs,
            });
            await safelyNotifySignupOperations(makePayload, {
              state: "provisioning_failed",
              detail: `Checkout provisioning response was ${makeAssessment.kind}`,
              record: incompleteRecord,
              makeAssessment,
              diagnosticOperationId: makeResult.diagnosticOperationId,
            });
          } else {
            const phoneProvisioning = await inspectSignupPhoneProvisioning(makeData, makeResult.body);
            if (phoneProvisioning.status !== "ready") {
              await createPendingSignupVerification({
                payload: makePayload,
                ownerEmail: pendingSignup.summary?.ownerEmail || checkoutRecord?.ownerEmail || "",
                businessName: pendingSignup.summary?.businessName || checkoutRecord?.businessName || "",
                reviewReasons: [phoneProvisioning.code || "phone_provisioning_not_ready"],
                ipHash: "",
                purpose: "manual_review_recovery",
                ttlMs: 7 * 24 * 60 * 60 * 1000,
              });
            }
            const provisionedRecord = upsertSignupDashboardRecord({
              ...checkoutRecord,
              ...(pendingSignup.summary || {}),
              status: phoneProvisioning.status === "ready" ? "setup_ready" : `provisioning_${phoneProvisioning.status}`,
              makeStatus: makeResult.status,
              makeError: phoneProvisioning.status === "ready" ? "" : phoneProvisioning.code,
              makeResponseKind: makeAssessment.kind,
              ...makeFailureRecordFields({}),
              makeEventKey: makeResult.eventKey,
              makeRequestId: makeResult.requestId,
              makeDurationMs: makeResult.durationMs,
              twilioPhoneNumber: phoneProvisioning.status === "ready" ? phoneProvisioning.e164 : "",
              vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId,
              vapiAssistantId: makeAssessment.vapiAssistantId,
              phoneProvisioningStatus: phoneProvisioning.status,
              phoneProvisioningCode: phoneProvisioning.code,
            });
            await safelyNotifySignupOperations(makePayload, {
              state: phoneProvisioning.status === "ready" ? "provisioning_ready" : "provisioning_failed",
              detail: phoneProvisioning.status === "ready" ? "Phone and assistant verified after checkout" : phoneProvisioning.code,
              record: provisionedRecord,
            });
          }
        } catch (error) {
          const providerFailure = makeFailureFromError(error, "MAKE_WEBHOOK");
          console.error("[stripe:webhook] Make handoff after checkout failed", {
            checkoutRefHash: hashKey(String(object.id || "")).slice(0, 16),
            provider: providerFailure.provider || "make",
            providerCode: providerFailure.providerCode || "MAKE_SIGNUP_FAILED",
            providerStatus: providerFailure.providerStatus || null,
          });
          await createPendingSignupVerification({
            payload: makePayload,
            ownerEmail: pendingSignup.summary?.ownerEmail || checkoutRecord?.ownerEmail || "",
            businessName: pendingSignup.summary?.businessName || checkoutRecord?.businessName || "",
            reviewReasons: ["provisioning_unreachable"],
            ipHash: "",
            purpose: "manual_review_recovery",
            ttlMs: 7 * 24 * 60 * 60 * 1000,
          });
          const failedRecord = upsertSignupDashboardRecord({
            ...checkoutRecord,
            ...(pendingSignup.summary || {}),
            status: "setup_error",
            makeError: providerFailure.providerCode || "MAKE_SIGNUP_FAILED",
            ...makeFailureRecordFields(providerFailure),
          });
          await safelyNotifySignupOperations(makePayload, {
            state: "provisioning_failed",
            detail: "Checkout provisioning webhook failed",
            record: failedRecord,
            providerFailure,
            diagnosticOperationId: error.signupDiagnosticOperationId,
          });
        }
      }
      }
    }

    if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.trial_will_end"].includes(event.type)) {
      upsertSignupDashboardFromSubscription(object);
      scheduleTrialReminderFromSubscription(object);
    }

    if (event.type === "customer.subscription.deleted") {
      markTrialReminderCancelled(object.id);
      upsertSignupDashboardFromSubscription(object, { status: "subscription_cancelled" });
    }

    if (event.type === "invoice.payment_failed") {
      upsertSignupDashboardRecord({
        subscriptionId: typeof object.subscription === "string" ? object.subscription : object.subscription?.id || "",
        customerId: typeof object.customer === "string" ? object.customer : object.customer?.id || "",
        ownerEmail: String(object.customer_email || "").trim(),
        paymentStatus: "payment_failed",
        paymentMethodReady: false,
        lastPaymentFailedAt: new Date().toISOString(),
        status: "payment_failed",
      });
      const paymentFailure = Object.assign(new Error("Stripe reported that a customer invoice payment failed."), {
        code: "INVOICE.PAYMENT_FAILED",
        provider: "stripe",
        providerCode: "INVOICE.PAYMENT_FAILED",
      });
      safelyNotifyRuntimeFailure(paymentFailure, {
        area: "billing and trial workflow",
        provider: "stripe",
        operation: "customer invoice payment",
        snapshot: {
          "Invoice reference": hashKey(String(object.id || event.id || "")).slice(0, 16),
          "Payment status": "payment_failed",
          "Subscription linked": Boolean(object.subscription) ? "Yes" : "No",
        },
        dedupeFingerprint: `stripe-invoice-payment-failed:${hashKey(String(object.id || event.id || "unknown"))}`,
        lastCheckpoint: "Stripe authenticated the webhook and My AI PA recorded the failed payment state.",
      });
    }

    if (event.type === "invoice.paid") {
      upsertSignupDashboardRecord({
        subscriptionId: typeof object.subscription === "string" ? object.subscription : object.subscription?.id || "",
        customerId: typeof object.customer === "string" ? object.customer : object.customer?.id || "",
        ownerEmail: String(object.customer_email || "").trim(),
        paymentStatus: "paid",
        lastPaymentSucceededAt: new Date().toISOString(),
        status: "subscription_active",
      });
    }

    const replayCompleted = await completeWebhookEvent(replayClaim);
    if (!replayCompleted) {
      const error = new Error("The webhook replay claim could not be completed.");
      error.statusCode = 503;
      throw error;
    }
    res.json({ received: true, duplicate: false });
  } catch (error) {
    await releaseWebhookEvent(replayClaim);
    throw error;
  }
}));

app.use('/api/signup/form-observation', observationBodyGuard({ jsonParser: express.json({ limit: '8kb' }), isAllowedOrigin,
  createLimiter: formObservationCreateLimiter, updateLimiter: formObservationUpdateLimiter }));
// Owner sign-in accepts only a short signed credential, not the general API's
// larger body allowance. Register this before the shared JSON parser.
app.use('/api/admin/owner-sign-in', (req, res, next) => {
  express.json({ limit: '2kb' })(req, res, error => {
    // Parser errors can contain pieces of their input. Never echo/log a private
    // sign-in credential through the shared error/incident handler.
    if (error) return res.status(error.type === 'entity.too.large' ? 413 : 400)
      .json({ error: 'Invalid private sign-in request.' });
    return next();
  });
});
app.use(express.json({ limit: JSON_BODY_LIMIT }));
// Body-carried signed proof must be parsed before the skip decision, otherwise
// valid JSON callbacks would accidentally consume the failed-auth budget.
app.use([
  '/api/integrations/provisioning/audit-latest-call',
  '/api/integrations/vapi/repair-sms-routing',
  '/api/integrations/vapi/sync-now',
  '/api/integrations/twilio/purchase-number',
  '/api/integrations/vapi/create-signup-assistant',
  '/api/integrations/vapi/import-twilio-number',
], provisioningRequestProcessRateLimiter);

function normalizeClientErrorType(value) {
  const type = String(value || "browser_error").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
  return ["uncaught_error", "unhandled_rejection", "resource_error", "react_error"].includes(type)
    ? type
    : "browser_error";
}

function normalizeClientErrorRoute(value) {
  const route = String(value || "/").split(/[?#]/, 1)[0].toLowerCase();
  if (/^\/(signup|admin|dashboard|privacy|terms|links|try-demo)(?:\/|$)/.test(route)) {
    return `/${route.split("/").filter(Boolean)[0]}`;
  }
  if (/^\/demo\//.test(route)) return "/demo";
  if (/^\/trades(?:\/|$)/.test(route)) return "/trades";
  return "/";
}

function claimClientErrorGlobalSlot(now = Date.now()) {
  if (!clientErrorGlobalWindowStartedAt || now - clientErrorGlobalWindowStartedAt >= 15 * 60 * 1000) {
    clientErrorGlobalWindowStartedAt = now;
    clientErrorGlobalWindowCount = 0;
  }
  if (clientErrorGlobalWindowCount >= CLIENT_ERROR_GLOBAL_MAX_REQUESTS) return false;
  clientErrorGlobalWindowCount += 1;
  return true;
}

function shouldAlertClientResourceError(key, now = Date.now()) {
  for (const [existingKey, value] of clientResourceErrorCounts) {
    if (now - value.startedAt >= 15 * 60 * 1000) clientResourceErrorCounts.delete(existingKey);
  }
  const current = clientResourceErrorCounts.get(key);
  const next = current && now - current.startedAt < 15 * 60 * 1000
    ? { startedAt: current.startedAt, count: current.count + 1 }
    : { startedAt: now, count: 1 };
  clientResourceErrorCounts.set(key, next);
  return next.count === CLIENT_RESOURCE_ERROR_ALERT_THRESHOLD;
}

app.post("/api/client-errors", clientErrorProcessRateLimiter, (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  if (!claimClientErrorGlobalSlot()) {
    return res.status(202).json({ ok: true, accepted: false });
  }
  const type = normalizeClientErrorType(body.type);
  const route = normalizeClientErrorRoute(body.route);
  const error = new Error(redactIncidentText(String(body.message || "Browser code stopped unexpectedly.")).slice(0, 240));
  error.code = `CLIENT_${type.toUpperCase()}`.slice(0, 80);
  const release = String(body.release || "unknown").replace(/[^a-z0-9_.-]+/gi, "").slice(0, 40);
  if (type === "resource_error" && !shouldAlertClientResourceError(`${route}:${release}`)) {
    return res.status(202).json({ ok: true, accepted: true });
  }
  safelyNotifyRuntimeFailure(error, {
    area: "website browser",
    route,
    severity: type === "resource_error" ? "warning" : "critical",
    reasonCode: error.code,
    reason: `A browser reported an uncaught ${type.replace(/_/g, " ")}: ${error.message || "No safe message was available."} The underlying cause is not yet independently confirmed.`,
    whatFailed: `Website browser error on ${route}`,
    impact: type === "resource_error"
      ? "A website asset repeatedly failed to load. The page may be degraded, but a full browser crash is not confirmed."
      : "The visitor's page may have stopped before their current My AI PA action completed.",
    snapshot: {
      Page: route,
      "Error type": type,
      Component: String(body.component || "not reported").replace(/[^a-z0-9 _.-]+/gi, "").slice(0, 80),
      Release: release,
    },
    release,
    dedupeFingerprint: `browser:${type}:${route}:${release}`,
    lastCheckpoint: "The website loaded far enough for its browser error reporter to run.",
    nextAction: "Open the exact page, check the browser and deployment logs for this release, and confirm the affected action still works before asking the visitor to retry.",
  });
  res.status(202).json({ ok: true, accepted: true });
});

app.get("/api/outreach/audio/:filename", (req, res) => {
  const filePath = resolveAudioFile(dataDir, req.params.filename);
  if (!filePath) return res.status(404).json({ error: "Outreach audio was not found." });
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("Content-Disposition", `inline; filename="${path.basename(filePath)}"`);
  return res.sendFile(filePath);
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function parsePositiveInt(value, fallback) {
  if (value == null || value === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function parseCsv(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function loadPowerShellEnvAssignments(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*\$env:([A-Z][A-Z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(.+?))\s*$/);
    if (!match) continue;
    const key = match[1];
    if (process.env[key]) continue;
    process.env[key] = String(match[2] ?? match[3] ?? match[4] ?? "").trim();
  }
}

function isAllowedOrigin(origin) {
  const allowed = ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : DEFAULT_ALLOWED_ORIGINS;
  return allowed.includes(origin);
}

function parseCookies(req) {
  const raw = String(req.headers.cookie || "").trim();
  if (!raw) return {};
  return raw.split(/;\s*/).reduce((acc, part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) acc[key] = decodeURIComponent(value);
    return acc;
  }, {});
}

function applySecurityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (String(req.path || "").startsWith("/api/")) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  }
  next();
}

function noStoreSensitiveApiResponses(req, res, next) {
  if (/^\/api\/(admin|customer|leads\/acknowledge)\b/.test(String(req.path || ""))) {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  next();
}

function acknowledgementPage({ token, state = "confirm" }) {
  const safeToken = String(token || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const states = {
    confirm: { eyebrow: "New lead", title: "Confirm you received this lead", body: "This records that a person has seen the lead. It will stop the backup-contact escalation.", action: true },
    success: { eyebrow: "Lead acknowledged", title: "You’re all set", body: "My AI PA recorded your acknowledgement. You can close this page.", action: false },
    already: { eyebrow: "Already acknowledged", title: "This lead is already confirmed", body: "No further action is required.", action: false },
    invalid: { eyebrow: "Link unavailable", title: "This acknowledgement link is invalid", body: "Open the original owner text again or contact your administrator.", action: false },
    expired: { eyebrow: "Link expired", title: "This acknowledgement link has expired", body: "Contact your administrator so the lead can be reviewed manually.", action: false },
  };
  const copy = states[state] || states.invalid;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${copy.title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07142d;color:#fff;font:18px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}.card{width:min(560px,calc(100% - 40px));box-sizing:border-box;padding:38px;border:1px solid #29436e;border-radius:24px;background:#0d1e3d;box-shadow:0 24px 80px #0007}.eyebrow{color:#70d7ff;font-size:14px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}h1{font-size:clamp(30px,7vw,46px);line-height:1.05;margin:12px 0 18px}p{color:#d9e7ff;margin:0 0 28px}button{width:100%;border:0;border-radius:14px;padding:17px 20px;background:#16a765;color:white;font:800 18px system-ui;cursor:pointer}small{display:block;margin-top:18px;color:#9eb2d2}</style></head><body><main class="card"><div class="eyebrow">${copy.eyebrow}</div><h1>${copy.title}</h1><p>${copy.body}</p>${copy.action ? `<form method="post" action="/api/leads/acknowledge"><input type="hidden" name="token" value="${safeToken}"><button type="submit">Acknowledge lead</button></form><small>Opening this page does not confirm the lead. Only the button does.</small>` : ""}</main></body></html>`;
}

function sendAcknowledgementPage(res, { token = "", state, statusCode = 200 }) {
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'");
  return res.status(statusCode).type("html").send(acknowledgementPage({ token, state }));
}

function getAdminPassword() {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) {
    const err = new Error("ADMIN_PASSWORD is not set on the backend.");
    err.statusCode = 500;
    throw err;
  }
  return expected;
}

function getAdminSessionSecret() {
  return process.env.ADMIN_SESSION_SECRET || `${getAdminPassword()}:session`;
}

function signAdminSessionPayload(payload) {
  return crypto.createHmac("sha256", getAdminSessionSecret()).update(payload).digest("hex");
}

function createAdminSessionToken() {
  const payload = Buffer.from(
    JSON.stringify({
      exp: Date.now() + ADMIN_SESSION_TTL_MS,
    })
  ).toString("base64url");
  return `${payload}.${signAdminSessionPayload(payload)}`;
}

function hasValidAdminSession(req) {
  const token = parseCookies(req)[ADMIN_SESSION_COOKIE];
  if (!token || !token.includes(".")) return false;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;

  const expectedSignature = signAdminSessionPayload(payload);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return false;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number(data?.exp || 0) > Date.now();
  } catch (_err) {
    return false;
  }
}

function setAdminSessionCookie(res, token) {
  const isProduction = process.env.NODE_ENV === "production";
  const cookie = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`,
  ];
  if (isProduction) {
    cookie.push("Secure");
  }
  res.setHeader("Set-Cookie", cookie.join("; "));
}

function clearAdminSessionCookie(res) {
  const isProduction = process.env.NODE_ENV === "production";
  const cookie = [
    `${ADMIN_SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isProduction) {
    cookie.push("Secure");
  }
  res.setHeader("Set-Cookie", cookie.join("; "));
}

function getCustomerDashboardSessionSecret() {
  const secret = String(process.env.CUSTOMER_DASHBOARD_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET || "").trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    const err = new Error("CUSTOMER_DASHBOARD_SESSION_SECRET or ADMIN_SESSION_SECRET must be configured.");
    err.statusCode = 500;
    throw err;
  }
  return "myaipa-local-customer-dashboard-session";
}

function getCustomerDashboardLookupHash(email, phone) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const normalizedPhone = normalizeCustomerDashboardPhone(phone);
  if (!normalizedEmail || !normalizedPhone) return "";
  return hashKey(`${normalizedEmail}|${normalizedPhone}`);
}

function getLegacyCustomerDashboardLookupHash(email, phone) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const normalizedPhone = normalizePhoneForMatch(phone);
  if (!normalizedEmail || !normalizedPhone) return "";
  return hashKey(`${normalizedEmail}|${normalizedPhone}`);
}

function hashCustomerDashboardCode(lookupHash, code) {
  return crypto
    .createHmac("sha256", getCustomerDashboardSessionSecret())
    .update(`customer-dashboard-code:${lookupHash}:${String(code || "")}`)
    .digest("hex");
}

async function createCustomerDashboardLoginCode(lookupHash, now = Date.now()) {
  const normalizedLookupHash = String(lookupHash || "").trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalizedLookupHash)) return "";
  const code = String(crypto.randomInt(100000, 1000000));
  await storeDashboardLoginCode({
    lookupHash: normalizedLookupHash,
    codeHash: hashCustomerDashboardCode(normalizedLookupHash, code),
    expiresAt: now + CUSTOMER_DASHBOARD_CODE_TTL_MS,
    now,
  });
  return code;
}

async function verifyCustomerDashboardLoginCode(lookupHash, code, now = Date.now()) {
  const normalizedLookupHash = String(lookupHash || "").trim().toLowerCase();
  const suppliedHash = hashCustomerDashboardCode(normalizedLookupHash, String(code || "").replace(/\D/g, ""));
  return verifyDashboardLoginCode({
    lookupHash: normalizedLookupHash,
    codeHash: suppliedHash,
    maxAttempts: CUSTOMER_DASHBOARD_CODE_MAX_ATTEMPTS,
    now,
  });
}

function maskCustomerDashboardPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length >= 4 ? `••• ••• ${digits.slice(-4)}` : "your registered phone";
}

function signCustomerDashboardSessionPayload(payload) {
  return crypto
    .createHmac("sha256", getCustomerDashboardSessionSecret())
    .update(`customer-dashboard:${payload}`)
    .digest("hex");
}

function createCustomerDashboardSessionToken({ email, phone }) {
  const lookupHash = getCustomerDashboardLookupHash(email, phone);
  if (!lookupHash) return "";
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      lookupHash,
      exp: Date.now() + CUSTOMER_DASHBOARD_SESSION_TTL_MS,
    })
  ).toString("base64url");
  return `${payload}.${signCustomerDashboardSessionPayload(payload)}`;
}

function getCustomerDashboardSessionLookupHash(req) {
  const token = parseCookies(req)[CUSTOMER_DASHBOARD_SESSION_COOKIE];
  if (!token || !token.includes(".")) return "";
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return "";

  const expectedSignature = signCustomerDashboardSessionPayload(payload);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return "";
  }

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data?.v !== 1 || Number(data?.exp || 0) <= Date.now()) return "";
    return /^[a-f0-9]{32}$/.test(String(data?.lookupHash || "")) ? data.lookupHash : "";
  } catch (_err) {
    return "";
  }
}

function setCustomerDashboardSessionCookie(res, token) {
  const isProduction = process.env.NODE_ENV === "production";
  const cookie = [
    `${CUSTOMER_DASHBOARD_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/api/customer/dashboard",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(CUSTOMER_DASHBOARD_SESSION_TTL_MS / 1000)}`,
  ];
  if (isProduction) cookie.push("Secure");
  res.setHeader("Set-Cookie", cookie.join("; "));
}

function clearCustomerDashboardSessionCookie(res) {
  const isProduction = process.env.NODE_ENV === "production";
  const cookie = [
    `${CUSTOMER_DASHBOARD_SESSION_COOKIE}=`,
    "Path=/api/customer/dashboard",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isProduction) cookie.push("Secure");
  res.setHeader("Set-Cookie", cookie.join("; "));
}

function hasValidAdminPassword(req, { allowBody = false } = {}) {
  const supplied = req.headers["x-admin-password"] || (allowBody ? req.body?.password : "");
  return safeEqualString(supplied, getAdminPassword());
}

function getMakeSignupWebhookConfig() {
  return {
    url: String(process.env.MAKE_SIGNUP_WEBHOOK_URL || "").trim(),
    apiKey: String(process.env.MAKE_SIGNUP_WEBHOOK_API_KEY || "").trim(),
  };
}

function getMakeSignupWebhookToken() {
  try {
    const url = new URL(getMakeSignupWebhookConfig().url);
    return url.pathname.split("/").filter(Boolean).pop() || "";
  } catch (_err) {
    return "";
  }
}

function safeEqualString(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function hasValidIntegrationKey(req) {
  if (!INTEGRATION_API_KEY) return false;
  const authHeader = String(req.headers.authorization || "").trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const supplied =
    String(req.headers["x-myaipa-integration-key"] || "").trim() ||
    String(req.headers["x-vapi-secret"] || "").trim() ||
    String(req.headers["x-api-key"] || "").trim() ||
    String(req.headers["x-make-apikey"] || "").trim() ||
    String(bearerMatch?.[1] || "").trim();
  return safeEqualString(supplied, INTEGRATION_API_KEY);
}

function getVapiWebhookSecret() {
  const resolved = resolveVapiWebhookSecret({
    configuredSecret: VAPI_WEBHOOK_SECRET,
    apiKey: VAPI_API_KEY,
    nodeEnv: process.env.NODE_ENV,
  });
  if (resolved.secret) return resolved.secret;
  return String(process.env.NODE_ENV || "").toLowerCase() === "production" ? "" : INTEGRATION_API_KEY;
}

function hasValidVapiWebhookKey(req) {
  const expected = getVapiWebhookSecret();
  if (!expected) return false;
  const authHeader = String(req.headers.authorization || "").trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const supplied = String(req.headers["x-vapi-secret"] || "").trim()
    || String(bearerMatch?.[1] || "").trim();
  return safeEqualString(supplied, expected);
}

function getPublicBaseUrl(req) {
  const configured = String(process.env.PUBLIC_APP_URL || process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (configured) {
    const parsed = new URL(configured);
    if (String(process.env.NODE_ENV || "").toLowerCase() === "production"
      && (parsed.protocol !== "https:" || /^(localhost|127\.0\.0\.1)$/i.test(parsed.hostname))) {
      const error = new Error("PUBLIC_APP_URL must be a public HTTPS URL in production.");
      error.statusCode = 503;
      throw error;
    }
    return configured;
  }

  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  const inferred = host ? `${proto}://${host}` : "http://localhost:3000";
  if (String(process.env.NODE_ENV || "").toLowerCase() === "production") {
    const parsed = new URL(inferred);
    if (parsed.protocol !== "https:" || /^(localhost|127\.0\.0\.1)$/i.test(parsed.hostname)) {
      const error = new Error("A public HTTPS application URL is required in production.");
      error.statusCode = 503;
      throw error;
    }
  }
  return inferred;
}

function getStripeReturnUrls(req) {
  const baseUrl = getPublicBaseUrl(req);
  return {
    successUrl: String(process.env.STRIPE_SUCCESS_URL || "").trim() || `${baseUrl}/#/signup?payment=success`,
    cancelUrl: String(process.env.STRIPE_CANCEL_URL || "").trim() || `${baseUrl}/#/signup?payment=cancelled`,
  };
}

function getSignupVerificationUrl(req, token, channel = "email") {
  const configured = String(process.env.SIGNUP_VERIFICATION_BASE_URL || "").trim().replace(/\/+$/, "");
  const baseUrl = configured || getPublicBaseUrl(req);
  const normalizedChannel = normalizeVerificationChannel(channel);
  const channelProof = createVerificationChannelProof(token, normalizedChannel, getAdminSessionSecret());
  return `${baseUrl}/api/integrations/verify-signup-contact?token=${encodeURIComponent(token)}&channel=${encodeURIComponent(normalizedChannel)}&channelProof=${encodeURIComponent(channelProof)}`;
}

function getEmailTransportConfig() {
  const host = String(process.env.SMTP_HOST || "").trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = String(process.env.SMTP_USER || "").trim();
  const pass = String(process.env.SMTP_PASS || "").trim();
  const from = String(process.env.EMAIL_FROM || process.env.SMTP_FROM || "").trim();

  if (!host || !from) return null;

  return {
    from,
    transport: {
      host,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure: isEnabled(process.env.SMTP_SECURE),
      auth: user || pass ? { user, pass } : undefined,
    },
  };
}

function createSmtpDeliveryError(error, operation = "email delivery") {
  const sourceCode = String(error?.code || "").trim().toUpperCase();
  const responseCode = Number(error?.responseCode || 0);
  const sourceText = `${sourceCode} ${String(error?.command || "")} ${String(error?.message || "")}`.toUpperCase();
  let providerCode = "SMTP_DELIVERY_FAILED";
  if (sourceCode === "EAUTH" || responseCode === 535 || /AUTHENTICAT|CREDENTIAL/.test(sourceText)) {
    providerCode = "SMTP_AUTH_FAILED";
  } else if (["ETIMEDOUT", "ETIMEOUT"].includes(sourceCode) || /TIMED? OUT/.test(sourceText)) {
    providerCode = "SMTP_TIMEOUT";
  } else if (sourceCode === "EENVELOPE" || /RECIPIENT|MAILBOX|REJECTED/.test(sourceText)) {
    providerCode = "SMTP_RECIPIENT_REJECTED";
  } else if ([421, 450, 451, 452].includes(responseCode) || /RATE|QUOTA|TOO MANY/.test(sourceText)) {
    providerCode = "SMTP_RATE_LIMITED";
  } else if (["ESOCKET", "ECONNECTION", "ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(sourceCode)) {
    providerCode = "SMTP_CONNECTION_FAILED";
  }
  const wrapped = new Error(`Email provider ${operation} failed.`);
  wrapped.code = providerCode;
  wrapped.provider = "smtp";
  wrapped.providerCode = providerCode;
  wrapped.statusCode = 502;
  if (Number.isInteger(responseCode) && responseCode >= 100 && responseCode <= 599) {
    wrapped.providerStatus = responseCode;
  }
  return wrapped;
}

async function sendOutreachEmailMessage(message) {
  const emailConfig = getEmailTransportConfig();
  if (!emailConfig) {
    const error = new Error("SMTP email delivery is not configured on the backend.");
    error.statusCode = 503;
    error.code = "OUTREACH_EMAIL_NOT_CONFIGURED";
    error.provider = "smtp";
    error.providerCode = error.code;
    throw error;
  }
  const transporter = nodemailer.createTransport(emailConfig.transport);
  try {
    return await transporter.sendMail({
      from: emailConfig.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
  } catch (error) {
    throw createSmtpDeliveryError(error, "outreach email delivery");
  } finally {
    transporter.close();
  }
}

function ensurePendingStripeSignupStore() {
  fs.mkdirSync(path.dirname(pendingStripeSignupPath), { recursive: true });
  if (!fs.existsSync(pendingStripeSignupPath)) {
    fs.writeFileSync(pendingStripeSignupPath, "{}\n");
  }
}

function readPendingStripeSignupStore() {
  if (process.env.RECOVERY_STRICT_FILE_READS === "true") return readRecoveryFileStore(pendingStripeSignupPath);
  ensurePendingStripeSignupStore();
  try {
    const data = JSON.parse(fs.readFileSync(pendingStripeSignupPath, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writePendingStripeSignupStore(store) {
  ensurePendingStripeSignupStore();
  fs.writeFileSync(pendingStripeSignupPath, `${JSON.stringify(store, null, 2)}\n`);
}

function prunePendingStripeSignupStore(store, now = Date.now()) {
  const ttlMs = Math.max(SIGNUP_VERIFICATION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  for (const [sessionId, record] of Object.entries(store)) {
    if (record?.completedAt || Number(record?.createdAt || 0) + ttlMs <= now) {
      delete store[sessionId];
    }
  }
  return store;
}

function savePendingStripeSignup(session, record) {
  const sessionId = String(session?.id || "").trim();
  if (!sessionId) return;
  const store = prunePendingStripeSignupStore(readPendingStripeSignupStore());
  store[sessionId] = {
    ...record,
    sessionId,
    checkoutUrl: session?.url || "",
    createdAt: Date.now(),
  };
  writePendingStripeSignupStore(store);
}

function takePendingStripeSignup(sessionId) {
  const key = String(sessionId || "").trim();
  if (!key) return null;
  const store = prunePendingStripeSignupStore(readPendingStripeSignupStore());
  const record = store[key] || null;
  if (record) {
    delete store[key];
    writePendingStripeSignupStore(store);
  }
  return record;
}

let legacyPendingSignupMigrationPromise = null;

async function ensureLegacyPendingSignupMigration() {
  if (!legacyPendingSignupMigrationPromise) {
    legacyPendingSignupMigrationPromise = (async () => {
      if (!fs.existsSync(legacyPendingSignupPath)) return 0;
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(legacyPendingSignupPath, "utf8"));
      } catch (error) {
        console.warn("[signup:verification] skipped an unreadable legacy verification file", {
          code: String(error?.code || "LEGACY_VERIFICATION_FILE_INVALID").slice(0, 80),
        });
        return 0;
      }
      return pendingSignupVerifications.importLegacyRecords(parsed);
    })();
  }
  return legacyPendingSignupMigrationPromise;
}

async function readPendingSignupStore() {
  await ensureLegacyPendingSignupMigration();
  const records = await pendingSignupVerifications.listActive();
  return Object.fromEntries(records.map((record) => [record.tokenHash, record]));
}

async function createPendingSignupVerification({
  payload,
  ownerEmail,
  businessName,
  reviewReasons,
  ipHash,
  purpose = "email_verification",
  ttlMs = SIGNUP_VERIFICATION_TTL_MS,
}) {
  await ensureLegacyPendingSignupMigration();
  return pendingSignupVerifications.create({ payload, ownerEmail, businessName, reviewReasons, ipHash, purpose, ttlMs });
}

async function retainPendingSignupRecoveryPayload({ tokenHash, record, payload, reviewReasons = record?.reviewReasons } = {}) {
  if (!tokenHash || !record || !payload) return null;
  return pendingSignupVerifications.retainForRecovery(tokenHash, { record, payload, reviewReasons });
}

async function sendSignupVerificationEmail({ req, ownerEmail, ownerName, businessName, token }) {
  const verificationUrl = getSignupVerificationUrl(req, token, "email");
  const emailConfig = getEmailTransportConfig();
  const subject = `Verify your email for ${businessName || "My AI PA"}`;
  const safeOwnerName = ownerName || "there";
  const text = [
    `Hi ${safeOwnerName},`,
    "",
    "Please verify your email before we create your My AI PA agent.",
    "",
    verificationUrl,
    "",
    "This link expires in 24 hours. If you did not request this, you can ignore this email.",
  ].join("\n");
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a;max-width:640px">
      <h1 style="font-size:28px;line-height:1.1;margin:0 0 16px">Verify your email</h1>
      <p>Hi ${escapeHtml(safeOwnerName)},</p>
      <p>Please verify your email before we create your My AI PA agent for <strong>${escapeHtml(businessName || "your business")}</strong>.</p>
      <p>
        <a href="${verificationUrl}" style="display:inline-block;background:#07142a;color:#fff;text-decoration:none;font-weight:700;padding:14px 18px;border-radius:10px">
          Verify email and continue setup
        </a>
      </p>
      <p style="font-size:14px;color:#475569">This link expires in 24 hours. If the button does not work, copy and paste this URL into your browser:</p>
      <p style="font-size:14px;word-break:break-all;color:#2563eb">${verificationUrl}</p>
    </div>
  `;

  if (!emailConfig) {
    if (process.env.NODE_ENV !== "production" || isEnabled(process.env.EMAIL_VERIFICATION_DEV_MODE)) {
      console.warn("[signup:verification] SMTP is not configured. Dev verification link:", verificationUrl);
      return { sent: false, devVerificationUrl: verificationUrl };
    }
    const err = new Error("Email verification is enabled, but SMTP is not configured.");
    err.statusCode = 500;
    err.code = "SMTP_NOT_CONFIGURED";
    err.provider = "smtp";
    err.providerCode = err.code;
    throw err;
  }

  const transporter = nodemailer.createTransport(emailConfig.transport);
  try {
    await transporter.sendMail({
      from: emailConfig.from,
      to: ownerEmail,
      subject,
      text,
      html,
    });
  } catch (error) {
    throw createSmtpDeliveryError(error, "signup verification delivery");
  } finally {
    transporter.close();
  }

  return { sent: true };
}

async function sendSignupCompletionEmail({ to, subject, text, content }) {
  const emailConfig = getEmailTransportConfig();
  if (!emailConfig) {
    return { sent: false, skipped: true, reason: "smtp_not_configured" };
  }
  const transporter = nodemailer.createTransport(emailConfig.transport);
  try {
    await transporter.sendMail({
      from: emailConfig.from,
      to,
      subject,
      text,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a;max-width:640px">
          <h1 style="font-size:28px;line-height:1.1;margin:0 0 16px">Your My AI PA number is ready</h1>
          <p>Your assigned AI phone number is:</p>
          <p style="font-size:24px;font-weight:800"><a href="tel:${escapeHtml(content.phone)}" style="color:#07142a">${escapeHtml(content.displayPhone)}</a></p>
          <p>Your protected routing and sample-text checks passed. Open the private testing station and make one test call before forwarding customer calls.</p>
          <p><a href="${escapeHtml(`${FRONTEND_APP_URL}/#/dashboard`)}" style="display:inline-block;background:#07142a;color:#fff;text-decoration:none;font-weight:700;padding:14px 18px;border-radius:10px">Open your dashboard</a></p>
        </div>
      `,
    });
  } catch (error) {
    throw createSmtpDeliveryError(error, "setup-complete delivery");
  } finally {
    transporter.close();
  }
}

async function removePendingSignupVerification(token) {
  await pendingSignupVerifications.removeToken(token);
}

async function recordPendingSignupDeliveryChannels(token, channels) {
  return pendingSignupVerifications.recordDeliveryChannels(
    token,
    [...new Set((channels || []).map(normalizeVerificationChannel))]
  );
}

function getVoiceSignupReviewReasons(env = process.env) {
  return isEnabled(env.SIGNUP_REQUIRE_MANUAL_APPROVAL)
    ? ["manual_approval_enabled"]
    : [];
}

async function beginVoiceSignupVerification({ req, parameters, call }) {
  const payload = buildVoiceSignupPayload(parameters, {
    callId: call?.id || call?.callId || call?.externalId || "",
  });
  const owner = payload.owner || {};
  const business = payload.business || {};
  const reviewReasons = getVoiceSignupReviewReasons();
  payload.security = { ...(payload.security || {}), reviewRequired: false, reviewReasons };
  const token = await createPendingSignupVerification({
    payload,
    ownerEmail: owner.email,
    businessName: business.name,
    reviewReasons,
    ipHash: hashKey(`voice:${payload.source?.callId || owner.phone || owner.email}`),
  });
  const smsVerificationUrl = getSignupVerificationUrl(req, token, "sms");
  let emailResult = null;
  let emailError = null;
  let smsResult = null;
  let smsError = null;

  try {
    emailResult = await sendSignupVerificationEmail({
      req,
      ownerEmail: owner.email,
      ownerName: owner.name,
      businessName: business.name,
      token,
    });
  } catch (error) {
    emailError = error;
  }

  try {
    smsResult = await deliverSignupVerificationText({
      ownerPhone: owner.phone,
      businessName: business.name,
      verificationUrl: smsVerificationUrl,
      sendSms: (request) => sendSmsViaTwilio({ ...request, env: getVapiVoiceSignupSmsEnvironment() }),
      fetchStatus: (request) => fetchSmsStatusViaTwilio({ ...request, env: getVapiVoiceSignupSmsEnvironment() }),
    });
  } catch (error) {
    smsError = error;
  }

  const emailSent = emailResult?.sent === true;
  const smsSent = Boolean(smsResult && smsResult.mocked !== true);
  await recordPendingSignupDeliveryChannels(token, [
    ...(emailSent ? ["email"] : []),
    ...(smsSent ? ["sms"] : []),
  ]);
  const emailFailureCode = String(emailError?.providerCode || emailError?.code || "SMTP_DELIVERY_NOT_SENT")
    .toUpperCase().replace(/[^A-Z0-9_.:-]+/g, "_").slice(0, 80);
  const smsFailureCode = String(smsError?.providerCode || smsError?.code || "SMS_DELIVERY_NOT_SENT")
    .toUpperCase().replace(/[^A-Z0-9_.:-]+/g, "_").slice(0, 80);
  if (!emailSent && !smsSent) {
    await removePendingSignupVerification(token);
    const error = new Error("The signup details were valid, but the verification link could not be delivered.");
    error.statusCode = 503;
    error.code = "VOICE_SIGNUP_VERIFICATION_DELIVERY_FAILED";
    error.deliveryErrors = {
      email: emailFailureCode,
      sms: smsFailureCode,
    };
    safelyNotifyRuntimeFailure(error, {
      area: "voice signup verification delivery",
      reasonCode: error.code,
      reason: "Both the verification email and verification text failed, so the customer has no working verification link.",
      whatFailed: "Both voice-signup verification delivery channels failed",
      impact: "The signup is not verified or provisioned, and the customer cannot continue until a fresh link is delivered.",
      businessName: business.name,
      snapshot: {
        "Email delivery code": emailFailureCode,
        "Text delivery code": smsFailureCode,
        "Pending verification removed": "Yes",
      },
      lastCheckpoint: "The signup details were validated, but neither delivery provider confirmed a sent verification link.",
      nextAction: "Open the configured email-provider activity and Twilio messaging logs, resolve each stated code, then resend one fresh verification link.",
      signInDestination: "Email provider activity; then Twilio Console → Monitor → Messaging logs",
      dedupeFingerprint: `voice-signup-verification-both:${hashKey(payload.source?.callId || owner.email || owner.phone)}`,
    });
    error.telegramIncidentHandled = true;
    throw error;
  }

  if (!emailSent && emailError) {
    safelyNotifyRuntimeFailure(emailError, {
      area: "voice signup verification delivery",
      provider: "smtp",
      operation: "signup verification email",
      businessName: business.name,
      whatFailed: "The verification email failed while the verification text succeeded",
      impact: "The customer can continue using the texted link, but the email copy was not delivered.",
      snapshot: { "Email sent": "No", "Text sent": "Yes", "Provider code": emailFailureCode },
      lastCheckpoint: "Twilio confirmed the verification text request, but the email provider did not confirm email delivery.",
      dedupeFingerprint: `voice-signup-verification-email:${hashKey(payload.source?.callId || owner.email || owner.phone)}:${emailFailureCode}`,
    });
  }
  if (!smsSent && smsError) {
    safelyNotifyRuntimeFailure(smsError, {
      area: "voice signup verification delivery",
      provider: smsError?.provider || "twilio",
      operation: "signup verification text",
      businessName: business.name,
      whatFailed: "The verification text failed while the verification email succeeded",
      impact: "The customer can continue using the emailed link, but the text copy was not delivered.",
      snapshot: { "Email sent": "Yes", "Text sent": "No", "Provider code": smsFailureCode },
      lastCheckpoint: "The email provider confirmed the verification email request, but the SMS provider did not confirm the text request.",
      dedupeFingerprint: `voice-signup-verification-sms:${hashKey(payload.source?.callId || owner.email || owner.phone)}:${smsFailureCode}`,
    });
  }

  const signupRecord = upsertSignupDashboardFromPayload(payload, {
    status: "pending_verification",
    emailVerificationRequired: true,
    verificationDeliveryPolicy: "sms_primary_email_optional",
    verificationDeliveryChannels: [
      ...(emailSent ? ["email"] : []),
      ...(smsSent ? ["sms"] : []),
    ],
    emailVerificationSentAt: emailSent ? new Date().toISOString() : undefined,
    smsVerificationSentAt: smsSent ? new Date().toISOString() : undefined,
    ...(smsResult ? verificationDeliveryFields(smsResult) : {}),
    signupSource: "voice",
    vapiCallId: payload.source?.callId || "",
    reviewRequired: false,
    reviewReasons,
  });
  await safelyNotifySignupOperations(payload, {
    state: "verification_sent",
    detail: `Verification sent by ${emailSent && smsSent ? "email and text" : emailSent ? "email" : "text"}`,
    record: signupRecord,
  });
  if (reviewReasons.length) await safelyNotifySignupOperations(payload, { state: "signup_flagged", record: signupRecord });

  const deliveryChannels = [
    ...(emailSent ? ["email"] : []),
    ...(smsSent ? ["text message"] : []),
  ];
  const deliveryMessage = emailSent && smsSent
    ? "The verification link was sent by email and text."
    : emailSent
      ? "The verification link was sent by email."
      : "The verification link was sent by text.";
  return {
    ok: true,
    businessName: business.name,
    verificationRequired: true,
    deliveryChannels,
    message: `${deliveryMessage} Once you verify it, we'll finish setup and send your assistant number.`,
  };
}

function ensureTrialReminderStore() {
  fs.mkdirSync(path.dirname(trialReminderPath), { recursive: true });
  if (!fs.existsSync(trialReminderPath)) {
    fs.writeFileSync(trialReminderPath, "{}\n");
  }
}

function readTrialReminderStore() {
  if (process.env.RECOVERY_STRICT_FILE_READS === "true") return readRecoveryFileStore(trialReminderPath);
  ensureTrialReminderStore();
  try {
    const data = JSON.parse(fs.readFileSync(trialReminderPath, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writeTrialReminderStore(store) {
  ensureTrialReminderStore();
  fs.writeFileSync(trialReminderPath, `${JSON.stringify(store, null, 2)}\n`);
}

function ensureSignupDashboardStore() {
  fs.mkdirSync(path.dirname(signupDashboardPath), { recursive: true });
  if (!fs.existsSync(signupDashboardPath)) {
    fs.writeFileSync(signupDashboardPath, "{}\n");
  }
}

function readSignupDashboardStore() {
  if (process.env.RECOVERY_STRICT_FILE_READS === "true") return readRecoveryFileStore(signupDashboardPath);
  ensureSignupDashboardStore();
  try {
    const data = JSON.parse(fs.readFileSync(signupDashboardPath, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writeSignupDashboardStore(store) {
  ensureSignupDashboardStore();
  signupAssociationFence.check(JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')), store);
  fs.writeFileSync(signupDashboardPath, `${JSON.stringify(store, null, 2)}\n`);
}

function ensureVapiCallSyncStore() {
  fs.mkdirSync(path.dirname(vapiCallSyncPath), { recursive: true });
  if (!fs.existsSync(vapiCallSyncPath)) {
    fs.writeFileSync(vapiCallSyncPath, "{}\n");
  }
}

function readVapiCallSyncStore() {
  if (process.env.RECOVERY_STRICT_FILE_READS === "true") return readRecoveryFileStore(vapiCallSyncPath);
  ensureVapiCallSyncStore();
  try {
    const data = JSON.parse(fs.readFileSync(vapiCallSyncPath, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writeVapiCallSyncStore(store, changedCallIds) {
  // The paced sweep can span incoming webhooks. Merge only its touched rows
  // into a fresh file snapshot, without overwriting a newer webhook stamp.
  const current = readVapiCallSyncStore();
  for (const id of changedCallIds) {
    if (!store[id]) continue;
    if (Date.parse(current[id]?.syncedAt) > Date.parse(store[id]?.syncedAt)) continue;
    current[id] = store[id];
  }
  fs.writeFileSync(vapiCallSyncPath, `${JSON.stringify(current, null, 2)}\n`);
}

function getWebhookReplayKey(provider, eventId) {
  const normalizedProvider = String(provider || "").trim().toLowerCase().slice(0, 80);
  const normalizedEventId = String(eventId || "").trim().slice(0, 240);
  if (!normalizedProvider || !normalizedEventId) return "";
  return hashKey(`${normalizedProvider}:${normalizedEventId}`);
}

function pruneWebhookReplayStore(store, now = Date.now(), maxEntries = WEBHOOK_REPLAY_MAX_ENTRIES) {
  const result = store && typeof store === "object" && !Array.isArray(store) ? store : {};
  for (const [key, record] of Object.entries(result)) {
    if (!record || Number(record.expiresAt || 0) <= now) delete result[key];
  }

  const entries = Object.entries(result);
  if (entries.length > maxEntries) {
    entries
      .sort((a, b) => Number(a[1]?.claimedAt || 0) - Number(b[1]?.claimedAt || 0))
      .slice(0, entries.length - maxEntries)
      .forEach(([key]) => delete result[key]);
  }
  return result;
}

function claimWebhookReplayStore(store, { provider, eventId, eventType = "", now = Date.now(), claimToken = "" } = {}) {
  const key = getWebhookReplayKey(provider, eventId);
  if (!key) return { claimed: false, duplicate: false, skipped: true, key: "" };

  const normalizedStore = pruneWebhookReplayStore(store, now);
  const existing = normalizedStore[key];
  if (
    existing?.status === "completed" ||
    (existing?.status === "processing" && Number(existing.leaseExpiresAt || 0) > now)
  ) {
    return {
      claimed: false,
      duplicate: true,
      skipped: false,
      key,
      status: existing.status,
    };
  }

  const token = claimToken || crypto.randomBytes(18).toString("base64url");
  normalizedStore[key] = {
    provider: String(provider || "").trim().toLowerCase().slice(0, 80),
    eventIdHash: hashKey(String(eventId || "").trim()),
    eventType: String(eventType || "").trim().slice(0, 160),
    status: "processing",
    claimToken: token,
    claimedAt: now,
    leaseExpiresAt: now + WEBHOOK_PROCESSING_LEASE_MS,
    expiresAt: now + WEBHOOK_REPLAY_RETENTION_MS,
  };
  pruneWebhookReplayStore(normalizedStore, now);
  return { claimed: true, duplicate: false, skipped: false, key, claimToken: token };
}

async function claimWebhookEvent(details) {
  const key = getWebhookReplayKey(details?.provider, details?.eventId);
  return claimWebhookReplay({
    key,
    provider: details?.provider,
    eventIdHash: hashKey(String(details?.eventId || "").trim()),
    eventType: details?.eventType,
    now: details?.now,
    claimToken: details?.claimToken,
    leaseMs: WEBHOOK_PROCESSING_LEASE_MS,
    retentionMs: WEBHOOK_REPLAY_RETENTION_MS,
  });
}

async function completeWebhookEvent(claim, now = Date.now()) {
  if (!claim?.claimed || !claim.key || !claim.claimToken) return false;
  return completeWebhookReplay({
    key: claim.key,
    claimToken: claim.claimToken,
    retentionMs: WEBHOOK_REPLAY_RETENTION_MS,
    now,
  });
}

async function releaseWebhookEvent(claim) {
  if (!claim?.claimed || !claim.key || !claim.claimToken) return false;
  return releaseWebhookReplay({ key: claim.key, claimToken: claim.claimToken });
}

async function claimTwilioWebhookRequest(req, eventType) {
  const eventId = buildTwilioReplayIdentity({
    headers: req?.headers || {},
    body: req?.body || {},
    eventType,
  });
  if (!eventId) return { claimed: false, duplicate: false, skipped: true, invalid: true };
  return claimWebhookEvent({ provider: "twilio", eventId, eventType });
}

function parseVapiBusinessMap() {
  const raw = String(process.env.VAPI_BUSINESS_MAP || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed)
        .map(([key, value]) => [String(key).trim().toLowerCase(), Number(value)])
        .filter(([key, value]) => key && Number.isInteger(value) && value > 0)
    );
  } catch (error) {
    console.warn("[vapi:sync] VAPI_BUSINESS_MAP must be valid JSON", { message: error?.message || String(error) });
    return {};
  }
}

function normalizePhoneForMatch(value) {
  return String(value || "").replace(/[^\d+]/g, "").replace(/^00/, "+").toLowerCase();
}

function normalizeCustomerDashboardPhone(value) {
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (raw.startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return digits;
}

function customerDashboardPhonesMatch(left, right) {
  const normalizedLeft = normalizeCustomerDashboardPhone(left);
  const normalizedRight = normalizeCustomerDashboardPhone(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

function getCustomerDashboardEmails(record = {}) {
  return [...new Set([
    record.dashboardLoginEmail,
    record.ownerEmail,
  ]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter((value) => value && isValidEmailAddress(value)))];
}

function getCustomerDashboardAccessPriority(record = {}) {
  const status = String(record.status || "").trim().toLowerCase();
  if (status === "setup_ready" && record.twilioPhoneNumber) return 400;
  if (status === "setup_ready") return 300;
  if (record.twilioPhoneNumber) return 200;
  if (["provisioning_pending", "setup_started", "subscription_trialing"].includes(status)) return 100;
  return 0;
}

function sortCustomerDashboardLoginRecords(records = []) {
  return [...records].sort((left, right) => (
    getCustomerDashboardAccessPriority(right) - getCustomerDashboardAccessPriority(left)
      || Number(new Date(right.updatedAt || right.signedUpAt || right.createdAt || 0))
        - Number(new Date(left.updatedAt || left.signedUpAt || left.createdAt || 0))
  ));
}

function planCustomerDashboardLoginEmailRepair(signupStore, {
  subscriptionId,
  currentEmail,
  newEmail,
  phone,
  now = new Date().toISOString(),
} = {}) {
  const targetSubscriptionId = String(subscriptionId || "").trim();
  const expectedEmail = String(currentEmail || "").trim().toLowerCase();
  const correctedEmail = String(newEmail || "").trim().toLowerCase();
  const expectedPhone = normalizeCustomerDashboardPhone(phone);
  if (!targetSubscriptionId || targetSubscriptionId.length > 120) {
    const error = new Error("A valid subscription is required for the dashboard identity repair.");
    error.statusCode = 400;
    throw error;
  }
  if (!isValidEmailAddress(expectedEmail) || !isValidEmailAddress(correctedEmail) || !expectedPhone) {
    const error = new Error("The current email, corrected email, and signup phone are required.");
    error.statusCode = 400;
    throw error;
  }

  const store = signupStore && typeof signupStore === "object" ? signupStore : {};
  const subscriptionEntries = Object.entries(store).filter(([, record]) => (
    String(record?.subscriptionId || "").trim() === targetSubscriptionId
  ));
  const alreadyRepaired = subscriptionEntries.find(([, record]) => (
    String(record?.dashboardLoginEmail || "").trim().toLowerCase() === correctedEmail
      && [record?.ownerPhone, record?.businessPhone].some((candidate) => customerDashboardPhonesMatch(candidate, expectedPhone))
  ));
  if (alreadyRepaired) {
    return { store, record: alreadyRepaired[1], unchanged: true };
  }
  const targetEntry = subscriptionEntries.find(([, record]) => (
    String(record?.ownerEmail || "").trim().toLowerCase() === expectedEmail
      && [record?.ownerPhone, record?.businessPhone].some((candidate) => customerDashboardPhonesMatch(candidate, expectedPhone))
  ));

  if (!targetEntry) {
    const error = new Error("The exact signup record was not found; no dashboard identity was changed.");
    error.statusCode = 404;
    throw error;
  }

  const nextStore = { ...store };
  const repairedRecord = {
    ...targetEntry[1],
    dashboardLoginEmail: correctedEmail,
    dashboardLoginEmailUpdatedAt: now,
    updatedAt: now,
  };
  nextStore[targetEntry[0]] = repairedRecord;
  return { store: nextStore, record: repairedRecord, unchanged: false };
}

function getVapiNestedString(value, paths) {
  for (const pathKey of paths) {
    const cursor = getVapiNestedValue(value, pathKey);
    if (cursor != null && String(cursor).trim()) return String(cursor).trim();
  }
  return "";
}

function getVapiNestedValue(value, pathKey) {
  const parts = String(pathKey || "").split(".");
  let cursor = value;
  for (const part of parts) {
    cursor = cursor && typeof cursor === "object" ? cursor[part] : undefined;
  }
  return cursor;
}

function formatVapiTranscriptValue(value) {
  if (typeof value === "string") return value.trim();
  if (!Array.isArray(value)) return "";
  return value
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (!item || typeof item !== "object") return "";
      const role = item.role || item.speaker || item.name || item.type || "speaker";
      const message = item.message || item.content || item.text || item.transcript || "";
      if (!String(message || "").trim()) return "";
      const time = Number(item.time ?? item.start ?? item.startTime);
      const timePrefix = Number.isFinite(time) ? `[${Math.floor(time / 60)}:${String(Math.round(time % 60)).padStart(2, "0")}] ` : "";
      return `${timePrefix}${String(role).trim()}: ${String(message).trim()}`;
    })
    .filter(Boolean)
    .join("\n");
}

function summarizeVapiToolCalls(call) {
  const identified = new Map();
  const anonymous = new Set();
  const visited = new Set();
  function add(toolCall) {
    const name = getVapiNestedString(toolCall, ["function.name", "name"]);
    const id = String(toolCall?.id || toolCall?.toolCallId || toolCall?.tool_call_id || '').trim();
    if (name && id) identified.set(id, name);
    else if (name) anonymous.add(name);
  }

  function visit(value) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    for (const key of ["toolCallList", "toolCalls", "tool_calls"]) {
      const calls = Array.isArray(value[key]) ? value[key] : [];
      for (const toolCall of calls) {
        add(toolCall);
        visit(toolCall);
      }
    }

    const eventType = String(value.type || value.role || "").trim().toLowerCase();
    if (/tool[-_ ]?call/.test(eventType) && !/result/.test(eventType)) {
      add(value);
    }

    for (const nested of Object.values(value)) visit(nested);
  }

  visit(call);
  const toolNames = [...new Set([...identified.values(), ...anonymous])];
  return { count: identified.size, countIsExact: anonymous.size === 0, toolCallIds: [...identified.keys()], toolNames };
}

function summarizeVapiToolEnvironmentVariables(tool) {
  const variables = tool?.environmentVariables;
  if (Array.isArray(variables)) {
    return variables
      .map((variable) => {
        const name = String(variable?.name || variable?.key || "").trim();
        const configured = Boolean(
          typeof variable === "string"
            ? variable.trim()
            : variable?.value || variable?.secret || variable?.secretId || variable?.credentialId
        );
        return name ? { name, configured } : null;
      })
      .filter(Boolean);
  }
  if (variables && typeof variables === "object") {
    return Object.entries(variables)
      .map(([name, value]) => ({
        name: String(name).trim(),
        configured: Boolean(
          typeof value === "string"
            ? value.trim()
            : value?.value || value?.secret || value?.secretId || value?.credentialId || value?.id
        ),
      }))
      .filter((variable) => variable.name);
  }
  return [];
}

function getVapiToolEnvironmentVariableValue(tool, variableName) {
  const variables = tool?.environmentVariables;
  if (Array.isArray(variables)) {
    const variable = variables.find(
      (item) => String(item?.name || item?.key || "").trim() === variableName
    );
    if (typeof variable === "string") return variable.trim();
    return String(variable?.value || variable?.secret || "").trim();
  }
  if (variables && typeof variables === "object") {
    const variable = variables[variableName];
    if (typeof variable === "string") return variable.trim();
    return String(variable?.value || variable?.secret || "").trim();
  }
  return "";
}

function summarizeVapiToolResults(call) {
  const callNames = new Map();
  const results = [];
  const visited = new Set();

  function safeResult(value) {
    return parseToolResult(value);
  }

  function visit(value) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    for (const key of ["toolCallList", "toolCalls", "tool_calls"]) {
      const calls = Array.isArray(value[key]) ? value[key] : [];
      for (const toolCall of calls) {
        const id = String(toolCall?.id || toolCall?.toolCallId || toolCall?.tool_call_id || "").trim();
        const name = getVapiNestedString(toolCall, ["function.name", "name"]);
        if (id && name) callNames.set(id, name);
      }
    }

    const eventType = String(value.type || value.role || "").trim().toLowerCase();
    const toolCallId = String(value.toolCallId || value.tool_call_id || "").trim();
    if (toolCallId || /tool[-_ ]?(call[-_ ]?)?result/.test(eventType)) {
      const rawResult = value.result ?? value.content ?? value.output ?? value.message;
      const result = safeResult(rawResult);
      if (result) {
        results.push({
          toolCallId,
          name: getVapiNestedString(value, ["name", "function.name"]) || callNames.get(toolCallId) || "unknown",
          ...result,
        });
      }
    }

    for (const nested of Object.values(value)) visit(nested);
  }

  visit(call);
  return results.map(result => ({ ...result, name: result.name === 'unknown' ? callNames.get(result.toolCallId) || 'unknown' : result.name })).filter(
    (result, index, items) =>
      index === items.findIndex((item) => JSON.stringify(item) === JSON.stringify(result))
  );
}

function summarizeCompositeNotificationHealth({ toolResults = [], aiNumber, ownerNumber, customerNumber } = {}) {
  const result = toolResults.filter((item) => /^send_call_summaries_/i.test(String(item?.name || ""))).at(-1);
  if (!result) {
    return {
      status: "critical",
      code: "COMPOSITE_TOOL_RESULT_MISSING",
      summary: "No combined owner/customer notification result was recorded.",
    };
  }
  if (result.rejectedBeforeExecution) return { status: 'critical', code: 'SMS_CONFIRMATION_REJECTED',
    summary: 'The confirmation gate rejected the notification before execution. Neither text was submitted.' };
  const expectedAi = normalizePhoneForMatch(aiNumber).slice(-4);
  const expectedOwner = normalizePhoneForMatch(ownerNumber).slice(-4);
  const expectedCustomer = normalizePhoneForMatch(customerNumber).slice(-4);
  const routingMismatch = Boolean(
    (expectedAi && [result.owner?.fromLast4, result.customer?.fromLast4].filter(Boolean).some((value) => value !== expectedAi)) ||
    (expectedOwner && result.owner?.toLast4 && result.owner.toLast4 !== expectedOwner) ||
    (expectedCustomer && result.customer?.toLast4 && result.customer.toLast4 !== expectedCustomer)
  );
  if (routingMismatch) {
    return {
      status: "critical",
      code: "SMS_ROUTING_MISMATCH",
      summary: "A notification sender or destination did not match the assigned business routing.",
    };
  }
  if (result.owner?.sent !== true) {
    return {
      status: "critical",
      code: "OWNER_SMS_FAILED",
      summary: "The owner notification was not accepted by Twilio.",
      errorCode: result.owner?.errorCode || "",
    };
  }
  if (result.customer?.sent !== true) {
    return {
      status: "warning",
      code: "CUSTOMER_SMS_FAILED",
      summary: "The owner notification succeeded, but the caller confirmation did not.",
      errorCode: result.customer?.errorCode || "",
    };
  }
  return {
    status: "healthy",
    code: "BOTH_SMS_ACCEPTED",
    summary: "Both owner and caller notifications were accepted with the expected routing.",
  };
}

async function resolveBusinessIdForVapiCall(call) {
  // The webhook middleware authenticates the configured channel, not each ID's
  // ownership. These are provider-payload claims, not model tool arguments.
  // Server-owned mappings/overrides supply tenant authority; this resolver
  // does not fetch fresh provider inventory or prove a compromised sender safe.
  const businessMap = parseVapiBusinessMap();
  const suppliedIds = [call.assistantId, call.assistant?.id, call.phoneNumberId, call.phoneNumber?.id];
  if (suppliedIds.some(value => value != null && typeof value !== "string")) {
    throw Object.assign(new Error("Provider identifiers must be strings."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_INVALID_IDENTIFIER" });
  }
  const providerIds = suppliedIds
    .map(value => String(value || "").trim().toLowerCase()).filter(Boolean);
  const keys = [
    call.assistantId,
    call.assistant?.id,
    call.phoneNumberId,
    call.phoneNumber?.id,
    call.metadata?.businessId,
    call.metadata?.companyId,
    normalizePhoneForMatch(call.phoneNumber?.number),
    normalizePhoneForMatch(call.phoneNumber?.twilioPhoneNumber),
    normalizePhoneForMatch(call.destination?.number),
    normalizePhoneForMatch(call.to),
  ]
    .map((item) => String(item || "").trim().toLowerCase())
    .filter(Boolean);

  // Routing is a consistency check, not an ordered preference list. An
  // override must not hide a conflicting durable assistant/phone association.
  const routedIds = keys.filter(key => businessMap[key]).map(key => businessMap[key]);
  const knownKeys = new Set(keys.filter(key => businessMap[key]));
  if (keys.length) {
    const mappings = await prisma.vapiBusinessMapping.findMany({
      where: { matchValue: { in: keys } },
      select: { businessId: true, matchValue: true },
      take: new Set(keys).size + 1,
    });
    if (!Array.isArray(mappings) || mappings.length > new Set(keys).size
      || mappings.some(row => !keys.includes(row.matchValue) || !Number.isSafeInteger(row.businessId) || row.businessId <= 0)
      || new Set(mappings.map(row => row.matchValue)).size !== mappings.length) {
      throw Object.assign(new Error("Complete business routing evidence is required."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_INCOMPLETE" });
    }
    routedIds.push(...mappings.map(row => row.businessId));
    mappings.forEach(row => knownKeys.add(row.matchValue));
  }
  if (routedIds.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw Object.assign(new Error("Valid business routing evidence is required."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_INCOMPLETE" });
  }
  if (new Set(routedIds).size > 1) {
    throw Object.assign(new Error("Conflicting business routes require inspection."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_CONFLICT" });
  }
  // Omitted optional IDs are not the same as a supplied unknown provider ID.
  // A known assistant must not hide a stale/foreign unregistered phone (or vice
  // versa), including when a called-number fallback could otherwise match.
  if (providerIds.some(id => !knownKeys.has(id))) {
    throw Object.assign(new Error("Supplied provider identifier is not registered."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_UNKNOWN_IDENTIFIER" });
  }
  if (routedIds.length) return routedIds[0];

  const calledNumber = normalizePhoneForMatch(
    call.phoneNumber?.number ||
      call.phoneNumber?.twilioPhoneNumber ||
      call.destination?.number ||
      call.to ||
      ""
  );
  if (calledNumber) {
    const businesses = await prisma.business.findMany({ select: { id: true, phone: true } });
    const matched = businesses.filter((business) => normalizePhoneForMatch(business.phone) === calledNumber);
    if (matched.length > 1) throw Object.assign(new Error("Called number matches conflicting businesses."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_CONFLICT" });
    if (matched.length === 1) return matched[0].id;
  }

  // Call-derived actions never inherit an unrelated default tenant, even when
  // the legacy optional-mapping setting is false. No runtime setting is changed.
  throw Object.assign(new Error("No trusted business mapping matched this Vapi call."), { statusCode: 422, code: "VAPI_BUSINESS_ROUTE_REQUIRED" });
}

function getVapiVoiceSignupExecutionBusinessId(call = {}) {
  const calledNumber = normalizePhoneForMatch(
    call.phoneNumber?.number ||
      call.phoneNumber?.twilioPhoneNumber ||
      call.destination?.number ||
      call.to ||
      ""
  );
  const phoneNumberId = String(call.phoneNumberId || call.phoneNumber?.id || "").trim();
  const assistantId = String(call.assistantId || call.assistant?.id || "").trim();
  const trusted = Boolean(
    (VAPI_VOICE_SIGNUP_PHONE && calledNumber === VAPI_VOICE_SIGNUP_PHONE) ||
      (VAPI_VOICE_SIGNUP_PHONE_NUMBER_ID && phoneNumberId === VAPI_VOICE_SIGNUP_PHONE_NUMBER_ID) ||
      (VAPI_VOICE_SIGNUP_ASSISTANT_ID && assistantId === VAPI_VOICE_SIGNUP_ASSISTANT_ID)
  );
  if (!trusted) {
    const error = new Error("Voice signup is allowed only on the dedicated My AI PA signup line.");
    error.statusCode = 422;
    error.code = "VAPI_VOICE_SIGNUP_ROUTE_REQUIRED";
    throw error;
  }
  return VAPI_DEFAULT_BUSINESS_ID;
}

function getVapiVoiceSignupSmsEnvironment(env = process.env) {
  return {
    ...env,
    TWILIO_FROM_NUMBER: VAPI_VOICE_SIGNUP_SMS_FROM,
  };
}

function mapVapiStatus(value, endedReason = "") {
  return mapCallStatus(value, endedReason);
}

function getVapiDurationSeconds(call) {
  const direct = Number(call.durationSec || call.durationSeconds || call.duration || 0);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
  const startedAt = new Date(call.startedAt || call.createdAt || call.started_at || 0).getTime();
  const endedAt = new Date(call.endedAt || call.ended_at || call.completedAt || call.endedReasonAt || 0).getTime();
  if (startedAt && endedAt && endedAt > startedAt) return Math.round((endedAt - startedAt) / 1000);
  return null;
}

function getVapiTranscript(call) {
  const direct = getVapiNestedString(call, ["transcript", "analysis.transcript"]);
  if (direct) return direct;
  const artifactTranscript = formatVapiTranscriptValue(getVapiNestedValue(call, "artifact.transcript"));
  if (artifactTranscript) return artifactTranscript;
  const messages = formatVapiTranscriptValue(getVapiNestedValue(call, "artifact.messages"));
  if (messages) return messages;
  const openAiMessages = formatVapiTranscriptValue(getVapiNestedValue(call, "artifact.messagesOpenAIFormatted"));
  if (openAiMessages) return openAiMessages;
  const fallbackMessages = formatVapiTranscriptValue(call.messages || call.messagesOpenAIFormatted);
  if (fallbackMessages) return fallbackMessages;
  return getVapiNestedString(call, ["summary", "analysis.summary"]) || null;
}

function getVapiSummary(call) {
  return (
    getVapiNestedString(call, [
      "summary",
      "analysis.summary",
      "artifact.summary",
    ]) || null
  );
}

function getVapiRecordingUrl(call) {
  return (
    getVapiNestedString(call, [
      "recordingUrl",
      "recording.url",
      "artifact.recordingUrl",
      "artifact.recording.url",
      "artifact.recording.stereoUrl",
      "artifact.recording.mono.combinedUrl",
      "artifact.recording.mono.customerUrl",
      "artifact.recording.mono.url",
      "artifact.recording.stereo.url",
      "artifact.recording",
      "stereoRecordingUrl",
    ]) || null
  );
}

function getVapiCustomerSafeMessages(call) {
  const candidates = [
    getVapiNestedValue(call, "artifact.messages"),
    call?.messages,
  ];
  const messages = candidates.find(Array.isArray) || [];
  return messages.slice(0, 500).map((item) => ({
    role: String(item?.role || item?.speaker || item?.speakerLabel || "speaker").trim().slice(0, 40),
    message: String(item?.message || item?.text || item?.content || item?.transcript || "").trim().slice(0, 5000),
    secondsFromStart: numberOrNull(item?.secondsFromStart ?? item?.time ?? item?.startTime),
    duration: numberOrNull(item?.duration),
  })).filter((item) => item.message);
}

function getVapiArtifactMetrics(call) {
  const candidates = [
    getVapiNestedValue(call, "artifact.performanceMetrics"),
    getVapiNestedValue(call, "artifact.metrics"),
    getVapiNestedValue(call, "performanceMetrics"),
  ];
  const metrics = candidates.find((item) => item && typeof item === "object" && !Array.isArray(item));
  if (!metrics) return null;
  const allowed = [
    "modelLatencyAverage",
    "voiceLatencyAverage",
    "transcriberLatencyAverage",
    "endpointingLatencyAverage",
    "turnLatencyAverage",
    "fromTransportLatencyAverage",
    "toTransportLatencyAverage",
    "numUserInterrupted",
    "numAssistantInterrupted",
  ];
  return Object.fromEntries(
    allowed.map((key) => [key, numberOrNull(metrics[key])]).filter(([, value]) => value != null)
  );
}

function getVapiRecordingConsent(call) {
  const consent = getVapiNestedValue(call, "compliance.recordingConsent") || {};
  return {
    type: String(consent?.type || "").trim().slice(0, 80),
    grantedAt: consent?.grantedAt || null,
  };
}

function getSensitiveArtifactExpiry(days, basis = Date.now()) {
  const retentionDays = Math.max(0, Number(days || 0));
  if (!retentionDays) return null;
  const basisMs = new Date(basis || Date.now()).getTime();
  return new Date((Number.isFinite(basisMs) ? basisMs : Date.now()) + retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

function getVapiTwilioCallSid(call) {
  return (
    getVapiNestedString(call, [
      "twilioCallSid",
      "twilio.callSid",
      "phoneCallProviderDetails.twilioCallSid",
      "phoneCallProviderDetails.callSid",
      "transport.callSid",
      "metadata.twilioCallSid",
    ]) || null
  );
}

function numberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function getVapiCostBreakdown(call) {
  const candidates = [
    call?.costBreakdown,
    call?.costs,
    call?.costsBreakdown,
    call?.analysis?.costBreakdown,
    call?.artifact?.costBreakdown,
  ];
  const found = candidates.find((item) => item && typeof item === "object");
  return found || null;
}

function getVapiCost(call) {
  const direct = numberOrNull(call?.cost || call?.totalCost || call?.costInUsd || call?.price);
  if (direct != null) return Math.abs(direct);

  const breakdown = getVapiCostBreakdown(call);
  if (!breakdown) return null;

  if (Array.isArray(breakdown)) {
    const total = breakdown.reduce((sum, item) => sum + Math.abs(numberOrNull(item?.cost || item?.amount || item?.price) || 0), 0);
    return total || null;
  }

  const total = Object.values(breakdown).reduce((sum, value) => {
    if (typeof value === "number" || typeof value === "string") return sum + Math.abs(numberOrNull(value) || 0);
    if (value && typeof value === "object") return sum + Math.abs(numberOrNull(value.cost || value.amount || value.price) || 0);
    return sum;
  }, 0);
  return total || null;
}

async function fetchVapiCalls({ limit = VAPI_CALL_LIMIT, createdAtGt } = {}) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }

  const url = new URL(`${VAPI_API_BASE_URL}/call`);
  url.searchParams.set("limit", String(Math.max(1, Math.min(1000, Number(limit) || VAPI_CALL_LIMIT))));
  if (createdAtGt) url.searchParams.set("createdAtGt", String(createdAtGt));

  const { response, text: rawText } = await fetchProviderReadText(url, {
    headers: {
      Authorization: `Bearer ${VAPI_API_KEY}`,
      Accept: "application/json",
    },
  });
  const data = parseJsonObject(rawText);

  if (!response.ok) {
    throw createProviderHttpError({ provider: "Vapi", operation: "call list", status: response.status, data, fallbackCode: "VAPI_CALL_LIST_FAILED" });
  }

  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.calls)) return data.calls;
  if (Array.isArray(data?.results)) return data.results;
  return [];
}

async function fetchVapiCallDetail(callId) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }
  const id = String(callId || "").trim();
  if (!id) {
    const err = new Error("Vapi call id is required.");
    err.statusCode = 400;
    throw err;
  }

  const { response, text: rawText } = await fetchProviderReadText(`${VAPI_API_BASE_URL}/call/${encodeURIComponent(id)}`, {
    headers: {
      Authorization: `Bearer ${VAPI_API_KEY}`,
      Accept: "application/json",
    },
  });
  const data = parseJsonObject(rawText);

  if (!response.ok) {
    throw createProviderHttpError({ provider: "Vapi", operation: "call detail", status: response.status, data, fallbackCode: "VAPI_CALL_DETAIL_FAILED" });
  }

  return data && typeof data === "object" ? data : null;
}

async function patchVapiAssistant(assistantId, patch) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }
  const id = String(assistantId || "").trim();
  if (!id) {
    const err = new Error("Vapi assistant id is required.");
    err.statusCode = 400;
    throw err;
  }

  const response = await fetch(`${VAPI_API_BASE_URL}/assistant/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${VAPI_API_KEY}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(patch || {}),
  });
  const rawText = await response.text();
  const data = parseJsonObject(rawText);
  if (!response.ok) {
    throw createProviderHttpError({ provider: "Vapi", operation: "assistant update", status: response.status, data, fallbackCode: "VAPI_ASSISTANT_UPDATE_FAILED" });
  }
  return data && typeof data === "object" ? data : null;
}

async function fetchVapiCollection(resourcePath, collectionKeys = [], { requireComplete = false, auditEvidence = false } = {}) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }

  const url = new URL(`${VAPI_API_BASE_URL}/${String(resourcePath || "").replace(/^\/+/, "")}`);
  url.searchParams.set("limit", "1000");

  const { response, text: rawText } = await fetchProviderReadText(url, {
    headers: {
      Authorization: `Bearer ${VAPI_API_KEY}`,
      Accept: "application/json",
    },
  });
  const data = parseJsonObject(rawText);

  if (!response.ok) {
    throw createProviderHttpError({ provider: "Vapi", operation: `${resourcePath} collection`, status: response.status, data, fallbackCode: "VAPI_COLLECTION_FAILED" });
  }

  if (auditEvidence) return require('./vapiInventoryCoverage').completeInventoryRead(data, collectionKeys);
  const checkedCollection = (records) => {
    if (requireComplete && (records.length >= 1000 || data?.hasMore || data?.has_more || data?.nextCursor || data?.nextPage || data?.pagination?.nextCursor)) {
      const err = new Error("Vapi inventory completeness could not be established. No replacement may be created.");
      err.code = "VAPI_INVENTORY_INCOMPLETE";
      err.statusCode = 409;
      throw err;
    }
    return records;
  };
  if (Array.isArray(data)) return checkedCollection(data);
  for (const key of ["data", "items", "results", ...collectionKeys]) {
    if (Array.isArray(data?.[key])) return checkedCollection(data[key]);
  }
  if (requireComplete) {
    const err = new Error("Vapi returned an unrecognized inventory response. No replacement may be created.");
    err.code = "VAPI_INVENTORY_INCOMPLETE";
    err.statusCode = 502;
    throw err;
  }
  return [];
}

async function requestVapiResource(resourcePath, { method = "GET", body, signal, readRetries = true } = {}) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }
  const url = `${VAPI_API_BASE_URL}/${String(resourcePath || "").replace(/^\/+/, "")}`;
  const options = {
    method,
    headers: {
      Authorization: `Bearer ${VAPI_API_KEY}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    ...(signal ? { signal } : {}),
  };
  const { response, text: rawText } = String(method).toUpperCase() === "GET" && readRetries
    ? await fetchProviderReadText(url, options)
    : await (async () => {
      const response = await (typeof observedProvisioningFetch === 'function' ? observedProvisioningFetch(url, options) : fetch(url, options));
      return { response, text: await response.text() };
    })();
  const data = parseJsonObject(rawText);
  if(typeof captureProviderBody==='function')captureProviderBody(response,data);
  if (!response.ok) {
    throw createProviderHttpError({ provider: "Vapi", operation: `${method} ${resourcePath}`, status: response.status, data, fallbackCode: "VAPI_REQUEST_FAILED", responseHeaders:response.headers });
  }
  return data && typeof data === "object" ? data : {};
}

async function provisionIsolatedSmsForAssistant({ assistantId, aiNumber, ownerNumber, automaticSignup = null }) {
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    const err = new Error("Twilio credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }
  const id = String(assistantId || "").trim();
  if (!id) {
    const err = new Error("Vapi assistant id is required.");
    err.statusCode = 400;
    throw err;
  }
  const [assistant, tools] = await Promise.all([
    requestVapiResource(`assistant/${encodeURIComponent(id)}`),
    fetchVapiCollection("tool", ["tools"]),
  ]);
  if (automaticSignup) {
    if (process.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED !== 'true' || process.env.SMS_NOTIFICATION_DISPATCH_ENABLED !== 'true')
      throw Object.assign(new Error('Automatic notification runtime is disabled.'), {code:'NEW_SIGNUP_AUTOMATIC_RUNTIME_DISABLED'});
    return provisionNewSignupAutomaticNotifications({assistant,aiNumber,tools,
      direct:automaticSignup.receptionistVersion === DIRECT_VERSION,
      webhookUrl:TRIAL_USAGE_GATE_WEBHOOK_URL,
      webhookSecret:getVapiWebhookSecret(),patchAssistant:patchVapiAssistant,
      fetchAssistant:id=>requestVapiResource(`assistant/${encodeURIComponent(id)}`)});
  }
  if (assistant.metadata?.myaipaReceptionist === DIRECT_VERSION
      || assistant.model?.tools?.some(t=>AUTOMATIC_SUMMARY_TOOL.test(t.function?.name || '')))
    throw Object.assign(new Error('Existing automatic configuration requires its verified signup receipt or separate activation inspection.'), {code:'SIGNUP_SMS_AUTOMATIC_IDENTITY_UNPROVEN'});
  const result = await provisionIsolatedSmsRouting({
    assistant,
    tools,
    aiNumber,
    ownerNumber,
    twilioAccountSid: TWILIO_ACCOUNT_SID,
    twilioAuthToken: TWILIO_AUTH_TOKEN,
    twilioApiKeySid: TWILIO_API_KEY_SID,
    twilioApiKeySecret: TWILIO_API_KEY_SECRET,
    statusCallbackUrl: TWILIO_STATUS_CALLBACK_URL,
    suppressionCheckUrl: SMS_SUPPRESSION_CHECK_URL,
    suppressionApiKey: SMS_SUPPRESSION_API_KEY,
    createTool: (payload) => requestVapiResource("tool", { method: "POST", body: payload }),
    patchTool: (toolId, payload) => requestVapiResource(`tool/${encodeURIComponent(toolId)}`, { method: "PATCH", body: payload }),
    patchAssistant: patchVapiAssistant,
    fetchAssistant: (targetId) => requestVapiResource(`assistant/${encodeURIComponent(targetId)}`),
    fetchTool: (toolId) => requestVapiResource(`tool/${encodeURIComponent(toolId)}`),
    deleteTool: (toolId) => requestVapiResource(`tool/${encodeURIComponent(toolId)}`, { method: "DELETE" }),
  });
  return {
    created: result.created,
    reused: result.reused,
    updated: result.updated,
    assistantId: String(result.assistant?.id || id),
    toolId: String(result.tool?.id || ""),
    toolName: String(result.tool?.function?.name || result.tool?.name || ""),
    audit: result.audit,
  };
}

async function provisionIsolatedSmsForSignup({ ownerEmail, assistantId, aiNumber, ownerNumber, signupAttemptId }) {
  const email = String(ownerEmail || "").trim().toLowerCase();
  const matches = email && isValidEmailAddress(email) ? listSignupDashboardRecords().filter(record =>
    String(record.ownerEmail || '').trim().toLowerCase() === email
    && (!signupAttemptId || record.signupAttemptId === signupAttemptId)
    && (!assistantId || record.vapiAssistantId === assistantId)
    && (!aiNumber || normalizeVapiImportPhone(record.twilioPhoneNumber) === normalizeVapiImportPhone(aiNumber))) : [];
  if (matches.length > 1) throw Object.assign(new Error('The exact signup SMS identity is ambiguous.'), {code:'SIGNUP_SMS_IDENTITY_AMBIGUOUS'});
  const signup = matches[0] || null;
  const resolvedOwnerNumber = normalizeVapiImportPhone(ownerNumber || signup?.ownerPhone || signup?.businessPhone);
  const resolvedAiNumber = normalizeVapiImportPhone(aiNumber || signup?.twilioPhoneNumber);
  const resolvedAssistantId = String(assistantId || signup?.vapiAssistantId || "").trim();
  if (!resolvedOwnerNumber || !resolvedAiNumber || !resolvedAssistantId) {
    return {
      skipped: true,
      reason: !resolvedOwnerNumber ? "owner_phone_missing" : !resolvedAiNumber ? "ai_phone_missing" : "assistant_missing",
    };
  }
  const result = await provisionIsolatedSmsForAssistant({
    assistantId: resolvedAssistantId,
    aiNumber: resolvedAiNumber,
    ownerNumber: resolvedOwnerNumber,
    automaticSignup: await newSignupAutomaticEnrollment({prisma,signup,assistantId:resolvedAssistantId,aiNumber:resolvedAiNumber}),
  });
  return {
    skipped: false,
    created: result.created,
    reused: result.reused,
    updated: result.updated,
    toolId: result.toolId,
    toolName: result.toolName,
    notificationMode: result.notificationMode || 'draft_only',
    healthy: result.audit?.healthy === true,
    checks: result.audit?.checks || {},
    aiNumberLast4: resolvedAiNumber.slice(-4),
    ownerNumberLast4: resolvedOwnerNumber.slice(-4),
  };
}

function buildSignupSmsRoutingFailureContext(input = {}) {
  const assistantReference = hashKey(String(input.assistantId || "unknown")).slice(0, 16);
  return {
    area: "signup SMS routing",
    operation: "provision protected per-business SMS routing",
    whatFailed: "Protected per-business SMS routing failed during signup setup",
    impact: "The phone and assistant may exist, but owner and customer text routing must not be treated as verified.",
    snapshot: {
      "Assistant reference": assistantReference,
      "AI number supplied": normalizeVapiImportPhone(input.aiNumber) ? "Yes" : "No",
      "Owner number supplied": normalizeVapiImportPhone(input.ownerNumber) ? "Yes" : "No",
      "Routing verified": "No",
    },
    lastCheckpoint: "The signup reached protected SMS-routing setup, but its provider read-back did not complete successfully.",
    dedupeFingerprint: `signup-sms-routing:${assistantReference}`,
  };
}

async function safelyProvisionIsolatedSmsForSignup(input, dependencies = {}) {
  const provision = dependencies.provision || provisionIsolatedSmsForSignup;
  const notify = dependencies.notify || safelyNotifyRuntimeFailure;
  try {
    return await provision(input);
  } catch (error) {
    try {
      const context=buildSignupSmsRoutingFailureContext(input);
      notify(error, {...context,snapshot:{...context.snapshot,
        "Provider status":Number(error?.providerStatus)||"Not available",
        "Provider validation":String(error?.providerDetail||"Not supplied").slice(0,1000),
        ...(safeReadinessDiagnostic(error?.readinessDiagnostic)?{
          "Failed check":"My AI PA SMS-backend readiness GET",
          "Check result":error.readinessDiagnostic.phase,
          "Elapsed ms":error.readinessDiagnostic.elapsedMs,
          "Timeout ms":error.readinessDiagnostic.timeoutMs,
        }:{}),
      }});
    } catch (notificationError) {
      console.error("[signup:sms-routing] failure alert could not be prepared", {
        code: String(notificationError?.code || "SMS_ROUTING_ALERT_FAILED").slice(0, 80),
      });
    }
    return {
      skipped: false,
      failed: true,
      healthy: false,
      reason: "isolated_sms_provisioning_failed",
      error: String(error?.message || "Vapi isolated SMS provisioning failed.").slice(0, 240),
      providerCode: String(error?.providerCode || error?.code || "VAPI_REQUEST_FAILED").slice(0, 80),
      providerStatus: Number(error?.providerStatus || error?.statusCode) || 0,
      providerDetail: String(error?.providerDetail || "").slice(0, 1000),
      readinessDiagnostic: safeReadinessDiagnostic(error?.readinessDiagnostic),
    };
  }
}

function normalizeVapiImportPhone(value) {
  const normalized = normalizePhoneForMatch(value);
  if (/^\+\d{10,15}$/.test(normalized)) return normalized;
  if (/^1\d{10}$/.test(normalized)) return `+${normalized}`;
  if (/^\d{10}$/.test(normalized)) return `+1${normalized}`;
  return "";
}

function sanitizeVapiImportName(value, fallback) {
  return String(value || fallback || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 120);
}

function summarizeVapiPhoneNumberImport(data, fallbackPhoneNumber) {
  return {
    id: String(data?.id || "").trim(),
    number: String(data?.number || data?.twilioPhoneNumber || fallbackPhoneNumber || "").trim(),
    name: String(data?.name || "").trim(),
    provider: String(data?.provider || "twilio").trim(),
    status: String(data?.status || "").trim(),
    assistantId: String(data?.assistantId || data?.assistant?.id || "").trim(),
    createdAt: data?.createdAt || null,
    updatedAt: data?.updatedAt || null,
  };
}

async function findSignupVapiAssistantByResourceName(resourceName) {
  const expectedName = sanitizeVapiImportName(resourceName, "");
  if (!expectedName) return null;
  const assistants = await fetchVapiCollection("assistant", ["assistants", "agents"], { requireComplete: true });
  const matches = assistants.filter((record) => getVapiAssistantName(record) === expectedName);
  if (matches.length > 1) {
    const err = new Error("More than one Vapi assistant has the deterministic provisioning name.");
    err.statusCode = 409;
    err.code = "VAPI_ASSISTANT_RECONCILIATION_AMBIGUOUS";
    throw err;
  }
  return matches[0] || null;
}

async function createSignupVapiAssistant({ normalizedPayload, assignedPhone, resourceName, reconcileOnly = false, newSignup = false }) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }
  const config = buildSignupAssistantConfig(normalizedPayload, { assignedPhone, resourceName });
  const existing = await findSignupVapiAssistantByResourceName(resourceName);
  if (existing) {
    const assistantId = String(existing.id || "").trim();
    if (!assistantId) {
      const err = new Error("The existing Vapi assistant is missing its provider id.");
      err.statusCode = 502;
      err.code = "VAPI_ASSISTANT_ID_MISSING";
      throw err;
    }
    let liveAssistant = await requestVapiResource(`assistant/${encodeURIComponent(assistantId)}`);
    // A retried signup must recover the version on its original provider
    // resource. Only a fresh creation below can select today's default.
    const direct = liveAssistant.metadata?.myaipaReceptionist === DIRECT_VERSION;
    const expectedExisting = existing.metadata?.myaipaSignupNotifications === NEW_SIGNUP_SMS_MARKER
      && liveAssistant.model?.tools?.some(t=>AUTOMATIC_SUMMARY_TOOL.test(t.function?.name || ''))
      ? require('./newSignupAutomaticNotifications').automaticExpectedConfig(config,assistantId,assignedPhone,{direct}) : config;
    let assessment = assessSignupAssistantContent({ expectedConfig: expectedExisting, liveAssistant });
    let updated = false;
    if (!assessment.passed) {
      await requestVapiResource(`assistant/${encodeURIComponent(assistantId)}`, {
        method: "PATCH",
        body: config,
      });
      updated = true;
      liveAssistant = await requestVapiResource(`assistant/${encodeURIComponent(assistantId)}`);
      assessment = assessSignupAssistantContent({ expectedConfig: config, liveAssistant });
    }
    if (!assessment.passed) {
      const err = new Error("The existing Vapi assistant did not match the verified signup configuration after repair.");
      err.statusCode = 502;
      err.code = "VAPI_ASSISTANT_CONTENT_MISMATCH";
      throw err;
    }
    return {
      assistantId,
      name: getVapiAssistantName(liveAssistant) || getVapiAssistantName(existing),
      reused: true,
      updated,
      contentFingerprint: assessment.expectedFingerprint,
      ...(direct ? {receptionistVersion:DIRECT_VERSION} : {}),
      ...(existing.metadata?.myaipaSignupNotifications === NEW_SIGNUP_SMS_MARKER ? {notificationMode:NEW_SIGNUP_SMS_MODE,assignedPhone} : {}),
    };
  }

  if (reconcileOnly) return null;
  const metadata = {
    myaipaSignupNotifications: NEW_SIGNUP_SMS_MARKER,
    ...(newSignup ? {myaipaReceptionist: DIRECT_VERSION} : {}),
  };
  const created = await requestVapiResource("assistant", { method: "POST", body: {...config,metadata} });
  const assistantId = String(created?.id || "").trim();
  if (!assistantId) {
    const err = new Error("Vapi created no identifiable signup assistant.");
    err.statusCode = 502;
    err.code = "VAPI_ASSISTANT_ID_MISSING";
    throw err;
  }
  const liveAssistant = await requestVapiResource(`assistant/${encodeURIComponent(assistantId)}`);
  const assessment = assessSignupAssistantContent({ expectedConfig: config, liveAssistant });
  if (!assessment.passed) {
    const err = new Error("The new Vapi assistant did not match the verified signup configuration.");
    err.statusCode = 502;
    err.code = "VAPI_ASSISTANT_CONTENT_MISMATCH";
    throw err;
  }
  return {
    assistantId,
    name: getVapiAssistantName(liveAssistant) || getVapiAssistantName(created) || resourceName,
    reused: false,
    updated: false,
    contentFingerprint: assessment.expectedFingerprint,
    notificationMode: NEW_SIGNUP_SMS_MODE, assignedPhone,
    ...(newSignup ? {receptionistVersion:DIRECT_VERSION} : {}),
  };
}

async function reconcileVapiPhoneNumberImport({ twilioPhoneNumber, assistantId, name }) {
  const phoneNumber = normalizeVapiImportPhone(twilioPhoneNumber);
  const vapiAssistantId = String(assistantId || "").trim();
  if (!phoneNumber || !vapiAssistantId) return null;
  const phoneNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"], { requireComplete: true });
  const matches = phoneNumbers.filter(
    (record) => normalizeVapiImportPhone(getVapiPhoneNumber(record)) === phoneNumber
  );
  if (matches.length > 1) {
    const err = new Error("More than one Vapi phone record matches the provisioned Twilio number.");
    err.statusCode = 409;
    err.code = "VAPI_PHONE_RECONCILIATION_AMBIGUOUS";
    throw err;
  }
  if (!matches.length) return null;

  const summarized = await verifyVapiPhoneAssistantBinding({
    phoneRecordId: matches[0]?.id,
    phoneNumber,
    assistantId: vapiAssistantId,
    name,
  }, {
    requestResource: requestVapiResource,
    getAssistantId: getVapiAssistantId,
    summarize: summarizeVapiPhoneNumberImport,
    sanitizeName: sanitizeVapiImportName,
  });
  return { ...summarized, reused: true };
}

async function importTwilioPhoneNumberToVapi({ twilioPhoneNumber, assistantId, name }) {
  if (!VAPI_API_KEY) {
    const err = new Error("VAPI_API_KEY is not configured.");
    err.statusCode = 503;
    throw err;
  }

  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    const err = new Error("Twilio credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }

  const phoneNumber = normalizeVapiImportPhone(twilioPhoneNumber);
  const vapiAssistantId = String(assistantId || "").trim();

  if (!phoneNumber) {
    const err = new Error("twilioPhoneNumber must be a valid E.164 phone number.");
    err.statusCode = 400;
    throw err;
  }

  if (!vapiAssistantId) {
    const err = new Error("assistantId is required.");
    err.statusCode = 400;
    throw err;
  }

  const existing = await reconcileVapiPhoneNumberImport({
    twilioPhoneNumber: phoneNumber,
    assistantId: vapiAssistantId,
    name,
  });
  if (existing) return existing;

  const payload = buildTwilioImportRequest({ phoneNumber, assistantId:vapiAssistantId,
    accountSid:TWILIO_ACCOUNT_SID, authToken:TWILIO_AUTH_TOKEN,
    name:sanitizeVapiImportName(name, `${phoneNumber} Number`) });

  const response = await (typeof observedProvisioningFetch === 'function' ? observedProvisioningFetch : fetch)(`${VAPI_API_BASE_URL}/phone-number/import/twilio`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${VAPI_API_KEY}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const rawText = await response.text();
  const data = parseJsonObject(rawText);

  if(typeof captureProviderBody==='function')captureProviderBody(response,data);
  if (!response.ok) {
    throw createProviderHttpError({ provider: "Vapi", operation: "Twilio number import", status: response.status, data, fallbackCode: "VAPI_TWILIO_IMPORT_FAILED", responseHeaders:response.headers });
  }

  const imported = summarizeVapiPhoneNumberImport(data, phoneNumber);
  if (!imported.id) {
    const err = new Error("Vapi did not return a verifiable imported phone number.");
    err.statusCode = 502;
    err.code = "VAPI_PHONE_IMPORT_INCOMPLETE";
    throw err;
  }
  const verified = await verifyVapiPhoneAssistantBinding({
    phoneRecordId: imported.id,
    phoneNumber,
    assistantId: vapiAssistantId,
    name,
  }, {
    requestResource: requestVapiResource,
    getAssistantId: getVapiAssistantId,
    summarize: summarizeVapiPhoneNumberImport,
    sanitizeName: sanitizeVapiImportName,
  });
  return { ...verified, reused: false };
}

function getVapiPhoneNumber(record) {
  return (
    getVapiNestedString(record, [
      "number",
      "phoneNumber",
      "twilioPhoneNumber",
      "providerResourceId",
      "sipUri",
      "sip.uri",
    ]) || ""
  );
}

function getVapiAssistantName(record) {
  return getVapiNestedString(record, ["name", "assistant.name", "metadata.name"]) || "";
}

function getVapiAssistantId(record) {
  return getVapiNestedString(record, ["assistantId", "assistant.id"]) || "";
}

function normalizeVapiServerUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "").toLowerCase();
}

function findVapiInventoryMapping(record, mappings, type) {
  const rawCandidates = [
    record?.id,
    record?.phoneNumberId,
    record?.assistantId,
    getVapiAssistantId(record),
    getVapiPhoneNumber(record),
  ]
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  const normalizedCandidates = new Set([
    ...rawCandidates.map((item) => item.toLowerCase()),
    ...rawCandidates.map((item) => normalizePhoneForMatch(item)).filter(Boolean),
  ]);
  const typeNeedle = type === "assistant" ? "assistant" : "phone";

  return mappings.find((mapping) => {
    const value = String(mapping.matchValue || "").trim().toLowerCase();
    if (!normalizedCandidates.has(value)) return false;
    const matchType = String(mapping.matchType || "").toLowerCase();
    return !matchType || matchType.includes(typeNeedle);
  });
}

async function getVapiAccountInventory() {
  const warnings = [];
  const [phoneRead, assistantRead, mappings] = await Promise.all([
    fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"], { auditEvidence: true }).catch((error) => {
      warnings.push(`Could not load Vapi phone numbers: ${error.message}`);
      return { records: [], evidence: { successful: false, complete: false, count: 0 } };
    }),
    fetchVapiCollection("assistant", ["assistants", "agents"], { auditEvidence: true }).catch((error) => {
      warnings.push(`Could not load Vapi agents: ${error.message}`);
      return { records: [], evidence: { successful: false, complete: false, count: 0 } };
    }),
    prisma.vapiBusinessMapping.findMany({ include: { business: true }, orderBy: { updatedAt: "desc" }, take: 500 }),
  ]);
  const phoneResult = phoneRead.records, assistantResult = assistantRead.records;

  const assistantsById = new Map(
    assistantResult
      .map((assistant) => [String(assistant?.id || "").trim(), assistant])
      .filter(([id]) => id)
  );

  const phoneNumbers = phoneResult.map((phone) => {
    const assistantId = getVapiAssistantId(phone);
    const assistant = assistantId ? assistantsById.get(assistantId) : null;
    const mapping = findVapiInventoryMapping(phone, mappings, "phone");
    const serverUrl = getVapiNestedString(phone, ["server.url", "serverUrl"]);
    const routeMode = normalizeVapiServerUrl(serverUrl) === normalizeVapiServerUrl(TRIAL_USAGE_GATE_WEBHOOK_URL)
      ? "trial_gate"
      : assistantId
        ? "direct_assistant"
        : serverUrl
          ? "external_server"
          : "unconfigured";
    return {
      id: phone.id || phone.phoneNumberId || "",
      name: phone.name || phone.label || "",
      number: getVapiPhoneNumber(phone),
      provider: phone.provider || phone.providerName || phone.type || "",
      status: phone.status || phone.state || "",
      assistantId,
      providerBusinessId: phone.businessId ?? phone.metadata?.businessId ?? null,
      assistantName: getVapiAssistantName(assistant || phone),
      routeMode,
      createdAt: phone.createdAt || phone.created_at || "",
      updatedAt: phone.updatedAt || phone.updated_at || "",
      mappedBusiness: mapping?.business ? { id: mapping.business.id, name: mapping.business.name } : null,
      mapping: mapping ? { id: mapping.id, matchType: mapping.matchType, label: mapping.label } : null,
    };
  });

  const assistants = assistantResult.map((assistant) => {
    const mapping = findVapiInventoryMapping(assistant, mappings, "assistant");
    const id = String(assistant?.id || "").trim();
    return {
      id,
      name: getVapiAssistantName(assistant) || id || "Unnamed agent",
      providerBusinessId: assistant.businessId ?? assistant.metadata?.businessId ?? null,
      model: getVapiNestedString(assistant, ["model.model", "model.provider", "model.name"]) || "",
      voice: getVapiNestedString(assistant, ["voice.voiceId", "voice.provider", "voice.name"]) || "",
      firstMessage: getVapiNestedString(assistant, ["firstMessage"]) || "",
      phoneNumbers: phoneNumbers.filter((phone) => phone.assistantId && phone.assistantId === id).map((phone) => phone.number || phone.id),
      createdAt: assistant.createdAt || assistant.created_at || "",
      updatedAt: assistant.updatedAt || assistant.updated_at || "",
      mappedBusiness: mapping?.business ? { id: mapping.business.id, name: mapping.business.name } : null,
      mapping: mapping ? { id: mapping.id, matchType: mapping.matchType, label: mapping.label } : null,
    };
  });

  return {
    phoneNumbers,
    assistants,
    collectionReads: { phoneNumbers: phoneRead.evidence, assistants: assistantRead.evidence },
    warnings,
    totals: {
      phoneNumbers: phoneNumbers.length,
      assistants: assistants.length,
      mappedPhoneNumbers: phoneNumbers.filter((phone) => phone.mappedBusiness).length,
      mappedAssistants: assistants.filter((assistant) => assistant.mappedBusiness).length,
    },
    fetchedAt: new Date().toISOString(),
  };
}

function mergeVapiEndOfCallReport(message) {
  const call = message?.call && typeof message.call === "object" ? message.call : {};
  return {
    ...call,
    ...message,
    id: call.id || message?.callId || message?.id || "",
    artifact: {
      ...(call.artifact || {}),
      ...(message?.artifact || {}),
    },
    analysis: {
      ...(call.analysis || {}),
      ...(message?.analysis || {}),
    },
    metadata: {
      ...(call.metadata || {}),
      ...(message?.metadata || {}),
    },
  };
}

async function upsertVapiCall(fullCall, store, { skipUnchanged = false } = {}) {
  const vapiCallId = String(fullCall?.id || fullCall?.callId || "").trim();
  if (!vapiCallId) {
    const err = new Error("Vapi call id is required.");
    err.statusCode = 400;
    throw err;
  }

  const existingStore = store[vapiCallId] || {};
  const businessId = await resolveBusinessIdForVapiCall(fullCall);
  const { resolveCallRecord } = require("./callPersistence");
  const existingCall = await resolveCallRecord(prisma, { businessId,
    callId: existingStore.localCallId, externalProvider: "vapi", externalId: vapiCallId,
    twilioCallSid: getVapiTwilioCallSid(fullCall) || null });
  // Routing and canonical DB identity are always rechecked. Fresh detail reads
  // also catch late artifacts even when Vapi's updatedAt has not changed.
  if (skipUnchanged && callSyncWorkload.unchanged(fullCall, existingCall)) {
    // A confirmed request can arrive independently of the provider Call record.
    // Keep its database-only link/recovery path; never replay notifications.
    const requestCapture = await require('./confirmedCallRequest').reconcileConfirmedRequest({ prisma, callId: vapiCallId });
    return {
      duplicate: true, unchanged: true, vapiCallId, localCallId: existingCall.id, businessId,
      businessName: existingCall.business?.name || '',
      notificationEvidence: notificationEvidence(existingCall.toolCallSummary), requestCapture,
      durationSec: existingCall.durationSec, transcriptAvailable: Boolean(existingCall.transcript),
      recordingAvailable: Boolean(existingCall.recordingUrl), usageChanged: false,
    };
  }
  callSyncWorkload.invalidate(fullCall);
  const callerPhone =
    getVapiNestedString(fullCall, ["customer.number", "customer.phoneNumber", "caller.number", "from", "fromNumber"]) ||
    existingCall?.caller?.phone ||
    `unknown-vapi-${vapiCallId}`;
  const callerName =
    getVapiNestedString(fullCall, ["customer.name", "caller.name", "metadata.customerName"]) ||
    existingCall?.caller?.name ||
    "";
  const startedAt =
    fullCall.startedAt ||
    fullCall.started_at ||
    fullCall.createdAt ||
    fullCall.created_at ||
    existingCall?.startedAt ||
    new Date().toISOString();
  const endedAt = fullCall.endedAt || fullCall.ended_at || fullCall.completedAt || existingCall?.endedAt || null;
  const vapiCost = getVapiCost(fullCall);
  const twilioCallSid = getVapiTwilioCallSid(fullCall) || existingCall?.twilioCallSid || null;
  const transcript = getVapiTranscript(fullCall);
  const summary = getVapiSummary(fullCall);
  const recordingUrl = getVapiRecordingUrl(fullCall);
  const recordingConsent = getVapiRecordingConsent(fullCall);
  const toolCalls = summarizeVapiToolCalls(fullCall);
  const toolResults = summarizeVapiToolResults(fullCall);
  const controlledNotification = await require('./controlledCallRuntime').notificationResultFor({prisma,call:fullCall,businessId}).catch(()=>null);
  if (controlledNotification && !toolResults.some(r=>r.toolCallId===controlledNotification.toolCallId)) toolResults.push(controlledNotification);
  const artifactMessages = getVapiCustomerSafeMessages(fullCall);
  const artifactBasis = endedAt || startedAt || Date.now();
  const nextDurationSec = getVapiDurationSeconds(fullCall);
  const nextStatus = mapVapiStatus(fullCall.status || "ended", fullCall.endedReason || fullCall.ended_reason);
  const usageChanged = !existingCall || existingCall.externalProvider !== "vapi"
    || Number(existingCall.durationSec || 0) !== Number(nextDurationSec || 0)
    || String(existingCall.status || "") !== String(nextStatus || "");
  const localCall = await logCall({
    persistenceMode: 'post_call',
    callId: existingStore.localCallId || existingCall?.id,
    businessId,
    callerPhone,
    callerName,
    startedAt,
    endedAt,
    durationSec: nextDurationSec,
    status: nextStatus,
    transcript: transcript || undefined,
    recordingUrl: recordingUrl || undefined,
    externalProvider: "vapi",
    externalId: vapiCallId,
    aiSummary: summary || undefined,
    endedReason: fullCall.endedReason || fullCall.ended_reason || undefined,
    endedMessage: fullCall.endedMessage || fullCall.ended_message || undefined,
    successEvaluation: getVapiNestedString(fullCall, ["analysis.successEvaluation"]) || undefined,
    structuredData: getVapiNestedValue(fullCall, "analysis.structuredData") || undefined,
    structuredOutputs: getVapiNestedValue(fullCall, "artifact.structuredOutputs") || undefined,
    artifactMessages: artifactMessages.length ? artifactMessages : undefined,
    artifactMetrics: getVapiArtifactMetrics(fullCall) || undefined,
    toolCallSummary: { ...toolCalls, results: toolResults,
      intakeReport: await postCallIntakeReport.buildReport({...fullCall,transcript:transcript||undefined}, {
        prisma,businessId,
        expiresAt: getSensitiveArtifactExpiry(CALL_TRANSCRIPT_RETENTION_DAYS, artifactBasis),
      }),
    },
    recordingConsentType: recordingConsent.type || undefined,
    recordingConsentGrantedAt: recordingConsent.grantedAt || undefined,
    transcriptExpiresAt: transcript ? getSensitiveArtifactExpiry(CALL_TRANSCRIPT_RETENTION_DAYS, artifactBasis) : undefined,
    recordingExpiresAt: recordingUrl ? getSensitiveArtifactExpiry(CALL_RECORDING_RETENTION_DAYS, artifactBasis) : undefined,
    providerLogUrl: getVapiNestedString(fullCall, ["artifact.logUrl"]) || undefined,
    twilioCallSid,
    vapiCost,
    vapiCostBreakdown: getVapiCostBreakdown(fullCall),
    totalInternalCost: vapiCost == null ? existingCall?.totalInternalCost ?? null
      : Number(existingCall?.twilioPrice || 0) + Number(vapiCost),
    costSyncedAt: vapiCost != null || twilioCallSid ? new Date().toISOString() : null,
    followUpNeeded: /follow|quote|estimate|book|schedule|urgent|emergency/i.test(
      [summary, transcript, fullCall.endedReason].filter(Boolean).join(" ")
    ),
  });

  store[vapiCallId] = {
    ...existingStore,
    vapiCallId,
    localCallId: localCall.id,
    businessId,
    assistantId: fullCall.assistantId || fullCall.assistant?.id || existingStore.assistantId || "",
    phoneNumberId: fullCall.phoneNumberId || fullCall.phoneNumber?.id || existingStore.phoneNumberId || "",
    twilioCallSid: twilioCallSid || existingStore.twilioCallSid || "",
    transcriptAvailable: Boolean(transcript || existingStore.transcriptAvailable),
    recordingAvailable: Boolean(recordingUrl || existingStore.recordingAvailable),
    syncedAt: new Date().toISOString(),
  };

  const result = {
    duplicate: Boolean(existingCall),
    vapiCallId,
    localCallId: localCall.id,
    businessId,
    businessName: localCall.business?.name || "",
    notificationEvidence: notificationEvidence(localCall.toolCallSummary),
    requestCapture: localCall.requestCapture,
    durationSec: localCall.durationSec,
    transcriptAvailable: Boolean(transcript),
    recordingAvailable: Boolean(recordingUrl),
    usageChanged,
  };
  if (skipUnchanged) callSyncWorkload.stage(fullCall, localCall, result);
  return result;
}

async function ingestVapiEndOfCallReport(message, authenticated = false) {
  const fullCall = mergeVapiEndOfCallReport(message);
  // The nested call snapshot can still say in-progress at normal hang-up.
  // Only reconcile that stale state on an authenticated terminal report.
  const reason = fullCall.endedReason || fullCall.ended_reason;
  if (authenticated === true && message.type === 'end-of-call-report' &&
      ['customer-ended-call', 'assistant-ended-call'].includes(reason) &&
      Number.isFinite(Date.parse(fullCall.endedAt || fullCall.ended_at)) &&
      mapVapiStatus(fullCall.status, reason) === 'STARTED') {
    fullCall.status = 'ended';
  }
  const store = readVapiCallSyncStore();
  const setupFailed = /^(?:assistant-request-|call\.ending\.hook-executed-)/.test(String(fullCall.endedReason || ""));
  const policy = setupFailed && fullCall.id
    ? await prisma.runtimeStore.findUnique({ where: { key: `voice-call-policy:${fullCall.id}` } }).catch(() => null)
    : null;
  const reportSetupFailure = (business = {}) => {
    if (!shouldReportCallSetupFailure({ endedReason: fullCall.endedReason, callId: fullCall.id,
      businessId: business.businessId, policy: policy?.data })) return;
    void safelyNotifyRuntimeFailure(Object.assign(new Error("The call did not reach an AI conversation."), {
      code: "VOICE_ASSISTANT_SELECTION_FAILED", provider: "Vapi",
    }), { area: "AI call setup", provider: "Vapi", route: "/api/webhooks/voice", method: "POST",
      businessName: business.businessName || "", severity: "critical",
      dedupeFingerprint: `${fullCall.id}:assistant-selection`,
      snapshot: { "Call ID": fullCall.id, "Business ID": business.businessId || "unconfirmed", "Ended reason": fullCall.endedReason },
    });
  };
  let result;
  try { result = await upsertVapiCall(fullCall, store); }
  catch (error) { reportSetupFailure(error); throw error; }
  reportSetupFailure(result);
  if (!setupFailed && message.type === 'end-of-call-report') {
    try {
      const review = await require('./confirmedCallRequest').captureReviewLead({
        prisma, message, authenticated, result, readGate: readTrialGateConfiguration,
      });
      if (review) result.reviewLead = review;
    } catch {
      // Preserve the canonical call. A retry can safely re-enter the same lock.
      result.reviewLead = { state: 'unconfirmed', leadSaved: false };
      console.warn('[call:review-lead]', { businessId: result.businessId, callId: result.localCallId, state: 'unconfirmed' });
    }
  }
  const notification = result.notificationEvidence;
  if (notification?.available && (notification.rejectedBeforeExecution || ['unconfirmed', 'not_submitted', 'failed'].includes(notification.customer.state)
    || ['unconfirmed', 'not_submitted', 'failed'].includes(notification.owner.state))) {
    const code = notification.rejectedBeforeExecution ? 'SMS_CONFIRMATION_REJECTED' : 'CALL_NOTIFICATION_UNCONFIRMED';
    void safelyNotifyRuntimeFailure(Object.assign(new Error('Call notifications did not complete with verified submission evidence.'), { code, provider: 'Vapi' }), {
      area: 'call notifications', provider: 'Vapi', businessName: result.businessName,
      route: '/api/webhooks/voice', method: 'POST', severity: 'critical',
      dedupeFingerprint: `${fullCall.id}:call-notifications`,
      snapshot: { 'Call ID': fullCall.id, 'Business ID': result.businessId,
        'Request handoff': notification.submission, 'Owner text': notification.owner.state, 'Customer text': notification.customer.state },
    });
  }
  writeVapiCallSyncStore(store, [result.vapiCallId]);
  if (result.usageChanged) await reconcileTrialUsageAfterCall(result);
  // Only live terminal webhooks alert; historical sync enriches the report without messaging.
  if (message.type === "end-of-call-report") {
    const alert=await postCallIntakeReport.queueReportAlert({prisma,callId:result.localCallId,businessId:result.businessId,
      configured:USE_DATABASE_OPERATIONAL_STATE && Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID),adminUrl:`${FRONTEND_APP_URL}/#/admin?tab=calls`});
    void postCallIntakeReport.deliverQueuedReports({prisma,alert,token:TELEGRAM_BOT_TOKEN,chatId:TELEGRAM_CHAT_ID})
      .catch(()=>console.error('[call-report] Telegram delivery remains in the durable outbox.'));
  }
  return result;
}

async function syncVapiCalls(options = {}) {
  // A limited/manual lookup is not evidence that the scheduled full sync recovered.
  if (Object.keys(options).length) return performVapiCallSync(options);
  return monitoredCallSync(() => performVapiCallSync(options));
}

const monitoredCallSync = createCallSyncMonitor({
  listIncidents: () => listRuntimeIncidents(runtimeIncidentPath),
  notifyFailure: (error, context) => safelyNotifyRuntimeFailure(error, context),
  recoverIncident: (id, transition) => updateRuntimeIncidentRemediation(runtimeIncidentPath, id, transition),
  recordCompletion: completion => require('./callSyncReceipt').saveCompletion({ prisma, ...completion,
    releaseCommit: process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || 'unknown' }),
  reportAccounting: accounting => console.info('[vapi:sync] verified non-customer exclusions; no full completion or incident recovery', accounting),
});

async function performVapiCallSync(options = {}) {
  const background = Object.keys(options).length === 0;
  const simulationEvidence = readSimulationEvidence(path.join(dataDir, 'call-sync-simulation-evidence.json'));
  const reportingContext = { simulationEvidence, signupIntake: {
    assistantId: VAPI_VOICE_SIGNUP_ASSISTANT_ID, phoneNumberId: VAPI_VOICE_SIGNUP_PHONE_NUMBER_ID,
  } };
  const calls = await fetchVapiCalls(options);
  const store = readVapiCallSyncStore();
  const results = [];
  const detailErrors = [];
  const routingErrors = [];
  let detailsFetched = 0;

  for (const call of calls) {
    const vapiCallId = String(call?.id || call?.callId || "").trim();
    if (!vapiCallId) continue;

    // Cooperative pacing leaves room for signup requests on the same CPU.
    // Manual limited reads and live end-of-call webhooks are not delayed.
    if (background) await callSyncWorkload.pace();

    let fullCall = call;
    let detailVerified = false;
    try {
      const detail = await fetchVapiCallDetail(vapiCallId);
      if (detail) {
        detailVerified = String(detail.id || detail.callId || '').trim() === vapiCallId;
        detailsFetched += 1;
        fullCall = {
          ...call,
          ...detail,
          artifact: { ...(call.artifact || {}), ...(detail.artifact || {}) },
          analysis: { ...(call.analysis || {}), ...(detail.analysis || {}) },
          metadata: { ...(call.metadata || {}), ...(detail.metadata || {}) },
        };
      }
    } catch (error) {
      detailErrors.push({ vapiCallId, message: error?.message || "Could not fetch Vapi call detail.",
        code: String(error?.code || error?.cause?.code || error?.name || '').slice(0, 80),
        providerStatus: Number(error?.providerStatus || error?.upstreamStatus) || null });
    }

    try {
      const result = await upsertVapiCall(fullCall, store, { skipUnchanged: background && detailVerified });
      results.push(result);
      // On a cache miss, reconcile even if a previous write succeeded but its
      // usage update failed. Never certify that incomplete run as unchanged.
      if (result.usageChanged || (background && !result.unchanged)) await reconcileTrialUsageAfterCall(result);
    } catch (error) {
      if (!isCallSyncRoutingRefusal(error)) throw error;
      routingErrors.push(attestCallSyncExclusion({
        vapiCallId,
        code: error.code,
        assistantId: String(fullCall?.assistantId || fullCall?.assistant?.id || "").trim(),
        phoneNumberId: String(fullCall?.phoneNumberId || fullCall?.phoneNumber?.id || "").trim(),
        destinationLast4: normalizePhoneForMatch(
          fullCall?.phoneNumber?.number ||
            fullCall?.phoneNumber?.twilioPhoneNumber ||
            fullCall?.destination?.number ||
            fullCall?.to ||
            ""
        ).slice(-4),
      }, fullCall, reportingContext));
    }
  }

  const rewritten = results.filter(result => !result.unchanged);
  if (rewritten.length) writeVapiCallSyncStore(store, rewritten.map(result => result.vapiCallId));
  // No cache certification before both usage reconciliation and file save.
  if (background) for (const result of results) callSyncWorkload.commit(result);
  const reporting = summarizeCallSyncReporting(routingErrors, simulationEvidence);
  if (routingErrors.length) {
    console.warn("[vapi:sync] calls quarantined by business routing safeguards", {
      skipped: routingErrors.length,
      codes: [...new Set(routingErrors.map(item => item.code))],
      reporting,
    });
  }
  return {
    fetched: calls.length,
    detailsFetched,
    detailErrors,
    routingErrors,
    synced: results.length,
    unchanged: results.filter(result => result.unchanged).length,
    rewritten: results.filter(result => !result.unchanged).length,
    skippedUnmapped: routingErrors.filter(item => item.code === 'VAPI_BUSINESS_ROUTE_REQUIRED').length,
    quarantinedRouting: routingErrors.filter(item => item.code !== 'VAPI_BUSINESS_ROUTE_REQUIRED').length,
    reporting,
    results,
  };
}

async function fetchTwilioCalls({ days = 30, limit = 1000 } = {}) {
  if (!TWILIO_REST_AUTH.configured) {
    const err = new Error(TWILIO_REST_AUTH.warning || "Twilio reporting credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }

  const { start } = getDateRange(days);
  const url = new URL(`${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/Calls.json`);
  url.searchParams.set("PageSize", String(Math.max(1, Math.min(1000, Number(limit) || 1000))));
  url.searchParams.set("StartTimeAfter", start.toISOString().slice(0, 10));

  const response = await fetch(url, {
    headers: {
      Authorization: getTwilioAuthHeader(),
      Accept: "application/json",
    },
  });
  const rawText = await response.text();
  const data = parseJsonObject(rawText);

  if (!response.ok) {
    throw createProviderHttpError({ provider: "Twilio", operation: "call list", status: response.status, data, fallbackCode: "TWILIO_CALL_LIST_FAILED" });
  }

  return Array.isArray(data?.calls) ? data.calls : [];
}

function dateOnly(value) {
  return new Date(value).toISOString().slice(0, 10);
}

function resolveTwilioRestAuth(env = process.env) {
  const accountSid = String(env.TWILIO_ACCOUNT_SID || "").trim();
  const authToken = String(env.TWILIO_AUTH_TOKEN || "").trim();
  const apiKeySid = String(env.TWILIO_API_KEY_SID || "").trim();
  const apiKeySecret = String(env.TWILIO_API_KEY_SECRET || "").trim();

  if (accountSid && apiKeySid && apiKeySecret) {
    return {
      configured: true,
      accountSid,
      username: apiKeySid,
      password: apiKeySecret,
      mode: "api-key",
      warning: "",
    };
  }
  if (accountSid && authToken) {
    return {
      configured: true,
      accountSid,
      username: accountSid,
      password: authToken,
      mode: "auth-token",
      warning: apiKeySid || apiKeySecret
        ? "The Twilio reporting API key is incomplete, so reporting is using the account Auth Token."
        : "",
    };
  }

  const missing = [];
  if (!accountSid) missing.push("TWILIO_ACCOUNT_SID");
  if (!(apiKeySid && apiKeySecret) && !authToken) {
    missing.push("TWILIO_API_KEY_SID + TWILIO_API_KEY_SECRET (preferred) or TWILIO_AUTH_TOKEN");
  }
  return {
    configured: false,
    accountSid,
    username: "",
    password: "",
    mode: "none",
    warning: `Twilio reporting credentials are incomplete: ${missing.join(", ")}.`,
  };
}

const TWILIO_REST_AUTH = resolveTwilioRestAuth({
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_API_KEY_SID,
  TWILIO_API_KEY_SECRET,
});

function getTwilioAuthHeader() {
  if (!TWILIO_REST_AUTH.configured) {
    const err = new Error(TWILIO_REST_AUTH.warning || "Twilio reporting credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }
  return `Basic ${Buffer.from(`${TWILIO_REST_AUTH.username}:${TWILIO_REST_AUTH.password}`).toString("base64")}`;
}

async function fetchTwilioIncomingPhoneNumbers({ requireComplete = false } = {}) {
  if (!TWILIO_REST_AUTH.configured) {
    const err = new Error(TWILIO_REST_AUTH.warning || "Twilio reporting credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }

  const records = [];
  let nextUrl = new URL(`${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/IncomingPhoneNumbers.json`);
  nextUrl.searchParams.set("PageSize", "1000");

  for (let page = 0; nextUrl && page < 10; page += 1) {
    const response = await fetch(nextUrl, {
      headers: {
        Authorization: getTwilioAuthHeader(),
        Accept: "application/json",
      },
    });
    const rawText = await response.text();
    const data = parseJsonObject(rawText);

    if (!response.ok) {
      throw createProviderHttpError({ provider: "Twilio", operation: "owned phone-number list", status: response.status, data, fallbackCode: "TWILIO_NUMBER_LIST_FAILED" });
    }
    if (requireComplete && !Array.isArray(data?.incoming_phone_numbers)) {
      throw signupRecoveryError('Twilio returned an invalid number inventory.', 'TWILIO_INVENTORY_INCOMPLETE');
    }

    records.push(...(Array.isArray(data?.incoming_phone_numbers) ? data.incoming_phone_numbers : []));
    nextUrl = data?.next_page_uri ? new URL(data.next_page_uri, TWILIO_API_BASE_URL) : null;
  }

  if (requireComplete && nextUrl) {
    throw signupRecoveryError('Twilio number inventory was truncated.', 'TWILIO_INVENTORY_INCOMPLETE');
  }
  return records;
}

function normalizeTwilioProvisioningAreaCode(value) {
  const areaCode = String(value || "").replace(/\D/g, "");
  if (!areaCode) return "";
  if (!/^\d{3}$/.test(areaCode)) {
    const err = new Error("areaCode must contain exactly three digits.");
    err.statusCode = 400;
    throw err;
  }
  return areaCode;
}

function normalizeTwilioProvisioningVoiceUrl(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch (_err) {
    const err = new Error("voiceUrl must be a valid Make webhook URL.");
    err.statusCode = 400;
    throw err;
  }

  const hostname = url.hostname.toLowerCase();
  const isMakeWebhook = hostname === "hook.make.com" || /^hook\.[a-z0-9-]+\.make\.com$/.test(hostname);
  if (url.protocol !== "https:" || !isMakeWebhook || url.username || url.password) {
    const err = new Error("voiceUrl must be an HTTPS Make webhook URL.");
    err.statusCode = 400;
    throw err;
  }
  return url.toString();
}

async function purchaseTwilioPhoneNumber({ areaCode = "", region = "ON", allowedAreaCodes: alternatives, voiceUrl, voiceMethod = "POST", friendlyName } = {}, { fetchImpl = typeof observedProvisioningFetch === 'function' ? observedProvisioningFetch : fetch, onProgress = () => {} } = {}) {
  const observe = event => { try { onProgress(event); } catch (_) { /* Diagnostics cannot change a paid action's result. */ } };
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    const err = new Error("Twilio credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }

  const normalizedAreaCode = normalizeTwilioProvisioningAreaCode(areaCode);
  const areaCandidates = require('./numberAreaPolicy').allowedAreaCodes(normalizedAreaCode, region, alternatives);
  const normalizedVoiceUrl = normalizeTwilioProvisioningVoiceUrl(voiceUrl);
  const normalizedFriendlyName = String(friendlyName || "").trim().replace(/\s+/g, " ").slice(0, 64);
  if (!/^myaipa-twilio-number-[a-f0-9]{20}$/i.test(normalizedFriendlyName)) {
    const err = new Error("A deterministic provisioning friendly name is required.");
    err.statusCode = 400;
    err.code = "PROVISIONING_RESOURCE_NAME_REQUIRED";
    throw err;
  }
  const normalizedVoiceMethod = String(voiceMethod || "POST").trim().toUpperCase();
  if (!new Set(["GET", "POST"]).has(normalizedVoiceMethod)) {
    const err = new Error("voiceMethod must be GET or POST.");
    err.statusCode = 400;
    throw err;
  }

  const ownedNumbersUrl = new URL(
    `${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/IncomingPhoneNumbers.json`
  );
  ownedNumbersUrl.searchParams.set("PageSize", "1000");
  const owned = [];
  let ownedPage = ownedNumbersUrl;
  for (let page = 0; ownedPage && page < 10; page++) {
    const response = await fetchImpl(ownedPage, {headers:{Authorization:getTwilioAuthHeader(),Accept:'application/json'}});
    const data = parseJsonObject(await response.text());
    if (!response.ok) throw createProviderHttpError({provider:'Twilio',operation:'owned phone-number lookup',status:response.status,data,fallbackCode:'TWILIO_NUMBER_LOOKUP_FAILED'});
    if (!Array.isArray(data?.incoming_phone_numbers)) throw Object.assign(Error('Owned inventory is incomplete.'),{code:'TWILIO_INVENTORY_INCOMPLETE',statusCode:503});
    owned.push(...data.incoming_phone_numbers);
    ownedPage = data.next_page_uri ? new URL(data.next_page_uri,TWILIO_API_BASE_URL) : null;
    if (ownedPage && (ownedPage.origin !== ownedNumbersUrl.origin || ownedPage.pathname !== ownedNumbersUrl.pathname)) {
      throw Object.assign(Error('Owned inventory pagination is invalid.'),{code:'TWILIO_INVENTORY_INCOMPLETE',statusCode:503});
    }
  }
  if (ownedPage) throw Object.assign(Error('Owned inventory was truncated.'),{code:'TWILIO_INVENTORY_INCOMPLETE',statusCode:503});
  const matchingOwned = owned.filter(record => String(record?.friendly_name || '').trim() === normalizedFriendlyName);
  if (matchingOwned.length > 1 || matchingOwned.some(record => !inspectCanadianNumber(record.phone_number).valid
    || record.capabilities?.voice === false || record.capabilities?.sms === false)) {
    throw Object.assign(Error('Existing purchase requires reconciliation.'),{code:'PROVISIONING_RECONCILIATION_REQUIRED',statusCode:409});
  }

  const existingNumber = owned.find((record) => {
    return String(record?.friendly_name || "").trim() === normalizedFriendlyName
      && inspectCanadianNumber(record?.phone_number).valid
      && record?.capabilities?.voice !== false
      && record?.capabilities?.sms !== false;
  });
  if (existingNumber) {
    const phoneNumber = validateProvisionedCanadianNumber(existingNumber);
    const existingAreaCode = inspectCanadianNumber(phoneNumber).areaCode;
      if (normalizedAreaCode && !areaCandidates.includes(existingAreaCode)) {
      const err = new Error(`The previously provisioned number is not in the requested ${normalizedAreaCode} area code and requires an approved replacement.`);
      err.statusCode = 409;
      err.code = "PROVISIONED_NUMBER_AREA_CODE_MISMATCH";
      throw err;
    }
    if (!String(existingNumber?.voice_url || "").trim()) {
      const err = new Error("The previously provisioned number is missing voice routing.");
      err.statusCode = 502;
      err.code = "PROVISIONED_NUMBER_NOT_READY";
      throw err;
    }
    observe({ phase: 'completed', areaCode: existingAreaCode });
    return {
      sid: String(existingNumber.sid || "").trim(),
      twilioSid: String(existingNumber.sid || "").trim(),
      phone_number: phoneNumber,
      phoneNumber,
      twilioPhoneNumber: phoneNumber,
      friendly_name: String(existingNumber.friendly_name || phoneNumber).trim(),
      voice_url: String(existingNumber.voice_url || normalizedVoiceUrl).trim(),
      voice_method: String(existingNumber.voice_method || normalizedVoiceMethod).trim(),
      capabilities: existingNumber.capabilities || { voice: true, sms: true },
      reused: true,
    };
  }

  const normalizedRegion = /^[A-Z]{2}$/.test(String(region || "").trim().toUpperCase())
    ? String(region).trim().toUpperCase()
    : "ON";
  const searchPlans = normalizedAreaCode
    ? areaCandidates.map(code => ({ label: `area code ${code}`, AreaCode: code }))
    : [
      { label: `${normalizedRegion} regional inventory`, InRegion: normalizedRegion },
      { label: "Canada-wide local inventory" },
    ];
  let availableNumber = "";
  let inventorySource = "";
  for (const plan of searchPlans) {
    observe({ phase: 'searching', areaCode: plan.AreaCode || null });
    const availableUrl = new URL(
      `${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/AvailablePhoneNumbers/CA/Local.json`
    );
    Object.entries(plan).forEach(([key, value]) => {
      if (key !== "label") availableUrl.searchParams.set(key, value);
    });
    availableUrl.searchParams.set("SmsEnabled", "true");
    availableUrl.searchParams.set("VoiceEnabled", "true");
    availableUrl.searchParams.set("PageSize", "1");
    const availableResponse = await fetchImpl(availableUrl, {
      headers: { Authorization: getTwilioAuthHeader(), Accept: "application/json" },
    });
    const availableData = parseJsonObject(await availableResponse.text());
    if (!availableResponse.ok) {
      throw createProviderHttpError({ provider: "Twilio", operation: "Canadian number inventory search", status: availableResponse.status, data: availableData, fallbackCode: "TWILIO_NUMBER_SEARCH_FAILED", responseHeaders:availableResponse.headers });
    }
    const candidate = availableData?.available_phone_numbers?.[0]?.phone_number;
    if (inspectCanadianNumber(candidate).valid
      && (!plan.AreaCode || inspectCanadianNumber(candidate).areaCode === plan.AreaCode)) {
      availableNumber = inspectCanadianNumber(candidate).e164;
      inventorySource = plan.label;
      observe({ phase: 'candidate_found', areaCode: inspectCanadianNumber(candidate).areaCode });
      break;
    }
    observe({ phase: 'empty', areaCode: plan.AreaCode || null });
  }
  if (!availableNumber) {
    const err = new Error(normalizedAreaCode
      ? `No SMS and voice-capable Canadian number is currently available in area code ${normalizedAreaCode}. Please retry later.`
      : "No SMS and voice-capable Canadian number is currently available. Please retry later.");
    err.statusCode = 409;
    err.code = normalizedAreaCode
      ? "LOCAL_CANADIAN_NUMBER_INVENTORY_UNAVAILABLE"
      : "CANADIAN_NUMBER_INVENTORY_UNAVAILABLE";
    throw err;
  }

  const purchaseUrl = new URL(
    `${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/IncomingPhoneNumbers.json`
  );
  const form = new URLSearchParams({
    PhoneNumber: availableNumber,
    FriendlyName: normalizedFriendlyName,
    VoiceUrl: normalizedVoiceUrl,
    VoiceMethod: normalizedVoiceMethod,
  });
  observe({ phase: 'purchase_dispatching', areaCode: inspectCanadianNumber(availableNumber).areaCode });
  const purchaseResponse = await fetchImpl(purchaseUrl, {
    method: "POST",
    headers: {
      Authorization: getTwilioAuthHeader(),
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const purchaseData = parseJsonObject(await purchaseResponse.text());
  if(typeof captureProviderBody==='function')captureProviderBody(purchaseResponse,purchaseData);
  if (!purchaseResponse.ok) {
    throw createProviderHttpError({ provider: "Twilio", operation: "Canadian number purchase", status: purchaseResponse.status, data: purchaseData, fallbackCode: "TWILIO_NUMBER_PURCHASE_FAILED", responseHeaders:purchaseResponse.headers });
  }

  const provisionedRecord = {
    sid: String(purchaseData?.sid || "").trim(),
    phone_number: purchaseData?.phone_number || availableNumber,
    phoneNumber: purchaseData?.phone_number || availableNumber,
    friendly_name: String(purchaseData?.friendly_name || availableNumber).trim(),
    voice_url: String(purchaseData?.voice_url || normalizedVoiceUrl).trim(),
    voice_method: String(purchaseData?.voice_method || normalizedVoiceMethod).trim(),
    capabilities: purchaseData?.capabilities || { voice: true, sms: true },
    inventorySource,
  };
  const phoneNumber = validateProvisionedCanadianNumber(provisionedRecord, { expectedVoiceUrl: normalizedVoiceUrl });
  if (normalizedAreaCode && !areaCandidates.includes(inspectCanadianNumber(phoneNumber).areaCode)) {
    // A mismatched acknowledgement is uncertain paid work, not permission to
    // try another purchase. Existing durable provisioning guards retain it.
    throw Object.assign(new Error('The purchased number did not match the signed area-code policy.'),
      { code: 'PROVISIONED_NUMBER_AREA_CODE_MISMATCH', statusCode: 502 });
  }
  observe({ phase: 'completed', areaCode: inspectCanadianNumber(phoneNumber).areaCode });
  return {
    ...provisionedRecord,
    sid: provisionedRecord.sid,
    twilioSid: provisionedRecord.sid,
    phone_number: phoneNumber,
    phoneNumber,
    twilioPhoneNumber: phoneNumber,
  };
}

async function fetchTwilioUsageRecords({ days = 30 } = {}) {
  if (!TWILIO_REST_AUTH.configured) {
    const err = new Error(TWILIO_REST_AUTH.warning || "Twilio reporting credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }

  const { start, end } = getDateRange(days);
  const url = new URL(`${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/Usage/Records.json`);
  url.searchParams.set("StartDate", dateOnly(start));
  url.searchParams.set("EndDate", dateOnly(end));
  url.searchParams.set("PageSize", "1000");

  const response = await fetch(url, {
    headers: {
      Authorization: getTwilioAuthHeader(),
      Accept: "application/json",
    },
  });
  const rawText = await response.text();
  const data = parseJsonObject(rawText);

  if (!response.ok) {
    throw createProviderHttpError({ provider: "Twilio", operation: "usage records", status: response.status, data, fallbackCode: "TWILIO_USAGE_FETCH_FAILED" });
  }

  return Array.isArray(data?.usage_records) ? data.usage_records : [];
}

async function fetchTwilioMessages({ days = 30, limit = 3000 } = {}) {
  if (!TWILIO_REST_AUTH.configured) {
    const err = new Error(TWILIO_REST_AUTH.warning || "Twilio reporting credentials are not configured.");
    err.statusCode = 503;
    throw err;
  }

  const { start } = getDateRange(days);
  const records = [];
  let nextUrl = new URL(`${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/Messages.json`);
  nextUrl.searchParams.set("DateSent>", dateOnly(start));
  nextUrl.searchParams.set("PageSize", String(Math.max(1, Math.min(1000, Number(limit) || 1000))));

  for (let page = 0; nextUrl && page < 10 && records.length < limit; page += 1) {
    const response = await fetch(nextUrl, {
      headers: {
        Authorization: getTwilioAuthHeader(),
        Accept: "application/json",
      },
    });
    const rawText = await response.text();
    const data = parseJsonObject(rawText);

    if (!response.ok) {
      throw createProviderHttpError({ provider: "Twilio", operation: "message list", status: response.status, data, fallbackCode: "TWILIO_MESSAGE_LIST_FAILED" });
    }

    records.push(...(Array.isArray(data?.messages) ? data.messages : []));
    nextUrl = data?.next_page_uri ? new URL(data.next_page_uri, TWILIO_API_BASE_URL) : null;
  }

  return records.slice(0, limit);
}

function normalizeTwilioMessage(message) {
  const rawPrice = numberOrNull(message?.price);
  return {
    sid: String(message?.sid || "").trim(),
    from: normalizePhoneForMatch(message?.from || ""),
    to: normalizePhoneForMatch(message?.to || ""),
    direction: String(message?.direction || "").trim(),
    status: String(message?.status || "").trim(),
    sentAt: message?.date_sent || message?.date_created || null,
    segments: Math.max(0, Number(message?.num_segments || 0) || 0),
    price: rawPrice == null ? null : Math.abs(rawPrice),
    priceUnit: String(message?.price_unit || "").trim() || null,
  };
}

function normalizeTwilioUsageRecord(record) {
  const price = Math.abs(numberOrNull(record?.price) || 0);
  return {
    category: String(record?.category || "unknown").trim(),
    description: String(record?.description || record?.category || "Twilio usage").trim(),
    count: numberOrNull(record?.count),
    countUnit: String(record?.count_unit || "").trim() || null,
    usage: numberOrNull(record?.usage),
    usageUnit: String(record?.usage_unit || "").trim() || null,
    price,
    priceUnit: String(record?.price_unit || "USD").trim() || "USD",
  };
}

function getTwilioUsageCostByPrefix(accountUsage, prefix) {
  const normalizedPrefix = String(prefix || "").trim().toLowerCase();
  if (!normalizedPrefix || !Array.isArray(accountUsage?.records)) return 0;
  const matching = accountUsage.records.filter((record) => {
    const key = getTwilioUsageCategoryKey(record);
    return key === normalizedPrefix || key.startsWith(`${normalizedPrefix}-`);
  });
  if (!matching.length) return 0;
  const exact = matching.find((record) => getTwilioUsageCategoryKey(record) === normalizedPrefix);
  if (exact) return Number(exact.price || 0);
  const keys = matching.map(getTwilioUsageCategoryKey);
  return matching.reduce((sum, record) => {
    const key = getTwilioUsageCategoryKey(record);
    const hasChild = keys.some((otherKey) => otherKey !== key && otherKey.startsWith(`${key}-`));
    return hasChild ? sum : sum + Number(record.price || 0);
  }, 0);
}

function getTwilioUsageCategoryKey(record) {
  return String(record?.category || "").trim().toLowerCase();
}

function getTwilioUsageComparableText(value) {
  return String(value || "").replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function isTwilioAccountTotalRecord(record) {
  return (
    getTwilioUsageComparableText(record?.category) === "totalprice" ||
    getTwilioUsageComparableText(record?.description) === "totalprice"
  );
}

function selectTwilioUsageTotalRecords(records) {
  const billableRecords = records.filter((record) => record.price);
  const totalRecord = billableRecords.find(isTwilioAccountTotalRecord);
  if (totalRecord) {
    return {
      totalSource: "accountTotal",
      includedRecords: [totalRecord],
      totalRecord,
    };
  }

  const categoryKeys = billableRecords.map(getTwilioUsageCategoryKey).filter(Boolean);
  const leafRecords = billableRecords.filter((record) => {
    const key = getTwilioUsageCategoryKey(record);
    if (!key) return true;
    return !categoryKeys.some((otherKey) => otherKey !== key && otherKey.startsWith(`${key}-`));
  });

  return {
    totalSource: "leafCategories",
    includedRecords: leafRecords.length ? leafRecords : billableRecords,
    totalRecord: null,
  };
}

function getFixedMonthlyCosts({ days = 30 } = {}) {
  const records = [];
  const addRecord = (label, monthlyCost) => {
    const cost = Math.abs(numberOrNull(monthlyCost) || 0);
    if (!cost) return;
    const proratedCost = Number((cost * (Math.max(1, Number(days) || 30) / 30.4375)).toFixed(4));
    records.push({
      label: String(label || "Fixed monthly cost").trim().slice(0, 120),
      monthlyCost: Number(cost.toFixed(4)),
      proratedCost,
      currency: "USD",
    });
  };

  if (FIXED_MONTHLY_COST_USD) addRecord("Manual fixed monthly costs", FIXED_MONTHLY_COST_USD);

  if (FIXED_MONTHLY_COSTS_JSON) {
    try {
      const parsed = JSON.parse(FIXED_MONTHLY_COSTS_JSON);
      if (Array.isArray(parsed)) {
        parsed.forEach((item) => {
          if (item && typeof item === "object") addRecord(item.label || item.name || item.provider, item.monthlyCost ?? item.cost ?? item.amount);
        });
      } else if (parsed && typeof parsed === "object") {
        Object.entries(parsed).forEach(([label, cost]) => addRecord(label, cost));
      }
    } catch (error) {
      return {
        available: false,
        totalCost: 0,
        currency: "USD",
        records,
        warning: `FIXED_MONTHLY_COSTS_JSON is not valid JSON: ${error?.message || "parse failed"}`,
      };
    }
  }

  return {
    available: true,
    totalCost: Number(records.reduce((sum, record) => sum + Number(record.proratedCost || 0), 0).toFixed(4)),
    currency: "USD",
    records,
  };
}

async function getTwilioAccountUsage({ days = 30 } = {}) {
  const records = (await fetchTwilioUsageRecords({ days })).map(normalizeTwilioUsageRecord);
  const billableRecords = records.filter((record) => record.price);
  const selection = selectTwilioUsageTotalRecords(records);
  const includedRecords = new Set(selection.includedRecords);
  const totalCost = Number(selection.includedRecords.reduce((sum, record) => sum + Number(record.price || 0), 0).toFixed(4));
  const currency = records.find((record) => record.priceUnit)?.priceUnit || "USD";
  return {
    available: true,
    totalCost,
    totalSource: selection.totalSource,
    currency,
    billableRecords: billableRecords.length,
    includedRecords: selection.includedRecords.length,
    records: billableRecords
      .map((record) => ({
        ...record,
        includedInTotal: includedRecords.has(record),
        isAccountTotal: record === selection.totalRecord,
      }))
      .sort((a, b) => Number(b.includedInTotal) - Number(a.includedInTotal) || b.price - a.price),
  };
}

function normalizeTwilioCall(call) {
  const startedAt = call?.start_time || call?.date_created || call?.date_updated || null;
  const endedAt = call?.end_time || null;
  const rawPrice = numberOrNull(call?.price);
  return {
    sid: String(call?.sid || "").trim(),
    from: normalizePhoneForMatch(call?.from || ""),
    to: normalizePhoneForMatch(call?.to || ""),
    phoneNumberSid: String(call?.phone_number_sid || "").trim(),
    direction: String(call?.direction || "").trim(),
    status: String(call?.status || "").trim(),
    startedAt,
    startedAtMs: startedAt ? new Date(startedAt).getTime() : 0,
    endedAt,
    durationSec: numberOrNull(call?.duration),
    price: rawPrice == null ? null : Math.abs(rawPrice),
    priceUnit: String(call?.price_unit || "").trim() || null,
  };
}

function normalizeTwilioInventoryNumber(record) {
  return {
    sid: String(record?.sid || "").trim(),
    phoneNumber: normalizePhoneForMatch(record?.phone_number || ""),
    rawPhoneNumber: String(record?.phone_number || "").trim(),
    friendlyName: String(record?.friendly_name || "").trim(),
    dateCreated: record?.date_created || null,
    dateUpdated: record?.date_updated || null,
    voiceUrl: String(record?.voice_url || "").trim(),
    smsUrl: String(record?.sms_url || "").trim(),
    voiceApplicationSid: String(record?.voice_application_sid || "").trim(),
    smsApplicationSid: String(record?.sms_application_sid || "").trim(),
    trunkSid: String(record?.trunk_sid || "").trim(),
    capabilities: record?.capabilities || {},
  };
}

function addUtcMonthsPreservingAnniversary(value, monthsToAdd) {
  const source = new Date(value);
  if (Number.isNaN(source.getTime())) return null;
  const targetMonthIndex = source.getUTCMonth() + Number(monthsToAdd || 0);
  const targetYear = source.getUTCFullYear() + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    targetYear,
    targetMonth,
    Math.min(source.getUTCDate(), lastDay),
    source.getUTCHours(),
    source.getUTCMinutes(),
    source.getUTCSeconds(),
    source.getUTCMilliseconds()
  ));
}

function getNextMonthlyAnniversary(value, now = new Date()) {
  const source = new Date(value);
  const current = new Date(now);
  if (Number.isNaN(source.getTime()) || Number.isNaN(current.getTime())) return null;
  const elapsedMonths = Math.max(
    0,
    (current.getUTCFullYear() - source.getUTCFullYear()) * 12 + current.getUTCMonth() - source.getUTCMonth()
  );
  let candidate = addUtcMonthsPreservingAnniversary(source, elapsedMonths);
  if (!candidate || candidate.getTime() <= current.getTime()) {
    candidate = addUtcMonthsPreservingAnniversary(source, elapsedMonths + 1);
  }
  return candidate;
}

async function getTwilioPhoneBillingSchedule() {
  const numbers = (await fetchTwilioIncomingPhoneNumbers())
    .map(normalizeTwilioInventoryNumber)
    .filter((record) => record.phoneNumber);
  const signupByNumber = new Map();
  for (const signup of listSignupDashboardRecords()) {
    const phoneNumber = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
    if (phoneNumber && !signupByNumber.has(phoneNumber)) signupByNumber.set(phoneNumber, signup);
  }
  const now = new Date();
  const records = numbers.map((record) => {
    const signup = signupByNumber.get(record.phoneNumber);
    const nextRenewal = getNextMonthlyAnniversary(record.dateCreated, now);
    return {
      sid: record.sid,
      phoneNumber: record.rawPhoneNumber || record.phoneNumber,
      normalizedPhoneNumber: record.phoneNumber,
      customer: String(signup?.businessName || signup?.ownerEmail || "Unmapped number").trim(),
      acquiredAt: record.dateCreated,
      nextEstimatedRenewalAt: nextRenewal?.toISOString() || null,
      billingDayOfMonth: record.dateCreated ? new Date(record.dateCreated).getUTCDate() : null,
      estimateAvailable: Boolean(nextRenewal),
    };
  });
  return {
    available: true,
    fetchedAt: now.toISOString(),
    billingConsoleUrl: "https://console.twilio.com/us1/billing/manage-billing/billing-overview",
    activeNumbersUrl: "https://console.twilio.com/us1/develop/phone-numbers/manage/incoming",
    basis: "Estimated from each Twilio number's acquisition timestamp. Confirm the account payment date and invoice status in Twilio Billing.",
    totalNumbers: records.length,
    records: records.sort(
      (left, right) =>
        new Date(left.nextEstimatedRenewalAt || 8640000000000000).getTime() -
          new Date(right.nextEstimatedRenewalAt || 8640000000000000).getTime() ||
        left.phoneNumber.localeCompare(right.phoneNumber)
    ),
  };
}

function addNumberEvidence(map, phoneNumber, evidence) {
  const normalized = normalizePhoneForMatch(phoneNumber || "");
  if (!normalized) return;
  const current = map.get(normalized) || [];
  current.push(evidence);
  map.set(normalized, current);
}

async function getTwilioNumberInventory({ days = 90 } = {}) {
  const windowDays = Math.max(1, Math.min(365, Number(days) || 90));
  const { start } = getDateRange(windowDays);
  const [numbers, twilioCalls, businesses, localCalls] = await Promise.all([
    fetchTwilioIncomingPhoneNumbers(),
    fetchTwilioCalls({ days: windowDays, limit: 1000 }).catch((error) => {
      console.warn("[admin:twilio-numbers] call fetch unavailable", { message: error?.message || "unknown" });
      return [];
    }),
    prisma.business.findMany({ include: { vapiMappings: true }, orderBy: { id: "asc" }, take: 1000 }),
    prisma.call.findMany({
      where: { startedAt: { gte: getDateRange(windowDays).start } },
      include: { business: true },
      orderBy: { startedAt: "desc" },
      take: 3000,
    }),
  ]);

  const appEvidence = new Map();
  for (const business of businesses) {
    addNumberEvidence(appEvidence, business.phone, `Business phone: ${business.name || `Business ${business.id}`}`);
    for (const mapping of business.vapiMappings || []) {
      if (/phone/i.test(mapping.matchType || "")) {
        addNumberEvidence(appEvidence, mapping.matchValue, `Vapi mapping: ${mapping.label || business.name || `Business ${business.id}`}`);
      }
    }
  }
  for (const signup of listSignupDashboardRecords()) {
    if (signup.twilioPhoneNumber) {
      addNumberEvidence(appEvidence, signup.twilioPhoneNumber, `Signup record: ${signup.businessName || signup.ownerEmail || "customer"}`);
    }
  }

  const inventory = numbers.map(normalizeTwilioInventoryNumber).filter((record) => record.phoneNumber);
  const inventoryNumbers = new Set(inventory.map((record) => record.phoneNumber));
  const twilioCallStats = new Map();
  const recentTwilioCalls = twilioCalls
    .map(normalizeTwilioCall)
    .filter((call) => call.startedAtMs && call.startedAtMs >= start.getTime());
  for (const call of recentTwilioCalls) {
    for (const phoneNumber of [call.to, call.from]) {
      if (!inventoryNumbers.has(phoneNumber)) continue;
      const stats = twilioCallStats.get(phoneNumber) || { count: 0, inbound: 0, outbound: 0, lastCallAt: null };
      stats.count += 1;
      if (/inbound/i.test(call.direction)) stats.inbound += 1;
      if (/outbound/i.test(call.direction)) stats.outbound += 1;
      stats.lastCallAt = stats.lastCallAt && new Date(stats.lastCallAt) > new Date(call.startedAt) ? stats.lastCallAt : call.startedAt;
      twilioCallStats.set(phoneNumber, stats);
    }
  }

  const localCallStats = new Map();
  for (const call of localCalls) {
    const phoneNumber = normalizePhoneForMatch(call.business?.phone || "");
    if (!phoneNumber) continue;
    const stats = localCallStats.get(phoneNumber) || { count: 0, lastCallAt: null };
    stats.count += 1;
    stats.lastCallAt = stats.lastCallAt && new Date(stats.lastCallAt) > new Date(call.startedAt) ? stats.lastCallAt : call.startedAt;
    localCallStats.set(phoneNumber, stats);
  }

  const rows = inventory.map((record) => {
    const evidence = appEvidence.get(record.phoneNumber) || [];
    const twilioStats = twilioCallStats.get(record.phoneNumber) || { count: 0, inbound: 0, outbound: 0, lastCallAt: null };
    const localStats = localCallStats.get(record.phoneNumber) || { count: 0, lastCallAt: null };
    const hasWebhookConfig = Boolean(record.voiceUrl || record.smsUrl || record.voiceApplicationSid || record.smsApplicationSid || record.trunkSid);
    const status = evidence.length
      ? "keep"
      : twilioStats.count
        ? "review"
        : "likelyUnused";
    const reasons = evidence.length
      ? evidence
      : [
          twilioStats.count ? `${twilioStats.count} Twilio calls in ${windowDays} days` : "",
          hasWebhookConfig ? "Has Twilio webhook/application configuration" : "",
          !twilioStats.count ? `No app mapping and no Twilio calls in ${windowDays} days` : "",
        ].filter(Boolean);

    return {
      status,
      phoneNumber: record.rawPhoneNumber || record.phoneNumber,
      normalizedPhoneNumber: record.phoneNumber,
      sid: record.sid,
      friendlyName: record.friendlyName,
      dateCreated: record.dateCreated,
      dateUpdated: record.dateUpdated,
      twilioCalls: twilioStats.count,
      twilioInboundCalls: twilioStats.inbound,
      twilioOutboundCalls: twilioStats.outbound,
      twilioLastCallAt: twilioStats.lastCallAt,
      appCalls: localStats.count,
      appLastCallAt: localStats.lastCallAt,
      hasWebhookConfig,
      voiceUrlConfigured: Boolean(record.voiceUrl),
      smsUrlConfigured: Boolean(record.smsUrl),
      voiceApplicationConfigured: Boolean(record.voiceApplicationSid),
      smsApplicationConfigured: Boolean(record.smsApplicationSid),
      trunkConfigured: Boolean(record.trunkSid),
      capabilities: record.capabilities,
      reasons,
    };
  });

  return {
    days: windowDays,
    summary: {
      totalNumbers: rows.length,
      keep: rows.filter((row) => row.status === "keep").length,
      review: rows.filter((row) => row.status === "review").length,
      likelyUnused: rows.filter((row) => row.status === "likelyUnused").length,
      appMappedNumbers: appEvidence.size,
      twilioCallsFetched: twilioCalls.length,
      twilioCallsAnalyzed: recentTwilioCalls.length,
    },
    numbers: rows.sort((a, b) => {
      const rank = { keep: 0, review: 1, likelyUnused: 2 };
      return rank[a.status] - rank[b.status] || b.twilioCalls - a.twilioCalls || a.phoneNumber.localeCompare(b.phoneNumber);
    }),
  };
}

function scoreTwilioCallMatch(localCall, twilioCall, businessNumbers) {
  if (!localCall || !twilioCall?.sid) return -1;
  if (localCall.twilioCallSid && localCall.twilioCallSid === twilioCall.sid) return 10000;

  const startedAtMs = new Date(localCall.startedAt).getTime();
  if (!startedAtMs || !twilioCall.startedAtMs) return -1;

  const callerPhone = normalizePhoneForMatch(localCall.caller?.phone || "");
  const localDuration = Number(localCall.durationSec || 0);
  const timeDiffSec = Math.abs(startedAtMs - twilioCall.startedAtMs) / 1000;
  const durationDiff = localDuration && twilioCall.durationSec != null ? Math.abs(localDuration - twilioCall.durationSec) : 0;

  if (timeDiffSec > 15 * 60) return -1;
  if (localDuration && twilioCall.durationSec != null && durationDiff > 45) return -1;

  let score = 0;
  if (callerPhone && (callerPhone === twilioCall.from || callerPhone === twilioCall.to)) score += 60;
  if (businessNumbers.some((number) => number && (number === twilioCall.to || number === twilioCall.from))) score += 40;
  score += Math.max(0, 40 - timeDiffSec / 15);
  if (localDuration && twilioCall.durationSec != null) score += Math.max(0, 20 - durationDiff);
  return score;
}

async function syncTwilioCallCosts({ days = 30, limit = 1000 } = {}) {
  const twilioCalls = (await fetchTwilioCalls({ days, limit })).map(normalizeTwilioCall).filter((call) => call.sid);
  const { start } = getDateRange(days);
  const localCalls = await prisma.call.findMany({
    where: { startedAt: { gte: start } },
    include: { caller: true, business: { include: { vapiMappings: true } } },
    orderBy: { startedAt: "desc" },
    take: Math.max(1, Math.min(3000, Number(limit) * 3 || 3000)),
  });

  const usedTwilioSids = new Set();
  const updates = [];

  for (const localCall of localCalls) {
    const businessNumbers = [
      localCall.business?.phone,
      ...(localCall.business?.vapiMappings || []).map((mapping) => mapping.matchValue),
    ].map(normalizePhoneForMatch).filter(Boolean);

    let best = null;
    let bestScore = -1;

    for (const twilioCall of twilioCalls) {
      if (usedTwilioSids.has(twilioCall.sid) && localCall.twilioCallSid !== twilioCall.sid) continue;
      const score = scoreTwilioCallMatch(localCall, twilioCall, businessNumbers);
      if (score > bestScore) {
        best = twilioCall;
        bestScore = score;
      }
    }

    if (!best || bestScore < 70) continue;
    usedTwilioSids.add(best.sid);

    const vapiCost = numberOrNull(localCall.vapiCost) || 0;
    const twilioPrice = best.price;
    const totalInternalCost = (twilioPrice || 0) + vapiCost;
    const updated = await prisma.call.update({
      where: { id: localCall.id },
      data: {
        twilioCallSid: best.sid,
        twilioPrice,
        twilioPriceUnit: best.priceUnit,
        totalInternalCost: totalInternalCost || null,
        costSyncedAt: new Date(),
      },
      include: { caller: true, business: true },
    });
    updates.push({ call: sanitizeAdminCall(updated), twilio: best, score: Math.round(bestScore) });
  }

  return { fetched: twilioCalls.length, updated: updates.length, updates };
}

async function syncCallCosts({ days = 30, limit = 1000, includeVapi = false } = {}) {
  const result = { vapi: null, twilio: null };
  if (includeVapi) {
    result.vapi = await syncVapiCalls({ limit: Math.min(Number(limit) || VAPI_CALL_LIMIT, VAPI_CALL_LIMIT) });
  }
  result.twilio = await syncTwilioCallCosts({ days, limit });
  return result;
}

function getDateRange(days = 30) {
  const end = new Date();
  const start = new Date(end.getTime() - Math.max(1, Number(days) || 30) * 24 * 60 * 60 * 1000);
  return { start, end };
}

async function getCompanyCallAnalytics({ days = 30 } = {}) {
  const { start, end } = getDateRange(days);
  const calls = await prisma.call.findMany({
    where: { startedAt: { gte: start, lte: end } },
    include: { business: true },
    orderBy: { startedAt: "desc" },
    take: 2000,
  });
  const byBusiness = new Map();

  for (const call of calls) {
    const key = call.businessId;
    const row = byBusiness.get(key) || {
      businessId: key,
      businessName: call.business?.name || `Business ${key}`,
      totalCalls: 0,
      missedCalls: 0,
      answeredCalls: 0,
      failedCalls: 0,
      bookedCalls: 0,
      followUps: 0,
      averageDurationSec: 0,
      totalDurationSec: 0,
      busiestHour: null,
      hours: {},
    };
    row.totalCalls += 1;
    if (call.status === "MISSED" || call.status === "ABANDONED") row.missedCalls += 1;
    if (call.status === "COMPLETED") row.answeredCalls += 1;
    if (call.status === "FAILED") row.failedCalls += 1;
    if (call.outcome === "BOOKED") row.bookedCalls += 1;
    if (call.followUpNeeded || call.outcome === "FOLLOW_UP" || call.outcome === "QUOTE_NEEDED") row.followUps += 1;
    row.totalDurationSec += Number(call.durationSec || 0);
    const hour = new Date(call.startedAt).getHours();
    row.hours[hour] = (row.hours[hour] || 0) + 1;
    byBusiness.set(key, row);
  }

  return Array.from(byBusiness.values()).map((row) => {
    const busiest = Object.entries(row.hours).sort((a, b) => b[1] - a[1])[0];
    return {
      ...row,
      averageDurationSec: row.totalCalls ? Math.round(row.totalDurationSec / row.totalCalls) : 0,
      missedRate: row.totalCalls ? Math.round((row.missedCalls / row.totalCalls) * 100) : 0,
      busiestHour: busiest ? `${String(busiest[0]).padStart(2, "0")}:00` : "—",
    };
  });
}

async function getCostAudit({ days = 30 } = {}) {
  const { start, end } = getDateRange(days);
  let databaseWarning = "";
  let twilioUsageWarning = "";
  let twilioPhoneBillingWarning = "";
  let twilioMessagesWarning = "";
  let twilioAccountUsage = null;
  let twilioPhoneBilling = null;
  let twilioMessages = [];
  const fixedCosts = getFixedMonthlyCosts({ days });
  let calls = [];
  let businesses = [];
  try {
    [calls, businesses] = await withTimeout(
      Promise.all([
        prisma.call.findMany({
          where: { startedAt: { gte: start, lte: end } },
          include: {
            caller: true,
            business: { include: { vapiMappings: true } },
          },
          orderBy: { startedAt: "desc" },
          take: 2000,
        }),
        prisma.business.findMany({
          include: { vapiMappings: true },
          orderBy: { id: "asc" },
          take: 1000,
        }),
      ]),
      8000,
      "Database did not respond while loading cost audit."
    );
  } catch (error) {
    const rawMessage = error?.message || "";
    databaseWarning = /localhost:5432|database server|findMany|prisma/i.test(rawMessage)
      ? "Database is unavailable. Start Postgres locally or point DATABASE_URL at the live database."
      : rawMessage || "Database is unavailable.";
    console.warn("[admin:cost-audit] database unavailable", { message: databaseWarning });
    calls = [];
  }

  if (TWILIO_REST_AUTH.configured) {
    const [usageResult, phoneBillingResult, messagesResult] = await Promise.allSettled([
      withTimeout(
        getTwilioAccountUsage({ days }),
        10000,
        "Twilio account usage did not respond while loading cost audit."
      ),
      withTimeout(
        getTwilioPhoneBillingSchedule(),
        10000,
        "Twilio phone billing schedule did not respond while loading cost audit."
      ),
      withTimeout(
        fetchTwilioMessages({ days, limit: 3000 }),
        15000,
        "Twilio text-message costs did not respond while loading cost audit."
      ),
    ]);
    if (usageResult.status === "fulfilled") {
      twilioAccountUsage = usageResult.value;
    } else {
      const error = usageResult.reason;
      twilioUsageWarning = error?.message || "Twilio account usage could not be loaded.";
      console.warn("[admin:cost-audit] Twilio account usage unavailable", { message: twilioUsageWarning });
    }
    if (phoneBillingResult.status === "fulfilled") {
      twilioPhoneBilling = phoneBillingResult.value;
    } else {
      const error = phoneBillingResult.reason;
      twilioPhoneBillingWarning = error?.message || "Twilio phone billing schedule could not be loaded.";
      console.warn("[admin:cost-audit] Twilio phone billing unavailable", { message: twilioPhoneBillingWarning });
    }
    if (messagesResult.status === "fulfilled") {
      twilioMessages = messagesResult.value.map(normalizeTwilioMessage).filter((message) => message.sid);
    } else {
      const error = messagesResult.reason;
      twilioMessagesWarning = error?.message || "Twilio text-message costs could not be loaded.";
      console.warn("[admin:cost-audit] Twilio message costs unavailable", { message: twilioMessagesWarning });
    }
  }

  const groups = new Map();
  const ensureGroup = ({ businessId, businessName, phoneNumber }) => {
    const normalizedPhone = normalizePhoneForMatch(phoneNumber || "");
    const key = `${businessId}:${normalizedPhone || phoneNumber || "unmapped"}`;
    const row = groups.get(key) || {
      businessId,
      businessName: businessName || `Business ${businessId}`,
      phoneNumber: normalizedPhone || phoneNumber || "Unmapped number",
      totalCalls: 0,
      pricedCalls: 0,
      messageCount: 0,
      pricedMessages: 0,
      twilioCallCost: 0,
      twilioMessageCost: 0,
      phoneNumberCost: 0,
      twilioCost: 0,
      vapiCost: 0,
      totalInternalCost: 0,
      totalDurationSec: 0,
      currency: "USD",
      lastCallAt: null,
      lastMessageAt: null,
    };
    groups.set(key, row);
    return row;
  };

  for (const call of calls) {
    const phoneMappings = (call.business?.vapiMappings || []).filter((mapping) => String(mapping.matchType || "").toLowerCase().includes("phone"));
    const phoneNumber = phoneMappings[0]?.matchValue || call.business?.phone || `Business ${call.businessId}`;
    const row = ensureGroup({
      businessId: call.businessId,
      businessName: call.business?.name || `Business ${call.businessId}`,
      phoneNumber,
    });

    const twilioCost = Number(call.twilioPrice || 0);
    const vapiCost = Number(call.vapiCost || 0);
    const totalInternalCost = Number((twilioCost + vapiCost).toFixed(4));

    row.totalCalls += 1;
    if (call.costSyncedAt || twilioCost || vapiCost || totalInternalCost) row.pricedCalls += 1;
    row.twilioCallCost += twilioCost;
    row.twilioCost += twilioCost;
    row.vapiCost += vapiCost;
    row.totalInternalCost += totalInternalCost;
    row.totalDurationSec += Number(call.durationSec || 0);
    row.currency = call.twilioPriceUnit || row.currency;
    row.lastCallAt = row.lastCallAt && new Date(row.lastCallAt) > new Date(call.startedAt) ? row.lastCallAt : call.startedAt;
  }

  const signupRecords = listSignupDashboardRecords();
  const businessByNumber = new Map();
  const inventoryNumbers = new Set(
    (twilioPhoneBilling?.records || [])
      .map((record) => normalizePhoneForMatch(record.normalizedPhoneNumber || record.phoneNumber))
      .filter(Boolean)
  );

  for (const business of businesses) {
    const signup = findSignupForBusiness(business, signupRecords);
    const phoneNumbers = [
      ...(business.vapiMappings || [])
        .filter((mapping) => /phone/i.test(String(mapping.matchType || "")))
        .map((mapping) => mapping.matchValue),
      signup?.twilioPhoneNumber,
      inventoryNumbers.has(normalizePhoneForMatch(business.phone)) ? business.phone : "",
    ].map(normalizePhoneForMatch).filter(Boolean);

    for (const phoneNumber of new Set(phoneNumbers)) {
      businessByNumber.set(phoneNumber, {
        businessId: business.id,
        businessName: business.name || signup?.businessName || `Business ${business.id}`,
        phoneNumber,
      });
    }
  }

  for (const message of twilioMessages) {
    const match = businessByNumber.get(message.from) || businessByNumber.get(message.to);
    if (!match) continue;
    const row = ensureGroup(match);
    const messageCost = Number(message.price || 0);
    row.messageCount += 1;
    if (message.price != null) row.pricedMessages += 1;
    row.twilioMessageCost += messageCost;
    row.twilioCost += messageCost;
    row.totalInternalCost += messageCost;
    row.currency = message.priceUnit || row.currency;
    row.lastMessageAt = row.lastMessageAt && new Date(row.lastMessageAt) > new Date(message.sentAt)
      ? row.lastMessageAt
      : message.sentAt;
  }

  const phoneNumberCostTotal = Number(getTwilioUsageCostByPrefix(twilioAccountUsage, "phonenumbers").toFixed(4));
  const phoneNumberCostShare = inventoryNumbers.size
    ? Number((phoneNumberCostTotal / inventoryNumbers.size).toFixed(6))
    : 0;
  if (phoneNumberCostShare) {
    for (const phoneNumber of inventoryNumbers) {
      const match = businessByNumber.get(phoneNumber);
      if (!match) continue;
      const row = ensureGroup(match);
      row.phoneNumberCost += phoneNumberCostShare;
      row.twilioCost += phoneNumberCostShare;
      row.totalInternalCost += phoneNumberCostShare;
    }
  }

  const summary = Array.from(groups.values()).map((row) => ({
    ...row,
    twilioCallCost: Number(row.twilioCallCost.toFixed(4)),
    twilioMessageCost: Number(row.twilioMessageCost.toFixed(4)),
    phoneNumberCost: Number(row.phoneNumberCost.toFixed(4)),
    twilioCost: Number(row.twilioCost.toFixed(4)),
    vapiCost: Number(row.vapiCost.toFixed(4)),
    totalInternalCost: Number(row.totalInternalCost.toFixed(4)),
    averageCost: row.totalCalls ? Number((row.totalInternalCost / row.totalCalls).toFixed(4)) : 0,
    averageDurationSec: row.totalCalls ? Math.round(row.totalDurationSec / row.totalCalls) : 0,
  }));

  const twilioCallCost = Number(calls.reduce((sum, call) => sum + Number(call.twilioPrice || 0), 0).toFixed(4));
  const twilioMessageCost = Number(
    twilioMessages.reduce((sum, message) => sum + Number(message.price || 0), 0).toFixed(4)
  );
  const matchedTwilioMessageCost = Number(
    summary.reduce((sum, row) => sum + Number(row.twilioMessageCost || 0), 0).toFixed(4)
  );
  const matchedPhoneNumberCost = Number(
    summary.reduce((sum, row) => sum + Number(row.phoneNumberCost || 0), 0).toFixed(4)
  );
  const vapiCost = Number(calls.reduce((sum, call) => sum + Number(call.vapiCost || 0), 0).toFixed(4));
  const callUsageCost = Number((twilioCallCost + matchedTwilioMessageCost + matchedPhoneNumberCost + vapiCost).toFixed(4));
  const twilioUsageCost = twilioAccountUsage?.available ? Number(twilioAccountUsage.totalCost || 0) : null;
  const effectiveTwilioCost = twilioUsageCost ?? twilioCallCost;
  const fixedCost = Number(fixedCosts.totalCost || 0);
  const estimatedProviderCost = Number((vapiCost + effectiveTwilioCost + fixedCost).toFixed(4));

  return {
    days: Number(days) || 30,
    totals: {
      totalCalls: calls.length,
      pricedCalls: calls.filter((call) => call.costSyncedAt || call.twilioPrice || call.vapiCost || call.totalInternalCost).length,
      twilioCallCost,
      twilioMessageCost,
      matchedTwilioMessageCost,
      phoneNumberCost: phoneNumberCostTotal,
      matchedPhoneNumberCost,
      twilioUsageCost,
      twilioCost: Number(effectiveTwilioCost.toFixed(4)),
      vapiCost,
      fixedCost,
      callUsageCost,
      totalInternalCost: estimatedProviderCost,
      estimatedProviderCost,
    },
    summary: summary.sort((a, b) => b.totalInternalCost - a.totalInternalCost),
    calls: calls.slice(0, 300).map((call) => sanitizeAdminCall({
      ...call,
      totalInternalCost: Number((Number(call.twilioPrice || 0) + Number(call.vapiCost || 0)).toFixed(4)),
    })),
    twilioAccountUsage,
    twilioPhoneBilling,
    fixedCosts,
    env: {
      databaseAvailable: !databaseWarning,
      twilioConfigured: TWILIO_REST_AUTH.configured,
      twilioCredentialMode: TWILIO_REST_AUTH.mode,
      vapiConfigured: Boolean(VAPI_API_KEY),
    },
    warnings: [...new Set([
      databaseWarning,
      TWILIO_REST_AUTH.warning,
      twilioUsageWarning,
      twilioPhoneBillingWarning,
      twilioMessagesWarning,
      fixedCosts.warning || "",
      !VAPI_API_KEY ? "VAPI_API_KEY is not configured, so Vapi call costs cannot refresh." : "",
    ].filter(Boolean))],
  };
}

async function searchCallTranscripts({ q = "", businessId, limit = 100 } = {}) {
  const query = String(q || "").trim();
  const where = {};
  if (businessId) where.businessId = parsePositiveInt(businessId, 1);
  if (query) {
    where.OR = [
      { transcript: { contains: query, mode: "insensitive" } },
      { aiSummary: { contains: query, mode: "insensitive" } },
      { caller: { is: { phone: { contains: query, mode: "insensitive" } } } },
      { caller: { is: { name: { contains: query, mode: "insensitive" } } } },
      { business: { is: { name: { contains: query, mode: "insensitive" } } } },
    ];
  }
  return prisma.call.findMany({
    where,
    include: { caller: true, business: true, notes: { orderBy: { createdAt: "desc" } }, tasks: { orderBy: { createdAt: "desc" } } },
    orderBy: { startedAt: "desc" },
    take: Math.max(1, Math.min(300, Number(limit) || 100)),
  });
}

function getBillingReadinessForSignup(signup) {
  const contactVerificationRequired = Boolean(signup.emailVerificationRequired || signup.smsVerificationRequired);
  return [
    { key: "signup", label: "Signup submitted", done: Boolean(signup.signedUpAt || signup.createdAt) },
    { key: "email", label: "Contact verified", done: Boolean(isContactVerified(signup) || !contactVerificationRequired) },
    { key: "setup", label: "Agent setup started", done: ["setup_started", "checkout_started", "checkout_completed", "subscription_trialing", "subscription_active"].includes(String(signup.status || "")) },
    { key: "checkout", label: "Free trial started", done: Boolean(signup.subscriptionId) },
    { key: "subscription", label: "Subscription/trial active", done: hasActiveStoredSubscription(signup) },
  ];
}

async function getTrialHealthDashboard() {
  const signups = listSignupDashboardRecords();
  const callsByEmail = new Map();
  const recentCalls = await prisma.call.findMany({
    include: { business: true },
    orderBy: { startedAt: "desc" },
    take: 1000,
  });
  for (const call of recentCalls) {
    const key = normalizeForKey(call.business?.name || "");
    if (key) callsByEmail.set(key, (callsByEmail.get(key) || 0) + 1);
  }

  return signups.map((signup) => {
    const checklist = getBillingReadinessForSignup(signup);
    const businessKey = normalizeForKey(signup.businessName || "");
    return {
      ...signup,
      callCount: callsByEmail.get(businessKey) || 0,
      readinessChecklist: checklist,
      readinessPercent: Math.round((checklist.filter((item) => item.done).length / checklist.length) * 100),
      needsAttention: checklist.some((item) => !item.done) || (signup.expiry?.color === "red"),
    };
  });
}

const CUSTOMER_SETUP_STEPS = [
  { key: "signup", label: "Signup received", nextAction: "Confirm the signup record exists with owner and business details." },
  { key: "email", label: "Contact verified", nextAction: "Ask the owner to open the verification link sent by text or email, or manually review the signup if verification is disabled." },
  { key: "make", label: "Make handoff completed", nextAction: "Check the Make scenario run history, then rerun the setup handoff if needed." },
  { key: "vapi", label: "Vapi assistant mapped", nextAction: "Create or confirm the Vapi assistant/phone mapping for this business." },
  { key: "twilio", label: "Twilio number connected", nextAction: "Add the Twilio/Vapi phone number and confirm it maps to the right business." },
  { key: "agent_route", label: "Phone routes to the correct assistant", nextAction: "Verify the exact direct Vapi attachment or the protected trial-gate route; repair only an empty, unclaimed direct route." },
  { key: "sms_routing", label: "Owner and caller texts protected", nextAction: "Run the isolated SMS routing repair and verify the protected owner and caller destinations." },
  { key: "agent_test", label: "New agent passed delivery testing", nextAction: "Run the testing station and confirm both the owner-copy and customer-copy sample texts arrive." },
  { key: "stripe", label: "Stripe trial active", nextAction: "Create the no-card trial only after the agent passes its delivery checks." },
  { key: "first_call", label: "First call received", nextAction: "Place a test call after the number is connected." },
  { key: "dashboard", label: "Customer dashboard ready", nextAction: "Make sure the customer has signup email plus owner or business phone for dashboard access." },
];

function getCustomerSetupId(signup = {}, business = {}) {
  const source = [
    signup.subscriptionId,
    signup.checkoutSessionId,
    signup.ownerEmail,
    business.id ? `business:${business.id}` : "",
    signup.businessName,
    signup.businessPhone,
  ].filter(Boolean)[0] || `${signup.businessName || "unknown"}:${signup.ownerPhone || signup.businessPhone || ""}`;
  return hashKey(source);
}

function getCustomerSetupRuntimeKey(customerId) {
  return `customer-setup:${String(customerId || "").trim()}`;
}

async function readCustomerSetupOverrides(customerId) {
  if (!customerId) return {};
  try {
    const row = await prisma.runtimeStore.findUnique({ where: { key: getCustomerSetupRuntimeKey(customerId) } });
    return row?.data && typeof row.data === "object" ? row.data : {};
  } catch (error) {
    console.warn("[customer-setup] override read failed", { message: error?.message || String(error) });
    return {};
  }
}

async function writeCustomerSetupOverrides(customerId, data) {
  const key = getCustomerSetupRuntimeKey(customerId);
  return prisma.runtimeStore.upsert({
    where: { key },
    update: { data },
    create: { key, data },
  });
}

function setupStep(status, reason = "") {
  return { status, done: status === "done", reason };
}

function deriveCustomerSetupStep(stepKey, { signup, business, calls, envStatus }) {
  const status = String(signup.status || "").toLowerCase();
  const subscriptionStatus = String(signup.subscriptionStatus || signup.paymentStatus || signup.checkoutStatus || "").toLowerCase();
  const makeStatus = Number(signup.makeStatus || 0);
  const vapiMappings = business?.vapiMappings || [];
  const phoneMappings = vapiMappings.filter((mapping) => String(mapping.matchType || "").toLowerCase().includes("phone"));

  if (stepKey === "signup") {
    return signup.signedUpAt || signup.createdAt ? setupStep("done", "Signup record exists.") : setupStep("waiting", "No signup timestamp found.");
  }

  if (stepKey === "email") {
    const contactVerificationRequired = Boolean(signup.emailVerificationRequired || signup.smsVerificationRequired);
    if (isContactVerified(signup) || !contactVerificationRequired) return setupStep("done", "Contact verification is complete or not required.");
    return setupStep("waiting", "Owner contact verification is still pending.");
  }

  if (stepKey === "stripe") {
    if (signup.subscriptionId || ["trialing", "active", "paid"].includes(subscriptionStatus)) return setupStep("done", "Stripe subscription or trial is active.");
    if (["canceled", "cancelled", "expired", "unpaid", "failed"].includes(subscriptionStatus)) return setupStep("failed", `Stripe status is ${subscriptionStatus}.`);
    if (!envStatus.stripeConfigured) return setupStep("manual", "Stripe is not configured on the backend.");
    return setupStep("waiting", "Stripe checkout or trial has not been confirmed yet.");
  }

  if (stepKey === "make") {
    if (signup.reviewRequired) return setupStep("manual", "Signup is held for manual review.");
    if (status === "setup_error" || signup.makeError) return setupStep("failed", signup.makeError || "Make handoff failed.");
    if (status.includes("setup_started") || status.includes("checkout") || status.includes("subscription") || (makeStatus >= 200 && makeStatus < 300)) {
      return setupStep("done", "Make handoff has started or completed.");
    }
    return setupStep("waiting", "Make handoff has not completed yet.");
  }

  if (stepKey === "vapi") {
    const assistantId = String(signup.vapiAssistantId || "").trim().toLowerCase();
    const assistantMapped = assistantId && vapiMappings.some((mapping) => (
      String(mapping.matchType || "").trim().toLowerCase() === "assistantid"
      && String(mapping.matchValue || "").trim().toLowerCase() === assistantId
    ));
    if (assistantMapped) return setupStep("done", "The exact Vapi assistant is mapped to this business.");
    if (!envStatus.vapiApiKeyConfigured) return setupStep("manual", "Vapi API key is not configured.");
    return setupStep("waiting", "The exact Vapi assistant is not mapped to this business yet.");
  }

  if (stepKey === "twilio") {
    const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
    const numberMapped = aiNumber && phoneMappings.some((mapping) => (
      String(mapping.matchType || "").trim().toLowerCase() === "phonenumber"
      && normalizePhoneForMatch(mapping.matchValue) === aiNumber
    ));
    if (numberMapped) return setupStep("done", "The exact AI/Twilio number is mapped to this business.");
    return setupStep("waiting", "The exact AI/Twilio number is not mapped to this business yet.");
  }

  if (stepKey === "agent_route") {
    if (signup.agentRouteBindingStatus === "verified" && ["direct", "trial-gate"].includes(String(signup.agentRouteBindingMode || "").toLowerCase())) {
      return setupStep("done", signup.agentRouteBindingMode === "trial-gate"
        ? "The protected trial gate routes this phone to the exact assistant."
        : "Vapi directly attaches this phone to the exact assistant.");
    }
    if (signup.agentRouteBindingStatus === "failed") {
      return setupStep("failed", signup.agentRouteBindingErrorCode || "The phone-to-assistant route did not verify.");
    }
    return setupStep("waiting", "The exact phone-to-assistant route has not been verified yet.");
  }

  if (stepKey === "sms_routing") {
    if (signup.smsRoutingStatus === "healthy") return setupStep("done", "Protected per-business owner and caller routing is verified.");
    if (signup.smsRoutingStatus === "failed") return setupStep("failed", signup.smsRoutingError || "SMS routing verification failed.");
    if (!envStatus.vapiApiKeyConfigured || !envStatus.twilioConfigured) return setupStep("manual", "Vapi and Twilio credentials are required to isolate SMS routing.");
    return setupStep("waiting", "Protected per-business SMS routing has not been verified yet.");
  }

  if (stepKey === "agent_test") {
    const readiness = buildAgentReadiness({ signup, business });
    if (readiness.passed) return setupStep("done", "The assistant, number, exact route, all three business mappings, protected routing, and both sample texts passed.");
    if (readiness.status === "failed") return setupStep("failed", readiness.errorCode || "The pre-delivery text test failed.");
    return setupStep("waiting", "The mandatory pre-delivery testing station has not passed yet.");
  }

  if (stepKey === "first_call") {
    if (calls.length) return setupStep("done", "At least one call is synced.");
    return setupStep("waiting", "No calls are synced for this business yet.");
  }

  if (stepKey === "dashboard") {
    if (signup.ownerEmail && (signup.ownerPhone || signup.businessPhone || business?.phone)) return setupStep("done", "Customer can open the dashboard with email and phone.");
    return setupStep("manual", "Dashboard lookup needs owner email plus owner or business phone.");
  }

  return setupStep("waiting", "Step has not been evaluated.");
}

function applyCustomerSetupOverride(derived, override) {
  if (!override?.status) return derived;
  const status = String(override.status || "").toLowerCase();
  if (!["done", "waiting", "failed", "manual"].includes(status)) return derived;
  return {
    status,
    done: status === "done",
    reason: override.note || derived.reason || "Manually updated by admin.",
    manualOverride: {
      status,
      note: override.note || "",
      updatedAt: override.updatedAt || null,
    },
  };
}

function getSetupRollup(steps) {
  const counts = steps.reduce(
    (acc, step) => {
      acc[step.status] = (acc[step.status] || 0) + 1;
      if (step.done) acc.done += 1;
      return acc;
    },
    { done: 0, waiting: 0, failed: 0, manual: 0 }
  );
  const readinessPercent = steps.length ? Math.round((counts.done / steps.length) * 100) : 0;
  const blocker = steps.find((step) => !step.done) || null;
  return {
    counts,
    readinessPercent,
    overallStatus: steps.every((step) => step.done) ? "ready" : steps.some((step) => step.status === "failed") ? "blocked" : steps.some((step) => step.status === "manual") ? "manual" : "waiting",
    nextAction: blocker?.nextAction || "Customer setup is ready.",
    blockerKey: blocker?.key || null,
    blockerLabel: blocker?.label || null,
  };
}

async function getCustomerSetupCommandCenter() {
  const signups = listSignupDashboardRecords();
  const envStatus = {
    databaseAvailable: true,
    stripeConfigured: Boolean(stripe && STRIPE_PRICE_ID),
    vapiApiKeyConfigured: Boolean(VAPI_API_KEY),
    twilioConfigured: Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN),
  };

  let businesses = [];
  let databaseWarning = "";
  try {
    businesses = await prisma.business.findMany({
      include: {
        settings: true,
        vapiMappings: { orderBy: { updatedAt: "desc" } },
        calls: {
          include: { caller: true },
          orderBy: { startedAt: "desc" },
          take: 10,
        },
      },
      orderBy: { name: "asc" },
      take: 300,
    });
  } catch (error) {
    envStatus.databaseAvailable = false;
    databaseWarning = error?.message || "Database is unavailable.";
    businesses = [];
  }

  const businessesByName = new Map(businesses.map((business) => [normalizeForKey(business.name || ""), business]).filter(([key]) => Boolean(key)));
  const businessesByPhone = new Map(businesses.map((business) => [normalizePhoneForMatch(business.phone || ""), business]).filter(([key]) => Boolean(key)));

  const customers = [];
  const usedBusinessIds = new Set();

  for (const signup of signups) {
    const business =
      businessesByName.get(normalizeForKey(signup.businessName || "")) ||
      businessesByPhone.get(normalizePhoneForMatch(signup.businessPhone || "")) ||
      null;
    if (business?.id) usedBusinessIds.add(business.id);
    const customerId = getCustomerSetupId(signup, business || {});
    const overrides = await readCustomerSetupOverrides(customerId);
    const calls = business?.calls || [];
    const steps = CUSTOMER_SETUP_STEPS.map((definition) => {
      const derived = deriveCustomerSetupStep(definition.key, { signup, business, calls, envStatus });
      return {
        ...definition,
        ...applyCustomerSetupOverride(derived, overrides.steps?.[definition.key]),
      };
    });
    const rollup = getSetupRollup(steps);

    const aiNumbers = uniqueStrings([
      signup.twilioPhoneNumber,
      ...(business?.vapiMappings || [])
        .filter((mapping) => String(mapping.matchType || "").toLowerCase().includes("phone"))
        .map((mapping) => mapping.matchValue),
    ]);

    customers.push({
      id: customerId,
      businessId: business?.id || null,
      businessName: signup.businessName || business?.name || "Unnamed business",
      ownerName: signup.ownerName || "",
      ownerEmail: signup.ownerEmail || "",
      ownerPhone: signup.ownerPhone || business?.settings?.ownerPhone || "",
      businessPhone: signup.businessPhone || business?.phone || "",
      signedUpAt: signup.signedUpAt || signup.createdAt || null,
      status: signup.status || "signup_received",
      subscriptionStatus: signup.subscriptionStatus || signup.paymentStatus || signup.checkoutStatus || "",
      twilioPhoneNumber: signup.twilioPhoneNumber || "",
      aiNumbers,
      callCount: calls.length,
      lastCallAt: calls[0]?.startedAt || null,
      steps,
      ...rollup,
    });
  }

  for (const business of businesses) {
    if (usedBusinessIds.has(business.id)) continue;
    const signup = { businessName: business.name, businessPhone: business.phone };
    const customerId = getCustomerSetupId(signup, business);
    const overrides = await readCustomerSetupOverrides(customerId);
    const calls = business.calls || [];
    const steps = CUSTOMER_SETUP_STEPS.map((definition) => {
      const derived = deriveCustomerSetupStep(definition.key, { signup, business, calls, envStatus });
      return {
        ...definition,
        ...applyCustomerSetupOverride(derived, overrides.steps?.[definition.key]),
      };
    });
    const rollup = getSetupRollup(steps);
    customers.push({
      id: customerId,
      businessId: business.id,
      businessName: business.name,
      ownerName: "",
      ownerEmail: "",
      ownerPhone: business.settings?.ownerPhone || "",
      businessPhone: business.phone || "",
      signedUpAt: business.createdAt || null,
      status: "business_exists",
      subscriptionStatus: "",
      twilioPhoneNumber: "",
      aiNumbers: (business.vapiMappings || [])
        .filter((mapping) => String(mapping.matchType || "").toLowerCase().includes("phone"))
        .map((mapping) => mapping.matchValue),
      callCount: calls.length,
      lastCallAt: calls[0]?.startedAt || null,
      steps,
      ...rollup,
    });
  }

  const summary = customers.reduce(
    (acc, customer) => {
      acc.total += 1;
      acc[customer.overallStatus] = (acc[customer.overallStatus] || 0) + 1;
      return acc;
    },
    { total: 0, ready: 0, blocked: 0, manual: 0, waiting: 0 }
  );

  return {
    customers: customers.sort((a, b) => Number(new Date(b.signedUpAt || 0)) - Number(new Date(a.signedUpAt || 0))),
    summary,
    warnings: [
      databaseWarning ? "Database is unavailable, so setup rows may be incomplete." : "",
      !envStatus.stripeConfigured ? "Stripe is not configured." : "",
      !envStatus.vapiApiKeyConfigured ? "Vapi API key is not configured." : "",
      !envStatus.twilioConfigured ? "Twilio credentials are not configured." : "",
    ].filter(Boolean),
    env: envStatus,
  };
}

async function getAdminOpsOverview() {
  const signups = listSignupDashboardRecords();
  const signupByBusiness = new Map(
    signups
      .map((signup) => [normalizeForKey(signup.businessName || ""), signup])
      .filter(([key]) => Boolean(key))
  );
  const syncStore = readVapiCallSyncStore();
  const syncRows = Object.values(syncStore).filter(Boolean);
  const latestSyncByBusiness = new Map();

  for (const row of syncRows) {
    const businessId = Number(row.businessId || 0);
    if (!businessId) continue;
    const current = latestSyncByBusiness.get(businessId) || { count: 0, lastSyncedAt: null };
    const syncedAt = row.syncedAt || null;
    latestSyncByBusiness.set(businessId, {
      count: current.count + 1,
      lastSyncedAt:
        syncedAt && (!current.lastSyncedAt || new Date(syncedAt).getTime() > new Date(current.lastSyncedAt).getTime())
          ? syncedAt
          : current.lastSyncedAt,
    });
  }

  let databaseWarning = "";
  let businesses = [];
  try {
    businesses = await withTimeout(
      prisma.business.findMany({
        include: {
          settings: true,
          vapiMappings: { orderBy: { updatedAt: "desc" } },
          calls: {
            include: { caller: true },
            orderBy: { startedAt: "desc" },
            take: 25,
          },
        },
        orderBy: { name: "asc" },
        take: 300,
      }),
      8000,
      "Database did not respond while loading businesses."
    );
  } catch (error) {
    const rawMessage = error?.message || "";
    databaseWarning = /localhost:5432|database server|findMany|prisma/i.test(rawMessage)
      ? "Database is unavailable. Start Postgres locally or point DATABASE_URL at the live database."
      : rawMessage || "Database is unavailable.";
    console.warn("[admin:ops-overview] database unavailable", { message: databaseWarning });
    businesses = [];
  }

  const ownerRows = businesses.map((business) => {
    const signup = signupByBusiness.get(normalizeForKey(business.name || "")) || null;
    const calls = business.calls || [];
    const recentCalls = calls.slice(0, 5).map(sanitizeAdminCall);
    const vapiMappings = business.vapiMappings || [];
    const phoneMappings = vapiMappings.filter((mapping) => String(mapping.matchType || "").toLowerCase().includes("phone"));
    const syncInfo = latestSyncByBusiness.get(business.id) || { count: 0, lastSyncedAt: null };
    const missedCalls = calls.filter((call) => ["MISSED", "ABANDONED", "FAILED"].includes(call.status)).length;
    const followUps = calls.filter((call) => call.followUpNeeded || ["FOLLOW_UP", "QUOTE_NEEDED", "EMERGENCY"].includes(call.outcome)).length;

    return {
      businessId: business.id,
      businessName: business.name,
      businessPhone: signup?.businessPhone || business.phone || "",
      ownerName: signup?.ownerName || "",
      ownerEmail: signup?.ownerEmail || "",
      ownerPhone: business.settings?.ownerPhone || signup?.ownerPhone || "",
      aiNumbers: phoneMappings.map((mapping) => mapping.matchValue),
      settings: business.settings,
      vapiMappings,
      recentCalls,
      stats: {
        recentCallWindow: calls.length,
        missedCalls,
        followUps,
        completedCalls: calls.filter((call) => call.status === "COMPLETED").length,
        lastCallAt: calls[0]?.startedAt || null,
        syncedCallCount: syncInfo.count,
        lastSyncedAt: syncInfo.lastSyncedAt,
      },
      signup,
      needsSetup: !business.settings?.ownerPhone || !vapiMappings.length || !syncInfo.count,
    };
  });

  const envStatus = {
    databaseAvailable: !databaseWarning,
    vapiApiKeyConfigured: Boolean(VAPI_API_KEY),
    vapiAutoSyncEnabled: Boolean(VAPI_AUTO_SYNC_ENABLED),
    vapiAutoSyncIntervalMs: VAPI_AUTO_SYNC_INTERVAL_MS,
    vapiDefaultBusinessId: VAPI_DEFAULT_BUSINESS_ID,
    vapiBusinessMapEntries: Object.keys(parseVapiBusinessMap()).length,
    twilioConfigured: Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN),
    stripeConfigured: Boolean(stripe && STRIPE_PRICE_ID),
    exposeCallTranscriptsInAdmin: EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN,
    exposeRecordingUrlsInAdmin: EXPOSE_RECORDING_URLS_IN_ADMIN,
    missedCallAlertsEnabled: MISSED_CALL_ALERT_ENABLED,
    dailyDigestEnabled: DAILY_DIGEST_ENABLED,
    adminPasswordLooksDefault: !process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === "change-me",
  };

  const warnings = [];
  if (databaseWarning) warnings.push(databaseWarning);
  if (!envStatus.vapiApiKeyConfigured) warnings.push("VAPI_API_KEY is not configured, so live Vapi call sync cannot run.");
  if (!envStatus.twilioConfigured) warnings.push("Twilio credentials are not configured, so per-call Twilio cost sync cannot run.");
  if (!envStatus.stripeConfigured) warnings.push("Stripe checkout is not configured, so customers cannot start paid checkout yet.");
  if (!envStatus.vapiAutoSyncEnabled) warnings.push("VAPI_AUTO_SYNC_ENABLED is off; calls only sync when an admin presses Sync Vapi Calls.");
  if (!ownerRows.length) warnings.push("No businesses exist in the database yet.");
  if (ownerRows.length && !ownerRows.some((row) => row.vapiMappings.length)) warnings.push("No Vapi mappings exist yet, so calls may fall back to the default business.");
  if (envStatus.adminPasswordLooksDefault) warnings.push("ADMIN_PASSWORD is missing or still set to the default placeholder.");

  return {
    owners: ownerRows,
    sync: {
      env: envStatus,
      warnings,
      syncStoreCount: syncRows.length,
      mappedBusinessCount: ownerRows.filter((row) => row.vapiMappings.length).length,
      businessesWithSyncedCalls: ownerRows.filter((row) => row.stats.syncedCallCount > 0).length,
      lastSyncedAt: syncRows
        .map((row) => row.syncedAt)
        .filter(Boolean)
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] || null,
    },
  };
}

async function markMissedCallAlerts() {
  if (!MISSED_CALL_ALERT_ENABLED) return { sent: 0, skipped: true };
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const calls = await prisma.call.findMany({
    where: {
      status: { in: ["MISSED", "FAILED", "ABANDONED"] },
      startedAt: { gte: cutoff },
      lastAlertAt: null,
    },
    include: { business: { include: { settings: true } }, caller: true },
    take: 100,
  });
  let sent = 0;
  for (const call of calls) {
    console.warn("[missed-call-alert]", {
      business: call.business?.name,
      caller: call.caller?.phone,
      startedAt: call.startedAt,
      status: call.status,
      ownerPhone: call.business?.settings?.ownerPhone || null,
    });
    await prisma.call.update({ where: { id: call.id }, data: { lastAlertAt: new Date(), followUpNeeded: true } });
    sent += 1;
  }
  return { sent };
}

async function buildDailyDigest({ days = 1 } = {}) {
  const { start, end } = getDateRange(days);
  const analytics = await getCompanyCallAnalytics({ days });
  const followUps = await prisma.call.findMany({
    where: {
      startedAt: { gte: start, lte: end },
      OR: [{ followUpNeeded: true }, { outcome: { in: ["FOLLOW_UP", "QUOTE_NEEDED", "EMERGENCY"] } }],
    },
    include: { business: true, caller: true },
    orderBy: { startedAt: "desc" },
    take: 100,
  });
  return {
    from: start.toISOString(),
    to: end.toISOString(),
    analytics,
    followUps: followUps.map(sanitizeAdminCall),
  };
}

async function sendDailyDigest() {
  if (!DAILY_DIGEST_ENABLED) return { sent: false, skipped: true };
  const digest = await buildDailyDigest({ days: 1 });
  console.log("[daily-owner-digest]", JSON.stringify(digest, null, 2));
  return { sent: true, digest };
}

function upsertSignupDashboardRecord(record) {
  if (!record || typeof record !== "object") return null;
  const store = readSignupDashboardStore();
  const aliases = getSignupAliases(record);
  const existingKey = findSignupDashboardExistingKey(store, record) || `signup:${crypto.randomUUID()}`;
  const existing = withoutBillingAliases(store)[existingKey] || store[existingKey] || {};
  if (isClosedSignup(existing)) return existing;
  const enrollCalendar = !Object.keys(existing).length && record.signupAttemptId && signupBusinessKey(record)
    && !record.subscriptionId && !record.customerId;
  // The server enrolls only a newly created signup. Payloads and later edits
  // cannot opt historical accounts into a new clock.
  record = {...record};
  delete record.trialCalendarEnrollmentVersion;
  record = preserveSignupWorkflowForBilling(existing, record);
  const signedUpAt = existing.signedUpAt || record.signedUpAt || record.createdAt || new Date().toISOString();
  const merged = enforceAgentTestReadyStatus(compactObject({
    ...existing,
    ...record,
    ...(enrollCalendar ? {trialCalendarEnrollmentVersion:TRIAL_CALENDAR_VERSION} : {}),
    signedUpAt,
    createdAt: existing.createdAt || record.createdAt || signedUpAt,
    updatedAt: new Date().toISOString(),
  }));
  if (record.makeError === "") delete merged.makeError;
  if (record.smsRoutingStatus === "healthy") delete merged.smsRoutingError;
  if (record.smsRoutingStatus === "healthy") delete merged.smsRoutingReadinessDiagnostic;

  // Only changed setup checkpoints reset this clock. Polls, admin profile edits
  // and notification bookkeeping must not hide a genuinely stuck signup.
  merged.onboardingTracker = trackAdminSignupProgress(existing, merged);

  store[existingKey] = merged;
  for (const alias of aliases) {
    if (alias !== existingKey && canRemoveSignupAlias(store[alias], merged)) delete store[alias];
  }
  writeSignupDashboardStore(store);
  return merged;
}

async function queueTelegramAlertSafely({ text, adminUrl = "", buttonText = "", dedupeKey = "", inlineKeyboard = null } = {}) {
  try {
    const result = await enqueueTelegramMessage({
      filePath: telegramOutboxPath,
      text,
      adminUrl,
      buttonText,
      dedupeKey,
      inlineKeyboard,
    });
    if (result.overflow) {
      const incident = buildRuntimeIncident(Object.assign(new Error(
        "The persistent Telegram retry queue reached its safety limit, so a new alert could not be added."
      ), { code: "TELEGRAM_OUTBOX_CAPACITY_EXCEEDED" }), {
        area: "Telegram incident delivery",
        severity: "critical",
        reasonCode: "TELEGRAM_OUTBOX_CAPACITY_EXCEEDED",
        reason: "The persistent Telegram retry queue reached its safety limit. Existing alerts were preserved; the newest alert remains available in its source workflow or Needs Attention incident.",
        whatFailed: "The Telegram incident retry queue reached capacity",
        impact: "A new Telegram notification could not be queued. Existing queued alerts were not deleted, and the underlying My AI PA incident remains available for review.",
        snapshot: { "Queued alerts preserved": result.pending || 0 },
        lastCheckpoint: "My AI PA redacted the incident and checked the durable outbox before attempting to add it.",
        nextAction: "Repair Telegram delivery, let the outbox drain, then review all active Needs Attention incidents. Acknowledge this capacity warning only after the queue is healthy.",
      });
      const recorded = await recordRuntimeIncident(runtimeIncidentPath, incident);
      if (!recorded.recorded) {
        console.error("[telegram:outbox] capacity warning could not be persisted", {
          reason: recorded.reason || "runtime_incident_store_failed",
        });
      }
    }
    return result;
  } catch (error) {
    console.error("[telegram:outbox] alert could not be persisted", {
      code: String(error?.code || "TELEGRAM_OUTBOX_WRITE_FAILED").slice(0, 80),
    });
    return { queued: false, duplicate: false, reason: "telegram_outbox_write_failed" };
  }
}

function makeFailureRecordFields(value) {
  const failure = sanitizeMakeFailureEnvelope(value);
  return {
    makeFailedStage: failure.failedStage || "",
    makeFailureProvider: failure.provider || "",
    makeProviderStatus: failure.providerStatus || 0,
    makeProviderCode: failure.providerCode || "",
    makeFailureRetryable: typeof failure.retryable === "boolean" ? failure.retryable : null,
  };
}

function makeFailureFromError(error, failedStage = "MAKE_WEBHOOK") {
  const database = isSetupDatabaseError(error);
  return sanitizeMakeFailureEnvelope({
    failedStage: error?.failedStage || (database ? "DATABASE_IDEMPOTENCY" : failedStage),
    provider: error?.provider || (database ? "DATABASE" : "make"),
    providerStatus: Number(error?.upstreamStatus || error?.providerStatus || error?.statusCode || 0),
    providerCode: error?.providerCode || error?.code || "MAKE_SIGNUP_FAILED",
  });
}

async function safelyNotifySignupOperations(payload, {
  state,
  detail = "",
  record = null,
  makeAssessment = null,
  providerFailure = null,
  diagnosticOperationId = "",
  reasonCode = "",
  supportDescription = "",
  supportEventKey = "",
  supportBusinessName = "",
} = {}) {
  const eventKey = record?.signupAttemptId || (state === "support_requested" && /^signup_[a-f0-9]{32}$/i.test(supportEventKey) ? supportEventKey : buildMakeSignupEventKey(payload));
  const alertKey = crypto
    .createHash("sha256")
    .update(`${eventKey}:${String(state || "update")}${state === "support_requested" ? `:${crypto.createHash("sha256").update(String(supportDescription).replace(/\s+/g, " ").trim()).digest("hex")}` : ""}${state === "verification_sent" ? `:${record?.smsVerificationMessageSid || ""}:${record?.smsVerificationDeliveryStatus || "pending"}` : ""}`)
    .digest("hex")
    .slice(0, 24);
  const current = record || listSignupDashboardRecords().find((item) => item.signupAttemptId === eventKey) || null;
  if (current?.signupTelegramAlerts?.[alertKey]) {
    return { sent: false, skipped: true, reason: "already_alerted" };
  }

  const signupTargetId = current
    ? hashOperationalTarget(signupOperationalIdentity(current))
    : "";
  const attentionKind = ["provisioning_failed", "customer_followup_failed", "customer_followup_partial"].includes(state)
    ? "signup_failed"
    : state === "review_required" ? "signup_review_required" : "";
  const incidentId = signupTargetId && attentionKind
    ? hashOperationalTarget(`${attentionKind}:signup:${signupTargetId}`)
    : "";
  const adminUrl = incidentId
    ? `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${incidentId}`
    : `${FRONTEND_APP_URL}/#/admin?tab=signups`;
  const savedDiagnosis = state === 'provisioning_failed' ? await readSavedSignupDiagnosis({
    prisma, listSignups: listSignupDashboardRecords, record: current, operationId: diagnosticOperationId,
    failedStage: sanitizeMakeFailureEnvelope(providerFailure || makeAssessment || { failedStage: current?.makeFailedStage }).failedStage,
  }) : null;
  const alertInput = {
    businessName: payload?.business?.name || payload?.businessProfile?.businessName || current?.businessName || supportBusinessName,
    state,
    source: payload?.source?.app || payload?.source?.channel || current?.signupSource || "website",
    eventKey,
    detail,
    supportDescription,
    reasonCode: reasonCode || current?.phoneProvisioningCode || current?.makeError || "",
    makeFailure: providerFailure || makeAssessment || null,
    payload,
    record: current,
    incidentId,
    adminUrl,
    savedDiagnosis,
  };
  let telegramApproval = null;
  let replyMarkup = null;
  if (TELEGRAM_GUARDED_ACTIONS_ENABLED && state === "review_required" && signupTargetId) {
    try {
      telegramApproval = await createTelegramApproval({
        prismaClient: prisma,
        purpose: "SIGNUP_REVIEW",
        targetType: "signup",
        targetId: signupTargetId,
        context: {
          openUrl: adminUrl,
          signupAttemptId: String(current.signupAttemptId || eventKey).trim(),
        },
        dedupeKey: `signup:${signupTargetId}:review`,
      });
      if (telegramApproval?.status === "PENDING") {
        replyMarkup = buildApprovalKeyboard(telegramApproval, TELEGRAM_ACTION_SIGNING_SECRET);
      }
    } catch (error) {
      console.error("[signup:telegram] approval controls unavailable", {
        attemptHash: eventKey.slice(-10),
        code: String(error?.code || "TELEGRAM_APPROVAL_CREATE_FAILED").slice(0, 80),
      });
    }
  }
  if (!replyMarkup && ['provisioning_failed', 'customer_followup_failed', 'customer_followup_partial'].includes(state) && current) {
    try { replyMarkup = await signupDiagnosticKeyboard(current, alertKey); }
    catch (_) { /* Diagnosis is unavailable; retain the ordinary protected details link. */ }
  }
  const markSignupAlertHandled = (delivery) => {
    if (!current || !(delivery?.sent || delivery?.queued || delivery?.duplicate)) return;
    upsertSignupDashboardRecord({
      ...current,
      signupTelegramAlerts: {
        ...(current.signupTelegramAlerts || {}),
        [alertKey]: new Date().toISOString(),
      },
      signupTelegramAlertError: "",
    });
  };

  if (state === "support_requested") {
    // Persist first. The normal outbox worker delivers/retries after this response,
    // including across a restart; distinct follow-up messages get distinct keys.
    const queued = await queueTelegramAlertSafely({
      text: buildSignupTelegramAlert(alertInput), adminUrl,
      buttonText: "Open customer signup", dedupeKey: `signup:${alertKey}`,
    });
    markSignupAlertHandled(queued);
    return { sent: false, ...queued };
  }

  try {
    const result = await sendSignupTelegramAlert(alertInput, {
      token: TELEGRAM_BOT_TOKEN,
      chatId: TELEGRAM_CHAT_ID,
      replyMarkup,
    });
    if (result?.sent && result.messageId && telegramApproval?.id) {
      await bindTelegramMessage(prisma, telegramApproval.id, result.messageId).catch(() => null);
    }
    markSignupAlertHandled(result);
    if (!result.sent && result.reason !== "already_alerted") {
      const queued = await queueTelegramAlertSafely({
        text: buildSignupTelegramAlert(alertInput),
        adminUrl,
        buttonText: incidentId ? "Open exact incident" : "Open signup dashboard",
        dedupeKey: `signup:${alertKey}`,
        inlineKeyboard: replyMarkup,
      });
      markSignupAlertHandled(queued);
      return { ...result, ...queued };
    }
    return result;
  } catch (error) {
    console.error("[signup:telegram] alert failed", {
      state: String(state || "update"),
      attemptHash: eventKey.slice(-10),
      message: String(error?.message || "Telegram alert failed.").slice(0, 180),
    });
    if (current) {
      upsertSignupDashboardRecord({
        ...current,
        signupTelegramAlertError: "SIGNUP_TELEGRAM_ALERT_FAILED",
      });
    }
    const queued = await queueTelegramAlertSafely({
      text: buildSignupTelegramAlert(alertInput),
      adminUrl,
      buttonText: incidentId ? "Open exact incident" : "Open signup dashboard",
      dedupeKey: `signup:${alertKey}`,
      inlineKeyboard: replyMarkup,
    });
    markSignupAlertHandled(queued);
    return { sent: false, skipped: false, error: "SIGNUP_TELEGRAM_ALERT_FAILED", ...queued };
  }
}

function upsertSignupDashboardFromPayload(payload, extra = {}) {
  const business = payload?.business || {};
  const owner = payload?.owner || {};
  const assistant = payload?.aiAssistant || {};
  const specializations = Array.isArray(payload?.specializations)
    ? payload.specializations.map((value) => String(value || "").trim()).filter(Boolean).slice(0, 12)
    : [];
  return upsertSignupDashboardRecord({
    pricing: payload?.pricing || {},
    ownerName: String(owner.name || extra.ownerName || "").trim(),
    ownerEmail: String(owner.email || extra.ownerEmail || "").trim(),
    ownerPhone: String(owner.phone || extra.ownerPhone || "").trim(),
    businessName: String(business.name || extra.businessName || "").trim(),
    businessPhone: String(business.phone || "").trim(),
    businessAddress: String(business.address || "").trim(),
    businessWebsite: String(business.website || "").trim(),
    businessType: String(assistant.businessType || payload?.businessType || "").trim().slice(0, 120),
    serviceArea: String(assistant.serviceArea || payload?.serviceArea || "").trim().slice(0, 160),
    serviceSummary: String(business.services || payload?.services || "").trim().slice(0, 400),
    specializations,
    signupSource: String(payload?.source?.app || payload?.source?.channel || extra.signupSource || "website").trim().slice(0, 80),
    country: payload?.source?.country || "",
    signupAttemptId: buildMakeSignupEventKey(payload),
    lastAttemptAt: payload?.submittedAt || extra.lastAttemptAt || new Date().toISOString(),
    signedUpAt: payload?.submittedAt || extra.signedUpAt || new Date().toISOString(),
    emailVerified: Boolean(payload?.verification?.emailVerified),
    smsVerified: Boolean(payload?.verification?.smsVerified),
    status: extra.status || "signup_received",
    reviewRequired: Boolean(extra.reviewRequired || payload?.security?.reviewRequired),
    reviewReasons: extra.reviewReasons || payload?.security?.reviewReasons || [],
    ...extra,
  });
}

function buildSignupStatusResponse(registration) {
  if (!registration?.access?.id || !registration?.access?.token) return null;
  return {
    id: registration.access.id,
    token: registration.access.token,
    pollUrl: `/api/signup/status/${encodeURIComponent(registration.access.id)}`,
    state: registration.public?.state || "processing",
  };
}

async function registerSignupAttempt(payload, extra = {}) {
  if (!signupAttempts) {
    if (process.env.NODE_ENV === "production") {
      const error = new Error("Signup status tracking is not configured.");
      error.statusCode = 503;
      error.code = "SIGNUP_STATUS_NOT_CONFIGURED";
      throw error;
    }
    return null;
  }
  const business = payload?.business || payload?.businessProfile || {};
  const owner = payload?.owner || payload?.setupDetails || {};
  return signupAttempts.register({
    eventKey: buildMakeSignupEventKey(payload),
    payload,
    businessName: business.name || business.businessName,
    ownerEmail: owner.email || owner.ownerEmail,
    ownerPhone: owner.phone || owner.ownerPhone,
    status: extra.status || "signup_received",
    stage: extra.stage || "received",
    reviewRequired: Boolean(extra.reviewRequired || payload?.security?.reviewRequired),
    reviewReasons: extra.reviewReasons || payload?.security?.reviewReasons || [],
  });
}

async function updateSignupAttempt(payload, data = {}) {
  if (!signupAttempts || !payload) return null;
  try {
    return await signupAttempts.updateIfPresent(buildMakeSignupEventKey(payload), data);
  } catch (error) {
    console.error("[signup:status] durable status update failed", {
      code: String(error?.code || "SIGNUP_STATUS_UPDATE_FAILED").slice(0, 80),
      attemptHash: buildMakeSignupEventKey(payload).slice(-10),
    });
    return null;
  }
}

async function prepareForwardingSetupForProvisionedSignup(payload, signupRecord, assignedPhone) {
  const business = await resolveBusinessForSignup({ signup: signupRecord, db: prisma });
  const setup = await initializeForwardingSetup({
    prismaClient: prisma,
    signupId: signupRecord.signupAttemptId || buildMakeSignupEventKey(payload),
    ownerEmail: signupRecord.ownerEmail || payload?.owner?.email,
    businessId: business?.id || null,
    existingBusinessNumber: signupRecord.businessPhone || payload?.business?.phone || signupRecord.ownerPhone || payload?.owner?.phone,
    carrier: payload?.callForwarding?.carrier || payload?.aiAssistant?.carrier || "NOT_SURE",
    lineType: payload?.callForwarding?.lineType || payload?.aiAssistant?.lineType || "NOT_SURE",
    assignedMyAiPaNumber: assignedPhone,
    vapiPhoneNumberId: signupRecord.vapiPhoneNumberId,
  });
  const shortLink = await issueShortSetupToken({ prismaClient: prisma, setup });
  const token = shortLink.token;
  const setupUrl = `${FRONTEND_APP_URL}/#/f/${encodeURIComponent(token)}`;
  await recordForwardingEvent(prisma, setup.id, "forwarding_setup_link_created", {}, `${setup.id}:link:${setup.forwardingSetupVersion}`);
  upsertSignupDashboardRecord({
    ...(signupRecord.signupAttemptId ? latestCompletionSignup(signupRecord.signupAttemptId) : signupRecord),
    forwardingSetupId: setup.id,
    forwardingStatus: String(setup.status || "").toLowerCase(),
    forwardingCarrier: String(setup.carrier || "").toLowerCase(),
    forwardingLineType: String(setup.lineType || "").toLowerCase(),
  });
  return { setup, token, setupUrl };
}

async function recordForwardingSetupSmsDelivery(forwardingSetup, completionDelivery) {
  if (!forwardingSetup?.setup || !completionDelivery?.channels?.includes("sms")) return;
  await recordForwardingEvent(
    prisma,
    forwardingSetup.setup.id,
    "forwarding_setup_sms_sent",
    {},
    `${forwardingSetup.setup.id}:sms:${forwardingSetup.setup.forwardingSetupVersion}`
  );
}

function latestCompletionSignup(attemptId) {
  const matches=listSignupDashboardRecords().filter(s=>s.signupAttemptId===attemptId&&!isClosedSignup(s));
  if(!attemptId||matches.length!==1)throw signupRecoveryError('The exact active signup is required for completion.', 'COMPLETION_SIGNUP_AMBIGUOUS');
  return matches[0];
}
function signupDeliveryGatePassed(signup) {
  return isContactVerified(signup)&&enforceAgentTestReadyStatus({...signup,status:'setup_ready'}).status==='setup_ready';
}
function completionReceiptProofOptions(signup) {
  const env=getVapiVoiceSignupSmsEnvironment();
  return {signup,frontendUrl:FRONTEND_APP_URL,expectedSender:env.TWILIO_FROM_NUMBER||env.OWNER_SMS_FROM,
    fetchReceipt:sid=>fetchSmsReceiptViaTwilio({sid,env}),
    resolveLink:async token=>{
      const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
      const link=await prisma.callForwardingSetupLink.findUnique({where:{tokenHash},include:{setup:true}});
      return link&&link.expiresAt>new Date()?link.setup:null;
    },
  };
}
async function deliverAndRecordSignupCompletion(options) {
  const signup=latestCompletionSignup(options.signupAttemptId);
  if(!signupDeliveryGatePassed(signup))return {status:'pending',skipped:true,reason:'agent_test_pending',channels:[],errors:[]};
  if(normalizePhoneForMatch(options.assignedPhone)!==normalizePhoneForMatch(signup.twilioPhoneNumber)||normalizePhoneForMatch(options.ownerPhone)!==normalizePhoneForMatch(signup.ownerPhone))throw signupRecoveryError('Completion target does not match the exact signup.', 'COMPLETION_TARGET_CHANGED');
  const stored=await findStoredCompletionReceipt({prisma,signup});
  const delivery=stored ? reconciledCompletionDelivery(signup,
    await verifyDeliveredCompletionReceipt({stored,...completionReceiptProofOptions(signup),requireDelivered:false})) : await deliverSignupCompletion({...options,
    dispatchIdentity:signup.businessId||signup.signupAttemptId,
    ownerPhone:signup.ownerPhone,ownerEmail:signup.ownerEmail,ownerName:signup.ownerName,businessName:signup.businessName,assignedPhone:signup.twilioPhoneNumber,
    priorStatus:signup.setupFollowupStatus,priorChannels:signup.setupFollowupChannels,priorErrors:signup.setupFollowupErrors,
    reconcileSms:stored=>verifyDeliveredCompletionReceipt({stored,...completionReceiptProofOptions(signup)}),
    sendEmail:request=>dispatchCompletionEmail({prisma,signup,request,sendEmail:options.sendEmail}),
  });
  const latest=latestCompletionSignup(options.signupAttemptId);
  upsertSignupDashboardRecord({...latest,...completionRecordFields(delivery)});
  return delivery;
}

function getUnixMs(value) {
  const n = Number(value || 0);
  return n ? n * 1000 : null;
}

function getSubscriptionPeriodEndMs(subscription) {
  return getUnixMs(subscription?.trial_end) || getUnixMs(subscription?.current_period_end) || null;
}

function upsertSignupDashboardFromCheckoutSession(session, extra = {}) {
  const metadata = session?.metadata || {};
  const details = session?.customer_details || {};
  return upsertSignupDashboardRecord({
    signupAttemptId: String(extra.signupAttemptId || metadata.signupAttemptId || "").trim(),
    checkoutSessionId: session?.id || "",
    subscriptionId: typeof session?.subscription === "string" ? session.subscription : session?.subscription?.id || "",
    customerId: typeof session?.customer === "string" ? session.customer : session?.customer?.id || "",
    ownerEmail: String(details.email || session?.customer_email || metadata.ownerEmail || extra.ownerEmail || "").trim(),
    ownerName: String(details.name || metadata.ownerName || extra.ownerName || "").trim(),
    ownerPhone: String(metadata.ownerPhone || extra.ownerPhone || "").trim(),
    businessName: String(metadata.businessName || extra.businessName || "").trim(),
    checkoutStatus: session?.status || "",
    paymentStatus: session?.payment_status || "",
    checkoutCreatedAt: session?.created ? new Date(Number(session.created) * 1000).toISOString() : new Date().toISOString(),
    status: extra.status || (session?.payment_status === "paid" ? "subscription_started" : "checkout_started"),
    ...extra,
  });
}

function upsertSignupDashboardFromSubscription(subscription, extra = {}) {
  const metadata = subscription?.metadata || {};
  const calendarFields = subscriptionPolicyFields(subscription);
  const trustedExtra = {...extra};
  delete trustedExtra.trialCalendarPolicy;
  const periodStartMs = getUnixMs(subscription?.trial_start) || getUnixMs(subscription?.current_period_start);
  const periodEndMs = getSubscriptionPeriodEndMs(subscription);
  return upsertSignupDashboardRecord({
    signupAttemptId: String(extra.signupAttemptId || metadata.signupAttemptId || "").trim(),
    subscriptionId: subscription?.id || "",
    customerId: typeof subscription?.customer === "string" ? subscription.customer : subscription?.customer?.id || "",
    ownerEmail: String(extra.ownerEmail || metadata.ownerEmail || metadata.email || subscription?.customer_email || "").trim(),
    ownerName: String(extra.ownerName || metadata.ownerName || "").trim(),
    ownerPhone: String(extra.ownerPhone || metadata.ownerPhone || "").trim(),
    businessName: String(extra.businessName || metadata.businessName || "").trim(),
    subscriptionStatus: subscription?.status || "",
    paymentMethodReady: hasPaymentMethod(subscription),
    ...(extra.paymentMethodAddedAt ? { paymentMethodAddedAt: extra.paymentMethodAddedAt } : {}),
    trialStartAt: getUnixMs(subscription?.trial_start),
    trialEndAt: getUnixMs(subscription?.trial_end),
    currentPeriodStartAt: getUnixMs(subscription?.current_period_start),
    currentPeriodEndAt: getUnixMs(subscription?.current_period_end),
    periodStartAt: periodStartMs,
    periodEndAt: periodEndMs,
    cancelAt: getUnixMs(subscription?.cancel_at),
    canceledAt: getUnixMs(subscription?.canceled_at),
    cancelAtPeriodEnd: Boolean(subscription?.cancel_at_period_end),
    status: extra.status || (subscription?.status ? `subscription_${subscription.status}` : "subscription_updated"),
    ...trustedExtra,
    // Only the trusted subscription response/event supplies policy proof.
    ...calendarFields,
  });
}

function getSignupExpiryStatus(record) {
  const now = Date.now();
  const start = Number(record.trialStartAt || record.currentPeriodStartAt || record.periodStartAt || 0);
  const end = Number(record.trialEndAt || record.currentPeriodEndAt || record.periodEndAt || 0);

  if (!end) {
    return { color: "unknown", label: "No end date", daysRemaining: null, percentUsed: null };
  }

  const daysRemaining = Math.ceil((end - now) / (24 * 60 * 60 * 1000));
  if (end <= now) {
    return { color: "red", label: "Expired", daysRemaining, percentUsed: 100 };
  }

  const effectiveStart = start && start < end ? start : Number(new Date(record.signedUpAt || record.createdAt || now).getTime());
  const duration = Math.max(1, end - effectiveStart);
  const percentUsed = Math.max(0, Math.min(100, Math.round(((now - effectiveStart) / duration) * 100)));
  const closeWindowMs = Math.max(2 * 24 * 60 * 60 * 1000, duration * 0.2);

  if (end - now <= closeWindowMs || percentUsed >= 80) {
    return { color: "red", label: "Close to end", daysRemaining, percentUsed };
  }
  if (percentUsed >= 50) {
    return { color: "yellow", label: "Past halfway", daysRemaining, percentUsed };
  }
  return { color: "green", label: "Before halfway", daysRemaining, percentUsed };
}

function stripeUnixIso(value) {
  const ms = getUnixMs(value);
  return ms ? new Date(ms).toISOString() : null;
}

function getStripeCustomerId(subscription) {
  return typeof subscription?.customer === "string" ? subscription.customer : subscription?.customer?.id || "";
}

function getStripeCustomer(subscription) {
  return subscription?.customer && typeof subscription.customer === "object" ? subscription.customer : {};
}

function getStripePrice(subscription) {
  return subscription?.items?.data?.[0]?.price || {};
}

function getStripePriceAmount(price) {
  const decimal = Number(price?.unit_amount_decimal);
  if (Number.isFinite(decimal) && decimal > 0) return decimal;
  const amount = Number(price?.unit_amount);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function summarizeStripeSubscriptionForAdmin(subscription) {
  const metadata = subscription?.metadata || {};
  const customer = getStripeCustomer(subscription);
  const customerMetadata = customer?.metadata || {};
  const price = getStripePrice(subscription);
  const amountCents = getStripePriceAmount(price);
  const trialStartAt = getUnixMs(subscription?.trial_start);
  const trialEndAt = getUnixMs(subscription?.trial_end);
  const currentPeriodStartAt = getUnixMs(subscription?.current_period_start);
  const currentPeriodEndAt = getUnixMs(subscription?.current_period_end);
  const dashboardMode = STRIPE_SECRET_KEY.startsWith("sk_test_") ? "test/" : "";

  return {
    subscriptionId: subscription?.id || "",
    customerId: getStripeCustomerId(subscription),
    customerEmail: String(customer?.email || metadata.ownerEmail || metadata.email || "").trim(),
    customerName: String(customer?.name || metadata.ownerName || "").trim(),
    businessName: String(metadata.businessName || metadata.company || customerMetadata.businessName || customer?.description || "").trim(),
    status: subscription?.status || "",
    trialStartAt: stripeUnixIso(subscription?.trial_start),
    trialEndAt: stripeUnixIso(subscription?.trial_end),
    currentPeriodEndAt: stripeUnixIso(subscription?.current_period_end),
    cancelAt: stripeUnixIso(subscription?.cancel_at),
    canceledAt: stripeUnixIso(subscription?.canceled_at),
    cancelAtPeriodEnd: Boolean(subscription?.cancel_at_period_end),
    createdAt: stripeUnixIso(subscription?.created),
    priceId: price?.id || "",
    priceAmount: amountCents,
    priceCurrency: String(price?.currency || "").toUpperCase(),
    priceInterval: price?.recurring?.interval || "",
    dashboardUrl: subscription?.id ? `https://dashboard.stripe.com/${dashboardMode}subscriptions/${subscription.id}` : "",
    expiry: getSignupExpiryStatus({
      trialStartAt,
      trialEndAt,
      currentPeriodStartAt,
      currentPeriodEndAt,
      createdAt: stripeUnixIso(subscription?.created),
      subscriptionStatus: subscription?.status || "",
    }),
  };
}

async function getStripeTrialsDashboard() {
  if (!stripe) {
    return {
      configured: false,
      fetchedAt: new Date().toISOString(),
      account: null,
      totals: {
        subscriptionsAllStatuses: 0,
        statusCounts: {},
        activeTrialCount: 0,
        trialRelatedCount: 0,
        endingSoonWithin3DaysCount: 0,
        recentlyEndedTrialCountLast30Days: 0,
      },
      activeTrials: [],
      recentlyEndedTrialsLast30Days: [],
      warnings: ["STRIPE_SECRET_KEY is not configured on the backend."],
    };
  }

  const warnings = [];
  let account = null;
  try {
    const stripeAccount = await stripe.accounts.retrieve();
    account = {
      id: stripeAccount.id,
      country: stripeAccount.country || "",
      chargesEnabled: Boolean(stripeAccount.charges_enabled),
      payoutsEnabled: Boolean(stripeAccount.payouts_enabled),
    };
    if (!stripeAccount.payouts_enabled) warnings.push("Stripe payouts are not enabled yet.");
  } catch (error) {
    warnings.push(`Stripe account read failed: ${error?.message || "Unknown Stripe error"}`);
  }

  const subscriptions = [];
  try {
    for await (const subscription of stripe.subscriptions.list({
      status: "all",
      limit: 100,
      expand: ["data.customer", "data.items.data.price"],
    })) {
      subscriptions.push(subscription);
      if (subscriptions.length >= STRIPE_ADMIN_SUBSCRIPTION_LIMIT) break;
    }
  } catch (error) {
    return {
      configured: true,
      fetchedAt: new Date().toISOString(),
      account,
      totals: {
        subscriptionsAllStatuses: 0,
        statusCounts: {},
        activeTrialCount: 0,
        trialRelatedCount: 0,
        endingSoonWithin3DaysCount: 0,
        recentlyEndedTrialCountLast30Days: 0,
      },
      activeTrials: [],
      recentlyEndedTrialsLast30Days: [],
      warnings: [`Stripe subscription read failed: ${error?.message || "Unknown Stripe error"}`],
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const activeTrials = subscriptions.filter((subscription) => subscription.status === "trialing" && (!subscription.trial_end || subscription.trial_end > nowSec));
  const trialRelated = subscriptions.filter((subscription) => subscription.trial_start || subscription.trial_end || subscription.status === "trialing");
  const recentlyEndedTrials = trialRelated.filter((subscription) => subscription.trial_end && subscription.trial_end <= nowSec && subscription.trial_end >= nowSec - 30 * 24 * 60 * 60);
  const endingSoon = activeTrials.filter((subscription) => subscription.trial_end && subscription.trial_end <= nowSec + 3 * 24 * 60 * 60);
  const statusCounts = subscriptions.reduce((acc, subscription) => {
    const status = subscription.status || "unknown";
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, {});

  return {
    configured: true,
    fetchedAt: new Date().toISOString(),
    mode: STRIPE_SECRET_KEY.startsWith("sk_live_") ? "live" : STRIPE_SECRET_KEY.startsWith("sk_test_") ? "test" : "unknown",
    account,
    totals: {
      subscriptionsAllStatuses: subscriptions.length,
      statusCounts,
      activeTrialCount: activeTrials.length,
      trialRelatedCount: trialRelated.length,
      endingSoonWithin3DaysCount: endingSoon.length,
      recentlyEndedTrialCountLast30Days: recentlyEndedTrials.length,
      resultLimit: STRIPE_ADMIN_SUBSCRIPTION_LIMIT,
      resultLimitReached: subscriptions.length >= STRIPE_ADMIN_SUBSCRIPTION_LIMIT,
    },
    activeTrials: activeTrials
      .sort((a, b) => (a.trial_end || Number.MAX_SAFE_INTEGER) - (b.trial_end || Number.MAX_SAFE_INTEGER))
      .map(summarizeStripeSubscriptionForAdmin),
    recentlyEndedTrialsLast30Days: recentlyEndedTrials
      .sort((a, b) => (b.trial_end || 0) - (a.trial_end || 0))
      .slice(0, 20)
      .map(summarizeStripeSubscriptionForAdmin),
    warnings,
  };
}

function mergeSignupDashboardWithTrialReminders(dashboardStore = {}, reminderStore = {}) {
  const { store: combinedStore, findKey } = createSignupReminderLookup(dashboardStore);

  // Reading the dashboard must not mutate signup state. Previously this loop
  // called upsertSignupDashboardRecord(), which rewrote updatedAt on every
  // health check and replaced the real provisioning state with a reminder
  // status. Merge reminder metadata in memory and preserve the signup status.
  for (const reminder of Object.values(reminderStore)) {
    if (!reminder?.subscriptionId) continue;
    const existingKey = findKey(reminder);
    // Orphan/ambiguous billing reminders must not manufacture an incomplete
    // customer signup or overwrite another subscription belonging to its owner.
    if (!existingKey) continue;
    const existing = combinedStore[existingKey] || {};
    const legacyReminderStatus = String(existing.status || "") === "trial_reminder_scheduled";
    const restoredStatus = legacyReminderStatus
      ? existing.makeError
        ? "setup_error"
        : existing.vapiAssistantId && existing.twilioPhoneNumber
          ? "setup_ready"
          : existing.makeStatus
            ? "setup_started"
            : "subscription_trialing"
      : existing.status || (reminder.status === "cancelled" ? "subscription_cancelled" : "subscription_trialing");
    combinedStore[existingKey] = compactObject({
      ...existing,
      subscriptionId: reminder.subscriptionId,
      customerId: reminder.customerId || existing.customerId || "",
      ownerEmail: reminder.ownerEmail || existing.ownerEmail || "",
      ownerName: reminder.ownerName || existing.ownerName || "",
      businessName: reminder.businessName || existing.businessName || "",
      trialStartAt: reminder.trialStartAt || existing.trialStartAt || null,
      trialEndAt: reminder.trialEndAt || existing.trialEndAt || null,
      periodStartAt: reminder.trialStartAt || existing.periodStartAt || null,
      periodEndAt: reminder.trialEndAt || existing.periodEndAt || null,
      trialReminderStatus: reminder.status || "",
      trialReminderDueAt: reminder.dueAt || null,
      trialReminderSentAt: reminder.sentAt || null,
      status: reminder.status === "cancelled" ? "subscription_cancelled" : restoredStatus,
      updatedAt: existing.updatedAt || existing.signedUpAt || existing.createdAt || reminder.createdAt || reminder.dueAt,
    });
  }

  return combinedStore;
}

function listSignupDashboardRecords() {
  const combinedStore = mergeSignupDashboardWithTrialReminders(
    readSignupDashboardStore(),
    readTrialReminderStore()
  );

  return Object.values(combinedStore)
    .filter(Boolean)
    .map((record) => ({
      ...enforceAgentTestReadyStatus(record),
      expiry: getSignupExpiryStatus(record),
    }))
    .sort((a, b) => Number(new Date(b.lastAttemptAt || b.updatedAt || b.signedUpAt || b.createdAt || 0)) - Number(new Date(a.lastAttemptAt || a.updatedAt || a.signedUpAt || a.createdAt || 0)));
}

function findPendingSignupForDashboardRecord(signup, pendingStore = {}) {
  const ownerEmail = String(signup?.ownerEmail || "").trim().toLowerCase();
  const businessName = String(signup?.businessName || "").trim().toLowerCase();
  const attemptId = String(signup?.signupAttemptId || "").trim();
  const entries = Object.entries(pendingStore)
    .filter(([, pending]) => pending?.payload)
    .sort((left, right) => Number(right[1]?.verifiedAt || right[1]?.createdAt || 0) - Number(left[1]?.verifiedAt || left[1]?.createdAt || 0));
  const exactAttempt = attemptId
    ? entries.find(([, pending]) => buildMakeSignupEventKey(pending.payload) === attemptId)
    : null;
  // Once an attempt has a server-owned identity, recovery must fail closed if
  // that exact pending payload is unavailable. Falling back to contact fields
  // can attach an older signup belonging to the same owner.
  if (attemptId) return exactAttempt || null;
  return entries.find(([, pending]) => {
    const pendingEmail = String(pending?.ownerEmail || pending?.payload?.owner?.email || "").trim().toLowerCase();
    const pendingBusiness = String(pending?.businessName || pending?.payload?.business?.name || "").trim().toLowerCase();
    if (ownerEmail && pendingEmail) {
      return ownerEmail === pendingEmail && (!businessName || !pendingBusiness || businessName === pendingBusiness);
    }
    return Boolean(businessName && pendingBusiness && businessName === pendingBusiness);
  }) || null;
}

function consumePendingSignupProvisioningAttempts(pendingStore, completedPayload) {
  const store = pendingStore && typeof pendingStore === "object" ? pendingStore : {};
  const signingSecret = getProvisioningSigningSecret();
  if (!signingSecret) return { store, consumed: 0 };
  const completed = normalizeSignupProvisioningPayload(completedPayload, {
    signingSecret,
    defaultRegion: process.env.TWILIO_DEFAULT_CANADIAN_REGION || "ON",
  });
  const identity = completed.provisioning.idempotencyKey;
  let consumed = 0;
  for (const [tokenHash, pending] of Object.entries(store)) {
    if (!pending?.payload) continue;
    try {
      const candidate = normalizeSignupProvisioningPayload(pending.payload, {
        signingSecret,
        defaultRegion: process.env.TWILIO_DEFAULT_CANADIAN_REGION || "ON",
      });
      if (candidate.provisioning.idempotencyKey === identity) {
        delete store[tokenHash];
        consumed += 1;
      }
    } catch (_error) {
      // Leave unrelated malformed records intact; they require separate review.
    }
  }
  return { store, consumed };
}

function findSignupByOperationalTarget(targetId, signups = listSignupDashboardRecords(), expectedSignupAttemptId = "") {
  const expected = String(targetId || "").trim().toLowerCase();
  const expectedAttempt = String(expectedSignupAttemptId || "").trim().toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(expected)) return null;
  return signups.find((record) => {
    if (isClosedSignup(record)) return false;
    const recordAttempt = String(record?.signupAttemptId || "").trim().toLowerCase();
    return hashOperationalTarget(signupOperationalIdentity(record)) === expected
      && (!expectedAttempt || recordAttempt === expectedAttempt);
  }) || null;
}

const SUPERSEDED_SIGNUP_STATUS = "superseded_duplicate";
const SUPERSEDED_SIGNUP_REASON = "DUPLICATE_SIGNUP_ATTEMPT";

function isSupersededSignupDuplicate(signup = {}) {
  return String(signup.status || "").trim().toLowerCase() === SUPERSEDED_SIGNUP_STATUS;
}

function isSignupSupersessionCandidate(signup = {}) {
  const status = String(signup.status || "").trim().toLowerCase();
  return /(error|failed|review_required|manual_review_reopened|provisioning_(pending|unknown))/i.test(status);
}

function getSignupIdentityPhones(signup = {}) {
  return new Set([
    normalizePhoneForMatch(signup.ownerPhone),
    normalizePhoneForMatch(signup.businessPhone),
  ].filter(Boolean));
}

function signupHasProvisioningOrBillingResources(signup = {}) {
  const billingState = String(
    signup.subscriptionStatus || signup.paymentStatus || signup.checkoutStatus || ""
  ).trim().toLowerCase();
  return Boolean(
    signup.twilioPhoneNumber
      || signup.vapiAssistantId
      || signup.vapiPhoneNumberId
      || signup.subscriptionId
      || signup.stripeSubscriptionId
      || signup.customerId
      || signup.stripeCustomerId
      || signup.checkoutSessionId
      || ["active", "trialing", "paid", "complete", "completed"].includes(billingState)
  );
}

function validateSignupSupersession({ duplicateSignup = {}, canonicalSignup = {} } = {}) {
  if (isSupersededSignupDuplicate(canonicalSignup)) {
    const error = new Error("The canonical signup cannot itself be a superseded duplicate.");
    error.statusCode = 409;
    error.code = "CANONICAL_SIGNUP_SUPERSEDED";
    throw error;
  }
  if (!isSignupSupersessionCandidate(duplicateSignup)) {
    const error = new Error("Only a failed or review-held signup can be superseded.");
    error.statusCode = 409;
    error.code = "SIGNUP_NOT_SUPERSEDABLE";
    throw error;
  }
  if (signupHasProvisioningOrBillingResources(duplicateSignup)) {
    const error = new Error("This signup already has a provisioning or billing resource and cannot be superseded automatically.");
    error.statusCode = 409;
    error.code = "SIGNUP_RESOURCES_REQUIRE_REVIEW";
    throw error;
  }

  const duplicatePhones = getSignupIdentityPhones(duplicateSignup);
  const canonicalPhones = getSignupIdentityPhones(canonicalSignup);
  const sharedPhone = [...duplicatePhones].some((phone) => canonicalPhones.has(phone));
  const duplicateBusiness = normalizeForKey(duplicateSignup.businessName);
  const canonicalBusiness = normalizeForKey(canonicalSignup.businessName);
  if (!sharedPhone || !duplicateBusiness || duplicateBusiness !== canonicalBusiness) {
    const error = new Error("The two signup records do not share the same verified phone and business identity.");
    error.statusCode = 409;
    error.code = "SIGNUP_DUPLICATE_IDENTITY_MISMATCH";
    throw error;
  }
  return { sharedPhone: true, sameBusiness: true };
}

function disablePendingSignupAttemptsForRecord(signup = {}, pendingStore = {}) {
  const store = pendingStore && typeof pendingStore === "object" ? pendingStore : {};
  const attemptId = String(signup.signupAttemptId || "").trim();
  const ownerEmail = String(signup.ownerEmail || "").trim().toLowerCase();
  const businessName = normalizeForKey(signup.businessName);
  const matches = Object.entries(store).filter(([, pending]) => {
    if (!pending?.payload) return false;
    if (attemptId && buildMakeSignupEventKey(pending.payload) === attemptId) return true;
    if (attemptId) return false;
    const pendingEmail = String(pending.ownerEmail || pending.payload?.owner?.email || "").trim().toLowerCase();
    const pendingBusiness = normalizeForKey(pending.businessName || pending.payload?.business?.name);
    return Boolean(ownerEmail && businessName && pendingEmail === ownerEmail && pendingBusiness === businessName);
  });
  if (matches.some(([, pending]) => pending.claimedAt)) {
    const error = new Error("This signup attempt is currently processing and cannot be superseded yet.");
    error.statusCode = 409;
    error.code = "SIGNUP_ATTEMPT_BUSY";
    throw error;
  }
  for (const [tokenHash] of matches) delete store[tokenHash];
  return { store, disabled: matches.length };
}

function buildSupersededSignupRecord({
  signup = {},
  canonicalTargetId,
  pendingAttemptsDisabled = 0,
  reconciliation = null,
  now = new Date(),
} = {}) {
  const supersededAt = new Date(now).toISOString();
  return {
    ...signup,
    previousStatus: signup.status || "unknown",
    status: SUPERSEDED_SIGNUP_STATUS,
    reviewRequired: false,
    makeError: "",
    smsRoutingStatus: "not_applicable",
    smsRoutingError: "",
    phoneProvisioningStatus: "superseded",
    phoneProvisioningCode: "DUPLICATE_SIGNUP_SUPERSEDED",
    supersededAt,
    supersededByTargetId: canonicalTargetId,
    supersededReasonCode: SUPERSEDED_SIGNUP_REASON,
    supersessionAudit: {
      action: "duplicate_signup_superseded",
      actor: "monitor_api",
      at: supersededAt,
      canonicalTargetId,
      reasonCode: SUPERSEDED_SIGNUP_REASON,
      pendingAttemptsDisabled: Math.max(0, Number(pendingAttemptsDisabled) || 0),
      resourcesProvisioned: false,
      resourcesReconciled: reconciliation?.complete === true,
      reconciliation: reconciliation?.complete === true ? {
        durableProvisioning: reconciliation.durableProvisioning,
        twilioResources: reconciliation.twilioResources,
        vapiResources: reconciliation.vapiResources,
        stripeResources: reconciliation.stripeResources,
      } : undefined,
    },
  };
}

function buildSafeSignupSupersessionResult({
  targetId,
  canonicalTargetId,
  pendingAttemptsDisabled = 0,
  duplicate = false,
  resourcesReconciled = false,
} = {}) {
  return {
    ok: true,
    action: "duplicate_signup_superseded",
    duplicate: Boolean(duplicate),
    targetId,
    canonicalTargetId,
    status: SUPERSEDED_SIGNUP_STATUS,
    pendingAttemptsDisabled: Math.max(0, Number(pendingAttemptsDisabled) || 0),
    resourcesProvisioned: false,
    resourcesReconciled: Boolean(resourcesReconciled),
  };
}

async function loadStripeSignupResourcesForSupersession({ ownerEmail } = {}) {
  if (!stripe) {
    const error = new Error("Stripe billing-resource reconciliation is unavailable.");
    error.statusCode = 503;
    error.code = "STRIPE_NOT_CONFIGURED";
    error.provider = "stripe";
    throw error;
  }
  const expectedEmail = String(ownerEmail || "").trim().toLowerCase();
  if (!expectedEmail || !isValidEmailAddress(expectedEmail)) {
    const error = new Error("A valid signup email is required for Stripe reconciliation.");
    error.statusCode = 409;
    error.code = "SIGNUP_SUPERSESSION_IDENTITY_INCOMPLETE";
    throw error;
  }

  let customerCount = 0;
  for await (const customer of stripe.customers.list({ email: expectedEmail, limit: 100 })) {
    if (String(customer?.email || "").trim().toLowerCase() === expectedEmail) customerCount += 1;
  }
  const pendingStripeStore = prunePendingStripeSignupStore(readPendingStripeSignupStore());
  const checkoutSessionCount = Object.values(pendingStripeStore).filter((entry) => {
    const email = String(
      entry?.summary?.ownerEmail
        || entry?.payload?.owner?.email
        || entry?.payload?.setupDetails?.ownerEmail
        || ""
    ).trim().toLowerCase();
    return email === expectedEmail;
  }).length;
  return {
    hasResources: customerCount > 0 || checkoutSessionCount > 0,
    customerCount,
    checkoutSessionCount,
  };
}

async function supersedeSignupByOperationalTargets(targetId, canonicalTargetId) {
  const signups = listSignupDashboardRecords();
  const duplicateSignup = findSignupByOperationalTarget(targetId, signups);
  const canonicalSignup = findSignupByOperationalTarget(canonicalTargetId, signups);
  if (!duplicateSignup || !canonicalSignup) {
    const error = new Error("One or both signup records were not found.");
    error.statusCode = 404;
    error.code = "SIGNUP_SUPERSESSION_TARGET_NOT_FOUND";
    throw error;
  }
  if (targetId === canonicalTargetId) {
    const error = new Error("The duplicate and canonical signup must be different records.");
    error.statusCode = 400;
    error.code = "SIGNUP_SUPERSESSION_SAME_TARGET";
    throw error;
  }
  if (isSupersededSignupDuplicate(duplicateSignup)) {
    if (duplicateSignup.supersededByTargetId !== canonicalTargetId) {
      const error = new Error("This signup was already superseded by a different canonical record.");
      error.statusCode = 409;
      error.code = "SIGNUP_ALREADY_SUPERSEDED";
      throw error;
    }
    return buildSafeSignupSupersessionResult({
      targetId,
      canonicalTargetId,
      pendingAttemptsDisabled: duplicateSignup.supersessionAudit?.pendingAttemptsDisabled,
      duplicate: true,
      resourcesReconciled: duplicateSignup.supersessionAudit?.resourcesReconciled === true,
    });
  }

  validateSignupSupersession({ duplicateSignup, canonicalSignup });
  const reconciliation = await reconcileSignupSupersessionResources({
    signup: duplicateSignup,
    loadDurableStep: ({ kind, idempotencyKey }) => readProvisioningStep({ prisma, kind, idempotencyKey }),
    loadTwilioNumbers: fetchTwilioIncomingPhoneNumbers,
    loadVapiAssistants: () => fetchVapiCollection("assistant", ["assistants", "agents"]),
    loadVapiPhoneNumbers: () => fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
    loadStripeResources: loadStripeSignupResourcesForSupersession,
  });
  const pendingStore = await readPendingSignupStore();
  const disabled = disablePendingSignupAttemptsForRecord(duplicateSignup, pendingStore);
  if (disabled.disabled) {
    const retained = new Set(Object.keys(disabled.store));
    await Promise.all(Object.keys(pendingStore).filter((key) => !retained.has(key)).map((key) => pendingSignupVerifications.removeHash(key)));
  }
  const updated = buildSupersededSignupRecord({
    signup: duplicateSignup,
    canonicalTargetId,
    pendingAttemptsDisabled: disabled.disabled,
    reconciliation,
  });
  upsertSignupDashboardRecord(updated);
  return buildSafeSignupSupersessionResult({
    targetId,
    canonicalTargetId,
    pendingAttemptsDisabled: disabled.disabled,
    resourcesReconciled: reconciliation.complete,
  });
}

function providerDeleteError(error) {
  const status = Number(error?.statusCode || error?.status || error?.raw?.statusCode || 0);
  const code = String(error?.code || error?.raw?.code || "");
  return status === 404 || code === "resource_missing";
}

async function deleteVapiResourceIfPresent(resourcePath) {
  try {
    await requestVapiResource(resourcePath, { method: "DELETE" });
    return "deleted";
  } catch (error) {
    if (providerDeleteError(error)) return "already_absent";
    throw error;
  }
}

async function releaseTwilioNumberIfPresent(record) {
  const sid = String(record?.sid || "").trim();
  if (!sid) return "already_absent";
  const response = await fetch(
    `${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/IncomingPhoneNumbers/${encodeURIComponent(sid)}.json`,
    {
      method: "DELETE",
      headers: { Authorization: getTwilioAuthHeader(), Accept: "application/json" },
    }
  );
  if (response.ok) return "released";
  if (response.status === 404) return "already_absent";
  const data = parseJsonObject(await response.text());
  throw createProviderHttpError({
    provider: "Twilio",
    operation: "phone-number release",
    status: response.status,
    data,
    fallbackCode: "TWILIO_NUMBER_RELEASE_FAILED",
  });
}

async function cancelStripeSubscriptionIfPresent(subscriptionId) {
  if (!stripe) throw Object.assign(new Error("Stripe is not configured."), { statusCode: 503, code: "STRIPE_NOT_CONFIGURED" });
  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (subscription.status === "canceled") return "already_canceled";
    await stripe.subscriptions.cancel(subscriptionId);
    return "canceled";
  } catch (error) {
    if (providerDeleteError(error)) return "already_absent";
    throw error;
  }
}

async function expireStripeCheckoutIfOpen(sessionId) {
  if (!stripe) throw Object.assign(new Error("Stripe is not configured."), { statusCode: 503, code: "STRIPE_NOT_CONFIGURED" });
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status !== "open") return "already_closed";
    await stripe.checkout.sessions.expire(sessionId);
    return "expired";
  } catch (error) {
    if (providerDeleteError(error)) return "already_absent";
    throw error;
  }
}

async function deleteStripeCustomerIfPresent(customerId) {
  if (!stripe) throw Object.assign(new Error("Stripe is not configured."), { statusCode: 503, code: "STRIPE_NOT_CONFIGURED" });
  try {
    const result = await stripe.customers.del(customerId);
    return result?.deleted ? "deleted" : "already_absent";
  } catch (error) {
    if (providerDeleteError(error)) return "already_absent";
    throw error;
  }
}

async function inspectSignupSetForDecommission({
  targetIds,
  expectedBusinessName,
  requireReplacementPayload = true,
}) {
  const allSignups = listSignupDashboardRecords();
  const targets = targetIds.map((targetId) => findSignupByOperationalTarget(targetId, allSignups));
  if (targets.some((record) => !record)) {
    const error = new Error("One or more decommission targets no longer exist.");
    error.statusCode = 404;
    error.code = "SIGNUP_DECOMMISSION_TARGET_NOT_FOUND";
    throw error;
  }
  signupAssociationFence.assertRemovalAllowed(JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')), targetIds);
  const identity = assertSharedSignupIdentity(targets);
  const targetIdSet = new Set(targetIds);
  const ownerEmails = new Set(identity.ownerEmails);
  const outsideIdentityMatch = allSignups.find((record) => {
    if (targetIdSet.has(hashSignupDecommissionTarget(record))) return false;
    const email = String(record.ownerEmail || "").trim().toLowerCase();
    return ownerEmails.has(email);
  });
  if (outsideIdentityMatch) {
    const error = new Error("Another signup outside the selected set shares an owner email.");
    error.statusCode = 409;
    error.code = "SIGNUP_DECOMMISSION_IDENTITY_SHARED";
    throw error;
  }
  const declared = assertExclusiveResourceOwnership({ targets, allSignups });
  const pendingStore = await readPendingSignupStore();
  let canonicalPending = null;
  let canonicalAttempt = null;
  let canonicalPayload = null;
  let canonicalEmail = "";
  if (requireReplacementPayload) {
    canonicalPending = selectNewestPendingSignup({ pendingStore, identity, expectedBusinessName, allowMissing: true });
    canonicalAttempt = canonicalPending ? null : selectCanonicalSignupAttempt({
      attempts: await prisma.signupAttempt.findMany({
        where: { businessName: { equals: expectedBusinessName, mode: "insensitive" } },
        orderBy: [{ createdAt: "desc" }],
        take: 20,
      }),
      identity,
      expectedBusinessName,
    });
    canonicalPayload = canonicalPending?.[1]?.payload || canonicalAttempt?.payload;
    canonicalEmail = String(canonicalPending?.[1]?.ownerEmail || canonicalAttempt?.ownerEmail || canonicalPayload?.owner?.email || "").trim().toLowerCase();
  } else {
    const newestTarget = targets.find((record) => String(record.businessName || "").trim() === expectedBusinessName) || targets[0];
    canonicalEmail = String(newestTarget?.ownerEmail || identity.ownerEmails[0] || "").trim().toLowerCase();
  }
  if (!canonicalEmail) {
    const error = new Error("The replacement signup does not contain an owner email.");
    error.statusCode = 409;
    error.code = "SIGNUP_DECOMMISSION_CANONICAL_EMAIL_MISSING";
    throw error;
  }
  const outsideCanonicalEmailMatch = allSignups.find((record) => {
    if (targetIdSet.has(hashSignupDecommissionTarget(record))) return false;
    return String(record.ownerEmail || "").trim().toLowerCase() === canonicalEmail;
  });
  if (outsideCanonicalEmailMatch) {
    const error = new Error("Another signup outside the selected set shares the replacement owner email.");
    error.statusCode = 409;
    error.code = "SIGNUP_DECOMMISSION_CANONICAL_EMAIL_SHARED";
    throw error;
  }
  const cleanupEmails = new Set([...ownerEmails, canonicalEmail]);

  const [vapiPhones, vapiAssistants, twilioNumbers] = await Promise.all([
    fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
    fetchVapiCollection("assistant", ["assistants", "agents"]),
    fetchTwilioIncomingPhoneNumbers(),
  ]);
  const vapiPhoneTargets = vapiPhones.filter((record) => {
    const id = String(record?.id || record?.phoneNumberId || "").trim();
    const number = normalizeDecommissionPhone(getVapiPhoneNumber(record));
    return declared.vapiPhoneIds.has(id) || declared.phoneNumbers.has(number);
  });
  const assistantIds = new Set([
    ...declared.vapiAssistantIds,
    ...vapiPhoneTargets.map((record) => getVapiAssistantId(record)).filter(Boolean),
  ]);
  const outsideVapiPhoneUse = vapiPhones.find((record) => {
    const id = String(record?.id || record?.phoneNumberId || "").trim();
    const number = normalizeDecommissionPhone(getVapiPhoneNumber(record));
    const isTarget = declared.vapiPhoneIds.has(id) || declared.phoneNumbers.has(number);
    return !isTarget && assistantIds.has(getVapiAssistantId(record));
  });
  if (outsideVapiPhoneUse) {
    const error = new Error("A selected Vapi assistant is attached to a phone outside the decommission set.");
    error.statusCode = 409;
    error.code = "SIGNUP_DECOMMISSION_VAPI_ASSISTANT_SHARED";
    throw error;
  }
  const vapiAssistantTargets = vapiAssistants.filter((record) => assistantIds.has(String(record?.id || "").trim()));
  const twilioTargets = twilioNumbers.filter((record) => declared.phoneNumbers.has(normalizeDecommissionPhone(record?.phone_number)));

  const stripeCustomers = [];
  if (!stripe) {
    const error = new Error("Stripe billing reconciliation is unavailable.");
    error.statusCode = 503;
    error.code = "STRIPE_NOT_CONFIGURED";
    throw error;
  }
  for (const email of cleanupEmails) {
    for await (const customer of stripe.customers.list({ email, limit: 100 })) {
      if (
        cleanupEmails.has(String(customer?.email || "").trim().toLowerCase())
        && !stripeCustomers.some((existing) => existing.id === customer.id)
      ) stripeCustomers.push(customer);
    }
  }
  for (const customerId of declared.customerIds) {
    if (stripeCustomers.some((customer) => customer.id === customerId)) continue;
    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (customer && !customer.deleted) stripeCustomers.push(customer);
    } catch (error) {
      if (!providerDeleteError(error)) throw error;
    }
  }
  const subscriptionIds = new Set(declared.subscriptionIds);
  const checkoutSessionIds = new Set(declared.checkoutSessionIds);
  for (const customer of stripeCustomers) {
    for await (const subscription of stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 100 })) {
      subscriptionIds.add(subscription.id);
    }
    for await (const session of stripe.checkout.sessions.list({ customer: customer.id, limit: 100 })) {
      checkoutSessionIds.add(session.id);
    }
  }

  return {
    allSignups,
    targets,
    targetIds,
    identity,
    canonicalEmail,
    cleanupEmails,
    pendingStore,
    canonicalTokenHash: canonicalPending?.[0] || "",
    canonicalPayload,
    canonicalSource: canonicalPending ? "pending_verification" : "signup_attempt",
    declared,
    vapiPhoneTargets,
    vapiAssistantTargets,
    twilioTargets,
    stripeCustomers,
    subscriptionIds,
    checkoutSessionIds,
    summary: {
      signupRecords: targets.length,
      vapiPhones: vapiPhoneTargets.length,
      vapiAssistants: vapiAssistantTargets.length,
      twilioNumbers: twilioTargets.length,
      stripeCustomers: stripeCustomers.length,
      stripeSubscriptions: subscriptionIds.size,
      stripeCheckoutSessions: checkoutSessionIds.size,
      replacementPayloads: requireReplacementPayload ? 1 : 0,
    },
  };
}

async function decommissionSignupSetAndRebuild({
  targetIds,
  expectedBusinessName,
  apply = false,
  preserveTwilioNumbers = false,
  cleanupOnly = false,
}) {
  const inspection = await inspectSignupSetForDecommission({
    targetIds,
    expectedBusinessName,
    requireReplacementPayload: !cleanupOnly,
  });
  if (!apply) {
    return {
      ok: true,
      action: "dry_run",
      twilioNumberPolicy: preserveTwilioNumbers ? "preserve" : "release",
      rebuildMode: cleanupOnly ? "fresh_signup" : "stored_payload",
      summary: inspection.summary,
    };
  }

  return signupAssociationFence.withRemovalGuard(
    () => JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')), inspection.targetIds, async () => {
  const billingResults = { subscriptions: [], checkoutSessions: [], customers: [] };
  for (const subscriptionId of inspection.subscriptionIds) {
    billingResults.subscriptions.push(await cancelStripeSubscriptionIfPresent(subscriptionId));
  }
  for (const sessionId of inspection.checkoutSessionIds) {
    billingResults.checkoutSessions.push(await expireStripeCheckoutIfOpen(sessionId));
  }
  for (const customer of inspection.stripeCustomers) {
    billingResults.customers.push(await deleteStripeCustomerIfPresent(customer.id));
  }

  const vapiResults = { phones: [], assistants: [] };
  for (const phone of inspection.vapiPhoneTargets) {
    const id = String(phone?.id || phone?.phoneNumberId || "").trim();
    if (id) vapiResults.phones.push(await deleteVapiResourceIfPresent(`phone-number/${encodeURIComponent(id)}`));
  }
  for (const assistant of inspection.vapiAssistantTargets) {
    const id = String(assistant?.id || "").trim();
    if (id) vapiResults.assistants.push(await deleteVapiResourceIfPresent(`assistant/${encodeURIComponent(id)}`));
  }

  const twilioResults = await applyTwilioDecommissionPolicy({
    targets: inspection.twilioTargets,
    preserve: preserveTwilioNumbers,
    release: releaseTwilioNumberIfPresent,
  });

  const mappingValues = [...new Set([
    ...inspection.vapiPhoneTargets.flatMap((record) => [record?.id, getVapiPhoneNumber(record)]),
    ...inspection.vapiAssistantTargets.map((record) => record?.id),
  ].map((value) => String(value || "").trim()).filter(Boolean))];
  if (mappingValues.length) {
    await prisma.vapiBusinessMapping.deleteMany({ where: { matchValue: { in: mappingValues } } });
  }

  const accountKeys = [...inspection.cleanupEmails].map((email) => buildProvisioningAccountKey(email, inspection.identity.ownerPhone));
  const durableKeys = [...new Set(accountKeys.flatMap((accountKey) => [
    provisioningStateKey("twilio-number", accountKey),
    provisioningStateKey("vapi-assistant", accountKey),
    provisioningStateKey("vapi-import", accountKey),
    contextStoreKey(accountKey),
  ]))];
  await prisma.runtimeStore.deleteMany({ where: { key: { in: durableKeys } } });

  const dashboardRemoval = removeSignupTargetsFromStore(readSignupDashboardStore(), inspection.targetIds);
  writeSignupDashboardStore(dashboardRemoval.store);
  const targetSubscriptionIds = inspection.subscriptionIds;
  const trialStore = readTrialReminderStore();
  for (const [key, reminder] of Object.entries(trialStore)) {
    if (
      targetSubscriptionIds.has(String(reminder?.subscriptionId || key))
      || inspection.cleanupEmails.has(String(reminder?.ownerEmail || "").trim().toLowerCase())
    ) delete trialStore[key];
  }
  writeTrialReminderStore(trialStore);
  const pendingStripeStore = readPendingStripeSignupStore();
  for (const [key, pending] of Object.entries(pendingStripeStore)) {
    const email = String(pending?.summary?.ownerEmail || pending?.payload?.owner?.email || pending?.payload?.setupDetails?.ownerEmail || "").trim().toLowerCase();
    if (inspection.cleanupEmails.has(email) || inspection.checkoutSessionIds.has(key)) delete pendingStripeStore[key];
  }
  writePendingStripeSignupStore(pendingStripeStore);
  await Promise.all(Object.keys(inspection.pendingStore)
    .filter((tokenHash) => tokenHash !== inspection.canonicalTokenHash)
    .filter((tokenHash) => {
      const pending = inspection.pendingStore[tokenHash];
      const email = String(pending?.ownerEmail || pending?.payload?.owner?.email || "").trim().toLowerCase();
      const phone = normalizeDecommissionPhone(pending?.payload?.owner?.phone);
      return inspection.cleanupEmails.has(email) || phone === inspection.identity.ownerPhone;
    })
    .map((tokenHash) => pendingSignupVerifications.removeHash(tokenHash)));

  if (cleanupOnly) {
    if (signupAttempts) {
      for (const target of inspection.targets) {
        if (!target.signupAttemptId) continue;
        await signupAttempts.updateIfPresent(target.signupAttemptId, {
          status: "rejected",
          stage: "closed",
          detail: "Authorized test-account decommission before a fresh signup",
          reviewRequired: false,
          rejectedAt: new Date(),
        });
      }
    }
    return {
      ok: true,
      action: "decommissioned_ready_for_fresh_signup",
      twilioNumberPolicy: preserveTwilioNumbers ? "preserve" : "release",
      rebuildMode: "fresh_signup",
      summary: inspection.summary,
      removedSignupRecords: dashboardRemoval.removed,
      providerResults: {
        billing: billingResults,
        vapi: vapiResults,
        twilio: twilioResults,
      },
    };
  }

  if (inspection.canonicalSource === "signup_attempt") {
    await createPendingSignupVerification({
      payload: inspection.canonicalPayload,
      ownerEmail: inspection.canonicalEmail,
      businessName: expectedBusinessName,
      reviewReasons: ["authorized_account_rebuild"],
      ipHash: hashKey(`authorized-rebuild:${inspection.canonicalEmail}`),
      purpose: "manual_review_recovery",
      ttlMs: 7 * 24 * 60 * 60 * 1000,
    });
  }
  const canonicalPayload = inspection.canonicalPayload;
  const canonicalRecord = upsertSignupDashboardFromPayload(canonicalPayload, {
    status: "manual_review_reopened",
    reviewRequired: true,
    reviewReasons: ["authorized_account_rebuild"],
    emailVerified: true,
    decommissionedPredecessorCount: inspection.targets.length,
    rebuildStartedAt: new Date().toISOString(),
  });
  const canonicalTargetId = hashSignupDecommissionTarget(canonicalRecord);
  const recovery = await recoverSignupByOperationalTarget(canonicalTargetId);
  return {
    ok: true,
    action: "decommissioned_and_rebuilt",
    twilioNumberPolicy: preserveTwilioNumbers ? "preserve" : "release",
    summary: inspection.summary,
    removedSignupRecords: dashboardRemoval.removed,
    providerResults: {
      billing: billingResults,
      vapi: vapiResults,
      twilio: twilioResults,
    },
    recovery,
  };
  });
}

async function inspectFailedSuperdavesRebuildRollback({ targetId, expectedBusinessName }) {
  const allSignups = listSignupDashboardRecords();
  const target = findSignupByOperationalTarget(targetId, allSignups);
  if (!target) {
    const error = new Error("The failed rebuild target no longer exists.");
    error.statusCode = 404;
    error.code = "FAILED_REBUILD_TARGET_NOT_FOUND";
    throw error;
  }
  signupAssociationFence.assertRemovalAllowed(JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')), [targetId]);
  if (String(target.businessName || "").trim() !== expectedBusinessName) {
    const error = new Error("The failed rebuild business name does not match the exact rollback target.");
    error.statusCode = 409;
    error.code = "FAILED_REBUILD_NAME_MISMATCH";
    throw error;
  }
  if (
    String(target.makeError || "") !== "MAKE_SIGNUP_RESPONSE_INCOMPLETE"
    || String(target.setupReadyBlockedReason || "") !== "ASSISTANT_CONTENT_MISMATCH"
  ) {
    const error = new Error("The selected signup is not the known failed Superdaves rebuild.");
    error.statusCode = 409;
    error.code = "FAILED_REBUILD_STATE_MISMATCH";
    throw error;
  }

  const targets = [target];
  const identity = assertSharedSignupIdentity(targets);
  const declared = assertExclusiveResourceOwnership({ targets, allSignups });
  const [vapiPhones, vapiAssistants, twilioNumbers] = await Promise.all([
    fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
    fetchVapiCollection("assistant", ["assistants", "agents"]),
    fetchTwilioIncomingPhoneNumbers(),
  ]);
  const vapiPhoneTargets = vapiPhones.filter((record) => {
    const id = String(record?.id || record?.phoneNumberId || "").trim();
    const number = normalizeDecommissionPhone(getVapiPhoneNumber(record));
    return declared.vapiPhoneIds.has(id) || declared.phoneNumbers.has(number);
  });
  const assistantIds = new Set([
    ...declared.vapiAssistantIds,
    ...vapiPhoneTargets.map((record) => getVapiAssistantId(record)).filter(Boolean),
  ]);
  const sharedAssistant = vapiPhones.find((record) => {
    const id = String(record?.id || record?.phoneNumberId || "").trim();
    const number = normalizeDecommissionPhone(getVapiPhoneNumber(record));
    const isTarget = declared.vapiPhoneIds.has(id) || declared.phoneNumbers.has(number);
    return !isTarget && assistantIds.has(getVapiAssistantId(record));
  });
  if (sharedAssistant) {
    const error = new Error("The failed rebuild assistant is attached to another Vapi phone.");
    error.statusCode = 409;
    error.code = "FAILED_REBUILD_ASSISTANT_SHARED";
    throw error;
  }
  const vapiAssistantTargets = vapiAssistants.filter((record) => assistantIds.has(String(record?.id || "").trim()));
  const twilioTargets = twilioNumbers.filter((record) => declared.phoneNumbers.has(normalizeDecommissionPhone(record?.phone_number)));

  if (!stripe) {
    const error = new Error("Stripe billing reconciliation is unavailable.");
    error.statusCode = 503;
    error.code = "STRIPE_NOT_CONFIGURED";
    throw error;
  }
  const stripeCustomers = [];
  for (const customerId of declared.customerIds) {
    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (customer && !customer.deleted) stripeCustomers.push(customer);
    } catch (error) {
      if (!providerDeleteError(error)) throw error;
    }
  }
  const subscriptionIds = new Set(declared.subscriptionIds);
  const checkoutSessionIds = new Set(declared.checkoutSessionIds);
  for (const customer of stripeCustomers) {
    for await (const subscription of stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 100 })) {
      subscriptionIds.add(subscription.id);
    }
    for await (const session of stripe.checkout.sessions.list({ customer: customer.id, limit: 100 })) {
      checkoutSessionIds.add(session.id);
    }
  }
  const pendingStore = await readPendingSignupStore();
  const pendingSignup = findPendingSignupForDashboardRecord(target, pendingStore);
  return {
    target,
    targetId,
    identity,
    declared,
    pendingSignup,
    vapiPhoneTargets,
    vapiAssistantTargets,
    twilioTargets,
    stripeCustomers,
    subscriptionIds,
    checkoutSessionIds,
    summary: {
      signupRecords: 1,
      vapiPhones: vapiPhoneTargets.length,
      vapiAssistants: vapiAssistantTargets.length,
      twilioNumbers: twilioTargets.length,
      stripeCustomers: stripeCustomers.length,
      stripeSubscriptions: subscriptionIds.size,
      stripeCheckoutSessions: checkoutSessionIds.size,
      pendingPayloads: pendingSignup ? 1 : 0,
    },
  };
}

async function rollbackFailedSuperdavesRebuild({ targetId, expectedBusinessName, apply = false }) {
  const inspection = await inspectFailedSuperdavesRebuildRollback({ targetId, expectedBusinessName });
  if (!apply) return { ok: true, action: "dry_run", summary: inspection.summary };

  return signupAssociationFence.withRemovalGuard(
    () => JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')), [inspection.targetId], async () => {
  const billingResults = { subscriptions: [], checkoutSessions: [], customers: [] };
  for (const subscriptionId of inspection.subscriptionIds) {
    billingResults.subscriptions.push(await cancelStripeSubscriptionIfPresent(subscriptionId));
  }
  for (const sessionId of inspection.checkoutSessionIds) {
    billingResults.checkoutSessions.push(await expireStripeCheckoutIfOpen(sessionId));
  }
  for (const customer of inspection.stripeCustomers) {
    billingResults.customers.push(await deleteStripeCustomerIfPresent(customer.id));
  }
  const vapiResults = { phones: [], assistants: [] };
  for (const phone of inspection.vapiPhoneTargets) {
    const id = String(phone?.id || phone?.phoneNumberId || "").trim();
    if (id) vapiResults.phones.push(await deleteVapiResourceIfPresent(`phone-number/${encodeURIComponent(id)}`));
  }
  for (const assistant of inspection.vapiAssistantTargets) {
    const id = String(assistant?.id || "").trim();
    if (id) vapiResults.assistants.push(await deleteVapiResourceIfPresent(`assistant/${encodeURIComponent(id)}`));
  }
  const twilioResults = [];
  for (const number of inspection.twilioTargets) twilioResults.push(await releaseTwilioNumberIfPresent(number));

  const mappingValues = [...new Set([
    ...inspection.vapiPhoneTargets.flatMap((record) => [record?.id, getVapiPhoneNumber(record)]),
    ...inspection.vapiAssistantTargets.map((record) => record?.id),
  ].map((value) => String(value || "").trim()).filter(Boolean))];
  if (mappingValues.length) await prisma.vapiBusinessMapping.deleteMany({ where: { matchValue: { in: mappingValues } } });

  const accountKey = buildProvisioningAccountKey(inspection.target.ownerEmail, inspection.identity.ownerPhone);
  await prisma.runtimeStore.deleteMany({ where: { key: { in: [
    provisioningStateKey("twilio-number", accountKey),
    provisioningStateKey("vapi-assistant", accountKey),
    provisioningStateKey("vapi-import", accountKey),
    contextStoreKey(accountKey),
  ] } } });
  if (inspection.pendingSignup?.[0]) await pendingSignupVerifications.removeHash(inspection.pendingSignup[0]);
  const removed = removeSignupTargetsFromStore(readSignupDashboardStore(), [inspection.targetId]);
  writeSignupDashboardStore(removed.store);
  if (signupAttempts && inspection.target.signupAttemptId) {
    await signupAttempts.updateIfPresent(inspection.target.signupAttemptId, {
      status: "rejected",
      stage: "closed",
      detail: "Incorrect stale-payload rebuild was rolled back",
      reviewRequired: false,
      rejectedAt: new Date(),
    });
  }
  return {
    ok: true,
    action: "failed_rebuild_rolled_back",
    summary: inspection.summary,
    removedSignupRecords: removed.removed,
    providerResults: { billing: billingResults, vapi: vapiResults, twilio: twilioResults },
  };
  });
}

function getSignupProviderRecoveryDiagnostics({ signup = {}, pendingSignup = null, vapiNumbers = [], twilioNumbers = [], providerLookup = "not_needed" } = {}) {
  const assignedPhone = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
  const vapiPhone = assignedPhone
    ? vapiNumbers.find((record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === assignedPhone)
    : null;
  const twilioPhone = assignedPhone
    ? twilioNumbers.find((record) => normalizePhoneForMatch(record?.phone_number || record?.phoneNumber) === assignedPhone)
    : null;
  return {
    retryPayloadAvailable: Boolean(pendingSignup?.[1]?.payload),
    providerLookup,
    assignedPhoneKnownToTwilio: assignedPhone ? Boolean(twilioPhone) : false,
    assignedPhoneKnownToVapi: assignedPhone ? Boolean(vapiPhone) : false,
    vapiAssistantAssigned: Boolean(getVapiAssistantId(vapiPhone)),
  };
}

function signupRecoveryError(message, code, statusCode = 409) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function normalizeSignupRecoveryText(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function assertPendingSignupRecoveryIdentity(signup = {}, payload = {}) {
  const storedEmail = String(signup.ownerEmail || "").trim().toLowerCase();
  const payloadEmail = String(
    payload?.owner?.email
      || payload?.setupDetails?.ownerEmail
      || payload?.ownerEmail
      || payload?.email
      || ""
  ).trim().toLowerCase();
  const storedPhone = normalizeCustomerDashboardPhone(signup.ownerPhone || signup.businessPhone || "");
  const payloadPhone = normalizeCustomerDashboardPhone(
    payload?.owner?.phone
      || payload?.setupDetails?.ownerPhone
      || payload?.ownerPhone
      || payload?.phone
      || payload?.business?.phone
      || payload?.businessProfile?.phone
      || payload?.businessPhone
      || ""
  );
  const storedBusiness = normalizeSignupRecoveryText(signup.businessName);
  const payloadBusiness = normalizeSignupRecoveryText(
    payload?.business?.name
      || payload?.businessProfile?.businessName
      || payload?.setupDetails?.businessName
      || payload?.businessName
  );
  const storedAttempt = String(signup.signupAttemptId || "").trim();
  const payloadAttempt = buildMakeSignupEventKey(payload);

  if (!storedEmail || !payloadEmail || storedEmail !== payloadEmail) {
    throw signupRecoveryError("The saved signup and pending recovery email do not match.", "SIGNUP_RECOVERY_EMAIL_MISMATCH");
  }
  if (!storedPhone || !payloadPhone || storedPhone !== payloadPhone) {
    throw signupRecoveryError("The saved signup and pending recovery phone do not match.", "SIGNUP_RECOVERY_PHONE_MISMATCH");
  }
  if (!storedBusiness || !payloadBusiness || storedBusiness !== payloadBusiness) {
    throw signupRecoveryError("The saved signup and pending recovery business do not match.", "SIGNUP_RECOVERY_BUSINESS_MISMATCH");
  }
  if (storedAttempt && storedAttempt !== payloadAttempt) {
    throw signupRecoveryError("The pending recovery belongs to a different signup attempt.", "SIGNUP_RECOVERY_ATTEMPT_MISMATCH");
  }
  return { ownerEmail: storedEmail, ownerPhone: storedPhone, businessName: storedBusiness, eventKey: payloadAttempt };
}

function buildProvisioningReadbackAssessment({
  signup = {}, twilioStep = {}, assistantStep = {}, importStep = {}, twilioNumbers = [], vapiNumbers = [], vapiAssistants = [], routeAssessment = null,
} = {}) {
  for (const [label, step] of Object.entries({ twilioStep, assistantStep, importStep })) {
    if (step?.status !== "completed" || !step?.result || typeof step.result !== "object") {
      throw signupRecoveryError(`The durable ${label} provisioning result is not complete.`, "SIGNUP_RECOVERY_DURABLE_STEP_INCOMPLETE");
    }
  }

  const twilioResult = twilioStep.result;
  const assistantResult = assistantStep.result;
  const importResult = importStep.result;
  const twilioPhoneNumber = normalizeVapiImportPhone(twilioResult.twilioPhoneNumber || twilioResult.phoneNumber || twilioResult.phone_number);
  const importedPhoneNumber = normalizeVapiImportPhone(importResult.number || importResult.twilioPhoneNumber);
  const assistantId = String(assistantResult.assistantId || "").trim();
  const importedAssistantId = String(importResult.assistantId || "").trim();
  const vapiPhoneNumberId = String(importResult.id || importResult.phoneNumberId || "").trim();
  const storedPhoneNumber = normalizeVapiImportPhone(signup.twilioPhoneNumber || "");
  const storedAssistantId = String(signup.vapiAssistantId || "").trim();
  const storedVapiPhoneId = String(signup.vapiPhoneNumberId || "").trim();

  if (!twilioPhoneNumber || twilioPhoneNumber !== importedPhoneNumber) {
    throw signupRecoveryError("The durable Twilio and Vapi phone results do not identify the same number.", "SIGNUP_RECOVERY_PHONE_RESULT_MISMATCH");
  }
  if (!assistantId || !importedAssistantId || assistantId !== importedAssistantId) {
    throw signupRecoveryError("The durable Vapi assistant and phone results do not identify the same assistant.", "SIGNUP_RECOVERY_ASSISTANT_RESULT_MISMATCH");
  }
  if (!vapiPhoneNumberId) {
    throw signupRecoveryError("The durable Vapi phone result has no provider identifier.", "SIGNUP_RECOVERY_VAPI_PHONE_ID_MISSING");
  }
  if (storedPhoneNumber && storedPhoneNumber !== twilioPhoneNumber) {
    throw signupRecoveryError("The live provisioning result does not match the number saved on the signup.", "SIGNUP_RECOVERY_STORED_PHONE_MISMATCH");
  }
  if (storedAssistantId && storedAssistantId !== assistantId) {
    throw signupRecoveryError("The live provisioning result does not match the assistant saved on the signup.", "SIGNUP_RECOVERY_STORED_ASSISTANT_MISMATCH");
  }
  if (storedVapiPhoneId && storedVapiPhoneId !== vapiPhoneNumberId) {
    throw signupRecoveryError("The live provisioning result does not match the Vapi phone saved on the signup.", "SIGNUP_RECOVERY_STORED_VAPI_PHONE_MISMATCH");
  }

  const twilioMatches = twilioNumbers.filter((record) => normalizeVapiImportPhone(record?.phone_number || record?.phoneNumber) === twilioPhoneNumber);
  const vapiPhoneMatches = vapiNumbers.filter((record) => (
    String(record?.id || record?.phoneNumberId || "").trim() === vapiPhoneNumberId
    && normalizeVapiImportPhone(getVapiPhoneNumber(record)) === twilioPhoneNumber
  ));
  const vapiAssistantMatches = vapiAssistants.filter((record) => String(record?.id || "").trim() === assistantId);
  if (twilioMatches.length !== 1 || vapiPhoneMatches.length !== 1 || vapiAssistantMatches.length !== 1) {
    throw signupRecoveryError(
      "The live providers did not return one exact Twilio number, Vapi phone, and Vapi assistant.",
      "SIGNUP_RECOVERY_PROVIDER_PAIR_AMBIGUOUS"
    );
  }

  const twilioRecord = twilioMatches[0];
  if (!String(twilioRecord?.voice_url || "").trim() || twilioRecord?.capabilities?.voice === false || twilioRecord?.capabilities?.sms === false) {
    throw signupRecoveryError("The existing Twilio number is not ready for both calls and text messages.", "SIGNUP_RECOVERY_TWILIO_NOT_READY", 502);
  }
  const directAssistantMatches = getVapiAssistantId(vapiPhoneMatches[0]) === assistantId;
  const protectedTrialGateMatches = Boolean(
    routeAssessment?.status === "verified"
    && routeAssessment?.mode === "trial-gate"
    && routeAssessment?.expected?.assistantId === assistantId.toLowerCase()
    && routeAssessment?.expected?.phoneNumberId === vapiPhoneNumberId.toLowerCase()
    && routeAssessment?.expected?.phoneNumber === twilioPhoneNumber
  );
  if (!directAssistantMatches && !protectedTrialGateMatches) {
    throw signupRecoveryError("The existing Vapi phone is attached to a different assistant.", "SIGNUP_RECOVERY_VAPI_BINDING_MISMATCH");
  }

  return {
    complete: true,
    kind: "completed_from_durable_provider_readback",
    code: "",
    providerCode: "",
    twilioPhoneNumber,
    vapiPhoneNumberId,
    vapiAssistantId: assistantId,
  };
}

async function reconcileAcknowledgedSignupProvisioning({ signup, payload }) {
  const identity = assertPendingSignupRecoveryIdentity(signup, payload);
  const accountKey = buildProvisioningAccountKey(identity.ownerEmail, identity.ownerPhone, identity.businessName);
  const context = (await prisma.runtimeStore.findUnique({ where: { key: contextStoreKey(accountKey) } }))?.data;
  if (!context?.payload || registeredSignupEventKey(context) !== identity.eventKey
    || signupBusinessKey(context.payload) !== accountKey
    || context.payload.provisioning?.idempotencyKey !== accountKey
    || context.contextHash !== context.payload.provisioning?.contextHash) {
    throw signupRecoveryError("The saved provisioning context does not belong to this exact signup.", "SIGNUP_RECOVERY_CONTEXT_MISMATCH");
  }
  const [twilioState, assistantState, importState, twilioNumbers, vapiNumbers, vapiAssistants] = await Promise.all([
    readProvisioningStep({ prisma, kind: "twilio-number", idempotencyKey: accountKey }),
    readProvisioningStep({ prisma, kind: "vapi-assistant", idempotencyKey: accountKey }),
    readProvisioningStep({ prisma, kind: "vapi-import", idempotencyKey: accountKey }),
    fetchTwilioIncomingPhoneNumbers(),
    fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
    fetchVapiCollection("assistant", ["assistants", "agents"]),
  ]);
  const assistantId = String(assistantState.data?.result?.assistantId || "").trim();
  for (const state of [twilioState, assistantState, importState]) {
    if (state.data?.contextHash !== context.contextHash) {
      throw signupRecoveryError("A saved provisioning receipt belongs to a different context.", "SIGNUP_RECOVERY_CONTEXT_MISMATCH");
    }
  }
  const vapiPhoneNumberId = String(importState.data?.result?.id || importState.data?.result?.phoneNumberId || "").trim();
  const expectedPhoneNumber = normalizeVapiImportPhone(importState.data?.result?.number || twilioState.data?.result?.twilioPhoneNumber);
  const liveVapiPhone = vapiNumbers.find((record) => (
    String(record?.id || record?.phoneNumberId || "").trim() === vapiPhoneNumberId
    && normalizeVapiImportPhone(getVapiPhoneNumber(record)) === expectedPhoneNumber
  ));
  const business = await findBusinessForSignup(signup);
  const trialGate = liveVapiPhone ? await readTrialGateConfiguration({
    phoneNumberId: vapiPhoneNumberId,
    phoneNumber: { id: vapiPhoneNumberId, number: expectedPhoneNumber },
  }) : null;
  const routeAssessment = assessAgentRouteBinding({
    expectedBusinessId: business?.id,
    expectedPhoneNumberId: vapiPhoneNumberId,
    expectedPhoneNumber,
    expectedAssistantId: assistantId,
    livePhoneNumberId: liveVapiPhone?.id,
    livePhoneNumber: getVapiPhoneNumber(liveVapiPhone),
    liveAssistantId: getVapiAssistantId(liveVapiPhone),
    liveServerUrl: getVapiNestedString(liveVapiPhone, ["server.url", "serverUrl"]),
    trialGateWebhookUrl: TRIAL_USAGE_GATE_WEBHOOK_URL,
    trialGate,
  });
  return buildProvisioningReadbackAssessment({
    signup,
    twilioStep: twilioState.data,
    assistantStep: assistantState.data,
    importStep: importState.data,
    twilioNumbers,
    vapiNumbers,
    vapiAssistants,
    routeAssessment,
  });
}

function getVoiceSignupToolArguments(call = {}) {
  const messages = Array.isArray(call?.artifact?.messages) && call.artifact.messages.length
    ? call.artifact.messages
    : Array.isArray(call?.messages)
      ? call.messages
      : [];
  for (const message of messages) {
    const toolCalls = Array.isArray(message?.toolCalls)
      ? message.toolCalls
      : Array.isArray(message?.tool_calls)
        ? message.tool_calls
        : [];
    for (const toolCall of toolCalls) {
      const name = String(toolCall?.function?.name || toolCall?.name || "").trim();
      if (!isVapiVoiceSignupTool(name)) continue;
      const rawArguments = toolCall?.function?.arguments ?? toolCall?.arguments;
      if (rawArguments && typeof rawArguments === "object") return rawArguments;
      const parsed = parseJsonObject(rawArguments);
      if (parsed && Object.keys(parsed).length) return parsed;
    }
  }
  return null;
}

function isRecoverableVoiceSignupStatus(status) {
  return /(error|failed|manual_review_reopened|provisioning_(pending|unknown))/i.test(String(status || ""));
}

function buildRecoveredVoiceSignupPayload(signup = {}, call = {}) {
  if (!signup.vapiCallId || !isContactVerified(signup) || !isRecoverableVoiceSignupStatus(signup.status)) return null;
  const parameters = getVoiceSignupToolArguments(call);
  if (!parameters) return null;
  const payload = buildVoiceSignupPayload(parameters, {
    callId: signup.vapiCallId,
    submittedAt: signup.signedUpAt || signup.createdAt || new Date().toISOString(),
  });
  const sameEmail = String(payload?.owner?.email || "").trim().toLowerCase()
    === String(signup.ownerEmail || "").trim().toLowerCase();
  const sameBusiness = String(payload?.business?.name || "").trim().toLowerCase()
    === String(signup.businessName || "").trim().toLowerCase();
  const sameOwnerPhone = normalizePhoneForMatch(payload?.owner?.phone)
    === normalizePhoneForMatch(signup.ownerPhone || signup.businessPhone);
  if (!sameEmail || !sameBusiness || !sameOwnerPhone) {
    const error = new Error("The retained voice call does not match the signup record.");
    error.statusCode = 409;
    throw error;
  }
  return compactObject({
    ...payload,
    verifiedAt: signup.identityVerifiedAt || signup.emailVerifiedAt || signup.smsVerifiedAt || new Date().toISOString(),
    verification: {
      ...(payload.verification || {}),
      identityVerified: true,
      verificationChannel: signup.verificationChannel || (signup.smsVerified ? "sms" : "email"),
      emailVerified: Boolean(signup.emailVerified),
      smsVerified: Boolean(signup.smsVerified),
    },
    security: {
      ...(payload.security || {}),
      contactVerificationCompleted: true,
      ...(signup.emailVerified ? { emailVerificationCompleted: true } : {}),
    },
  });
}

function findUniqueVapiPhoneForAssistant(vapiNumbers = [], assistantId = "", twilioNumbers = []) {
  const expectedAssistantId = String(assistantId || "").trim();
  if (!expectedAssistantId) return null;
  const matches = vapiNumbers.filter((record) => getVapiAssistantId(record) === expectedAssistantId);
  if (matches.length !== 1) return null;
  const aiNumber = normalizePhoneForMatch(getVapiPhoneNumber(matches[0]));
  if (!aiNumber) return null;
  const knownToTwilio = twilioNumbers.some(
    (record) => normalizePhoneForMatch(record?.phone_number || record?.phoneNumber) === aiNumber
  );
  return knownToTwilio ? matches[0] : null;
}

function isSyntheticPausedTestSignupArchiveEligible({ signup = {}, diagnostics = {} } = {}) {
  return Boolean(
    /^Codex Pricing Test \d{14}$/i.test(String(signup.businessName || "").trim()) &&
    /@example\.com$/i.test(String(signup.ownerEmail || "").trim()) &&
    String(signup.subscriptionStatus || "").trim().toLowerCase() === "paused" &&
    diagnostics.providerLookup === "complete" &&
    !diagnostics.assignedPhoneKnownToTwilio &&
    !diagnostics.assignedPhoneKnownToVapi &&
    !signup.vapiAssistantId
  );
}

function isExpiredSyntheticSandboxReviewArchiveEligible({ signup = {}, now = new Date(), minimumAgeDays = 7 } = {}) {
  const updatedAt = new Date(signup.updatedAt || signup.signedUpAt || signup.createdAt || 0).getTime();
  const ageMs = Number.isFinite(updatedAt) && updatedAt > 0 ? now.getTime() - updatedAt : 0;
  const reviewReasons = Array.isArray(signup.reviewReasons) ? signup.reviewReasons.map((reason) => String(reason).trim().toLowerCase()) : [];
  return Boolean(
    /^My AI PA Sandbox Verification \d+$/i.test(String(signup.businessName || "").trim()) &&
    /@mailinator\.com$/i.test(String(signup.ownerEmail || "").trim()) &&
    String(signup.status || "").trim().toLowerCase() === "review_required" &&
    reviewReasons.includes("disposable_email") &&
    !signup.subscriptionId &&
    !signup.checkoutSessionId &&
    !signup.twilioPhoneNumber &&
    !signup.vapiAssistantId &&
    !isContactVerified(signup) &&
    ageMs >= Math.max(1, Number(minimumAgeDays) || 7) * 24 * 60 * 60 * 1000
  );
}

function isStaleSignupArchiveEligible({ signup = {}, diagnostics = {}, now = new Date(), minimumAgeDays = 7 } = {}) {
  const updatedAt = new Date(signup.updatedAt || signup.signedUpAt || signup.createdAt || 0).getTime();
  const ageMs = Number.isFinite(updatedAt) && updatedAt > 0 ? now.getTime() - updatedAt : 0;
  return Boolean(
    diagnostics.providerLookup === "complete" &&
    signup.twilioPhoneNumber &&
    !diagnostics.assignedPhoneKnownToTwilio &&
    !diagnostics.assignedPhoneKnownToVapi &&
    !signup.vapiAssistantId &&
    !signup.subscriptionId &&
    !signup.checkoutSessionId &&
    !isContactVerified(signup) &&
    ageMs >= Math.max(1, Number(minimumAgeDays) || 7) * 24 * 60 * 60 * 1000
  );
}

async function inspectSignupRecoveryState(signup) {
  const pendingSignup = findPendingSignupForDashboardRecord(signup, await readPendingSignupStore());
  const inspectionSignup = { ...signup };
  let provisioning = pendingSignup?.[1]?.payload?.provisioning;
  if (!provisioning?.idempotencyKey && pendingSignup?.[1]?.payload && isContactVerified(signup)
    && /error|failed|provisioning|agent_testing|setup_started/.test(String(signup.status || ''))) {
    // Pending records predate signed handoff normalization. Read the registered
    // context by its exact deterministic key; never infer ownership from email.
    const candidate = normalizeSignupProvisioningPayload(pendingSignup[1].payload, {
      signingSecret: getProvisioningSigningSecret(),
      defaultRegion: process.env.TWILIO_DEFAULT_CANADIAN_REGION || 'ON',
    });
    const row = await prisma.runtimeStore.findUnique({where:{key:contextStoreKey(candidate.provisioning.idempotencyKey)}});
    if (row?.data?.payload) {
      assertPendingSignupRecoveryIdentity(signup, row.data.payload);
      if (row.data.payload.provisioning?.idempotencyKey !== candidate.provisioning.idempotencyKey
        || row.data.contextHash !== row.data.payload.provisioning?.contextHash) {
        throw signupRecoveryError('Registered diagnostic context does not match this signup.', 'SIGNUP_RECOVERY_CONTEXT_MISMATCH');
      }
      provisioning = row.data.payload.provisioning;
    }
  }
  const provisioningStages = {};
  if (provisioning?.idempotencyKey) {
    for (const kind of ['twilio-number','vapi-assistant','vapi-import']) {
      const step = await readProvisioningStep({prisma,kind,idempotencyKey:provisioning.idempotencyKey});
      if (step.data.contextHash && step.data.contextHash !== provisioning.contextHash) {
        provisioningStages[kind] = {status:'context_mismatch'};
        continue;
      }
      provisioningStages[kind] = {status:step.data.status || 'not_started',
        originalErrorCode:String(step.data.originalErrorCode || '').slice(0,100),
        originalProviderStatus:Number(step.data.originalProviderStatus) || null,
        originalProviderDetail:providerFailureDetail({message:step.data.originalProviderDetail}),
        lastErrorCode:String(step.data.lastErrorCode || '').slice(0,100),
        lastProviderDetail:providerFailureDetail({message:step.data.lastProviderDetail})};
    }
  }
  if (!inspectionSignup.twilioPhoneNumber && provisioning?.idempotencyKey && provisioning?.contextHash) {
    const step = await readProvisioningStep({ prisma, kind: "twilio-number", idempotencyKey: provisioning.idempotencyKey });
    if (step.data.contextHash === provisioning.contextHash && step.data.status === "completed") {
      inspectionSignup.twilioPhoneNumber = step.data.result?.twilioPhoneNumber || "";
    }
  }
  // A missing dashboard number is not proof that the provider did no work.
  // Only the exact signed context may supply a missing number, never owner email.
  if (!inspectionSignup.twilioPhoneNumber && !provisioning?.idempotencyKey) {
    return getSignupProviderRecoveryDiagnostics({ signup, pendingSignup });
  }
  const [vapiResult, twilioResult] = await Promise.allSettled([
    fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
    fetchTwilioIncomingPhoneNumbers(),
  ]);
  const providerLookup = vapiResult.status === "fulfilled" && twilioResult.status === "fulfilled"
    ? "complete"
    : vapiResult.status === "fulfilled" || twilioResult.status === "fulfilled"
      ? "partial"
      : "unavailable";
  const diagnostics = getSignupProviderRecoveryDiagnostics({
    signup: inspectionSignup,
    pendingSignup,
    vapiNumbers: vapiResult.status === "fulfilled" ? vapiResult.value : [],
    twilioNumbers: twilioResult.status === "fulfilled" ? twilioResult.value : [],
    providerLookup,
  });
  return {
    ...diagnostics,
    provisioningStages,
    partialResourceEvidence: Boolean(!signup.twilioPhoneNumber && inspectionSignup.twilioPhoneNumber),
    providerReconciliationRequired: !inspectionSignup.twilioPhoneNumber,
    staleArchiveEligible: isStaleSignupArchiveEligible({ signup, diagnostics }),
  };
}

async function rejectSignupByOperationalTarget(targetId, expectedSignupAttemptId = "") {
  const signup = findSignupByOperationalTarget(targetId, listSignupDashboardRecords(), expectedSignupAttemptId);
  if (!signup) {
    const error = new Error("The signup alert no longer matches an active signup record.");
    error.statusCode = 404;
    throw error;
  }
  if (signupHasProvisioningOrBillingResources(signup)) {
    const error = new Error("This signup already has provisioned resources and cannot be rejected from the pilot queue.");
    error.statusCode = 409;
    error.code = "SIGNUP_REJECTION_REQUIRES_RESOURCE_REVIEW";
    throw error;
  }
  const pendingStore = await readPendingSignupStore();
  const pendingSignup = findPendingSignupForDashboardRecord(signup, pendingStore);
  if (pendingSignup?.[0]) await pendingSignupVerifications.removeHash(pendingSignup[0]);
  const rejectedAt = new Date();
  const updated = upsertSignupDashboardRecord({
    ...signup,
    previousStatus: signup.status || "review_required",
    status: "rejected",
    reviewRequired: false,
    rejectedAt: rejectedAt.toISOString(),
    rejectedReason: "Pilot signup was deliberately closed by an administrator.",
  });
  if (pendingSignup?.[1]?.payload) {
    await updateSignupAttempt(pendingSignup[1].payload, {
      status: "rejected",
      stage: "closed",
      detail: "Pilot signup closed without provisioning",
      reviewRequired: false,
      rejectedAt,
    });
  } else if (signupAttempts && signup.signupAttemptId) {
    await signupAttempts.updateIfPresent(signup.signupAttemptId, {
      status: "rejected",
      stage: "closed",
      detail: "Pilot signup closed without provisioning",
      reviewRequired: false,
      rejectedAt,
    });
  }
  return { ok: true, action: "signup_rejected", status: updated.status };
}

async function archiveSignupRecordByOperationalTarget(targetId, expectedSignupAttemptId = "") {
  const signup = findSignupByOperationalTarget(targetId, listSignupDashboardRecords(), expectedSignupAttemptId);
  if (!signup) {
    const error = new Error("The signup alert no longer matches an active signup record.");
    error.statusCode = 404;
    throw error;
  }
  const archivedAt = new Date();
  const businessKey = signupBusinessKey(signup);
  const otherActiveAttempt = businessKey && listSignupDashboardRecords().some((item) => item.signupAttemptId !== signup.signupAttemptId && !isClosedSignup(item) && signupBusinessKey(item) === businessKey);
  if (!otherActiveAttempt) await closeSignupBusinessIdentity({ prisma, signup });
  const updated = upsertSignupDashboardRecord({
    ...signup,
    previousStatus: signup.status || "unknown",
    status: "abandoned_archived",
    makeError: "",
    reviewRequired: false,
    archivedAt: archivedAt.toISOString(),
    archivedReason: "operator_closed_stale_attention_item",
  });
  if (signupAttempts && signup.signupAttemptId) {
    await signupAttempts.updateIfPresent(signup.signupAttemptId, {
      status: "abandoned_archived",
      stage: "closed",
      detail: "Operator archived stale attention record without provisioning retries",
      reviewRequired: false,
    });
  }
  return {
    ok: true,
    action: "signup_archived",
    status: updated.status,
    retainedProviderReferences: Boolean(
      signup.twilioPhoneNumber
        || signup.vapiAssistantId
        || signup.vapiPhoneNumberId
        || signup.subscriptionId
        || signup.checkoutSessionId
    ),
  };
}

async function clearCompletedSignupReviewByOperationalTarget(targetId, expectedSignupAttemptId = "") {
  const signup = findSignupByOperationalTarget(targetId, listSignupDashboardRecords(), expectedSignupAttemptId);
  if (!signup) {
    const error = new Error("The signup alert no longer matches an active signup record.");
    error.statusCode = 404;
    throw error;
  }
  const status = String(signup.status || "").trim().toLowerCase();
  const readyStatus = ["setup_ready", "agent_testing"].includes(status);
  const hasVerifiedResources = Boolean(
    signup.twilioPhoneNumber
      && signup.vapiAssistantId
      && (signup.vapiPhoneNumberId || String(signup.phoneProvisioningStatus || "").toLowerCase() === "ready")
      && String(signup.smsRoutingStatus || "").toLowerCase() !== "failed"
  );
  const readinessPassed = String(signup.agentTestStatus || signup.agentReadinessStatus || "").toLowerCase() === "passed"
    || status === "setup_ready";
  if (!readyStatus || !hasVerifiedResources || !readinessPassed) {
    const error = new Error("This signup has not proven a ready phone, assistant, and delivery-test state.");
    error.statusCode = 409;
    error.code = "SIGNUP_REVIEW_CLEARANCE_NOT_SAFE";
    throw error;
  }
  const updated = upsertSignupDashboardRecord({
    ...signup,
    status: "setup_ready",
    makeError: "",
    reviewRequired: false,
    reviewClearedAt: new Date().toISOString(),
    reviewClearedReason: "verified_resources_and_agent_test_passed",
  });
  if (signupAttempts && signup.signupAttemptId) {
    await signupAttempts.updateIfPresent(signup.signupAttemptId, {
      status: "setup_ready",
      stage: "ready",
      detail: "Verified resources and agent delivery test passed",
      reviewRequired: false,
    });
  }
  return { ok: true, action: "signup_review_cleared", status: updated.status };
}

async function recoverSignupByOperationalTarget(targetId, expectedSignupAttemptId = "") {
  const signup = findSignupByOperationalTarget(targetId, listSignupDashboardRecords(), expectedSignupAttemptId);
  if (!signup) {
    const error = new Error("The signup alert no longer matches an active signup record.");
    error.statusCode = 404;
    throw error;
  }
  if (isSupersededSignupDuplicate(signup)) {
    const error = new Error("This signup was deliberately superseded and cannot be provisioned or recovered.");
    error.statusCode = 409;
    error.code = "SIGNUP_SUPERSEDED_DUPLICATE";
    throw error;
  }
  if (String(signup.status || "").trim().toLowerCase() === "setup_ready") {
    const error = new Error("This signup is already setup-ready and cannot be replayed.");
    error.statusCode = 409;
    error.code = "SIGNUP_ALREADY_READY";
    throw error;
  }

  const pendingStore = await readPendingSignupStore();
  const pendingSignup = findPendingSignupForDashboardRecord(signup, pendingStore);
  if (pendingSignup?.[1]?.payload) {
    const [, pending] = pendingSignup;
    assertPendingSignupRecoveryIdentity(signup, pending.payload);
    await updateSignupAttempt(pending.payload, {
      status: "provisioning",
      stage: "provisioning",
      detail: "Approved; creating and verifying the assistant",
      approvedAt: new Date(),
      reviewRequired: false,
    });
    const makeResult = await sendMakeSignupCompleted(pending.payload);
    let makeData = makeResult.data || {};
    let makeAssessment = classifyMakeSignupResponse(makeResult.body, makeData);
    let recoveredFromProviderReadback = false;
    if (!makeAssessment.complete && makeAssessment.kind === "acknowledged_incomplete") {
      makeAssessment = await reconcileAcknowledgedSignupProvisioning({ signup, payload: pending.payload });
      makeData = {
        success: true,
        ok: true,
        twilioPhoneNumber: makeAssessment.twilioPhoneNumber,
        phoneNumberId: makeAssessment.vapiPhoneNumberId,
        assistantId: makeAssessment.vapiAssistantId,
      };
      recoveredFromProviderReadback = true;
    }
    if (!makeAssessment.complete) {
      upsertSignupDashboardRecord({
        ...signup,
        status: "setup_error",
        makeStatus: makeResult.status,
        makeError: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        makeResponseKind: makeAssessment.kind,
        ...makeFailureRecordFields(makeAssessment),
        makeEventKey: makeResult.eventKey,
        makeRequestId: makeResult.requestId,
        makeDurationMs: makeResult.durationMs,
      });
      await updateSignupAttempt(pending.payload, {
        status: "setup_error",
        stage: "needs_attention",
        detail: "The guarded retry returned an incomplete result",
        lastErrorCode: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        reviewRequired: true,
      });
      const error = new Error("The Make.com handoff still did not complete.");
      error.statusCode = 502;
      throw error;
    }
    const phoneProvisioning = await inspectSignupPhoneProvisioning(makeData, makeResult.body);
    if (phoneProvisioning.status !== "ready") {
      upsertSignupDashboardRecord({
        ...signup,
        status: "setup_error",
        makeStatus: makeResult.status,
        makeError: phoneProvisioning.code || "PHONE_PROVISIONING_NOT_READY",
        makeResponseKind: makeAssessment.kind,
        ...makeFailureRecordFields({}),
        makeEventKey: makeResult.eventKey,
        makeRequestId: makeResult.requestId,
        makeDurationMs: makeResult.durationMs,
        phoneProvisioningStatus: phoneProvisioning.status,
        phoneProvisioningCode: phoneProvisioning.code,
      });
      await updateSignupAttempt(pending.payload, {
        status: "setup_error",
        stage: "needs_attention",
        detail: "The assigned phone number did not pass verification",
        lastErrorCode: phoneProvisioning.code || "PHONE_PROVISIONING_NOT_READY",
        reviewRequired: true,
      });
      const error = new Error("The provisioning response did not contain a verified, call-ready Canadian number.");
      error.statusCode = 502;
      throw error;
    }
    const twilioPhoneNumber = phoneProvisioning.e164;
    const updated = upsertSignupDashboardFromPayload(pending.payload, {
      ...signup,
      status: "setup_ready",
      emailVerified: true,
      makeStatus: makeResult.status,
      makeError: "",
      makeResponseKind: makeAssessment.kind,
      ...makeFailureRecordFields({}),
      makeEventKey: makeResult.eventKey,
      makeRequestId: makeResult.requestId,
      makeDurationMs: makeResult.durationMs,
      twilioPhoneNumber,
      vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId,
      vapiAssistantId: makeAssessment.vapiAssistantId,
      phoneProvisioningStatus: phoneProvisioning.status,
      phoneProvisioningCode: phoneProvisioning.code,
      provisioningRetriedAt: new Date().toISOString(),
      provisioningReceiptReconciledAt: recoveredFromProviderReadback ? new Date().toISOString() : "",
    });
    await updateSignupAttempt(pending.payload, {
      status: "setup_ready",
      stage: "ready",
      detail: "Assistant and phone routes verified",
      assignedPhone: twilioPhoneNumber,
      vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId || null,
      vapiAssistantId: makeAssessment.vapiAssistantId || null,
      lastErrorCode: null,
      reviewRequired: false,
      reviewReasons: [],
      completedAt: new Date(),
    });
    const consumed = consumePendingSignupProvisioningAttempts(pendingStore, pending.payload);
    if (consumed.consumed) {
      const retained = new Set(Object.keys(consumed.store));
      await Promise.all(Object.keys(pendingStore).filter((key) => !retained.has(key)).map((key) => pendingSignupVerifications.completeHash(key)));
    }
    const forwardingSetup = await prepareForwardingSetupForProvisionedSignup(pending.payload, updated, updated.twilioPhoneNumber);
    await attachNoCardStripeTrialToSignup(pending.payload, {
      makeStatus: makeResult.status,
      twilioPhoneNumber: updated.twilioPhoneNumber || "",
    });
    const completionDelivery = await deliverAndRecordSignupCompletion({
      signupAttemptId:updated.signupAttemptId,
      prisma,
      dispatchIdentity: updated.businessId || updated.signupAttemptId || buildMakeSignupEventKey(pending.payload),
      ownerPhone: updated.ownerPhone || pending.payload?.owner?.phone,
      ownerEmail: updated.ownerEmail || pending.payload?.owner?.email,
      ownerName: updated.ownerName || pending.payload?.owner?.name,
      businessName: updated.businessName || pending.payload?.business?.name,
      assignedPhone: updated.twilioPhoneNumber,
      dashboardUrl: `${FRONTEND_APP_URL}/#/dashboard`,
      forwardingSetupUrl: forwardingSetup.setupUrl,
      priorStatus: updated.setupFollowupStatus,
      priorChannels: updated.setupFollowupChannels,
      priorErrors: updated.setupFollowupErrors,
      sendSms: ({ to, message }) => sendSmsViaTwilio({ to, message, env: getVapiVoiceSignupSmsEnvironment() }),
      sendEmail: sendSignupCompletionEmail,
    });
    await recordForwardingSetupSmsDelivery(forwardingSetup, completionDelivery);
    return {
      ok: true,
      action: recoveredFromProviderReadback ? "existing_provider_pair_reconciled" : "make_handoff_retried",
      makeStatus: makeResult.status,
      assignedPhone: Boolean(updated.twilioPhoneNumber),
      assistantAssigned: Boolean(updated.vapiAssistantId),
      recoveredFromProviderReadback,
    };
  }

  if (isExpiredSyntheticSandboxReviewArchiveEligible({ signup })) {
    upsertSignupDashboardRecord({
      ...signup,
      status: "abandoned_archived",
      makeError: "",
      reviewRequired: false,
      archivedAt: new Date().toISOString(),
      archivedReason: "expired_synthetic_sandbox_review",
    });
    return {
      ok: true,
      action: "synthetic_sandbox_review_archived",
      assignedPhone: false,
      assistantAssigned: false,
    };
  }

  const verifiedVoiceSignup = isContactVerified(signup);
  const recoverableVoiceStatus = isRecoverableVoiceSignupStatus(signup.status);
  if (signup.vapiCallId && verifiedVoiceSignup && recoverableVoiceStatus) {
    const call = await fetchVapiCallDetail(signup.vapiCallId);
    const recoveredPayload = buildRecoveredVoiceSignupPayload(signup, call);
    if (recoveredPayload) {
      const makeResult = await sendMakeSignupCompleted(recoveredPayload);
      const makeData = makeResult.data || {};
      const makeAssessment = classifyMakeSignupResponse(makeResult.body, makeData);
      if (!makeAssessment.complete) {
        upsertSignupDashboardRecord({
          ...signup,
          status: "setup_error",
          makeStatus: makeResult.status,
          makeError: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
          makeResponseKind: makeAssessment.kind,
          ...makeFailureRecordFields(makeAssessment),
          makeEventKey: makeResult.eventKey,
          makeRequestId: makeResult.requestId,
          makeDurationMs: makeResult.durationMs,
        });
        const error = new Error("The recovered voice signup handoff still did not complete.");
        error.statusCode = 502;
        throw error;
      }
      const phoneProvisioning = await inspectSignupPhoneProvisioning(makeData, makeResult.body);
      if (phoneProvisioning.status !== "ready") {
        upsertSignupDashboardRecord({
          ...signup,
          status: "setup_error",
          makeStatus: makeResult.status,
          makeError: phoneProvisioning.code || "PHONE_PROVISIONING_NOT_READY",
          makeResponseKind: makeAssessment.kind,
          ...makeFailureRecordFields({}),
          makeEventKey: makeResult.eventKey,
          makeRequestId: makeResult.requestId,
          makeDurationMs: makeResult.durationMs,
          phoneProvisioningStatus: phoneProvisioning.status,
          phoneProvisioningCode: phoneProvisioning.code,
        });
        const error = new Error("The recovered voice signup did not return a verified, call-ready Canadian number.");
        error.statusCode = 502;
        throw error;
      }
      const twilioPhoneNumber = phoneProvisioning.e164;
      const updated = upsertSignupDashboardFromPayload(recoveredPayload, {
        ...signup,
        status: "setup_ready",
        emailVerified: true,
        makeStatus: makeResult.status,
        makeError: "",
        makeResponseKind: makeAssessment.kind,
        ...makeFailureRecordFields({}),
        makeEventKey: makeResult.eventKey,
        makeRequestId: makeResult.requestId,
        makeDurationMs: makeResult.durationMs,
        twilioPhoneNumber,
        vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId,
        vapiAssistantId: makeAssessment.vapiAssistantId,
        phoneProvisioningStatus: phoneProvisioning.status,
        phoneProvisioningCode: phoneProvisioning.code,
        provisioningRetriedAt: new Date().toISOString(),
        recoveredFromVoiceCall: true,
      });
      const forwardingSetup = await prepareForwardingSetupForProvisionedSignup(recoveredPayload, updated, twilioPhoneNumber);
      await attachNoCardStripeTrialToSignup(recoveredPayload, {
        makeStatus: makeResult.status,
        twilioPhoneNumber,
      });
      const completionDelivery = await deliverAndRecordSignupCompletion({
        signupAttemptId:updated.signupAttemptId,
        prisma,
        dispatchIdentity: updated.businessId || updated.signupAttemptId || buildMakeSignupEventKey(recoveredPayload),
        ownerPhone: updated.ownerPhone || recoveredPayload?.owner?.phone,
        ownerEmail: updated.ownerEmail || recoveredPayload?.owner?.email,
        ownerName: updated.ownerName || recoveredPayload?.owner?.name,
        businessName: updated.businessName || recoveredPayload?.business?.name,
        assignedPhone: twilioPhoneNumber,
        dashboardUrl: `${FRONTEND_APP_URL}/#/dashboard`,
        forwardingSetupUrl: forwardingSetup.setupUrl,
        priorStatus: updated.setupFollowupStatus,
        priorChannels: updated.setupFollowupChannels,
        priorErrors: updated.setupFollowupErrors,
        sendSms: ({ to, message }) => sendSmsViaTwilio({ to, message, env: getVapiVoiceSignupSmsEnvironment() }),
        sendEmail: sendSignupCompletionEmail,
      });
      await recordForwardingSetupSmsDelivery(forwardingSetup, completionDelivery);
      const consumed = consumePendingSignupProvisioningAttempts(pendingStore, recoveredPayload);
      if (consumed.consumed) {
        const retained = new Set(Object.keys(consumed.store));
        await Promise.all(Object.keys(pendingStore).filter((key) => !retained.has(key)).map((key) => pendingSignupVerifications.removeHash(key)));
      }
      return {
        ok: true,
        action: "voice_signup_replayed_from_provider_call",
        makeStatus: makeResult.status,
        assignedPhone: Boolean(updated.twilioPhoneNumber),
        assistantAssigned: Boolean(updated.vapiAssistantId),
      };
    }
  }

  if (!signup.twilioPhoneNumber && signup.vapiAssistantId) {
    const [vapiNumbers, twilioNumbers] = await Promise.all([
      fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
      fetchTwilioIncomingPhoneNumbers(),
    ]);
    const vapiPhone = findUniqueVapiPhoneForAssistant(vapiNumbers, signup.vapiAssistantId, twilioNumbers);
    if (vapiPhone) {
      const aiNumber = normalizePhoneForMatch(getVapiPhoneNumber(vapiPhone));
      const smsRouting = await safelyProvisionIsolatedSmsForSignup({
        ownerEmail: signup.ownerEmail,
        assistantId: signup.vapiAssistantId,
        aiNumber,
        ownerNumber: signup.ownerPhone || signup.businessPhone,
      });
      upsertSignupDashboardRecord({
        ...signup,
        status: "setup_ready",
        makeError: "",
        twilioPhoneNumber: aiNumber,
        vapiPhoneNumberId: String(vapiPhone?.id || "").trim(),
        smsRoutingStatus: smsRouting.healthy ? "healthy" : smsRouting.skipped ? "waiting" : "failed",
        smsRoutingReadinessDiagnostic: smsRouting.readinessDiagnostic || null,
        smsNotificationMode: smsRouting.notificationMode || 'draft_only',
        smsRoutingToolId: smsRouting.toolId || "",
        smsRoutingToolName: smsRouting.toolName || "",
        smsRoutingVerifiedAt: smsRouting.healthy ? new Date().toISOString() : "",
        smsRoutingError: smsRouting.skipped ? smsRouting.reason : smsRouting.healthy ? "" : smsRouting.error || "Vapi read-back did not verify isolated routing.",
        provisioningReconciledAt: new Date().toISOString(),
      });
      return {
        ok: true,
        action: "assistant_phone_reconciled",
        assignedPhone: true,
        assistantAssigned: true,
        smsRoutingStatus: smsRouting.healthy ? "healthy" : smsRouting.skipped ? "waiting" : "failed",
      };
    }
  }

  if (signup.twilioPhoneNumber) {
    const [vapiNumbers, twilioNumbers] = await Promise.all([
      fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
      fetchTwilioIncomingPhoneNumbers(),
    ]);
    const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber);
    const vapiPhone = vapiNumbers.find((record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === aiNumber);
    const assistantId = getVapiAssistantId(vapiPhone);
    if (assistantId) {
      const smsRouting = await safelyProvisionIsolatedSmsForSignup({
        ownerEmail: signup.ownerEmail,
        assistantId,
        aiNumber,
        ownerNumber: signup.ownerPhone || signup.businessPhone,
      });
      upsertSignupDashboardRecord({
        ...signup,
        status: "setup_ready",
        makeError: "",
        vapiPhoneNumberId: String(vapiPhone?.id || "").trim(),
        vapiAssistantId: assistantId,
        smsRoutingStatus: smsRouting.healthy ? "healthy" : smsRouting.skipped ? "waiting" : "failed",
        smsRoutingReadinessDiagnostic: smsRouting.readinessDiagnostic || null,
        smsNotificationMode: smsRouting.notificationMode || 'draft_only',
        smsRoutingToolId: smsRouting.toolId || "",
        smsRoutingToolName: smsRouting.toolName || "",
        smsRoutingVerifiedAt: smsRouting.healthy ? new Date().toISOString() : "",
        smsRoutingError: smsRouting.skipped ? smsRouting.reason : smsRouting.healthy ? "" : smsRouting.error || "Vapi read-back did not verify isolated routing.",
        provisioningReconciledAt: new Date().toISOString(),
      });
      return {
        ok: true,
        action: "provider_assignment_reconciled",
        assignedPhone: true,
        assistantAssigned: true,
        smsRoutingStatus: smsRouting.healthy ? "healthy" : smsRouting.skipped ? "waiting" : "failed",
      };
    }

    const diagnostics = getSignupProviderRecoveryDiagnostics({
      signup,
      vapiNumbers,
      twilioNumbers,
      providerLookup: "complete",
    });
    if (isSyntheticPausedTestSignupArchiveEligible({ signup, diagnostics })) {
      upsertSignupDashboardRecord({
        ...signup,
        status: "abandoned_archived",
        makeError: "",
        archivedAt: new Date().toISOString(),
        archivedReason: "synthetic_paused_test_without_provider_resources",
      });
      return {
        ok: true,
        action: "synthetic_paused_test_archived",
        assignedPhone: false,
        assistantAssigned: false,
      };
    }
    if (isStaleSignupArchiveEligible({ signup, diagnostics })) {
      upsertSignupDashboardRecord({
        ...signup,
        status: "abandoned_archived",
        makeError: "",
        archivedAt: new Date().toISOString(),
        archivedReason: "provider_resource_absent_after_retention_window",
      });
      return {
        ok: true,
        action: "stale_setup_archived",
        assignedPhone: false,
        assistantAssigned: false,
      };
    }
  }

  const error = new Error("No safe automatic recovery path is available for this signup.");
  error.statusCode = 409;
  throw error;
}

function removeCompletedSignupLegacyAliases(canonicalSignup) {
  const store = readSignupDashboardStore();
  const canonicalKey = findSignupDashboardExistingKey(store, canonicalSignup);
  const canonicalEmail = String(canonicalSignup.ownerEmail || "").trim().toLowerCase();
  const canonicalPhone = normalizePhoneForMatch(canonicalSignup.twilioPhoneNumber || "");
  const canonicalVapiPhoneId = String(canonicalSignup.vapiPhoneNumberId || "").trim();
  const canonicalAssistantId = String(canonicalSignup.vapiAssistantId || "").trim();
  let removed = 0;
  for (const [key, candidate] of Object.entries(store)) {
    if (key === canonicalKey || String(candidate?.signupAttemptId || "").trim()) continue;
    const sameEmail = canonicalEmail
      && String(candidate?.ownerEmail || "").trim().toLowerCase() === canonicalEmail;
    const sameProviderPair = Boolean(
      (canonicalPhone && normalizePhoneForMatch(candidate?.twilioPhoneNumber || "") === canonicalPhone)
      || (canonicalVapiPhoneId && String(candidate?.vapiPhoneNumberId || "").trim() === canonicalVapiPhoneId)
      || (canonicalAssistantId && String(candidate?.vapiAssistantId || "").trim() === canonicalAssistantId)
    );
    const status = String(candidate?.status || "").trim().toLowerCase();
    const removable = (
      (sameProviderPair && ["agent_testing", "setup_started", "setup_ready"].includes(status))
      || (sameEmail && status === "subscription_cancelled")
    );
    if (!removable) continue;
    delete store[key];
    removed += 1;
  }
  if (removed) writeSignupDashboardStore(store);
  return removed;
}

async function finalizeSignupAfterAgentTestByOperationalTarget(targetId, expectedSignupAttemptId = "") {
  if (!signupAttempts) {
    throw signupRecoveryError(
      "Durable signup-attempt verification is unavailable.",
      "SIGNUP_FINALIZATION_ATTEMPT_STORE_UNAVAILABLE",
      503
    );
  }
  const signup = findSignupByOperationalTarget(targetId, listSignupDashboardRecords(), expectedSignupAttemptId);
  if (!signup) throw signupRecoveryError("The signup finalization target no longer exists.", "SIGNUP_FINALIZATION_TARGET_NOT_FOUND", 404);
  const attemptId = String(expectedSignupAttemptId || signup.signupAttemptId || "").trim();
  if (!attemptId || attemptId !== String(signup.signupAttemptId || "").trim()) {
    throw signupRecoveryError("The signup attempt identity changed before finalization.", "SIGNUP_FINALIZATION_ATTEMPT_MISMATCH");
  }
  const assignedPhone = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
  const expectedVapiPhoneId = String(signup.vapiPhoneNumberId || "").trim();
  const expectedAssistantId = String(signup.vapiAssistantId || "").trim();
  if (!assignedPhone || !expectedVapiPhoneId || !expectedAssistantId) {
    throw signupRecoveryError("The signup does not have one complete provider assignment.", "SIGNUP_FINALIZATION_PROVIDER_PAIR_INCOMPLETE");
  }

  const vapiNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
  const matches = vapiNumbers.filter((record) => (
    String(record?.id || record?.phoneNumberId || "").trim() === expectedVapiPhoneId
    && normalizePhoneForMatch(getVapiPhoneNumber(record)) === assignedPhone
  ));
  if (matches.length !== 1) {
    throw signupRecoveryError("The stored and live provider assignment do not match exactly.", "SIGNUP_FINALIZATION_PROVIDER_PAIR_MISMATCH");
  }

  const attempt = await prisma.signupAttempt.findUnique({ where: { eventKey: attemptId } });
  if (!attempt?.payload || typeof attempt.payload !== "object") {
    throw signupRecoveryError("The durable signup payload is unavailable for finalization.", "SIGNUP_FINALIZATION_PAYLOAD_MISSING");
  }

  const agentTest = await testSignupAgentBeforeDelivery({
    signup,
    vapiPhone: matches[0],
    normalizedPayload: attempt.payload,
  });
  const latest = listSignupDashboardRecords().find((record) => (
    String(record.signupAttemptId || "").trim() === attemptId
  ));
  if (!latest) throw signupRecoveryError("The signup disappeared during its agent test.", "SIGNUP_FINALIZATION_TARGET_LOST", 409);
  if (agentTest?.readiness?.passed !== true) {
    return {
      ok: true,
      action: "agent_test_pending",
      status: String(latest.agentTestStatus || latest.status || "agent_testing"),
      assignedNumberEnding: assignedPhone.slice(-4),
    };
  }

  const readyAt = new Date().toISOString();
  let canonical = upsertSignupDashboardRecord({
    ...latest,
    status: "setup_ready",
    reviewRequired: false,
    reviewReasons: [],
    setupReadyBlockedReason: "",
    setupReadyAt: latest.setupReadyAt || readyAt,
    agentTestPassedAt: latest.agentTestPassedAt || readyAt,
  });
  const trialResult = await attachNoCardStripeTrialToSignup(attempt.payload, {
    signupAttemptId: attemptId,
    businessName: canonical.businessName,
    ownerName: canonical.ownerName,
    ownerEmail: canonical.ownerEmail,
    ownerPhone: canonical.ownerPhone,
    businessPhone: canonical.businessPhone,
    businessAddress: canonical.businessAddress,
    makeStatus: canonical.makeStatus,
    twilioPhoneNumber: assignedPhone,
  });
  if (!trialResult?.subscription) {
    throw signupRecoveryError(
      "The assistant passed, but the no-card trial could not be attached.",
      String(trialResult?.code || "SIGNUP_FINALIZATION_TRIAL_MISSING"),
      502
    );
  }
  canonical = listSignupDashboardRecords().find((record) => (
    String(record.signupAttemptId || "").trim() === attemptId
  )) || canonical;
  const forwardingSetup = await prepareForwardingSetupForProvisionedSignup(attempt.payload, canonical, assignedPhone);
  const completionDelivery = await deliverAndRecordSignupCompletion({
    signupAttemptId:canonical.signupAttemptId,
    prisma,
    dispatchIdentity: canonical.businessId || canonical.signupAttemptId,
    ownerPhone: canonical.ownerPhone,
    ownerEmail: canonical.ownerEmail,
    ownerName: canonical.ownerName,
    businessName: canonical.businessName,
    assignedPhone,
    dashboardUrl: `${FRONTEND_APP_URL}/#/dashboard`,
    forwardingSetupUrl: forwardingSetup?.setupUrl || "",
    priorStatus: canonical.setupFollowupStatus,
    priorChannels: canonical.setupFollowupChannels,
    priorErrors: canonical.setupFollowupErrors,
    sendSms: ({ to, message }) => sendSmsViaTwilio({ to, message, env: getVapiVoiceSignupSmsEnvironment() }),
    sendEmail: sendSignupCompletionEmail,
  });
  await recordForwardingSetupSmsDelivery(forwardingSetup, completionDelivery);
  canonical = upsertSignupDashboardRecord({
    ...latestCompletionSignup(attemptId),
    status: "setup_ready",
    reviewRequired: false,
    reviewReasons: [],
    setupFollowupStatus: completionDelivery.status,
    setupFollowupChannels: completionDelivery.channels,
    setupFollowupErrors: completionDelivery.errors,
    setupFollowupAttemptedAt: new Date().toISOString(),
    setupFollowupSentAt: completionDelivery.channels.length ? new Date().toISOString() : "",
  });
  await signupAttempts.updateIfPresent(attemptId, {
    status: "setup_ready",
    stage: "ready",
    detail: "Assistant, phone route, text delivery, and trial verified",
    assignedPhone,
    vapiPhoneNumberId: expectedVapiPhoneId,
    vapiAssistantId: expectedAssistantId,
    reviewRequired: false,
    reviewReasons: [],
    lastErrorCode: null,
    completedAt: new Date(),
  });
  const removedLegacyAliases = removeCompletedSignupLegacyAliases(canonical);
  return {
    ok: true,
    action: "signup_finalized",
    status: "setup_ready",
    assignedNumberEnding: assignedPhone.slice(-4),
    trialAttached: true,
    completionDelivery: completionDelivery.status,
    removedLegacyAliases,
  };
}

let publicNetworkStatsLoader = async () => {
  const [callsAnswered, followUpOpportunities] = await prisma.$transaction([
    prisma.call.count({ where: { status: "COMPLETED" } }),
    prisma.call.count({
      where: {
        OR: [
          { followUpNeeded: true },
          { outcome: { in: ["FOLLOW_UP", "QUOTE_NEEDED", "EMERGENCY"] } },
        ],
      },
    }),
  ]);
  return { callsAnswered, followUpOpportunities };
};

function setPublicNetworkStatsLoaderForTests(loader) {
  if (process.env.NODE_ENV !== "test") throw new Error("Public network stats loader can only be replaced in tests.");
  if (typeof loader !== "function") throw new TypeError("Public network stats loader must be a function.");
  publicNetworkStatsLoader = loader;
}

async function getPublicSignupNetworkStats(now = new Date(), loadStats = publicNetworkStatsLoader) {
  const currentTime = now instanceof Date ? now : new Date(now);
  const { callsAnswered, followUpOpportunities } = await loadStats();

  return {
    callsAnswered,
    followUpOpportunities,
    updatedAt: currentTime.toISOString(),
  };
}

function getTrialPolicyIdentity(signup = {}) {
  const source = String(
    signup.subscriptionId
      || signup.checkoutSessionId
      || signup.ownerEmail
      || `${signup.businessName || ""}:${signup.ownerPhone || signup.businessPhone || ""}`
  ).trim();
  return hashKey(source || "unknown-trial");
}

function getTrialGateRuntimeKeys({ phoneNumberId, phoneNumber } = {}) {
  return [
    String(phoneNumberId || "").trim() ? `trial-voice-gate:phone-id:${String(phoneNumberId).trim()}` : "",
    normalizePhoneForMatch(phoneNumber) ? `trial-voice-gate:number:${normalizePhoneForMatch(phoneNumber)}` : "",
  ].filter(Boolean);
}

function getTrialUsageStateKey(signup = {}) {
  return `trial-usage-state:${getTrialPolicyIdentity(signup)}`;
}

function getTrialReservationKey(signup = {}, businessId) {
  return `trial-call-reservations:${getTrialPolicyIdentity(signup)}:${Number(businessId || 0)}`;
}

function getTrialCallIndexKey(callId) {
  return `trial-call-index:${hashKey(String(callId || ""))}`;
}

function findSignupForBusiness(business, signups = listSignupDashboardRecords()) {
  if (!business) return null;
  const businessName = normalizeForKey(business.name || "");
  const businessPhone = normalizePhoneForMatch(business.phone || "");
  const mappedValues = new Set((business.vapiMappings || []).map((mapping) => normalizePhoneForMatch(mapping.matchValue)).filter(Boolean));
  return signups.find((record) => {
    if (isClosedSignup(record)) return false;
    if (record.businessId) return Number(record.businessId) === Number(business.id);
    const sameName = businessName && normalizeForKey(record.businessName || "") === businessName;
    const samePhone = businessPhone && [
      record.businessPhone,
      record.ownerPhone,
      record.twilioPhoneNumber,
    ].some((value) => normalizePhoneForMatch(value) === businessPhone);
    const sameAiNumber = normalizePhoneForMatch(record.twilioPhoneNumber)
      && mappedValues.has(normalizePhoneForMatch(record.twilioPhoneNumber));
    return sameName && (samePhone || sameAiNumber);
  }) || null;
}

async function findBusinessForSignup(signup = {}) {
  return resolveBusinessForSignup({
    signup,
    db: prisma,
    include: { settings: true, vapiMappings: true },
  });
}

function getTrialFallbackPhone(signup = {}, aiNumber = "") {
  const normalizedAiNumber = normalizePhoneForMatch(aiNumber);
  return [signup.ownerPhone, signup.businessPhone]
    .map((value) => String(value || "").trim())
    .find((value) => value && normalizePhoneForMatch(value) !== normalizedAiNumber) || "";
}

async function ensureTrialBusinessAndMappings(signup, vapiPhone) {
  assertSignupOpen(signup);
  const aiNumber = normalizePhoneForMatch(getVapiPhoneNumber(vapiPhone) || signup.twilioPhoneNumber || "");
  const fallbackPhone = normalizePhoneForMatch(signup.businessPhone || signup.ownerPhone || aiNumber);
  const ownerPhone = String(signup.ownerPhone || signup.businessPhone || fallbackPhone).trim();
  const mappings = [
    { matchType: "phoneNumber", matchValue: aiNumber },
    { matchType: "phoneNumberId", matchValue: String(vapiPhone?.id || "").trim().toLowerCase() },
    { matchType: "assistantId", matchValue: getVapiAssistantId(vapiPhone).toLowerCase() },
  ].filter((mapping) => mapping.matchValue);
  const business = await ensureSignupBusinessBindings({ prisma, signup, mappings, fallbackPhone, ownerPhone });
  persistSignupBusinessId({
    signup,
    businessId: business.id,
    readStore: readSignupDashboardStore,
    writeStore: writeSignupDashboardStore,
  });
  return business;
}

function createAgentRouteError(assessment, fallbackMessage) {
  const error = new Error(fallbackMessage || "The AI number could not be verified against its assistant route.");
  error.statusCode = assessment?.status === "conflict" ? 409 : 502;
  error.code = assessment?.code || "AGENT_ROUTE_VERIFICATION_FAILED";
  return error;
}

async function ensureSignupAgentRoute({ signup, vapiPhone, business } = {}, dependencies = {}) {
  const requestResource = dependencies.requestResource || requestVapiResource;
  const readGate = dependencies.readGate || readTrialGateConfiguration;
  const writeGate = dependencies.writeGate || writeTrialGateConfiguration;
  const expectedAssistantId = String(getVapiAssistantId(vapiPhone) || signup?.vapiAssistantId || "").trim();
  const expectedPhoneNumberId = String(vapiPhone?.id || signup?.vapiPhoneNumberId || "").trim();
  const expectedPhoneNumber = normalizePhoneForMatch(getVapiPhoneNumber(vapiPhone) || signup?.twilioPhoneNumber || "");
  if (!business?.id || !expectedAssistantId || !expectedPhoneNumberId || !expectedPhoneNumber) {
    throw createAgentRouteError(
      { code: "AGENT_ROUTE_EXPECTATION_INCOMPLETE" },
      "The business, assistant, and AI phone must be known before the route can be verified."
    );
  }

  const liveAssistant = await requestResource(`assistant/${encodeURIComponent(expectedAssistantId)}`);
  let livePhone = await requestResource(`phone-number/${encodeURIComponent(expectedPhoneNumberId)}`);
  let setupPending=false;try{setupPending=new URL(getVapiNestedString(livePhone,['server.url','serverUrl'])).pathname===SIGNUP_PENDING_GATE_PATH;}catch{}
  if(setupPending)throw createAgentRouteError({code:'AGENT_SETUP_PENDING_SEPARATE_APPROVAL'},
    'This staged number requires separate protected owner-routing review. It was not activated.');
  const trialGate = await readGate({
    phoneNumberId: expectedPhoneNumberId,
    phoneNumber: { id: expectedPhoneNumberId, number: expectedPhoneNumber },
  });
  const assess = (record) => assessAgentRouteBinding({
    expectedBusinessId: business.id,
    expectedPhoneNumberId,
    expectedPhoneNumber,
    expectedAssistantId,
    livePhoneNumberId: record?.id,
    livePhoneNumber: getVapiPhoneNumber(record),
    liveAssistantId: getVapiAssistantId(record),
    liveServerUrl: getVapiNestedString(record, ["server.url", "serverUrl"]),
    trialGateWebhookUrl: TRIAL_USAGE_GATE_WEBHOOK_URL,
    trialGate,
  });

  let assessment = assess(livePhone);
  let repaired = false;
  if (assessment.action === "attach") {
    await requestResource(`phone-number/${encodeURIComponent(expectedPhoneNumberId)}`, {
      method: "PATCH",
      body: { assistantId: expectedAssistantId },
    });
    repaired = true;
    livePhone = await requestResource(`phone-number/${encodeURIComponent(expectedPhoneNumberId)}`);
    assessment = assess(livePhone);
  }
  if (assessment.status !== "verified") {
    throw createAgentRouteError(
      assessment,
      assessment.code === "AGENT_PHONE_ASSISTANT_CONFLICT"
        ? "This AI number is attached to a different assistant. It was not changed automatically."
        : "The AI number still could not be verified against its assistant route."
    );
  }

  // A protected route executes its saved snapshot, not the provider's current
  // assistant. Refresh only after this exact signup's content has been proved;
  // matching IDs alone must never make an obsolete script appear ready.
  if (assessment.mode === "trial-gate" && signup?.agentContentStatus === "verified") {
    const contentFingerprint = fingerprintAssistantContent(liveAssistant);
    if (String(liveAssistant?.id || "") !== expectedAssistantId
      || !signup.agentContentFingerprint
      || signup.agentContentFingerprint !== contentFingerprint) {
      throw createAgentRouteError({ code: "AGENT_GATE_CONTENT_UNVERIFIED" },
        "The protected call gate cannot refresh an assistant without exact content verification.");
    }
    const snapshot = sanitizeTransientAssistant(liveAssistant, {
      maxDurationSeconds: trialGate.assistantMaxSeconds || DEFAULT_MAX_CALL_SECONDS,
    });
    if (snapshot.server && typeof snapshot.server === "object") delete snapshot.server.secret;
    if (JSON.stringify(trialGate.assistantSnapshot) !== JSON.stringify(snapshot)) {
      await writeGate({ ...trialGate, assistantSnapshot: snapshot,
        assistantContentFingerprint: contentFingerprint,
        assistantSnapshotVerifiedAt: new Date().toISOString() });
      const persisted = await readGate({ phoneNumberId: expectedPhoneNumberId,
        phoneNumber: { id: expectedPhoneNumberId, number: expectedPhoneNumber } });
      if (!persisted || persisted.assistantId !== expectedAssistantId
        || persisted.phoneNumberId !== expectedPhoneNumberId
        || persisted.businessId !== business.id
        || fingerprintAssistantContent(persisted.assistantSnapshot) !== contentFingerprint) {
        throw createAgentRouteError({ code: "AGENT_GATE_SNAPSHOT_READBACK_FAILED" },
          "The protected call gate's updated script could not be verified.");
      }
    }
  }

  const verifiedAt = new Date().toISOString();
  const fields = {
    agentRouteBindingStatus: "verified",
    agentRouteBindingMode: assessment.mode,
    agentRouteBindingFingerprint: assessment.fingerprint,
    agentRouteBindingVerifiedAt: verifiedAt,
    agentRouteBindingRepairedAt: repaired ? verifiedAt : signup?.agentRouteBindingRepairedAt || "",
    agentRouteBindingErrorCode: "",
  };
  return {
    assessment,
    fields,
    repaired,
    vapiPhone: livePhone,
  };
}

async function testSignupAgentBeforeDelivery({ signup, vapiPhone, smsRouting = null, force = false, normalizedPayload = null } = {}) {
  if (!signup?.ownerEmail) {
    const error = new Error("A stored signup is required before the agent delivery test can run.");
    error.statusCode = 409;
    error.code = "AGENT_TEST_SIGNUP_MISSING";
    throw error;
  }

  const aiNumber = normalizePhoneForMatch(getVapiPhoneNumber(vapiPhone) || signup.twilioPhoneNumber || "");
  const assistantId = getVapiAssistantId(vapiPhone) || String(signup.vapiAssistantId || "").trim();
  let storedSignup = upsertSignupDashboardRecord({
    ...signup,
    twilioPhoneNumber: aiNumber,
    vapiPhoneNumberId: String(vapiPhone?.id || signup.vapiPhoneNumberId || "").trim(),
    vapiAssistantId: assistantId,
  });
  try {
    const liveAssistant = await requestVapiResource(`assistant/${encodeURIComponent(assistantId)}`);
    let exactSignupPayload = normalizedPayload && typeof normalizedPayload === "object"
      ? normalizedPayload
      : null;
    const signupAttemptId = String(storedSignup.signupAttemptId || "").trim();
    if (!exactSignupPayload && signupAttemptId) {
      const attempt = await prisma.signupAttempt.findUnique({ where: { eventKey: signupAttemptId } });
      if (!attempt?.payload || typeof attempt.payload !== "object") {
        const error = new Error("The complete verified signup answers are unavailable for assistant verification.");
        error.statusCode = 409;
        error.code = "AGENT_SIGNUP_SOURCE_MISSING";
        throw error;
      }
      exactSignupPayload = attempt.payload;
    }
    const normalizedSignupPayload = exactSignupPayload
      ? normalizeSignupProvisioningPayload(exactSignupPayload, {
        signingSecret: getProvisioningSigningSecret(),
        defaultRegion: process.env.TWILIO_DEFAULT_CANADIAN_REGION || "ON",
      })
      : null;
    const resourceName = getVapiAssistantName(liveAssistant) || "My AI PA Agent";
    const expectedConfig = normalizedSignupPayload
      ? buildSignupAssistantConfig(normalizedSignupPayload, {
        assignedPhone: aiNumber,
        resourceName,
      })
      : buildExpectedSignupAssistantConfig(storedSignup, {
        assignedPhone: aiNumber,
        resourceName,
      });
    let durableReceipt = null;
    try {
      const accountKey = buildProvisioningAccountKey(
        storedSignup.ownerEmail,
        storedSignup.ownerPhone || storedSignup.businessPhone,
        normalizedSignupPayload?.provisioning?.businessKey ? storedSignup.businessName : undefined
      );
      durableReceipt = await readProvisioningStep({
        prisma,
        kind: "vapi-assistant",
        idempotencyKey: accountKey,
      });
    } catch (_error) {
      durableReceipt = null;
    }
    let content = assessSignupAssistantContentWithReceipt({
      expectedConfig,
      liveAssistant,
      durableReceipt,
      assistantId,
    });
    const publishedDetails = await publishedBusinessRevision({ prisma, signup: storedSignup });
    if (publishedDetails) {
      content = { ...content, passed: !publishedDetails.pending && publishedDetails.contentFingerprint === fingerprintAssistantContent(liveAssistant),
        liveFingerprint: fingerprintAssistantContent(liveAssistant), verificationSource: 'verified_business_details_revision' };
    }
    if (!content.passed) {
      const error = new Error("The live assistant script does not match the customer's saved signup answers.");
      error.statusCode = 409;
      error.code = "AGENT_CONTENT_MISMATCH";
      throw error;
    }
    storedSignup = upsertSignupDashboardRecord({
      ...storedSignup,
      agentContentStatus: "verified",
      agentContentFingerprint: content.liveFingerprint,
      agentContentVerifiedAt: new Date().toISOString(),
      agentContentVerificationSource: normalizedSignupPayload && content.verificationSource === "dashboard_reconstruction"
        ? "durable_signup_payload"
        : content.verificationSource,
      agentContentErrorCode: "",
    });
  } catch (error) {
    upsertSignupDashboardRecord({
      ...storedSignup,
      agentContentStatus: "failed",
      agentContentFingerprint: "",
      agentContentVerifiedAt: "",
      agentContentErrorCode: String(error?.code || "AGENT_CONTENT_VERIFICATION_FAILED").slice(0, 120),
      status: "agent_testing",
      setupReadyBlockedReason: "ASSISTANT_CONTENT_MISMATCH",
    });
    throw error;
  }
  const business = await ensureTrialBusinessAndMappings(storedSignup, {
    ...(vapiPhone || {}),
    id: String(vapiPhone?.id || storedSignup.vapiPhoneNumberId || "").trim(),
    number: aiNumber,
    assistantId,
  });
  let route;
  try {
    route = await ensureSignupAgentRoute({ signup: storedSignup, vapiPhone, business });
    storedSignup = upsertSignupDashboardRecord({ ...storedSignup, businessId: business.id, ...route.fields });
  } catch (error) {
    upsertSignupDashboardRecord({
      ...storedSignup,
      agentRouteBindingStatus: "failed",
      agentRouteBindingVerifiedAt: "",
      agentRouteBindingErrorCode: String(error?.code || "AGENT_ROUTE_VERIFICATION_FAILED").slice(0, 120),
    });
    throw error;
  }

  const currentRouting = smsRouting || await safelyProvisionIsolatedSmsForSignup({
    signupAttemptId: signup.signupAttemptId,
    ownerEmail: signup.ownerEmail,
    assistantId,
    aiNumber,
    ownerNumber: signup.ownerPhone || signup.businessPhone,
  });
  const routingFields = {
    smsRoutingStatus: currentRouting.healthy ? "healthy" : currentRouting.skipped ? "waiting" : "failed",
    smsRoutingProviderCode: currentRouting.healthy ? "" : currentRouting.providerCode || "",
    smsRoutingProviderStatus: currentRouting.healthy ? 0 : currentRouting.providerStatus || 0,
    smsRoutingProviderDetail: currentRouting.healthy ? "" : currentRouting.providerDetail || "",
    smsRoutingReadinessDiagnostic: currentRouting.healthy ? null : safeReadinessDiagnostic(currentRouting.readinessDiagnostic),
    smsNotificationMode: currentRouting.notificationMode || 'draft_only',
    smsRoutingToolId: currentRouting.toolId || "",
    smsRoutingToolName: currentRouting.toolName || "",
    smsRoutingVerifiedAt: currentRouting.healthy ? new Date().toISOString() : "",
    smsRoutingError: currentRouting.skipped ? currentRouting.reason : currentRouting.healthy ? "" : currentRouting.error || "Vapi read-back did not verify isolated routing.",
  };
  storedSignup = upsertSignupDashboardRecord({ ...storedSignup, ...routingFields });
  if (!currentRouting.healthy) {
    const error = new Error("The agent was built, but protected owner and customer text routing did not pass.");
    error.statusCode = 502;
    error.code = "AGENT_TEST_ROUTING_NOT_READY";
    error.providerCode = currentRouting.providerCode;
    error.providerStatus = currentRouting.providerStatus;
    error.providerDetail = currentRouting.providerDetail;
    error.readinessDiagnostic = safeReadinessDiagnostic(currentRouting.readinessDiagnostic);
    error.signupAttemptId=storedSignup.signupAttemptId;
    error.businessName=storedSignup.businessName;
    if(error.readinessDiagnostic){error.code=error.readinessDiagnostic.code;error.provider='myaipa';}
    throw error;
  }

  const signupAttemptId = String(signup.signupAttemptId || "").trim();
  const signupRecords = listSignupDashboardRecords();
  storedSignup = signupRecords.find((record) => (
    signupAttemptId && String(record.signupAttemptId || "").trim() === signupAttemptId
  )) || (!signupAttemptId ? signupRecords.find((record) => (
    String(record.ownerEmail || "").trim().toLowerCase() === String(signup.ownerEmail || "").trim().toLowerCase()
  )) : null) || storedSignup;

  const persist = (fields) => {
    storedSignup = upsertSignupDashboardRecord({ ...storedSignup, ...fields });
    return storedSignup;
  };
  const result = await runAgentTextTest({
    signup: storedSignup,
    force,
    sendSms: (request) => dispatchSignupSms({ prisma, identity: storedSignup.signupAttemptId || storedSignup.businessId, purpose: "agent-test", request, sendSms: sendSmsViaTwilio }),
    fetchMessageStatus: (sid) => fetchSmsStatusViaTwilio({ sid }),
    persist,
  });
  const finalRecords = listSignupDashboardRecords();
  const finalSignup = finalRecords.find((record) => (
    signupAttemptId && String(record.signupAttemptId || "").trim() === signupAttemptId
  )) || (!signupAttemptId ? finalRecords.find((record) => (
    String(record.ownerEmail || "").trim().toLowerCase() === String(signup.ownerEmail || "").trim().toLowerCase()
  )) : null) || storedSignup;
  const readiness = buildAgentReadiness({
    signup: finalSignup,
    business: await prisma.business.findUnique({ where: { id: business.id }, include: { settings: true, vapiMappings: true } }),
  });
  if (!readiness.passed) {
    if (result.pending) {
      upsertSignupDashboardRecord({
        ...finalSignup,
        status: "agent_testing",
        setupReadyBlockedReason: "WAITING_FOR_CONFIRMED_TEXT_DELIVERY",
      });
      return {
        ...result,
        readiness,
        businessId: business.id,
        routeMode: route.assessment.mode,
        routeRepaired: route.repaired,
      };
    }
    const error = new Error("The agent did not pass every pre-delivery readiness check.");
    error.statusCode = 502;
    error.code = "AGENT_TEST_READINESS_INCOMPLETE";
    throw error;
  }
  const readyAt = new Date().toISOString();
  upsertSignupDashboardRecord({
    ...finalSignup,
    status: "setup_ready",
    agentTestPassedAt: readyAt,
    setupReadyAt: finalSignup.setupReadyAt || readyAt,
  });
  return {
    ...result,
    readiness,
    businessId: business.id,
    routeMode: route.assessment.mode,
    routeRepaired: route.repaired,
  };
}

const agentTextTestContinuationLocks = new Map();

async function pollPendingSignupCompletionMessages() {
  const pending=listSignupDashboardRecords().filter(s=>!isClosedSignup(s)&&s.signupAttemptId&&s.setupFollowupSmsSid
    &&['accepted','queued','sending','sent'].includes(s.setupFollowupSmsProviderStatus));
  pending.sort((a,b)=>String(a.setupFollowupSmsPolledAt||'').localeCompare(String(b.setupFollowupSmsPolledAt||'')));
  for(const signup of pending.slice(0,10)){
    upsertSignupDashboardRecord({...signup,setupFollowupSmsPolledAt:new Date().toISOString()});
    let result;
    try{result=await fetchSmsStatusViaTwilio({sid:signup.setupFollowupSmsSid,env:getVapiVoiceSignupSmsEnvironment()});}
    catch(error){
      // A read outage is not a failed delivery and cannot authorize a resend.
      // Rotate this record so it cannot starve the rest of the bounded batch.
      const latest=listSignupDashboardRecords().find(s=>s.signupAttemptId===signup.signupAttemptId&&!isClosedSignup(s));
      if(latest)upsertSignupDashboardRecord({...latest,setupFollowupSmsLookupError:String(error.code||'TWILIO_STATUS_LOOKUP_UNAVAILABLE').slice(0,100)});
      continue;
    }
    const current=latestCompletionSignup(signup.signupAttemptId);
    if(current.setupFollowupSmsSid!==signup.setupFollowupSmsSid)continue;
    const fields=completionDeliveryUpdate(current,{MessageSid:signup.setupFollowupSmsSid,MessageStatus:result.status,ErrorCode:result.errorCode});
    upsertSignupDashboardRecord({...current,...fields,setupFollowupSmsPolledAt:new Date().toISOString()});
  }
}

async function pollPendingSignupAgentTests() {
  const pending = listSignupDashboardRecords().filter((record) => (
    record.signupAttemptId && record.ownerEmail
    && ["awaiting_owner_delivery", "awaiting_customer_delivery"].includes(record.agentTestStatus)
    && record.status === "agent_testing"
  ));
  // Rotate the bounded batch by last check so one unavailable message cannot
  // starve later signups. Never select a different attempt by email.
  pending.sort((a, b) => String(a.agentTestPolledAt || "").localeCompare(String(b.agentTestPolledAt || "")));
  for (const signup of pending.slice(0, 10)) {
    upsertSignupDashboardRecord({ ...signup, agentTestPolledAt: new Date().toISOString() });
    await continueSignupAgentTextTestAfterDelivery(signup.ownerEmail, signup.signupAttemptId);
  }
}

async function continueSignupAgentTextTestAfterDelivery(ownerEmail, signupAttemptId = "") {
  const key = String(ownerEmail || "").trim().toLowerCase();
  if (!key) return null;
  const expectedAttemptId = String(signupAttemptId || "").trim();
  const lockKey = expectedAttemptId || key;
  if (agentTextTestContinuationLocks.has(lockKey)) return agentTextTestContinuationLocks.get(lockKey);

  const continuation = (async () => {
    let storedSignup = listSignupDashboardRecords().find((record) => (
      expectedAttemptId && String(record.signupAttemptId || "").trim() === expectedAttemptId
    )) || (!expectedAttemptId ? listSignupDashboardRecords().find((record) => (
      String(record.ownerEmail || "").trim().toLowerCase() === key
    )) : null);
    if (!storedSignup) return null;
    const persist = (fields) => {
      storedSignup = upsertSignupDashboardRecord({ ...storedSignup, ...fields });
      return storedSignup;
    };
    const result = await runAgentTextTest({
      signup: storedSignup,
      sendSms: (request) => dispatchSignupSms({ prisma, identity: storedSignup.signupAttemptId || storedSignup.businessId, purpose: "agent-test", request, sendSms: sendSmsViaTwilio }),
      fetchMessageStatus: (sid) => fetchSmsStatusViaTwilio({ sid }),
      persist,
    });
    const latestRecords = listSignupDashboardRecords();
    const latestSignup = latestRecords.find((record) => (
      expectedAttemptId && String(record.signupAttemptId || "").trim() === expectedAttemptId
    )) || (!expectedAttemptId ? latestRecords.find((record) => (
      String(record.ownerEmail || "").trim().toLowerCase() === key
    )) : null) || storedSignup;
    const businessId = Number(latestSignup.businessId || 0);
    const business = businessId
      ? await prisma.business.findUnique({ where: { id: businessId }, include: { settings: true, vapiMappings: true } })
      : null;
    const readiness = buildAgentReadiness({ signup: latestSignup, business });
    if (readiness.passed) {
      const readyAt = new Date().toISOString();
      // A duplicate delivered/read callback must not demote an already-finalized
      // setup. This saved row has already passed the central routing proof guard.
      const alreadyFinalized=latestSignup.status==='setup_ready'
        && ['sent','delivered'].includes(String(latestSignup.setupFollowupStatus||''));
      upsertSignupDashboardRecord({
        ...latestSignup,
        status: alreadyFinalized ? 'setup_ready' : "agent_testing",
        agentTestStatus: "passed",
        agentTestPassedAt: readyAt,
        setupReadyBlockedReason: alreadyFinalized ? '' : "FINALIZATION_CHECKS_PENDING",
      });
      if (expectedAttemptId && isContactVerified(latestSignup) && latestSignup.reviewRequired !== true
        && !["sent", "delivered"].includes(String(latestSignup.setupFollowupStatus || ""))) {
        // Reuse the existing guarded/idempotent finalizer; do not invent a
        // second provisioning path when the callback or polling completes.
        await finalizeSignupAfterAgentTestByOperationalTarget(
          hashOperationalTarget(signupOperationalIdentity(latestSignup)), expectedAttemptId
        );
      }
    }
    return { ...result, readiness };
  })().finally(() => {
    agentTextTestContinuationLocks.delete(lockKey);
  });
  agentTextTestContinuationLocks.set(lockKey, continuation);
  return continuation;
}

async function getTrialCallUsage(signup, businessId, db = prisma) {
  const lifecycle = getTrialLifecycle(signup);
  if (!businessId || !lifecycle.startAt) {
    return { usedSeconds: 0, callCount: 0, averageCallSeconds: 0 };
  }
  const startedAt = {
    gte: new Date(lifecycle.startAt),
    ...(lifecycle.endAt ? { lte: new Date(lifecycle.endAt) } : {}),
  };
  const key = getTrialReservationKey(signup, businessId);
  if (privateQa.isPrivateAccount(key)) {
    const [usage] = await privateQa.readUsage(db, key, businessId, startedAt.gte, startedAt.lte || null);
    const usedSeconds = Number(usage.usedSeconds), callCount = Number(usage.callCount);
    return { usedSeconds, callCount, averageCallSeconds: callCount ? Math.max(1, Math.round(usedSeconds / callCount)) : 0 };
  }
  const aggregate = await db.call.aggregate({
    where: {
      businessId: Number(businessId),
      externalProvider: "vapi",
      startedAt,
    },
    _sum: { durationSec: true },
    _count: { _all: true },
  });
  const usedSeconds = Math.max(0, Math.floor(Number(aggregate?._sum?.durationSec || 0)));
  const callCount = Math.max(0, Math.floor(Number(aggregate?._count?._all || 0)));
  return {
    usedSeconds,
    callCount,
    averageCallSeconds: callCount ? Math.max(1, Math.round(usedSeconds / callCount)) : 0,
  };
}

async function getTrialUsedSeconds(signup, businessId, db = prisma) {
  return (await getTrialCallUsage(signup, businessId, db)).usedSeconds;
}

function accountLimitSeconds(signup, businessId) {
  return privateQa.productionLimit(signup, businessId, getTrialReservationKey(signup, businessId), TRIAL_USAGE_LIMIT_SECONDS);
}

async function getTrialUsageSnapshot(signup, businessId) {
  const lifecycle = getTrialLifecycle(signup);
  const callUsage = businessId
    ? await getTrialCallUsage(signup, businessId)
    : { usedSeconds: 0, callCount: 0, averageCallSeconds: 0 };
  const usage = getTrialUsage({
    usedSeconds: callUsage.usedSeconds,
    warningSeconds: TRIAL_USAGE_WARNING_SECONDS,
    limitSeconds: accountLimitSeconds(signup, businessId),
    completionReserveSeconds: TRIAL_USAGE_COMPLETION_RESERVE_SECONDS,
  });
  const planningCallSeconds = callUsage.averageCallSeconds || 96;
  const estimatedCallsRemaining = usage.newCallsPaused
    ? 0
    : Math.max(0, Math.floor(usage.newCallSecondsRemaining / planningCallSeconds));
  const state = await prisma.runtimeStore.findUnique({ where: { key: getTrialUsageStateKey(signup) } }).catch(() => null);
  return {
    enabled: TRIAL_USAGE_LIMIT_ENABLED,
    lifecycle: lifecycle.state,
    subscriptionStatus: lifecycle.status,
    trialStartAt: lifecycle.startAt ? new Date(lifecycle.startAt).toISOString() : null,
    trialEndAt: lifecycle.endAt ? new Date(lifecycle.endAt).toISOString() : null,
    ...usage,
    callCount: callUsage.callCount,
    averageCallMinutes: callUsage.averageCallSeconds
      ? Number((callUsage.averageCallSeconds / 60).toFixed(1))
      : 1.6,
    estimatedCallsRemaining,
    fallbackRoutingReady: Boolean(buildTrialFallbackDestination({
      fallbackPhone: getTrialFallbackPhone(signup, signup.twilioPhoneNumber), aiPhone: signup.twilioPhoneNumber,
      blockedNumbers: [signup.ownerPhone, signup.businessPhone],
    })),
    warningSentAt: state?.data?.warningSentAt || null,
    fifteenRemainingSentAt: state?.data?.fifteenRemainingSentAt || null,
    fiveRemainingSentAt: state?.data?.fiveRemainingSentAt || null,
    limitSentAt: state?.data?.limitSentAt || null,
  };
}

async function writeTrialGateConfiguration(config) {
  const keys = getTrialGateRuntimeKeys(config);
  if (!keys.length) throw new Error("Trial gate configuration requires a Vapi phone number id or phone number.");
  // Readers now require both aliases to agree. Publish them atomically so a
  // normal refresh cannot expose a half-prepared / half-active route.
  await prisma.$transaction(async (tx) => {
    for (const key of keys) {
      await tx.runtimeStore.upsert({
        where: { key },
        update: { data: config },
        create: { key, data: config },
      });
    }
  }, { maxWait: 500, timeout: 3000 });
  return config;
}

async function readTrialGateConfiguration(call = {}) {
  const keys = getTrialGateRuntimeKeys({
    phoneNumberId: call.phoneNumberId || call.phoneNumber?.id,
    phoneNumber: call.phoneNumber?.number || call.phoneNumber?.twilioPhoneNumber || call.destination?.number || call.to,
  });
  if (!keys.length) return null;
  const rows = await prisma.runtimeStore.findMany({ where: { key: { in: keys } } });
  if (!rows.length) return null;
  const phoneId = String(call.phoneNumberId || call.phoneNumber?.id || "");
  const number = normalizePhoneForMatch(call.phoneNumber?.number || call.phoneNumber?.twilioPhoneNumber || call.destination?.number || call.to);
  const identity = (data) => JSON.stringify([data.status, data.businessId, data.assistantId, data.phoneNumberId,
    normalizePhoneForMatch(data.phoneNumber), data.subscriptionId || "", data.signupAttemptId || "", data.businessKey || ""]);
  const first = rows[0].data;
  const aliases = first ? getTrialGateRuntimeKeys(first) : [];
  const missing = aliases.filter(key => !rows.some(row => row.key === key));
  if (missing.length) rows.push(...await prisma.runtimeStore.findMany({ where: { key: { in: missing } } }));
  if (!first || aliases.some(key => !rows.some(row => row.key === key)) || rows.some(({ data }) => !data || identity(data) !== identity(first)
    || (phoneId && String(data.phoneNumberId) !== phoneId)
    || (number && normalizePhoneForMatch(data.phoneNumber) !== number))) {
    throw Object.assign(new Error("Saved voice route aliases do not agree on one exact phone and assistant."), { code: "VOICE_ROUTE_IDENTITY_UNPROVEN" });
  }
  return first;
}

async function configureTrialGateForSignup(signup, phoneInventory = null) {
  if (!TRIAL_USAGE_LIMIT_ENABLED) return { configured: false, skipped: true, reason: "disabled" };
  const lifecycle = getTrialLifecycle(signup);
  if (lifecycle.state !== "trial" && !privateQa.mondayPaidCandidate(signup)) return { configured: false, skipped: true, reason: lifecycle.state };
  const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
  if (!aiNumber) return { configured: false, skipped: true, reason: "missing-ai-number" };

  const phones = phoneInventory || await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
  const phone = phones.find((record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === aiNumber);
  if (!phone?.id) return { configured: false, skipped: true, reason: "vapi-phone-not-found" };

  const existingConfig = await readTrialGateConfiguration({
    phoneNumberId: phone.id,
    phoneNumber: { id: phone.id, number: aiNumber },
  });
  assertTrialGateOwnership(signup, existingConfig, listSignupDashboardRecords());
  const attached = getVapiAssistantId(phone);
  const restore = privateQa.mondayRestore(existingConfig, signup, attached);
  if (!restore && lifecycle.state === 'paid') return {configured:false, skipped:true, reason:'paid'};
  if (restore) {
    if (lifecycle.state === 'trial') {
      const usage = await getTrialUsageSnapshot(signup, existingConfig.businessId);
      if (!usage.trialStartAt || !usage.trialEndAt || usage.newCallsPaused !== false ||
          !(usage.newCallSecondsRemaining >= TRIAL_USAGE_MIN_CALL_SECONDS)) {
        return {configured:false, skipped:true, reason:'live-capacity-unavailable', businessId:existingConfig.businessId};
      }
    }
    assertRoutableGate(signup, {...existingConfig, assistantId:signup.vapiAssistantId}, listSignupDashboardRecords());
    const enrolled = await require('./newSignupAutomaticNotifications').newSignupAutomaticPolicy({
      prisma, signup, assistantId:signup.vapiAssistantId, aiNumber,
    });
    if (!enrolled || process.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED !== 'true'
        || process.env.SMS_NOTIFICATION_DISPATCH_ENABLED !== 'true') throw new Error('MONDAY_SMS_NOT_READY');
  } else if (privateQa.isDedicatedRoute(existingConfig, phone.id, attached)
      && normalizePhoneForMatch(existingConfig.phoneNumber) === aiNumber) {
    return { configured: false, skipped: true, reason: 'dedicated-native-qa', businessId: existingConfig.businessId };
  }
  const currentAssistantId = restore ? signup.vapiAssistantId : attached;
  const target = {
    ...existingConfig,
    businessId: existingConfig?.businessId || signup.businessId,
    subscriptionId: signup.subscriptionId || existingConfig?.subscriptionId || "",
    phoneNumberId: phone.id,
    phoneNumber: aiNumber,
    assistantId: currentAssistantId || existingConfig?.assistantId,
  };
  const checkLivePhone = () => verifyCurrentRoute(phone, id =>
    requestVapiResource(`phone-number/${encodeURIComponent(String(id))}`));
  if (!restore && existingConfig?.assistantId) {
    assertRoutableGate(signup, existingConfig, listSignupDashboardRecords());
  }
  if (!currentAssistantId && existingConfig?.assistantId) {
    // CRM binding ownership must be proven before any provider route mutation.
    const business = await ensureTrialBusinessAndMappings(signup, {
      ...phone,
      assistantId: existingConfig.assistantId,
    });
    const currentServerUrl = getVapiNestedString(phone, ["server.url", "serverUrl"]);
    const protectedHooks = withCallSetupFailureHook(phone.hooks);
    const hooksChanged = JSON.stringify(protectedHooks) !== JSON.stringify(phone.hooks || []);
    assertRoutableGate(signup, { ...target, businessId: business.id }, listSignupDashboardRecords());
    if (currentServerUrl !== TRIAL_USAGE_GATE_WEBHOOK_URL || hooksChanged) {
      if (!getVapiWebhookSecret()) throw new Error("Trial webhook authentication missing.");
      await checkLivePhone();
      await requestVapiResource(`phone-number/${encodeURIComponent(String(phone.id))}`, {
        method: "PATCH",
        body: {
          assistantId: null,
          squadId: null,
          server: {
            url: TRIAL_USAGE_GATE_WEBHOOK_URL,
            secret: getVapiWebhookSecret(),
          },
          ...(hooksChanged ? { hooks: protectedHooks } : {}),
        },
      });
    }
    const current = {
      ...existingConfig,
      businessKey: signupBusinessKey(signup),
      signupAttemptId: signup.signupAttemptId,
      businessId: business.id,
      subscriptionId: signup.subscriptionId || existingConfig.subscriptionId || "",
      ownerEmail: signup.ownerEmail || existingConfig.ownerEmail || "",
      fallbackPhone: getTrialFallbackPhone(signup, aiNumber) || existingConfig.fallbackPhone || "",
      status: "active",
      verifiedAt: new Date().toISOString(),
    };
    await writeTrialGateConfiguration(current);
    const routeVerifiedAt = new Date().toISOString();
    upsertSignupDashboardRecord({
      ...signup,
      ownerEmail: signup.ownerEmail || "",
      agentRouteBindingStatus: "verified",
      agentRouteBindingMode: "trial-gate",
      agentRouteBindingFingerprint: buildAgentRouteFingerprint({
        mode: "trial-gate",
        businessId: business.id,
        phoneNumberId: phone.id,
        aiNumber,
        assistantId: existingConfig.assistantId,
      }),
      agentRouteBindingVerifiedAt: routeVerifiedAt,
      agentRouteBindingErrorCode: "",
    });
    return { configured: true, reused: true, businessId: business.id, phoneNumberId: phone.id };
  }
  if (!currentAssistantId) {
    return { configured: false, skipped: true, reason: "dynamic-phone-missing-gate-backup" };
  }

  if (String(signup.vapiPhoneNumberId || "") !== String(phone.id) || signup.vapiAssistantId !== currentAssistantId) {
    throw createAgentRouteError({status:"conflict", code:"TRIAL_GATE_ROUTE_CONFLICT"});
  }
  const assistant = await requestVapiResource(`assistant/${encodeURIComponent(currentAssistantId)}`);
  if (restore) privateQa.assertMondayAssistant(assistant);
  const assistantMaxSeconds = Math.min(
    DEFAULT_MAX_CALL_SECONDS,
    Math.max(TRIAL_USAGE_MIN_CALL_SECONDS, Number(assistant.maxDurationSeconds || DEFAULT_MAX_CALL_SECONDS))
  );
  const assistantSnapshot = sanitizeTransientAssistant(assistant, {
    maxDurationSeconds: assistantMaxSeconds,
  });
  if (assistantSnapshot.server && typeof assistantSnapshot.server === "object") {
    delete assistantSnapshot.server.secret;
  }
  const business = await ensureTrialBusinessAndMappings(signup, restore ? {...phone, assistantId:currentAssistantId} : phone);
  const config = {
    version: 1,
    businessKey: signupBusinessKey(signup),
    signupAttemptId: signup.signupAttemptId,
    status: "active",
    businessId: business.id,
    subscriptionId: signup.subscriptionId || "",
    ownerEmail: signup.ownerEmail || "",
    phoneNumberId: String(phone.id),
    phoneNumber: aiNumber,
    fallbackPhone: getTrialFallbackPhone(signup, aiNumber),
    assistantId: currentAssistantId,
    assistantMaxSeconds,
    assistantSnapshot,
    preparedAt: new Date().toISOString(),
  };

  const webhookSecret = getVapiWebhookSecret();
  if (!webhookSecret) throw new Error("Vapi webhook authentication must be configured before enabling trial limits.");
  assertRoutableGate(signup, config, listSignupDashboardRecords());
  await checkLivePhone();
  // Publish a usable gate before traffic can reach it. If the provider times
  // out, both the original direct route and the webhook have the same owner.
  await writeTrialGateConfiguration(config);
  await requestVapiResource(`phone-number/${encodeURIComponent(String(phone.id))}`, {
    method: "PATCH",
    body: {
      assistantId: null,
      squadId: null,
      hooks: withCallSetupFailureHook(phone.hooks),
      server: {
        url: TRIAL_USAGE_GATE_WEBHOOK_URL,
        secret: webhookSecret,
      },
    },
  });

  const activated = { ...config, status: "active", activatedAt: new Date().toISOString() };
  await writeTrialGateConfiguration(activated);
  upsertSignupDashboardRecord({
    ...signup,
    subscriptionId: signup.subscriptionId || "",
    ownerEmail: signup.ownerEmail || "",
    trialUsageGateStatus: "active",
    trialUsageGateActivatedAt: activated.activatedAt,
    agentRouteBindingStatus: "verified",
    agentRouteBindingMode: "trial-gate",
    agentRouteBindingFingerprint: buildAgentRouteFingerprint({
      mode: "trial-gate",
      businessId: business.id,
      phoneNumberId: phone.id,
      aiNumber,
      assistantId: currentAssistantId,
    }),
    agentRouteBindingVerifiedAt: activated.activatedAt,
    agentRouteBindingErrorCode: "",
    trialUsageLimitMinutes: Number((accountLimitSeconds(signup, business.id) / 60).toFixed(1)),
    trialUsageWarningMinutes: Number((TRIAL_USAGE_WARNING_SECONDS / 60).toFixed(1)),
    trialUsageCompletionReserveMinutes: Number((TRIAL_USAGE_COMPLETION_RESERVE_SECONDS / 60).toFixed(1)),
  });
  return { configured: true, reused: false, businessId: business.id, phoneNumberId: phone.id };
}

async function claimTrialUsageMilestone(signup, milestone, usage) {
  const key = getTrialUsageStateKey(signup);
  const fields = {
    warning: ["warningSentAt", "warningClaimedAt", "warningLastError"],
    "fifteen-remaining": ["fifteenRemainingSentAt", "fifteenRemainingClaimedAt", "fifteenRemainingLastError"],
    "five-remaining": ["fiveRemainingSentAt", "fiveRemainingClaimedAt", "fiveRemainingLastError"],
    limit: ["limitSentAt", "limitClaimedAt", "limitLastError"],
  };
  const [field, claimField] = fields[milestone] || fields.warning;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS lock_result`;
    const row = await tx.runtimeStore.findUnique({ where: { key } });
    const data = row?.data && typeof row.data === "object" ? row.data : {};
    if (data[field]) return { claimed: false, reason: "already-sent" };
    const claimedAt = Number(new Date(data[claimField] || 0).getTime());
    if (claimedAt && claimedAt > Date.now() - 10 * 60 * 1000) {
      return { claimed: false, reason: "already-processing" };
    }
    const next = {
      ...data,
      [claimField]: new Date().toISOString(),
      lastUsageSeconds: usage.usedSeconds,
      updatedAt: new Date().toISOString(),
    };
    await tx.runtimeStore.upsert({
      where: { key },
      update: { data: next },
      create: { key, data: next },
    });
    return { claimed: true, key, data: next };
  });
}

async function finishTrialUsageMilestone({ key, milestone, result, error }) {
  const fields = {
    warning: ["warningSentAt", "warningLastError"],
    "fifteen-remaining": ["fifteenRemainingSentAt", "fifteenRemainingLastError"],
    "five-remaining": ["fiveRemainingSentAt", "fiveRemainingLastError"],
    limit: ["limitSentAt", "limitLastError"],
  };
  const [field, errorField] = fields[milestone] || fields.warning;
  const row = await prisma.runtimeStore.findUnique({ where: { key } });
  const data = row?.data && typeof row.data === "object" ? row.data : {};
  const next = {
    ...data,
    ...(result?.sent ? { [field]: new Date().toISOString(), [errorField]: "" } : { [errorField]: error?.message || "Notification was not sent." }),
    lastNotificationChannels: result?.channels || [],
    updatedAt: new Date().toISOString(),
  };
  await prisma.runtimeStore.upsert({
    where: { key },
    update: { data: next },
    create: { key, data: next },
  });
}

async function deliverTrialUsageNotification(signup, milestone, usage) {
  const notification = buildTrialUsageNotification({
    milestone,
    businessName: signup.businessName,
    trialEndAt: signup.trialEndAt || signup.currentPeriodEndAt || signup.periodEndAt,
    usage,
    dashboardUrl: `${FRONTEND_APP_URL}/#/dashboard`,
  });
  const channels = [];
  const errors = [];
  const ownerPhone = String(signup.ownerPhone || signup.businessPhone || "").trim();
  if (ownerPhone) {
    try {
      const sms = await sendSmsViaTwilio({ to: ownerPhone, message: notification.text });
      if (!sms.mocked) channels.push("sms");
    } catch (error) {
      errors.push(`SMS: ${error?.message || "failed"}`);
    }
  }

  const emailConfig = getEmailTransportConfig();
  if (signup.ownerEmail && emailConfig) {
    try {
      const transporter = nodemailer.createTransport(emailConfig.transport);
      await transporter.sendMail({
        from: emailConfig.from,
        to: signup.ownerEmail,
        subject: notification.subject,
        text: notification.text,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a;max-width:640px"><h1>${escapeHtml(notification.subject)}</h1><p>${escapeHtml(notification.text)}</p></div>`,
      });
      channels.push("email");
    } catch (error) {
      errors.push(`Email: ${error?.message || "failed"}`);
    }
  }

  if (!channels.length) {
    const error = new Error(errors.join("; ") || "No trial notification channel is configured.");
    error.code = "TRIAL_NOTIFICATION_NOT_SENT";
    throw error;
  }
  return { sent: true, channels };
}

async function evaluateTrialUsageForSignup(signup, businessId) {
  if (!TRIAL_USAGE_LIMIT_ENABLED || !signup || !businessId) return null;
  const lifecycle = getTrialLifecycle(signup);
  if (!["trial", "ended"].includes(lifecycle.state)) return null;
  const snapshot = await getTrialUsageSnapshot(signup, businessId);
  const pending = getPendingTrialMilestone({
    usedSeconds: snapshot.usedSeconds,
    callCount: snapshot.callCount,
    estimatedCallsRemaining: snapshot.estimatedCallsRemaining,
    warningSentAt: snapshot.warningSentAt,
    fifteenRemainingSentAt: snapshot.fifteenRemainingSentAt,
    fiveRemainingSentAt: snapshot.fiveRemainingSentAt,
    limitSentAt: snapshot.limitSentAt,
    warningSeconds: TRIAL_USAGE_WARNING_SECONDS,
    limitSeconds: snapshot.limitSeconds,
    completionReserveSeconds: TRIAL_USAGE_COMPLETION_RESERVE_SECONDS,
  });
  if (!pending.milestone) return snapshot;
  const claim = await claimTrialUsageMilestone(signup, pending.milestone, pending.usage);
  if (!claim.claimed) return snapshot;
  try {
    const result = await deliverTrialUsageNotification(signup, pending.milestone, pending.usage);
    await finishTrialUsageMilestone({ key: claim.key, milestone: pending.milestone, result });
  } catch (error) {
    await finishTrialUsageMilestone({ key: claim.key, milestone: pending.milestone, error }).catch(() => {});
    console.error("[trial-usage] milestone notification failed", {
      milestone: pending.milestone,
      businessId,
      message: error?.message || String(error),
    });
  }
  return getTrialUsageSnapshot(signup, businessId);
}

async function processTrialUsagePolicies() {
  if (!TRIAL_USAGE_LIMIT_ENABLED) return { enabled: false, processed: 0, configured: 0, errors: [] };
  const signups = listSignupDashboardRecords().filter((signup) => getTrialLifecycle(signup).state === "trial" || privateQa.mondayPaidCandidate(signup));
  if (!signups.length) return { enabled: true, processed: 0, configured: 0, errors: [] };
  const phones = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
  const results = [];
  const errors = [];
  for (const signup of signups) {
    try {
      const gate = await configureTrialGateForSignup(signup, phones);
      const business = gate.businessId ? { id: gate.businessId } : await findBusinessForSignup(signup);
      const usage = business?.id ? await evaluateTrialUsageForSignup(signup, business.id) : null;
      results.push({ ownerEmailHash: hashKey(signup.ownerEmail || ""), gate, usage });
    } catch (error) {
      errors.push({
        ownerEmailHash: hashKey(signup.ownerEmail || ""),
        message: error?.message || String(error),
      });
    }
  }
  return {
    enabled: true,
    processed: signups.length,
    configured: results.filter((result) => result.gate?.configured).length,
    results,
    errors,
  };
}

async function getTrialUsageDashboard() {
  const signups = listSignupDashboardRecords().filter((signup) => {
    const lifecycle = getTrialLifecycle(signup);
    return lifecycle.state === "trial" || lifecycle.state === "ended";
  });
  const accounts = [];
  for (const signup of signups) {
    const business = await findBusinessForSignup(signup);
    const usage = await getTrialUsageSnapshot(signup, business?.id || null);
    const gate = signup.twilioPhoneNumber
      ? await readTrialGateConfiguration({ phoneNumber: { number: signup.twilioPhoneNumber } })
      : null;
    accounts.push({
      businessId: business?.id || null,
      businessName: signup.businessName || business?.name || "Unnamed business",
      ownerEmail: signup.ownerEmail || "",
      aiNumberLast4: normalizePhoneForMatch(signup.twilioPhoneNumber).slice(-4),
      subscriptionId: signup.subscriptionId || "",
      gateStatus: gate?.status || signup.trialUsageGateStatus || "not-configured",
      ...usage,
    });
  }
  return {
    enabled: TRIAL_USAGE_LIMIT_ENABLED,
    warningMinutes: Number((TRIAL_USAGE_WARNING_SECONDS / 60).toFixed(1)),
    limitMinutes: Number((TRIAL_USAGE_LIMIT_SECONDS / 60).toFixed(1)),
    completionReserveMinutes: Number((TRIAL_USAGE_COMPLETION_RESERVE_SECONDS / 60).toFixed(1)),
    newCallCutoffMinutes: Number(((TRIAL_USAGE_LIMIT_SECONDS - TRIAL_USAGE_COMPLETION_RESERVE_SECONDS) / 60).toFixed(1)),
    accounts,
    totals: {
      accounts: accounts.length,
      warningReached: accounts.filter((account) => account.warningReached).length,
      limitReached: accounts.filter((account) => account.limitReached).length,
      gated: accounts.filter((account) => account.gateStatus === "active").length,
    },
  };
}

async function reserveTrialCall({ signup, config, callId, guard, call, authenticated }) {
  return reserveCall({ db: prisma, signup, config, callId, call, authenticated,
    key: getTrialReservationKey(signup, Number(config.businessId)), callIndexKey: getTrialCallIndexKey(callId),
    getLifecycle: getTrialLifecycle, decide: decideTrialCall,
    guard,
    limits: { maxCallSeconds: DEFAULT_MAX_CALL_SECONDS, warningSeconds: TRIAL_USAGE_WARNING_SECONDS,
      limitSeconds: accountLimitSeconds(signup, config.businessId), completionReserveSeconds: TRIAL_USAGE_COMPLETION_RESERVE_SECONDS,
      minCallSeconds: TRIAL_USAGE_MIN_CALL_SECONDS, reservationGraceSeconds: TRIAL_USAGE_RESERVATION_GRACE_SECONDS } });
}

async function releaseTrialCallReservation(callId) {
  if (!callId) return;
  const callIndexKey = getTrialCallIndexKey(callId);
  const index = await prisma.runtimeStore.findUnique({ where: { key: callIndexKey } });
  const reservationKey = String(index?.data?.reservationKey || "");
  if (!reservationKey) return;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('statement_timeout', '700ms', true), set_config('lock_timeout', '200ms', true)`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${reservationKey}))::text AS lock_result`;
    const row = await tx.runtimeStore.findUnique({ where: { key: reservationKey } });
    const data = row?.data && typeof row.data === "object" ? row.data : {};
    const reservations = { ...(data.reservations || {}) };
    delete reservations[callId];
    await tx.runtimeStore.upsert({
      where: { key: reservationKey },
      update: { data: { ...data, reservations, updatedAt: new Date().toISOString() } },
      create: { key: reservationKey, data: { reservations, updatedAt: new Date().toISOString() } },
    });
    // Repeated terminal events are normal. deleteMany is idempotent and does
    // not poison a PostgreSQL transaction with a caught missing-row error.
    await tx.runtimeStore.deleteMany({ where: { key: callIndexKey } });
  }, { maxWait: 300, timeout: 1800 });
}

function buildVerifiedTestoneSavedResponse(config) {
  if (!require('./testoneIntakeRecovery').enabledGate(config)) return null;
  const model = config.assistantSnapshot?.model;
  if (!model?.provider || !model?.model) return null;
  const adapted = configureTestoneIntakeRecovery(configureTestonePermissionHistory(config.assistantSnapshot, config), config);
  if (!adapted.model.messages.some(m => m.role === 'system' && m.content.includes(require('./testoneIntakeRecovery').MARKER))) return null;
  // Vapi's documented assistant-request overrides retain the saved assistant ID,
  // voice, duration and server settings. Change only the known prompt/history contract.
  return {assistantId: config.assistantId, assistantOverrides: {
    model: {provider: model.provider, model: model.model, messages: adapted.model.messages.filter(m => m.role === 'system'),
      ...(adapted.model.tools !== model.tools ? {tools: adapted.model.tools} : {})},
    modelOutputInMessagesEnabled: false,
    serverMessages: [...new Set([...(adapted.serverMessages || []), 'tool-calls', 'end-of-call-report'])],
  }};
}

async function handleTrialAssistantRequest(message, guard, authenticated = false) {
  if (!TRIAL_USAGE_LIMIT_ENABLED) {
    return { error: "This phone assistant is not available right now. Please try again later." };
  }
  const originalCall = message?.call && typeof message.call === "object" ? message.call : {};
  const call = { ...originalCall, phoneNumber: originalCall.phoneNumber || message?.phoneNumber };
  const config = guard ? await guard.stage("gateLookup", () => readTrialGateConfiguration(call)) : await readTrialGateConfiguration(call);
  if (!config?.assistantId || !config?.businessId || config.status !== "active") {
    throw Object.assign(new Error("No proven assistant route is configured for this phone."), { code: "VOICE_ROUTE_IDENTITY_UNPROVEN" });
  }
  const lookupSignup = () => selectTrialSignup(listSignupDashboardRecords(), config, reason => {
    console.warn("[trial-usage] route selection blocked", {
      code: "TRIAL_SIGNUP_ROUTE_IDENTITY_UNPROVEN", businessId: config.businessId, reason,
    });
  });
  const signup = guard ? await guard.stage("signupLookup", lookupSignup) : lookupSignup();
  if (!signup) {
    if (guard) guard.businessId = config.businessId;
    throw Object.assign(new Error("The phone route does not select exactly one open signup."), { code: "VOICE_ROUTE_IDENTITY_UNPROVEN" });
  }

  if (guard) { guard.businessId = config.businessId; guard.businessName = signup.businessName; guard.check(); }
  const controlledResponse = response => {
    // Apply only after the existing subscription and reservation checks.
    const sunday = authenticated && require('./sundayReceptionist').overridesFor(config, call);
    if (sunday) {
      const limit = response.assistant?.maxDurationSeconds;
      if (limit) sunday.maxDurationSeconds = limit;
      return {assistantId: config.assistantId, assistantOverrides: sunday};
    }
    const routed = require('./controlledConversationPolicy').responseFor({
      response:privateQa.mondayVoiceResponse(config, response), gate:config, authenticatedCall:authenticated ? call : null,
      webhookUrl:TRIAL_USAGE_GATE_WEBHOOK_URL, webhookSecret:getVapiWebhookSecret()});
    return authenticated ? require('./directSignupReceptionist').conciseDirectResponse(routed, config, call) : routed;
  };
  const lifecycle = getTrialLifecycle(signup);
  if (lifecycle.state === "paid") return controlledResponse(buildVerifiedTestoneSavedResponse(config) || { assistantId: config.assistantId });
  const callId = String(call.id || call.callId || "").trim();
  if (!callId) return { error: "This phone assistant is temporarily unavailable. Please try again later." };
  let decision;
  try {
    decision = guard
      ? await guard.stage("trialReservation", () => reserveTrialCall({ signup, config, callId, guard, call, authenticated }))
      : await reserveTrialCall({ signup, config, callId, call, authenticated });
  } catch (error) {
    // A commit and an HTTP disconnect/deadline can cross. Reconcile the exact
    // call lease after the bounded transaction settles, never authorize late.
    if (guard && error?.code === "VOICE_ASSISTANT_REQUEST_DEADLINE") {
      setImmediate(() => releaseTrialCallReservation(callId).catch((releaseError) => {
        console.warn("[voice:late-reservation-release]", JSON.stringify({ callId, code: releaseError.code || "RELEASE_FAILED" }));
      }));
    }
    throw error;
  }
  console.info("[trial-usage] call route decision", { callId, businessId: config.businessId, action: decision.action, reason: decision.reason || "", lifecycle: lifecycle.state });
  if (decision.privateQa) {
    if (decision.action !== "allow-saved") return { error: "Private testing is unavailable right now." };
    const response = controlledResponse(buildVerifiedTestoneSavedResponse(config) || { assistantId: config.assistantId });
    response.assistantOverrides = { ...response.assistantOverrides, maxDurationSeconds: decision.allowanceSeconds };
    return response;
  }
  if (decision.action === "block") {
    setImmediate(() => {
      evaluateTrialUsageForSignup(signup, config.businessId).catch((error) => {
        console.error("[trial-usage] blocked-call evaluation failed", { message: error?.message || String(error) });
      });
    });
    const fallback = buildTrialFallbackDestination({
      fallbackPhone: config.fallbackPhone || getTrialFallbackPhone(signup, config.phoneNumber),
      aiPhone: config.phoneNumber,
      blockedNumbers: [signup.ownerPhone, signup.businessPhone, call.transport?.forwardedFrom, call.forwardedFrom],
    });
    if (fallback) return fallback;
    return { error: "The team is unavailable right now. Please try again shortly." };
  }
  if (decision.action === "allow-saved") {
    const adapted = buildVerifiedTestoneSavedResponse(config);
    if (adapted) return controlledResponse(adapted);
    return controlledResponse({ assistantId: config.assistantId });
  }
  if (!config.assistantSnapshot) {
    await releaseTrialCallReservation(callId);
    return { error: "This phone assistant is temporarily unavailable. Please try again later." };
  }
  return controlledResponse({
    assistant: configureTestoneIntakeRecovery(configureTestonePermissionHistory(require('./automaticConfirmationPrompt').refreshAutomaticConfirmationSnapshot(sanitizeTransientAssistant(config.assistantSnapshot, {
      maxDurationSeconds: decision.allowanceSeconds,
      serverUrl: TRIAL_USAGE_GATE_WEBHOOK_URL,
      serverSecret: getVapiWebhookSecret(),
    })),config),config),
  });
}

async function reconcileTrialUsageAfterCall(result) {
  if (!TRIAL_USAGE_LIMIT_ENABLED || !result?.businessId) return;
  await releaseTrialCallReservation(result.vapiCallId).catch((error) => {
    console.warn("[trial-usage] reservation release failed", { message: error?.message || String(error) });
  });
  const business = await prisma.business.findUnique({
    where: { id: Number(result.businessId) },
    include: { vapiMappings: true },
  });
  const signup = findSignupForBusiness(business);
  if (signup) await evaluateTrialUsageForSignup(signup, result.businessId);
}

function findCustomerDashboardSignup({ email, phone }) {
  const ownerEmail = String(email || "").trim().toLowerCase();
  const phoneMatch = normalizeCustomerDashboardPhone(phone);
  if (!ownerEmail || !isValidEmailAddress(ownerEmail) || !phoneMatch) return null;
  return sortCustomerDashboardLoginRecords(listSignupDashboardRecords()).find((record) => {
    if (!getCustomerDashboardEmails(record).includes(ownerEmail)) return false;
    return [record.ownerPhone, record.businessPhone]
      .filter(Boolean)
      .some((candidate) => customerDashboardPhonesMatch(candidate, phoneMatch));
  }) || null;
}

function findCustomerDashboardSignupByLookupHash(lookupHash) {
  const normalizedLookupHash = String(lookupHash || "").trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalizedLookupHash)) return null;
  for (const record of sortCustomerDashboardLoginRecords(listSignupDashboardRecords())) {
    for (const email of getCustomerDashboardEmails(record)) {
      const matchingPhone = [record.ownerPhone, record.businessPhone]
        .filter(Boolean)
        .find((phone) => [
          getCustomerDashboardLookupHash(email, phone),
          getLegacyCustomerDashboardLookupHash(email, phone),
        ].includes(normalizedLookupHash));
      if (matchingPhone) return { signup: record, matchingPhone, matchingEmail: email };
    }
  }
  return null;
}

function sanitizeCustomerStructuredData(value, depth = 0) {
  if (value == null || depth > 3) return null;
  if (["string", "number", "boolean"].includes(typeof value)) return value;
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => sanitizeCustomerStructuredData(item, depth + 1)).filter((item) => item != null);
  if (typeof value !== "object") return null;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !/(?:secret|token|password|authorization|api.?key|credential|system.?prompt)/i.test(key))
      .slice(0, 60)
      .map(([key, item]) => [key, sanitizeCustomerStructuredData(item, depth + 1)])
      .filter(([, item]) => item != null)
  );
}

function getCustomerNotificationSummary(call) {
  const evidence = call.notificationEvidence || notificationEvidence(call.toolCallSummary);
  if (evidence.available) return ['owner', 'customer'].map(recipient => {
    const leg = evidence[recipient];
    return { recipient, status: leg.state, label: leg.label,
      requestedAt: call.endedAt || call.startedAt, sentAt: null,
      deliveredAt: leg.delivered ? leg.receiptAt : null,
      failedAt: leg.state === 'failed' ? leg.receiptAt : null,
      problem: ['failed', 'not_submitted', 'unconfirmed'].includes(leg.state) ? leg.label : '' };
  });
  const attempts = (call.leadHandoffs || []).flatMap((handoff) => handoff.attempts || []);
  return attempts.map((attempt) => ({
    recipient: String(attempt.recipientRole || "").toLowerCase(),
    status: String(attempt.status || "").toLowerCase(),
    requestedAt: attempt.requestedAt || null,
    sentAt: attempt.sentAt || attempt.acceptedAt || null,
    deliveredAt: attempt.deliveredAt || null,
    failedAt: attempt.failedAt || null,
    problem: attempt.failedAt ? "Message delivery failed" : "",
  }));
}

function buildCustomerCallTimeline(call, notifications) {
  const events = [
    { type: "call_started", label: "Call received", at: call.startedAt },
    call.endedAt ? { type: "call_ended", label: "Phone call ended", at: call.endedAt } : null,
    call.aiSummary || call.transcript ? { type: "summary_ready", label: "Call summary ready", at: call.endedAt || call.startedAt } : null,
    ...notifications.map((item) => ({
      type: `${item.recipient || "message"}_text_${item.status || "updated"}`,
      label: `${item.recipient === "owner" ? "Owner" : item.recipient === "customer" ? "Customer" : "Backup"} text: ${item.label || (item.failedAt ? "needs attention" : item.deliveredAt ? "carrier reported delivered" : item.sentAt ? "accepted — delivery unconfirmed" : "requested")}`,
      at: item.deliveredAt || item.failedAt || item.sentAt || item.requestedAt,
    })),
  ].filter(Boolean);
  return events.sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
}

function sanitizeCustomerCall(call) {
  const now = Date.now();
  const transcriptAvailable = Boolean(call.transcript) && (!call.transcriptExpiresAt || new Date(call.transcriptExpiresAt).getTime() > now);
  const recordingConsentGranted = Boolean(call.recordingConsentGrantedAt);
  const recordingAvailable = Boolean(call.recordingUrl) && recordingConsentGranted && (!call.recordingExpiresAt || new Date(call.recordingExpiresAt).getTime() > now);
  const notifications = getCustomerNotificationSummary(call);
  return {
    id: call.id,
    startedAt: call.startedAt,
    durationSec: call.durationSec,
    status: call.status,
    outcome: call.outcome,
    endedReason: call.endedReason || "",
    endedMessage: call.endedMessage || "",
    aiSummary: call.aiSummary || (call.transcript ? "Call summary is being prepared." : ""),
    followUpNeeded: Boolean(call.followUpNeeded || ["FOLLOW_UP", "QUOTE_NEEDED", "EMERGENCY"].includes(call.outcome)),
    transcript: transcriptAvailable ? call.transcript : "",
    transcriptAvailable,
    transcriptExpiresAt: call.transcriptExpiresAt || null,
    recordingAvailable,
    recordingPath: recordingAvailable ? `/api/customer/dashboard/calls/${call.id}/recording` : "",
    recordingExpiresAt: call.recordingExpiresAt || null,
    recordingConsent: {
      type: call.recordingConsentType || "",
      grantedAt: call.recordingConsentGrantedAt || null,
    },
    lead: call.lead ? {
      id: call.lead.id,
      name: call.lead.name || "",
      callbackNumber: call.lead.callbackNumber || "",
      summary: call.lead.summary || "",
      intent: call.lead.intent || "",
      urgency: call.lead.urgency || "",
      status: call.lead.status || "",
      estimatedValueCents: call.lead.estimatedValueCents ?? null,
      actualRevenueCents: call.lead.actualRevenueCents ?? null,
      outcomeReason: call.lead.outcomeReason || "",
      outcomeRecordedAt: call.lead.outcomeRecordedAt || null,
    } : null,
    details: sanitizeCustomerStructuredData(call.structuredData || call.structuredOutputs || {}),
    successEvaluation: call.successEvaluation || "",
    quality: {
      score: call.qualityScore ?? null,
      metrics: sanitizeCustomerStructuredData(call.artifactMetrics || {}),
    },
    notifications,
    intakeReport: postCallIntakeReport.projectIntakeReport(call.toolCallSummary?.intakeReport,{notifications:call.notificationEvidence||notificationEvidence(call.toolCallSummary)}),
    auditPaths: call.toolCallSummary?.intakeReport?.audit ? {json:`/api/customer/dashboard/calls/${call.id}/audit?format=json`,markdown:`/api/customer/dashboard/calls/${call.id}/audit?format=markdown`,pdf:`/api/customer/dashboard/calls/${call.id}/audit?format=pdf`} : null,
    notificationEvidence: call.notificationEvidence || notificationEvidence(call.toolCallSummary),
    timeline: buildCustomerCallTimeline(call, notifications),
    caller: {
      phone: call.caller?.phone || "",
      name: call.caller?.name || "",
    },
  };
}

function sanitizeCustomerLead(lead) {
  return {
    id: lead.id,
    callId: lead.callId || null,
    name: lead.name || "",
    callbackNumber: lead.callbackNumber || "",
    summary: lead.summary || "",
    intent: lead.intent || "",
    urgency: lead.urgency || "",
    status: lead.status || "NEW",
    estimatedValueCents: lead.estimatedValueCents ?? null,
    actualRevenueCents: lead.actualRevenueCents ?? null,
    outcomeReason: lead.outcomeReason || "",
    outcomeRecordedAt: lead.outcomeRecordedAt || null,
    createdAt: lead.createdAt,
    handoff: lead.handoff ? {
      status: lead.handoff.status,
      ownerAcceptedAt: lead.handoff.ownerAcceptedAt,
      acknowledgedAt: lead.handoff.acknowledgedAt,
      acknowledgementDueAt: lead.handoff.acknowledgementDueAt,
      acknowledgementSlaMinutes: lead.handoff.acknowledgementSlaMinutes,
      escalatedAt: lead.handoff.escalatedAt,
    } : null,
  };
}

function sanitizeCustomerAppointment(appointment) {
  return {
    id: appointment.id,
    customerName: appointment.customerName,
    customerEmail: appointment.customerEmail || "",
    customerPhone: appointment.customerPhone,
    service: appointment.service,
    address: appointment.address || "",
    requestedStart: appointment.requestedStart,
    confirmedStart: appointment.confirmedStart,
    durationMinutes: appointment.durationMinutes,
    timezone: appointment.timezone,
    status: appointment.status,
    ownerNote: appointment.ownerNote || "",
    customerNote: appointment.customerNote || "",
    proposalSentAt: appointment.proposalSentAt,
    customerRespondedAt: appointment.customerRespondedAt,
    inviteSentAt: appointment.inviteSentAt,
    reminder24hSentAt: appointment.reminder24hSentAt,
    reminder2hSentAt: appointment.reminder2hSentAt,
    cancelledAt: appointment.cancelledAt,
    rescheduledAt: appointment.rescheduledAt,
    staffMember: appointment.staffMember ? {
      id: appointment.staffMember.id,
      name: appointment.staffMember.name,
      color: appointment.staffMember.color,
    } : null,
    calendarPath: appointment.status === "CONFIRMED"
      ? `/api/appointments/${encodeURIComponent(appointment.id)}/calendar?token=${encodeURIComponent(appointment.calendarToken)}`
      : "",
    createdAt: appointment.createdAt,
  };
}

async function getCustomerDashboard({ email, phone }) {
  const signup = findCustomerDashboardSignup({ email, phone });

  if (!signup) return null;

  const business = await resolveBusinessForSignup({
    signup,
    db: prisma,
    include: {
          settings: true,
          staffMembers: { where: { active: true }, orderBy: { name: "asc" } },
          calendarConnections: {
            where: { status: { not: "REVOKED" } },
            include: { staffMember: true },
            orderBy: { connectedAt: "desc" },
          },
          vapiMappings: true,
          leads: {
            include: { handoff: true },
            orderBy: { createdAt: "desc" },
            take: 200,
          },
          fieldServiceConnections: true,
          fieldServiceSyncs: {
            include: { lead: { select: { id: true, name: true } } },
            orderBy: { createdAt: "desc" },
            take: 25,
          },
          faqs: { orderBy: { updatedAt: "desc" }, take: 6 },
          calls: {
            include: {
              caller: true,
              lead: true,
              leadHandoffs: { include: { attempts: { orderBy: { createdAt: "asc" } } } },
            },
            orderBy: { startedAt: "desc" },
            take: 50,
          },
          appointmentRequests: {
            include: { staffMember: true },
            orderBy: [{ status: "asc" }, { requestedStart: "asc" }],
            take: 100,
          },
          supportReports: {
            orderBy: { createdAt: "desc" },
            take: 50,
          },
    },
  });

  const calls = await enrichNotificationEvidence(prisma, business?.calls || []);
  const completedCalls = calls.filter((call) => call.status === "COMPLETED").length;
  const missedCalls = calls.filter((call) => ["MISSED", "ABANDONED", "FAILED"].includes(call.status)).length;
  const followUps = calls.filter((call) => call.followUpNeeded || ["FOLLOW_UP", "QUOTE_NEEDED", "EMERGENCY"].includes(call.outcome)).length;
  const bookedCalls = calls.filter((call) => call.outcome === "BOOKED").length;
  const leads = business?.leads || [];
  const revenueRescue = summarizeRevenueRescue({
    leads,
    handoffs: leads.map((lead) => lead.handoff).filter(Boolean),
    averageJobValueCents: business?.settings?.averageJobValueCents || 0,
  });
  const jobberConnection = business?.fieldServiceConnections?.find((connection) => connection.provider === "JOBBER");
  const ownerTextPhone = business?.settings?.ownerPhone || signup.ownerPhone || "";
  const ownerTextSuppression = ownerTextPhone ? await getSmsSuppression(ownerTextPhone) : null;
  const ownerTextsPaused = Boolean(ownerTextSuppression?.suppressed);
  const billingChecklist = getBillingReadinessForSignup(signup);
  const publishedDetails = await publishedBusinessRevision({ prisma, signup });
  const currentContentSignup = readinessSignupForRevision(signup, publishedDetails);
  const setupChecklist = [
    ...billingChecklist,
    { key: "owner-phone", label: "Owner phone added", done: Boolean(business?.settings?.ownerPhone || signup.ownerPhone) },
    { key: "ai-number", label: "AI number mapped", done: Boolean(signup.twilioPhoneNumber || business?.vapiMappings?.length) },
    { key: "agent-test", label: publishedDetails ? "Current receptionist revision checked" : "Owner and customer sample texts passed", done: buildAgentReadiness({ signup: currentContentSignup, business }).passed },
    { key: "faq", label: "Starter FAQs added", done: Boolean(business?.faqs?.length) },
  ];
  const trialUsage = await getTrialUsageSnapshot(signup, business?.id || null);
  const billingState = getStoredTrialPaymentState(signup);
  let trialCalendar = null;
  try {trialCalendar = trialCalendarFromSignup(signup);} catch (_) { /* Billing reports the blocked proof without fabricating access. */ }
  const forwardingMatches = [
    ...(business?.id ? [{ businessId: business.id }] : []),
    ...(signup.twilioPhoneNumber ? [{ assignedMyAiPaNumber: normalizePhoneForMatch(signup.twilioPhoneNumber) }] : []),
    ...(signup.vapiPhoneNumberId ? [{ vapiPhoneNumberId: String(signup.vapiPhoneNumberId).trim() }] : []),
  ];
  const forwardingSetup = forwardingMatches.length
    ? await prisma.callForwardingSetup.findFirst({
        where: { OR: forwardingMatches },
        orderBy: { updatedAt: "desc" },
      })
    : null;

  return {
    businessId: business?.id || null,
    signup: {
      businessName: publishedDetails?.details?.businessName || signup.businessName || business?.name || "Your business",
      ownerName: signup.ownerName || "",
      ownerEmail: signup.dashboardLoginEmail || signup.ownerEmail || "",
      ownerPhone: signup.ownerPhone || business?.settings?.ownerPhone || "",
      businessPhone: signup.businessPhone || business?.phone || "",
      businessAddress: signup.businessAddress || "",
      status: signup.status || "signup_received",
      signedUpAt: signup.signedUpAt || signup.createdAt || "",
      trialEndAt: signup.trialEndAt || signup.currentPeriodEndAt || signup.periodEndAt || null,
      subscriptionStatus: signup.subscriptionStatus || signup.checkoutStatus || signup.paymentStatus || "",
      twilioPhoneNumber: signup.twilioPhoneNumber || "",
      reviewRequired: Boolean(signup.reviewRequired),
      emailVerificationRequired: Boolean(signup.emailVerificationRequired),
      emailVerified: Boolean(signup.emailVerified),
      smsVerificationRequired: Boolean(signup.smsVerificationRequired),
      smsVerified: Boolean(signup.smsVerified),
    },
    assistant: {
      aiNumber: signup.twilioPhoneNumber || business?.vapiMappings?.find((mapping) => /phone/i.test(mapping.matchType))?.matchValue || "",
      answerAfterRings: business?.settings?.answerAfterRings ?? 3,
      afterHoursMode: business?.settings?.afterHoursMode || "AI_ALWAYS_ON",
      bookingLink: business?.settings?.bookingLink || "",
      mappedNumbers: (business?.vapiMappings || []).map((mapping) => ({
        type: mapping.matchType,
        value: mapping.matchValue,
        label: mapping.label || "",
      })),
    },
    messaging: {
      status: ownerTextPhone ? (ownerTextsPaused ? "PAUSED" : "ACTIVE") : "NOT_CONFIGURED",
      serviceTextsActive: Boolean(ownerTextPhone && !ownerTextsPaused),
      pausedAt: ownerTextsPaused ? ownerTextSuppression?.suppressedAt || ownerTextSuppression?.updatedAt || null : null,
      resumedAt: !ownerTextsPaused ? ownerTextSuppression?.resumedAt || null : null,
      guidance: !ownerTextPhone
        ? "Add an owner phone number to receive service text updates."
        : ownerTextsPaused
          ? "Reply START in the business text thread to resume service text updates."
          : "Service text updates are active for the owner phone.",
    },
    billing: {
      status: billingState.status || signup.paymentStatus || "not_ready",
      paymentReady: Boolean(billingState.paymentReady && signup.paymentStatus !== "payment_failed"),
      paymentFailed: Boolean(billingState.paymentFailed || signup.paymentStatus === "payment_failed"),
      paused: billingState.paused,
      trialEnded: billingState.trialEnded,
      calendarProofInvalid: Boolean(billingState.calendarProofInvalid),
      checkoutAvailable: Boolean(billingState.checkoutAvailable && signup.subscriptionId && signup.customerId && !signup.cancelAtPeriodEnd),
      canAddPaymentMethod: Boolean(billingState.canAddPaymentMethod && signup.subscriptionId && signup.customerId && !signup.cancelAtPeriodEnd),
      cancelAtPeriodEnd: Boolean(signup.cancelAtPeriodEnd),
      planDisplay: STRIPE_PLAN_DISPLAY,
      trialEndAt: signup.trialEndAt || null,
      disclosure: billingState.calendarProofInvalid
        ? 'Trial calendar details require review; no access extension or payment setup is inferred from missing proof.'
        : trialCalendar ? calendarTrialCopy(trialCalendar,{paymentDue:billingState.trialEnded}).disclosure : billingState.trialEnded
        ? `Your free trial is complete. Continue securely through Stripe for ${STRIPE_PLAN_DISPLAY}.`
        : `No card is required during your 14-day trial. Stripe Checkout becomes available after the trial ends.`,
    },
    support: {
      phone: CUSTOMER_SUPPORT_PHONE,
      displayPhone: formatAssignedPhone(CUSTOMER_SUPPORT_PHONE),
    },
    forwarding: forwardingSetup ? sanitizeForwardingSetup(forwardingSetup) : null,
    forwardingInstructions: forwardingSetup ? [] : buildForwardingInstructions(signup.twilioPhoneNumber),
    agentTesting: { ...buildAgentReadiness({ signup: currentContentSignup, business }),
      historicalRoutingTestPassed: Boolean(publishedDetails && signup.agentTestStatus === 'passed'),
      currentContentRevision: publishedDetails?.revision || 0 },
    trialUsage,
    stats: {
      totalCalls: calls.length,
      completedCalls,
      missedCalls,
      followUps,
      bookedCalls,
      averageDurationSec: calls.length ? Math.round(calls.reduce((sum, call) => sum + Number(call.durationSec || 0), 0) / calls.length) : 0,
      totalMinutes: Number((calls.reduce((sum, call) => sum + Number(call.durationSec || 0), 0) / 60).toFixed(1)),
      lastCallAt: calls[0]?.startedAt || null,
    },
    revenueRescue: {
      ...revenueRescue,
      averageJobValueCents: business?.settings?.averageJobValueCents || 0,
      leads: leads.map(sanitizeCustomerLead),
    },
    integrations: {
      jobber: {
        ...sanitizeJobberConnection(jobberConnection, isJobberConfigured()),
        recentSyncs: (business?.fieldServiceSyncs || []).filter((sync) => sync.provider === "JOBBER").map((sync) => ({
          id: sync.id,
          leadId: sync.leadId,
          leadName: sync.lead?.name || "",
          entityType: sync.entityType,
          status: sync.status,
          externalId: sync.externalId || "",
          attempts: sync.attempts,
          lastError: sync.lastError || "",
          syncedAt: sync.syncedAt,
          createdAt: sync.createdAt,
        })),
      },
    },
    playbook: {
      tradeType: business?.settings?.tradeType || "ELECTRICAL",
      version: business?.settings?.playbookVersion || "electrician-v1",
    },
    setup: {
      checklist: setupChecklist,
      readinessPercent: Math.round((setupChecklist.filter((item) => item.done).length / setupChecklist.length) * 100),
    },
    recentCalls: calls.slice(0, 8).map(sanitizeCustomerCall),
    calls: calls.map(sanitizeCustomerCall),
    appointments: (business?.appointmentRequests || []).map(sanitizeCustomerAppointment),
    scheduling: getSchedulingSettings(business?.settings || {}),
    calendarProviders: {
      googleConfigured: isProviderConfigured("GOOGLE"),
      microsoftConfigured: isProviderConfigured("MICROSOFT"),
    },
    calendarConnections: (business?.calendarConnections || []).map(sanitizeCalendarConnection),
    staffMembers: (business?.staffMembers || []).map((staff) => ({
      id: staff.id,
      name: staff.name,
      email: staff.email || "",
      phone: staff.phone || "",
      color: staff.color,
    })),
    supportReports: (business?.supportReports || []).map(sanitizeCustomerSupportReport),
    faqs: (business?.faqs || []).map((faq) => ({
      id: faq.id,
      question: faq.question,
      answer: faq.answer,
      tags: faq.tags,
      updatedAt: faq.updatedAt,
    })),
  };
}

async function getCustomerDashboardByLookupHash(lookupHash) {
  const match = findCustomerDashboardSignupByLookupHash(lookupHash);
  if (!match) return null;
  return getCustomerDashboard({ email: match.matchingEmail, phone: match.matchingPhone });
}

function sanitizeSupportDescription(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 1200);
}

function redactSupportTextForAi(value) {
  return sanitizeSupportDescription(value)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email removed]")
    .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g, "[phone removed]")
    .replace(/\b\d{6,}\b/g, "[number removed]");
}

function buildCustomerSupportDiagnostics(dashboard, callId, includeSensitiveCallData = false) {
  const normalizedCallId = Number(callId);
  const call = Number.isInteger(normalizedCallId)
    ? (dashboard?.calls || []).find((item) => Number(item.id) === normalizedCallId)
    : null;
  const diagnostics = {
    capturedAt: new Date().toISOString(),
    page: "customer-dashboard",
    businessId: dashboard?.businessId || null,
    setupReadinessPercent: Number(dashboard?.setup?.readinessPercent || 0),
    aiNumberAssigned: Boolean(dashboard?.assistant?.aiNumber),
    totalCallsVisible: Number(dashboard?.stats?.totalCalls || 0),
    lastCallAt: dashboard?.stats?.lastCallAt || null,
    call: call ? {
      id: call.id,
      startedAt: call.startedAt || null,
      durationSec: Number(call.durationSec || 0),
      status: call.status || "",
      outcome: call.outcome || "",
      endedReason: call.endedReason || "",
      transcriptAvailable: Boolean(call.transcriptAvailable),
      recordingAvailable: Boolean(call.recordingAvailable),
      notifications: (call.notifications || []).map((item) => ({
        recipient: item.recipient || "",
        status: item.status || "",
        problem: item.problem || "",
      })),
    } : null,
  };

  if (call && includeSensitiveCallData) {
    diagnostics.callDetails = {
      caller: call.caller || null,
      lead: call.lead || null,
      summary: call.aiSummary || "",
      transcript: call.transcriptAvailable ? call.transcript || "" : "",
      details: call.details || null,
    };
  }
  return diagnostics;
}

function getRuleBasedSupportAnalysis({ description, diagnostics }) {
  const issue = sanitizeSupportDescription(description).toLowerCase();
  const call = diagnostics?.call || null;
  const notificationProblems = (call?.notifications || []).filter((item) => item.problem || item.status === "failed");
  const textIssue = /\b(text|sms|message|notification)\b/.test(issue);
  const callMissing = /\b(call|calls)\b/.test(issue) && /\b(missing|not showing|cannot see|can't see|didn't show|doesn't show|not updating)\b/.test(issue);
  const transcriptIssue = /\b(transcript|summary|log)\b/.test(issue);
  const recordingIssue = /\b(recording|audio|playback)\b/.test(issue);
  const outageLanguage = /\b(nothing works|all calls|every call|down|offline|cannot receive calls|can't receive calls)\b/.test(issue);

  if (textIssue && notificationProblems.length) {
    return {
      summary: "A linked text delivery attempt shows a failure.",
      likelyCause: "The message provider rejected or could not deliver at least one notification for this call.",
      severity: "HIGH",
      suggestions: [
        "Confirm the owner or customer cellphone number shown for this call is correct.",
        "Refresh the dashboard once to see whether the provider posted a newer delivery result.",
        "If it still shows failed, send the report so support can inspect the provider error without changing your assistant.",
      ],
    };
  }
  if (textIssue) {
    return {
      summary: "No confirmed text-delivery failure is attached to the selected call yet.",
      likelyCause: "The text may still be processing, or the selected call is not the one connected to the missing message.",
      severity: "MEDIUM",
      suggestions: [
        "Open the affected call and check Text delivery for owner and customer status.",
        "Refresh once after a minute because delivery updates can arrive after the call ends.",
        "If the text is still missing, send the report with the affected call selected.",
      ],
    };
  }
  if (callMissing) {
    return {
      summary: "The dashboard may be waiting for the completed call to sync.",
      likelyCause: "Calls normally appear after the provider posts its end-of-call data; an unfinished call or delayed provider event can postpone that update.",
      severity: outageLanguage ? "HIGH" : "MEDIUM",
      suggestions: [
        "Wait one minute after hanging up, then select Refresh now.",
        "Confirm the call was made to the AI number displayed at the top of this dashboard.",
        "If the call still does not appear, send the report with the call time in your description.",
      ],
    };
  }
  if (transcriptIssue) {
    return {
      summary: "The transcript or call summary is unavailable or incomplete.",
      likelyCause: call?.transcriptAvailable === false
        ? "The transcript has not arrived, was not produced, or has passed its retention period."
        : "The call data is present, but the transcript or summary may still be processing.",
      severity: "MEDIUM",
      suggestions: [
        "Refresh the dashboard once after the call has fully ended.",
        "Check whether the selected call says the transcript is unavailable or expired.",
        "Send the report if a recent completed call still has no transcript.",
      ],
    };
  }
  if (recordingIssue) {
    return {
      summary: "The selected call recording is not available for playback.",
      likelyCause: call?.recordingAvailable === false
        ? "A recording can be hidden when consent was not captured, the recording has not arrived, or its retention period ended."
        : "The browser may be unable to load the available audio file.",
      severity: "LOW",
      suggestions: [
        "Check whether the call card says a consent-backed recording is available.",
        "Refresh once, then try the download link if playback does not start.",
        "Send the report if a recent consented recording still cannot be opened.",
      ],
    };
  }
  if (!diagnostics?.aiNumberAssigned) {
    return {
      summary: "Your AI phone number is not shown as assigned yet.",
      likelyCause: "The business setup or phone-number mapping is incomplete.",
      severity: "HIGH",
      suggestions: [
        "Check the Setup checklist for the unfinished AI number step.",
        "Do not forward customer calls until the AI number appears at the top of the dashboard.",
        "Send the report so support can finish or repair the number mapping.",
      ],
    };
  }
  return {
    summary: "The dashboard did not find a confirmed provider failure from the available status information.",
    likelyCause: "More context or the affected call is needed to isolate the problem safely.",
    severity: outageLanguage ? "HIGH" : "MEDIUM",
    suggestions: [
      "Select the affected call if this happened during or after a call.",
      "Refresh the dashboard once and try the same action again.",
      "If the issue continues, send the report so support receives the diagnostic snapshot.",
    ],
  };
}

function normalizeSupportAnalysis(value, fallback) {
  const severity = ["LOW", "MEDIUM", "HIGH"].includes(String(value?.severity || "").toUpperCase())
    ? String(value.severity).toUpperCase()
    : fallback.severity;
  const suggestions = Array.isArray(value?.suggestions)
    ? value.suggestions.map((item) => sanitizeSupportDescription(item)).filter(Boolean).slice(0, 3)
    : [];
  return {
    summary: sanitizeSupportDescription(value?.summary) || fallback.summary,
    likelyCause: sanitizeSupportDescription(value?.likelyCause) || fallback.likelyCause,
    severity,
    suggestions: suggestions.length >= 2 ? suggestions : fallback.suggestions,
  };
}

async function getSupportSuggestionRateLimitDecision(lookupHash, now = Date.now()) {
  const state = await consumeNamedRateLimit(
    "customer-support-suggestion",
    lookupHash,
    CUSTOMER_SUPPORT_SUGGESTION_MAX_REQUESTS,
    CUSTOMER_SUPPORT_SUGGESTION_WINDOW_MS,
    now
  );
  return {
    blocked: !state.allowed,
    retryAfterMs: state.retryAfterMs,
  };
}

function normalizeSubmittedSupportAnalysis(value, fallback) {
  return {
    ...normalizeSupportAnalysis(value, fallback),
    severity: fallback.severity,
  };
}

async function getSupportReportRateLimitDecision(lookupHash, now = Date.now()) {
  const state = await consumeNamedRateLimit(
    "customer-support-report",
    lookupHash,
    CUSTOMER_SUPPORT_REPORT_MAX_REQUESTS,
    CUSTOMER_SUPPORT_REPORT_WINDOW_MS,
    now
  );
  return {
    blocked: !state.allowed,
    retryAfterMs: state.retryAfterMs,
  };
}

function extractOpenAiResponseText(data) {
  if (typeof data?.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
  for (const item of data?.output || []) {
    for (const content of item?.content || []) {
      if (content?.type === "output_text" && typeof content.text === "string") return content.text.trim();
    }
  }
  return "";
}

async function getCustomerSupportAnalysis({ description, diagnostics }) {
  const fallback = getRuleBasedSupportAnalysis({ description, diagnostics });
  const apiKey = String(process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) return { ...fallback, source: "rules" };

  const safeContext = {
    issue: redactSupportTextForAi(description),
    diagnostics: {
      setupReadinessPercent: diagnostics?.setupReadinessPercent,
      aiNumberAssigned: diagnostics?.aiNumberAssigned,
      totalCallsVisible: diagnostics?.totalCallsVisible,
      call: diagnostics?.call || null,
    },
    ruleBasedFinding: fallback,
  };
  try {
    const response = await withTimeout(fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_SUPPORT_MODEL || process.env.OPENAI_ASSISTANT_MODEL || "gpt-4o-mini",
        store: false,
        max_output_tokens: 450,
        input: [
          {
            role: "system",
            content: "You explain customer-dashboard troubleshooting for My AI PA. Use only the supplied facts. Never invent provider errors, promise a repair, change settings, or advise exposing secrets. Give short, plain-language steps a non-technical business owner can follow. Preserve the rule-based finding unless the supplied diagnostics clearly support a more precise explanation.",
          },
          { role: "user", content: JSON.stringify(safeContext) },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "customer_support_suggestion",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                summary: { type: "string" },
                likelyCause: { type: "string" },
                severity: { type: "string", enum: ["LOW", "MEDIUM", "HIGH"] },
                suggestions: { type: "array", minItems: 2, maxItems: 3, items: { type: "string" } },
              },
              required: ["summary", "likelyCause", "severity", "suggestions"],
            },
          },
        },
      }),
    }), 12000, "AI support suggestions timed out.");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      logOpenAiProviderError("customer-support", response, data);
      return { ...fallback, source: "rules" };
    }
    const parsed = JSON.parse(extractOpenAiResponseText(data));
    return { ...normalizeSupportAnalysis(parsed, fallback), source: "ai" };
  } catch (error) {
    console.warn("[openai:customer-support] using rule-based fallback", { message: error?.message || String(error) });
    return { ...fallback, source: "rules" };
  }
}

function getSupportTicketNumber(id) {
  return `MYAIPA-${String(id || "").replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase()}`;
}

function sanitizeCustomerSupportReport(report) {
  return {
    id: report.id,
    ticketNumber: getSupportTicketNumber(report.id),
    callId: report.callId || null,
    description: report.description,
    status: report.status,
    severity: report.severity,
    customerMessage: report.customerMessage || "",
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    resolvedAt: report.resolvedAt || null,
  };
}

function sanitizeAdminSupportReport(report) {
  return {
    ...report,
    ticketNumber: getSupportTicketNumber(report.id),
    githubConfigured: Boolean(GITHUB_SUPPORT_TOKEN && /^[^/\s]+\/[^/\s]+$/.test(GITHUB_SUPPORT_REPO)),
    telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID),
  };
}

function getSafeRepairDiagnostics(report) {
  const diagnostics = report?.diagnostics && typeof report.diagnostics === "object" ? report.diagnostics : {};
  return {
    capturedAt: diagnostics.capturedAt || null,
    page: diagnostics.page || "customer-dashboard",
    businessId: diagnostics.businessId || report?.businessId || null,
    setupReadinessPercent: diagnostics.setupReadinessPercent ?? null,
    aiNumberAssigned: Boolean(diagnostics.aiNumberAssigned),
    totalCallsVisible: diagnostics.totalCallsVisible ?? null,
    lastCallAt: diagnostics.lastCallAt || null,
    call: diagnostics.call || null,
  };
}

function buildSupportRepairBrief(report) {
  const ticketNumber = getSupportTicketNumber(report?.id);
  const suggestions = Array.isArray(report?.suggestions) ? report.suggestions : [];
  const diagnostics = getSafeRepairDiagnostics(report);
  const redact = (value) => redactSupportTextForAi(value);
  return [
    `# Codex repair task: ${ticketNumber}`,
    "",
    `Repository: ${GITHUB_SUPPORT_REPO}`,
    `Business: ${report?.business?.name || `Business ${report?.businessId || "unknown"}`}`,
    `Severity: ${report?.severity || "MEDIUM"}`,
    `Affected call: ${report?.callId || "Not linked"}`,
    "",
    "## Objective",
    redact(report?.description),
    "",
    "## Current diagnosis",
    `Summary: ${redact(report?.aiSummary) || "No AI summary"}`,
    `Likely cause: ${redact(report?.likelyCause) || "Not established"}`,
    "",
    "## Suggested checks",
    ...(suggestions.length ? suggestions.map((item) => `- ${redact(item)}`) : ["- Reproduce and isolate the failure before changing code."]),
    "",
    "## Safe diagnostic snapshot",
    "```json",
    JSON.stringify(diagnostics, null, 2),
    "```",
    "",
    "## Required workflow",
    "1. Reproduce or verify the reported behavior from repository evidence and tests.",
    "2. State the root cause before making changes.",
    "3. Implement the smallest business-scoped fix and preserve unrelated work.",
    "4. Add or update regression tests.",
    "5. Run the relevant build and test commands.",
    "6. Do not change live Vapi, Twilio, Make, DNS, billing, or customer data without separate explicit approval.",
    "7. Do not commit, push, merge, or deploy unless separately requested.",
    "",
    "## Completion evidence",
    "Report changed files, tests run, results, remaining risks, and any live verification still required.",
  ].join("\n");
}

function buildGithubSupportIssue(report) {
  const ticketNumber = getSupportTicketNumber(report?.id);
  const brief = buildSupportRepairBrief(report);
  return {
    title: `[${ticketNumber}] ${redactSupportTextForAi(report?.aiSummary || report?.description).slice(0, 120)}`,
    body: `${brief}\n\n---\nCreated from the My AI PA admin support inbox. Sensitive transcript and caller details are intentionally excluded.`,
  };
}

async function createGithubSupportIssue(report, { fetchImpl = fetch, token = GITHUB_SUPPORT_TOKEN, repo = GITHUB_SUPPORT_REPO } = {}) {
  const normalizedRepo = String(repo || "").trim();
  if (!token || !/^[^/\s]+\/[^/\s]+$/.test(normalizedRepo)) {
    const err = new Error("GitHub issue creation is not configured. Add GITHUB_SUPPORT_TOKEN and GITHUB_SUPPORT_REPO on Render.");
    err.statusCode = 503;
    throw err;
  }
  const draft = buildGithubSupportIssue(report);
  const response = await withTimeout(fetchImpl(`https://api.github.com/repos/${normalizedRepo}/issues`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "MyAIPA-Support-Inbox",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({
      ...draft,
      ...(GITHUB_SUPPORT_LABELS.length ? { labels: GITHUB_SUPPORT_LABELS } : {}),
    }),
  }), 12000, "GitHub issue creation timed out.");
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.html_url) {
    const err = new Error(data?.message ? `GitHub rejected the issue: ${data.message}` : `GitHub issue creation failed (${response.status}).`);
    err.statusCode = 502;
    throw err;
  }
  return { number: Number(data.number), url: String(data.html_url), title: draft.title };
}

function buildSupportIncidentInput(report) {
  const ticketNumber = getSupportTicketNumber(report.id);
  const incidentId = hashOperationalTarget(`high_priority_support:support_report:${report.id}`);
  const adminUrl = `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${incidentId}`;
  const likelyCause = redactIncidentText(String(report.likelyCause || "")).trim().slice(0, 300);
  return {
    severity: "critical",
    whatFailed: `High-priority customer report ${ticketNumber}`,
    reasonCode: likelyCause ? "CUSTOMER_REPORTED_CAUSE" : "CAUSE_NOT_CONFIRMED",
    reason: likelyCause
      ? `Automated support analysis suggests: ${likelyCause} This is not yet independently confirmed.`
      : "The customer reported a serious problem, but the technical cause is not yet confirmed.",
    impact: "A customer-reported My AI PA problem is waiting for investigation and may affect their live service.",
    snapshot: {
      Business: report.business?.name || "Business name unavailable",
      Ticket: ticketNumber,
      "Call linked": report.callId ? "yes" : "no",
      "Customer contact allowed": report.contactAllowed === false ? "no" : "yes",
      Status: String(report.status || "OPEN").slice(0, 40),
    },
    lastCheckpoint: report.callId
      ? "The report was saved with a linked call for authorized review."
      : "The report was saved without a linked call.",
    nextAction: "Open this ticket, review the safe diagnostics, contact the customer only if permitted, and record the resolution.",
    incidentId,
    detectedAt: report.createdAt || new Date().toISOString(),
    adminUrl,
    buttonText: "Open exact incident",
  };
}

async function sendSupportTelegramAlert(report, { fetchImpl = fetch } = {}) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || report?.severity !== "HIGH") return { sent: false, skipped: true };
  return sendIncidentTelegramAlert(buildSupportIncidentInput(report), {
    token: TELEGRAM_BOT_TOKEN,
    chatId: TELEGRAM_CHAT_ID,
    fetchImpl,
  });
}

async function getAppointmentOwnerContact(businessId) {
  const business = await prisma.business.findUnique({
    where: { id: Number(businessId) },
    include: { settings: true },
  });
  if (!business) return { ownerEmail: "", ownerPhone: "" };
  const businessPhone = normalizePhoneForMatch(business.phone);
  const signup = listSignupDashboardRecords().find((record) => {
    const sameName = String(record.businessName || "").trim().toLowerCase() === String(business.name || "").trim().toLowerCase();
    const samePhone = businessPhone && normalizePhoneForMatch(record.businessPhone) === businessPhone;
    return sameName || samePhone;
  });
  return {
    ownerEmail: String(signup?.ownerEmail || "").trim(),
    ownerPhone: String(signup?.ownerPhone || business.settings?.ownerPhone || "").trim(),
  };
}

function upsertTrialReminder(record) {
  if (!record?.subscriptionId || !record?.ownerEmail || !record?.trialEndAt) return;
  const store = readTrialReminderStore();
  const existing = store[record.subscriptionId] || {};
  const reminders = buildTrialReminderSchedule(record.trialEndAt, existing.reminders, record.trialCalendarPolicy);

  store[record.subscriptionId] = {
    ...existing,
    ...record,
    reminders,
    status: existing.status === "cancelled"
      ? "cancelled"
      : record.paymentMethodReady
        ? "payment_ready"
        : "scheduled",
    updatedAt: new Date().toISOString(),
  };

  writeTrialReminderStore(store);
}

async function scheduleTrialReminderFromCheckoutSession(session) {
  const subscriptionId = typeof session?.subscription === "string"
    ? session.subscription
    : session?.subscription?.id;
  if (!subscriptionId || !stripe) return;

  let subscription = null;
  try {
    subscription = await stripe.subscriptions.retrieve(subscriptionId);
  } catch (error) {
    console.error("[stripe:trial-reminder] could not retrieve subscription", {
      subscriptionId,
      message: error?.message || String(error),
    });
    return;
  }

  scheduleTrialReminderFromSubscription(subscription, {
    ownerEmail: String(session?.customer_details?.email || session?.customer_email || "").trim(),
    businessName: String(session?.metadata?.businessName || "").trim(),
    ownerName: String(session?.metadata?.ownerName || "").trim(),
  });
}

function scheduleTrialReminderFromSubscription(subscription, fallback = {}) {
  if (!subscription?.id || !subscription?.trial_end) return;
  if (subscription.status && !["trialing", "active"].includes(String(subscription.status))) return;
  const calendarFields = subscriptionPolicyFields(subscription);
  if (calendarFields.trialCalendarProofStatus === 'invalid') {
    const store = readTrialReminderStore();
    if (store[subscription.id]) {
      store[subscription.id] = {...store[subscription.id],status:'proof_blocked',lastError:'TRIAL_CALENDAR_PROOF_INVALID'};
      writeTrialReminderStore(store);
    }
    console.warn('[stripe:trial-reminder] calendar proof unavailable; reminder held', {subscriptionRefHash:hashKey(subscription.id).slice(0,16)});
    return;
  }

  const trialEndAt = Number(subscription.trial_end || 0) * 1000;
  const metadata = subscription.metadata || {};
  const ownerEmail = String(
    fallback.ownerEmail ||
      metadata.ownerEmail ||
      metadata.email ||
      subscription.customer_email ||
      ""
  ).trim();

  if (!ownerEmail || !isValidEmailAddress(ownerEmail)) {
    console.warn("[stripe:trial-reminder] subscription has no owner email", {
      subscriptionId: subscription.id,
      customer: subscription.customer || null,
    });
    return;
  }

  upsertTrialReminder({
    subscriptionId: subscription.id,
    customerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || "",
    ownerEmail,
    ownerName: String(fallback.ownerName || metadata.ownerName || "").trim(),
    businessName: String(fallback.businessName || metadata.businessName || "").trim(),
    paymentMethodReady: hasPaymentMethod(subscription),
    trialEndAt,
    trialStartAt: Number(subscription.trial_start || 0) * 1000 || null,
    ...calendarFields,
    status: "scheduled",
    createdAt: new Date().toISOString(),
  });
}

function markTrialReminderCancelled(subscriptionId) {
  if (!subscriptionId) return;
  const store = readTrialReminderStore();
  if (!store[subscriptionId]) return;
  store[subscriptionId] = {
    ...store[subscriptionId],
    status: "cancelled",
    cancelledAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  writeTrialReminderStore(store);
}

async function sendTrialPaymentReminder(record, reminder) {
  const emailConfig = getEmailTransportConfig();
  const businessName = record.businessName || "your My AI PA account";
  const ownerName = record.ownerName || "there";
  const daysBefore = Math.max(0, Number(reminder?.daysBefore || 0));
  const paymentDue = daysBefore === 0;
  const trialEndDate = record.trialEndAt
    ? new Date(record.trialEndAt).toLocaleDateString("en-CA", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "soon";
  const subject = paymentDue
    ? "Your My AI PA free trial is complete"
    : daysBefore === 1
    ? "Your My AI PA trial ends tomorrow"
    : `Your My AI PA trial ends in ${daysBefore} days`;
  const text = [
    `Hi ${ownerName},`,
    "",
    paymentDue
      ? `Your 14-day My AI PA free trial for ${businessName} is complete.`
      : `Your 14-day My AI PA free trial for ${businessName} ends in ${daysBefore} day${daysBefore === 1 ? "" : "s"}.`,
    `Your trial is scheduled to end on ${trialEndDate}.`,
    "",
    paymentDue
      ? "If you want service to continue, sign in to your dashboard and complete secure Stripe Checkout."
      : "No card is required during the free trial. Stripe Checkout becomes available in your dashboard after the trial ends.",
    paymentDue
      ? `Paid service is ${STRIPE_PLAN_DISPLAY}. No charge was made during your free trial.`
      : "If Checkout is not completed afterward, new AI calls pause automatically when the trial ends.",
    "",
    `Dashboard: ${FRONTEND_APP_URL}/#/dashboard`,
    "",
    "Thanks,",
    "My AI PA",
  ].join("\n");
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a;max-width:640px">
      <p style="font-size:13px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#2563eb">Trial reminder</p>
      <h1 style="font-size:30px;line-height:1.1;margin:0 0 16px">${paymentDue ? "Your free trial is complete" : `Your free trial ends in ${daysBefore} day${daysBefore === 1 ? "" : "s"}`}</h1>
      <p>Hi ${escapeHtml(ownerName)},</p>
      <p>Your 14-day My AI PA free trial for <strong>${escapeHtml(businessName)}</strong> is almost complete.</p>
      <p>Your trial is scheduled to end on <strong>${escapeHtml(trialEndDate)}</strong>.</p>
      <p>${paymentDue ? "If you want service to continue, complete secure Stripe Checkout from your dashboard." : "No card is required during your free trial. Stripe Checkout becomes available after the trial ends."}</p>
      <p><a href="${escapeHtml(`${FRONTEND_APP_URL}/#/dashboard`)}" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;font-weight:800;padding:13px 18px;border-radius:10px">Open your secure dashboard</a></p>
      <p style="font-size:14px;color:#475569">${paymentDue ? `Paid service is ${escapeHtml(STRIPE_PLAN_DISPLAY)}. No charge was made during your free trial.` : "If Checkout is not completed afterward, new AI calls pause automatically when the trial ends."}</p>
    </div>
  `;

  const calendarCopy = record.trialCalendarPolicy
    ? calendarTrialCopy(record.trialCalendarPolicy,{paymentDue}) : null;
  const messageSubject = calendarCopy?.subject || subject;
  const messageText = calendarCopy ? [
    `Hi ${ownerName},`, '', `For ${businessName}: ${calendarCopy.description}`,
    calendarCopy.paymentMessage, `Paid service is ${STRIPE_PLAN_DISPLAY}.`, '',
    `Dashboard: ${FRONTEND_APP_URL}/#/dashboard`, '', 'My AI PA',
  ].join('\n') : text;
  const messageHtml = calendarCopy ? `<div style="font-family:Arial,sans-serif;line-height:1.55">${escapeHtml(messageText).replace(/\n/g,'<br>')}</div>` : html;

  if (!emailConfig) {
    if (process.env.NODE_ENV !== "production" || isEnabled(process.env.EMAIL_VERIFICATION_DEV_MODE)) {
      console.warn("[stripe:trial-reminder] SMTP is not configured. Dev reminder email:", {
        to: record.ownerEmail,
        subject:messageSubject,
        text:messageText,
      });
      return { sent: false, devOnly: true };
    }
    const err = new Error("SMTP is not configured for trial reminders.");
    err.statusCode = 500;
    throw err;
  }

  const transporter = nodemailer.createTransport(emailConfig.transport);
  await transporter.sendMail({
    from: emailConfig.from,
    to: record.ownerEmail,
    subject:messageSubject,
    text:messageText,
    html:messageHtml,
  });

  return { sent: true };
}

async function processTrialReminders() {
  if (isEnabled(process.env.TRIAL_REMINDER_DISABLE)) return;

  const now = Date.now();
  const store = readTrialReminderStore();
  let changed = false;

  for (const [subscriptionId, record] of Object.entries(store)) {
    if (!record || ["cancelled", "payment_ready", "proof_blocked"].includes(record.status) || record.paymentMethodReady) continue;
    // Rebuild from the canonical schedule so older trials gain the post-trial
    // payment-due reminder without losing previously sent reminder state.
    const reminders = buildTrialReminderSchedule(record.trialEndAt, record.reminders, record.trialCalendarPolicy);
    for (const [key, reminder] of Object.entries(reminders)) {
      if (!reminder || ['sent','missed'].includes(reminder.status) || Number(reminder.dueAt || 0) > now) continue;
      if (reminder.expiresAt && Number(reminder.expiresAt) <= now) {
        reminders[key] = {...reminder,status:'missed',missedAt:new Date(now).toISOString()};
        changed = true;
        continue;
      }
      try {
        const delivery = await sendTrialPaymentReminder(record, reminder);
        if (delivery?.sent !== true) {
          throw new Error("Trial reminder mail function did not confirm it was sent.");
        }
        reminders[key] = {
          ...reminder,
          status: "sent",
          sentAt: new Date().toISOString(),
          lastError: "",
        };
        changed = true;
      } catch (error) {
        reminders[key] = {
          ...reminder,
          status: "error",
          lastError: error?.message || String(error),
          lastAttemptAt: new Date().toISOString(),
        };
        changed = true;
        console.error("[stripe:trial-reminder] reminder send failed", {
          subscriptionId,
          reminder: key,
          message: error?.message || String(error),
        });
      }
    }
    const expired = record.trialEndAt && Number(record.trialEndAt) <= now;
    store[subscriptionId] = {
      ...record,
      reminders,
      ...(expired ? { status: "expired" } : {}),
      updatedAt: new Date().toISOString(),
    };
  }

  if (changed) writeTrialReminderStore(store);
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderCustomerCalendarButtons(appointment) {
  if (!appointment?.id || appointment.status !== "CONFIRMED") return "";
  const links = buildCustomerCalendarLinks(appointment, "");
  return `<section class="calendar-actions" aria-label="Add this appointment to a calendar"><strong>Add to your calendar</strong><div><a href="${escapeHtml(links.google)}" target="_blank" rel="noopener">Google Calendar</a><a href="${escapeHtml(links.outlook)}" target="_blank" rel="noopener">Outlook or Hotmail</a><a href="${escapeHtml(links.apple)}">Apple / calendar file</a></div><small>No account connection is required.</small></section>`;
}

function sendAppointmentProposalPage(res, { appointment, state = "review", statusCode = 200 }) {
  const businessName = appointment?.business?.name || "the business";
  const when = appointment?.confirmedStart
    ? formatAppointmentDate(appointment.confirmedStart, appointment.timezone)
    : "the proposed time";
  const title = state === "accepted"
    ? "Your appointment is confirmed"
    : state === "change_requested"
      ? "Your reply was sent"
      : "Does this new time work?";
  const intro = state === "accepted"
    ? `${businessName} has been notified. Your calendar invitation is on its way.`
    : state === "change_requested"
      ? `${businessName} will review your request and send you another time. Nothing is booked yet.`
      : `${businessName} proposed a different time. The appointment will only be booked after you accept it.`;
  const token = escapeHtml(appointment?.calendarToken || "");
  const appointmentId = encodeURIComponent(appointment?.id || "");
  const controls = state === "review" ? `
    <form method="post" action="/api/appointments/${appointmentId}/customer-response">
      <input type="hidden" name="token" value="${token}">
      <button class="accept" type="submit" name="action" value="ACCEPT">Accept this time</button>
    </form>
    <details>
      <summary>I need another time</summary>
      <form class="change-form" method="post" action="/api/appointments/${appointmentId}/customer-response">
        <input type="hidden" name="token" value="${token}">
        <input type="hidden" name="action" value="REQUEST_CHANGE">
        <label for="customer-note">What time would work better? <span>(optional)</span></label>
        <textarea id="customer-note" name="customerNote" maxlength="500" placeholder="For example: Any weekday after 3 PM"></textarea>
        <button class="change" type="submit">Request another time</button>
      </form>
    </details>` : "";
  const icon = state === "accepted" ? "✓" : state === "change_requested" ? "↗" : "?";
  const calendarButtons = state === "accepted" ? renderCustomerCalendarButtons(appointment) : "";
  res.status(statusCode);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} | My AI PA</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f2f7fc;color:#07142a;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.page{min-height:100vh;display:grid;place-items:center;padding:24px}.card{width:min(100%,590px);background:#fff;border:1px solid #cfe0f2;border-radius:22px;padding:clamp(24px,6vw,46px);box-shadow:0 24px 70px rgba(18,72,126,.14)}.brand{color:#126dff;font-size:14px;font-weight:900;letter-spacing:.18em;text-transform:uppercase}.icon{display:grid;place-items:center;width:52px;height:52px;margin:28px 0 18px;border-radius:50%;background:#eaf3ff;color:#126dff;font-size:28px;font-weight:900}h1{margin:0;font-size:clamp(30px,7vw,45px);line-height:1.02;letter-spacing:-.045em}p{color:#526b85;line-height:1.6}.details{display:grid;gap:12px;margin:26px 0;padding:20px;border-radius:15px;background:#f7faff;border:1px solid #dbe8f5}.details div{display:grid;gap:4px}.details span,label{color:#62788f;font-size:12px;font-weight:900;letter-spacing:.08em;text-transform:uppercase}.details strong{font-size:17px}form{margin:0}button{width:100%;min-height:52px;border-radius:12px;padding:12px 18px;font:inherit;font-weight:900;cursor:pointer}.accept{border:1px solid #126dff;background:#126dff;color:#fff}.accept:hover{background:#075dda}details{margin-top:14px;border-top:1px solid #e2ebf4;padding-top:14px}summary{cursor:pointer;color:#35516f;font-weight:800;text-align:center;list-style:none}.change-form{display:grid;gap:11px;margin-top:18px}.change-form label span{font-weight:700;text-transform:none;letter-spacing:0}.change-form textarea{min-height:96px;resize:vertical;border:1px solid #bdcee1;border-radius:10px;padding:12px;font:inherit}.change{border:1px solid #9bb2ca;background:#fff;color:#193652}.fine{margin:18px 0 0;font-size:12px;text-align:center}.confirmed .icon{background:#e6f8ef;color:#067647}.calendar-actions{display:grid;gap:12px;margin:20px 0;padding:18px;border:1px solid #cfe0f2;border-radius:15px;background:#f7faff}.calendar-actions>div{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.calendar-actions a{display:grid;place-items:center;min-height:46px;padding:9px;border:1px solid #126dff;border-radius:10px;color:#075dda;font-size:13px;font-weight:900;text-align:center;text-decoration:none}.calendar-actions small{color:#62788f}@media(max-width:560px){.calendar-actions>div{grid-template-columns:1fr}}
</style></head><body><main class="page"><section class="card ${state === "accepted" ? "confirmed" : ""}"><div class="brand">My AI PA appointment reply</div><div class="icon" aria-hidden="true">${icon}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(intro)}</p><div class="details"><div><span>Business</span><strong>${escapeHtml(businessName)}</strong></div><div><span>${state === "review" ? "Proposed time" : state === "accepted" ? "Confirmed time" : "Time offered"}</span><strong>${escapeHtml(when)}</strong></div>${appointment?.service ? `<div><span>Service</span><strong>${escapeHtml(appointment.service)}</strong></div>` : ""}${appointment?.address ? `<div><span>Location</span><strong>${escapeHtml(appointment.address)}</strong></div>` : ""}</div>${calendarButtons}${controls}<p class="fine">This private link is for this appointment only.</p></section></main></body></html>`);
}

function sendAppointmentManagePage(res, { appointment, state = "manage", statusCode = 200 }) {
  const businessName = appointment?.business?.name || "the business";
  const when = appointment?.confirmedStart
    ? formatAppointmentDate(appointment.confirmedStart, appointment.timezone)
    : "the proposed time";
  const title = state === "cancelled" ? "Appointment cancelled" : state === "rescheduled" ? "New time requested" : "Manage your appointment";
  const intro = state === "cancelled"
    ? `${businessName} has been notified that you cancelled.`
    : state === "rescheduled"
      ? `Your new requested time was sent to ${businessName}. It is not booked until the business confirms it.`
      : "Need to make a change? You can request another time or cancel here.";
  const token = escapeHtml(appointment?.calendarToken || "");
  const appointmentId = encodeURIComponent(appointment?.id || "");
  const controls = state === "manage" ? `
    <details open><summary>Request another time</summary>
      <form method="post" action="/api/appointments/${appointmentId}/manage">
        <input type="hidden" name="token" value="${token}"><input type="hidden" name="action" value="RESCHEDULE">
        <label for="requested-start">New preferred date and time</label><input id="requested-start" name="requestedStart" type="datetime-local" required>
        <label for="customer-note">Note <span>(optional)</span></label><textarea id="customer-note" name="customerNote" maxlength="500" placeholder="For example: Any time after 3 PM"></textarea>
        <button class="primary" type="submit">Send new time request</button>
      </form>
    </details>
    <details><summary>Cancel appointment</summary>
      <form method="post" action="/api/appointments/${appointmentId}/manage">
        <input type="hidden" name="token" value="${token}"><input type="hidden" name="action" value="CANCEL">
        <p class="warning">This tells the business you will not attend this appointment.</p>
        <button class="danger" type="submit">Cancel appointment</button>
      </form>
    </details>` : "";
  const calendarButtons = state === "manage" ? renderCustomerCalendarButtons(appointment) : "";
  res.status(statusCode);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} | My AI PA</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f7fc;color:#07142a;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.page{min-height:100vh;display:grid;place-items:center;padding:24px}.card{width:min(100%,620px);background:#fff;border:1px solid #cfe0f2;border-radius:22px;padding:clamp(24px,6vw,46px);box-shadow:0 24px 70px rgba(18,72,126,.14)}.brand{color:#126dff;font-size:14px;font-weight:900;letter-spacing:.18em;text-transform:uppercase}h1{margin:26px 0 8px;font-size:clamp(30px,7vw,44px);line-height:1.04;letter-spacing:-.04em}p{color:#526b85;line-height:1.55}.details{display:grid;gap:12px;margin:24px 0;padding:20px;border-radius:15px;background:#f7faff;border:1px solid #dbe8f5}.details div,form{display:grid;gap:9px}.details span,label{color:#62788f;font-size:12px;font-weight:900;letter-spacing:.08em;text-transform:uppercase}.details strong{font-size:17px}details{margin-top:12px;border:1px solid #dbe8f5;border-radius:13px;padding:15px}summary{cursor:pointer;font-weight:900;color:#193652}form{margin-top:16px}input,textarea{width:100%;border:1px solid #bdcee1;border-radius:10px;padding:12px;font:inherit}textarea{min-height:88px;resize:vertical}button{min-height:50px;border-radius:10px;padding:12px 16px;font:inherit;font-weight:900;cursor:pointer}.primary{border:1px solid #126dff;background:#126dff;color:#fff}.danger{border:1px solid #d92d20;background:#fff;color:#b42318}.warning{font-size:13px}.fine{margin-top:18px;font-size:12px;text-align:center}.calendar-actions{display:grid;gap:12px;margin:20px 0;padding:18px;border:1px solid #cfe0f2;border-radius:15px;background:#f7faff}.calendar-actions>div{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.calendar-actions a{display:grid;place-items:center;min-height:46px;padding:9px;border:1px solid #126dff;border-radius:10px;color:#075dda;font-size:13px;font-weight:900;text-align:center;text-decoration:none}.calendar-actions small{color:#62788f}@media(max-width:560px){.calendar-actions>div{grid-template-columns:1fr}}
</style></head><body><main class="page"><section class="card"><div class="brand">My AI PA appointment</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(intro)}</p><div class="details"><div><span>Business</span><strong>${escapeHtml(businessName)}</strong></div><div><span>${state === "manage" ? "Current time" : "Previous time"}</span><strong>${escapeHtml(when)}</strong></div>${appointment?.service ? `<div><span>Service</span><strong>${escapeHtml(appointment.service)}</strong></div>` : ""}${appointment?.staffMember?.name ? `<div><span>Assigned to</span><strong>${escapeHtml(appointment.staffMember.name)}</strong></div>` : ""}</div>${calendarButtons}${controls}<p class="fine">This private link is for this appointment only.</p></section></main></body></html>`);
}

function isValidEmailAddress(value) {
  const email = String(value || "").trim();
  if (!email || email.length > 254 || [...email].some((character) => character.trim() === "")) return false;
  const atIndex = email.indexOf("@");
  if (atIndex <= 0 || atIndex !== email.lastIndexOf("@")) return false;
  const domain = email.slice(atIndex + 1);
  const dotIndex = domain.indexOf(".");
  return dotIndex > 0 && dotIndex < domain.length - 1;
}

function isEnabled(value) {
  return /^(1|true|yes|on)$/i.test(String(value || ""));
}

function normalizeForKey(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function hashKey(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 32);
}

function getClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "unknown").trim() || "unknown";
}

function checkWindowLimit(store, key, maxRequests, windowMs) {
  const now = Date.now();
  const record = store.get(key);
  if (!record || record.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, maxRequests - 1) };
  }

  record.count += 1;
  store.set(key, record);
  return {
    allowed: record.count <= maxRequests,
    remaining: Math.max(0, maxRequests - record.count),
    retryAfterMs: Math.max(0, record.resetAt - now),
  };
}

function consumeNamedRateLimit(namespace, rawKey, maxRequests, windowMs, now = Date.now()) {
  const key = `security-rate:${String(namespace || "general").slice(0, 80)}:${hashKey(rawKey)}`;
  return consumeRateLimit({ key, maxRequests, windowMs, now });
}

function setRetryAfterHeader(res, retryAfterMs) {
  if (!retryAfterMs) return;
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
}

async function getCustomerDashboardRateLimitDecision(req, { email, phone }) {
  const ip = getClientIp(req);
  const limits = [];
  const ipLimit = await consumeNamedRateLimit(
    "customer-dashboard-ip",
    ip,
    CUSTOMER_DASHBOARD_IP_MAX_REQUESTS,
    CUSTOMER_DASHBOARD_IP_WINDOW_MS
  );
  if (!ipLimit.allowed) limits.push(ipLimit);

  const lookupKeySource = [email, normalizeCustomerDashboardPhone(phone)].map(normalizeForKey).join("|");
  if (lookupKeySource.trim() !== "|") {
    const lookupLimit = await consumeNamedRateLimit(
      "customer-dashboard-lookup",
      lookupKeySource,
      CUSTOMER_DASHBOARD_LOOKUP_MAX_REQUESTS,
      CUSTOMER_DASHBOARD_LOOKUP_WINDOW_MS
    );
    if (!lookupLimit.allowed) limits.push(lookupLimit);
  }

  return {
    blocked: limits.length > 0,
    retryAfterMs: Math.max(...limits.map((limit) => limit.retryAfterMs || 0), 0),
  };
}

function rememberDuplicateSignup(key) {
  const now = Date.now();
  const previous = signupDuplicateSubmissions.get(key);
  signupDuplicateSubmissions.set(key, now + SIGNUP_DUPLICATE_WINDOW_MS);
  for (const [storedKey, expiresAt] of signupDuplicateSubmissions.entries()) {
    if (expiresAt <= now) signupDuplicateSubmissions.delete(storedKey);
  }
  return Boolean(previous && previous > now);
}

async function getSignupSecurityDecision(req, body, fields) {
  const security = body.security || {};
  const ip = getClientIp(req);
  const reasons = [];
  const reviewReasons = [];

  const elapsedMs = Number(security.clientElapsedMs || 0);
  if (elapsedMs > 0 && elapsedMs < SIGNUP_MIN_ELAPSED_MS) {
    reviewReasons.push("submitted_too_fast");
  }

  const identityKey = hashKey([fields.ownerEmail, fields.ownerPhone, fields.businessName].map(normalizeForKey).join("|"));
  const admission = await checkSignupAdmission({ security, ip,
    contactComplete: Boolean(fields.ownerPhone && fields.businessPhone && fields.businessAddress),
  }, {
    verifyCaptcha: verifySignupCaptcha,
    consumeIp: () => consumeNamedRateLimit(
      "signup-ip",
      ip,
      SIGNUP_IP_MAX_REQUESTS,
      SIGNUP_IP_WINDOW_MS
    ),
    consumeIdentity: () => consumeNamedRateLimit(
      "signup-identity",
      identityKey,
      SIGNUP_IDENTITY_MAX_REQUESTS,
      SIGNUP_IDENTITY_WINDOW_MS
    ),
  });
  reasons.push(...admission.reasons);
  const captcha = admission.captcha || {};

  const duplicateKey = hashKey([fields.ownerEmail, fields.ownerPhone, fields.businessName, fields.businessPhone].map(normalizeForKey).join("|"));
  if (!reasons.length && rememberDuplicateSignup(duplicateKey) && isEnabled(process.env.SIGNUP_REVIEW_DUPLICATES)) {
    reviewReasons.push("duplicate_submission");
  }

  const disposableDomains = new Set(["mailinator.com", "tempmail.com", "10minutemail.com", "guerrillamail.com", "yopmail.com"]);
  const emailDomain = normalizeForKey(fields.ownerEmail.split("@")[1] || "");
  if (disposableDomains.has(emailDomain)) {
    reviewReasons.push("disposable_email");
  }

  if (isEnabled(process.env.SIGNUP_REQUIRE_MANUAL_APPROVAL)) {
    reviewReasons.push("manual_approval_enabled");
  }

  return {
    ip,
    blocked: reasons.length > 0,
    reviewRequired: false,
    reasons,
    reviewReasons,
    captchaSkipped: Boolean(captcha.skipped),
    captchaProvider: configuredCaptchaProvider(),
    captchaDiagnostic: captcha.ok === false ? {
      provider: captcha.provider || configuredCaptchaProvider(),
      tokenLength: captcha.tokenLength,
      maxTokenLength: captcha.maxTokenLength,
    } : undefined,
    retryAfterMs: admission.retryAfterMs,
  };
}

function compactObject(value) {
  if (Array.isArray(value)) {
    const items = value
      .map((item) => compactObject(item))
      .filter((item) => item != null && item !== "" && !(typeof item === "object" && !Array.isArray(item) && !Object.keys(item).length));
    return items.length ? items : undefined;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value).reduce((acc, [key, item]) => {
      const compacted = compactObject(item);
      if (compacted == null || compacted === "") return acc;
      if (typeof compacted === "object" && !Array.isArray(compacted) && !Object.keys(compacted).length) {
        return acc;
      }
      acc[key] = compacted;
      return acc;
    }, {});
    return Object.keys(entries).length ? entries : undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }

  return value == null ? undefined : value;
}

function getSignupBillingIdentity(payload, extra = {}) {
  const business = payload?.business || {};
  const owner = payload?.owner || {};
  return {
    signupAttemptId: String(extra.signupAttemptId || buildMakeSignupEventKey(payload)).trim(),
    businessName: String(extra.businessName || business.name || "").trim(),
    ownerName: String(extra.ownerName || owner.name || "").trim(),
    ownerEmail: String(extra.ownerEmail || owner.email || "").trim(),
    ownerPhone: String(extra.ownerPhone || owner.phone || "").trim(),
    businessPhone: String(extra.businessPhone || business.phone || "").trim(),
    businessAddress: String(extra.businessAddress || business.address || "").trim(),
  };
}

async function createNoCardStripeTrialForSignup(payload, extra = {}) {
  if (!stripe || !STRIPE_PRICE_ID || STRIPE_TRIAL_DAYS <= 0) {
    return { ok: false, skipped: true, reason: "stripe_not_configured" };
  }

  const identity = getSignupBillingIdentity(payload, extra);
  if (!identity.ownerEmail || !isValidEmailAddress(identity.ownerEmail)) {
    return { ok: false, skipped: true, reason: "invalid_owner_email" };
  }
  const businessKey = signupBusinessKey(identity);
  if (!businessKey) throw Object.assign(new Error("Billing requires complete business identity."), { code: "SIGNUP_BUSINESS_IDENTITY_REQUIRED", statusCode: 409 });
  const record = listSignupDashboardRecords().find((item) => item.signupAttemptId === identity.signupAttemptId);
  assertSignupOpen(record || {});
  return runProvisioningStep({
    prisma, kind: "stripe-trial", idempotencyKey: businessKey,
    contextHash: hashKey(`${businessKey}:${STRIPE_PRICE_ID}:${STRIPE_TRIAL_DAYS}`),
    verifyCompleted: async (result) => {
      const subscription = await stripe.subscriptions.retrieve(result.subscription.id);
      return subscription.metadata?.businessKey === businessKey && !["canceled", "incomplete_expired", "unpaid"].includes(subscription.status);
    },
    execute: () => createBusinessStripeTrial(identity, businessKey, stripe,
      {calendarEligible:record?.trialCalendarEnrollmentVersion === TRIAL_CALENDAR_VERSION}),
  });
}

async function createBusinessStripeTrial(identity, businessKey, client = stripe, options = {}) {
  const priceId = options.priceId || STRIPE_PRICE_ID;
  if (options.calendarEligible === true && STRIPE_TRIAL_DAYS !== 14) {
    throw Object.assign(new Error('Calendar enrollment requires the standard 14-day trial configuration.'),
      {code:'TRIAL_CALENDAR_CONFIG_CONFLICT'});
  }

  const metadata = compactObject({
    businessKey,
    signupAttemptId: identity.signupAttemptId,
    businessName: identity.businessName,
    ownerName: identity.ownerName,
    ownerEmail: identity.ownerEmail,
    ownerPhone: identity.ownerPhone,
    businessPhone: identity.businessPhone,
    source: "my-ai-pa-signup",
    trialType: "no-card",
  });

  const existingCustomers = await client.customers.list({
    email: identity.ownerEmail,
    limit: 100,
  });
  const matches = (existingCustomers.data || []).filter((item) => item.metadata?.businessKey === businessKey || (
    !item.metadata?.businessKey
    && String(item.metadata?.businessName || "").trim().toLowerCase() === identity.businessName.toLowerCase()
    && normalizePhoneForMatch(item.metadata?.ownerPhone || item.phone) === normalizePhoneForMatch(identity.ownerPhone)
  ));
  if (matches.length > 1 || existingCustomers.has_more) throw Object.assign(new Error("Billing ownership is ambiguous."), { code: "SIGNUP_BILLING_OWNERSHIP_CONFLICT", statusCode: 409 });
  const existingCustomer = matches[0] || null;
  const customer = existingCustomer
    ? await client.customers.update(existingCustomer.id, {
        name: identity.ownerName || identity.businessName || undefined,
        phone: identity.ownerPhone || identity.businessPhone || undefined,
        metadata,
      })
    : await client.customers.create({
        email: identity.ownerEmail,
        name: identity.ownerName || identity.businessName || undefined,
        phone: identity.ownerPhone || identity.businessPhone || undefined,
        metadata,
      }, { idempotencyKey: `signup-customer:${businessKey}` });

  const subscriptions = await client.subscriptions.list({
    customer: customer.id,
    status: "all",
    limit: 20,
  });
  const matchingSubscriptions = subscriptions.data.filter((subscription) => {
    const status = String(subscription.status || "");
    if (["canceled", "incomplete_expired", "unpaid"].includes(status)) return false;
    const subMetadata = subscription.metadata || {};
    if (subMetadata.source !== "my-ai-pa-signup") return false;
    if (subMetadata.businessKey) return subMetadata.businessKey === businessKey;
    if (!identity.businessName) return false;
    return String(subMetadata.businessName || "").trim().toLowerCase() === identity.businessName.toLowerCase();
  });
  if (matchingSubscriptions.length > 1) throw Object.assign(new Error("Multiple live trials already exist for this business."), { code: "SIGNUP_BILLING_OWNERSHIP_CONFLICT", statusCode: 409 });
  const existingSubscription = matchingSubscriptions[0];
  if (subscriptions.has_more) throw Object.assign(new Error("Billing history requires review."), { code: "SIGNUP_BILLING_OWNERSHIP_CONFLICT", statusCode: 409 });
  if (existingSubscription) {
    await client.subscriptions.update(existingSubscription.id, { metadata: { ...existingSubscription.metadata, businessKey } });
    return { ok: true, customer, subscription: existingSubscription, reused: true };
  }

  // Only genuinely new standard trials enroll. A durable anchor keeps retry
  // parameters stable across process restarts and Toronto midnight.
  const calendar = options.calendarEligible === true && STRIPE_TRIAL_DAYS === 14 ? await prepareTrialCalendarEnrollment({
    db: options.db || prisma, businessKey, priceId,
    ...(options.now == null ? {} : {now:options.now}),
  }) : null;
  const subscription = await client.subscriptions.create({
    customer: customer.id,
    items: [{ price: priceId }],
    ...(calendar ? {trial_end:Date.parse(calendar.serviceCutoffAt) / 1000} : {trial_period_days:STRIPE_TRIAL_DAYS}),
    trial_settings: {
      end_behavior: {
        missing_payment_method: "pause",
      },
    },
    metadata: {...metadata,...(calendar ? metadataForCalendar(calendar) : {})},
  }, { idempotencyKey: `signup-trial:${businessKey}` });

  if (calendar) trialCalendarFromSubscription(subscription);

  return { ok: true, customer, subscription, reused: false };
}

async function attachNoCardStripeTrialToSignup(payload, extra = {}) {
  // Original requests and recovery can race the delivery callback. Keep the
  // trial clock stopped until this exact agent passes both test deliveries.
  const attemptId=getSignupBillingIdentity(payload,extra).signupAttemptId;
  const deliverySignup=latestCompletionSignup(attemptId);
  assertPendingSignupRecoveryIdentity(deliverySignup,payload);
  if(!signupDeliveryGatePassed(deliverySignup))return {skipped:true,code:'AGENT_TEST_PENDING',subscription:null};
  try {
    const trialResult = await createNoCardStripeTrialForSignup(payload, extra);
    if (!trialResult.subscription) return trialResult;

    const identity = getSignupBillingIdentity(payload, extra);
    upsertSignupDashboardFromSubscription(trialResult.subscription, {
      ...identity,
      makeStatus: extra.makeStatus,
      twilioPhoneNumber: extra.twilioPhoneNumber,
      stripeTrialType: "no-card",
      stripeTrialReused: Boolean(trialResult.reused),
    });
    if (TRIAL_USAGE_LIMIT_ENABLED) {
      setImmediate(() => {
        processTrialUsagePolicies().catch((error) => {
          console.error("[trial-usage] post-signup policy run failed", { message: error?.message || String(error) });
        });
      });
    }

    return trialResult;
  } catch (error) {
    const identity = getSignupBillingIdentity(payload, extra);
    const providerCode = String(error?.code || error?.decline_code || error?.type || "STRIPE_TRIAL_CREATION_FAILED")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_.:-]+/g, "_")
      .slice(0, 80);
    const providerStatus = Number(error?.statusCode || error?.status || error?.raw?.statusCode || 0);
    const alertError = Object.assign(new Error("Stripe could not create the no-card trial subscription."), {
      code: providerCode,
      provider: "stripe",
      providerCode,
      ...(Number.isInteger(providerStatus) && providerStatus >= 400 && providerStatus <= 599
        ? { providerStatus, upstreamStatus: providerStatus }
        : {}),
    });
    console.error("[stripe:no-card-trial] could not create trial subscription", {
      emailHash: hashKey(identity.ownerEmail),
      providerCode,
      providerStatus: providerStatus || null,
    });
    upsertSignupDashboardFromPayload(payload, {
      ...identity,
      makeStatus: extra.makeStatus,
      twilioPhoneNumber: extra.twilioPhoneNumber,
      stripeTrialError: providerCode,
    });
    safelyNotifyRuntimeFailure(alertError, {
      area: "billing and trial workflow",
      provider: "stripe",
      operation: "create no-card trial subscription",
      businessName: identity.businessName,
      snapshot: {
        "Trial created": "No",
        "Phone provisioning completed": Boolean(extra.twilioPhoneNumber) ? "Yes" : "No",
        "Provider code": providerCode,
        ...(providerStatus ? { "Provider status": String(providerStatus) } : {}),
      },
      dedupeFingerprint: `stripe-no-card-trial:${hashKey(identity.ownerEmail || identity.businessName || "unknown")}:${providerCode}`,
      lastCheckpoint: "Phone setup may have completed, but no Stripe trial subscription was recorded as active.",
    });
    return { ok: false, error: "Stripe trial subscription could not be created.", code: providerCode };
  }
}

function parseJsonObject(rawText) {
  try {
    const data = rawText ? JSON.parse(rawText) : {};
    return data && typeof data === "object" ? data : {};
  } catch (_err) {
    return {};
  }
}

function createProviderHttpError({ provider, operation, status, data, fallbackCode, responseHeaders }) {
  const normalizedProvider = String(provider || "provider").trim().toLowerCase();
  const providerCode = String(
    data?.code
      || data?.error?.code
      || data?.error_code
      || data?.type
      || fallbackCode
      || `${normalizedProvider}_request_failed`
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]+/g, "_")
    .slice(0, 80);
  const providerStatus = Number(status || 0);
  const error = new Error(`${String(provider || "Provider")} ${String(operation || "request")} failed.`);
  error.code = providerCode;
  error.provider = normalizedProvider;
  error.providerCode = providerCode;
  try{
    const id=responseHeaders?.get?.('twilio-request-id')||responseHeaders?.get?.('x-request-id');
    if(typeof id==='string'&&(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)||/^RQ[a-f0-9]{32}$/i.test(id)))error.providerRequestId=id;
  }catch{/* Missing provider request IDs never change the original error. */}
  error.providerDetail = providerFailureDetail(data, Object.entries(process.env)
    .filter(([key]) => /token|secret|password|api.?key|database_url/i.test(key)).map(([,value])=>value));
  if (Number.isInteger(providerStatus) && providerStatus >= 400 && providerStatus <= 599) {
    error.statusCode = providerStatus;
    error.providerStatus = providerStatus;
    error.upstreamStatus = providerStatus;
  }
  return error;
}

function createOpenAiResponseError({ operation, response, data, userMessage }) {
  const error = createProviderHttpError({
    provider: "OpenAI",
    operation,
    status: response?.status,
    data,
    fallbackCode: "OPENAI_REQUEST_FAILED",
  });
  error.message = String(userMessage || "The OpenAI request failed.");
  // Keep the public route response generic while retaining the real upstream
  // status separately for the operational classifier and Telegram incident.
  error.statusCode = 502;
  return error;
}

function getMakeTwilioPhoneNumber(data) {
  return String(
    data?.twilioPhoneNumber ||
      data?.twilio_phone_number ||
      data?.phoneNumber ||
      data?.assignedPhoneNumber ||
      data?.assigned_number ||
      data?.number ||
      data?.data?.twilioPhoneNumber ||
      data?.data?.phoneNumber ||
      ""
  ).trim();
}

function getMakeTwilioPhoneNumberFromText(rawText) {
  const text = String(rawText || "");
  const fieldMatch = text.match(/"twilioPhoneNumber"\s*:\s*"([^"\r\n]+)/i);
  if (fieldMatch?.[1]) return fieldMatch[1].trim();

  const phoneMatch = text.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
  return phoneMatch?.[0]?.trim() || "";
}

async function inspectSignupPhoneProvisioning(makeData, rawText, { fetchNumbers = fetchTwilioIncomingPhoneNumbers } = {}) {
  const rawNumber = getMakeTwilioPhoneNumber(makeData) || getMakeTwilioPhoneNumberFromText(rawText);
  if (!rawNumber) {
    return { status: "pending", e164: "", code: "PHONE_NUMBER_PENDING", message: "A Canadian forwarding number has not been assigned yet." };
  }
  const parsed = inspectCanadianNumber(rawNumber);
  if (!parsed.valid) {
    console.warn("[signup:provisioning] rejected non-Canadian assigned number", {
      areaCode: parsed.areaCode || "unreadable",
      numberLast4: parsed.e164.slice(-4),
    });
    return { status: "failed", e164: "", code: "CANADIAN_PHONE_REQUIRED", message: "The provider returned a number outside Canada. No number was assigned; retry setup." };
  }

  if (String(process.env.NODE_ENV || "").toLowerCase() === "production") {
    if (!TWILIO_REST_AUTH.configured) {
      return { status: "failed", e164: "", code: "PHONE_VALIDATION_UNAVAILABLE", message: "The number could not be verified with the phone provider. Retry setup." };
    }
    try {
      const owned = await fetchNumbers();
      const record = owned.find((item) => inspectCanadianNumber(item?.phone_number).e164 === parsed.e164);
      if (!record) {
        return { status: "failed", e164: "", code: "PHONE_NOT_OWNED", message: "The assigned number was not found in the production phone account. Retry setup." };
      }
      validateProvisionedCanadianNumber(record);
      if (!String(record?.voice_url || "").trim()) {
        return { status: "failed", e164: "", code: "VOICE_ROUTING_MISSING", message: "The assigned number is not ready for calls yet. Retry setup." };
      }
    } catch (error) {
      return { status: "failed", e164: "", code: String(error?.code || "PHONE_VALIDATION_FAILED"), message: "The assigned number could not be verified as call-ready. Retry setup." };
    }
  }

  return { status: "ready", e164: parsed.e164, code: "", message: "Canadian voice and SMS number verified." };
}

function buildStripeSignupMakePayload(signupPayload, checkoutSession) {
  const body = signupPayload && typeof signupPayload === "object" ? signupPayload : {};
  const countryCode = String(body.country || "").trim().toLowerCase();
  return compactObject({
    ...body,
    event: "signup.completed",
    submittedAt: new Date().toISOString(),
    source: {
      app: "my-ai-pa-signup",
      countryCode,
      country: countryCode === "ca" ? "Canada" : countryCode === "us" ? "United States" : undefined,
      stripeCheckoutSessionId: checkoutSession?.id || "",
    },
    security: {
      ...(body.security || {}),
      checkoutCompleted: true,
    },
    verification: {
      emailVerified: false,
      smsVerified: false,
    },
    stripe: {
      checkoutSessionId: checkoutSession?.id || "",
      customerId: typeof checkoutSession?.customer === "string" ? checkoutSession.customer : checkoutSession?.customer?.id || "",
      subscriptionId: typeof checkoutSession?.subscription === "string" ? checkoutSession.subscription : checkoutSession?.subscription?.id || "",
      paymentStatus: checkoutSession?.payment_status || "",
      status: checkoutSession?.status || "",
    },
  });
}

async function sendMakeSignupCompleted(payload, { resumeExistingOnly = false, beforeDispatch = async () => {} } = {}) {
  const { url, apiKey } = getMakeSignupWebhookConfig();
  if (!url) {
    const err = new Error("MAKE_SIGNUP_WEBHOOK_URL is not configured on the backend.");
    err.statusCode = 500;
    throw err;
  }

  let safeUrl;
  try {
    safeUrl = validateMakeWebhookUrl(url, process.env.MAKE_SIGNUP_WEBHOOK_ALLOWED_HOSTS);
  } catch (error) {
    const err = new Error(error?.message || "MAKE_SIGNUP_WEBHOOK_URL is invalid.");
    err.statusCode = 500;
    err.code = "MAKE_SIGNUP_INVALID_URL";
    throw err;
  }

  const signingSecret = getProvisioningSigningSecret();
  if (!signingSecret) {
    const err = new Error("Provisioning request signing is not configured on the backend.");
    err.statusCode = 503;
    err.code = "PROVISIONING_SIGNING_NOT_CONFIGURED";
    throw err;
  }
  const proposedPayload = normalizeSignupProvisioningPayload(payload, {
    signingSecret,
    defaultRegion: process.env.TWILIO_DEFAULT_CANADIAN_REGION || "ON",
    allowRegionalFallback: process.env.SIGNUP_REGIONAL_AREA_FALLBACK_ENABLED === 'true',
  });
  const eventKey = buildMakeSignupEventKey(payload);
  const registered = await registerSignupProvisioningContextForAttempt({
    prisma,
    payload: proposedPayload,
    eventKey,
  });
  const normalizedPayload = registered.payload;
  const canonicalEventKey = registered.eventKey;
  // Surface legacy/archived resource conflicts before Make's error handler can
  // replace the actual backend reason with a generic provisioning rejection.
  await assertSignupLegacyResourcesSafe(normalizedPayload, canonicalEventKey);
  if (canonicalEventKey !== eventKey) {
    // A new browser submission is still a separate verification/status record.
    // After verified handoff, close that history entry and resume the existing
    // business setup. Never hand out its status token before verification.
    const canonical = listSignupDashboardRecords().find((item) => item.signupAttemptId === canonicalEventKey);
    assertSignupOpen(canonical || {});
    const closed = await prisma.signupAttempt.findUnique({ where: { eventKey: canonicalEventKey } });
    assertSignupOpen(closed || {});
    const sourceKey = signupBusinessKey(payload);
    if (!sourceKey || sourceKey !== signupBusinessKey(normalizedPayload)
      || sourceKey !== signupBusinessKey(canonical || {}) || sourceKey !== signupBusinessKey(closed || {})
      || !(payload.verification?.smsVerified || payload.verification?.emailVerified)) {
      throw Object.assign(new Error("Verify the exact existing business ownership before resuming setup."), { code: "SIGNUP_RESUME_OWNERSHIP_UNCONFIRMED", statusCode: 409, provider: "DATABASE", failedStage: "BACKEND_REQUEST" });
    }
    await updateSignupAttempt(payload, { status: "superseded_duplicate", stage: "closed", detail: "Resumed the existing business setup without creating another", reviewRequired: false });
    upsertSignupDashboardRecord({
      signupAttemptId: eventKey, businessName: payload.business?.name,
      ownerEmail: payload.owner?.email, ownerPhone: payload.owner?.phone,
      status: "superseded_duplicate", canonicalSignupAttemptId: canonicalEventKey, reviewRequired: false,
    });
    if (resumeExistingOnly) {
      // Do not replay Make, samples, completion texts or billing for a duplicate.
      // Its verified link now reads the canonical job's saved result/progress.
      await safelyNotifySignupOperations(payload, { state: "existing_setup_resumed", record: canonical });
      if (/error|failed|review/i.test(String(canonical.status || "")) || canonical.reviewRequired) {
        await safelyNotifySignupOperations(normalizedPayload, { state: "provisioning_failed", record: canonical,
          detail: "The verified repeat signup found an existing setup problem. No automatic retry was run.", reasonCode: canonical.makeProviderCode || canonical.phoneProvisioningCode || "EXISTING_SIGNUP_NEEDS_ATTENTION" });
      }
      return { existingSignup: true };
    }
  }
  const headers = buildMakeSignupHeaders({ apiKey, eventKey: canonicalEventKey });
  const { saveRecoveryCopy, recordRecoveryOperation } = require("./intakeRecoveryJournal");
  // Persist the exact signed intake before Make receives it. A storage failure
  // stops delivery; there is no fire-and-forget or local-file fallback.
  const recoveryIdentity = await saveRecoveryCopy({ prisma, payload: normalizedPayload, secret: signingSecret });
  const recoveryOperationId = crypto.randomUUID();
  await recordRecoveryOperation({ prisma, identity: recoveryIdentity, operationId: recoveryOperationId, kind: "handoff", status: "started" });
  const timeoutMs = parseMakeSignupTimeoutMs(process.env.MAKE_SIGNUP_TIMEOUT_MS);
  const startedAt = Date.now();

  try {
    let response, rawText;
    let handoffTrace;
    try {
      await beforeDispatch();
      handoffTrace = provisioningRequestTrace.startHandoff(canonicalEventKey, normalizedPayload.provisioning);
      const observation = typeof executionEvidence==='object' ? executionEvidence.issue(canonicalEventKey,normalizedPayload.provisioning) : null;
      const handoff = await readMakeSignupHandoff({ url: safeUrl, options: {
        method: "POST",
        headers,
        body: JSON.stringify(observation ? {...normalizedPayload,observation} : normalizedPayload),
        signal: createTimeoutSignal(timeoutMs),
      }, onUncertain: ({ code }) => recordRecoveryOperation({ prisma, identity: recoveryIdentity, operationId: recoveryOperationId, kind: "handoff", status: "uncertain", failureCode: code }) });
      response = handoff.response; rawText = handoff.text;
      handoffTrace.finish(response.status); // HTTP receipt, never setup-success proof.
    } catch (error) {
      if (handoffTrace) handoffTrace.failure(error);
      console.error("[make:signup] webhook request failed", {
        eventKey,
        durationMs: Date.now() - startedAt,
        reason: error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "network_error",
      });
      if (error.provider === "MAKE" || error.code === "SIGNUP_JOB_LEASE_LOST") throw error;
      const err = new Error("Make webhook could not be reached.", { cause: error });
      err.statusCode = 502;
      err.code = error?.name === "TimeoutError" || error?.name === "AbortError"
        ? "MAKE_SIGNUP_TIMEOUT"
        : "MAKE_SIGNUP_UNREACHABLE";
      err.providerCode = error?.code || error?.cause?.code || err.code;
      throw err;
    }

    // Accepted is not delivered, provisioned, or ready. The existing downstream
    // provider checks still determine completion. A timeout remains uncertain.
    await recordRecoveryOperation({ prisma, identity: recoveryIdentity, operationId: recoveryOperationId, kind: "handoff", status: response.ok ? "accepted" : "uncertain" });
    const requestId = getMakeRequestId(response);
    if (!response.ok) {
      console.error("[make:signup] webhook rejected request", {
        status: response.status,
        eventKey,
        requestId,
        durationMs: Date.now() - startedAt,
      });
      const err = new Error("Make webhook rejected the signup handoff.");
      err.statusCode = 502;
      err.code = "MAKE_SIGNUP_REJECTED";
      err.upstreamStatus = response.status;
      throw err;
    }

    return {
      status: response.status,
      body: rawText,
      data: parseJsonObject(rawText),
      eventKey,
      requestId,
      durationMs: Date.now() - startedAt,
      diagnosticOperationId: recoveryOperationId,
      provisioningIdempotencyKey: normalizedPayload.provisioning.idempotencyKey,
    };
  } catch (error) {
    error.signupDiagnosticOperationId = recoveryOperationId;
    throw error;
  }
}

function requireAdmin(req, res, next) {
  try {
    if (hasValidAdminSession(req) || (!ADMIN_TOTP_SECRET && hasValidAdminPassword(req))) {
      return next();
    }
    return res.status(401).json({ error: "Invalid admin password." });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || "Admin authentication failed." });
  }
}

function getAdminActorHash(req) {
  return hashKey(`admin:${getClientIp(req)}`).slice(0, 32);
}

function hasValidMonitorKey(req) {
  if (!MONITOR_API_KEY) return false;
  const authorization = String(req.headers.authorization || "").trim();
  const bearer = authorization.slice(0, 7).toLowerCase() === "bearer "
    ? authorization.slice(7).trim()
    : "";
  const supplied = String(req.headers["x-monitor-api-key"] || bearer).trim();
  return safeEqualString(supplied, MONITOR_API_KEY);
}

function requireMonitorKey(req, res, next) {
  if (!MONITOR_API_KEY) return res.status(503).json({ error: "Production monitoring is not configured." });
  if (!hasValidMonitorKey(req)) return res.status(401).json({ error: "Invalid monitor key." });
  return next();
}

function requireIntegrationKey(req, res, next) {
  if (!INTEGRATION_API_KEY) {
    return res.status(503).json({ error: "INTEGRATION_API_KEY is not configured." });
  }
  if (!hasValidIntegrationKey(req)) {
    return res.status(401).json({ error: "Invalid integration key." });
  }
  return next();
}

function requireVapiWebhookKey(req, res, next) {
  if (!getVapiWebhookSecret()) {
    return res.status(503).json({ error: "Vapi webhook authentication is not configured." });
  }
  if (!hasValidVapiWebhookKey(req)) {
    return res.status(401).json({ error: "Invalid Vapi webhook secret." });
  }
  req.vapiWebhookAuthenticated = true;
  return next();
}

const captureProvisioningAuthFailure=createProvisioningAuthFailureCapture({record:input=>
  safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,...input,release:process.env.RENDER_GIT_COMMIT||''})});
function rejectProvisioningAuthentication(req,res,{phase,code,status,message}) {
  // Preserve the public response and admission rules. No caller-supplied ID or
  // token is attributed to a signup. Sampling prevents anonymous DB-write floods.
  const error=Object.assign(new Error(message),{code,statusCode:status});
  provisioningRequestTrace.inputAuthentication?.(req,phase,code.endsWith('NOT_CONFIGURED')?'unconfigured':'rejected');
  provisioningRequestTrace.failure(req, error); // Before the fallible DB capture.
  void captureProvisioningAuthFailure(req,phase,error,provisioningRequestTrace.diagnosis?.(req)).then(result=>{
    if(!result?.recorded&&!result?.suppressed&&!result?.ignored)console.warn('[bug-history] authentication diagnostic save unconfirmed; no capture retry');
  }).catch(()=>{});
  return res.status(status).json({error:message});
}
function hasValidProvisioningConnectionKey(req) {
  return hasValidIntegrationKey(req)
    || safeEqualString(String(req.headers['x-make-apikey'] || '').trim(), getMakeSignupWebhookConfig().apiKey)
    || safeEqualString(String(req.headers['x-make-webhook-token'] || '').trim(), getMakeSignupWebhookToken());
}
function requireProvisioningKey(req, res, next) {
  provisioningRequestTrace.captureInputs?.(req);
  provisioningRequestTrace.observeProof(req, getProvisioningAuthorizationInput(req));
  const makeSignupKey = getMakeSignupWebhookConfig().apiKey;
  const suppliedMakeKey = String(req.headers["x-make-apikey"] || "").trim();
  const makeWebhookToken = getMakeSignupWebhookToken();
  const suppliedWebhookToken = String(req.headers["x-make-webhook-token"] || "").trim();
  if (
    hasValidIntegrationKey(req)
    || safeEqualString(suppliedMakeKey, makeSignupKey)
    || safeEqualString(suppliedWebhookToken, makeWebhookToken)
  ) {
    provisioningRequestTrace.checkpoint(req, 'connection_verified');
    return next();
  }
  if (!INTEGRATION_API_KEY && !makeSignupKey && !makeWebhookToken) {
    return rejectProvisioningAuthentication(req,res,{phase:'key-auth',code:'PROVISIONING_AUTH_NOT_CONFIGURED',status:503,message:'Provisioning authentication is not configured.'});
  }
  return rejectProvisioningAuthentication(req,res,{phase:'key-auth',code:'PROVISIONING_AUTH_INVALID',status:401,message:'Invalid provisioning key.'});
}

function getProvisioningSigningSecret() {
  return String(
    process.env.PROVISIONING_SIGNING_SECRET
      || process.env.MAKE_SIGNUP_WEBHOOK_API_KEY
      || process.env.INTEGRATION_API_KEY
      || ""
  ).trim();
}

function getProvisioningAuthorizationInput(req) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const query = req.query && typeof req.query === "object" ? req.query : {};
  const provisioning = body.provisioning && typeof body.provisioning === "object" ? body.provisioning : {};
  return {
    idempotencyKey: String(
      provisioning.idempotencyKey || body.idempotencyKey || query.idempotencyKey || ""
    ).trim().toLowerCase(),
    contextHash: String(
      provisioning.contextHash || body.contextHash || query.contextHash || ""
    ).trim().toLowerCase(),
    authorizationToken: String(
      req.headers["x-provisioning-token"]
        || provisioning.authorizationToken
        || body.authorizationToken
        || query.authorizationToken
        || ""
    ).trim().toLowerCase(),
  };
}

function requireProvisioningAuthorization(req, res, next) {
  const secret = getProvisioningSigningSecret();
  if (!secret) return rejectProvisioningAuthentication(req,res,{phase:'signature-auth',code:'PROVISIONING_SIGNING_NOT_CONFIGURED',status:503,message:'Provisioning request signing is not configured.'});
  const input = getProvisioningAuthorizationInput(req);
  if (!/^[a-f0-9]{64}$/.test(input.idempotencyKey) || !/^[a-f0-9]{64}$/.test(input.contextHash)) {
    return rejectProvisioningAuthentication(req,res,{phase:'signature-auth',code:'PROVISIONING_AUTHORIZATION_INVALID',status:401,message:'Invalid signed provisioning request.'});
  }
  if (!verifyProvisioningContextToken(
    input.contextHash,
    input.idempotencyKey,
    input.authorizationToken,
    secret
  )) {
    return rejectProvisioningAuthentication(req,res,{phase:'signature-auth',code:'PROVISIONING_AUTHORIZATION_INVALID',status:401,message:'Invalid signed provisioning request.'});
  }
  req.provisioningAuthorization = input;
  provisioningRequestTrace.verifiedProof(req, input);
  return next();
}

// Strictly read-only proof collection for the isolated association writer.
// No provisioning callbacks, durable claims, trial creation or message helpers.
async function readSignupAssociationDatabaseEvidence(scope, db = prisma) {
  const refuse = code => { throw Object.assign(new Error(code), { code, statusCode: 409 }); };
  if (![scope.sourceId, scope.phantomId].every(id => /^signup_[a-f0-9]{32}$/.test(id || ''))
    || scope.sourceId === scope.phantomId || !/^\+1[2-9]\d{9}$/.test(scope.number || '')
    || !/^PN[a-f0-9]{32}$/i.test(scope.twilioSid || '')
    || ![scope.assistantId, scope.phoneId].every(id => /^[a-z0-9-]{1,160}$/i.test(id || ''))) refuse('ASSOCIATION_SCOPE_INVALID');
  const [sourceAttempt, phantomAttempt, otherAttempts] = await Promise.all([
    db.signupAttempt.findUnique({ where: { eventKey: scope.sourceId } }),
    db.signupAttempt.findUnique({ where: { eventKey: scope.phantomId }, select: { eventKey: true } }),
    db.signupAttempt.findMany({ where: { eventKey: { notIn: [scope.sourceId, scope.phantomId] }, OR: [
      { assignedPhone: scope.number }, { vapiAssistantId: scope.assistantId }, { vapiPhoneNumberId: scope.phoneId },
    ] }, select: { eventKey: true } }),
  ]);
  const businessKey = signupBusinessKey(sourceAttempt || {});
  if (!businessKey || phantomAttempt || otherAttempts.length) refuse('ASSOCIATION_BINDING_UNPROVEN');
  const context = (await db.runtimeStore.findUnique({ where: { key: contextStoreKey(businessKey) } }))?.data;
  if (!context?.payload || registeredSignupEventKey(context) !== scope.sourceId
    || buildMakeSignupEventKey(context.payload) !== scope.phantomId) refuse('ASSOCIATION_BINDING_UNPROVEN');
  const signatureVerified = verifySignupProvisioningAuthorization(context.payload, getProvisioningSigningSecret());
  if (!signatureVerified) refuse('ASSOCIATION_CONTEXT_UNPROVEN');
  const receipts = {};
  await Promise.all(['twilio-number', 'vapi-assistant', 'vapi-import'].map(async kind => {
    receipts[kind] = (await readProvisioningStep({ prisma: db, kind, idempotencyKey: businessKey })).data;
  }));
  if (Object.values(receipts).some(r => r?.status !== 'completed' || r.contextHash !== context.contextHash)
    || receipts['twilio-number'].result?.twilioPhoneNumber !== scope.number
    || (receipts['twilio-number'].result?.sid || receipts['twilio-number'].result?.twilioSid) !== scope.twilioSid
    || receipts['vapi-assistant'].result?.assistantId !== scope.assistantId
    || receipts['vapi-import'].result?.id !== scope.phoneId) refuse('ASSOCIATION_RECEIPTS_UNPROVEN');
  return { sourceAttempt, phantomAttempt, otherAttempts, context, receipts, signatureVerified };
}

async function readSignupAssociationEvidence(scope) {
  const evidence = await readSignupAssociationDatabaseEvidence(scope);
  const [numbers, phone, assistant] = await Promise.all([
    fetchTwilioIncomingPhoneNumbers({ requireComplete: true }),
    requestVapiResource(`phone-number/${encodeURIComponent(scope.phoneId)}`),
    requestVapiResource(`assistant/${encodeURIComponent(scope.assistantId)}`),
  ]);
  const matches = numbers.filter(n => n.sid === scope.twilioSid || n.phone_number === scope.number);
  if (matches.length !== 1) throw Object.assign(new Error('Provider identity conflict.'), { code: 'ASSOCIATION_PROVIDER_CONFLICT', statusCode: 409 });
  const twilio = matches[0];
  return { ...evidence,
    provider: { twilio: { sid: twilio.sid, number: twilio.phone_number, name: twilio.friendly_name },
      phone: { id: phone.id, number: getVapiPhoneNumber(phone), assistantId: getVapiAssistantId(phone), status: phone.status,
        businessId: phone.businessId, metadata: { businessId: phone.metadata?.businessId } },
      assistant: { id: assistant.id, contentFingerprint: fingerprintAssistantContent(assistant),
        businessId: assistant.businessId, metadata: { businessId: assistant.metadata?.businessId } } },
    reserveNumbers: numbers.filter(n => /^myaipa-reserve-held-20261110-[1-5]$/.test(n.friendly_name || '')).map(n => n.phone_number),
  };
}

async function loadTrustedProvisioningContext(req) {
  const authorization = req.provisioningAuthorization || getProvisioningAuthorizationInput(req);
  const registered = await provisioningRequestTrace.step(req, 'context_load', () => loadSignupProvisioningContextForAttempt({
    prisma,
    idempotencyKey: authorization.idempotencyKey,
    contextHash: authorization.contextHash,
    lock: true,
    trace: checkpoint => provisioningRequestTrace.contextCheckpoint(req, checkpoint),
  }));
  const payload = registered.payload;
  if (!verifySignupProvisioningAuthorization(payload, getProvisioningSigningSecret())) {
    const error = new Error("The registered provisioning context failed authorization.");
    error.statusCode = 401;
    error.code = "PROVISIONING_CONTEXT_AUTHORIZATION_FAILED";
    throw error;
  }
  // Transient redaction inputs only; never returned, logged or persisted.
  req.signupDiagnosticPrivateValues=payload;
  const attemptId = registered.eventKey;
  // Bind diagnostics only after server-owned context and signature verification,
  // but before lifecycle/legacy checks that can fail before a provider claim.
  // This is attribution, not permission to provision or mark setup complete.
  req.signupProvisioningAttemptId = attemptId;
  provisioningRequestTrace.bindSignup(req, attemptId);
  provisioningRequestTrace.captureInputs?.(req,payload);
  const attempt = await provisioningRequestTrace.step(req, 'lifecycle_check', () => prisma.signupAttempt.findUnique({ where: { eventKey: attemptId } }));
  assertSignupOpen(attempt || {});
  const record = listSignupDashboardRecords().find((item) => item.signupAttemptId === attemptId);
  assertSignupOpen(record || {});
  const businessRegistry = await prisma.runtimeStore.findUnique({ where: { key: `signup-business:${signupBusinessKey(payload)}` } });
  if (businessRegistry?.data?.closed) assertSignupOpen({ status: "archived" });
  if (payload.provisioning?.businessKey) {
    await assertSignupLegacyResourcesSafe(payload, attemptId);
  } else {
    const identity = signupBusinessKey(payload);
    const ambiguous = listSignupDashboardRecords().some((item) => !isClosedSignup(item) && signupHasProvisioningOrBillingResources(item)
      && String(item.ownerEmail || "").trim().toLowerCase() === String(payload.owner?.email || "").trim().toLowerCase()
      && normalizePhoneForMatch(item.ownerPhone) === normalizePhoneForMatch(payload.owner?.phone)
      && signupBusinessKey(item) && signupBusinessKey(item) !== identity);
    if (ambiguous) throw Object.assign(new Error("Legacy owner-scoped resources require business identity migration."), { code: "SIGNUP_BUSINESS_MIGRATION_REQUIRED", statusCode: 409 });
  }
  // Provider callbacks must keep the server-owned binding. Normalization can
  // change the payload hash for legacy signups that have no explicit ID.
  req.signupProvisioningAttemptId = attemptId;
  provisioningRequestTrace.checkpoint(req, 'context_validation_completed');
  if(typeof executionEvidence==='object' && executionEvidence.active())require('./signupExecutionEvidence').assertRequiredInputs(req,payload);
  return payload;
}

async function assertSignupLegacyResourcesSafe(payload, attemptId) {
  if (!payload.provisioning?.businessKey) return;
  let numbers;
  const readStripe = async (reader, absent) => {
    if (!stripe) throw new Error("Stripe resource verification is unavailable.");
    try { return await reader(); } catch (error) {
      if (error?.code === "resource_missing" && Number(error?.statusCode) === 404) return absent;
      throw error;
    }
  };
  await assertLegacyBusinessResourcesSafe({
    records: listSignupDashboardRecords(), businessKey: payload.provisioning.businessKey,
    attemptId, hasResources: signupHasProvisioningOrBillingResources,
    inspectArchived: (record) => inspectArchivedSignupResources(record, {
      readTwilioNumbers: async () => numbers || (numbers = await fetchTwilioIncomingPhoneNumbers()),
      readVapi: async (resource, id) => {
        try {
          const value = await requestVapiResource(`${resource}/${encodeURIComponent(id)}`);
          if (value?.id !== id) throw new Error("Provider resource verification returned an unexpected response.");
          return value;
        } catch (error) { if (error?.providerStatus === 404) return null; throw error; }
      },
      readSubscription: (id) => readStripe(() => stripe.subscriptions.retrieve(id), null),
      readCheckout: (id) => readStripe(() => stripe.checkout.sessions.retrieve(id), null),
      readCustomerSubscriptions: (id) => readStripe(() => stripe.subscriptions.list({ customer: id, status: "all", limit: 100 }).autoPagingToArray({ limit: 10000 }), []),
    }),
  });
}

async function requireCompletedProvisioningStage(authorization, kind, fields, req) {
  const state = await readProvisioningStep({
    prisma,
    kind,
    idempotencyKey: authorization.idempotencyKey,
  });
  provisioningRequestTrace.compareReceipt?.(req,kind,state);
  if (state.data.status !== "completed" || !state.data.result) {
    const error = new Error(`The required ${kind} provisioning stage is not complete.`);
    error.statusCode = 409;
    error.code = "PROVISIONING_STAGE_DEPENDENCY_MISSING";
    throw error;
  }
  for (const [field, expected] of Object.entries(fields || {})) {
    if (String(state.data.result?.[field] || "").trim() !== String(expected || "").trim()) {
      const error = new Error(`The ${kind} provisioning result does not match this request.`);
      error.statusCode = 409;
      error.code = "PROVISIONING_STAGE_RESULT_MISMATCH";
      throw error;
    }
  }
  return verifyCompletedProvisioningResult({
    prisma, key: state.key, result: state.data.result,
    verifyCompleted: (result) => verifySavedProvisioningResources(kind, result),
  });
}

async function verifySavedProvisioningResources(kind, result) {
  const readSavedVapiResource = async (resource, id) => {
    if (!id) return null;
    try {
      const live = await requestVapiResource(`${resource}/${encodeURIComponent(id)}`);
      if (live?.id !== id) {
        const error = new Error("Provider resource verification returned an unexpected response.");
        error.code = "PROVISIONING_RESULT_UNVERIFIED";
        error.statusCode = 502;
        throw error;
      }
      return live;
    } catch (error) {
      if (error?.providerStatus === 404) return null;
      throw error;
    }
  };
  if (kind === "twilio-number") {
    const numbers = await fetchTwilioIncomingPhoneNumbers();
    const sid = String(result.twilioSid || result.sid || "");
    const number = normalizePhoneForMatch(result.twilioPhoneNumber || result.phoneNumber);
    return Boolean(sid && number && numbers.some((item) => item.sid === sid
      && normalizePhoneForMatch(item.phone_number) === number));
  }
  if (kind === "vapi-assistant") {
    return Boolean(await readSavedVapiResource("assistant", result.assistantId));
  }
  if (kind === "vapi-import") {
    const [phone, assistant] = await Promise.all([
      readSavedVapiResource("phone-number", result.id || result.phoneNumberId),
      readSavedVapiResource("assistant", result.assistantId),
    ]);
    if (!phone || !assistant
      || normalizePhoneForMatch(getVapiPhoneNumber(phone)) !== normalizePhoneForMatch(result.number || result.twilioPhoneNumber)) return false;
    if (getVapiAssistantId(phone) === result.assistantId) return true;
    const gate = await readTrialGateConfiguration({ phoneNumberId: phone.id, phoneNumber: phone });
    return Boolean(!getVapiAssistantId(phone) && gate?.status === "active" && gate?.assistantId === result.assistantId
      && gate?.phoneNumberId === phone.id
      && normalizePhoneForMatch(gate?.phoneNumber) === normalizePhoneForMatch(getVapiPhoneNumber(phone))
      && getVapiNestedString(phone, ["server.url", "serverUrl"]) === TRIAL_USAGE_GATE_WEBHOOK_URL);
  }
  return false;
}

function sanitizeAdminCall(call) {
  if (!call) return call;
  const transcript = typeof call.transcript === "string" ? call.transcript : null;
  const recordingUrl = typeof call.recordingUrl === "string" ? call.recordingUrl : null;
  return {
    ...call,
    toolCallSummary: call.toolCallSummary ? {...call.toolCallSummary,
      ...(call.toolCallSummary.intakeReport ? {intakeReport: postCallIntakeReport.stripValues(call.toolCallSummary.intakeReport)} : {})} : call.toolCallSummary,
    intakeReport: postCallIntakeReport.projectIntakeReport(call.toolCallSummary?.intakeReport,{adminCall:call,notifications:call.notificationEvidence||notificationEvidence(call.toolCallSummary)}),
    auditPaths: call.toolCallSummary?.intakeReport?.audit ? {json:`/api/admin/calls/${call.id}/audit?format=json`,markdown:`/api/admin/calls/${call.id}/audit?format=markdown`,pdf:`/api/admin/calls/${call.id}/audit?format=pdf`} : null,
    notificationEvidence: call.notificationEvidence || notificationEvidence(call.toolCallSummary),
    transcript: EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN ? transcript : null,
    transcriptAvailable: Boolean(transcript),
    transcriptProtected: Boolean(transcript) && !EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN,
    recordingUrl: EXPOSE_RECORDING_URLS_IN_ADMIN ? recordingUrl : null,
    recordingAvailable: Boolean(recordingUrl),
    recordingProtected: Boolean(recordingUrl) && !EXPOSE_RECORDING_URLS_IN_ADMIN,
  };
}

function sanitizeAdminLead(lead) {
  if (!lead) return lead;
  return {
    ...lead,
    call: sanitizeAdminCall(lead.call),
  };
}

async function cleanupSensitiveCallData() {
  const jobs = [];
  const now = Date.now();
  jobs.push(postCallIntakeReport.redactExpiredReports({prisma,now}).then(count=>({key:'intakeReportValues',count})));
  jobs.push(require('./smsNotificationDrafts').redactExpiredNotificationDrafts({ prisma, now })
    .then(count => ({ key: 'notificationDrafts', count })));

  if (CALL_TRANSCRIPT_RETENTION_DAYS > 0) {
    const cutoff = new Date(now - CALL_TRANSCRIPT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    jobs.push(
      prisma.call.updateMany({
        where: {
          transcript: { not: null },
          startedAt: { lt: cutoff },
        },
        data: { transcript: null },
      }).then((result) => ({ key: "transcripts", count: result?.count || 0 }))
    );
  }

  if (CALL_RECORDING_RETENTION_DAYS > 0) {
    const cutoff = new Date(now - CALL_RECORDING_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    jobs.push(
      prisma.call.updateMany({
        where: {
          recordingUrl: { not: null },
          startedAt: { lt: cutoff },
        },
        data: { recordingUrl: null },
      }).then((result) => ({ key: "recordings", count: result?.count || 0 }))
    );
  }

  jobs.push(
    prisma.runtimeStore.deleteMany({
      where: {
        key: { startsWith: AUDIT_PREFIX },
        createdAt: { lt: new Date(now - ADMIN_AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000) },
      },
    }).then((result) => ({ key: "adminAudit", count: result?.count || 0 }))
  );

  if (!jobs.length) return;
  const results = await Promise.all(jobs);
  const transcriptResult = results.find((item) => item.key === "transcripts");
  const recordingResult = results.find((item) => item.key === "recordings");
  const auditResult = results.find((item) => item.key === "adminAudit");
  console.log("[call-data-cleanup]", {
    transcriptsCleared: transcriptResult?.count || 0,
    recordingUrlsCleared: recordingResult?.count || 0,
    adminAuditEventsCleared: auditResult?.count || 0,
  });
}

async function enforceAssistantRateLimit(req, res, next) {
  const ip = getClientIp(req);
  try {
    const decision = await consumeNamedRateLimit(
      "public-assistant",
      ip,
      ASSISTANT_MAX_REQUESTS_PER_WINDOW,
      ASSISTANT_WINDOW_MS
    );
    if (!decision.allowed) {
      setRetryAfterHeader(res, decision.retryAfterMs);
      return res.status(429).json({
        error: "Too many assistant requests. Please wait a minute and try again.",
      });
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

function enforcePublicRouteRateLimit(routeKey, maxRequests) {
  return async (req, res, next) => {
    try {
      const decision = await consumeNamedRateLimit(
        `public-route:${routeKey}`,
        getClientIp(req),
        maxRequests,
        PUBLIC_ROUTE_WINDOW_MS
      );
      if (!decision.allowed) {
        setRetryAfterHeader(res, decision.retryAfterMs);
        return res.status(429).json({ error: "Too many requests. Wait a few minutes and try again." });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function normalizeWebsiteUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw.replace(/^\/+/, "")}`;
}

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_match, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : "";
    });
}

function cleanText(value) {
  return decodeHtmlEntities(
    String(value || "")
      .replace(/\s+/g, " ")
      .replace(/\u00a0/g, " ")
      .trim()
  );
}

function stripHtml(html) {
  return cleanText(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|section|article|li|h1|h2|h3|h4|h5|h6)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  );
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of values || []) {
    const cleaned = cleanText(value);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function extractEmails(text) {
  return uniqueStrings(
    (String(text || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).filter(
      (email) => !/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(email)
    )
  );
}

function formatPhone(rawPhone) {
  const raw = cleanText(rawPhone);
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return "";
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return raw;
}

function extractPhones(text) {
  const matches = String(text || "").match(/(?:\+?\d[\d\s().-]{7,}\d)/g) || [];
  return uniqueStrings(matches.map(formatPhone).filter(Boolean));
}

function extractMetaDescription(html) {
  const metaMatch = String(html || "").match(
    /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["'][^>]*>/i
  );
  return cleanText(metaMatch?.[1] || "");
}

function extractJsonLdBlocks(html) {
  const blocks = [];
  const regex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(String(html || "")))) {
    const raw = cleanText(match[1]);
    if (!raw) continue;
    try {
      blocks.push(JSON.parse(raw));
    } catch (_error) {
      // Ignore malformed structured data blocks.
    }
  }
  return blocks;
}

function formatAddress(addressNode) {
  if (!addressNode || typeof addressNode !== "object") return "";
  const parts = [
    addressNode.streetAddress,
    addressNode.addressLocality,
    addressNode.addressRegion,
    addressNode.postalCode,
    addressNode.addressCountry,
  ];
  return uniqueStrings(parts).join(", ");
}

function formatOpeningHours(spec) {
  if (!spec || typeof spec !== "object") return "";
  const days = Array.isArray(spec.dayOfWeek) ? spec.dayOfWeek : [spec.dayOfWeek];
  const shortDays = days
    .filter(Boolean)
    .map((day) => String(day).split("/").pop())
    .map((day) => day.replace(/^https?:/i, ""))
    .map((day) => day.replace(/^\/+/, ""))
    .map((day) => day.replace(/^([A-Z])/, (m) => m.toUpperCase()));
  const opens = cleanText(spec.opens || "");
  const closes = cleanText(spec.closes || "");
  if (!shortDays.length && !opens && !closes) return "";
  return `${shortDays.join(", ")}${opens || closes ? ` ${opens}-${closes}` : ""}`.trim();
}

function collectStructuredData(node, collector) {
  if (!node) return;
  if (Array.isArray(node)) {
    node.forEach((item) => collectStructuredData(item, collector));
    return;
  }
  if (typeof node !== "object") return;

  if (node.email) collector.emails.push(node.email);
  if (node.telephone) collector.phones.push(node.telephone);
  if (node.description && !collector.description) collector.description = cleanText(node.description);
  if (node.address && !collector.address) collector.address = formatAddress(node.address);
  if (node.openingHours && !collector.hours) {
    collector.hours = Array.isArray(node.openingHours) ? node.openingHours.join(" | ") : cleanText(node.openingHours);
  }
  if (node.openingHoursSpecification && !collector.hours) {
    const specs = Array.isArray(node.openingHoursSpecification) ? node.openingHoursSpecification : [node.openingHoursSpecification];
    collector.hours = uniqueStrings(specs.map(formatOpeningHours).filter(Boolean)).join(" | ");
  }
  if (!collector.ownerName) {
    const ownerCandidate = node.founder?.name || node.founders?.[0]?.name || node.employee?.name || node.contactPoint?.name;
    if (ownerCandidate) collector.ownerName = cleanText(ownerCandidate);
  }

  for (const value of Object.values(node)) {
    collectStructuredData(value, collector);
  }
}

function extractRelevantLinks(html, websiteUrl) {
  const links = [];
  const baseUrl = new URL(websiteUrl);
  const regex = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = regex.exec(String(html || "")))) {
    const href = cleanText(match[1]);
    const text = cleanText(match[2]);
    if (!href || href.startsWith("#") || /^mailto:|^tel:/i.test(href)) continue;
    const relevance = `${href} ${text}`.toLowerCase();
    if (!/(contact|about|service|services|hours|location|team|staff)/.test(relevance)) continue;
    try {
      const absolute = new URL(href, websiteUrl);
      if (absolute.origin !== baseUrl.origin) continue;
      links.push(absolute.toString());
    } catch (_error) {
      // Ignore invalid URLs.
    }
  }
  return uniqueStrings(links).slice(0, WEBSITE_MAX_EXTRA_PAGES);
}

function extractHoursFromText(text) {
  const lines = uniqueStrings(
    String(text || "")
      .split(/\n+/)
      .map(cleanText)
      .filter((line) => /(mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|hours)/i.test(line))
      .filter((line) => line.length >= 8 && line.length <= 120)
  );
  return lines.slice(0, 3).join(" | ");
}

function extractOwnerNameFromText(text) {
  const match = String(text || "").match(
    /(?:owner|founder|president|ceo|director)\s*[:\-]\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/
  );
  return cleanText(match?.[1] || "");
}

function extractServicesFromHtml(html, fallbackDescription) {
  const candidates = [];
  const headingRegex = /<(h1|h2|h3|li|p)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = headingRegex.exec(String(html || "")))) {
    const text = cleanText(match[2]);
    if (!text || text.length < 8 || text.length > 120) continue;
    if (/(contact|about|home|blog|login|read more|privacy|terms)/i.test(text)) continue;
    if (/(service|services|repair|install|installation|maintenance|cleaning|inspection|emergency|quote|appointment|support)/i.test(text)) {
      candidates.push(text);
    }
  }
  const uniqueCandidates = uniqueStrings(candidates);
  if (uniqueCandidates.length) return uniqueCandidates.slice(0, 5).join(", ");
  return cleanText(fallbackDescription || "");
}

async function fetchWebsiteHtml(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), WEBSITE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchPublicWebsite(url, {
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "MyAIPA/1.0 Website Enrichment",
      },
    });
    if (!response.ok) {
      throw new Error(`Website request failed (${response.status})`);
    }
    const contentType = response.headers.get("content-type") || "";
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      return "";
    }
    const html = await response.text();
    return html.slice(0, WEBSITE_MAX_HTML_CHARS);
  } finally {
    clearTimeout(timeoutId);
  }
}

function extractWebsiteProfileFromHtml(html) {
  const text = stripHtml(html);
  const structuredData = { emails: [], phones: [], address: "", hours: "", description: "", ownerName: "" };
  extractJsonLdBlocks(html).forEach((block) => collectStructuredData(block, structuredData));

  return {
    emails: uniqueStrings([...structuredData.emails, ...extractEmails(html), ...extractEmails(text)]),
    phones: uniqueStrings([...structuredData.phones, ...extractPhones(html), ...extractPhones(text)]),
    address: structuredData.address,
    hours: structuredData.hours || extractHoursFromText(text),
    description: structuredData.description || extractMetaDescription(html),
    ownerName: structuredData.ownerName || extractOwnerNameFromText(text),
    services: extractServicesFromHtml(html, structuredData.description || extractMetaDescription(html)),
  };
}

function mergeEnrichmentProfiles(profiles) {
  const merged = {
    emails: [],
    phones: [],
    address: "",
    hours: "",
    description: "",
    ownerName: "",
    services: "",
    sourceUrls: [],
  };

  for (const profile of profiles) {
    if (!profile) continue;
    merged.emails = uniqueStrings([...merged.emails, ...(profile.emails || [])]);
    merged.phones = uniqueStrings([...merged.phones, ...(profile.phones || [])]);
    if (!merged.address && profile.address) merged.address = profile.address;
    if (!merged.hours && profile.hours) merged.hours = profile.hours;
    if (!merged.description && profile.description) merged.description = profile.description;
    if (!merged.ownerName && profile.ownerName) merged.ownerName = profile.ownerName;
    if (!merged.services && profile.services) merged.services = profile.services;
    merged.sourceUrls = uniqueStrings([...merged.sourceUrls, ...(profile.sourceUrls || [])]);
  }

  return merged;
}

async function enrichBusinessFromWebsite({ website }) {
  const normalizedWebsite = normalizeWebsiteUrl(website);
  if (!normalizedWebsite) {
    return { emails: [], phones: [], address: "", hours: "", services: "", description: "", ownerName: "", sourceUrls: [] };
  }

  const homepageHtml = await fetchWebsiteHtml(normalizedWebsite);
  const homepageProfile = extractWebsiteProfileFromHtml(homepageHtml);
  const extraUrls = extractRelevantLinks(homepageHtml, normalizedWebsite);
  const extraProfiles = [];

  for (const url of extraUrls) {
    try {
      const html = await fetchWebsiteHtml(url);
      extraProfiles.push({ ...extractWebsiteProfileFromHtml(html), sourceUrls: [url] });
    } catch (_error) {
      // Ignore secondary page failures.
    }
  }

  return mergeEnrichmentProfiles([{ ...homepageProfile, sourceUrls: [normalizedWebsite] }, ...extraProfiles]);
}

function logOpenAiProviderError(operation, response, data) {
  console.error(`[openai:${operation}] upstream request failed`, {
    status: response?.status || null,
    code: data?.error?.code || null,
    type: data?.error?.type || null,
    param: data?.error?.param || null,
    message: data?.error?.message || null,
  });
}

async function getOpenAiAssistantReply(message) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const err = new Error("OPENAI_API_KEY is not configured on the server.");
    err.statusCode = 500;
    throw err;
  }

  const systemPrompt = [
    "You are “My AI PA”, a friendly, concise AI receptionist for small service businesses.",
    "Rules:",
    "- Ask 1 short question at a time.",
    "- Keep answers under 2-3 sentences.",
    "- Your goal is to capture: caller name, callback number, reason for calling, urgency, and preferred time.",
    "- If it’s an emergency, advise contacting local emergency services.",
    "- Never claim you performed actions you didn’t do.",
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: process.env.OPENAI_ASSISTANT_MODEL || "gpt-4o-mini",
      temperature: 0.4,
      max_tokens: 180,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: message },
      ],
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    logOpenAiProviderError("assistant", response, data);
    const providerCode = String(data?.error?.code || "").toLowerCase();
    const providerMessage = String(data?.error?.message || "");
    const isQuotaIssue =
      response.status === 429 ||
      providerCode === "insufficient_quota" ||
      /quota|billing|rate limit/i.test(providerMessage);
    const msg = isQuotaIssue
      ? "AI responses are temporarily unavailable right now. Please try again shortly."
      : `AI request failed (${response.status}).`;
    throw createOpenAiResponseError({ operation: "assistant response", response, data, userMessage: msg });
  }

  const reply = data?.choices?.[0]?.message?.content;
  if (!reply || typeof reply !== "string") {
    const err = new Error("Assistant did not return a reply.");
    err.statusCode = 502;
    throw err;
  }

  return reply.trim();
}

async function getOpenAiTranscription({ audioBase64, mimeType, detailed = false }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const err = new Error("OPENAI_API_KEY is not configured on the server.");
    err.statusCode = 500;
    throw err;
  }

  const cleaned = String(audioBase64 || "").replace(/^data:.*;base64,/, "").trim();
  if (!cleaned) {
    const err = new Error("audioBase64 is required");
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(cleaned, "base64");
  if (!buffer.length) {
    const err = new Error("Audio payload could not be decoded.");
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > 8 * 1024 * 1024) {
    const err = new Error("Audio payload is too large (max 8MB).");
    err.statusCode = 400;
    throw err;
  }

  const type = String(mimeType || "audio/webm");
  const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") || type.includes("mpeg") ? "mp3" : "webm";
  const fileBlob = new Blob([buffer], { type });
  const form = new FormData();
  form.append("file", fileBlob, `speech.${ext}`);
  form.append("model", process.env.OPENAI_TRANSCRIBE_MODEL || "whisper-1");
  form.append("language", process.env.OPENAI_TRANSCRIBE_LANGUAGE || "en");
  if (detailed) {
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
  }

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    logOpenAiProviderError("transcription", response, data);
    const providerCode = String(data?.error?.code || "").toLowerCase();
    const providerMessage = String(data?.error?.message || "");
    const isQuotaIssue =
      response.status === 429 ||
      providerCode === "insufficient_quota" ||
      /quota|billing|rate limit/i.test(providerMessage);
    const msg = isQuotaIssue
      ? "Voice input is temporarily unavailable right now. Please type your answer instead."
      : `Voice transcription failed (${response.status}).`;
    throw createOpenAiResponseError({ operation: "voice transcription", response, data, userMessage: msg });
  }

  const text = typeof data?.text === "string"
    ? data.text.trim()
    : typeof data?.output_text === "string"
      ? data.output_text.trim()
      : typeof data?.transcript === "string"
        ? data.transcript.trim()
        : "";
  if (!text) {
    const err = new Error("No speech was detected. Try speaking a little louder and record for 1-2 seconds.");
    err.statusCode = 502;
    throw err;
  }
  if (detailed) {
    const segments = Array.isArray(data?.segments)
      ? data.segments
          .map((seg) => ({
            id: seg?.id,
            start: Number(seg?.start ?? 0),
            end: Number(seg?.end ?? 0),
            text: typeof seg?.text === "string" ? seg.text.trim() : "",
          }))
          .filter((seg) => seg.text)
      : [];
    return { text, segments };
  }
  return text;
}

app.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).type("html").send(buildBackendRootPage({
    stripeConfigured: Boolean(stripe && STRIPE_PRICE_ID),
    webhookConfigured: Boolean(STRIPE_WEBHOOK_SECRET),
    priceConfigured: Boolean(STRIPE_PRICE_ID),
    trialDays: STRIPE_TRIAL_DAYS,
    planDisplay: STRIPE_PLAN_DISPLAY,
    sandbox: STRIPE_SECRET_KEY.startsWith("sk_test_"),
    testerConfigured: isStripeSandboxTesterConfigured(),
  }));
});

function isStripeSandboxTesterConfigured() {
  return Boolean(
    stripe
    && STRIPE_SECRET_KEY.startsWith("sk_test_")
    && STRIPE_PRICE_ID
    && /^[a-f0-9]{64}$/.test(STRIPE_SANDBOX_TEST_PASSWORD_SCRYPT)
    && getStripeSandboxSigningSecret().length >= 12
  );
}

function getStripeSandboxSigningSecret() {
  return STRIPE_WEBHOOK_SECRET || STRIPE_SECRET_KEY;
}

function hasValidStripeSandboxPassword(supplied) {
  const value = String(supplied || "");
  if (STRIPE_SANDBOX_TEST_PASSWORD.length >= 12) {
    return safeEqualString(value, STRIPE_SANDBOX_TEST_PASSWORD);
  }
  const suppliedHash = deriveSandboxPasswordVerifier(value);
  return safeEqualString(suppliedHash, STRIPE_SANDBOX_TEST_PASSWORD_SCRYPT);
}

function setStripeSandboxCookie(res, name, value, maxAgeSeconds) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/stripe-sandbox-test",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  const current = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(Array.isArray(current) ? current : current ? [current] : []), parts.join("; ")]);
}

function getStripeSandboxScenario(req) {
  return readSandboxScenarioToken(
    getStripeSandboxSigningSecret(),
    parseCookies(req)[STRIPE_SANDBOX_SCENARIO_COOKIE]
  );
}

function hasStripeSandboxAccess(req) {
  return isStripeSandboxTesterConfigured() && hasValidSandboxSession(
    getStripeSandboxSigningSecret(),
    parseCookies(req)[STRIPE_SANDBOX_SESSION_COOKIE]
  );
}

async function waitForStripeTestClock(clockId, timeoutMs = 45_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
    if (clock.status === "ready") return clock;
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  const error = new Error("Stripe did not finish advancing the test clock in time. Try again.");
  error.statusCode = 504;
  throw error;
}

app.get("/stripe-sandbox-test", stripeSandboxActionRateLimiter, asyncRoute(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!hasStripeSandboxAccess(req)) {
    return res.status(isStripeSandboxTesterConfigured() ? 200 : 503).type("html").send(renderSandboxLogin({
      configured: isStripeSandboxTesterConfigured(),
    }));
  }
  const scenario = getStripeSandboxScenario(req);
  let subscription = null;
  let error = "";
  if (scenario) {
    try {
      subscription = await stripe.subscriptions.retrieve(scenario.subscriptionId);
    } catch (providerError) {
      error = "The previous test could not be loaded. Start a fresh simulated trial.";
      console.error("[stripe:sandbox] scenario lookup failed", { code: String(providerError?.code || "STRIPE_SCENARIO_LOOKUP_FAILED").slice(0, 80) });
    }
  }
  return res.status(200).type("html").send(renderSandboxTestPage({
    scenario,
    subscription,
    checkoutReturned: String(req.query?.checkout || "") === "complete",
    error,
  }));
}));

app.post(
  "/stripe-sandbox-test/login",
  stripeSandboxLoginRateLimiter,
  express.urlencoded({ extended: false, limit: "2kb" }),
  (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!isStripeSandboxTesterConfigured()) {
      return res.status(503).type("html").send(renderSandboxLogin({ configured: false }));
    }
    if (!hasValidStripeSandboxPassword(req.body?.password)) {
      return res.status(401).type("html").send(renderSandboxLogin({ configured: true, error: "That sandbox password is incorrect." }));
    }
    setStripeSandboxCookie(res, STRIPE_SANDBOX_SESSION_COOKIE, createSandboxSessionToken(getStripeSandboxSigningSecret()), 2 * 60 * 60);
    setStripeSandboxCookie(res, STRIPE_SANDBOX_SCENARIO_COOKIE, "", 0);
    return res.redirect(303, "/stripe-sandbox-test");
  }
);

app.post(
  "/stripe-sandbox-test/start",
  stripeSandboxActionRateLimiter,
  asyncRoute(async (req, res) => {
    if (!hasStripeSandboxAccess(req)) return res.redirect(303, "/stripe-sandbox-test");
    const frozenTime = Math.floor(Date.now() / 1000);
    const clock = await stripe.testHelpers.testClocks.create({
      frozen_time: frozenTime,
      name: `My AI PA private checkout test ${new Date().toISOString().slice(0, 16)}`,
    });
    const customer = await stripe.customers.create({
      email: `private-sandbox-${crypto.randomUUID()}@myaipa.invalid`,
      test_clock: clock.id,
      metadata: { source: "my-ai-pa-private-sandbox-tester" },
    });
    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: STRIPE_PRICE_ID }],
      trial_end: frozenTime + STRIPE_TRIAL_DAYS * 86400,
      trial_settings: { end_behavior: { missing_payment_method: "pause" } },
      metadata: { source: "my-ai-pa-signup", testScenario: "private-sandbox-checkout" },
    });
    const token = createSandboxScenarioToken(getStripeSandboxSigningSecret(), {
      clockId: clock.id,
      customerId: customer.id,
      subscriptionId: subscription.id,
      frozenTime,
    });
    setStripeSandboxCookie(res, STRIPE_SANDBOX_SCENARIO_COOKIE, token, 4 * 60 * 60);
    return res.redirect(303, "/stripe-sandbox-test");
  })
);

app.post(
  "/stripe-sandbox-test/advance",
  stripeSandboxActionRateLimiter,
  asyncRoute(async (req, res) => {
    if (!hasStripeSandboxAccess(req)) return res.redirect(303, "/stripe-sandbox-test");
    const scenario = getStripeSandboxScenario(req);
    if (!scenario) return res.redirect(303, "/stripe-sandbox-test");
    const subscription = await stripe.subscriptions.retrieve(scenario.subscriptionId);
    if (subscription.status === "trialing") {
      await stripe.testHelpers.testClocks.advance(scenario.clockId, {
        frozen_time: Number(scenario.frozenTime) + STRIPE_TRIAL_DAYS * 86400 + 120,
      });
      await waitForStripeTestClock(scenario.clockId);
    }
    return res.redirect(303, "/stripe-sandbox-test");
  })
);

app.post(
  "/stripe-sandbox-test/checkout",
  stripeSandboxActionRateLimiter,
  asyncRoute(async (req, res) => {
    if (!hasStripeSandboxAccess(req)) return res.redirect(303, "/stripe-sandbox-test");
    const scenario = getStripeSandboxScenario(req);
    if (!scenario) return res.redirect(303, "/stripe-sandbox-test");
    const subscription = await stripe.subscriptions.retrieve(scenario.subscriptionId);
    if (subscription.status !== "paused") {
      return res.status(409).type("html").send(renderSandboxTestPage({
        scenario,
        subscription,
        error: "Checkout opens only after the simulated trial reaches day 14 and pauses.",
      }));
    }
    const baseUrl = getPublicBaseUrl(req);
    const session = await stripe.checkout.sessions.create(buildTrialPaymentCheckoutParams({
      customerId: scenario.customerId,
      subscriptionId: scenario.subscriptionId,
      successUrl: `${baseUrl}/stripe-sandbox-test?checkout=complete`,
      cancelUrl: `${baseUrl}/stripe-sandbox-test?checkout=cancelled`,
    }));
    return res.redirect(303, session.url);
  })
);

app.post(
  "/api/integrations/twilio/webhook-oauth/token",
  twilioWebhookOAuthTokenRateLimiter,
  express.urlencoded({ extended: false, limit: "2kb" }),
  asyncRoute(async (req, res) => {
    const token = issueTwilioWebhookAccessToken({
      authorization: req.headers.authorization,
      body: req.body || {},
      env: process.env,
    });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    return res.json(token);
  })
);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "my-ai-pa-api", time: new Date().toISOString() });
});

app.get(
  "/api/public/signup-network-stats",
  enforcePublicRouteRateLimit("signup-network-stats", 90),
  async (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=10, stale-while-revalidate=20");
    try {
      res.json({ ok: true, ...(await getPublicSignupNetworkStats()) });
    } catch (error) {
      console.error("Unable to load public call network stats", error);
      res.status(503).json({ error: "Live call totals are temporarily unavailable." });
    }
  }
);

async function getVapiPreviewJwtMaterial() {
  const now = Date.now();
  if (vapiPreviewJwtMaterialCache && vapiPreviewJwtMaterialCache.expiresAt > now) {
    return vapiPreviewJwtMaterialCache;
  }
  const assistant = await requestVapiResource(`assistant/${encodeURIComponent(VAPI_PREVIEW_ASSISTANT_ID)}`);
  if (!assistant?.orgId) {
    const error = new Error("Vapi preview assistant organization is unavailable.");
    error.statusCode = 503;
    throw error;
  }
  vapiPreviewJwtMaterialCache = {
    orgId: String(assistant.orgId),
    jwtSecret: VAPI_API_KEY,
    expiresAt: now + 10 * 60 * 1000,
  };
  return vapiPreviewJwtMaterialCache;
}

function reserveVapiPreviewCallSlot(now = Date.now()) {
  for (const [sessionId, expiresAt] of vapiPreviewCallLeases.entries()) {
    if (expiresAt <= now) vapiPreviewCallLeases.delete(sessionId);
  }
  if (vapiPreviewCallLeases.size >= VAPI_PREVIEW_MAX_CONCURRENT_CALLS) return null;
  const sessionId = crypto.randomBytes(18).toString("hex");
  vapiPreviewCallLeases.set(sessionId, now + (VAPI_PREVIEW_MAX_DURATION_SECONDS + 15) * 1000);
  return sessionId;
}

app.get(
  "/api/public/vapi-preview-config",
  enforcePublicRouteRateLimit("vapi-preview-config", 30),
  (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({
      enabled: Boolean(VAPI_API_KEY && VAPI_PREVIEW_ASSISTANT_ID),
      assistantId: VAPI_PREVIEW_ASSISTANT_ID || "",
      maxDurationSeconds: VAPI_PREVIEW_MAX_DURATION_SECONDS,
      maxConcurrentCalls: VAPI_PREVIEW_MAX_CONCURRENT_CALLS,
    });
  }
);

app.post(
  "/api/public/vapi-preview-session",
  enforcePublicRouteRateLimit("vapi-preview-session", 8),
  asyncRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    if (!VAPI_API_KEY || !VAPI_PREVIEW_ASSISTANT_ID) {
      return res.status(503).json({ error: "The live preview is not configured." });
    }
    const sessionId = reserveVapiPreviewCallSlot();
    if (!sessionId) {
      return res.status(429).json({ error: "The live preview is busy. Try again in a moment." });
    }
    try {
      const signingMaterial = await getVapiPreviewJwtMaterial();
      const requestOrigin = String(req.headers.origin || "").trim();
      const allowedOrigin = requestOrigin && isAllowedOrigin(requestOrigin) ? requestOrigin : FRONTEND_APP_URL;
      const token = jwt.sign(
        {
          orgId: signingMaterial.orgId,
          token: {
            tag: "public",
            restrictions: {
              enabled: true,
              allowedOrigins: [allowedOrigin],
              allowedAssistantIds: [VAPI_PREVIEW_ASSISTANT_ID],
              allowTransientAssistant: false,
            },
          },
        },
        signingMaterial.jwtSecret,
        {
          algorithm: "HS256",
          expiresIn: "5m",
          jwtid: sessionId,
        }
      );
      return res.json({
        token,
        assistantId: VAPI_PREVIEW_ASSISTANT_ID,
        maxDurationSeconds: VAPI_PREVIEW_MAX_DURATION_SECONDS,
        sessionId,
      });
    } catch (error) {
      vapiPreviewCallLeases.delete(sessionId);
      throw error;
    }
  })
);

app.post(
  "/api/public/vapi-preview-session/release",
  enforcePublicRouteRateLimit("vapi-preview-release", 20),
  (req, res) => {
    const sessionId = String(req.body?.sessionId || "").trim();
    if (/^[a-f0-9]{36}$/.test(sessionId)) vapiPreviewCallLeases.delete(sessionId);
    res.status(204).end();
  }
);

app.get('/api/internal/operations/security-readiness', requireMonitorKey, (_req, res) => {
  const security = runtimeDependencySecurity();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(security.ok ? 200 : 503).json({
    ...security,
    releaseCommit: String(process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || 'unknown').slice(0, 40),
  });
});

app.get("/api/health/ready", async (_req, res) => {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      ok: true,
      service: "my-ai-pa-api",
      releaseCommit: String(process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || "unknown").slice(0, 40),
      dependencies: { database: "reachable" },
      responseTimeMs: Date.now() - startedAt,
      time: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[health-readiness] database check failed", {
      code: String(error?.code || "DATABASE_UNAVAILABLE").slice(0, 80),
    });
    res.status(503).json({
      ok: false,
      service: "my-ai-pa-api",
      releaseCommit: String(process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || "unknown").slice(0, 40),
      dependencies: { database: "unavailable" },
      responseTimeMs: Date.now() - startedAt,
      time: new Date().toISOString(),
    });
  }
});

app.get(
  "/api/internal/operations/call-record-verification",
  (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); },
  requireMonitorKey,
  enforcePublicRouteRateLimit("call-record-verification", 20),
  require("./callRecordVerification").verificationHandler({ prisma,
    getRelease: () => process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || "unknown" }),
);

app.get(
  '/api/internal/operations/postrelease-verification',
  (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); },
  requireMonitorKey,
  enforcePublicRouteRateLimit('postrelease-verification', 20),
  require('./postReleaseVerification').handler({ prisma,
    getRelease: () => process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || 'unknown' }),
);

app.get(
  "/api/internal/operations/health",
  requireMonitorKey,
  asyncRoute(async (_req, res) => {
    const signups = listSignupDashboardRecords();
    const runtimeIncidents = await listRuntimeIncidents(runtimeIncidentPath);
    const [attention, receiptHealth] = await Promise.all([getOperationalAttentionInbox({
      prisma,
      signups,
      runtimeIncidents,
    }), readTwilioReceiptHealth({ prisma })]);
    const inbox = withTwilioReceiptAttention(attention, receiptHealth);
    // Health is a database-backed snapshot, not a synchronous provider audit.
    // Live provider reconciliation remains available through guarded admin diagnostics.
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json({
      ok: inbox.summary.bySeverity.critical === 0 && receiptHealth.status === 'healthy',
      service: "my-ai-pa-operations",
      providerChecks: { liveLookups: false, mode: "separate" },
      generatedAt: inbox.generatedAt,
      attention: inbox.summary,
      twilioReceipts: receiptHealth,
      incidentSlo: assessIncidentSlo(runtimeIncidents),
      issues: inbox.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        severity: item.severity,
        title: item.title,
        summary: item.summary,
        businessName: item.businessName || "",
        detectedAt: item.detectedAt,
        ageMinutes: item.ageMinutes,
        targetType: item.targetType,
        targetId: item.targetId,
        actions: item.actions,
        ...(item.incident ? { incident: item.incident } : {}),
        ...(item.remediation ? { remediation: item.remediation } : {}),
        ...(item.snapshot ? { snapshot: item.snapshot } : {}),
        ...(item.diagnostics ? {
          diagnostics: {
            ...item.diagnostics,
          },
        } : {}),
      })),
    });
  })
);

function exactGitHubIncidentUrl(value, kind) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.search || url.hash) return "";
    const repositoryPath = GITHUB_INCIDENT_REPAIR_REPO.split("/").map((part) => part.toLowerCase()).join("/");
    const pathValue = url.pathname.replace(/^\/+|\/+$/g, "");
    const pattern = kind === "pull"
      ? new RegExp(`^${repositoryPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/pull/[1-9][0-9]*$`, "i")
      : new RegExp(`^${repositoryPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/actions/runs/[1-9][0-9]*$`, "i");
    return pattern.test(pathValue) ? url.toString() : "";
  } catch (_error) {
    return "";
  }
}

async function startOwnerAuthorizedIncidentInvestigation(approval) {
  const incidentId = String(approval?.targetId || "").toLowerCase();
  const expectedGeneration = Math.max(1, Number(approval?.context?.generation) || 1);
  const item = (await listRuntimeIncidents(runtimeIncidentPath)).find((entry) => entry.id === incidentId);
  if (!item) {
    const error = new Error("This incident is no longer active.");
    error.code = "INCIDENT_NOT_ACTIVE";
    throw error;
  }
  if (Number(item.remediation?.generation || 1) !== expectedGeneration) {
    const error = new Error("This incident approval belongs to an older occurrence.");
    error.code = "INCIDENT_GENERATION_MISMATCH";
    throw error;
  }
  if (!item.remediation?.action || item.remediation.action === "none") {
    return {
      started: false,
      requiresManualReview: true,
      status: "needs_user",
      nextAction: item.remediation?.proposedSolution || item.incident?.nextAction || "Open the incident details.",
    };
  }
  const authorized = await updateRuntimeIncidentRemediation(runtimeIncidentPath, incidentId, {
    status: "queued",
    ownerAuthorized: true,
    summary: "The owner authorized this exact incident generation from the private Telegram chat.",
  });
  if (!authorized.updated) {
    const error = new Error("The incident state changed before the approval could start.");
    error.code = "INCIDENT_STATE_CHANGED";
    throw error;
  }
  const incident = incidentFromRuntimeAttentionItem(authorized.item);
  const result = await runAutomatedRuntimeRemediation(incident, authorized.item);
  return { started: true, status: result?.status || "in_progress", result };
}

async function executeTelegramApproval(approval) {
  const action = String(approval?.decidedAction || "");
  if (approval.purpose === 'SIGNUP_CHECK') {
    const result = await inspectSignup({ approval, list: listSignupDashboardRecords,
      targetFor: record => hashOperationalTarget(signupOperationalIdentity(record)),
      readSetup: record => readSetupEvidence({ prisma, record, searchTracker: signupNumberSearchTracker, listSignups:listSignupDashboardRecords }),
      readLive: record => signupLiveDiagnostics(record.signupAttemptId) });
    await finishTelegramApproval(prisma, approval.id, { status: 'COMPLETED', result: result.report });
    return { terminal: true, text: result.text, openLabel: 'Open signup tracker' };
  }
  if (approval.purpose === "SIGNUP_REVIEW") {
    const expectedSignupAttemptId = String(approval?.context?.signupAttemptId || "").trim();
    const result = action === "approve"
      ? await recoverSignupByOperationalTarget(approval.targetId, expectedSignupAttemptId)
      : await rejectSignupByOperationalTarget(approval.targetId, expectedSignupAttemptId);
    await recordAdminAuditEvent({
      prisma,
      action: action === "approve" ? "recover_signup" : "reject_signup",
      outcome: "success",
      actorHash: hashKey(`telegram:${approval.actorTelegramUserId}`),
      targetType: "signup",
      targetId: approval.targetId,
      details: { initiatedFrom: "telegram_guarded_approval", approvalId: approval.publicId },
    });
    await finishTelegramApproval(prisma, approval.id, {
      status: action === "reject" ? "REJECTED" : "COMPLETED",
      result: { action: result?.action || action, status: result?.status || "accepted" },
    });
    return {
      terminal: true,
      text: action === "approve"
        ? "✅ Signup approved. Guarded provisioning is continuing; duplicate and mapping checks still apply."
        : "⛔ Signup rejected. No new phone number, assistant, or billing resource was provisioned.",
      openLabel: "Open details",
    };
  }
  if (approval.purpose === "INCIDENT_REVIEW") {
    if (action === "dismiss") {
      const result = await acknowledgeRuntimeIncident(runtimeIncidentPath, approval.targetId);
      if (!result.acknowledged && result.reason !== "not_found") {
        const error = new Error("The incident could not be dismissed safely.");
        error.code = "INCIDENT_DISMISS_FAILED";
        throw error;
      }
      await finishTelegramApproval(prisma, approval.id, { status: "REJECTED", result: { dismissed: true } });
      return { terminal: true, text: "✅ Incident dismissed. No repair, retry, merge, or deployment was started.", openLabel: "Open incident" };
    }
    const result = await startOwnerAuthorizedIncidentInvestigation(approval);
    await finishTelegramApproval(prisma, approval.id, { status: "COMPLETED", result: {
      started: result.started === true,
      status: String(result.status || "needs_user"),
      requiresManualReview: result.requiresManualReview === true,
    } });
    return {
      terminal: true,
      text: result.started
        ? "🔎 Safe investigation started. It cannot merge or deploy without a separate exact-head approval."
        : "🟡 This incident is not safe to automate. No production action ran; open the incident for the exact manual step.",
      openLabel: "Open incident",
    };
  }
  if (approval.purpose === "PR_LANDING") {
    if (action === "reject") {
      await finishTelegramApproval(prisma, approval.id, { status: "REJECTED", result: { rejected: true } });
      return { terminal: true, text: "⛔ Merge rejected. The PR remains open and nothing was deployed.", openLabel: "Open PR" };
    }
    const githubToken = await getIncidentRepairGitHubToken();
    if (!githubToken) {
      throw Object.assign(new Error("The dedicated GitHub repair credential is not configured."), {
        code: "GITHUB_INCIDENT_REPAIR_AUTH_MISSING",
      });
    }
    const readiness = await inspectPullRequestLandingReadiness({
      token: githubToken,
      repository: GITHUB_INCIDENT_REPAIR_REPO,
      prNumber: approval.context.prNumber,
      headSha: approval.context.headSha,
    });
    if (!readiness.ready) {
      const error = new Error(`The exact PR is no longer ready (${readiness.reason}).`);
      error.code = "PR_NOT_READY_FOR_LANDING";
      throw error;
    }
    const dispatch = await dispatchTelegramApprovedPrLanding({
      token: githubToken,
      repository: GITHUB_INCIDENT_REPAIR_REPO,
      dispatchSecret: INCIDENT_REPAIR_DISPATCH_SECRET,
      approvalId: approval.publicId,
      prNumber: approval.context.prNumber,
      headSha: approval.context.headSha,
    });
    return {
      terminal: false,
      text: `🚀 Exact-head landing started for PR #${approval.context.prNumber} at ${approval.context.headSha.slice(0, 12)}. I’ll report the merge and deployment result here.`,
      openUrl: dispatch.workflowUrl,
      openLabel: "Open workflow",
    };
  }
  const error = new Error("Unsupported Telegram approval purpose.");
  error.code = "TELEGRAM_APPROVAL_PURPOSE_UNSUPPORTED";
  throw error;
}

async function processClaimedTelegramApproval({ approval, callbackQuery }) {
  const chatId = String(callbackQuery?.message?.chat?.id || TELEGRAM_CHAT_ID);
  const messageId = callbackQuery?.message?.message_id;
  const openUrl = approval?.context?.openUrl || "";
  try {
    const result = await executeTelegramApproval(approval);
    await Promise.allSettled([
      clearTelegramApprovalButtons({ chatId, messageId }, { token: TELEGRAM_BOT_TOKEN }),
      sendTelegramOwnerStatus({
        chatId,
        text: result.text,
        openUrl: result.openUrl || openUrl,
        openLabel: result.openLabel,
      }, { token: TELEGRAM_BOT_TOKEN }),
    ]);
  } catch (error) {
    await finishTelegramApproval(prisma, approval.id, {
      status: "FAILED",
      failureCode: error?.code || "telegram_approval_action_failed",
      result: { stoppedSafely: true },
    }).catch(() => null);
    await Promise.allSettled([
      clearTelegramApprovalButtons({ chatId, messageId }, { token: TELEGRAM_BOT_TOKEN }),
      sendTelegramOwnerStatus({
        chatId,
        text: `🟡 Action stopped safely. Nothing is being claimed as complete. Reason: ${String(error?.code || "ACTION_FAILED").slice(0, 80)}.`,
        openUrl,
        openLabel: approval.purpose === "PR_LANDING" ? "Open PR" : "Open details",
      }, { token: TELEGRAM_BOT_TOKEN }),
    ]);
    console.error("[telegram:approval] guarded action stopped", {
      approvalId: approval.publicId,
      purpose: approval.purpose,
      code: String(error?.code || "TELEGRAM_APPROVAL_ACTION_FAILED").slice(0, 80),
    });
  }
}

app.post(
  "/api/webhooks/telegram/actions",
  telegramActionsProcessRateLimiter,
  enforcePublicRouteRateLimit("telegram-actions", 60),
  asyncRoute(async (req, res) => {
    if (!TELEGRAM_GUARDED_ACTIONS_ENABLED) return res.status(404).json({ error: "Telegram actions are disabled." });
    if (!verifyTelegramWebhookSecret(req.get("x-telegram-bot-api-secret-token"), TELEGRAM_WEBHOOK_SECRET)) {
      return res.status(401).json({ error: "Invalid Telegram webhook secret." });
    }
    const authorization = authorizeTelegramCallback(req.body, {
      chatId: TELEGRAM_CHAT_ID,
      userId: TELEGRAM_ADMIN_USER_ID,
    });
    if (!authorization.authorized) return res.status(403).json({ error: "Telegram owner authorization failed." });
    const callbackQuery = req.body?.callback_query;
    const callbackData = String(callbackQuery?.data || "");
    if (!callbackQuery?.id || callbackData.length > 64) return res.status(400).json({ error: "Invalid Telegram callback." });
    const claim = await claimTelegramApproval({
      prismaClient: prisma,
      callbackData,
      signingSecret: TELEGRAM_ACTION_SIGNING_SECRET,
      actorTelegramUserId: authorization.userId,
      telegramChatId: authorization.chatId,
      telegramMessageId: callbackQuery?.message?.message_id,
    });
    if (!claim.claimed) {
      res.status(200).json({ ok: true, accepted: false, reason: claim.reason });
      void answerTelegramCallback(callbackQuery.id, claim.reason === "expired" ? "This approval expired." : "This decision was already handled.", {
        token: TELEGRAM_BOT_TOKEN,
      }).catch(() => null);
      return;
    }
    res.status(200).json({ ok: true, accepted: true });
    void answerTelegramCallback(callbackQuery.id, "Decision received. Running the guarded action…", {
      token: TELEGRAM_BOT_TOKEN,
    }).catch(() => null);
    void processClaimedTelegramApproval({ approval: claim.approval, callbackQuery });
  })
);

registerInvestigationNoticeRoute({app,requireMonitorKey,prisma,
  listIncidents:()=>listRuntimeIncidents(runtimeIncidentPath),
  getEnabled:()=>INCIDENT_INVESTIGATION_ENABLED,
  getGitHubCredentials:async()=>({repository:GITHUB_INCIDENT_REPAIR_REPO,token:await getIncidentRepairGitHubToken()}),
  getTelegramCredentials:()=>({token:TELEGRAM_BOT_TOKEN,chatId:TELEGRAM_CHAT_ID})});

app.post(
  "/api/internal/operations/incident-repair-result",
  requireMonitorKey,
  express.json({ limit: "3kb" }),
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "REPORT_INCIDENT_REPAIR_RESULT") {
      return res.status(400).json({ error: "Explicit incident-repair result confirmation is required." });
    }
    const incidentId = String(req.body?.incident_id || "").trim().toLowerCase();
    const generation = Number(req.body?.generation);
    const status = String(req.body?.status || "").trim().toLowerCase();
    const draftResult = String(req.body?.draft_result || "").trim().toLowerCase();
    const verifyResult = String(req.body?.verify_result || "").trim().toLowerCase();
    const publishResult = String(req.body?.publish_result || "").trim().toLowerCase();
    const baseSha = String(req.body?.base_sha || "").trim().toLowerCase();
    const prUrl = exactGitHubIncidentUrl(req.body?.pr_url, "pull");
    const prNumber = Number(req.body?.pr_number);
    const headSha = String(req.body?.head_sha || "").trim().toLowerCase();
    const runUrl = exactGitHubIncidentUrl(req.body?.run_url, "run");
    const diagnosis = redactIncidentText(req.body?.diagnosis, { multiline: true, maxLength: 1200 });
    const allowedJobResults = new Set(["success", "failure", "cancelled", "skipped"]);
    if (!/^[a-f0-9]{24}$/.test(incidentId) || !Number.isInteger(generation) || generation < 1 || generation > 999) {
      return res.status(400).json({ error: "A valid incident ID and generation are required." });
    }
    if (!/^[a-f0-9]{40}$/.test(baseSha) || ![draftResult, verifyResult, publishResult].every((value) => allowedJobResults.has(value))) {
      return res.status(400).json({ error: "The sealed base SHA or workflow results are invalid." });
    }
    const allJobsSucceeded = [draftResult, verifyResult, publishResult].every((value) => value === "success");
    const expectedStatus = allJobsSucceeded ? "repair_ready" : "needs_user";
    if (
      !runUrl
      || status !== expectedStatus
      || (status === "repair_ready" && !prUrl)
      || (status === "repair_ready" && (!Number.isSafeInteger(prNumber) || prNumber < 1 || !/^[a-f0-9]{40}$/.test(headSha)))
      || (status === "needs_user" && prUrl)
    ) {
      return res.status(400).json({ error: "The incident-repair status or GitHub result URL is invalid." });
    }

    const current = (await listRuntimeIncidents(runtimeIncidentPath)).find((item) => item.id === incidentId);
    const referenceUrl = status === "repair_ready" ? prUrl : runUrl;
    if (
      current?.remediation?.status === status
      && current.remediation.referenceUrl === referenceUrl
      && current.remediation.completionReportPreservedAt
      && ["queued", "sent"].includes(String(current.remediation.completionReportDelivery || ""))
    ) {
      return res.status(202).json({ ok: true, accepted: true, duplicate: true });
    }
    if (
      !current
      || current.remediation?.action !== "codex_draft_repair"
      || Number(current.remediation?.generation) !== generation
      || !["repair_dispatched", status].includes(current.remediation?.status)
    ) {
      return res.status(409).json({ error: "The repair result does not match an active dispatched incident generation." });
    }
    const result = status === "repair_ready"
      ? {
          status: "repair_ready",
          verified: true,
          actionTaken: "Codex drafted a minimal patch in an isolated job, and a separate clean job validated the patch policy and completed the configured regression, database, security, configuration, and build checks against the sealed base commit.",
          diagnosis: diagnosis || "Codex produced a verified draft repair. Open the pull request to review its diagnosis before deciding whether to merge it.",
          verification: `Draft ${draftResult}; independent verification ${verifyResult}; draft pull request ${publishResult}. This verifies the draft against ${baseSha.slice(0, 12)}, not production recovery.`,
          nextAction: "Review the diagnosis and exact draft pull request. It has not been merged or deployed.",
          referenceUrl,
          pullRequest: { prNumber, headSha, prUrl },
          completedAt: new Date().toISOString(),
        }
      : {
          status: "needs_user",
          verified: false,
          actionTaken: "The guarded code-repair pipeline stopped before a production deployment.",
          diagnosis: "Codex could not produce a verified repair, so My AI PA stopped and did not claim the incident was fixed.",
          verification: `Draft ${draftResult}; independent verification ${verifyResult}; draft pull request ${publishResult}. No production fix is being claimed.`,
          nextAction: "Open the exact GitHub Actions run, review the first failed stage, and decide whether a revised repair should be authorized.",
          referenceUrl,
          completedAt: new Date().toISOString(),
        };
    const delivery = await preserveIncidentRemediationUpdate({
      incidentId,
      reasonCode: current?.incident?.reasonCode,
      adminUrl: `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${incidentId}`,
    }, result, generation);
    if (!delivery?.preserved) {
      return res.status(503).json({ error: "The repair result could not be delivered or queued durably." });
    }
    void drainTelegramOutbox("incident-repair-result");
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(202).json({ ok: true, accepted: true, queued: delivery?.queued === true });
  })
);

app.post(
  "/api/internal/operations/pr-landing-result",
  requireMonitorKey,
  express.json({ limit: "3kb" }),
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "REPORT_TELEGRAM_PR_LANDING_RESULT") {
      return res.status(400).json({ error: "Explicit PR landing result confirmation is required." });
    }
    const approvalId = String(req.body?.approval_id || "").trim().toLowerCase();
    const prNumber = Number(req.body?.pr_number);
    const headSha = String(req.body?.head_sha || "").trim().toLowerCase();
    const mergeSha = String(req.body?.merge_sha || "").trim().toLowerCase();
    const outcome = String(req.body?.outcome || "").trim().toLowerCase();
    const renderStatus = String(req.body?.render_status || "").trim().toLowerCase();
    const pagesStatus = String(req.body?.pages_status || "").trim().toLowerCase();
    const runUrl = exactGitHubIncidentUrl(req.body?.run_url, "run");
    if (!/^[a-f0-9]{16}$/.test(approvalId) || !Number.isSafeInteger(prNumber) || prNumber < 1 || !/^[a-f0-9]{40}$/.test(headSha)) {
      return res.status(400).json({ error: "The exact Telegram approval and pull-request head are required." });
    }
    if (!runUrl || !["merged", "failed"].includes(outcome)) {
      return res.status(400).json({ error: "The landing outcome or workflow URL is invalid." });
    }
    const allowedDeploymentStatuses = new Set(["succeeded", "not_required", "failed", "timed_out"]);
    if (!allowedDeploymentStatuses.has(renderStatus) || !allowedDeploymentStatuses.has(pagesStatus)) {
      return res.status(400).json({ error: "The deployment verification result is invalid." });
    }
    if (outcome === "merged" && !/^[a-f0-9]{40}$/.test(mergeSha)) {
      return res.status(400).json({ error: "A merged result requires its exact merge commit." });
    }
    const approval = await prisma.telegramApprovalAction.findUnique({ where: { publicId: approvalId } });
    if (!approval
      || approval.purpose !== "PR_LANDING"
      || approval.decidedAction !== "merge"
      || Number(approval.context?.prNumber) !== prNumber
      || String(approval.context?.headSha || "").toLowerCase() !== headSha
      || !["PROCESSING", "COMPLETED", "FAILED"].includes(approval.status)) {
      return res.status(409).json({ error: "The landing result does not match an owner-approved exact PR head." });
    }
    if (["COMPLETED", "FAILED"].includes(approval.status)) {
      return res.status(202).json({ ok: true, accepted: true, duplicate: true });
    }
    const deployed = outcome === "merged"
      && renderStatus === "succeeded"
      && ["succeeded", "not_required"].includes(pagesStatus);
    const landingResult = {
      outcome,
      prNumber,
      headSha,
      ...(mergeSha ? { mergeSha } : {}),
      renderStatus,
      pagesStatus,
      runUrl,
    };
    const text = deployed
      ? `✅ PR #${prNumber} merged and deployed. Render is serving ${mergeSha.slice(0, 12)}${pagesStatus === "succeeded" ? ", and GitHub Pages finished successfully" : ""}.`
      : outcome === "merged"
        ? `🟡 PR #${prNumber} merged, but deployment verification did not finish cleanly. Render: ${renderStatus}. Pages: ${pagesStatus}. Open the workflow before claiming the fix is live.`
        : `🟡 PR #${prNumber} was not merged. The guarded workflow stopped safely; nothing is being claimed as deployed.`;
    const delivery = await queueTelegramAlertSafely({
      text,
      adminUrl: runUrl,
      buttonText: "Open workflow",
      dedupeKey: `pr-landing-result:${approvalId}`,
    });
    if (!delivery?.queued && !delivery?.duplicate) {
      return res.status(503).json({ error: "The final landing result could not be preserved for Telegram delivery." });
    }
    const finalized = await finalizeProcessingTelegramApproval(prisma, approval.id, {
      status: deployed ? "COMPLETED" : "FAILED",
      failureCode: deployed ? "" : outcome === "merged" ? "deployment_not_verified" : "merge_failed",
      result: landingResult,
    });
    if (!finalized.finalized) {
      return res.status(202).json({ ok: true, accepted: true, duplicate: true });
    }
    void drainTelegramOutbox("pr-landing-result");
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(202).json({ ok: true, accepted: true, deployed });
  })
);

require("./providerNotificationRoutes").registerProviderNotificationRoutes(app, {
  requireMonitorKey,
  prisma,
});

app.post(
  "/api/internal/operations/telegram-test",
  requireMonitorKey,
  express.json({ limit: "2kb" }),
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "SEND_TELEGRAM_TEST") {
      return res.status(400).json({ error: "Explicit Telegram test confirmation is required." });
    }
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || !RUNTIME_TELEGRAM_ALERTS_ENABLED) {
      return res.status(503).json({
        error: "Production Telegram incident delivery is not fully configured.",
        configured: false,
      });
    }

    const incident = buildRuntimeIncident(
      Object.assign(new Error("Controlled Telegram delivery test."), { code: "CONTROLLED_TELEGRAM_TEST" }),
      {
        severity: "info",
        area: "production alert verification",
        reasonCode: "CONTROLLED_TELEGRAM_TEST",
        reason: "This is an explicitly requested, controlled delivery test from the production My AI PA API.",
        whatFailed: "Nothing failed — production Telegram alert delivery is being verified",
        impact: "No customer, call, signup, provider resource, or billing record was changed.",
        snapshot: {
          Environment: String(process.env.NODE_ENV || "unknown"),
          Release: process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || "unknown",
          Result: "If this message arrived, Render-to-Telegram delivery works.",
        },
        lastCheckpoint: "The production API accepted a monitor-authenticated Telegram test request.",
        nextAction: "No action is required. Continue the guarded provisioning canary only if this message arrived.",
        adminUrl: `${FRONTEND_APP_URL}/#/admin?tab=attention`,
        signInDestination: "No sign-in required — controlled alert test",
        dedupeFingerprint: `controlled-telegram-test:${Date.now()}`,
      }
    );
    const result = await sendIncidentTelegramAlert(incident, {
      token: TELEGRAM_BOT_TOKEN,
      chatId: TELEGRAM_CHAT_ID,
    });
    if (!result?.sent) {
      const error = new Error("Telegram did not confirm delivery of the controlled production test.");
      error.code = "TELEGRAM_TEST_DELIVERY_FAILED";
      error.statusCode = 502;
      throw error;
    }
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json({ ok: true, sent: true, configured: true });
  })
);

app.post(
  "/api/internal/operations/incident-remediation-canary",
  requireMonitorKey,
  express.json({ limit: "1kb" }),
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "RUN_INCIDENT_REMEDIATION_CANARY") {
      return res.status(400).json({ error: "Explicit incident-remediation canary confirmation is required." });
    }
    if (!RUNTIME_TELEGRAM_ALERTS_ENABLED || !INCIDENT_SAFE_AUTO_REPAIR_ENABLED || !TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
      return res.status(503).json({
        error: "The durable Telegram incident lifecycle is not fully configured.",
        configured: false,
      });
    }
    const canaryId = crypto.randomBytes(8).toString("hex");
    const notification = await safelyNotifyRuntimeFailure(
      Object.assign(new Error("Controlled incident-remediation readiness canary."), {
        code: "CONTROLLED_READINESS_REMEDIATION_TEST",
      }),
      {
        area: "incident remediation canary",
        reasonCode: "CONTROLLED_READINESS_REMEDIATION_TEST",
        reason: "An authorized operator started a controlled test of the durable incident-report and read-only recovery path. No customer request failed.",
        severity: "info",
        whatFailed: "Controlled incident-remediation canary started",
        impact: "No customer or provider operation is affected. Two Telegram lifecycle messages should be delivered in order.",
        snapshot: {
          "Controlled canary": "Yes",
          "Expected messages": "Initial report, then verified readiness result",
        },
        dedupeFingerprint: `controlled-readiness:${canaryId}`,
        lastCheckpoint: "The monitor key and explicit confirmation were verified before the canary incident was recorded.",
        nextAction: "Wait for the second Telegram message. It must say either SERVICE HEALTHY AGAIN or NEEDS YOU; it must never claim the original customer operation was replayed.",
      }
    );
    if (!notification.recorded) {
      return res.status(503).json({ error: "The controlled incident could not be saved durably." });
    }
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.status(202).json({ ok: true, accepted: true, incidentId: notification.incidentId });
  })
);

async function getIncidentRemediationCanaryStatus(
  incidentId,
  incidents = null,
  receiptLookup = null
) {
  const safeIncidentId = /^[a-f0-9]{24}$/i.test(String(incidentId || ""))
    ? String(incidentId).toLowerCase()
    : "";
  if (!safeIncidentId) return null;
  const activeIncidents = Array.isArray(incidents)
    ? incidents
    : await listRuntimeIncidents(runtimeIncidentPath);
  const lookupReceipt = typeof receiptLookup === "function"
    ? receiptLookup
    : (outboxId) => getTelegramDeliveryReceipt(telegramOutboxPath, outboxId);
  const incident = activeIncidents
    .find((item) => item.id === safeIncidentId);
  if (
    !incident
    || incident.incident?.reasonCode !== "CONTROLLED_READINESS_REMEDIATION_TEST"
    || incident.remediation?.action !== "readiness_probe"
    || incident.snapshot?.["Controlled canary"] !== "Yes"
  ) {
    return null;
  }
  const status = String(incident.remediation?.status || "queued");
  const initialReportOutboxId = String(incident.remediation?.initialReportOutboxId || "").toLowerCase();
  const completionReportOutboxId = String(incident.remediation?.completionReportOutboxId || "").toLowerCase();
  const distinctOutboxMessages = /^[a-f0-9]{24}$/.test(initialReportOutboxId)
    && /^[a-f0-9]{24}$/.test(completionReportOutboxId)
    && initialReportOutboxId !== completionReportOutboxId;
  const initialReceipt = distinctOutboxMessages ? await lookupReceipt(initialReportOutboxId) : null;
  const completionReceipt = distinctOutboxMessages ? await lookupReceipt(completionReportOutboxId) : null;
  const initialReceiptConfirmed = Number.isSafeInteger(Number(initialReceipt?.providerMessageId))
    && Number(initialReceipt.providerMessageId) > 0
    && Number.isFinite(Number(initialReceipt?.deliveredAt));
  const completionReceiptConfirmed = Number.isSafeInteger(Number(completionReceipt?.providerMessageId))
    && Number(completionReceipt.providerMessageId) > 0
    && Number.isFinite(Number(completionReceipt?.deliveredAt));
  const deliverySequenceConfirmed = initialReceiptConfirmed
    && completionReceiptConfirmed
    && Number(initialReceipt.deliveredAt) <= Number(completionReceipt.deliveredAt);
  const initialReportDelivered = incident.remediation?.initialReportDelivery === "sent"
    && initialReceiptConfirmed;
  const completionReportDelivered = incident.remediation?.completionReportDelivery === "sent"
    && completionReceiptConfirmed;
  const remediationTerminal = ["recovered", "needs_user", "failed"].includes(status);
  return {
    ok: true,
    controlledCanary: true,
    lifecycleComplete: initialReportDelivered
      && completionReportDelivered
      && deliverySequenceConfirmed
      && remediationTerminal,
    initialReportDelivered,
    completionReportDelivered,
    deliveryReceiptsConfirmed: initialReportDelivered && completionReportDelivered && deliverySequenceConfirmed,
    deliveryReceiptCount: [initialReceiptConfirmed, completionReceiptConfirmed].filter(Boolean).length,
    deliverySequenceConfirmed,
    remediationTerminal,
    remediationStatus: status,
    readOnlyReadinessVerified: status === "recovered",
    customerDataIncluded: false,
    providerResourcesChanged: false,
    originalCustomerOperationReplayed: false,
  };
}

app.post(
  "/api/internal/operations/incident-remediation-canary/status",
  requireMonitorKey,
  express.json({ limit: "1kb" }),
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "CHECK_INCIDENT_REMEDIATION_CANARY") {
      return res.status(400).json({ error: "Explicit incident-remediation canary status confirmation is required." });
    }
    const incidentId = String(req.body?.incidentId || "").trim().toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(incidentId)) {
      return res.status(400).json({ error: "A valid private canary reference is required." });
    }
    await drainTelegramOutbox("incident-remediation-canary-status");
    const status = await getIncidentRemediationCanaryStatus(incidentId);
    if (!status) return res.status(404).json({ error: "The controlled canary was not found." });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    return res.json(status);
  })
);

app.post(
  "/api/internal/operations/provisioning-canary",
  requireMonitorKey,
  express.json({ limit: "2kb" }),
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "RUN_PROVISIONING_CANARY") {
      return res.status(400).json({ error: "Explicit provisioning canary confirmation is required." });
    }
    if (!isEnabled(process.env.SIGNUP_REQUIRE_MANUAL_APPROVAL)) {
      return res.status(409).json({
        error: "Public signup provisioning must remain paused while the production canary runs.",
      });
    }

    const signingSecret = getProvisioningSigningSecret();
    const canaryPayload = buildSignupProvisioningCanaryPayload({
      controlledPhone: VAPI_VOICE_SIGNUP_PHONE,
      signingSecret,
      defaultRegion: process.env.TWILIO_DEFAULT_CANADIAN_REGION || "ON",
    });
    const makeResult = await sendMakeSignupCompleted(canaryPayload);
    const makeAssessment = classifyMakeSignupResponse(makeResult.body, makeResult.data);
    const selfAssessment = assessRepeatedMakeCanaryResults(makeResult.data, makeResult.data, {
      fingerprintSecret: signingSecret,
    });
    const phoneProvisioning = await inspectSignupPhoneProvisioning(makeResult.data, makeResult.body);
    const [twilioNumbers, vapiAssistants, vapiPhoneNumbers] = await Promise.all([
      fetchTwilioIncomingPhoneNumbers(),
      fetchVapiCollection("assistant", ["assistants", "agents"]),
      fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
    ]);
    const resourceNames = canaryPayload.provisioning.resources;
    const twilioMatches = twilioNumbers.filter((record) => (
      String(record?.friendly_name || record?.friendlyName || "").trim() === resourceNames.twilioNumber
    ));
    const vapiAssistantMatches = vapiAssistants.filter((record) => (
      getVapiAssistantName(record) === resourceNames.vapiAssistant
    ));
    const vapiPhoneMatches = vapiPhoneNumbers.filter((record) => (
      getVapiAssistantName(record) === resourceNames.vapiPhone
    ));
    const resourceCounts = {
      twilioNumber: twilioMatches.length,
      vapiAssistant: vapiAssistantMatches.length,
      vapiPhone: vapiPhoneMatches.length,
    };
    const exactlyOneOfEach = Object.values(resourceCounts).every((count) => count === 1);
    const relationshipsVerified = Boolean(
      exactlyOneOfEach
        && normalizePhoneForMatch(twilioMatches[0]?.phone_number || twilioMatches[0]?.phoneNumber) === phoneProvisioning.e164
        && normalizePhoneForMatch(getVapiPhoneNumber(vapiPhoneMatches[0])) === phoneProvisioning.e164
        && String(vapiAssistantMatches[0]?.id || "").trim() === makeAssessment.vapiAssistantId
        && String(vapiPhoneMatches[0]?.id || "").trim() === makeAssessment.vapiPhoneNumberId
        && getVapiAssistantId(vapiPhoneMatches[0]) === makeAssessment.vapiAssistantId
    );
    const safe = Boolean(
      selfAssessment.first.complete
        && phoneProvisioning.status === "ready"
        && exactlyOneOfEach
        && relationshipsVerified
    );
    if (!safe) {
      const error = new Error("The controlled provisioning canary did not produce one verified resource at every stage.");
      error.code = "PROVISIONING_CANARY_INCOMPLETE";
      error.statusCode = 502;
      throw error;
    }

    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json({
      ok: true,
      synthetic: true,
      responseComplete: true,
      phoneReady: true,
      exactlyOneOfEach,
      relationshipsVerified,
      resourceCounts,
      fingerprints: selfAssessment.first.fingerprints,
    });
  })
);

app.post(
  "/api/internal/operations/recover-signup",
  requireMonitorKey,
  express.json({ limit: "4kb" }),
  asyncRoute(async (req, res) => {
    const targetId = String(req.body?.targetId || "").trim().toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(targetId)) {
      return res.status(400).json({ error: "A valid redacted signup target ID is required." });
    }
    if (String(req.body?.confirmation || "") !== "RECOVER_SIGNUP") {
      return res.status(400).json({ error: "Explicit recovery confirmation is required." });
    }
    const result = await recoverSignupByOperationalTarget(targetId);
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json(result);
  })
);
const INCIDENT_CONTAINMENT_NOTICE_AFTER_MS = Math.max(
  60_000,
  Math.min(15 * 60 * 1000, parsePositiveInt(process.env.INCIDENT_CONTAINMENT_NOTICE_AFTER_MS, 2 * 60 * 1000))
);

app.post(
  "/api/internal/operations/finalize-signup-after-agent-test",
  requireMonitorKey,
  express.json({ limit: "4kb" }),
  asyncRoute(async (req, res) => {
    const targetId = String(req.body?.targetId || "").trim().toLowerCase();
    const expectedSignupAttemptId = String(req.body?.expectedSignupAttemptId || "").trim();
    if (!/^[a-f0-9]{24}$/.test(targetId)) {
      return res.status(400).json({ error: "A valid redacted signup target ID is required." });
    }
    if (!/^signup_[a-f0-9]{32}$/.test(expectedSignupAttemptId)) {
      return res.status(400).json({ error: "The exact signup attempt identity is required." });
    }
    if (String(req.body?.confirmation || "") !== "FINALIZE_SIGNUP_AFTER_AGENT_TEST") {
      return res.status(400).json({ error: "Explicit agent-test finalization confirmation is required." });
    }
    const result = await finalizeSignupAfterAgentTestByOperationalTarget(targetId, expectedSignupAttemptId);
    await recordAdminAuditEvent({
      prisma,
      action: "finalize_signup_after_agent_test",
      outcome: result.action === "signup_finalized" ? "success" : "pending",
      actorHash: hashKey("monitor-api"),
      targetType: "signup",
      targetId,
      details: {
        action: result.action,
        status: result.status,
        trialAttached: result.trialAttached === true,
        removedLegacyAliases: Number(result.removedLegacyAliases || 0),
      },
    });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json(result);
  })
);

app.post(
  "/api/internal/operations/supersede-signup",
  requireMonitorKey,
  express.json({ limit: "4kb" }),
  asyncRoute(async (req, res) => {
    const targetId = String(req.body?.targetId || "").trim().toLowerCase();
    const canonicalTargetId = String(req.body?.canonicalTargetId || "").trim().toLowerCase();
    if (!/^[a-f0-9]{24}$/.test(targetId) || !/^[a-f0-9]{24}$/.test(canonicalTargetId)) {
      return res.status(400).json({ error: "Valid redacted duplicate and canonical signup target IDs are required." });
    }
    if (String(req.body?.confirmation || "") !== "SUPERSEDE_DUPLICATE_SIGNUP") {
      return res.status(400).json({ error: "Explicit duplicate-signup supersession confirmation is required." });
    }
    try {
      const result = await supersedeSignupByOperationalTargets(targetId, canonicalTargetId);
      await recordAdminAuditEvent({
        prisma,
        action: "supersede_duplicate_signup",
        outcome: result.duplicate ? "already_completed" : "success",
        actorHash: hashKey("monitor-api"),
        targetType: "signup",
        targetId,
        details: {
          canonicalTargetId,
          reasonCode: SUPERSEDED_SIGNUP_REASON,
          pendingAttemptsDisabled: result.pendingAttemptsDisabled,
          resourcesProvisioned: result.resourcesProvisioned,
          resourcesReconciled: result.resourcesReconciled,
        },
      });
      res.setHeader("Cache-Control", "no-store, max-age=0");
      res.json(result);
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "supersede_duplicate_signup",
        outcome: "failed",
        actorHash: hashKey("monitor-api"),
        targetType: "signup",
        targetId,
        details: { canonicalTargetId, code: error?.code || "SIGNUP_SUPERSESSION_FAILED" },
      });
      throw error;
    }
  })
);

app.post(
  "/api/internal/operations/decommission-signup-set",
  requireMonitorKey,
  express.json({ limit: "8kb" }),
  asyncRoute(async (req, res) => {
    const targetIds = Array.isArray(req.body?.targetIds)
      ? [...new Set(req.body.targetIds.map((value) => String(value || "").trim().toLowerCase()))]
      : [];
    const expectedBusinessName = String(req.body?.expectedBusinessName || "").trim();
    const apply = req.body?.apply === true;
    if (targetIds.length !== 3 || targetIds.some((targetId) => !/^[a-f0-9]{24}$/.test(targetId))) {
      return res.status(400).json({ error: "Exactly three valid redacted signup target IDs are required." });
    }
    if (expectedBusinessName !== "Superdaves Plumbing and Sewer Services") {
      return res.status(400).json({ error: "The exact replacement business name is required." });
    }
    if (apply && String(req.body?.confirmation || "") !== "DECOMMISSION_THREE_AND_REBUILD_SUPERDAVES") {
      return res.status(400).json({ error: "Explicit decommission-and-rebuild confirmation is required." });
    }
    try {
      const result = await decommissionSignupSetAndRebuild({ targetIds, expectedBusinessName, apply });
      await recordAdminAuditEvent({
        prisma,
        action: "decommission_signup_set_and_rebuild",
        outcome: apply ? "success" : "dry_run",
        actorHash: hashKey("monitor-api"),
        targetType: "signup_set",
        targetId: hashKey(targetIds.slice().sort().join(":")),
        details: {
          apply,
          targetCount: targetIds.length,
          replacementBusinessHash: hashKey(expectedBusinessName),
          summary: result.summary,
        },
      });
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.json(result);
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "decommission_signup_set_and_rebuild",
        outcome: "failed",
        actorHash: hashKey("monitor-api"),
        targetType: "signup_set",
        targetId: hashKey(targetIds.slice().sort().join(":")),
        details: { apply, targetCount: targetIds.length, code: error?.code || "SIGNUP_DECOMMISSION_FAILED" },
      });
      throw error;
    }
  })
);

app.post(
  "/api/internal/operations/rebuild-test-contact-preserving-numbers",
  requireMonitorKey,
  express.json({ limit: "8kb" }),
  asyncRoute(async (req, res) => {
    const targetIds = Array.isArray(req.body?.targetIds)
      ? [...new Set(req.body.targetIds.map((value) => String(value || "").trim().toLowerCase()))]
      : [];
    const expectedBusinessName = String(req.body?.expectedBusinessName || "").trim();
    const apply = req.body?.apply === true;
    const preserveTwilioNumbers = req.body?.preserveTwilioNumbers === true;
    const rebuildMode = String(req.body?.rebuildMode || "").trim();
    if (targetIds.length !== 5 || targetIds.some((targetId) => !/^[a-f0-9]{24}$/.test(targetId))) {
      return res.status(400).json({ error: "Exactly five valid redacted signup target IDs are required." });
    }
    if (expectedBusinessName !== "My AI PA Controlled Signup Test Sep 21") {
      return res.status(400).json({ error: "The exact replacement business name is required." });
    }
    if (!preserveTwilioNumbers) {
      return res.status(400).json({ error: "This guarded rebuild requires explicit Twilio-number preservation." });
    }
    if (rebuildMode !== "fresh_signup") {
      return res.status(400).json({ error: "This guarded operation requires a fresh signup after cleanup." });
    }
    if (apply && String(req.body?.confirmation || "") !== "DECOMMISSION_FIVE_PRESERVE_NUMBERS_FOR_FRESH_SIGNUP") {
      return res.status(400).json({ error: "Explicit preserve-number rebuild confirmation is required." });
    }
    try {
      const result = await decommissionSignupSetAndRebuild({
        targetIds,
        expectedBusinessName,
        apply,
        preserveTwilioNumbers: true,
        cleanupOnly: true,
      });
      await recordAdminAuditEvent({
        prisma,
        action: "rebuild_test_contact_preserving_numbers",
        outcome: apply ? "success" : "dry_run",
        actorHash: hashKey("monitor-api"),
        targetType: "signup_set",
        targetId: hashKey(targetIds.slice().sort().join(":")),
        details: {
          apply,
          targetCount: targetIds.length,
          replacementBusinessHash: hashKey(expectedBusinessName),
          twilioNumberPolicy: "preserve",
          rebuildMode: "fresh_signup",
          summary: result.summary,
        },
      });
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.json(result);
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "rebuild_test_contact_preserving_numbers",
        outcome: "failed",
        actorHash: hashKey("monitor-api"),
        targetType: "signup_set",
        targetId: hashKey(targetIds.slice().sort().join(":")),
        details: {
          apply,
          targetCount: targetIds.length,
          twilioNumberPolicy: "preserve",
          rebuildMode: "fresh_signup",
          code: error?.code || "SIGNUP_DECOMMISSION_FAILED",
        },
      });
      throw error;
    }
  })
);

app.post(
  "/api/internal/operations/rollback-failed-superdaves-rebuild",
  requireMonitorKey,
  express.json({ limit: "4kb" }),
  asyncRoute(async (req, res) => {
    const targetId = String(req.body?.targetId || "").trim().toLowerCase();
    const expectedBusinessName = String(req.body?.expectedBusinessName || "").trim();
    const apply = req.body?.apply === true;
    if (!/^[a-f0-9]{24}$/.test(targetId)) {
      return res.status(400).json({ error: "A valid redacted signup target ID is required." });
    }
    if (expectedBusinessName !== "SuperdaveS Hvac") {
      return res.status(400).json({ error: "The exact failed-rebuild business name is required." });
    }
    if (apply && String(req.body?.confirmation || "") !== "ROLLBACK_FAILED_SUPERDAVES_REBUILD") {
      return res.status(400).json({ error: "Explicit failed-rebuild rollback confirmation is required." });
    }
    const result = await rollbackFailedSuperdavesRebuild({ targetId, expectedBusinessName, apply });
    await recordAdminAuditEvent({
      prisma,
      action: "rollback_failed_superdaves_rebuild",
      outcome: apply ? "success" : "dry_run",
      actorHash: hashKey("monitor-api"),
      targetType: "signup",
      targetId,
      details: { apply, summary: result.summary },
    });
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json(result);
  })
);

async function processSavedTwilioMessageStatus(body) {
    const preparedIncident = buildTwilioMessageStatusIncident(body);
    const messageSid = body.MessageSid;
    const messageStatus = body.MessageStatus;
    const completionSignup=listSignupDashboardRecords().find(s=>!isClosedSignup(s)&&s.setupFollowupSmsSid===messageSid);
    if(completionSignup){
      const fields=completionDeliveryUpdate(completionSignup,body);
      if(fields)upsertSignupDashboardRecord({...completionSignup,...fields});
    }
    const verificationSignup = listSignupDashboardRecords().find((signup) => (
      !isClosedSignup(signup) && signup.smsVerificationMessageSid === String(messageSid || "").trim()
    ));
    if (verificationSignup) {
      const update = verificationDeliveryUpdate(verificationSignup, {
        sid: messageSid, status: messageStatus, errorCode: body.ErrorCode,
      });
      if (update) {
        const updated = upsertSignupDashboardRecord({ ...verificationSignup, ...update });
        if (update.smsVerificationDeliveryStatus !== "pending") {
          await safelyNotifySignupOperations({}, { state: "verification_sent", record: updated });
        }
      }
    }
    const matchingSignup = listSignupDashboardRecords().find((signup) => (
      !isClosedSignup(signup) && messageSid && [signup.agentTestOwnerMessageSid, signup.agentTestCustomerMessageSid].includes(String(messageSid).trim())
    ));
    if (matchingSignup?.ownerEmail) {
      const update = getAgentTestDeliveryUpdate({
        signup: matchingSignup,
        messageSid,
        status: messageStatus,
        errorCode: body.ErrorCode,
      });
      if (update) {
        upsertSignupDashboardRecord({ ...matchingSignup, ...update });
        if (["delivered", "read"].includes(String(messageStatus || "").trim().toLowerCase())) {
          try {
            await continueSignupAgentTextTestAfterDelivery(
              matchingSignup.ownerEmail,
              matchingSignup.signupAttemptId
            );
          } catch (error) {
            safelyNotifyRuntimeFailure(error, {
              area: "agent delivery test",
              operation: "continue the ordered owner then customer SMS test",
              whatFailed: "A delivered setup message could not advance the pre-delivery test",
              impact: "The assistant remains blocked in testing and is not marked ready.",
              snapshot: {
                "AI number ending": String(matchingSignup.twilioPhoneNumber || "").slice(-4),
                "Delivery leg": messageSid === matchingSignup.agentTestOwnerMessageSid ? "Owner" : "Customer",
                "Failure code": String(error?.code || "AGENT_TEST_CONTINUATION_FAILED").slice(0, 120),
              },
              lastCheckpoint: "Twilio confirmed message delivery before the ordered test continuation failed.",
              nextAction: "Retry the agent testing station after checking Twilio delivery and the signup record.",
              dedupeFingerprint: `agent-test-continuation:${String(matchingSignup.ownerEmail || "").toLowerCase()}`,
            });
            throw error; // Keep the durable job retryable, never silently lose it.
          }
        }
      }
    }
    if (preparedIncident) {
      safelyNotifyRuntimeFailure(preparedIncident.error, preparedIncident.context);
    }
    if(['failed','undelivered'].includes(String(messageStatus||'').toLowerCase())&&USE_DATABASE_OPERATIONAL_STATE&&TELEGRAM_BOT_TOKEN&&TELEGRAM_CHAT_ID){
      const reports=await postCallIntakeReport.queueReceiptFailureReports({prisma,receipt:body,configured:true,adminUrl:`${FRONTEND_APP_URL}/#/admin?tab=calls`});
      for(const alert of reports)void postCallIntakeReport.deliverQueuedReports({prisma,alert,token:TELEGRAM_BOT_TOKEN,chatId:TELEGRAM_CHAT_ID})
        .catch(()=>console.error('[call-report] Telegram delivery remains in the durable outbox.'));
    }
}

async function processTwilioStatusInbox() {
  return drainTwilioStatuses({ prisma, processReceipt: processSavedTwilioMessageStatus,
    onFailure: async ({ code, exhausted }) => {
      if (exhausted) safelyNotifyRuntimeFailure(Object.assign(new Error('Saved SMS delivery processing needs recovery.'), { code }), {
        area: 'Twilio delivery inbox', operation: 'resume saved signup delivery processing',
        whatFailed: 'A saved delivery report exhausted its automatic retries',
        impact: 'The receipt is preserved, but signup continuation may need operator recovery.',
        nextAction: 'Inspect the saved delivery job and exact signup. Do not resend texts or create another setup.',
      });
    },
  });
}

app.post(
  "/api/webhooks/twilio/message-status",
  twilioStatusCallbackProcessRateLimiter,
  express.urlencoded({ extended: false, limit: "8kb" }),
  asyncRoute(async (req, res) => {
    if (!verifyTwilioWebhookRequest(req, process.env, { configuredUrl: TWILIO_STATUS_CALLBACK_URL })) {
      return res.status(401).json({ error: "Invalid messaging webhook signature." });
    }
    // The DB inbox is both the receipt and the replay guard. ACK only after
    // commit. No provider calls, notifications or continuation on this path.
    const receiptStartedAt=Date.now();
    try { await enqueueTwilioStatus({ prisma, body: req.body }); }
    catch (error) {
      if (error.code === 'TWILIO_RECEIPT_INVALID') return res.status(400).json({ error: error.message });
      const rawCode=String(error?.meta?.code||error?.code||'');
      // Never log callback bodies, signatures, customer data or raw DB errors.
      console.warn('[twilio:receipt-inbox]',{operation:'enqueue_delivery_receipt',outcome:'commit_unconfirmed',
        code:/^(?:P\d{4}|40001|40P01|55P03)$/.test(rawCode)?rawCode:'RECEIPT_SAVE_UNAVAILABLE',
        elapsedMs:Math.max(0,Date.now()-receiptStartedAt)});
      return res.status(503).json({ error: 'Delivery receipt could not be saved. Retry safely.' });
    }
    return res.type('application/xml').send('<Response></Response>');
  })
);

app.post(
  "/api/webhooks/twilio/staging/connectivity",
  twilioStagingWebhookProcessRateLimiter,
  express.urlencoded({ extended: false, limit: "8kb" }),
  asyncRoute(async (req, res) => {
    const config = getTwilioWebhookOAuthConfig(process.env);
    const urls = getTwilioWebhookStagingUrls(process.env);
    if (!config.stagingEnabled || !config.oauthEnabled) {
      return res.status(404).json({ error: "The staging webhook endpoint is disabled." });
    }
    if (!verifyTwilioWebhookBearer(req.headers.authorization, process.env)) {
      return res.status(401).json({ error: "Invalid webhook access token." });
    }
    if (!verifyTwilioWebhookRequest(req, process.env, { configuredUrl: urls.connectivityUrl })) {
      return res.status(401).json({ error: "Invalid Twilio webhook signature." });
    }
    return res.status(204).end();
  })
);

app.post(
  "/api/webhooks/twilio/staging/call-status",
  twilioStagingWebhookProcessRateLimiter,
  express.urlencoded({ extended: false, limit: "8kb" }),
  asyncRoute(async (req, res) => {
    const config = getTwilioWebhookOAuthConfig(process.env);
    const urls = getTwilioWebhookStagingUrls(process.env);
    if (!config.stagingEnabled || !config.oauthEnabled) {
      return res.status(404).json({ error: "The staging webhook endpoint is disabled." });
    }
    if (!verifyTwilioWebhookBearer(req.headers.authorization, process.env)) {
      return res.status(401).json({ error: "Invalid webhook access token." });
    }
    if (!verifyTwilioWebhookRequest(req, process.env, { configuredUrl: urls.callbackUrl })) {
      return res.status(401).json({ error: "Invalid Twilio webhook signature." });
    }
    const result = await processTwilioStagingCallStatus({
      body: req.body || {},
      replayEventId: buildTwilioReplayIdentity({ headers: req.headers, body: req.body || {}, eventType: "call_status" }),
      claimEvent: claimWebhookEvent,
      completeEvent: completeWebhookEvent,
      releaseEvent: releaseWebhookEvent,
    });
    console.log("[twilio-webhook-staging] processed", {
      duplicate: result.duplicate,
      downstreamCreated: result.downstreamCreated,
      eventReference: result.eventReference,
    });
    return res.status(result.duplicate ? 200 : 202).json(result);
  })
);

app.post(
  "/api/webhooks/sms",
  express.urlencoded({ extended: false, limit: "8kb" }),
  asyncRoute(async (req, res) => {
    if (!verifyTwilioWebhookRequest(req)) {
      return res.status(401).json({ error: "Invalid messaging webhook signature." });
    }
    const replayClaim = await claimTwilioWebhookRequest(req, "inbound_sms");
    if (replayClaim.invalid) return res.status(400).json({ error: "Twilio message SID is required." });
    if (replayClaim.duplicate) return res.type("application/xml").send("<Response></Response>");
    if (!replayClaim.claimed) return res.status(503).json({ error: "Webhook replay protection is unavailable." });
    try {
    const preference = classifySmsPreference(req.body?.Body);
    if (["SUPPRESS", "RESUME"].includes(preference.action)) {
      const result = await recordSmsPreference({
        phoneNumber: req.body?.From,
        keyword: preference.keyword,
        messageSid: req.body?.MessageSid,
      });
      console.log("[sms:preference] recorded", {
        action: result.action,
        phoneLast4: result.phoneNumber.slice(-4),
      });
    }
    if (preference.action === "NONE") {
      const forwarded = await forwardSmsToUpstream({
        phoneNumber: req.body?.To,
        params: req.body || {},
        authToken: TWILIO_AUTH_TOKEN,
      });
      console.log("[sms:inbound] forwarded", {
        toLast4: normalizeSmsPhone(req.body?.To, "To").slice(-4),
        upstreamHost: forwarded.upstreamHost,
      });
      if (!await completeWebhookEvent(replayClaim)) {
        throw Object.assign(new Error("The inbound-SMS replay claim could not be completed."), {
          code: "TWILIO_WEBHOOK_REPLAY_COMPLETE_FAILED",
          status: 503,
        });
      }
      return res
        .status(forwarded.status)
        .type(forwarded.contentType)
        .send(forwarded.body);
    }
    if (!await completeWebhookEvent(replayClaim)) {
      throw Object.assign(new Error("The inbound-SMS replay claim could not be completed."), {
        code: "TWILIO_WEBHOOK_REPLAY_COMPLETE_FAILED",
        status: 503,
      });
    }
    res.type("application/xml").send("<Response></Response>");
    } catch (error) {
      await releaseWebhookEvent(replayClaim);
      throw error;
    }
  })
);

app.get('/api/integrations/sms/dispatch/readiness',
  smsNotificationDispatchProcessRateLimiter,
  enforcePublicRouteRateLimit('sms-notification-dispatch', 120),
  dispatchReadinessHandler({ prisma, env: process.env, authenticate: req => hasValidSuppressionApiKey(req) })
);

app.post('/api/integrations/sms/dispatch',
  smsNotificationDispatchProcessRateLimiter,
  enforcePublicRouteRateLimit('sms-notification-dispatch', 120),
  notificationDispatchHandler({ prisma, env: process.env, authenticate: req => hasValidSuppressionApiKey(req) })
);

app.post(
  "/api/integrations/sms/suppression/check",
  asyncRoute(async (req, res) => {
    if (!SMS_SUPPRESSION_API_KEY) {
      return res.status(503).json({ error: "SMS consent checks are not configured." });
    }
    if (!hasValidSuppressionApiKey(req)) {
      return res.status(401).json({ error: "Invalid SMS consent credential." });
    }
    const phoneNumber = normalizeSmsPhone(req.body?.phoneNumber);
    const suppressed = await isSmsSuppressed(phoneNumber);
    res.json({ allowed: !suppressed, suppressed });
  })
);

app.get(
  "/api/appointments/:id/proposal",
  enforcePublicRouteRateLimit("appointment-proposal-view", 60),
  asyncRoute(async (req, res) => {
    const appointment = await getAppointmentProposal({
      appointmentId: req.params.id,
      token: req.query.token,
    });
    sendAppointmentProposalPage(res, { appointment });
  })
);

app.post(
  "/api/appointments/:id/customer-response",
  express.urlencoded({ extended: false, limit: "8kb" }),
  enforcePublicRouteRateLimit("appointment-proposal-response", 20),
  asyncRoute(async (req, res) => {
    const result = await respondToAppointmentProposal({
      appointmentId: req.params.id,
      token: req.body?.token,
      action: req.body?.action,
      customerNote: req.body?.customerNote,
      publicBaseUrl: getPublicBaseUrl(req),
    });
    sendAppointmentProposalPage(res, {
      appointment: result.appointment,
      state: result.action === "ACCEPT" ? "accepted" : "change_requested",
    });
  })
);

app.get(
  "/api/appointments/:id/manage",
  enforcePublicRouteRateLimit("appointment-manage-view", 60),
  asyncRoute(async (req, res) => {
    const appointment = await getManagedAppointment({ appointmentId: req.params.id, token: req.query.token });
    sendAppointmentManagePage(res, { appointment });
  })
);

app.post(
  "/api/appointments/:id/manage",
  express.urlencoded({ extended: false, limit: "8kb" }),
  enforcePublicRouteRateLimit("appointment-manage-submit", 20),
  asyncRoute(async (req, res) => {
    const result = await manageCustomerAppointment({
      appointmentId: req.params.id,
      token: req.body?.token,
      action: req.body?.action,
      requestedStart: req.body?.requestedStart,
      customerNote: req.body?.customerNote,
      publicBaseUrl: getPublicBaseUrl(req),
    });
    sendAppointmentManagePage(res, {
      appointment: result.appointment,
      state: result.action === "CANCEL" ? "cancelled" : "rescheduled",
    });
  })
);

app.get(
  "/api/appointments/:id/calendar",
  asyncRoute(async (req, res) => {
    const { appointment, calendar } = await getCalendarInvite({
      appointmentId: req.params.id,
      token: req.query.token,
    });
    const filename = `${String(appointment.business?.name || "appointment").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "appointment"}-confirmed.ics`;
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.send(calendar);
  })
);

app.post(
  "/api/appointments/request",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const businessId = Number(req.body?.businessId || 1);
    const ownerContact = await getAppointmentOwnerContact(businessId);
    const result = await createBooking({
      ...(req.body || {}),
      businessId,
      ...ownerContact,
      publicBaseUrl: getPublicBaseUrl(req),
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  })
);

app.post(
  "/api/business/enrich",
  enforcePublicRouteRateLimit("business-enrich", BUSINESS_ENRICH_IP_MAX_REQUESTS),
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const website = normalizeWebsiteUrl(body.website);

    if (!website) {
      return res.json({
        ok: true,
        enrichment: {
          website: "",
          phone: "",
          ownerPhone: "",
          email: "",
          ownerEmail: "",
          address: "",
          hours: "",
          services: "",
          ownerName: "",
          sourceUrls: [],
        },
      });
    }

    try {
      const enrichment = await enrichBusinessFromWebsite({ website });
      res.json({
        ok: true,
        enrichment: {
          website,
          phone: enrichment.phones[0] || "",
          ownerPhone: enrichment.phones[0] || "",
          email: enrichment.emails[0] || "",
          ownerEmail: enrichment.emails[0] || "",
          address: enrichment.address || "",
          hours: enrichment.hours || "",
          services: enrichment.services || enrichment.description || "",
          ownerName: enrichment.ownerName || "",
          sourceUrls: enrichment.sourceUrls || [],
        },
      });
    } catch (error) {
      res.json({
        ok: true,
        enrichment: {
          website,
          phone: "",
          ownerPhone: "",
          email: "",
          ownerEmail: "",
          address: "",
          hours: "",
          services: "",
          ownerName: "",
          sourceUrls: [],
        },
        warning: error?.message || "Website enrichment failed.",
      });
    }
  })
);

app.post(
  "/api/assistant",
  enforceAssistantRateLimit,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const message = typeof body.message === "string" ? body.message.trim() : "";

    if (!message) {
      return res.status(400).json({ error: "message is required" });
    }

    if (message.length > ASSISTANT_MAX_CHARS) {
      return res.status(400).json({
        error: `message is too long (max ${ASSISTANT_MAX_CHARS} characters)`,
      });
    }

    const reply = await getOpenAiAssistantReply(message);
    res.json({ reply });
  })
);

app.post(
  "/api/assistant/transcribe",
  enforceAssistantRateLimit,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const detailed = Boolean(body.detailed);
    const transcriptResult = await getOpenAiTranscription({
      audioBase64: body.audioBase64,
      mimeType: body.mimeType,
      detailed,
    });
    if (detailed) {
      return res.json({
        transcript: transcriptResult?.text || "",
        segments: transcriptResult?.segments || [],
      });
    }
    res.json({ transcript: transcriptResult });
  })
);

app.post(
  "/api/leads/create",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const lead = await createLead(req.body || {});
    res.status(201).json({ ok: true, leadId: lead.id, lead });
  })
);

app.get(
  "/api/leads/acknowledge",
  enforcePublicRouteRateLimit("lead-ack-view", 60),
  asyncRoute(async (req, res) => {
    const token = String(req.query.token || "").trim();
    const result = await acknowledgeLeadByTokenPreview(token);
    sendAcknowledgementPage(res, { token, state: result.state, statusCode: result.statusCode });
  })
);

app.post(
  "/api/leads/acknowledge",
  express.urlencoded({ extended: false, limit: "8kb" }),
  enforcePublicRouteRateLimit("lead-ack-submit", 20),
  asyncRoute(async (req, res) => {
    const token = String((req.body || {}).token || "").trim();
    const result = await acknowledgeLeadByToken({ token, ip: getClientIp(req) });
    const state = result.ok ? (result.alreadyAcknowledged ? "already" : "success") : (result.code === "EXPIRED" ? "expired" : "invalid");
    sendAcknowledgementPage(res, { state, statusCode: result.ok ? 200 : result.statusCode || 400 });
  })
);

async function acknowledgeLeadByTokenPreview(token) {
  const key = parseAcknowledgementToken(token);
  if (!key) return { state: "invalid", statusCode: 400 };
  const handoff = await prisma.leadHandoff.findUnique({ where: { acknowledgementKey: key } });
  if (!handoff) return { state: "invalid", statusCode: 404 };
  if (handoff.acknowledgedAt) return { state: "already", statusCode: 200 };
  if (handoff.acknowledgementExpiresAt.getTime() < Date.now()) return { state: "expired", statusCode: 410 };
  return { state: "confirm", statusCode: 200 };
}

app.post(
  "/api/calls/log",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const call = await logCall(req.body || {});
    res.status(201).json({ ok: true, callId: call.id, call });
  })
);

app.get(
  "/api/faqs/search",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const q = String(req.query.q || "");
    if (!q.trim()) {
      return res.status(400).json({ error: "q is required" });
    }
    const results = await searchFaq({
      q,
      businessId: parsePositiveInt(req.query.businessId, 1),
      limit: parsePositiveInt(req.query.limit, 10),
    });
    res.json({ ok: true, count: results.length, results });
  })
);

app.post(
  "/api/notify/owner-sms",
  requireIntegrationKey,
  asyncRoute(async (_req, res) => {
    res.status(410).json({
      error: "Direct backend owner SMS is disabled. The existing Vapi tool remains the sender; report its result to the integration endpoint.",
      replacement: "/api/integrations/vapi/owner-sms-results",
    });
  })
);

app.post(
  "/api/integrations/vapi/owner-sms-results",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const payload = req.body || {};
    const sourceEventId = String(payload.eventId || payload.idempotencyKey || "").trim().slice(0, 180);
    if (!sourceEventId) return res.status(400).json({ error: "eventId or idempotencyKey is required" });
    const routing = await resolveLegacyOwnerSmsBusinessRoute(payload, {
      prismaClient: prisma,
      resolveMappedBusinessId: resolveBusinessIdForVapiCall,
    });
    const existing = await prisma.leadHandoff.findUnique({ where: { sourceEventId } });
    if (existing) {
      if (Number(existing.businessId) !== routing.businessId) {
        const error = new Error("The existing handoff belongs to a different business route.");
        error.statusCode = 409;
        error.code = "VAPI_BUSINESS_ROUTE_CONFLICT";
        throw error;
      }
      return res.json({ ok: true, duplicate: true, handoffId: existing.id, status: existing.status });
    }

    const leadPayload = payload.lead && typeof payload.lead === "object" ? payload.lead : payload;
    const callbackNumber = leadPayload.callbackNumber || leadPayload.rawPhoneNumber || leadPayload.phone;
    const lead = await createLead({
      businessId: routing.businessId,
      name: leadPayload.name || leadPayload.callerName || "Unknown caller",
      callerPhone: callbackNumber,
      callbackNumber,
      summary: leadPayload.summary || leadPayload.jobDetails || leadPayload.message || "New service request",
      intent: leadPayload.intent || "QUOTE",
      urgency: leadPayload.urgency || "MEDIUM",
    });
    const result = await recordExternalOwnerSmsResult({
      lead,
      businessId: routing.businessId,
      callId: payload.callId || lead.callId || null,
      sourceEventId,
      payload,
    });
    res.status(201).json({ ok: true, leadId: lead.id, ...result });
  })
);

app.post(
  "/api/integrations/vapi/lead-handoffs/events",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const result = await applyProviderEvent(req.body || {});
    res.status(result.duplicate ? 200 : 201).json({ ok: true, ...result });
  })
);

require('./controlledVoiceRoutes').registerControlledVoice({app, authenticate:requireVapiWebhookKey, prisma,
  readContext:createAutomaticNotificationContextReader({prisma,readGate:readTrialGateConfiguration,listSignups:listSignupDashboardRecords,resolveBusinessId:resolveBusinessIdForVapiCall,includeControlled:true}),
  suppressionChecker:phone=>isSmsSuppressed(phone)});

app.post(
  "/api/webhooks/voice",
  requireVapiWebhookKey,
  asyncRoute(async (req, res) => {
    const payload = req.body || {};
    const vapiMessage = payload.message && typeof payload.message === "object" ? payload.message : null;
    const vapiMessageType = String(vapiMessage?.type || "").toLowerCase();
    testonePermissionHistory.observe({authenticated:req.vapiWebhookAuthenticated===true,message:vapiMessage});
    require('./testoneTimingHistory').timingHistory.observe({authenticated:req.vapiWebhookAuthenticated===true,message:vapiMessage});
    signupPermissionHistory.observe({authenticated:req.vapiWebhookAuthenticated===true,message:vapiMessage});
    if (['conversation-update','transcript','transcript[transcriptType="final"]','assistant.speechStarted','speech-update','user-interrupted','provider.failed'].includes(vapiMessage?.type)) {
      await require('./controlledCallRuntime').observe({prisma, authenticated:req.vapiWebhookAuthenticated===true,message:vapiMessage,
        readContext:createAutomaticNotificationContextReader({prisma,readGate:readTrialGateConfiguration,listSignups:listSignupDashboardRecords,resolveBusinessId:resolveBusinessIdForVapiCall,includeControlled:true})})
        .catch(error=>console.warn('[voice:controlled-evidence]',JSON.stringify({code:error.code||'CONTROLLED_EVIDENCE_UNAVAILABLE'})));
    }
    // Informational events contain no action request. Acknowledge them before
    // legacy business lookup; otherwise every speech update becomes a 422.
    if (["assistant.started", "assistant.speechstarted", "conversation-update", "speech-update", "transcript", 'transcript[transcripttype="final"]', "model-output", "user-interrupted", "provider.failed"].includes(vapiMessageType)) {
      return res.json({ ok: true, eventType: vapiMessageType, informational: true });
    }
    if (vapiMessageType === "assistant-request") {
      const call = vapiMessage?.call && typeof vapiMessage.call === "object" ? vapiMessage.call : {};
      const callId = String(call.id || call.callId || "").slice(0, 120);
      // Automatic forwarding-test calls are disabled. Do not spend two DB
      // lookups checking obsolete verification attempts before every real call.
      const response = await runAssistantRequest({
        resolve: (guard) => {
          res.once("close", () => { if (!res.writableFinished) guard.expire(); });
          res.once("finish", () => console.info("[voice:assistant-response]", JSON.stringify({
            callId, businessId: guard.businessId || null, status: res.statusCode,
            elapsedMs: guard.elapsedMs(), stages: guard.stages,
            outcome: guard.responseOutcome || "unknown",
          })));
          return handleTrialAssistantRequest(vapiMessage, guard, req.vapiWebhookAuthenticated === true);
        },
        onFailure: (error, guard) => {
          console.warn("[voice:assistant-failure]", JSON.stringify({ callId, code: error.code || "UNKNOWN", elapsedMs: guard.elapsedMs(), stages: guard.stages,
            ...(error.reservationDiagnostic ? { reservation: error.reservationDiagnostic } : {}) }));
          const voiceError = /^VOICE_/.test(error.code || "") ? error : Object.assign(new Error("Assistant selection failed during a protected setup stage."), {
            code: "VOICE_ASSISTANT_SELECTION_FAILED", provider: "Vapi", providerSignal: error.code || "UNKNOWN",
          });
          return safelyNotifyRuntimeFailure(voiceError, {
          area: "AI call setup", provider: "Vapi", route: "/api/webhooks/voice", method: "POST",
          whatFailed: "The AI receptionist could not be selected in time for this call",
          businessName: guard.businessName || "", severity: "critical",
          reasonCode: "VOICE_ASSISTANT_SELECTION_FAILED", dedupeFingerprint: `${callId}:assistant-selection`,
          snapshot: { "Call ID": callId, "Business ID": guard.businessId || "unconfirmed", "Elapsed ms": guard.elapsedMs(), "Underlying code": error.code || "UNKNOWN" },
        }); },
      });
      if (res.destroyed) return;
      return res.json(response);
    }
    if (vapiMessageType === "end-of-call-report") {
      const reportCallId = String(vapiMessage?.call?.id || vapiMessage?.callId || vapiMessage?.id || "").trim();
      if (await isForwardingVerificationCall({ prismaClient: prisma, vapiCallId: reportCallId })) {
        return res.status(200).json({ ok: true, eventType: vapiMessageType, verificationCall: true, leadCreated: false });
      }
      const result = await ingestVapiEndOfCallReport(vapiMessage, req.vapiWebhookAuthenticated === true);
      return res.status(result.duplicate ? 200 : 201).json({
        ok: true,
        eventType: vapiMessageType,
        ...result,
      });
    }
    if (vapiMessageType === "status-update" || vapiMessageType === "hang") {
      const call = vapiMessage.call && typeof vapiMessage.call === "object" ? vapiMessage.call : {};
      const lifecycleStatus = String(vapiMessage.status || call.status || vapiMessage.endedReason || "").toLowerCase();
      const terminal = vapiMessageType === "hang" || /ended|complete|failed|hang|customer-ended|assistant-ended/.test(lifecycleStatus);
      console.info("[vapi:lifecycle]", {
        eventType: vapiMessageType,
        callId: String(call.id || vapiMessage.callId || "").slice(0, 120),
        status: lifecycleStatus.slice(0, 80),
        terminal,
        receivedAt: new Date().toISOString(),
      });
      if (terminal && (call.id || vapiMessage.callId)) {
        const result = await ingestVapiEndOfCallReport(vapiMessage, req.vapiWebhookAuthenticated === true);
        return res.status(result.duplicate ? 200 : 201).json({ ok: true, eventType: vapiMessageType, terminal: true, ...result });
      }
      return res.json({ ok: true, eventType: vapiMessageType, terminal: false });
    }
    if (vapiMessageType === "tool-calls") {
      const auditReceivedAt=Date.now();
      let auditContext=null,auditFailure=null;
      const readAuditContext=async call=>{auditContext=await createAutomaticNotificationContextReader({prisma,readGate:readTrialGateConfiguration,listSignups:listSignupDashboardRecords,resolveBusinessId:resolveBusinessIdForVapiCall})(call);return auditContext;};
      const calls = Array.isArray(vapiMessage.toolCallList) ? vapiMessage.toolCallList : [];
      const signupToolRequestedThisBatch = calls.some((rawToolCall) => {
        const candidate = normalizeVapiToolCall(rawToolCall);
        return isVapiVoiceSignupTool(String(candidate.name || "").toLowerCase());
      });
      const results = [];
      try {
      for (const rawToolCall of calls) {
        const toolCall = normalizeVapiToolCall(rawToolCall);
        const toolName = String(toolCall.name || "").toLowerCase();
        const parameters = toolCall.parameters;
        const admission = validateVapiToolArguments(rawToolCall);
        if (!admission.ok) {
          // No execution ID is consumed and no provider work has started.
          // This describes this invocation only, not any earlier attempt. A
          // corrected request can still use the ID; completed/uncertain claims
          // continue through the existing non-replaying durable workflow.
          results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify(admission) });
          continue;
        }
        if (toolName === STAGING_INTAKE_TOOL) {
          const routedBusinessId = await resolveBusinessIdForVapiCall(vapiMessage.call || {});
          const result = await handleStagingIntakeTool({ prisma, authenticated: req.vapiWebhookAuthenticated === true,
            businessId: routedBusinessId, call: vapiMessage.call || {}, toolCall });
          results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify({ ok: true, ...result }) });
        } else if (toolName === testoneRequestRecord.TOOL) {
          const result = await testoneRequestRecord.execute({prisma,authenticated:req.vapiWebhookAuthenticated===true,message:vapiMessage,toolCall,
            readContext:readAuditContext,env:process.env});
          results.push({name:toolCall.name,toolCallId:toolCall.id,result:JSON.stringify(result)});
        } else if (AUTOMATIC_SUMMARY_TOOL.test(toolName)) {
          // Normal automatic-confirmation path. It is inert unless explicitly
          // enabled; it never falls through to legacy lead/provider execution.
          const waiting = new AbortController();
          const cancelWait = () => { if (!res.writableFinished) waiting.abort(); };
          res.once('close',cancelWait);
          let result;
          try { result = await executeAutomaticCallNotifications({ prisma,signal:waiting.signal,
            authenticated: req.vapiWebhookAuthenticated === true, message: vapiMessage, toolCall,
            readContext: readAuditContext,
            suppressionChecker: phone => isSmsSuppressed(phone), env: process.env,
            onConfirmationCheck: record => console.info('[voice:confirmation-check]',JSON.stringify(record)) });
          } finally { res.removeListener('close',cancelWait); }
          const alert = automaticNotificationAlert(result, vapiMessage.call?.id);
          console.info('[sms:outcome]', JSON.stringify(alert));
          result.outcomeAlert = alert;
          if (result.complete === false && result.actionAttempted === false && result.needsClarification === true) {
            result.receptionistGuidance ||= "This attempt submitted nothing. Do not claim the request was saved or passed on. Never promise a callback. Respect refusal. Only if clarification is allowed and has not already been tried, clarify once and request fresh permission. If still blocked, say 'I could not submit this request. Please contact the business directly.' Then close without retrying.";
          }
          results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify(result) });
        } else if (isVapiNotificationTool(toolName)) {
          const routedBusinessId = await resolveBusinessIdForVapiCall(vapiMessage.call || vapiMessage);
          const claim = await claimVapiToolExecution({
            prisma,
            toolCall,
            businessId: routedBusinessId,
            call: vapiMessage.call || vapiMessage,
          });
          if (!claim.claimed) {
            results.push({
              name: toolCall.name,
              toolCallId: toolCall.id,
              result: JSON.stringify({
                ok: claim.execution.status === "COMPLETED",
                duplicate: true,
                status: claim.execution.status,
                ...(claim.execution.result && typeof claim.execution.result === "object" ? claim.execution.result : {}),
              }),
            });
            continue;
          }
          try {
            const lead = await createLead(buildTrustedVapiLeadInput(parameters, routedBusinessId));
            const handoff = await createAndDispatchLeadHandoff({
              lead,
              businessId: routedBusinessId,
              sourceEventId: `vapi-tool:${claim.identity.idempotencyKey}`,
              message: parameters.message || "",
            });
            const executionResult = { ok: handoff.accepted === true, leadId: lead.id, handoffId: handoff.handoffId, status: handoff.status,
              executionState: handoff.outcomeUncertain ? "uncertain" : handoff.accepted === true ? "accepted" : "not_accepted",
              requiresInspection: handoff.requiresInspection === true };
            await completeVapiToolExecution({ prisma, id: claim.execution.id, result: executionResult });
            results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify(executionResult) });
          } catch (error) {
            await failVapiToolExecution({ prisma, id: claim.execution.id, error }).catch(() => {});
            throw error;
          }
        } else if (isVapiDemoFollowupTool(toolName)) {
          const routedBusinessId = getVapiVoiceSignupExecutionBusinessId(vapiMessage.call || vapiMessage);
          const claim = await claimVapiToolExecution({ prisma, toolCall, businessId: routedBusinessId, call: vapiMessage.call || vapiMessage });
          if (!claim.claimed) {
            results.push({
              name: toolCall.name,
              toolCallId: toolCall.id,
              result: JSON.stringify({ ok: claim.execution.status === "COMPLETED", duplicate: true, status: claim.execution.status, ...(claim.execution.result || {}) }),
            });
            continue;
          }
          try {
            const signupAlreadyCompleted = signupToolRequestedThisBatch || await hasCompletedSignupForCall({
              prisma,
              callExternalId: claim.identity.callExternalId,
            });
            if (signupAlreadyCompleted) {
              const executionResult = signupOnlyMessageResult();
              await completeVapiToolExecution({ prisma, id: claim.execution.id, result: executionResult });
              results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify(executionResult) });
              continue;
            }
            const executionResult = await executeVapiDemoFollowup({
              parameters,
              callExternalId: claim.identity.callExternalId,
              prisma,
              sendSms: sendSmsViaTwilio,
              env: getVapiVoiceSignupSmsEnvironment(),
            });
            await completeVapiToolExecution({ prisma, id: claim.execution.id, result: executionResult });
            results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify(executionResult) });
          } catch (error) {
            await failVapiToolExecution({ prisma, id: claim.execution.id, error }).catch(() => {});
            throw error;
          }
        } else if (isVapiVoiceSignupTool(toolName)) {
          const routedBusinessId = getVapiVoiceSignupExecutionBusinessId(vapiMessage.call || vapiMessage);
          const claim = await claimVapiToolExecution({
            prisma,
            toolCall,
            businessId: routedBusinessId,
            call: vapiMessage.call || vapiMessage,
          });
          if (!claim.claimed) {
            results.push({
              name: toolCall.name,
              toolCallId: toolCall.id,
              result: JSON.stringify({
                ok: claim.execution.status === "COMPLETED",
                duplicate: true,
                status: claim.execution.status,
                ...(claim.execution.result && typeof claim.execution.result === "object" ? claim.execution.result : {}),
              }),
            });
            continue;
          }
          try {
            const executionResult = await beginVoiceSignupVerification({
              req,
              parameters,
              call: vapiMessage.call || vapiMessage,
            });
            await completeVapiToolExecution({ prisma, id: claim.execution.id, result: executionResult });
            results.push({
              name: toolCall.name,
              toolCallId: toolCall.id,
              result: JSON.stringify(executionResult),
            });
          } catch (error) {
            await failVapiToolExecution({ prisma, id: claim.execution.id, error }).catch(() => {});
            throw error;
          }
        } else if (["request_appointment", "create_appointment_request"].includes(toolName)) {
          const routedBusinessId = await resolveBusinessIdForVapiCall(vapiMessage.call || vapiMessage);
          const claim = await claimVapiToolExecution({ prisma, toolCall, businessId: routedBusinessId, call: vapiMessage.call || vapiMessage });
          if (!claim.claimed) {
            results.push({
              name: toolCall.name,
              toolCallId: toolCall.id,
              result: JSON.stringify({ ok: claim.execution.status === "COMPLETED", duplicate: true, status: claim.execution.status, ...(claim.execution.result || {}) }),
            });
            continue;
          }
          try {
            const ownerContact = await getAppointmentOwnerContact(routedBusinessId);
            const booking = await createBooking({
              ...parameters,
              businessId: routedBusinessId,
              ...ownerContact,
              sourceEventId: `vapi-appointment:${claim.identity.idempotencyKey}`,
              publicBaseUrl: getPublicBaseUrl(req),
            });
            const executionResult = buildVapiAppointmentExecutionResult(booking);
            await completeVapiToolExecution({ prisma, id: claim.execution.id, result: executionResult });
            results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify(executionResult) });
          } catch (error) {
            await failVapiToolExecution({ prisma, id: claim.execution.id, error }).catch(() => {});
            throw error;
          }
        } else {
          results.push({ name: toolCall.name, toolCallId: toolCall.id, result: JSON.stringify({ ok: false, error: `Unsupported tool '${toolCall.name}'.` }) });
        }
      }
      }catch(error){auditFailure={code:/^[A-Za-z0-9_:-]{1,80}$/.test(error.code||'')?error.code:'TOOL_HANDLER_FAILED',outcome:'unknown'};throw error;}
      finally {
      // Passive evidence follows execution, outside intake/dispatch locks. An
      // unavailable audit never changes a tool result or authorizes a retry.
      try {
        // Wire-format refusals must remain ahead of tenant routing. Such
        // requests have no proven capture scope; end reports flag that gap.
        if(auditContext||calls.some(raw=>validateVapiToolArguments(raw).ok)){
        const businessId=auditContext?.businessId||await resolveBusinessIdForVapiCall(vapiMessage.call||{});
        const audit=await postCallIntakeReport.captureExchange({prisma,authenticated:req.vapiWebhookAuthenticated===true,message:vapiMessage,results,businessId,context:auditContext,receivedAt:auditReceivedAt,failure:auditFailure});
        if(audit.state!=='captured')console.warn('[call:audit]',JSON.stringify({state:audit.state,businessId}));
        }
      }catch{console.warn('[call:audit]',JSON.stringify({state:'unavailable'}));}
      }
      return res.json({ results });
    }
    const eventType = String(payload.eventType || payload.type || "unknown").toLowerCase();
    const toolResults = [];
    const routedBusinessId = await resolveBusinessIdForVapiCall(payload.call || payload);

    if (eventType === "call.started") {
      toolResults.push({ tool: "logCall", result: await logCall({ status: "STARTED", ...payload }) });
    } else if (eventType === "call.completed") {
      toolResults.push({ tool: "logCall", result: await logCall({ status: payload.status || "COMPLETED", ...payload }) });
      if (payload.lead) {
        const sourceEventId = payload.eventId || payload.id || null;
        const existingHandoff = sourceEventId ? await prisma.leadHandoff.findUnique({ where: { sourceEventId: String(sourceEventId).slice(0, 180) } }) : null;
        if (existingHandoff) return res.json({ ok: true, eventType, duplicate: true, handoffId: existingHandoff.id, toolResults });
        const lead = await createLead({ ...payload.lead, businessId: routedBusinessId });
        toolResults.push({ tool: "createLead", result: lead });
        if (payload.notifyOwner !== false) {
          toolResults.push({
            tool: "sendOwnerViaVapi",
            result: await createAndDispatchLeadHandoff({ lead, businessId: routedBusinessId, callId: lead.callId || null, sourceEventId, message: payload.smsMessage || "" }),
          });
        }
      }
    } else if (eventType === "faq.lookup") {
      toolResults.push({
        tool: "searchFaq",
        result: await searchFaq({ q: payload.q || payload.query || "", businessId: routedBusinessId, limit: payload.limit || 5 }),
      });
    } else if (eventType === "lead.capture") {
      const sourceEventId = payload.eventId || payload.id || null;
      const existingHandoff = sourceEventId ? await prisma.leadHandoff.findUnique({ where: { sourceEventId: String(sourceEventId).slice(0, 180) } }) : null;
      if (existingHandoff) return res.json({ ok: true, eventType, duplicate: true, handoffId: existingHandoff.id, toolResults });
      const lead = await createLead({ ...payload, businessId: routedBusinessId });
      toolResults.push({ tool: "createLead", result: lead });
      if (payload.notifyOwner !== false) {
        toolResults.push({
          tool: "sendOwnerViaVapi",
          result: await createAndDispatchLeadHandoff({
            lead,
            businessId: routedBusinessId,
            callId: lead.callId || null,
            sourceEventId,
            message: payload.smsMessage || "",
          }),
        });
      }
    } else if (eventType === "booking.request") {
      const businessId = routedBusinessId;
      const ownerContact = await getAppointmentOwnerContact(businessId);
      toolResults.push({
        tool: "createBooking",
        result: await createBooking({ ...payload, businessId, ...ownerContact, publicBaseUrl: getPublicBaseUrl(req) }),
      });
    } else if (eventType === "human.escalation") {
      toolResults.push({ tool: "escalateToHuman", result: await escalateToHuman(payload) });
    } else {
      toolResults.push({
        tool: "noop",
        result: { ok: true, stub: true, note: `No router action for eventType '${eventType}' yet.` },
      });
    }

    res.json({ ok: true, eventType, toolResults });
  })
);

app.post(
  "/api/integrations/provisioning/audit-latest-call",
  requireProvisioningKey,
  asyncRoute(async (req, res) => {
    const ownerEmail = String(req.headers["x-signup-owner-email"] || req.body?.ownerEmail || "").trim().toLowerCase();
    if (!ownerEmail || !isValidEmailAddress(ownerEmail)) {
      return res.status(400).json({ error: "A valid ownerEmail is required." });
    }
    const signup = listSignupDashboardRecords().find((record) => String(record.ownerEmail || "").trim().toLowerCase() === ownerEmail);
    if (!signup) return res.status(404).json({ error: "Signup record not found." });

    const businessName = String(signup.businessName || "").trim();
    const businessPhone = normalizePhoneForMatch(signup.businessPhone || "");
    const lookup = [
      businessName ? { name: { equals: businessName, mode: "insensitive" } } : undefined,
      businessPhone ? { phone: businessPhone } : undefined,
    ].filter(Boolean);
    const business = lookup.length ? await prisma.business.findFirst({ where: { OR: lookup } }) : null;
    const latestCall = business
      ? await prisma.call.findFirst({ where: { businessId: business.id }, include: { caller: true }, orderBy: { startedAt: "desc" } })
      : null;

    let matchingMessages = [];
    let twilioMessageAudit = { ownerNumberLast4: "", aiNumberLast4: "", recentToOwnerCount: 0, recentFromAiCount: 0, recentToOwner: [] };
    if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && latestCall) {
      const url = new URL(`${TWILIO_API_BASE_URL}/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/Messages.json`);
      url.searchParams.set("PageSize", "100");
      const response = await fetch(url, {
        headers: { Authorization: getTwilioAuthHeader(), Accept: "application/json" },
      });
      const data = parseJsonObject(await response.text());
      if (!response.ok) {
        throw createProviderHttpError({ provider: "Twilio", operation: "message audit", status: response.status, data, fallbackCode: "TWILIO_MESSAGE_AUDIT_FAILED" });
      }
      const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber);
      const ownerNumber = normalizePhoneForMatch(signup.ownerPhone || signup.businessPhone);
      const startedAtMs = new Date(latestCall.startedAt || 0).getTime();
      const recentMessages = (data.messages || []).filter((message) => {
        const sentAtMs = new Date(message.date_sent || message.date_created || 0).getTime();
        return sentAtMs >= startedAtMs - 5 * 60 * 1000;
      });
      matchingMessages = recentMessages
        .filter((message) => {
          const from = normalizePhoneForMatch(message.from);
          const to = normalizePhoneForMatch(message.to);
          const matchesNumbers = [from, to].includes(aiNumber) && [from, to].includes(ownerNumber);
          return matchesNumbers;
        })
        .map((message) => ({
          sid: String(message.sid || "").trim(),
          status: String(message.status || "").trim(),
          direction: String(message.direction || "").trim(),
          sentAt: message.date_sent || message.date_created || null,
          errorCode: message.error_code || null,
          bodyLength: String(message.body || "").length,
        }));
      const recentToOwner = recentMessages.filter((message) => normalizePhoneForMatch(message.to) === ownerNumber);
      twilioMessageAudit = {
        ownerNumberLast4: ownerNumber.slice(-4),
        aiNumberLast4: aiNumber.slice(-4),
        recentToOwnerCount: recentToOwner.length,
        recentFromAiCount: recentMessages.filter((message) => normalizePhoneForMatch(message.from) === aiNumber).length,
        recentToOwner: recentToOwner.map((message) => ({
          sidSet: Boolean(String(message.sid || "").trim()),
          fromLast4: normalizePhoneForMatch(message.from).slice(-4),
          status: String(message.status || "").trim(),
          errorCode: message.error_code || null,
          sentAt: message.date_sent || message.date_created || null,
        })),
      };
    }

    let toolAudit = { assistantIdSet: false, attachedToolCount: 0, tools: [], routingHealth: { status: "unknown", issues: ["assistant_not_audited"] } };
    let vapiCallAudit = { available: false, endedReason: "", toolCallCount: 0, toolNames: [], toolResults: [] };
    let notificationHealth = { status: "unknown", code: "NO_VAPI_CALL_AUDITED", summary: "No Vapi call was available for notification reconciliation." };
    if (signup.twilioPhoneNumber) {
      const [vapiNumbers, assistants, tools] = await Promise.all([
        fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]),
        fetchVapiCollection("assistant", ["assistants", "agents"]),
        fetchVapiCollection("tool", ["tools"]),
      ]);
      const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber);
      const vapiNumber = vapiNumbers.find((record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === aiNumber);
      const assistantId = getVapiAssistantId(vapiNumber);
      const assistantSummary = assistants.find((record) => String(record?.id || "").trim() === assistantId);
      const assistant = assistantId
        ? await requestVapiResource(`assistant/${encodeURIComponent(assistantId)}`).catch(() => assistantSummary)
        : assistantSummary;
      const toolIds = Array.isArray(assistant?.model?.toolIds) ? assistant.model.toolIds.map((id) => String(id || "").trim()).filter(Boolean) : [];
      const auditedTools = toolIds.map((toolId) => {
        const tool = tools.find((record) => String(record?.id || "").trim() === toolId) || {};
        const code = String(tool.code || "");
        const toolName = getVapiNestedString(tool, ["function.name", "name"]) || "unknown";
        const isLegacySmsTool = ["send_customer_sms_dynamic", "send_owner_sms_dynamic"].includes(toolName);
        const isIsolatedSmsTool = isManagedIsolatedTool(tool);
        const isolatedConfiguration = isIsolatedSmsTool
          ? inspectIsolatedConfiguration({ assistant, tool, aiNumber, ownerNumber: signup.ownerPhone || signup.businessPhone })
          : null;
        return {
          id: toolId,
          name: toolName,
          type: getVapiNestedString(tool, ["type", "function.type"]) || "unknown",
          serverUrlConfigured: Boolean(getVapiNestedString(tool, ["server.url", "function.server.url", "url"])),
          codeConfigured: Boolean(code.trim()),
          legacySharedSmsTool: isLegacySmsTool,
          isolatedSmsTool: isIsolatedSmsTool,
          isolatedConfiguration,
          twilioEnvironmentReferences: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "DEFAULT_FROM_NUMBER", "DEFAULT_OWNER_TO_NUMBER", "CALLER_NUMBER", "CALL_ID"]
            .filter((name) => code.includes(`env.${name}`)),
          environmentVariables: summarizeVapiToolEnvironmentVariables(tool),
          matchesBackendEnvironment: (isLegacySmsTool || isIsolatedSmsTool)
            ? {
                twilioAccountSid: getVapiToolEnvironmentVariableValue(tool, "TWILIO_ACCOUNT_SID") === TWILIO_ACCOUNT_SID,
                twilioAuthToken: getVapiToolEnvironmentVariableValue(tool, "TWILIO_AUTH_TOKEN") === TWILIO_AUTH_TOKEN,
                defaultFromNumber:
                  normalizePhoneForMatch(getVapiToolEnvironmentVariableValue(tool, "DEFAULT_FROM_NUMBER")) ===
                  normalizePhoneForMatch(signup.twilioPhoneNumber),
                defaultOwnerNumber:
                  normalizePhoneForMatch(getVapiToolEnvironmentVariableValue(tool, "DEFAULT_OWNER_TO_NUMBER")) ===
                  normalizePhoneForMatch(signup.ownerPhone || signup.businessPhone),
              }
            : null,
          configurationKeys: Object.keys(tool).filter((key) => !["code", "function"].includes(key)).sort(),
        };
      });
      const isolatedTools = auditedTools.filter((tool) => tool.isolatedSmsTool);
      const routingIssues = [
        ...(!assistantId ? ["assistant_missing"] : []),
        ...(auditedTools.some((tool) => tool.legacySharedSmsTool) ? ["legacy_shared_sms_tool_attached"] : []),
        ...(isolatedTools.length === 0 ? ["isolated_sms_tool_missing"] : []),
        ...(isolatedTools.length > 1 ? ["multiple_isolated_sms_tools_attached"] : []),
        ...(isolatedTools.some((tool) => tool.isolatedConfiguration?.healthy !== true) ? ["isolated_sms_routing_mismatch"] : []),
      ];
      toolAudit = {
        assistantIdSet: Boolean(assistantId),
        attachedToolCount: toolIds.length,
        tools: auditedTools,
        routingHealth: {
          status: routingIssues.length ? "critical" : "healthy",
          issues: routingIssues,
        },
      };
    }

    if (latestCall?.externalProvider === "vapi" && latestCall.externalId) {
      const fullCall = await fetchVapiCallDetail(latestCall.externalId);
      const toolCalls = summarizeVapiToolCalls(fullCall);
      const toolResults = summarizeVapiToolResults(fullCall);
      vapiCallAudit = {
        available: true,
        endedReason: String(fullCall?.endedReason || "").trim(),
        toolCallCount: toolCalls.count,
        toolNames: toolCalls.toolNames,
        toolResults,
      };
      notificationHealth = summarizeCompositeNotificationHealth({
        toolResults,
        aiNumber: signup.twilioPhoneNumber,
        ownerNumber: signup.ownerPhone || signup.businessPhone,
        customerNumber: latestCall.caller?.phone,
      });
    }

    res.json({
      success: true,
      ok: true,
      businessId: business?.id || null,
      latestCall: latestCall
        ? {
            id: latestCall.id,
            status: latestCall.status,
            startedAt: latestCall.startedAt,
            durationSec: latestCall.durationSec,
            transcriptAvailable: Boolean(latestCall.transcript),
            recordingAvailable: Boolean(latestCall.recordingUrl),
            summaryAvailable: Boolean(latestCall.aiSummary),
            twilioCallSidSet: Boolean(latestCall.twilioCallSid),
            vapiCost: latestCall.vapiCost,
            totalInternalCost: latestCall.totalInternalCost,
          }
        : null,
      sms: {
        matchingCount: matchingMessages.length,
        messages: matchingMessages,
        audit: twilioMessageAudit,
      },
      toolAudit,
      vapiCallAudit,
      notificationHealth,
    });
  })
);

app.post(
  "/api/integrations/vapi/repair-sms-routing",
  requireProvisioningKey,
  asyncRoute(async (req, res) => {
    const ownerEmail = String(req.headers["x-signup-owner-email"] || req.body?.ownerEmail || "").trim().toLowerCase();
    if (!ownerEmail || !isValidEmailAddress(ownerEmail)) {
      return res.status(400).json({ error: "A valid ownerEmail is required." });
    }
    const signup = listSignupDashboardRecords().find(
      (record) => String(record.ownerEmail || "").trim().toLowerCase() === ownerEmail
    );
    if (!signup) return res.status(404).json({ error: "Signup record not found." });

    const aiNumber = normalizeVapiImportPhone(signup.twilioPhoneNumber);
    const ownerNumber = normalizeVapiImportPhone(signup.ownerPhone || signup.businessPhone);
    if (!aiNumber || !ownerNumber) {
      return res.status(409).json({ error: "The assigned AI number and owner notification number are required." });
    }

    const vapiNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
    const vapiNumber = vapiNumbers.find(
      (record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === normalizePhoneForMatch(aiNumber)
    );
    const assistantId = getVapiAssistantId(vapiNumber);
    if (!assistantId) {
      return res.status(404).json({ error: "The Vapi assistant assigned to this phone number was not found." });
    }

    const result = await provisionIsolatedSmsForAssistant({ assistantId, aiNumber, ownerNumber });
    upsertSignupDashboardRecord({
      ownerEmail,
      smsRoutingStatus: result.audit?.healthy ? "healthy" : "failed",
      smsRoutingToolId: result.toolId,
      smsRoutingToolName: result.toolName,
      smsRoutingVerifiedAt: result.audit?.healthy ? new Date().toISOString() : "",
      smsRoutingError: result.audit?.healthy ? "" : "Vapi read-back did not verify isolated routing.",
    });
    res.json({
      success: true,
      ok: true,
      assistantId: result.assistantId,
      toolId: result.toolId,
      toolName: result.toolName,
      created: result.created,
      reused: result.reused,
      updated: result.updated,
      aiNumberLast4: aiNumber.slice(-4),
      ownerNumberLast4: ownerNumber.slice(-4),
      isolatedRoutingConfigured: result.audit?.healthy === true,
      checks: result.audit?.checks || {},
    });
  })
);

/*
 * Legacy prompt-only routing was removed here. Phone numbers in a system prompt
 * are model instructions, not a security boundary, and caused a real owner SMS
 * to be sent to the wrong destination. The route now provisions one protected
 * tool per business through provisionIsolatedSmsForAssistant().
 */

app.post(
  "/api/integrations/vapi/sync-now",
  requireProvisioningKey,
  asyncRoute(async (req, res) => {
    const limit = Math.max(1, Math.min(VAPI_CALL_LIMIT, Number(req.body?.limit || 100) || 100));
    const ownerEmail = String(req.headers["x-signup-owner-email"] || req.body?.ownerEmail || "").trim().toLowerCase();
    let linkedBusinessId = null;

    if (ownerEmail && isValidEmailAddress(ownerEmail)) {
      const signup = listSignupDashboardRecords().find((record) => String(record.ownerEmail || "").trim().toLowerCase() === ownerEmail);
      if (signup?.twilioPhoneNumber) {
        const normalizedBusinessPhone = normalizePhoneForMatch(signup.businessPhone || signup.ownerPhone || signup.twilioPhoneNumber);
        const businessName = String(signup.businessName || signup.ownerName || "My AI PA Customer").trim();
        const lookup = [
          businessName ? { name: { equals: businessName, mode: "insensitive" } } : undefined,
          normalizedBusinessPhone ? { phone: normalizedBusinessPhone } : undefined,
        ].filter(Boolean);
        let business = lookup.length ? await prisma.business.findFirst({ where: { OR: lookup } }) : null;
        if (!business) {
          const businessData = { name: businessName, phone: normalizedBusinessPhone, timezone: "America/Toronto" };
          try {
            business = await prisma.business.create({ data: businessData });
          } catch (error) {
            if (error?.code !== "P2002") throw error;
            const current = await prisma.business.aggregate({ _max: { id: true } });
            business = await prisma.business.create({
              data: { id: Number(current?._max?.id || 0) + 1, ...businessData },
            });
            await prisma.$queryRaw`SELECT setval(pg_get_serial_sequence('"Business"', 'id'), COALESCE(MAX(id), 1), true) FROM "Business"`;
          }
        }
        linkedBusinessId = business.id;
        await prisma.settings.upsert({
          where: { businessId: business.id },
          update: { ownerPhone: String(signup.ownerPhone || signup.businessPhone || "").trim() },
          create: {
            businessId: business.id,
            ownerPhone: String(signup.ownerPhone || signup.businessPhone || "").trim(),
            answerAfterRings: 3,
            afterHoursMode: "AI_ALWAYS_ON",
          },
        });

        const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber);
        const vapiNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
        const vapiNumber = vapiNumbers.find((record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === aiNumber);
        const mappingValues = [
          { matchType: "phoneNumber", matchValue: aiNumber },
          { matchType: "phoneNumberId", matchValue: String(vapiNumber?.id || "").trim().toLowerCase() },
          { matchType: "assistantId", matchValue: getVapiAssistantId(vapiNumber).toLowerCase() },
        ].filter((mapping) => mapping.matchValue);
        for (const mapping of mappingValues) {
          await upsertOwnedProviderMapping({ prisma, businessId: business.id, ...mapping, label: businessName.slice(0, 120) });
        }
      }
    }

    const result = await syncVapiCalls({ limit });
    res.json({
      success: true,
      ok: true,
      fetched: result.fetched,
      detailsFetched: result.detailsFetched,
      synced: result.synced,
      detailErrorCount: result.detailErrors.length,
      linkedBusinessId,
    });
  })
);

app.post(
  "/api/integrations/provisioning/complete-existing",
  requireIntegrationKey,
  asyncRoute(async (req, res) => {
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const voiceUrl = normalizeTwilioProvisioningVoiceUrl(body.voiceUrl);
    const ownerEmail = String(req.headers["x-signup-owner-email"] || body.ownerEmail || "").trim();
    const assistantName = sanitizeVapiImportName(body.assistantName, "My AI PA Agent");

    const twilioNumbers = await fetchTwilioIncomingPhoneNumbers();
    const twilioNumber = twilioNumbers.find((record) => String(record?.voice_url || "").trim() === voiceUrl);
    const phoneNumber = normalizeVapiImportPhone(twilioNumber?.phone_number);
    if (!phoneNumber) {
      const err = new Error("No existing Twilio number is assigned to this Make voice webhook.");
      err.statusCode = 404;
      throw err;
    }

    const existingVapiNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
    const existingVapiNumber = existingVapiNumbers.find((record) => normalizeVapiImportPhone(getVapiPhoneNumber(record)) === phoneNumber);
    let result;
    let reused = false;
    if (existingVapiNumber) {
      result = summarizeVapiPhoneNumberImport(existingVapiNumber, phoneNumber);
      reused = true;
    } else {
      const assistants = await fetchVapiCollection("assistant", ["assistants", "agents"]);
      const assistant = assistants
        .filter((record) => getVapiAssistantName(record) === assistantName)
        .sort((left, right) => Date.parse(right?.createdAt || right?.created_at || 0) - Date.parse(left?.createdAt || left?.created_at || 0))[0];
      const assistantId = String(assistant?.id || "").trim();
      if (!assistantId) {
        const err = new Error(`No existing Vapi assistant named ${assistantName} was found.`);
        err.statusCode = 404;
        throw err;
      }
      result = await importTwilioPhoneNumberToVapi({ twilioPhoneNumber: phoneNumber, assistantId, name: `${assistantName} Number` });
    }

    const storedSignupForAgent = ownerEmail && isValidEmailAddress(ownerEmail)
      ? listSignupDashboardRecords().find((record) => String(record.ownerEmail || "").trim().toLowerCase() === ownerEmail.toLowerCase())
      : null;
    const deliveryAssistantId = result.assistantId || String(storedSignupForAgent?.vapiAssistantId || "").trim();
    if (ownerEmail && isValidEmailAddress(ownerEmail)) {
      upsertSignupDashboardRecord({
        ownerEmail,
        ownerPhone: body.ownerPhone || "",
        twilioPhoneNumber: result.number || phoneNumber,
        vapiPhoneNumberId: result.id,
        vapiAssistantId: deliveryAssistantId,
        makeStatus: 200,
        status: "setup_started",
      });
    }

    const smsRouting = await safelyProvisionIsolatedSmsForSignup({
      ownerEmail,
      assistantId: deliveryAssistantId,
      aiNumber: result.number || phoneNumber,
      ownerNumber: body.ownerPhone,
    });
    if (ownerEmail && isValidEmailAddress(ownerEmail)) {
      upsertSignupDashboardRecord({
        ownerEmail,
        smsRoutingStatus: smsRouting.healthy ? "healthy" : smsRouting.skipped ? "waiting" : "failed",
        smsRoutingReadinessDiagnostic: smsRouting.readinessDiagnostic || null,
        smsNotificationMode: smsRouting.notificationMode || 'draft_only',
        smsRoutingToolId: smsRouting.toolId || "",
        smsRoutingToolName: smsRouting.toolName || "",
        smsRoutingVerifiedAt: smsRouting.healthy ? new Date().toISOString() : "",
        smsRoutingError: smsRouting.skipped ? smsRouting.reason : smsRouting.healthy ? "" : smsRouting.error || "Vapi read-back did not verify isolated routing.",
      });
    }

    let agentDeliveryTest = { skipped: true, reason: "signup_identity_missing" };
    if (ownerEmail && isValidEmailAddress(ownerEmail)) {
      const signup = listSignupDashboardRecords().find((record) => (
        String(record.ownerEmail || "").trim().toLowerCase() === ownerEmail.toLowerCase()
      ));
      try {
        agentDeliveryTest = await testSignupAgentBeforeDelivery({
          signup,
          vapiPhone: {
            id: result.id,
            number: result.number || phoneNumber,
            assistantId: deliveryAssistantId,
          },
          smsRouting,
        });
      } catch (error) {
        safelyNotifyRuntimeFailure(error, {
          area: "legacy new agent delivery test",
          operation: "verify exact agent route and send owner/customer sample texts",
          whatFailed: "A newly built signup agent did not pass its mandatory automatic delivery test",
          impact: "The agent remains in testing and must not receive forwarded customer calls.",
          snapshot: {
            "AI number ending": String(result.number || phoneNumber || "").slice(-4),
            "Failure code": String(error?.code || "AGENT_TEST_FAILED").slice(0, 120),
          },
          lastCheckpoint: "The automatic delivery gate stopped before setup completion.",
          nextAction: "Verify the exact business, phone, assistant, dynamic trial route, and text delivery result before retrying.",
          dedupeFingerprint: `legacy-agent-delivery-test:${String(deliveryAssistantId || "unknown").slice(0, 80)}`,
        });
        throw error;
      }
    }

    res.status(reused ? 200 : 201).json({
      success: true,
      ok: true,
      reused,
      twilioPhoneNumber: result.number || phoneNumber,
      phoneNumberId: result.id,
      assistantId: deliveryAssistantId,
      smsRouting,
      agentDeliveryTest,
      deliveryReady: Boolean(agentDeliveryTest?.readiness?.passed),
    });
  })
);

// Dedicated synthetic diagnostic: shared authentication decisions, but no auth
// incident writer, customer context loader, purchase claim or provider callback.
require('./provisioningPreflightDiagnostic').registerRoutes({
  app,rateLimit,prisma,
  connectionConfigured:()=>Boolean(INTEGRATION_API_KEY||getMakeSignupWebhookConfig().apiKey||getMakeSignupWebhookToken()),
  connectionValid:hasValidProvisioningConnectionKey,
  getSigningSecret:getProvisioningSigningSecret,
  parseAuthorization:getProvisioningAuthorizationInput,
  getRelease:()=>process.env.RENDER_GIT_COMMIT||null,
});

app.post(
  "/api/integrations/twilio/purchase-number",
  requireProvisioningKey,
  requireProvisioningAuthorization,
  asyncRoute(async (req, res) => {
    let purchasePhase='context',purchasePayload;
    try {
    const input = { ...(req.query || {}), ...(req.body || {}) };
    const authorization = req.provisioningAuthorization;
    const trustedPayload = await loadTrustedProvisioningContext(req);
    purchasePayload=trustedPayload;
    purchasePhase='preference';
    provisioningRequestTrace.checkpoint(req,'preference_validation_started');
    const preferredAreaCode = String(trustedPayload.provisioning?.preferredAreaCode || "").trim();
    const preferredRegion = String(trustedPayload.provisioning?.preferredRegion || "ON").trim();
    if (String(input.areaCode || "").trim() !== preferredAreaCode || String(input.region || "").trim() !== preferredRegion) {
      const error = new Error("The requested Canadian inventory preference does not match the signed signup context.");
      error.statusCode = 409;
      error.code = "PROVISIONING_INVENTORY_CONTEXT_MISMATCH";
      throw error;
    }
    const friendlyName = buildProvisioningResourceName("twilio-number", authorization.idempotencyKey);
    provisioningRequestTrace.checkpoint(req, 'preferences_verified');
    provisioningRequestTrace.checkpoint(req,'preference_validation_completed');
    purchasePhase='claim';
    const result = await provisioningRequestTrace.step(req, 'provisioning_step', () => runProvisioningStep({
      prisma,
      kind: "twilio-number",
      trace:(name,detail)=>provisioningRequestTrace.databaseCheckpoint?.(req,name,detail),
      onFailure:error=>provisioningRequestTrace.failure(req,error),
      idempotencyKey: authorization.idempotencyKey,
      contextHash: authorization.contextHash,
      verifyCompleted: (result) => verifySavedProvisioningResources("twilio-number", result),
      reconcile: null,
      execute: () => { purchasePhase='purchase'; return provisioningRequestTrace.step(req, 'provider_dispatch', () => purchaseTwilioPhoneNumber({
        areaCode: preferredAreaCode,
        region: preferredRegion,
        allowedAreaCodes: trustedPayload.provisioning?.allowedAreaCodes,
        voiceUrl: input.voiceUrl,
        voiceMethod: input.voiceMethod,
        friendlyName,
      }, { onProgress: event => signupNumberSearchTracker.record(authorization.idempotencyKey, authorization.contextHash, event) }).catch(error => {
        try { signupNumberSearchTracker.record(authorization.idempotencyKey, authorization.contextHash, { phase: 'failed' }); } catch (_) { /* Preserve the original provider failure. */ }
        throw error;
      })); },
    }));

    res.status(result.reused ? 200 : 201).json({ success: true, ok: true, ...result });
    } catch(error) {
      provisioningRequestTrace.failure(req, error); // Log before any DB save attempt.
      try {
        req.signupProvisioningFailure=provisioningErrorEvidence({operation:'purchase',phase:purchasePhase,error,
          contextHash:req.signupProvisioningAttemptId?req.provisioningAuthorization?.contextHash:null,
          privateValues:privateStrings([purchasePayload,req.signupDiagnosticPrivateValues,req.body,req.query,req.headers])});
        if(req.signupProvisioningFailure){
          provisioningRequestTrace.enrich?.(req,req.signupProvisioningFailure);
          req.signupProvisioningFailureCaptureAttempted=true;
          const capture=await safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,error,stage:'purchase',
            attemptId:req.signupProvisioningAttemptId,provisioningFailure:req.signupProvisioningFailure,
            failureDiagnosis:provisioningRequestTrace.diagnosis?.(req),
            release:process.env.RENDER_GIT_COMMIT||''});
          if(!capture?.recorded)console.warn('[bug-history] purchase diagnostic save unconfirmed; no capture retry');
        }
      } catch(_) { /* Diagnostics must not replace the original failure or retry storage/provider work. */ }
      throw error;
    }
  })
);

app.post(
  "/api/integrations/vapi/create-signup-assistant",
  requireProvisioningKey,
  requireProvisioningAuthorization,
  asyncRoute(async (req, res) => {
    let assistantPhase='context', assistantPayload;
    try {
    const input = { ...(req.query || {}), ...(req.body || {}) };
    const authorization = req.provisioningAuthorization;
    const trustedPayload = await loadTrustedProvisioningContext(req);
    assistantPayload=trustedPayload;
    assistantPhase='phone';
    provisioningRequestTrace.checkpoint(req,'phone_validation_started');
    const assignedPhone = normalizeVapiImportPhone(input.assignedPhone);
    if (!assignedPhone) {
      const error = new Error("A valid assigned Canadian phone number is required.");
      error.statusCode = 400;
      error.code = "ASSIGNED_PHONE_REQUIRED";
      throw error;
    }
    provisioningRequestTrace.checkpoint(req,'phone_validation_completed');
    assistantPhase='prerequisite';
    provisioningRequestTrace.checkpoint(req,'prerequisite_validation_started');
    await requireCompletedProvisioningStage(authorization, "twilio-number", {
      twilioPhoneNumber: assignedPhone,
    },req);
    provisioningRequestTrace.checkpoint(req, 'prerequisites_verified');
    provisioningRequestTrace.checkpoint(req,'prerequisite_validation_completed');
    const resourceName = buildProvisioningResourceName("vapi-assistant", authorization.idempotencyKey);
    assistantPhase='claim';
    const result = await provisioningRequestTrace.step(req, 'provisioning_step', () => runProvisioningStep({
      prisma,
      kind: "vapi-assistant",
      trace:(name,detail)=>provisioningRequestTrace.databaseCheckpoint?.(req,name,detail),
      onFailure:error=>provisioningRequestTrace.failure(req,error),
      idempotencyKey: authorization.idempotencyKey,
      contextHash: authorization.contextHash,
      verifyCompleted: (result) => verifySavedProvisioningResources("vapi-assistant", result),
      reconcile: async () => {
        assistantPhase='reconcile';
        return provisioningRequestTrace.step(req, 'provider_reconcile', () => createSignupVapiAssistant({
          normalizedPayload: trustedPayload,
          assignedPhone,
          resourceName,
          reconcileOnly: true,
        }));
      },
      execute: () => { assistantPhase='create'; return provisioningRequestTrace.step(req, 'provider_dispatch', () => createSignupVapiAssistant({
        newSignup: !isTrustedSignupProvisioningCanary(trustedPayload),
        normalizedPayload: trustedPayload,
        assignedPhone,
        resourceName,
      })); },
    }));
    res.status(result.reused ? 200 : 201).json({ success: true, ok: true, ...result });
    } catch (error) {
      provisioningRequestTrace.failure(req, error); // Independent of saved diagnosis.
      try { req.signupAssistantFailure=assistantErrorEvidence({error,phase:assistantPhase,
        contextHash:req.signupProvisioningAttemptId?req.provisioningAuthorization?.contextHash:null,
        privateValues:privateStrings([assistantPayload,req.signupDiagnosticPrivateValues,req.body,req.query,req.headers])});
        if(req.signupAssistantFailure){
          provisioningRequestTrace.enrich?.(req,req.signupAssistantFailure);
          req.signupAssistantFailureCaptureAttempted=true;
          await safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,error,
            stage:'assistant-create',attemptId:req.signupProvisioningAttemptId,assistantFailure:req.signupAssistantFailure,
            failureDiagnosis:provisioningRequestTrace.diagnosis?.(req),
            release:process.env.RENDER_GIT_COMMIT||''});
        }
      } catch (_) { /* Preserve original error if diagnostics fail; never retry uncertain storage. */ }
      throw error; // Preserve failure/status and all uncertain-outcome guards. No retry.
    }
  })
);

app.post(
  "/api/integrations/vapi/import-twilio-number",
  requireProvisioningKey,
  requireProvisioningAuthorization,
  asyncRoute(async (req, res) => {
    let importPhase='context',importPayload;
    try {
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const authorization = req.provisioningAuthorization;
    const trustedPayload = await loadTrustedProvisioningContext(req);
    importPayload=trustedPayload;importPhase='prerequisite';
    provisioningRequestTrace.checkpoint(req,'prerequisite_validation_started');
    const twilioPhoneNumber = normalizeVapiImportPhone(body.twilioPhoneNumber || body.phoneNumber || body.number);
    const assistantId = String(body.assistantId || "").trim();
    await requireCompletedProvisioningStage(authorization, "twilio-number", { twilioPhoneNumber },req);
    await requireCompletedProvisioningStage(authorization, "vapi-assistant", { assistantId },req);
    provisioningRequestTrace.checkpoint(req, 'prerequisites_verified');
    provisioningRequestTrace.checkpoint(req,'prerequisite_validation_completed');
    const resourceName = buildProvisioningResourceName("vapi-phone", authorization.idempotencyKey);
    importPhase='claim';
    const result = await provisioningRequestTrace.step(req, 'provisioning_step', () => runProvisioningStep({
      prisma,
      kind: "vapi-import",
      trace:(name,detail)=>provisioningRequestTrace.databaseCheckpoint?.(req,name,detail),
      onFailure:error=>provisioningRequestTrace.failure(req,error),
      idempotencyKey: authorization.idempotencyKey,
      contextHash: authorization.contextHash,
      verifyCompleted: (result) => verifySavedProvisioningResources("vapi-import", result),
      reconcile: () => provisioningRequestTrace.step(req, 'provider_reconcile', () => reconcileVapiPhoneNumberImport({
        twilioPhoneNumber,
        assistantId,
        name: resourceName,
      })),
      execute: () => {importPhase='import';return provisioningRequestTrace.step(req, 'provider_dispatch', () => importTwilioPhoneNumberToVapi({
        twilioPhoneNumber,
        assistantId,
        name: resourceName,
      }));},
    }));

    const ownerEmail = String(trustedPayload.owner?.email || trustedPayload.setupDetails?.ownerEmail || "").trim();
    const ownerPhone = String(trustedPayload.owner?.phone || trustedPayload.setupDetails?.ownerPhone || "").trim();
    const signupAttemptId = req.signupProvisioningAttemptId;
    const syntheticCanary = isTrustedSignupProvisioningCanary(trustedPayload);
    if (!syntheticCanary && ownerEmail && isValidEmailAddress(ownerEmail)) {
      upsertSignupDashboardRecord({
        signupAttemptId,
        ownerEmail,
        twilioPhoneNumber: result.number,
        vapiPhoneNumberId: result.id,
        vapiAssistantId: result.assistantId || String(body.assistantId || "").trim(),
        provisioningIdempotencyKey: authorization.idempotencyKey,
        provisioningBusinessKey: trustedPayload.provisioning?.businessKey || "",
        makeStatus: 200,
        status: "setup_started",
      });
    }

    importPhase='routing';
    const smsRouting = await provisioningRequestTrace.step(req, 'routing_setup', () => safelyProvisionIsolatedSmsForSignup({
      signupAttemptId,
      ownerEmail,
      assistantId: result.assistantId || assistantId,
      aiNumber: result.number,
      ownerNumber: ownerPhone,
    }));
    if (!syntheticCanary && ownerEmail && isValidEmailAddress(ownerEmail)) {
      upsertSignupDashboardRecord({
        signupAttemptId,
        ownerEmail,
        provisioningIdempotencyKey: authorization.idempotencyKey,
        smsRoutingStatus: smsRouting.healthy ? "healthy" : smsRouting.skipped ? "waiting" : "failed",
        smsRoutingProviderCode: smsRouting.healthy ? "" : smsRouting.providerCode || "",
        smsRoutingProviderStatus: smsRouting.healthy ? 0 : smsRouting.providerStatus || 0,
        smsRoutingProviderDetail: smsRouting.healthy ? "" : smsRouting.providerDetail || "",
        smsRoutingReadinessDiagnostic: smsRouting.readinessDiagnostic || null,
        smsNotificationMode: smsRouting.notificationMode || 'draft_only',
        smsRoutingToolId: smsRouting.toolId || "",
        smsRoutingToolName: smsRouting.toolName || "",
        smsRoutingVerifiedAt: smsRouting.healthy ? new Date().toISOString() : "",
        smsRoutingError: smsRouting.skipped ? smsRouting.reason : smsRouting.healthy ? "" : smsRouting.error || "Vapi read-back did not verify isolated routing.",
      });
    }

    if (smsRouting.failed) {
      const error = new Error(smsRouting.error);
      Object.assign(error,{code:smsRouting.providerCode||"VAPI_SMS_TOOL_FAILED",provider:"vapi",providerCode:smsRouting.providerCode,
        providerStatus:smsRouting.providerStatus,providerDetail:smsRouting.providerDetail,statusCode:smsRouting.providerStatus||502});
      throw error;
    }
    let agentDeliveryTest = { skipped: true, reason: syntheticCanary ? "synthetic_canary" : "signup_identity_missing" };
    importPhase='delivery';
    if (!syntheticCanary && ownerEmail && isValidEmailAddress(ownerEmail)) {
      const signup = selectSignupDashboardRecordForProvisioning(listSignupDashboardRecords(), {
        signupAttemptId,
        ownerEmail,
      });
      try {
        if (!signup) {
          throw signupRecoveryError(
            "The exact signup attempt could not be found for the pre-delivery test.",
            "AGENT_TEST_SIGNUP_ATTEMPT_MISSING"
          );
        }
        agentDeliveryTest = await provisioningRequestTrace.step(req, 'delivery_check', () => testSignupAgentBeforeDelivery({
          signup,
          vapiPhone: {
            id: result.id,
            number: result.number,
            assistantId: result.assistantId || assistantId,
          },
          smsRouting,
          normalizedPayload: trustedPayload,
        }));
      } catch (error) {
        provisioningRequestTrace.failure(req, error);
        if (error.signupDiagnosticStage === 'business-mapping') {
          req.signupProvisioningFailureCaptureAttempted = true;
          const capture = await safelyRecordSignupBug({ prisma, listSignups: listSignupDashboardRecords,
            error, stage: 'business-mapping', attemptId: signupAttemptId, failureDiagnosis:provisioningRequestTrace.diagnosis?.(req), release: process.env.RENDER_GIT_COMMIT || '' });
          if (!capture.recorded) console.warn('[bug-history] mapping capture unconfirmed; no capture retry');
        }
        safelyNotifyRuntimeFailure(error, {
          signupAttemptId, signupStage: error.signupDiagnosticStage,
          signupBugCaptureAttempted: req.signupProvisioningFailureCaptureAttempted === true,
          area: "new agent delivery test",
          operation: "verify business mapping and send owner/customer sample texts",
          whatFailed: "A newly built signup agent did not pass its mandatory text test",
          impact: "The number and assistant may exist, but the agent was not marked ready for customer calls.",
          snapshot: {
            "AI number ending": String(result.number || "").slice(-4),
            "Protected routing": smsRouting.healthy ? "Passed" : "Failed",
            "Failure code": String(error?.providerSignal || error?.providerCode || error?.code || "AGENT_TEST_FAILED").slice(0, 120),
          },
          lastCheckpoint: "The build stopped at the pre-delivery test station before setup completion.",
          nextAction: ["AGENT_TEST_SETUP_INCOMPLETE", "AGENT_TEST_SIGNUP_ATTEMPT_MISSING"].includes(String(error?.code || ""))
            ? "Review the exact signup-attempt identity and its saved phone/assistant pairing. Do not change Twilio billing or retry a different signup record."
            : "Correct the exact provider or delivery problem shown by the failure code, then rerun this same signup attempt.",
          dedupeFingerprint: `agent-delivery-test:${String(result.assistantId || assistantId).slice(0, 80)}`,
        });
        throw error;
      }
    }

    importPhase='complete';
    await provisioningRequestTrace.step(req, 'context_complete', () => completeSignupProvisioningContext({
      prisma,
      idempotencyKey: authorization.idempotencyKey,
      contextHash: authorization.contextHash,
      result: {
        twilioPhoneNumber: result.number,
        phoneNumberId: result.id,
        assistantId: result.assistantId || assistantId,
      },
    }));

    res.status(result.reused ? 200 : 201).json({
      success: true,
      ok: true,
      twilioPhoneNumber: result.number,
      phoneNumberId: result.id,
      assistantId: result.assistantId || assistantId,
      reused: Boolean(result.reused),
      smsRouting,
      agentDeliveryTest,
      deliveryReady: agentDeliveryTest.readiness?.passed === true || syntheticCanary,
      result,
    });
    }catch(error){
      provisioningRequestTrace.failure(req,error);
      try{
        req.signupProvisioningFailure=provisioningErrorEvidence({operation:'assistant-import',phase:importPhase,error,
          contextHash:req.signupProvisioningAttemptId?req.provisioningAuthorization?.contextHash:null,
          privateValues:privateStrings([importPayload,req.signupDiagnosticPrivateValues,req.body,req.query,req.headers])});
        if(req.signupProvisioningFailure&&!req.signupProvisioningFailureCaptureAttempted){
          provisioningRequestTrace.enrich?.(req,req.signupProvisioningFailure);
          req.signupProvisioningFailureCaptureAttempted=true;
          await safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,error,stage:'assistant-import',
            attemptId:req.signupProvisioningAttemptId,provisioningFailure:req.signupProvisioningFailure,
            failureDiagnosis:provisioningRequestTrace.diagnosis?.(req),release:process.env.RENDER_GIT_COMMIT||''});
        }
      }catch{/* Keep the original error; never retry diagnostic or provider writes. */}
      throw error;
    }
  })
);

app.post(
  "/api/signup/status/:attemptId/support",
  signupStatusProcessRateLimiter,
  enforcePublicRouteRateLimit("signup-status-support", 8),
  asyncRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!signupAttempts) return res.status(503).json({ error: "Signup status is temporarily unavailable." });
    const token = String(req.headers["x-signup-status-token"] || "").trim();
    const attempt = await signupAttempts.authenticate(req.params.attemptId, token);
    if (!attempt) return res.status(401).json({ error: "This signup status session is invalid or expired." });
    const updated = await signupAttempts.requestSupport(attempt, req.body?.description);
    let signup = listSignupDashboardRecords().find((item) => item.signupAttemptId === attempt.eventKey) || null;
    if (signup) {
      signup = upsertSignupDashboardRecord({
        ...signup,
        pilotSupportRequestedAt: new Date().toISOString(),
        pilotSupportDescription: String(req.body?.description || "").replace(/\s+/g, " ").trim().slice(0, 1200),
      });
    }
    const notification = await safelyNotifySignupOperations(attempt.payload, {
      state: "support_requested",
      detail: "Customer requested help before setup completed",
      record: signup,
      reasonCode: "SIGNUP_SUPPORT_REQUESTED",
      supportDescription: updated.supportDescription,
      supportEventKey: attempt.eventKey,
      supportBusinessName: attempt.businessName,
    });
    res.status(202).json({
      ok: true,
      message: notification.queued || notification.duplicate || notification.reason === "already_alerted"
        ? "Your support request is saved and queued for our team."
        : "Your request is saved, but our team notification is delayed. You can also call support.",
      signup: signupAttempts.publicAttempt(updated),
    });
  })
);

async function readVerificationProgress(pending, channel = "sms") {
  if (!pending || !signupAttempts || (!pending.verifiedAt && !pending.claimedAt)) return null;
  const access = deriveSignupStatusAccess(buildMakeSignupEventKey(pending.payload), SIGNUP_STATUS_SECRET);
  let attempt = await signupAttempts.authenticate(access.publicId, access.token);
  if(!attempt) return null;
  let target;
  try { target = await resolveSignupResume({ attempt, records: listSignupDashboardRecords(), verified: Boolean(pending.verifiedAt || pending.claimedAt),
    loadAttempt: eventKey => prisma.signupAttempt.findUnique({ where: { eventKey } }) }); }
  catch (error) {
    if (error.code !== "SIGNUP_RESUME_OWNERSHIP_UNCONFIRMED") throw error;
    return { state: "needs_attention", title: "We need to check your existing setup.", message: "We could not safely match this link to an open business setup. Contact support—do not sign up again.", terminal: false, assignedPhone: "" };
  }
  attempt = target.attempt;
  let state=resumedSignupStatus(target, signupAttempts.publicAttempt(attempt));
  const saved=target.record;
  const receipts = {};
  if (attempt.ownerEmail && attempt.ownerPhone && attempt.businessName) {
    const key = buildProvisioningAccountKey(attempt.ownerEmail, attempt.ownerPhone, attempt.businessName);
    // These reads never invoke providers or restart provisioning. A missing
    // receipt stays unchecked; a read failure must not invent completion.
    await Promise.all(["twilio-number", "vapi-assistant", "vapi-import"].map(async kind => {
      try { receipts[kind] = (await readProvisioningStep({ prisma, kind, idempotencyKey: key })).data; } catch (_) {}
    }));
  }
  const contactVerified = state.state !== "verification_required" && Boolean(pending.verifiedAt || pending.claimedAt);
  const progress = buildSignupProgress({ attempt, signup: saved || {}, receipts, contactVerified, channel, ready: state.state === "ready" });
  state = { ...state, progress };
  if (state.state === "processing") state = { ...state, title: "We’re setting up your assistant.",
    message: (channel === "email" ? "Your contact details are verified. We’re preparing your assistant and assigning your My AI PA number." : "Your phone is verified. We’re preparing your assistant and assigning your My AI PA number.") + " This will take less than 3 minutes. Thank you for your patience." };
  if(state.state!=="closed"&&state.state!=="ready"&&saved?.smsRoutingStatus==="failed") {
    return {...state,state:"needs_attention",title:"Your text-message setup needs attention.",
      message:"We could not finish configuring your assistant’s texts. Our team has been notified. Keep this link to check progress—do not sign up again.",assignedPhone:"",terminal:false};
  }
  if (state.state !== "closed" && saved?.stripeTrialError) {
    return { ...state, state: "needs_attention", title: "Your trial setup needs attention.",
      message: "Your signup is saved. We could not finish activating your trial and our team has been notified. Keep this link to check progress—do not sign up again.", assignedPhone: "", terminal: false };
  }
  if (state.state === 'ready') {
    let forwardingStatus = '';
    const forwardingSetupUrl = await ownedReadyForwardingSetupUrl({ prisma, signup: saved, assignedPhone: state.assignedPhone, frontendAppUrl: FRONTEND_APP_URL,
      onBoundSetup: bound => { forwardingStatus = bound.forwardingStatus; } });
    if (forwardingSetupUrl) state = { ...state, forwardingSetupUrl, forwardingStatus };
  }
  return state;
}

app.get("/api/signup/verification-progress", signupStatusProcessRateLimiter,
  enforcePublicRouteRateLimit("signup-progress", 120), asyncRoute(async(req,res)=>{
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer");
    const token=String(req.query.token||""), channel=normalizeVerificationChannel(req.query.channel);
    if(!verifyVerificationChannelProof(token,channel,String(req.query.channelProof||""),getAdminSessionSecret())) return res.status(401).json({error:"Invalid progress link."});
    const pending=await pendingSignupVerifications.inspect(token);
    const signup=await readVerificationProgress(pending, channel);
    if(!signup) return res.status(410).json({error:"Progress link is expired or unavailable. Contact support; do not sign up again."});
    return res.json({ok:true,signup});
  }));

app.get(
  "/api/signup/status/:attemptId",
  signupStatusProcessRateLimiter,
  enforcePublicRouteRateLimit("signup-status", 120),
  asyncRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!signupAttempts) return res.status(503).json({ error: "Signup status is temporarily unavailable." });
    const token = String(req.headers["x-signup-status-token"] || "").trim();
    const attempt = await signupAttempts.authenticate(req.params.attemptId, token);
    if (!attempt) return res.status(401).json({ error: "This signup status session is invalid or expired." });
    let target;
    try { target = await resolveSignupResume({ attempt, records: listSignupDashboardRecords(),
      verified: Boolean(attempt.payload?.verification?.smsVerified || attempt.payload?.verification?.emailVerified),
      loadAttempt: eventKey => prisma.signupAttempt.findUnique({ where: { eventKey } }) }); }
    catch (error) {
      if (error.code !== "SIGNUP_RESUME_OWNERSHIP_UNCONFIRMED") throw error;
      return res.json({ ok: true, signup: { state: "needs_attention", title: "We need to check your existing setup.", message: "Contact support—do not sign up again.", terminal: false, assignedPhone: "" } });
    }
    let signup = resumedSignupStatus(target, signupAttempts.publicAttempt(target.attempt));
    if (signup.state === 'ready') {
      let forwardingStatus = '';
      const forwardingSetupUrl = await ownedReadyForwardingSetupUrl({ prisma, signup: target.record, assignedPhone: signup.assignedPhone, frontendAppUrl: FRONTEND_APP_URL,
        onBoundSetup: bound => { forwardingStatus = bound.forwardingStatus; } });
      if (forwardingSetupUrl) signup = { ...signup, forwardingSetupUrl, forwardingStatus };
    }
    res.json({ ok: true, signup });
  })
);

app.post(
  "/api/integrations/signup-complete",
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const businessProfile = body.businessProfile || {};
    const setupDetails = body.setupDetails || {};
    const businessName = String(businessProfile.businessName || "").trim();
    const businessPhone = String(businessProfile.phone || "").trim();
    const businessAddress = String(businessProfile.address || "").trim();
    const ownerName = String(setupDetails.ownerName || "").trim();
    const ownerEmail = String(setupDetails.ownerEmail || "").trim();
    const ownerPhone = String(setupDetails.ownerPhone || "").trim();
    const rawPricingDetails = body.pricing && typeof body.pricing === "object" ? body.pricing : setupDetails.pricing || {};
    const individualChoices = hasIndividualPricingChoices(rawPricingDetails);
    const pricingDetails = individualChoices ? individualPricingPolicy(rawPricingDetails) : rawPricingDetails;
    if (individualChoices && !pricingDetails.valid) return res.status(400).json({ error: "Enter a positive price for each checked rate.", code: "SIGNUP_PRICING_INVALID" });
    const installationFreeEstimate = pricingDetails.installationFreeEstimate !== false;
    const offersServiceCalls = typeof pricingDetails.offersServiceCalls === "boolean"
      ? pricingDetails.offersServiceCalls
      : Boolean(pricingDetails.repairVisitFee || pricingDetails.repairHourlyRate);
    const repairVisitFee = String(pricingDetails.repairVisitFee || "").trim();
    const repairHourlyRate = String(pricingDetails.repairHourlyRate || "").trim();
    const freeEstimateAnswer = String(pricingDetails.freeEstimateAnswer || (installationFreeEstimate ? "yes we do" : "no we don't")).trim();
    const pricingScript = individualChoices ? pricingDetails.pricingScript : String(body.pricingScript || setupDetails.pricingScript || "").trim();
    const rawSpecializations = Array.isArray(body.specializations)
      ? body.specializations
      : Array.isArray(setupDetails.specializations)
        ? setupDetails.specializations
        : String(body.specializationList || body.specialityList || body.specialtyList || setupDetails.specializationList || setupDetails.specialityList || setupDetails.specialtyList || setupDetails.specializations || "")
            .split(",");
    const specializations = rawSpecializations
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    const specializationList = String(
      body.specializationList
        || setupDetails.specializationList
        || specializations.join(", ")
    ).trim();
    const specialityList = String(body.specialityList || setupDetails.specialityList || specializationList).trim();
    const specialtyList = String(body.specialtyList || setupDetails.specialtyList || specializationList).trim();
    const countryCode = String(body.country || "").trim().toLowerCase();
    const googlePlaceId = String(body.selectedPlace?.place_id || body.selectedPlace?.placeId || "").trim();
    const submissionId = normalizeSignupSubmissionId(body.submissionId);
    if (!submissionId) {
      return res.status(400).json({
        error: "A valid signup submission ID is required. Refresh the signup page and try again.",
        code: "SIGNUP_SUBMISSION_ID_REQUIRED",
      });
    }

    if (!businessName) {
      return res.status(400).json({ error: "businessProfile.businessName is required." });
    }

    if (!ownerName || !ownerEmail) {
      return res.status(400).json({ error: "Owner name and owner email are required." });
    }

    if (!isValidEmailAddress(ownerEmail)) {
      return res.status(400).json({ error: "Owner email must be a valid email address." });
    }

    let verifiedOwnerPhone = ownerPhone;
    if (isEnabled(process.env.SIGNUP_REQUIRE_VERIFICATION)) {
      try {
        verifiedOwnerPhone = normalizeE164(ownerPhone, "Owner phone");
      } catch (_error) {
        return res.status(400).json({ error: "Owner phone must be a valid mobile number so we can text the verification link." });
      }
    }

    const securityDecision = await getSignupSecurityDecision(req, body, {
      businessName,
      businessPhone,
      businessAddress,
      ownerEmail,
      ownerPhone,
    });

    if (securityDecision.blocked) {
      console.warn("[signup:security] blocked signup", {
        reasons: securityDecision.reasons,
        captcha: securityDecision.captchaDiagnostic,
        ipHash: hashKey(securityDecision.ip),
        emailHash: hashKey(ownerEmail),
      });
      const rejection = signupSecurityResponse(securityDecision.reasons);
      if (securityDecision.retryAfterMs) setRetryAfterHeader(res, securityDecision.retryAfterMs);
      return res.status(rejection.status).json(rejection.body);
    }

    const payload = compactObject({
      event: "signup.completed",
      submissionId,
      submittedAt: new Date().toISOString(),
      source: {
        app: "my-ai-pa-signup",
        countryCode,
        country: countryCode === "ca" ? "Canada" : countryCode === "us" ? "United States" : undefined,
        ipHash: hashKey(securityDecision.ip),
      },
      security: {
        captchaProvider: securityDecision.captchaProvider,
        reviewRequired: securityDecision.reviewRequired,
        reviewReasons: securityDecision.reviewReasons,
        captchaSkipped: securityDecision.captchaSkipped,
        browserTimezone: String(body.security?.timezone || "").trim(),
      },
      verification: {
        emailVerified: false,
        smsVerified: false,
      },
      business: {
        name: businessName,
        phone: businessPhone,
        address: businessAddress,
        website: String(businessProfile.website || "").trim(),
        googlePlaceId,
        hours: String(businessProfile.hours || "").trim(),
        services: String(businessProfile.services || "").trim(),
      },
      owner: {
        name: ownerName,
        email: ownerEmail,
        phone: verifiedOwnerPhone,
      },
      callForwarding: {
        existingBusinessNumber: businessPhone || ownerPhone,
        carrier: String(body.callForwarding?.carrier || body.carrier || setupDetails.carrier || "not_sure").trim(),
        lineType: String(body.callForwarding?.lineType || body.lineType || setupDetails.lineType || "not_sure").trim(),
        forwardingMode: "no_answer",
      },
      pricing: {
        ...(individualChoices ? Object.fromEntries(["includeVisitFee", "includeHourlyRate", "includeAssessment", "includePartsExtra"].map((key) => [key, pricingDetails[key]])) : {}),
        installationFreeEstimate,
        offersServiceCalls,
        freeEstimateAnswer,
        repairVisitFee,
        repairHourlyRate,
        repairVisitFeeText: repairVisitFee ? `${repairVisitFee} dollars` : undefined,
        repairHourlyRateText: repairHourlyRate ? `${repairHourlyRate} dollars per hour` : undefined,
        pricingScript,
      },
      specializations,
      specializationList,
      specialityList,
      specialtyList,
      aiAssistant: {
        goals: String(setupDetails.aiGoals || "").trim(),
        businessType: String(setupDetails.businessType || "").trim(),
        serviceArea: String(setupDetails.serviceArea || "").trim(),
        specializations,
        specializationList,
        specialityList,
        specialtyList,
        callForwardingNumber: String(setupDetails.callForwardingNumber || "").trim(),
        bookingPreference: String(setupDetails.bookingPreference || "").trim(),
        notificationPreference: String(setupDetails.notificationPreference || "").trim(),
        tone: String(setupDetails.aiTone || "").trim(),
        assistantVoice: String(setupDetails.assistantVoice || setupDetails.voice || "").trim(),
        emergencyAfterHoursAvailable: Boolean(setupDetails.emergencyAfterHoursAvailable),
        emergencyRules: String(setupDetails.emergencyRules || "").trim(),
        pricingScript,
        freeEstimateAnswer,
        offersServiceCalls,
        repairVisitFee,
        repairHourlyRate,
        faq: String(setupDetails.faq || "").trim(),
        greetingScript: String(setupDetails.greetingScript || "").trim(),
        intakeQuestions: String(setupDetails.intakeQuestions || "").trim(),
        escalationRules: String(setupDetails.escalationRules || "").trim(),
        doNotHandle: String(setupDetails.doNotHandle || "").trim(),
      },
    });
    // Carry one server-derived identity through raw form, verification, Make,
    // and dashboard payloads. Their shapes change, but the attempt must not.
    payload.signupId = buildMakeSignupEventKey(payload);
    const makePayload = compactObject({
      ...body,
      signupId: payload.signupId,
      submissionId: payload.submissionId,
      event: payload.event,
      submittedAt: payload.submittedAt,
      source: payload.source,
      security: {
        ...(body.security || {}),
        ...(payload.security || {}),
      },
      verification: payload.verification,
    });
    const attemptRegistration = await registerSignupAttempt(makePayload, {
      status: "signup_received",
      stage: "received",
      reviewRequired: securityDecision.reviewRequired,
      reviewReasons: securityDecision.reviewReasons,
    });
    const signupStatus = buildSignupStatusResponse(attemptRegistration);
    req.signupDiagnosticAttemptId=attemptRegistration?.record?.eventKey;

    if (attemptRegistration?.reused) {
      const publicAttempt = attemptRegistration.public || {};
      const verificationRequired = publicAttempt.state === "verification_required";
      return res.status(202).json({
        success: true,
        ok: true,
        duplicate: true,
        reviewRequired: Boolean(attemptRegistration.record?.reviewRequired),
        verificationRequired,
        emailVerificationRequired: false,
        smsVerificationRequired: verificationRequired,
        businessName: attemptRegistration.record?.businessName || businessName,
        signupStatus,
        message: verificationRequired
          ? "This signup was already received. Open the verification text we already sent; do not submit it again."
          : "This signup was already received and is still being processed. You do not need to submit it again.",
      });
    }

    const receivedRecord = upsertSignupDashboardFromPayload(payload, {
      status: "signup_received",
      reviewRequired: securityDecision.reviewRequired,
      reviewReasons: securityDecision.reviewReasons,
    });
    await safelyNotifySignupOperations(payload, {
      state: "received",
      detail: "Signup saved; phone verification and automated setup follow",
      record: receivedRecord,
    });
    if (securityDecision.reviewReasons.length) {
      await safelyNotifySignupOperations(payload, { state: "signup_flagged", record: receivedRecord });
    }

    if (isEnabled(process.env.SIGNUP_REQUIRE_VERIFICATION)) {
      const token = await createPendingSignupVerification({
        payload,
        ownerEmail,
        businessName,
        reviewReasons: securityDecision.reviewReasons,
        ipHash: hashKey(securityDecision.ip),
        purpose: "sms_verification",
      });
      const smsVerificationUrl = getSignupVerificationUrl(req, token, "sms");
      let smsResult;
      try {
        smsResult = await deliverSignupVerificationText({
          ownerPhone: verifiedOwnerPhone,
          businessName,
          verificationUrl: smsVerificationUrl,
        });
      } catch (error) {
        await removePendingSignupVerification(token);
        const deliveryError = new Error("We could not send the verification text. Please confirm the mobile number and try again.");
        deliveryError.statusCode = Number(error?.statusCode) >= 400 ? Number(error.statusCode) : 503;
        deliveryError.code = String(error?.code || "SIGNUP_SMS_VERIFICATION_DELIVERY_FAILED");
        deliveryError.provider = error?.provider || "twilio";
        deliveryError.providerCode = error?.providerCode || deliveryError.code;
        throw deliveryError;
      }

      let emailResult = null;
      let emailError = null;
      if (getEmailTransportConfig()) {
        try {
          emailResult = await sendSignupVerificationEmail({
            req,
            ownerEmail,
            ownerName,
            businessName,
            token,
          });
        } catch (error) {
          emailError = error;
        }
      }
      const emailSent = emailResult?.sent === true;
      await recordPendingSignupDeliveryChannels(token, ["sms", ...(emailSent ? ["email"] : [])]);
      if (emailError) {
        safelyNotifyRuntimeFailure(emailError, {
          area: "web signup verification delivery",
          provider: "smtp",
          operation: "optional signup verification email",
          businessName,
          whatFailed: "The optional verification email failed after the required verification text was sent",
          impact: "The customer can continue using the texted link; signup remains safely blocked until that link is opened.",
          snapshot: { "Text sent": "Yes", "Email sent": "No" },
          lastCheckpoint: "Twilio accepted the verification text, but SMTP did not confirm the optional email copy.",
          dedupeFingerprint: `web-signup-verification-email:${hashKey(payload.signupId || ownerEmail)}`,
        });
      }

      const verificationRecord = upsertSignupDashboardFromPayload(payload, {
        status: "pending_verification",
        emailVerificationRequired: false,
        smsVerificationRequired: true,
        verificationDeliveryPolicy: "sms_required_email_optional",
        verificationDeliveryChannels: ["sms", ...(emailSent ? ["email"] : [])],
        ...verificationDeliveryFields(smsResult),
        smsVerificationSentAt: new Date().toISOString(),
        emailVerificationSentAt: emailSent ? new Date().toISOString() : undefined,
        reviewRequired: securityDecision.reviewRequired,
        reviewReasons: securityDecision.reviewReasons,
      });
      await updateSignupAttempt(makePayload, {
        status: "pending_verification",
        stage: "verification",
        detail: `Verification text ${verificationDeliveryFields(smsResult).smsVerificationDeliveryStatus}; waiting for phone verification`,
        reviewRequired: securityDecision.reviewRequired,
      });
      await safelyNotifySignupOperations(payload, {
        state: "verification_sent",
        detail: emailSent ? "Verification sent by text and email" : "Verification text sent",
        record: verificationRecord,
      });

      return res.status(202).json({
        success: true,
        ok: true,
        verificationRequired: true,
        emailVerificationRequired: false,
        smsVerificationRequired: true,
        smsSent: true,
        smsDeliveryStatus: verificationDeliveryFields(smsResult).smsVerificationDeliveryStatus,
        emailSent,
        businessName,
        signupStatus,
        message: verificationDeliveryFields(smsResult).smsVerificationDeliveryStatus === "delivered"
          ? "Carrier confirmed delivery. Open the text and press Verify to continue setup."
          : verificationDeliveryFields(smsResult).smsVerificationDeliveryStatus === "failed"
            ? "Signup saved, but verification text delivery failed. Setup remains blocked; contact support before retrying."
            : "Signup saved. Verification text delivery is still pending. Do not submit another signup.",
      });
    }

    await updateSignupAttempt(makePayload, {
      status: "provisioning",
      stage: "provisioning",
      detail: "Creating and verifying the assistant",
      reviewRequired: false,
    });
    let makeResult;
    try {
      makeResult = await sendMakeSignupCompleted(makePayload);
    } catch (error) {
      const providerFailure = makeFailureFromError(error);
      const failedRecord = upsertSignupDashboardFromPayload(payload, {
        status: "setup_error",
        makeStatus: Number(error?.upstreamStatus) || 0,
        makeError: error?.code || "MAKE_SIGNUP_FAILED",
        ...makeFailureRecordFields(providerFailure),
      });
      const telegramAlert = await safelyNotifySignupOperations(payload, {
        state: "provisioning_failed",
        detail: "Provisioning webhook could not be reached",
        record: failedRecord,
        providerFailure,
        diagnosticOperationId: error.signupDiagnosticOperationId,
      });
      if (telegramAlert?.sent || telegramAlert?.queued || telegramAlert?.duplicate || telegramAlert?.reason === "already_alerted") {
        error.telegramIncidentHandled = true;
      }
      await createPendingSignupVerification({
        payload: makePayload,
        ownerEmail,
        businessName,
        reviewReasons: [error?.code || "provisioning_unreachable"],
        ipHash: hashKey(securityDecision.ip),
        purpose: "manual_review_recovery",
        ttlMs: 7 * 24 * 60 * 60 * 1000,
      });
      await updateSignupAttempt(makePayload, {
        status: "setup_error",
        stage: "needs_attention",
        detail: "Provisioning needs a guarded retry",
        lastErrorCode: error?.code || "MAKE_SIGNUP_FAILED",
        reviewRequired: true,
        reviewReasons: [error?.code || "provisioning_unreachable"],
      });
      return res.status(202).json({
        success: true,
        ok: true,
        reviewRequired: true,
        setupNeedsAttention: true,
        businessName,
        signupStatus,
        message: "We found a setup issue and saved your progress. Our team was notified; do not submit the signup again.",
      });
    }
    const makeData = makeResult.data || {};
    const makeAssessment = classifyMakeSignupResponse(makeResult.body, makeData);
    if (!makeAssessment.complete) {
      const incompleteRecord = upsertSignupDashboardFromPayload(payload, {
        status: "setup_error",
        makeStatus: makeResult.status,
        makeError: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        makeResponseKind: makeAssessment.kind,
        ...makeFailureRecordFields(makeAssessment),
        makeEventKey: makeResult.eventKey,
        makeRequestId: makeResult.requestId,
        makeDurationMs: makeResult.durationMs,
      });
      await safelyNotifySignupOperations(payload, {
        state: "provisioning_failed",
        detail: `Provisioning response was ${makeAssessment.kind}`,
        record: incompleteRecord,
        makeAssessment,
        diagnosticOperationId: makeResult.diagnosticOperationId,
      });
      await createPendingSignupVerification({
        payload: makePayload,
        ownerEmail,
        businessName,
        reviewReasons: [makeAssessment.providerCode || makeAssessment.code || "provisioning_incomplete"],
        ipHash: hashKey(securityDecision.ip),
        purpose: "manual_review_recovery",
        ttlMs: 7 * 24 * 60 * 60 * 1000,
      });
      await updateSignupAttempt(makePayload, {
        status: "setup_error",
        stage: "needs_attention",
        detail: "Provisioning returned an incomplete result",
        lastErrorCode: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        reviewRequired: true,
        reviewReasons: [makeAssessment.providerCode || makeAssessment.code || "provisioning_incomplete"],
      });
      return res.status(202).json({
        success: true,
        ok: true,
        reviewRequired: true,
        setupNeedsAttention: true,
        businessName,
        signupStatus,
        message: "We saved your signup and found a setup issue. Our team was notified; do not submit it again.",
      });
    }

    const phoneProvisioning = await inspectSignupPhoneProvisioning(makeData, makeResult.body);
    const twilioPhoneNumber = phoneProvisioning.status === "ready" ? phoneProvisioning.e164 : "";
    const provisionedRecord = upsertSignupDashboardFromPayload(payload, {
      status: phoneProvisioning.status === "ready" ? "setup_ready" : `provisioning_${phoneProvisioning.status}`,
      makeStatus: makeResult.status,
      makeResponseKind: makeAssessment.kind,
      ...makeFailureRecordFields({}),
      makeEventKey: makeResult.eventKey,
      makeRequestId: makeResult.requestId,
      makeDurationMs: makeResult.durationMs,
      twilioPhoneNumber,
      vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId,
      vapiAssistantId: makeAssessment.vapiAssistantId,
      phoneProvisioningStatus: phoneProvisioning.status,
      phoneProvisioningCode: phoneProvisioning.code,
    });
    if (phoneProvisioning.status !== "ready") {
      await createPendingSignupVerification({
        payload: makePayload,
        ownerEmail,
        businessName,
        reviewReasons: [phoneProvisioning.code || "phone_provisioning_not_ready"],
        ipHash: hashKey(securityDecision.ip),
        purpose: "manual_review_recovery",
        ttlMs: 7 * 24 * 60 * 60 * 1000,
      });
    }
    await updateSignupAttempt(makePayload, {
      status: phoneProvisioning.status === "ready" ? "setup_ready" : "setup_error",
      stage: phoneProvisioning.status === "ready" ? "ready" : "needs_attention",
      detail: phoneProvisioning.status === "ready" ? "Assistant and phone routes verified" : "Phone assignment needs a guarded retry",
      assignedPhone: twilioPhoneNumber || null,
      vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId || null,
      vapiAssistantId: makeAssessment.vapiAssistantId || null,
      lastErrorCode: phoneProvisioning.status === "ready" ? null : phoneProvisioning.code || "PHONE_PROVISIONING_NOT_READY",
      reviewRequired: phoneProvisioning.status !== "ready",
      reviewReasons: phoneProvisioning.status === "ready" ? [] : [phoneProvisioning.code || "phone_provisioning_not_ready"],
      completedAt: phoneProvisioning.status === "ready" ? new Date() : null,
    });
    await safelyNotifySignupOperations(payload, {
      state: phoneProvisioning.status === "ready" ? "provisioning_ready" : "provisioning_failed",
      detail: phoneProvisioning.status === "ready" ? "Phone and assistant verified" : phoneProvisioning.code,
      record: provisionedRecord,
    });
    const forwardingSetup = phoneProvisioning.status === "ready"
      ? await prepareForwardingSetupForProvisionedSignup(payload, provisionedRecord, twilioPhoneNumber)
      : null;
    const stripeTrial = phoneProvisioning.status === "ready"
      ? await attachNoCardStripeTrialToSignup(payload, { makeStatus: makeResult.status, twilioPhoneNumber })
      : { skipped: true, error: "Phone provisioning must be ready before trial activation." };
    let completionDelivery = null;
    if (phoneProvisioning.status === "ready") {
      completionDelivery = await deliverAndRecordSignupCompletion({
        signupAttemptId:provisionedRecord.signupAttemptId,
        prisma,
        dispatchIdentity: provisionedRecord.businessId || provisionedRecord.signupAttemptId || buildMakeSignupEventKey(payload),
        ownerPhone: provisionedRecord.ownerPhone || payload?.owner?.phone,
        ownerEmail: provisionedRecord.ownerEmail || payload?.owner?.email,
        ownerName: provisionedRecord.ownerName || payload?.owner?.name,
        businessName: provisionedRecord.businessName || payload?.business?.name,
        assignedPhone: twilioPhoneNumber,
        dashboardUrl: `${FRONTEND_APP_URL}/#/dashboard`,
        forwardingSetupUrl: forwardingSetup.setupUrl,
        priorStatus: provisionedRecord.setupFollowupStatus,
        priorChannels: provisionedRecord.setupFollowupChannels,
        priorErrors: provisionedRecord.setupFollowupErrors,
        sendSms: ({ to, message }) => sendSmsViaTwilio({ to, message, env: getVapiVoiceSignupSmsEnvironment() }),
        sendEmail: sendSignupCompletionEmail,
      });
      await recordForwardingSetupSmsDelivery(forwardingSetup, completionDelivery);
      upsertSignupDashboardRecord({
        ...latestCompletionSignup(provisionedRecord.signupAttemptId),
        setupFollowupStatus: completionDelivery.status,
        setupFollowupChannels: completionDelivery.channels,
        setupFollowupErrors: completionDelivery.errors,
        setupFollowupAttemptedAt: new Date().toISOString(),
        setupFollowupSentAt: completionDelivery.channels.length ? new Date().toISOString() : "",
      });
    }

    res.status(phoneProvisioning.status === "ready" ? 200 : 202).json({
      success: true,
      ok: true,
      businessName,
      twilioPhoneNumber,
      phoneProvisioning,
      makeStatus: makeResult.status,
      stripeCustomerId: stripeTrial.customer?.id || "",
      subscriptionId: stripeTrial.subscription?.id || "",
      subscriptionStatus: stripeTrial.subscription?.status || "",
      trialStartAt: getUnixMs(stripeTrial.subscription?.trial_start),
      trialEndAt: getUnixMs(stripeTrial.subscription?.trial_end),
      stripeTrialSkipped: Boolean(stripeTrial.skipped),
      stripeTrialError: stripeTrial.error || "",
      forwardingSetupUrl: forwardingSetup?.setupUrl || "",
      forwarding: forwardingSetup ? sanitizeForwardingSetup(forwardingSetup.setup) : null,
      completionDelivery: completionDelivery ? { status: completionDelivery.status, channels: completionDelivery.channels } : null,
      signupStatus,
    });
  })
);

app.all(
  ["/api/integrations/verify-signup-contact", "/api/integrations/verify-signup-email"],
  signupVerificationProcessRateLimiter,
  enforcePublicRouteRateLimit("signup-verification", 20),
  express.urlencoded({ extended: false, limit: "2kb" }),
  asyncRoute(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.set("X-Frame-Options", "DENY");
    res.set("Content-Security-Policy", "frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    if (!["GET", "HEAD", "POST"].includes(req.method)) {
      return res.set("Allow", "GET, HEAD, POST").status(405).send("Method not allowed");
    }
    const input = req.method === "POST" ? req.body || {} : req.query;
    const token = String(input.token || "").trim();
    const verificationChannel = normalizeVerificationChannel(input.channel);
    const channelProof = String(input.channelProof || "").trim();
    const tokenHash = hashPendingSignupToken(token);

    function renderVerificationPage({ title, body, ok, assignedPhone = "", forwardingSetupUrl = "", forwardingStatus = "", confirmation = false, progress = false }) {
      const canonicalPhone = normalizePhoneForMatch(assignedPhone);
      const displayPhone = formatAssignedPhone(canonicalPhone);
      const setupReady = ok && Boolean(canonicalPhone && displayPhone);
      if (setupReady) return res.status(200).send(renderOnboardingReadyPage({ assignedPhone: canonicalPhone, forwardingSetupUrl, forwardingStatus, frontendAppUrl: FRONTEND_APP_URL }));
      const automaticSmsConfirmation = confirmation && verificationChannel === "sms" && req.method === "GET";
      res.status(ok ? 200 : 400).send(`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width,initial-scale=1" />
            <title>${escapeHtml(title)} | My AI PA</title>
            <style>
              body{margin:0;font-family:Arial,sans-serif;background:linear-gradient(135deg,#eef6ff,#fff);color:#07142a;display:grid;min-height:100vh;place-items:center;padding:24px}
              main{width:min(680px,100%);box-sizing:border-box;border:1px solid #d7e7fb;background:rgba(255,255,255,.94);border-radius:28px;padding:34px;box-shadow:0 34px 100px -70px rgba(15,23,42,.86)}
              .badge{display:inline-flex;border-radius:999px;background:${ok ? "#dcfce7" : "#fee2e2"};color:${ok ? "#166534" : "#991b1b"};padding:8px 12px;font-size:12px;font-weight:900;letter-spacing:.14em;text-transform:uppercase}
              h1{font-size:clamp(32px,7vw,54px);line-height:1.02;margin:18px 0 12px;letter-spacing:-.05em}
              p{font-size:18px;line-height:1.6;color:#334155}
              .number{margin:24px 0;padding:22px;border:1px solid #bfdbfe;background:#eff6ff;border-radius:20px}
              .number-label{margin:0 0 6px;font-size:13px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:#0369a1}
              .number-value{margin:0;font-size:clamp(25px,7vw,38px);font-weight:900;line-height:1.2;color:#07142a;letter-spacing:-.03em}
              .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
              a,.action{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:14px;background:#07142a;color:white;text-decoration:none;font:inherit;font-weight:900;padding:14px 18px;cursor:pointer}
              .action.secondary{background:#e0f2fe;color:#075985}
              .return{background:transparent;color:#075985;padding-left:0;padding-right:0}
              @media(max-width:520px){body{padding:14px}main{padding:24px}.actions>*{flex:1 1 140px}.return{flex-basis:100%}}
            </style>
          </head>
          <body>
            <main>
              <span class="badge">${confirmation ? "Confirm your contact" : ok ? "Verified" : "Needs attention"}</span>
              ${(confirmation || progress) && !setupReady ? verificationNumberMarkup() : ""}
              ${setupReady ? `
                <section class="number" aria-label="Assigned My AI PA number">
                  <p class="number-label">Your My AI PA number</p>
                  <p class="number-value">${escapeHtml(displayPhone)}</p>
                  <div class="actions">
                    <a href="tel:${escapeHtml(canonicalPhone)}">Call the number</a>
                    <button class="action secondary" id="copy-number" type="button" data-phone="${escapeHtml(canonicalPhone)}">Copy number</button>
                  </div>
                </section>
              ` : ""}
              <h1 id="verification-title">${escapeHtml(title)}</h1>
              <p id="verification-description">${escapeHtml(body)}</p>
              <p id="setup-progress" role="status" aria-live="polite" hidden>Verifying your phone and assigning your AI number… Please keep this page open.</p>
              ${(confirmation || progress) && !setupReady ? verificationProgressMarkup({ includeNumber: false }) : ""}
              ${confirmation ? `<form method="post" id="signup-verification-form" action="${escapeHtml(req.path)}">
                <input type="hidden" name="token" value="${escapeHtml(token)}" />
                <input type="hidden" name="channel" value="${escapeHtml(verificationChannel)}" />
                <input type="hidden" name="channelProof" value="${escapeHtml(createVerificationChannelProof(token, verificationChannel, getAdminSessionSecret()))}" />
                <input type="hidden" name="confirmationProof" value="${escapeHtml(createVerificationConfirmationProof(token, verificationChannel, getAdminSessionSecret()))}" />
                <input type="hidden" name="confirmation" value="VERIFY_AND_CONTINUE" />
                ${automaticSmsConfirmation ? '<noscript><button class="action" type="submit">Verify and continue</button></noscript>' : '<button class="action" type="submit">Verify and continue</button>'}
              </form>` : ""}
              ${!ok ? `<section class="number" aria-label="Need help now">
                <p class="number-label">Need help now?</p>
                <p style="margin:0;color:#334155;font-size:16px">Call or text My AI PA support. You do not need to explain everything twice.</p>
                <div class="actions"><a href="tel:${escapeHtml(CUSTOMER_SUPPORT_PHONE)}">Call support</a><a class="action secondary" href="sms:${escapeHtml(CUSTOMER_SUPPORT_PHONE)}?&body=${encodeURIComponent("Hi My AI PA, I need help with my signup.")}">Text support</a></div>
              </section>` : ""}
              ${confirmation ? `<a id="verification-support" hidden href="tel:${escapeHtml(CUSTOMER_SUPPORT_PHONE)}">Call signup support</a>` : ""}
              <div class="actions">${setupReady
                ? forwardingSetupUrl
                  ? `<a id="continue-forwarding" href="${escapeHtml(forwardingSetupUrl)}">Tap Continue to get instant call forwarding</a>`
                  : `<a href="tel:${escapeHtml(CUSTOMER_SUPPORT_PHONE)}">Call support for forwarding setup</a>`
                : `<a href="${escapeHtml(`${FRONTEND_APP_URL}/#/signup`)}">Return to My AI PA</a>`}</div>
            </main>
            ${(confirmation || progress) && !setupReady ? verificationProgressScript(`/api/signup/verification-progress?${new URLSearchParams({token,channel:verificationChannel,channelProof:createVerificationChannelProof(token,verificationChannel,getAdminSessionSecret())})}`, { awaitConfirmation: confirmation }) : ""}
            ${confirmation ? verificationPageClientScript({ automaticSmsConfirmation }) : ""}
            ${setupReady ? `<script>
              document.getElementById("copy-number").addEventListener("click", async function () {
                const phone = this.dataset.phone;
                try {
                  await navigator.clipboard.writeText(phone);
                } catch (_) {
                  const input = document.createElement("input");
                  input.value = phone;
                  document.body.appendChild(input);
                  input.select();
                  document.execCommand("copy");
                  input.remove();
                }
                this.textContent = "Copied";
              });
            </script>` : ""}
          </body>
        </html>`);
    }

    async function renderSavedProgress(pending) {
      const state=await readVerificationProgress(pending, verificationChannel);
      if(!state) return renderVerificationPage({ok:false,title:"Your signup is saved",body:"We cannot load its progress yet. Contact support—do not sign up again."});
      // readVerificationProgress already resolved the original signup and bound
      // the exact setup once. Reuse its capability/status; never infer active
      // forwarding from a number or perform a second setup lookup here.
      const forwardingSetupUrl = state.state === 'ready' ? state.forwardingSetupUrl || '' : '';
      const forwardingStatus = state.state === 'ready' ? state.forwardingStatus || '' : '';
      return renderVerificationPage({ok:state.state!=="needs_attention"&&state.state!=="closed",title:state.title,body:state.message,
        assignedPhone:state.state==="ready"?state.assignedPhone:"",forwardingSetupUrl,forwardingStatus,progress:!state.terminal});
    }

    const hasChannelClaim = Boolean(input.channel || channelProof);
    if (hasChannelClaim && !verifyVerificationChannelProof(token, verificationChannel, channelProof, getAdminSessionSecret())) {
      return renderVerificationPage({
        ok: false,
        title: "Verification link is invalid or expired",
        body: "Please use the complete verification link that My AI PA sent you.",
      });
    }

    if (req.method !== "POST") {
      const pending = token ? await pendingSignupVerifications.inspect(token) : null;
      if (!pending) return renderVerificationPage({ ok: false, title: "Verification link is invalid or expired", body: "Contact My AI PA support for a fresh link to your saved signup. Do not sign up again." });
      if(pending.verifiedAt || pending.claimedAt) return renderSavedProgress(pending);
      return renderVerificationPage({
        ok: true, confirmation: true,
        title: verificationChannel === "sms" ? "Setting up your assistant" : "Verify your contact details",
        body: verificationChannel === "sms"
          ? "Keep this page open. Your AI number will appear above when assignment finishes. This may take a few minutes. This will take less than 3 minutes. Thank you for your patience."
          : "Press Verify and continue to start setup.",
      });
    }
    if (input.confirmation !== "VERIFY_AND_CONTINUE"
      || !verifyVerificationConfirmationProof(token, verificationChannel, input.confirmationProof, getAdminSessionSecret())) {
      return renderVerificationPage({ ok: false, title: "Confirmation required", body: "Open your verification link and press Verify and continue. Your setup has not started." });
    }

    await ensureLegacyPendingSignupMigration();
    const saved=token?await pendingSignupVerifications.inspect(token):null;
    if(saved?.verifiedAt || saved?.claimedAt) return renderSavedProgress(saved);
    const claim = token ? await pendingSignupVerifications.claim(token, new Date(), { onClaim: async (tx, savedRecord, digest) => {
      if (getProvisioningSigningSecret().length < 24) throw Object.assign(new Error("Durable signup signing is not configured."), { code: "SIGNUP_JOB_SECRET_REQUIRED", statusCode: 503 });
      const verifiedAt = new Date().toISOString();
      const verification = buildVerificationState(verificationChannel, savedRecord.payload?.verification || {}, verifiedAt);
      const verifiedPayload = { ...savedRecord.payload, verifiedAt, verification, security: {
        ...(savedRecord.payload?.security || {}), contactVerificationCompleted: true, verificationChannel,
        reviewRequired: signupReviewPolicy(savedRecord.reviewReasons).reviewRequired,
        reviewReasons: savedRecord.reviewReasons || [],
      } };
      const registration = await createSignupAttemptStore({ prisma: tx, secret: SIGNUP_STATUS_SECRET }).register({
        eventKey: buildMakeSignupEventKey(verifiedPayload), payload: verifiedPayload,
        businessName: verifiedPayload.business?.name, ownerEmail: verifiedPayload.owner?.email, ownerPhone: verifiedPayload.owner?.phone,
        status: "provisioning", stage: "queued", atomicUpsert: true,
      });
      assertSignupOpen(registration.record);
      if (registration.record.status !== "setup_ready") await createSignupAttemptStore({ prisma: tx, secret: SIGNUP_STATUS_SECRET }).update(registration.record.eventKey, {
        payload: verifiedPayload, status: "provisioning", stage: "queued", reviewRequired: false,
      });
      await tx.pendingSignupVerification.update({ where: { tokenHash: digest }, data: {
        payload: verifiedPayload, verifiedAt: new Date(verifiedAt), purpose: "signup_setup_job",
        expiresAt: new Date(Math.max(savedRecord.expiresAt || 0, Date.now() + 7 * 24 * 60 * 60 * 1000)),
      } });
      await enqueueSignupSetupJob(tx, { eventKey: buildMakeSignupEventKey(verifiedPayload), tokenHash: digest, channel: verificationChannel, businessKey: signupBusinessKey(verifiedPayload) });
    } }) : { status: "missing", record: null };
    const record = claim.record;
    if (!token || !record || claim.status === "missing") {
      return renderVerificationPage({
        ok: false,
        title: "Verification link is invalid or expired",
        body: "Contact My AI PA support for a fresh link to your saved signup. Do not sign up again.",
      });
    }

    if (claim.status === "already_claimed") {
      return renderSavedProgress(record);
    }

    // Database commit above is the acknowledgment boundary. A restart after
    // this response cannot lose the verified job; GETs never dispatch work.
    setImmediate(() => runBackgroundJob("verified signup setup", processVerifiedSignupJobs));
    return renderSavedProgress(await pendingSignupVerifications.inspect(token));
  })
);

async function reconcileCompletedMakeSignup(payload) {
  const businessKey = signupBusinessKey(payload);
  if (!businessKey) return null;
  const key = buildProvisioningAccountKey(payload.owner?.email, payload.owner?.phone, payload.business?.name);
  const context = (await prisma.runtimeStore.findUnique({ where: { key: contextStoreKey(key) } }))?.data;
  if (!context?.completedAt || !context.result || signupBusinessKey(context.payload) !== businessKey) return null;
  const canonicalEventKey = registeredSignupEventKey(context);
  const canonical = listSignupDashboardRecords().find(item => item.signupAttemptId === canonicalEventKey);
  if (!canonical || signupBusinessKey(canonical) !== businessKey) return null;
  assertSignupOpen(canonical || {});
  const canonicalAttempt = await prisma.signupAttempt.findUnique({ where: { eventKey: canonicalEventKey } });
  if (!canonicalAttempt || signupBusinessKey(canonicalAttempt) !== businessKey) return null;
  assertSignupOpen(canonicalAttempt);
  const result = context.result;
  if (!result.twilioPhoneNumber || !result.phoneNumberId || !result.assistantId
    || !await verifySavedProvisioningResources("vapi-import", result)) return null;
  const data = { success: true, ok: true, ...result };
  return { status: 200, body: JSON.stringify(data), data, eventKey: buildMakeSignupEventKey(payload),
    provisioningIdempotencyKey: key, recoveredFromSavedContext: true };
}

async function processVerifiedSignupJobs({ force = false } = {}) {
  if (process.env.NODE_ENV === "test" && process.env.SIGNUP_SETUP_WORKER_PAUSED === "true" && !force) return { paused: true };
  const secret = getProvisioningSigningSecret();
  if (secret.length < 24 && process.env.NODE_ENV !== "production") return { configured: false };
  return drainSignupSetupJobs({ prisma, secret,
    processJob: async (job, ctl) => {
      const record = await prisma.pendingSignupVerification.findUnique({ where: { tokenHash: job.tokenHash } });
      if (!record || record.usedAt || record.supersededAt || new Date(record.expiresAt).getTime() <= Date.now()
        || !record.verifiedAt || !record.payload?.verification?.[job.channel === "sms" ? "smsVerified" : "emailVerified"]
        || !job.businessKey || signupBusinessKey(record.payload) !== job.businessKey
        || buildMakeSignupEventKey(record.payload) !== job.eventKey) {
        throw Object.assign(new Error("Verified signup job authorization expired or changed."), { code: "SIGNUP_JOB_AUTHORIZATION_INVALID" });
      }
      const attempt = await prisma.signupAttempt.findUnique({ where: { eventKey: job.eventKey } });
      if (signupBusinessKey(attempt?.payload) !== job.businessKey) throw Object.assign(new Error("The queued signup identity changed."), { code: "SIGNUP_JOB_BINDING_CONFLICT" });
      if (attempt?.status === "superseded_duplicate") return;
      assertSignupOpen(attempt || {});
      return processVerifiedSignupSetup({ record, tokenHash: job.tokenHash, verificationChannel: job.channel, job }, ctl);
    },
    onFailure: async ({ job, code, uncertain, exhausted, error }) => {
      const bug=await safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,
        attemptId:job.eventKey,stage:'worker',source:'worker',error:{code},release:process.env.RENDER_GIT_COMMIT||''});
      if(!bug.recorded)console.warn('[bug-history] worker capture unconfirmed; no capture retry');
      const attempt = await prisma.signupAttempt.findUnique({ where: { eventKey: job.eventKey } });
      if (!attempt || isClosedSignup(attempt)) return;
      if (attempt.status === "setup_ready") {
        if (exhausted) await safelyNotifySignupOperations(attempt.payload, { state: "customer_followup_failed",
          record: listSignupDashboardRecords().find(item => item.signupAttemptId === job.eventKey), reasonCode: code,
          detail: "The saved finalization job needs reconciliation. Check existing receipts before resending anything." });
        return;
      }
      if (!exhausted) {
        await updateSignupAttempt(attempt.payload, { status: "provisioning", stage: uncertain ? "reconciling" : "queued", reviewRequired: false,
          lastErrorCode: code, detail: "Your signup is saved; checking its existing setup before continuing." });
        return;
      }
      const pending = await prisma.pendingSignupVerification.findUnique({ where: { tokenHash: job.tokenHash } });
      if (pending?.verifiedAt && !pending.usedAt && !pending.supersededAt && new Date(pending.expiresAt).getTime() > Date.now()) {
        await retainPendingSignupRecoveryPayload({ tokenHash: job.tokenHash, record: pending, payload: attempt.payload, reviewReasons: [code] });
      }
      await updateSignupAttempt(attempt.payload, { status: "setup_error", stage: "needs_attention", reviewRequired: true, lastErrorCode: code });
      const record = upsertSignupDashboardFromPayload(attempt.payload, { status: "setup_error", reviewRequired: true,
        makeError: code, ...makeFailureRecordFields(makeFailureFromError(error || { code })),
        identityVerified: true, smsVerified: Boolean(attempt.payload?.verification?.smsVerified), emailVerified: Boolean(attempt.payload?.verification?.emailVerified) });
      await safelyNotifySignupOperations(attempt.payload, { state: "provisioning_failed", record,
        reasonCode: code, detail: "The saved signup job could not finish. Its resources must be reconciled before retrying." });
    },
  });
}

async function processVerifiedSignupSetup({ record, tokenHash, verificationChannel, job }, ctl) {

    const verifiedAt = new Date(record.verifiedAt || record.claimedAt || Date.now()).toISOString();
    const verificationState = buildVerificationState(
      verificationChannel,
      (record.payload || {}).verification || {},
      verifiedAt
    );
    const payload = compactObject({
      ...(record.payload || {}),
      verifiedAt,
      verification: verificationState,
      security: {
        ...((record.payload || {}).security || {}),
        reviewRequired: signupReviewPolicy(record.reviewReasons).reviewRequired,
        reviewReasons: record.reviewReasons || [],
        contactVerificationCompleted: true,
        verificationChannel,
        ...(verificationChannel === "email" ? { emailVerificationCompleted: true } : {}),
      },
    });

    const verifiedAttempt = await registerSignupAttempt(payload, { status: "provisioning", stage: "provisioning", reviewRequired: signupReviewPolicy(record.reviewReasons).reviewRequired, reviewReasons: record.reviewReasons || [] });
    if (verifiedAttempt?.record?.status === "superseded_duplicate") return;
    assertSignupOpen(verifiedAttempt?.record || {});
    if (job.phase === "queued" && verifiedAttempt?.record?.status === "setup_ready") return;
    if (verifiedAttempt?.record?.status !== "setup_ready") await updateSignupAttempt(payload, {
      status: signupReviewPolicy(record.reviewReasons).reviewRequired ? "review_required" : "provisioning",
      stage: signupReviewPolicy(record.reviewReasons).reviewRequired ? "needs_attention" : "provisioning",
      detail: "Contact verified; continuing the saved signup",
      payload,
      reviewRequired: signupReviewPolicy(record.reviewReasons).reviewRequired,
      reviewReasons: record.reviewReasons || [],
    });
    if (!signupReviewPolicy(record.reviewReasons).reviewRequired && verifiedAttempt?.record?.status !== "setup_ready") {
      const verifiedRecord = upsertSignupDashboardFromPayload(payload, {
        status: "setup_started", identityVerified: true, identityVerifiedAt: verifiedAt,
        verificationChannel, emailVerified: verificationState.emailVerified, smsVerified: verificationState.smsVerified,
        reviewRequired: false, reviewReasons: record.reviewReasons || [],
      });
      if (signupReviewPolicy(record.reviewReasons).advisoryReasons.length) {
        await safelyNotifySignupOperations(payload, { state: "signup_flagged", record: verifiedRecord });
      }
    }

    if (signupReviewPolicy(record.reviewReasons).reviewRequired) {
      await retainPendingSignupRecoveryPayload({ tokenHash, record, payload });
      const reviewRecord = upsertSignupDashboardFromPayload(payload, {
        status: "review_required",
        identityVerified: true,
        identityVerifiedAt: verifiedAt,
        verificationChannel,
        emailVerified: verificationState.emailVerified,
        emailVerifiedAt: verificationState.emailVerified ? verifiedAt : "",
        smsVerified: verificationState.smsVerified,
        smsVerifiedAt: verificationState.smsVerified ? verifiedAt : "",
        reviewRequired: true,
        reviewReasons: record.reviewReasons,
      });
      await safelyNotifySignupOperations(payload, {
        state: "review_required",
        detail: "Verified signup held before provisioning",
        record: reviewRecord,
      });
      console.warn("[signup:security] contact verified but signup held for review", {
        reviewReasons: record.reviewReasons,
        emailHash: hashKey(record.ownerEmail),
      });
      return { state: "needs_attention", failureCode: "SIGNUP_REVIEW_REQUIRED" };
    }

    let makeResult;
    try {
      makeResult = await ctl.handoff(
        beforeDispatch => sendMakeSignupCompleted(payload, { resumeExistingOnly: true, beforeDispatch }),
        () => reconcileCompletedMakeSignup(payload)
      );
    } catch (error) {
      if (error.code === "SIGNUP_JOB_LEASE_LOST") throw error;
      if (error.signupHandoffUncertain || error.code === "SIGNUP_HANDOFF_OUTCOME_UNCERTAIN") throw error;
      // The worker alone proves this transient database error happened before
      // dispatch admission. Its existing budget/backoff may retry preparation;
      // uncertain or completed provider actions never gain that permission.
      if (isPreHandoffDatabaseRetry(error)) throw error;
      const providerFailure = makeFailureFromError(error);
      await retainPendingSignupRecoveryPayload({ tokenHash, record, payload, reviewReasons: ["provisioning_unreachable"] });
      const failedRecord = upsertSignupDashboardFromPayload(payload, {
        status: "setup_error",
        identityVerified: true,
        identityVerifiedAt: verifiedAt,
        verificationChannel,
        emailVerified: verificationState.emailVerified,
        emailVerifiedAt: verificationState.emailVerified ? verifiedAt : "",
        smsVerified: verificationState.smsVerified,
        smsVerifiedAt: verificationState.smsVerified ? verifiedAt : "",
        makeStatus: Number(error?.upstreamStatus) || 0,
        makeError: error?.code || "MAKE_SIGNUP_FAILED",
        ...makeFailureRecordFields(providerFailure),
      });
      await updateSignupAttempt(payload, {
        status: "setup_error", stage: "needs_attention", reviewRequired: true,
        lastErrorCode: error?.code || "MAKE_SIGNUP_FAILED",
        detail: "Contact verified, but provisioning needs a guarded retry",
      });
      const telegramAlert = await safelyNotifySignupOperations(payload, {
        state: "provisioning_failed",
        detail: "Verified signup could not reach provisioning",
        record: failedRecord,
        providerFailure,
        diagnosticOperationId: error.signupDiagnosticOperationId,
      });
      if (telegramAlert?.sent || telegramAlert?.queued || telegramAlert?.duplicate || telegramAlert?.reason === "already_alerted") {
        error.telegramIncidentHandled = true;
      }
      return { state: "needs_attention", failureCode: providerFailure.providerCode || "MAKE_SIGNUP_FAILED" };
    }
    if (makeResult.existingSignup) return { state: "existing_setup_resumed" };
    const makeData = makeResult.data || {};
    const makeAssessment = classifyMakeSignupResponse(makeResult.body, makeData);
    if (!makeAssessment.complete) {
      await retainPendingSignupRecoveryPayload({
        tokenHash,
        record,
        payload,
        reviewReasons: [makeAssessment.code || "provisioning_incomplete"],
      });
      const incompleteRecord = upsertSignupDashboardFromPayload(payload, {
        status: "setup_error",
        identityVerified: true,
        identityVerifiedAt: verifiedAt,
        verificationChannel,
        emailVerified: verificationState.emailVerified,
        emailVerifiedAt: verificationState.emailVerified ? verifiedAt : "",
        smsVerified: verificationState.smsVerified,
        smsVerifiedAt: verificationState.smsVerified ? verifiedAt : "",
        makeStatus: makeResult.status,
        makeError: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        makeResponseKind: makeAssessment.kind,
        ...makeFailureRecordFields(makeAssessment),
        makeEventKey: makeResult.eventKey,
        makeRequestId: makeResult.requestId,
        makeDurationMs: makeResult.durationMs,
      });
      await updateSignupAttempt(payload, {
        status: "setup_error", stage: "needs_attention", reviewRequired: true,
        lastErrorCode: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        detail: "Contact verified, but the provisioning result was incomplete",
      });
      await safelyNotifySignupOperations(payload, {
        state: "provisioning_failed",
        detail: `Verified signup response was ${makeAssessment.kind}`,
        record: incompleteRecord,
        makeAssessment,
        diagnosticOperationId: makeResult.diagnosticOperationId,
      });
      console.error("[signup:verification] Make webhook did not complete after contact verification", {
        status: makeResult.status,
        providerCode: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE",
        emailHash: hashKey(record.ownerEmail),
      });
      return { state: "needs_attention", failureCode: makeAssessment.providerCode || makeAssessment.code || "MAKE_SIGNUP_INCOMPLETE" };
    }

    const phoneProvisioning = await inspectSignupPhoneProvisioning(makeData, makeResult.body);
    const twilioPhoneNumber = phoneProvisioning.status === "ready" ? phoneProvisioning.e164 : "";
    if (phoneProvisioning.status === "ready") {
      await pendingSignupVerifications.completeHash(tokenHash);
    } else {
      await retainPendingSignupRecoveryPayload({
        tokenHash,
        record,
        payload,
        reviewReasons: [phoneProvisioning.code || "phone_provisioning_not_ready"],
      });
    }
    const provisionedRecord = upsertSignupDashboardFromPayload(payload, {
      status: phoneProvisioning.status === "ready" ? "setup_ready" : `provisioning_${phoneProvisioning.status}`,
      identityVerified: true,
      identityVerifiedAt: verifiedAt,
      verificationChannel,
      emailVerified: verificationState.emailVerified,
      emailVerifiedAt: verificationState.emailVerified ? verifiedAt : "",
      smsVerified: verificationState.smsVerified,
      smsVerifiedAt: verificationState.smsVerified ? verifiedAt : "",
      makeStatus: makeResult.status,
      makeResponseKind: makeAssessment.kind,
      ...makeFailureRecordFields({}),
      makeEventKey: makeResult.eventKey,
      makeRequestId: makeResult.requestId,
      makeDurationMs: makeResult.durationMs,
      twilioPhoneNumber,
      vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId,
      vapiAssistantId: makeAssessment.vapiAssistantId,
      phoneProvisioningStatus: phoneProvisioning.status,
      phoneProvisioningCode: phoneProvisioning.code,
    });
    await updateSignupAttempt(payload, {
      status: phoneProvisioning.status === "ready" ? "setup_ready" : "setup_error",
      stage: phoneProvisioning.status === "ready" ? "ready" : "needs_attention",
      assignedPhone: twilioPhoneNumber || null,
      vapiPhoneNumberId: makeAssessment.vapiPhoneNumberId || null,
      vapiAssistantId: makeAssessment.vapiAssistantId || null,
      reviewRequired: phoneProvisioning.status !== "ready",
      lastErrorCode: phoneProvisioning.status === "ready" ? null : phoneProvisioning.code || "PHONE_PROVISIONING_NOT_READY",
      completedAt: phoneProvisioning.status === "ready" ? new Date() : null,
    });
    await safelyNotifySignupOperations(payload, {
      state: phoneProvisioning.status === "ready" ? "provisioning_ready" : "provisioning_failed",
      detail: phoneProvisioning.status === "ready" ? "Phone and assistant verified" : phoneProvisioning.code,
      record: provisionedRecord,
    });
    if (phoneProvisioning.status === "ready") {
      await ctl.assertLease();
      await attachNoCardStripeTrialToSignup(payload, { makeStatus: makeResult.status, twilioPhoneNumber });
    }
    const forwardingSetup = phoneProvisioning.status === "ready"
      ? await ctl.memoize("forwarding", () => prepareForwardingSetupForProvisionedSignup(payload, provisionedRecord, twilioPhoneNumber))
      : null;
    let completionDelivery = null;
    if (phoneProvisioning.status === "ready") {
      await ctl.assertLease();
      completionDelivery = await deliverAndRecordSignupCompletion({
        signupAttemptId:provisionedRecord.signupAttemptId,
        prisma,
        dispatchIdentity: provisionedRecord.businessId || provisionedRecord.signupAttemptId || buildMakeSignupEventKey(payload),
        ownerPhone: provisionedRecord.ownerPhone || payload?.owner?.phone,
        ownerEmail: provisionedRecord.ownerEmail || payload?.owner?.email,
        ownerName: provisionedRecord.ownerName || payload?.owner?.name,
        businessName: provisionedRecord.businessName || payload?.business?.name,
        assignedPhone: twilioPhoneNumber,
        dashboardUrl: `${FRONTEND_APP_URL}/#/dashboard`,
        forwardingSetupUrl: forwardingSetup?.setupUrl || "",
        priorStatus: provisionedRecord.setupFollowupStatus,
        priorChannels: provisionedRecord.setupFollowupChannels,
        priorErrors: provisionedRecord.setupFollowupErrors,
        sendSms: ({ to, message }) => sendSmsViaTwilio({
          to,
          message,
          env: getVapiVoiceSignupSmsEnvironment(),
        }),
        sendEmail: sendSignupCompletionEmail,
      });
      await recordForwardingSetupSmsDelivery(forwardingSetup, completionDelivery);
      const deliveryRecord = upsertSignupDashboardRecord({
        ...latestCompletionSignup(provisionedRecord.signupAttemptId),
        setupFollowupStatus: completionDelivery.status,
        setupFollowupChannels: completionDelivery.channels,
        setupFollowupErrors: completionDelivery.errors,
        setupFollowupAttemptedAt: new Date().toISOString(),
        setupFollowupSentAt: completionDelivery.channels.length ? new Date().toISOString() : "",
      });
      if (["failed", "partial"].includes(completionDelivery.status)) {
        const errorCodes = completionDelivery.errors.map((item) => item.code).filter(Boolean);
        await safelyNotifySignupOperations(payload, {
          state: completionDelivery.status === "failed" ? "customer_followup_failed" : "customer_followup_partial",
          detail: completionDelivery.status === "failed"
            ? "Setup completed, but the assigned-number follow-up could not be delivered"
            : `Setup completed, but follow-up delivery was partial (${completionDelivery.channels.join(", ") || "no successful channel"})`,
          reasonCode: errorCodes[0] || "SIGNUP_COMPLETION_DELIVERY_FAILED",
          record: deliveryRecord,
        });
      }
    }
    // Show the assigned number here first. Forwarding is a customer-selected
    // Continue action, not an automatic redirect that bypasses this screen.
    return {
      ok: phoneProvisioning.status === "ready",
      ...(phoneProvisioning.status === "ready" ? {} : { failureCode: phoneProvisioning.code || "PHONE_PROVISIONING_NOT_READY" }),
      title: phoneProvisioning.status === "ready" ? "Your setup is ready" : "Contact verified, number setup needs attention",
      body: phoneProvisioning.status === "ready"
        ? `Your contact details are verified. Your assigned number is ready to test${completionDelivery?.status === "failed" ? ", but we could not deliver the separate follow-up message" : ""}.`
        : phoneProvisioning.message,
      assignedPhone: twilioPhoneNumber,
      forwardingSetupUrl: forwardingSetup?.setupUrl || "",
    };
}

app.post(
  "/api/payments/create-checkout-session",
  enforcePublicRouteRateLimit("stripe-checkout", STRIPE_CHECKOUT_IP_MAX_REQUESTS),
  asyncRoute(async (req, res) => {
    return res.status(409).json({
      error: "Start the 14-day free trial first. Secure Stripe Checkout becomes available from the customer dashboard after the trial ends.",
      code: "TRIAL_FIRST_CHECKOUT_AFTER_EXPIRY",
    });
  })
);

app.get(
  "/api/customer/dashboard",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) {
      return res.status(401).json({ error: "Your dashboard refresh session has expired. Sign in again." });
    }

    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard) {
      clearCustomerDashboardSessionCookie(res);
      return res.status(404).json({ error: "This customer dashboard is no longer available." });
    }

    res.json({ ok: true, dashboard, refreshedAt: new Date().toISOString() });
  })
);

function getForwardingBearerToken(req) {
  const authorization = String(req.headers.authorization || "").trim();
  if (/^Forwarding\s+/i.test(authorization)) return authorization.replace(/^Forwarding\s+/i, "").trim();
  return "";
}

async function requireForwardingSetup(req) {
  const token = getForwardingBearerToken(req);
  if (!token) {
    const error = new Error("A secure forwarding setup link is required.");
    error.statusCode = 401;
    error.code = "FORWARDING_TOKEN_REQUIRED";
    throw error;
  }
  return { token, setup: await getSetupFromToken({ prismaClient: prisma, token }) };
}

// Editing requires two independent, exact scopes: registered-owner login AND
// possession of this business's forwarding link. Neither alone grants edits.
async function requireBusinessEditor(req) {
  const lookupHash = getCustomerDashboardSessionLookupHash(req);
  const match = lookupHash ? findCustomerDashboardSignupByLookupHash(lookupHash) : null;
  if (!match) throw Object.assign(new Error('Verify your registered owner phone before editing business details.'), { statusCode: 401, code: 'BUSINESS_EDITOR_LOGIN_REQUIRED' });
  const { setup } = await requireForwardingSetup(req);
  const signup = match.signup;
  const identity = businessEditorIdentity(signup, setup);
  const attempt = await prisma.signupAttempt.findUnique({ where: { eventKey: signup.signupAttemptId } });
  if (!attempt?.payload || isClosedSignup(attempt) || String(attempt.ownerEmail || '').toLowerCase() !== String(signup.ownerEmail || '').toLowerCase()) {
    throw Object.assign(new Error('The saved verified business answers need support.'), { statusCode: 409, code: 'BUSINESS_EDITOR_SOURCE_UNAVAILABLE' });
  }
  const expected = [
    { matchType: 'assistantId', matchValue: identity.assistantId.toLowerCase() },
    { matchType: 'phoneNumberId', matchValue: identity.phoneNumberId.toLowerCase() },
    { matchType: 'phoneNumber', matchValue: normalizePhoneForMatch(identity.aiNumber) },
  ];
  const mappings = await prisma.vapiBusinessMapping.findMany({ where: { matchValue: { in: expected.map(item => item.matchValue) } } });
  if (expected.some(item => !mappings.some(mapping => mapping.businessId === identity.businessId && mapping.matchType === item.matchType && mapping.matchValue === item.matchValue))
    || mappings.some(mapping => mapping.businessId !== identity.businessId)
    || listSignupDashboardRecords().some(other => !isClosedSignup(other) && other.signupAttemptId !== signup.signupAttemptId
      && (other.vapiAssistantId === identity.assistantId || other.vapiPhoneNumberId === identity.phoneNumberId || normalizePhoneForMatch(other.twilioPhoneNumber || '') === normalizePhoneForMatch(identity.aiNumber)))) {
    throw Object.assign(new Error('This receptionist has conflicting business ownership. Contact support.'), { statusCode: 409, code: 'BUSINESS_EDITOR_IDENTITY_CONFLICT' });
  }
  return { signup, setup, payload: attempt.payload };
}

function assertBusinessEditorRequest(req) {
  if (!req.headers.origin || !isAllowedOrigin(String(req.headers.origin)) || req.headers['x-myaipa-editor'] !== '1'
    || !/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || ''))) {
    throw Object.assign(new Error('Reload the secure editor before saving.'), { statusCode: 403, code: 'BUSINESS_EDITOR_ORIGIN_REQUIRED' });
  }
}

async function assertBusinessEditorLifecycle(signup) {
  const fresh = listSignupDashboardRecords().find(row => row.signupAttemptId === signup.signupAttemptId && row.businessId === signup.businessId);
  const attempt = await prisma.signupAttempt.findUnique({ where: { eventKey: signup.signupAttemptId } });
  if (!fresh || isClosedSignup(fresh) || !attempt || isClosedSignup(attempt)
    || fresh.vapiAssistantId !== signup.vapiAssistantId || fresh.vapiPhoneNumberId !== signup.vapiPhoneNumberId
    || normalizePhoneForMatch(fresh.twilioPhoneNumber) !== normalizePhoneForMatch(signup.twilioPhoneNumber)
    || !['trial', 'paid'].includes(getTrialLifecycle(fresh).state)) {
    throw Object.assign(new Error('This business is not currently available for receptionist updates. Contact support.'), { statusCode: 409, code: 'BUSINESS_EDITOR_LIFECYCLE_BLOCKED' });
  }
  return fresh;
}

async function publishBusinessEditorGate({ signup, gate, assistant, identity }) {
  if (!gate) return;
  const fresh = await assertBusinessEditorLifecycle(signup);
  assertTrialGateOwnership(fresh, gate, listSignupDashboardRecords());
  if (gate.status !== 'active' || gate.assistantId !== identity.assistantId || gate.businessId !== identity.businessId) {
    throw Object.assign(new Error('The protected phone route changed. Contact support.'), { statusCode: 409, code: 'BUSINESS_EDITOR_GATE_CONFLICT' });
  }
  const snapshot = sanitizeTransientAssistant(assistant, { maxDurationSeconds: gate.assistantMaxSeconds || DEFAULT_MAX_CALL_SECONDS });
  if (snapshot.server && typeof snapshot.server === 'object') delete snapshot.server.secret;
  const fingerprint = fingerprintAssistantContent(assistant);
  const next = { ...gate, assistantSnapshot: snapshot, assistantContentFingerprint: fingerprint, assistantSnapshotVerifiedAt: new Date().toISOString() };
  const keys = getTrialGateRuntimeKeys(gate);
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`business-editor-gate:${identity.businessId}`}))::text AS lock_result`;
    const attempt = await tx.signupAttempt.findUnique({ where: { eventKey: identity.signupAttemptId } });
    if (!attempt || isClosedSignup(attempt)) throw Object.assign(new Error('The signup closed during editing.'), { statusCode: 409, code: 'BUSINESS_EDITOR_LIFECYCLE_BLOCKED' });
    for (const key of keys) {
      const row = await tx.runtimeStore.findUnique({ where: { key } });
      if (!row || JSON.stringify(row.data) !== JSON.stringify(gate)) throw Object.assign(new Error('The protected call route changed while saving. Nothing was replaced.'), { statusCode: 409, code: 'BUSINESS_EDITOR_GATE_CONCURRENT_CHANGE' });
    }
    for (const key of keys) await tx.runtimeStore.update({ where: { key }, data: { data: next } });
  }, { timeout: 5000 });
  const verified = await readTrialGateConfiguration({ phoneNumberId: identity.phoneNumberId, phoneNumber: { number: identity.aiNumber } });
  if (verified?.assistantContentFingerprint !== fingerprint || fingerprintAssistantContent(verified?.assistantSnapshot || {}) !== fingerprint) {
    throw Object.assign(new Error('The protected route update could not be confirmed.'), { statusCode: 502, code: 'BUSINESS_EDITOR_GATE_READBACK_FAILED' });
  }
}

app.post('/api/admin/vapi/refresh-trial-snapshot', requireAdmin, asyncRoute(async (req, res) => {
  assertBusinessEditorRequest(req); // Trusted origin, JSON and a non-simple anti-CSRF header.
  const result = await publishTrialSnapshot({ input: req.body, signups: listSignupDashboardRecords(),
    getAssistant: id => requestVapiResource(`assistant/${encodeURIComponent(id)}`),
    getPhone: id => requestVapiResource(`phone-number/${encodeURIComponent(id)}`),
    getCalls: async id => {
      const payload = await requestVapiResource(`call?assistantId=${encodeURIComponent(id)}&limit=1000`);
      if (payload?.hasMore || payload?.nextCursor || payload?.pagination?.nextCursor) return null;
      return Array.isArray(payload) ? payload : payload?.calls || payload?.results || payload?.data;
    },
    assertLifecycle: assertBusinessEditorLifecycle, readGate: readTrialGateConfiguration,
    publishGate: publishBusinessEditorGate, fingerprint: fingerprintAssistantContent });
  res.setHeader('Cache-Control', 'no-store');res.json(result);
}));

app.get('/api/customer/dashboard/business-details', enforcePublicRouteRateLimit('business-details-view', 30), asyncRoute(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const context = await requireBusinessEditor(req);
  res.json(await readBusinessDetails({ prisma, ...context }));
}));

app.patch('/api/customer/dashboard/business-details', enforcePublicRouteRateLimit('business-details-save', 10), asyncRoute(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  assertBusinessEditorRequest(req);
  const context = await requireBusinessEditor(req);
  const result = await updateBusinessDetails({ prisma, ...context, input: req.body,
    api: (resource, options) => requestVapiResource(resource, { ...options, readRetries: false }),
    gateWebhookUrl: TRIAL_USAGE_GATE_WEBHOOK_URL,
    assertLifecycle: () => assertBusinessEditorLifecycle(context.signup),
    readGate: () => readTrialGateConfiguration({ phoneNumberId: context.signup.vapiPhoneNumberId, phoneNumber: { number: context.signup.twilioPhoneNumber } }),
    publishGate: values => publishBusinessEditorGate({ ...values, signup: context.signup }),
    // Do not rewrite the original signup identity or transfer old sample-text
    // proof to new content. The separately verified revision is authoritative.
  });
  res.json(result);
}));

app.get(
  "/api/forwarding/setup",
  enforcePublicRouteRateLimit("forwarding-setup-view", 60),
  asyncRoute(async (req, res) => {
    const { setup } = await requireForwardingSetup(req);
    await recordForwardingEvent(prisma, setup.id, "forwarding_setup_opened", {}, `${setup.id}:opened`);
    res.json({ ok: true, forwarding: sanitizeForwardingSetup(setup) });
  })
);

app.put(
  "/api/forwarding/setup/selections",
  enforcePublicRouteRateLimit("forwarding-selections", 30),
  asyncRoute(async (req, res) => {
    const { setup } = await requireForwardingSetup(req);
    const updated = await updateForwardingSelections({ prismaClient: prisma, setup, carrier: req.body?.carrier, lineType: req.body?.lineType });
    res.json({ ok: true, forwarding: sanitizeForwardingSetup(updated) });
  })
);

app.post(
  "/api/forwarding/setup/activation-opened",
  enforcePublicRouteRateLimit("forwarding-activation", 30),
  asyncRoute(async (req, res) => {
    const { setup } = await requireForwardingSetup(req);
    const updated = await markDialerOpened({ prismaClient: prisma, setup });
    res.json({ ok: true, forwarding: sanitizeForwardingSetup(updated) });
  })
);

app.post(
  "/api/forwarding/setup/verify",
  enforcePublicRouteRateLimit("forwarding-verification", 10),
  // Cached clients receive a clear retirement response without accessing setup
  // records, creating an attempt, or contacting an outbound calling provider.
  (_req, res) => res.status(410).json(FORWARDING_TEST_CALLS_DISABLED)
);

app.post(
  "/api/webhooks/twilio/forwarding-verification-status",
  forwardingVerificationCallbackProcessRateLimiter,
  enforcePublicRouteRateLimit("forwarding-verification-callback", 120),
  express.urlencoded({ extended: false, limit: "8kb" }),
  asyncRoute(async (req, res) => {
    if (!verifyTwilioWebhookRequest(req, process.env, { configuredUrl: FORWARDING_VERIFICATION_STATUS_CALLBACK_URL })) {
      return res.status(401).json({ error: "Invalid verification-call webhook signature." });
    }
    const replayClaim = await claimTwilioWebhookRequest(req, "forwarding_verification_status");
    if (replayClaim.invalid) return res.status(400).json({ error: "Twilio call SID and status are required." });
    if (replayClaim.duplicate) return res.status(204).end();
    if (!replayClaim.claimed) return res.status(503).json({ error: "Webhook replay protection is unavailable." });
    try {
      await applyVerificationStatusCallback({ prismaClient: prisma, callSid: req.body?.CallSid, callStatus: req.body?.CallStatus, answeredBy: req.body?.AnsweredBy });
      if (!await completeWebhookEvent(replayClaim)) {
        throw Object.assign(new Error("The forwarding-status replay claim could not be completed."), {
          code: "TWILIO_WEBHOOK_REPLAY_COMPLETE_FAILED",
          status: 503,
        });
      }
      return res.status(204).end();
    } catch (error) {
      await releaseWebhookEvent(replayClaim);
      throw error;
    }
  })
);

app.post(
  "/api/customer/dashboard/forwarding/setup-link",
  enforcePublicRouteRateLimit("forwarding-dashboard-link", 30),
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    const match = lookupHash ? findCustomerDashboardSignupByLookupHash(lookupHash) : null;
    if (!match) return res.status(401).json({ error: "Sign in again to protect your missed calls." });
    const signup = match.signup;
    let setup = await prisma.callForwardingSetup.findFirst({ where: { assignedMyAiPaNumber: normalizePhoneForMatch(signup.twilioPhoneNumber || "") }, orderBy: { updatedAt: "desc" } });
    if (!setup && signup.twilioPhoneNumber) {
      const prepared = await prepareForwardingSetupForProvisionedSignup({
        business: { name: signup.businessName, phone: signup.businessPhone },
        owner: { email: signup.ownerEmail, phone: signup.ownerPhone },
        source: { app: signup.signupSource || "dashboard" },
        aiAssistant: { carrier: signup.forwardingCarrier, lineType: signup.forwardingLineType },
      }, signup, signup.twilioPhoneNumber);
      setup = prepared.setup;
    }
    if (!setup) return res.status(409).json({ error: "Your My AI PA number must finish provisioning before forwarding setup." });
    const shortLink = await issueShortSetupToken({ prismaClient: prisma, setup });
    res.json({ ok: true, url: `${FRONTEND_APP_URL}/#/f/${encodeURIComponent(shortLink.token)}`, forwarding: sanitizeForwardingSetup(shortLink.setup) });
  })
);

app.post(
  "/api/customer/dashboard/agent-test",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    const match = lookupHash ? findCustomerDashboardSignupByLookupHash(lookupHash) : null;
    if (!match) return res.status(401).json({ error: "Sign in again before running the agent test." });
    const signup = match.signup;
    const lastAttemptAt = Date.parse(signup.agentTestLastAttemptAt || 0);
    if (Number.isFinite(lastAttemptAt) && Date.now() - lastAttemptAt < 60_000) {
      return res.status(429).json({ error: "The test just ran. Wait one minute before sending the two samples again." });
    }
    upsertSignupDashboardRecord({ ownerEmail: signup.ownerEmail, agentTestLastAttemptAt: new Date().toISOString() });
    const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
    const vapiNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
    const vapiPhone = vapiNumbers.find((record) => normalizePhoneForMatch(getVapiPhoneNumber(record)) === aiNumber);
    if (!vapiPhone?.id) {
      return res.status(409).json({
        error: "The testing station cannot find this AI number in Vapi yet.",
        code: "AGENT_TEST_PHONE_RECORD_MISSING",
      });
    }
    try {
      const result = await testSignupAgentBeforeDelivery({ signup, vapiPhone, force: true });
      const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
      return res.status(result.readiness?.passed ? 200 : 202).json({
        ok: true,
        passed: result.readiness?.passed === true,
        pending: result.pending === true,
        stage: result.stage || "",
        agentTesting: result.readiness,
        dashboard,
      });
    } catch (error) {
      const code = String(error?.providerSignal || error?.providerCode || error?.code || "AGENT_TEXT_TEST_FAILED").slice(0, 120);
      safelyNotifyRuntimeFailure(error, {
        area: "customer agent testing station",
        operation: "rerun protected owner and customer sample texts",
        whatFailed: "The customer's agent did not pass its dashboard text test",
        impact: "The assistant remains in testing and should not receive forwarded customer calls.",
        snapshot: { "AI number ending": aiNumber.slice(-4), "Failure code": code },
        lastCheckpoint: "The test station checked the assigned number, assistant binding, business mapping, and protected SMS route.",
        nextAction: code === "TWILIO_BILLING_RESTRICTED"
          ? "Restore the Twilio balance or billing status, then rerun the test station."
          : "Repair the failed provider or routing check, then rerun the test station.",
        dedupeFingerprint: `dashboard-agent-test:${String(signup.vapiAssistantId || "unknown").slice(0, 80)}:${code}`,
      });
      return res.status(Number(error?.statusCode || 502)).json({
        error: code === "TWILIO_BILLING_RESTRICTED"
          ? "Twilio billing blocked the sample texts. Restore the Twilio balance, then run this test again."
          : "The agent did not pass the text test, so it is still safely held in testing.",
        code,
      });
    }
  })
);

app.post(
  "/api/customer/dashboard/billing/setup",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    const match = lookupHash ? findCustomerDashboardSignupByLookupHash(lookupHash) : null;
    if (!match) return res.status(401).json({ error: "Sign in again before opening secure billing." });
    if (!stripe) return res.status(503).json({ error: "Secure billing is temporarily unavailable." });

    const signup = match.signup;
    const subscriptionId = String(signup.subscriptionId || "").trim();
    const customerId = String(signup.customerId || "").trim();
    if (!subscriptionId || !customerId) {
      return res.status(409).json({ error: "Your free trial is still being prepared. Try again shortly." });
    }

    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if ((typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id) !== customerId) {
      const error = new Error("Stripe subscription ownership validation failed.");
      error.statusCode = 409;
      throw error;
    }
    if (isSubscriptionEnding(subscription)) {
      return res.status(409).json({ error: "This subscription is set to end. Contact My AI PA before adding a card.", code: "SUBSCRIPTION_ENDING" });
    }
    const billingState = getTrialPaymentState(subscription);
    if (billingState.calendarProofInvalid) return res.status(409).json({
      error:'This trial requires a calendar-policy check before opening payment setup.',code:'TRIAL_CALENDAR_PROOF_INVALID',
    });
    if (billingState.paymentReady && signup.paymentStatus !== "payment_failed") {
      upsertSignupDashboardFromSubscription(subscription, { paymentMethodReady: true });
      return res.json({ ok: true, alreadyReady: true });
    }
    if (!billingState.checkoutAvailable) {
      const trialEndAt = Number(subscription.trial_end || 0) * 1000;
      return res.status(409).json({
        error: trialCalendarFromSubscription(subscription)
          ? "No card is needed yet. Secure payment setup opens on day 14, with trial service through the end of day 15 in Toronto."
          : "No card is needed yet. Stripe Checkout becomes available after your 14-day free trial ends.",
        code: "TRIAL_STILL_ACTIVE",
        trialEndAt: trialEndAt ? new Date(trialEndAt).toISOString() : null,
      });
    }
    const session = await stripe.checkout.sessions.create(buildTrialPaymentCheckoutParams({
      customerId,
      subscriptionId,
      successUrl: `${FRONTEND_APP_URL}/#/dashboard?billing=ready`,
      cancelUrl: `${FRONTEND_APP_URL}/#/dashboard?billing=cancelled`,
    }));
    upsertSignupDashboardRecord({
      ...signup,
      billingSetupSessionId: session.id,
      billingSetupStartedAt: new Date().toISOString(),
    });
    res.json({ ok: true, checkoutUrl: session.url });
  })
);

app.post(
  "/api/customer/dashboard/billing/cancel-continuation",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    const match = lookupHash ? findCustomerDashboardSignupByLookupHash(lookupHash) : null;
    if (!match) return res.status(401).json({ error: "Sign in again before changing billing." });
    if (!stripe) return res.status(503).json({ error: "Secure billing is temporarily unavailable." });
    const signup = match.signup;
    const subscriptionId = String(signup.subscriptionId || "").trim();
    const customerId = String(signup.customerId || "").trim();
    if (!subscriptionId || !customerId) return res.status(409).json({ error: "No active trial subscription was found." });

    const subscription = await scheduleTrialCancellation({ stripe, subscriptionId, customerId });
    upsertSignupDashboardFromSubscription(subscription, {
      cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
      status: ["canceled", "incomplete_expired"].includes(String(subscription.status || "").toLowerCase())
        ? `subscription_${subscription.status}` : "subscription_cancel_scheduled",
    });
    res.json({ ok: true, cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
      alreadyEnded: ["canceled", "incomplete_expired"].includes(String(subscription.status || "").toLowerCase()) });
  })
);

app.post(
  "/api/customer/dashboard/leads/:leadId/outcome",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Business dashboard not found." });
    const lead = await recordLeadOutcome({
      prisma,
      businessId: dashboard.businessId,
      leadId: req.params.leadId,
      input: { ...(req.body || {}), source: "OWNER_DASHBOARD" },
    });
    let jobber = { skipped: true, reason: "not_requested" };
    if (req.body?.syncToJobber !== false) {
      try {
        jobber = await syncLeadToJobber({ prisma, businessId: dashboard.businessId, leadId: lead.id });
      } catch (error) {
        jobber = { synced: false, error: String(error.message || error).slice(0, 500) };
      }
    }
    res.json({ ok: true, lead: sanitizeCustomerLead(lead), jobber });
  })
);

app.get(
  "/api/customer/dashboard/integrations/jobber/connect",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).send("Your dashboard session has expired. Sign in again.");
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).send("Business dashboard not found.");
    res.redirect(302, getJobberAuthorizationUrl({ businessId: dashboard.businessId }));
  })
);

app.get(
  "/api/integrations/jobber/oauth/callback",
  asyncRoute(async (req, res) => {
    const code = String(req.query.code || "").trim();
    const state = String(req.query.state || "").trim();
    if (!code || !state) return res.status(400).send("Jobber did not return a complete authorization response.");
    await completeJobberOAuth({ prisma, code, state });
    res.redirect(302, `${FRONTEND_APP_URL}/#/dashboard?integration=jobber-connected`);
  })
);

app.post(
  "/api/customer/dashboard/integrations/jobber/disconnect",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Business dashboard not found." });
    await disconnectJobber({ prisma, businessId: dashboard.businessId });
    res.json({ ok: true });
  })
);

app.post(
  "/api/customer/dashboard/integrations/jobber/leads/:leadId/sync",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Business dashboard not found." });
    const result = await syncLeadToJobber({ prisma, businessId: dashboard.businessId, leadId: req.params.leadId });
    res.json({ ok: true, ...result });
  })
);

app.get(
  "/api/customer/dashboard/calendar/connect/:provider",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Your business scheduling profile is not available." });
    const staffMemberId = String(req.query.staffMemberId || "").trim() || null;
    if (staffMemberId && !dashboard.staffMembers.some((member) => member.id === staffMemberId)) {
      return res.status(404).json({ error: "That team member is not available." });
    }
    res.redirect(getAuthorizationUrl({
      businessId: dashboard.businessId,
      staffMemberId,
      provider: req.params.provider,
    }));
  })
);

app.delete(
  "/api/customer/dashboard/calendar/connections/:id",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Your business scheduling profile is not available." });
    await disconnectCalendar({ businessId: dashboard.businessId, connectionId: req.params.id });
    res.json({ ok: true });
  })
);

for (const provider of ["google", "microsoft"]) {
  app.get(
    `/api/calendar/oauth/${provider}/callback`,
    enforcePublicRouteRateLimit(`calendar-oauth-${provider}`, 60),
    asyncRoute(async (req, res) => {
      if (req.query.error) {
        return res.status(400).send(`Calendar connection was cancelled: ${escapeHtml(req.query.error_description || req.query.error)}`);
      }
      await completeOAuthConnection({ state: req.query.state, code: req.query.code, provider });
      const frontend = String(process.env.FRONTEND_APP_URL || process.env.WEBSITE_URL || (process.env.NODE_ENV === "production" ? "https://www.myaipa.ca" : "http://localhost:3000")).replace(/\/+$/, "");
      res.redirect(`${frontend}/#/dashboard?calendar=connected`);
    })
  );
}

app.get(
  "/api/customer/dashboard/calls/:callId/audit",
  asyncRoute(async (req,res)=>{
    const lookupHash=getCustomerDashboardSessionLookupHash(req);
    if(!lookupHash)return res.status(401).json({error:'Your dashboard session has expired. Sign in again.'});
    const dashboard=await getCustomerDashboardByLookupHash(lookupHash),callId=Number(req.params.callId);
    if(!Number.isSafeInteger(callId)||!dashboard?.calls?.some(c=>c.id===callId))return res.status(404).json({error:'Call audit not found.'});
    if(!Number.isSafeInteger(dashboard.businessId)||dashboard.businessId<1)return res.status(404).json({error:'Call audit not found.'});
    const call=await prisma.call.findFirst({where:{id:callId,businessId:dashboard.businessId},include:{caller:true,lead:true}});
    if(!call)return res.status(404).json({error:'Call audit not found.'});
    return postCallIntakeReport.sendAuditDownload(req,res,(await enrichNotificationEvidence(prisma,[call]))[0]);
  })
);

app.get(
  "/api/customer/dashboard/calls/:callId/recording",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    const callId = Number(req.params.callId);
    const visibleCall = Number.isInteger(callId) && dashboard?.calls?.find((call) => call.id === callId);
    if (!visibleCall) return res.status(404).json({ error: "Recording not found." });
    if (!visibleCall.recordingAvailable) return res.status(403).json({ error: "This recording is unavailable or does not have recorded consent." });

    const call = await prisma.call.findUnique({
      where: { id: callId },
      select: { recordingUrl: true, externalProvider: true, externalId: true },
    });
    const headers = { Accept: "audio/*,application/octet-stream" };
    if (req.headers.range) headers.Range = String(req.headers.range).slice(0, 200);
    let recordingUrl;
    let redirect = "error";
    if (call?.externalProvider === "vapi" && call.externalId) {
      if (!VAPI_API_KEY) return res.status(503).json({ error: "Recording access is temporarily unavailable." });
      recordingUrl = new URL(`${VAPI_API_BASE_URL}/call/${encodeURIComponent(call.externalId)}/mono-recording`);
      headers.Authorization = `Bearer ${VAPI_API_KEY}`;
      redirect = "follow";
    } else {
      try {
        recordingUrl = new URL(String(call?.recordingUrl || ""));
      } catch (_err) {
        return res.status(404).json({ error: "Recording not found." });
      }
      const hostname = recordingUrl.hostname.toLowerCase();
      const privateHost = hostname === "localhost" || hostname === "::1" || /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hostname);
      if (recordingUrl.protocol !== "https:" || privateHost) return res.status(502).json({ error: "Recording storage location is invalid." });
    }

    const upstream = await fetch(recordingUrl, { headers, redirect });
    if (!upstream.ok && upstream.status !== 206) return res.status(502).json({ error: "Recording could not be loaded." });

    res.status(upstream.status);
    for (const header of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    const contentType = upstream.headers.get("content-type") || "";
    const extension = /mpeg|mp3/i.test(contentType) ? "mp3" : /wav|wave/i.test(contentType) ? "wav" : "audio";
    res.setHeader("Content-Disposition", `${req.query.download === "1" ? "attachment" : "inline"}; filename="call-${callId}.${extension}"`);
    if (!upstream.body) return res.end();
    Readable.fromWeb(upstream.body).on("error", () => res.destroy()).pipe(res);
  })
);

app.post(
  "/api/customer/dashboard/support/suggest",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const rateLimit = await getSupportSuggestionRateLimitDecision(lookupHash);
    if (rateLimit.blocked) {
      setRetryAfterHeader(res, rateLimit.retryAfterMs);
      return res.status(429).json({ error: "Too many suggestion requests. Wait a few minutes or send the report now." });
    }
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(409).json({ error: "Business setup must finish before support diagnostics are available." });
    const description = sanitizeSupportDescription(req.body?.description);
    if (description.length < 8) return res.status(400).json({ error: "Briefly describe what is not working." });
    const callId = req.body?.callId == null || req.body.callId === "" ? null : Number(req.body.callId);
    const diagnostics = buildCustomerSupportDiagnostics(dashboard, callId, false);
    if (callId != null && !diagnostics.call) return res.status(404).json({ error: "That call is not available in this business dashboard." });
    const analysis = await getCustomerSupportAnalysis({ description, diagnostics });
    res.json({ ok: true, analysis, callLinked: Boolean(diagnostics.call) });
  })
);

app.post(
  "/api/customer/dashboard/support/reports",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const rateLimit = await getSupportReportRateLimitDecision(lookupHash);
    if (rateLimit.blocked) {
      setRetryAfterHeader(res, rateLimit.retryAfterMs);
      return res.status(429).json({ error: "Too many support reports. Wait before sending another report." });
    }
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(409).json({ error: "Business setup must finish before a support report can be sent." });
    const description = sanitizeSupportDescription(req.body?.description);
    if (description.length < 8) return res.status(400).json({ error: "Briefly describe what is not working." });
    const callId = req.body?.callId == null || req.body.callId === "" ? null : Number(req.body.callId);
    const includeSensitiveCallData = Boolean(req.body?.includeSensitiveCallData && callId != null);
    const diagnostics = buildCustomerSupportDiagnostics(dashboard, callId, includeSensitiveCallData);
    if (callId != null && !diagnostics.call) return res.status(404).json({ error: "That call is not available in this business dashboard." });
    diagnostics.request = {
      userAgent: String(req.headers["user-agent"] || "").slice(0, 240),
      contactAllowed: req.body?.contactAllowed !== false,
    };
    const fallback = getRuleBasedSupportAnalysis({ description, diagnostics });
    const analysis = normalizeSubmittedSupportAnalysis(req.body?.analysis || {}, fallback);
    let report = await prisma.supportReport.create({
      data: {
        businessId: dashboard.businessId,
        callId: diagnostics.call?.id || null,
        description,
        aiSummary: analysis.summary,
        likelyCause: analysis.likelyCause,
        suggestions: analysis.suggestions,
        diagnostics,
        includeSensitiveCallData,
        contactAllowed: req.body?.contactAllowed !== false,
        severity: analysis.severity,
      },
      include: { business: { select: { id: true, name: true, phone: true } } },
    });
    let telegramAlert = { sent: false, skipped: true };
    if (report.severity === "HIGH") {
      const supportIncident = buildSupportIncidentInput(report);
      try {
        telegramAlert = await sendSupportTelegramAlert(report);
        if (telegramAlert.sent) {
          report = await prisma.supportReport.update({
            where: { id: report.id },
            data: { telegramAlertedAt: new Date() },
            include: { business: { select: { id: true, name: true, phone: true } } },
          });
        } else {
          const queued = await queueTelegramAlertSafely({
            text: buildIncidentTelegramAlert(supportIncident),
            adminUrl: supportIncident.adminUrl,
            buttonText: supportIncident.buttonText,
            dedupeKey: `support:${report.id}`,
          });
          telegramAlert = { ...telegramAlert, ...queued };
        }
      } catch (error) {
        console.error("[support:telegram] high-priority alert failed", { ticketNumber: getSupportTicketNumber(report.id), message: error?.message || String(error) });
        const queued = await queueTelegramAlertSafely({
          text: buildIncidentTelegramAlert(supportIncident),
          adminUrl: supportIncident.adminUrl,
          buttonText: supportIncident.buttonText,
          dedupeKey: `support:${report.id}`,
        });
        telegramAlert = { sent: false, skipped: false, error: "Telegram alert could not be sent.", ...queued };
      }
    }
    res.status(201).json({
      ok: true,
      ticketNumber: getSupportTicketNumber(report.id),
      status: report.status,
      createdAt: report.createdAt,
      telegramAlert,
    });
  })
);

app.post(
  "/api/customer/dashboard/request-code",
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const email = String(body.email || body.ownerEmail || "").trim();
    const phone = String(body.phone || body.ownerPhone || body.businessPhone || "").trim();
    const rateLimit = await getCustomerDashboardRateLimitDecision(req, { email, phone });

    if (rateLimit.blocked) {
      setRetryAfterHeader(res, rateLimit.retryAfterMs);
      return res.status(429).json({ error: "Too many dashboard lookup attempts. Wait a few minutes and try again." });
    }

    if (!email || !isValidEmailAddress(email) || !phone) {
      return res.status(400).json({ error: "Enter the signup email and phone number for this business." });
    }

    const signup = findCustomerDashboardSignup({ email, phone });
    if (!signup) {
      return res.status(404).json({ error: "We could not send a code. Check the signup email and phone number." });
    }

    const lookupHash = getCustomerDashboardLookupHash(email, phone);
    const code = await createCustomerDashboardLoginCode(lookupHash);
    const destination = signup.ownerPhone || signup.businessPhone;
    const sms = await sendSmsViaTwilio({
      to: destination,
      message: `Your My AI PA dashboard code is ${code}. It expires in 10 minutes. Do not share this code.`,
    });
    if ((!sms.mocked && (!sms.sid || ["failed", "undelivered", "canceled"].includes(String(sms.status).toLowerCase())))
      || (sms.mocked && process.env.NODE_ENV === "production")) {
      return res.status(502).json({ error: "The text provider did not accept your sign-in code. Please contact support before trying again." });
    }
    res.status(202).json({
      ok: true,
      codeSent: true,
      destination: maskCustomerDashboardPhone(destination),
      expiresInSeconds: Math.floor(CUSTOMER_DASHBOARD_CODE_TTL_MS / 1000),
      ...(sms.mocked && process.env.NODE_ENV !== "production" ? { devCode: code } : {}),
    });
  })
);

app.post(
  "/api/customer/dashboard/verify-code",
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const email = String(body.email || body.ownerEmail || "").trim();
    const phone = String(body.phone || body.ownerPhone || body.businessPhone || "").trim();
    const code = String(body.code || "").replace(/\D/g, "");
    if (!email || !isValidEmailAddress(email) || !phone || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: "Enter the six-digit code sent to the registered phone." });
    }

    const signup = findCustomerDashboardSignup({ email, phone });
    if (!signup) return res.status(401).json({ error: "The code is invalid or has expired." });
    const lookupHash = getCustomerDashboardLookupHash(email, phone);
    const verification = await verifyCustomerDashboardLoginCode(lookupHash, code);
    if (!verification.ok) {
      return res.status(401).json({
        error: verification.reason === "attempts"
          ? "Too many incorrect attempts. Request a new code."
          : "The code is invalid or has expired.",
      });
    }

    const dashboard = await getCustomerDashboard({ email, phone });
    if (!dashboard) return res.status(404).json({ error: "This customer dashboard is no longer available." });
    setCustomerDashboardSessionCookie(res, createCustomerDashboardSessionToken({ email, phone }));
    res.json({ ok: true, dashboard, refreshedAt: new Date().toISOString() });
  })
);

app.post(
  "/api/customer/dashboard/appointments/:id/respond",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) {
      return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    }
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard) {
      clearCustomerDashboardSessionCookie(res);
      return res.status(404).json({ error: "This customer dashboard is no longer available." });
    }
    if (!dashboard.businessId) {
      return res.status(409).json({ error: "Your business setup must finish before appointment requests can be managed." });
    }
    const body = req.body || {};
    const result = await respondToAppointment({
      appointmentId: req.params.id,
      businessId: dashboard.businessId,
      action: body.action,
      confirmedStart: body.confirmedStart,
      ownerNote: body.ownerNote,
      ownerEmail: dashboard.signup?.ownerEmail,
      ownerPhone: dashboard.signup?.ownerPhone,
      staffMemberId: body.staffMemberId,
      publicBaseUrl: getPublicBaseUrl(req),
    });
    res.json({
      ok: true,
      unchanged: Boolean(result.unchanged),
      appointment: sanitizeCustomerAppointment(result.appointment),
      calendarUrl: result.calendarUrl || "",
      proposalUrl: result.proposalUrl || "",
      customerAcceptanceRequired: Boolean(result.customerAcceptanceRequired),
      calendarSync: result.calendarSync || null,
      notifications: result.notifications || [],
    });
  })
);

app.put(
  "/api/customer/dashboard/scheduling",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Your business scheduling profile is not available." });
    const settings = await updateSchedulingSettings({
      businessId: dashboard.businessId,
      bookingHours: req.body?.bookingHours,
      bufferMinutes: req.body?.bufferMinutes,
      reminderHours: req.body?.reminderHours,
      calendarBookingMode: req.body?.calendarBookingMode,
    });
    res.json({ ok: true, scheduling: getSchedulingSettings(settings) });
  })
);

app.post(
  "/api/customer/dashboard/staff",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Your business scheduling profile is not available." });
    const staffMember = await createStaffMember({ businessId: dashboard.businessId, ...(req.body || {}) });
    res.status(201).json({ ok: true, staffMember });
  })
);

app.delete(
  "/api/customer/dashboard/staff/:id",
  asyncRoute(async (req, res) => {
    const lookupHash = getCustomerDashboardSessionLookupHash(req);
    if (!lookupHash) return res.status(401).json({ error: "Your dashboard session has expired. Sign in again." });
    const dashboard = await getCustomerDashboardByLookupHash(lookupHash);
    if (!dashboard?.businessId) return res.status(404).json({ error: "Your business scheduling profile is not available." });
    const staffMember = await deactivateStaffMember({ businessId: dashboard.businessId, staffMemberId: req.params.id });
    res.json({ ok: true, staffMember });
  })
);

app.post("/api/customer/dashboard", (_req, res) => {
  res.status(426).json({ error: "A one-time code is required. Request a dashboard sign-in code first." });
});

app.post("/api/customer/dashboard/logout", (req, res) => {
  clearCustomerDashboardSessionCookie(res);
  res.status(204).end();
});

registerOwnerLinkRoutes({
  app, prisma,
  getConfig: () => ({ adminPassword: getAdminPassword(), sessionSecret: process.env.ADMIN_SESSION_SECRET,
    totpEnabled: Boolean(ADMIN_TOTP_SECRET) }),
  setSession: res => setAdminSessionCookie(res, createAdminSessionToken()),
  rateLimiters: [adminLoginProcessRateLimiter, enforcePublicRouteRateLimit("admin-owner-signin", ADMIN_LOGIN_IP_MAX_REQUESTS)],
  audit: req => recordAdminAuditEvent({ prisma, action: "admin_owner_link_login", outcome: "success",
    actorHash: getAdminActorHash(req), details: { method: "one_use_link" } }),
});

app.post(
  "/api/admin/login",
  adminLoginProcessRateLimiter,
  enforcePublicRouteRateLimit("admin-login", ADMIN_LOGIN_IP_MAX_REQUESTS),
  asyncRoute(async (req, res) => {
    const actorHash = getAdminActorHash(req);
    if (!hasValidAdminPassword(req, { allowBody: true })) {
      await recordAdminAuditEvent({ prisma, action: "admin_login", outcome: "denied", actorHash, details: { reason: "invalid_password" } });
      return res.status(401).json({ error: "Invalid admin password." });
    }
    if (ADMIN_TOTP_SECRET && !verifyTotpCode(ADMIN_TOTP_SECRET, req.body?.mfaCode)) {
      await recordAdminAuditEvent({ prisma, action: "admin_login", outcome: "denied", actorHash, details: { reason: req.body?.mfaCode ? "invalid_mfa" : "mfa_required" } });
      return res.status(401).json({
        error: req.body?.mfaCode ? "Invalid authenticator code." : "Authenticator code required.",
        code: "ADMIN_MFA_REQUIRED",
        mfaRequired: true,
      });
    }
    setAdminSessionCookie(res, createAdminSessionToken());
    await recordAdminAuditEvent({ prisma, action: "admin_login", outcome: "success", actorHash, details: { mfaUsed: Boolean(ADMIN_TOTP_SECRET) } });
    res.json({ ok: true, mfaEnabled: Boolean(ADMIN_TOTP_SECRET) });
  })
);

app.get(
  "/api/admin/session",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, mfaEnabled: Boolean(ADMIN_TOTP_SECRET) });
  })
);

app.post(
  "/api/admin/outreach/generate",
  adminOutreachProcessRateLimiter,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const actorHash = getAdminActorHash(req);
    try {
      const outreachPackage = await createBusinessOutreachPackage(req.body || {}, {
        baseUrl: getPublicBaseUrl(req),
        dataDir,
        fetchWebsite: fetchPublicWebsite,
        nodeEnv: process.env.NODE_ENV,
        openAiApiKey: process.env.OPENAI_API_KEY,
      });
      saveOutreachPackage(outreachPackage, { dataDir });
      await recordAdminAuditEvent({
        prisma,
        action: "generate_outreach_package",
        outcome: "success",
        actorHash,
        targetType: "outreach_package",
        targetId: outreachPackage.id,
        details: {
          businessHash: hashKey(outreachPackage.business.name).slice(0, 24),
          websiteContextFetched: outreachPackage.analysis.website_context_fetched,
          qualityPassed: outreachPackage.quality.passed,
        },
      });
      return res.status(201).json({ ok: true, package: outreachPackage });
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "generate_outreach_package",
        outcome: "failed",
        actorHash,
        targetType: "outreach_package",
        details: { code: error?.code || "generation_failed" },
      });
      throw error;
    }
  })
);

app.post(
  "/api/admin/outreach/send-test",
  adminOutreachProcessRateLimiter,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const actorHash = getAdminActorHash(req);
    const packageId = String(req.body?.packageId || "").trim();
    try {
      const sent = await sendStoredOutreachPackage({
        packageId,
        to: req.body?.to,
        confirmation: req.body?.confirmation,
      }, {
        dataDir,
        sendMail: sendOutreachEmailMessage,
      });
      await recordAdminAuditEvent({
        prisma,
        action: "send_test_outreach_email",
        outcome: "success",
        actorHash,
        targetType: "outreach_package",
        targetId: packageId,
        details: {
          recipientHash: hashKey(sent.package.delivery.sent_to).slice(0, 24),
          confirmation: OUTREACH_SEND_CONFIRMATION,
        },
      });
      return res.json({
        ok: true,
        packageId,
        delivery: sent.package.delivery,
        audio: sent.package.audio,
        quality: sent.package.quality,
      });
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "send_test_outreach_email",
        outcome: "failed",
        actorHash,
        targetType: "outreach_package",
        targetId: packageId,
        details: { code: error?.code || "send_failed" },
      });
      throw error;
    }
  })
);

app.post(
  "/api/admin/outreach/import",
  adminOutreachProcessRateLimiter,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const actorHash = getAdminActorHash(req);
    try {
      const outreachPackage = importBusinessOutreachPackage(req.body?.package, req.body?.audioBase64, {
        baseUrl: getPublicBaseUrl(req),
        dataDir,
        nodeEnv: process.env.NODE_ENV,
      });
      await recordAdminAuditEvent({
        prisma,
        action: "import_outreach_package",
        outcome: "success",
        actorHash,
        targetType: "outreach_package",
        targetId: outreachPackage.id,
        details: {
          businessHash: hashKey(outreachPackage.business.name).slice(0, 24),
          audioBytes: outreachPackage.audio.bytes,
          qualityPassed: outreachPackage.quality.passed,
        },
      });
      return res.status(201).json({ ok: true, package: outreachPackage });
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "import_outreach_package",
        outcome: "failed",
        actorHash,
        targetType: "outreach_package",
        details: { code: error?.code || "import_failed" },
      });
      throw error;
    }
  })
);

app.get(
  "/api/admin/attention",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    const runtimeIncidents = await listRuntimeIncidents(runtimeIncidentPath);
    const [attention, auditEvents, receiptHealth] = await Promise.all([
      getOperationalAttentionInbox({
        prisma,
        signups: listSignupDashboardRecords(),
        runtimeIncidents,
      }),
      listAdminAuditEvents({ prisma, limit: 50 }),
      readTwilioReceiptHealth({ prisma }),
    ]);
    const inbox = withTwilioReceiptAttention(attention, receiptHealth);
    res.json({ ok: true, ...inbox, auditEvents });
  })
);

app.get(
  "/api/admin/forwarding-funnel",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    const [setupsByStatus, eventsByType] = await prisma.$transaction([
      prisma.callForwardingSetup.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.callForwardingEvent.groupBy({ by: ["eventType"], _count: { _all: true } }),
    ]);
    res.json({
      ok: true,
      setups: Object.fromEntries(setupsByStatus.map((item) => [String(item.status).toLowerCase(), item._count._all])),
      events: Object.fromEntries(eventsByType.map((item) => [item.eventType, item._count._all])),
      measuredAt: new Date().toISOString(),
    });
  })
);

app.post(
  "/api/admin/attention/actions",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const action = String(req.body?.action || "").trim();
    const targetId = String(req.body?.targetId || "").trim();
    const actorHash = getAdminActorHash(req);
    let result;

    try {
      if (action === "retry_owner_text") {
        const handoff = await prisma.leadHandoff.findUnique({ where: { id: targetId }, select: { id: true, status: true } });
        if (!handoff) return res.status(404).json({ error: "Lead notification was not found." });
        if (!["RETRY_DUE", "ESCALATION_DUE", "FAILED"].includes(handoff.status)) {
          return res.status(409).json({ error: "This notification is no longer in a retryable state." });
        }
        result = await dispatchLeadHandoff(handoff.id, "OWNER");
      } else if (action === "sync_calls") {
        result = await syncVapiCalls({ limit: Math.min(100, VAPI_CALL_LIMIT) });
      } else if (action === "recover_signup") {
        result = await recoverSignupByOperationalTarget(targetId);
      } else if (action === "reject_signup") {
        result = await rejectSignupByOperationalTarget(targetId);
      } else if (action === "archive_signup") {
        result = await archiveSignupRecordByOperationalTarget(targetId);
      } else if (action === "clear_signup_review") {
        result = await clearCompletedSignupReviewByOperationalTarget(targetId);
      } else if (action === "reopen_signup") {
        const signup = listSignupDashboardRecords().find((record) => {
          const identity = String(record.subscriptionId || record.checkoutSessionId || record.ownerEmail || record.businessName || record.signedUpAt || "unknown");
          return hashOperationalTarget(identity) === targetId;
        });
        if (!signup) return res.status(404).json({ error: "Signup record was not found." });
        result = upsertSignupDashboardRecord({
          ...signup,
          previousStatus: signup.status || "unknown",
          status: "manual_review_reopened",
          reviewRequired: true,
          reopenedAt: new Date().toISOString(),
        });
      } else if (action === "resend_signup_verification") {
        const signup = findSignupByOperationalTarget(targetId, listSignupDashboardRecords(), req.body?.signupAttemptId);
        if (!signup) return res.status(404).json({ error: "Signup record was not found." });
        const pendingStore = await readPendingSignupStore();
        const pendingEntry = findPendingSignupForDashboardRecord(signup, pendingStore);
        if (!pendingEntry?.[1]?.payload) {
          return res.status(409).json({ error: "The verification request expired. Reopen the signup and ask the customer to confirm the form again." });
        }
        await pendingSignupVerifications.removeHash(pendingEntry[0]);
        const pending = pendingEntry[1];
        const token = await createPendingSignupVerification({
          payload: pending.payload,
          ownerEmail: pending.ownerEmail,
          businessName: pending.businessName,
          reviewReasons: pending.reviewReasons || [],
          ipHash: pending.ipHash || hashKey(`admin-resend:${targetId}`),
          purpose: pending.purpose === "sms_verification" || signup.smsVerificationRequired
            ? "sms_verification"
            : "email_verification",
        });
        if (pending.purpose === "sms_verification" || signup.smsVerificationRequired) {
          try {
            const sms = await deliverSignupVerificationText({
              ownerPhone: pending.payload?.owner?.phone || signup.ownerPhone,
              businessName: pending.businessName,
              verificationUrl: getSignupVerificationUrl(req, token, "sms"),
            });
            await recordPendingSignupDeliveryChannels(token, ["sms"]);
            result = { sent: true, channel: "sms", providerStatus: sms.status || "queued" };
            upsertSignupDashboardRecord({
              ...signup,
              status: "pending_verification",
              ...verificationDeliveryFields(sms),
              emailVerificationRequired: false,
              smsVerificationRequired: true,
              smsVerificationSentAt: new Date().toISOString(),
              verificationResentAt: new Date().toISOString(),
            });
          } catch (error) {
            await removePendingSignupVerification(token);
            throw error;
          }
        } else {
          const email = await sendSignupVerificationEmail({
            req,
            ownerEmail: pending.ownerEmail,
            ownerName: pending.payload?.owner?.name,
            businessName: pending.businessName,
            token,
          });
          await recordPendingSignupDeliveryChannels(token, ["email"]);
          result = { sent: Boolean(email.sent), channel: "email" };
          upsertSignupDashboardRecord({
            ...signup,
            status: "pending_email_verification",
            emailVerificationSentAt: new Date().toISOString(),
            verificationResentAt: new Date().toISOString(),
          });
        }
      } else if (action === "acknowledge_runtime_incident") {
        result = await acknowledgeRuntimeIncident(runtimeIncidentPath, targetId);
        if (!result.acknowledged) {
          if (result.reason === "not_found") return res.status(404).json({ error: "This incident is no longer active." });
          if (result.reason === "invalid_incident_id") return res.status(400).json({ error: "The incident reference is invalid." });
          return res.status(503).json({ error: "The incident could not be acknowledged. Try again after checking storage health." });
        }
      } else {
        return res.status(400).json({ error: "Choose a supported recovery action." });
      }

      await recordAdminAuditEvent({
        prisma,
        action,
        outcome: "success",
        actorHash,
        targetType: action === "retry_owner_text"
          ? "lead_handoff"
          : action === "acknowledge_runtime_incident"
            ? "runtime_incident"
            : ["recover_signup", "reject_signup", "archive_signup", "clear_signup_review", "reopen_signup", "resend_signup_verification"].includes(action) ? "signup" : "calls",
        targetId,
        details: { initiatedFrom: "attention_inbox" },
      });
      const inbox = await getOperationalAttentionInbox({
        prisma,
        signups: listSignupDashboardRecords(),
        runtimeIncidents: await listRuntimeIncidents(runtimeIncidentPath),
      });
      res.json({ ok: true, action, result, inbox });
    } catch (error) {
      await recordAdminAuditEvent({ prisma, action, outcome: "failed", actorHash, targetId, details: { code: error?.code || "action_failed" } });
      throw error;
    }
  })
);

app.get(
  "/api/admin/audit-events",
  requireAdmin,
  asyncRoute(async (req, res) => {
    res.json({ ok: true, events: await listAdminAuditEvents({ prisma, limit: req.query.limit || 100 }) });
  })
);

app.get(
  "/api/admin/support-reports",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const requestedStatus = String(req.query.status || "").toUpperCase();
    const where = ["NEW", "INVESTIGATING", "WAITING_FOR_CUSTOMER", "RESOLVED"].includes(requestedStatus)
      ? { status: requestedStatus }
      : {};
    const reports = await prisma.supportReport.findMany({
      where,
      include: {
        business: { select: { id: true, name: true, phone: true } },
        call: { select: { id: true, startedAt: true, status: true, outcome: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({
      ok: true,
      integrations: {
        githubConfigured: Boolean(GITHUB_SUPPORT_TOKEN && /^[^/\s]+\/[^/\s]+$/.test(GITHUB_SUPPORT_REPO)),
        githubRepo: GITHUB_SUPPORT_REPO,
        telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID),
        codexMode: "prepare",
      },
      reports: reports.map(sanitizeAdminSupportReport),
    });
  })
);

app.patch(
  "/api/admin/support-reports/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const existing = await prisma.supportReport.findUnique({
      where: { id: String(req.params.id || "") },
      include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
    });
    if (!existing) return res.status(404).json({ error: "Support report not found." });
    const requestedStatus = String(req.body?.status || existing.status).toUpperCase();
    if (!["NEW", "INVESTIGATING", "WAITING_FOR_CUSTOMER", "RESOLVED"].includes(requestedStatus)) {
      return res.status(400).json({ error: "Choose a valid support status." });
    }
    const internalNote = sanitizeSupportDescription(req.body?.internalNote ?? existing.internalNote);
    const customerMessage = sanitizeSupportDescription(req.body?.customerMessage ?? existing.customerMessage);
    let report = await prisma.supportReport.update({
      where: { id: existing.id },
      data: {
        status: requestedStatus,
        internalNote: internalNote || null,
        customerMessage: customerMessage || null,
        resolvedAt: requestedStatus === "RESOLVED" ? (existing.resolvedAt || new Date()) : null,
      },
      include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
    });

    let customerNotification = { sent: false, skipped: true };
    if (requestedStatus === "RESOLVED" && existing.status !== "RESOLVED" && report.contactAllowed) {
      try {
        const contact = await getAppointmentOwnerContact(report.businessId);
        if (contact.ownerPhone) {
          const message = `My AI PA support: ${getSupportTicketNumber(report.id)} has been resolved. ${customerMessage || "Open your dashboard to see the update."}`.slice(0, 1500);
          const sms = await sendSmsViaTwilio({ to: contact.ownerPhone, message });
          customerNotification = { sent: true, skipped: false, mocked: Boolean(sms.mocked) };
          report = await prisma.supportReport.update({
            where: { id: report.id },
            data: { customerNotifiedAt: new Date() },
            include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
          });
        }
      } catch (error) {
        console.error("[support:customer-notification] resolution text failed", { ticketNumber: getSupportTicketNumber(report.id), message: error?.message || String(error) });
        customerNotification = { sent: false, skipped: false, error: "Resolution was saved, but the customer text failed." };
      }
    }
    res.json({ ok: true, report: sanitizeAdminSupportReport(report), customerNotification });
  })
);

app.post(
  "/api/admin/support-reports/:id/github-issue",
  requireAdmin,
  asyncRoute(async (req, res) => {
    let report = await prisma.supportReport.findUnique({
      where: { id: String(req.params.id || "") },
      include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
    });
    if (!report) return res.status(404).json({ error: "Support report not found." });
    if (report.githubIssueUrl) return res.json({ ok: true, unchanged: true, report: sanitizeAdminSupportReport(report) });
    const issue = await createGithubSupportIssue(report);
    report = await prisma.supportReport.update({
      where: { id: report.id },
      data: { githubIssueNumber: issue.number, githubIssueUrl: issue.url, githubIssueCreatedAt: new Date() },
      include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
    });
    res.status(201).json({ ok: true, issue, report: sanitizeAdminSupportReport(report) });
  })
);

app.post(
  "/api/admin/support-reports/:id/codex-task",
  requireAdmin,
  asyncRoute(async (req, res) => {
    let report = await prisma.supportReport.findUnique({
      where: { id: String(req.params.id || "") },
      include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
    });
    if (!report) return res.status(404).json({ error: "Support report not found." });
    const wasPrepared = Boolean(report.codexTaskPrompt);
    if (!wasPrepared) {
      const prompt = buildSupportRepairBrief(report);
      report = await prisma.supportReport.update({
        where: { id: report.id },
        data: {
          codexTaskStatus: "PREPARED",
          codexTaskPrompt: prompt,
          codexTaskPreparedAt: new Date(),
          codexTaskUrl: "https://chatgpt.com/codex",
        },
        include: { business: { select: { id: true, name: true, phone: true } }, call: { select: { id: true, startedAt: true, status: true, outcome: true } } },
      });
    }
    res.status(wasPrepared ? 200 : 201).json({ ok: true, report: sanitizeAdminSupportReport(report), task: { status: report.codexTaskStatus, prompt: report.codexTaskPrompt, url: report.codexTaskUrl } });
  })
);

app.post(
  "/api/admin/logout",
  asyncRoute(async (_req, res) => {
    clearAdminSessionCookie(res);
    res.json({ ok: true });
  })
);

app.get(
  "/api/admin/leads",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const where = {};
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    if (req.query.intent) where.intent = String(req.query.intent).toUpperCase();
    if (req.query.urgency) where.urgency = String(req.query.urgency).toUpperCase();
    const leads = await prisma.lead.findMany({
      where,
      include: { caller: true, call: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({ ok: true, leads: leads.map(sanitizeAdminLead) });
  })
);

app.get(
  "/api/admin/lead-handoffs",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await getLeadHandoffDashboard()) });
  })
);

app.get(
  "/api/admin/calls",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const where = {};
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    if (req.query.minDuration) {
      const minDuration = Math.max(0, Number(req.query.minDuration) || 0);
      where.durationSec = { gte: minDuration };
    }
    if (req.query.outcome) where.outcome = String(req.query.outcome).toUpperCase();
    if (req.query.businessId) where.businessId = parsePositiveInt(req.query.businessId, 1);
    const calls = await prisma.call.findMany({
      where,
      include: { caller: true, business: true, notes: { orderBy: { createdAt: "desc" } }, tasks: { orderBy: { createdAt: "desc" } } },
      orderBy: { startedAt: "desc" },
      take: 200,
    });
    res.json({ ok: true, calls: (await enrichNotificationEvidence(prisma, calls)).map(sanitizeAdminCall) });
  })
);

app.get(
  "/api/admin/calls/analytics",
  requireAdmin,
  asyncRoute(async (req, res) => {
    res.json({ ok: true, analytics: await getCompanyCallAnalytics({ days: req.query.days || 30 }) });
  })
);

app.get(
  "/api/admin/calls/search",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const calls = await searchCallTranscripts({
      q: req.query.q || "",
      businessId: req.query.businessId || "",
      limit: req.query.limit || 100,
    });
    res.json({ ok: true, calls: calls.map(sanitizeAdminCall) });
  })
);

app.get(
  "/api/admin/calls/:id/audit",
  requireAdmin,
  asyncRoute(async(req,res)=>{
    const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(404).json({error:'Call audit not found.'});
    const call=await prisma.call.findUnique({where:{id},include:{caller:true,lead:true}});
    if(!call)return res.status(404).json({error:'Call audit not found.'});
    return postCallIntakeReport.sendAuditDownload(req,res,(await enrichNotificationEvidence(prisma,[call]))[0],prisma);
  })
);

app.get(
  "/api/admin/calls/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const id = parsePositiveInt(req.params.id);
    const call = await prisma.call.findUnique({
      where: { id },
      include: { caller: true, business: true, notes: { orderBy: { createdAt: "desc" } }, tasks: { orderBy: { createdAt: "desc" } } },
    });
    if (!call) return res.status(404).json({ error: "Call not found." });
    res.json({ ok: true, call: sanitizeAdminCall((await enrichNotificationEvidence(prisma, [call]))[0]) });
  })
);

app.put(
  "/api/admin/calls/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const id = parsePositiveInt(req.params.id);
    const body = req.body || {};
    const allowedOutcomes = ["UNREVIEWED", "BOOKED", "QUOTE_NEEDED", "EMERGENCY", "SPAM", "FOLLOW_UP", "NOT_A_LEAD"];
    const data = {};
    if (body.outcome != null) {
      const outcome = String(body.outcome || "").toUpperCase();
      if (!allowedOutcomes.includes(outcome)) return res.status(400).json({ error: "Invalid outcome." });
      data.outcome = outcome;
    }
    if (body.qualityScore != null) data.qualityScore = Math.max(0, Math.min(100, Number(body.qualityScore) || 0));
    if (body.followUpNeeded != null) data.followUpNeeded = Boolean(body.followUpNeeded);
    if (body.aiSummary != null) data.aiSummary = String(body.aiSummary || "").trim().slice(0, 2000) || null;
    const call = await prisma.call.update({
      where: { id },
      data,
      include: { caller: true, business: true, notes: { orderBy: { createdAt: "desc" } }, tasks: { orderBy: { createdAt: "desc" } } },
    });
    res.json({ ok: true, call: sanitizeAdminCall(call) });
  })
);

app.post(
  "/api/admin/calls/:id/notes",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const callId = parsePositiveInt(req.params.id);
    const body = String((req.body || {}).body || "").trim();
    if (!body) return res.status(400).json({ error: "Note body is required." });
    const note = await prisma.callNote.create({ data: { callId, body: body.slice(0, 2000) } });
    res.status(201).json({ ok: true, note });
  })
);

app.post(
  "/api/admin/calls/:id/tasks",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const callId = parsePositiveInt(req.params.id);
    const body = req.body || {};
    const title = String(body.title || "").trim();
    if (!title) return res.status(400).json({ error: "Task title is required." });
    const dueAt = body.dueAt ? new Date(body.dueAt) : null;
    const task = await prisma.callTask.create({
      data: {
        callId,
        title: title.slice(0, 240),
        dueAt: dueAt && !Number.isNaN(dueAt.getTime()) ? dueAt : null,
      },
    });
    res.status(201).json({ ok: true, task });
  })
);

app.put(
  "/api/admin/call-tasks/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const id = parsePositiveInt(req.params.id);
    const body = req.body || {};
    const allowed = ["OPEN", "DONE", "ARCHIVED"];
    const data = {};
    if (body.title != null) data.title = String(body.title || "").trim().slice(0, 240);
    if (body.status != null) {
      const status = String(body.status || "").toUpperCase();
      if (!allowed.includes(status)) return res.status(400).json({ error: "Invalid task status." });
      data.status = status;
    }
    const task = await prisma.callTask.update({ where: { id }, data });
    res.json({ ok: true, task });
  })
);

app.get(
  "/api/admin/trial-health",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, accounts: await getTrialHealthDashboard() });
  })
);

app.get(
  "/api/admin/trial-usage",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await getTrialUsageDashboard()) });
  })
);

app.post(
  "/api/admin/trial-usage/reconcile",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await processTrialUsagePolicies()) });
  })
);

app.get(
  "/api/admin/stripe-trials",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await getStripeTrialsDashboard()) });
  })
);

app.get(
  "/api/admin/ops-overview",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await getAdminOpsOverview()) });
  })
);

app.get(
  "/api/admin/customer-setup",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await getCustomerSetupCommandCenter()) });
  })
);

app.post(
  "/api/admin/customer-setup/:customerId/steps/:stepKey",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const customerId = String(req.params.customerId || "").trim();
    const stepKey = String(req.params.stepKey || "").trim();
    const allowedStep = CUSTOMER_SETUP_STEPS.some((step) => step.key === stepKey);
    if (!/^[a-f0-9]{32}$/i.test(customerId) || !allowedStep) {
      return res.status(400).json({ error: "Invalid customer setup step." });
    }

    const body = req.body || {};
    const status = String(body.status || "").trim().toLowerCase();
    const allowedStatus = ["done", "waiting", "failed", "manual", "clear"];
    if (!allowedStatus.includes(status)) return res.status(400).json({ error: "Invalid setup step status." });

    const current = await readCustomerSetupOverrides(customerId);
    const steps = { ...(current.steps || {}) };
    if (status === "clear") {
      delete steps[stepKey];
    } else {
      steps[stepKey] = {
        status,
        note: String(body.note || "").trim().slice(0, 500),
        updatedAt: new Date().toISOString(),
      };
    }

    await writeCustomerSetupOverrides(customerId, {
      ...current,
      steps,
      updatedAt: new Date().toISOString(),
    });

    res.json({ ok: true, ...(await getCustomerSetupCommandCenter()) });
  })
);

app.get(
  "/api/admin/daily-digest",
  requireAdmin,
  asyncRoute(async (req, res) => {
    res.json({ ok: true, digest: await buildDailyDigest({ days: req.query.days || 1 }) });
  })
);

app.post(
  "/api/admin/daily-digest/send",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, ...(await sendDailyDigest()) });
  })
);

app.post(
  "/api/admin/vapi/sync-calls",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const result = await syncVapiCalls({
      limit: body.limit || req.query.limit || VAPI_CALL_LIMIT,
      createdAtGt: body.createdAtGt || req.query.createdAtGt || "",
    });
    res.json({ ok: true, ...result });
  })
);

app.get(
  "/api/admin/vapi/inventory",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, inventory: await getVapiAccountInventory() });
  })
);

registerFinanceRoutes({ app, requireAdmin, isAllowedOrigin, service: createFinanceService({ prisma }) });
// Read-only inspection of saved claims and authenticated status receipts. Never
// polls a provider, clears a claim, approves a draft, or submits a message.
app.get('/api/admin/call-notification-outcomes', requireAdmin, asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!/^[1-9]\d*$/.test(String(req.query.businessId || ''))) return res.status(400).json({ error: 'Exact business ID required' });
  res.json(await listNotificationOutcomeAlerts({ prisma, businessId: Number(req.query.businessId) }));
}));
require('./smsNotificationDrafts').registerNotificationDraftRoutes({ app, prisma, requireAdmin, isAllowedOrigin,
  actorHash: getAdminActorHash, suppressionChecker: phone => isSmsSuppressed(phone) });
const signupLiveDiagnostics = createSignupLiveDiagnostics({ prisma, list: listSignupDashboardRecords });
registerSignupBugRoutes({app,requireAdmin,prisma,listSignups:listSignupDashboardRecords});
registerProviderStatusRoutes({app,requireAdmin,prisma});
registerLiveDiagnosticRoutes({ app, requireAdmin, isAllowedOrigin, inspect: signupLiveDiagnostics });
registerTrackerRoutes({ app, requireAdmin, isAllowedOrigin, list: listSignupDashboardRecords, save: upsertSignupDashboardRecord,
  audit: event => recordAdminAuditEvent({ prisma, ...event }), actorHash: getAdminActorHash, observations: () => signupFormObservations.listAdmin(),
  setupEvidence: record => readSetupEvidence({ prisma, record, searchTracker: signupNumberSearchTracker, listSignups:listSignupDashboardRecords }) });
const signupAssociationRepair = createAssociationRepairService({ prisma,
  readStore: () => JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')),
  commitStore: project => atomicCommitAssociationFile(signupDashboardPath, project), fence: signupAssociationFence,
  readEvidence: readSignupAssociationEvidence,
  readDatabaseEvidence: (tx, scope) => readSignupAssociationDatabaseEvidence(scope, tx),
  enabled: () => process.env.SIGNUP_ASSOCIATION_REPAIR_ENABLED === 'true',
  singleWriter: () => process.env.SIGNUP_ASSOCIATION_REPAIR_SINGLE_WRITER_CONFIRMED === 'true'
    && !require('node:cluster').isWorker && Number(process.env.WEB_CONCURRENCY || 1) === 1,
});
registerAssociationRepairRoutes({ app, requireAdmin, limiter: adminSignupRepairProcessRateLimiter,
  isAllowedOrigin, actorHash: getAdminActorHash, service: signupAssociationRepair });
const activationControl = createActivationControl({prisma,fence:signupAssociationFence,
 readStore:()=>JSON.parse(fs.readFileSync(signupDashboardPath,'utf8')),
 commitStore:project=>atomicCommitAssociationFile(signupDashboardPath,project),
 getSigningSecret:getProvisioningSigningSecret,getRelease:()=>process.env.RENDER_GIT_COMMIT,
 getPolicy:()=>readActivationPolicy(path.dirname(signupDashboardPath)),
 readAssistant:id=>requestVapiResource(`assistant/${encodeURIComponent(id)}`),
 readPhone:async id=>{const phone=await requestVapiResource(`phone-number/${encodeURIComponent(id)}`);return {...phone,number:getVapiPhoneNumber(phone),assistantId:getVapiAssistantId(phone)};},
 enabled:()=>process.env.SIGNUP_VERIFIED_SETUP_CONTROL_ENABLED==='true',
 applyEnabled:()=>process.env.SIGNUP_VERIFIED_SETUP_APPLY_ENABLED==='true',
 singleWriter:()=>process.env.SIGNUP_ASSOCIATION_REPAIR_SINGLE_WRITER_CONFIRMED==='true'
  &&!require('node:cluster').isWorker&&Number(process.env.WEB_CONCURRENCY||1)===1,
});
registerActivationControl({app,requireAdmin,limiter:adminSignupRepairProcessRateLimiter,isAllowedOrigin,
 actorHash:req=>hasValidAdminSession(req)?crypto.createHash('sha256').update('signup-verified-setup-session:v1\0')
  .update(parseCookies(req)[ADMIN_SESSION_COOKIE]).digest('hex'):'',service:activationControl});
const {createAutomaticNotificationActivation,registerAutomaticNotificationActivation}=require('./automaticNotificationActivation');
const readAutomaticActivationEvidence=require('./automaticNotificationActivationEvidence').createActivationEvidenceReader({listSignupDashboardRecords,isClosedSignup,assertBusinessEditorLifecycle,requestVapiResource,readTrialGateConfiguration,prisma,getVapiWebhookSecret,TRIAL_USAGE_GATE_WEBHOOK_URL,safeEqualString,
  isWebhookAuthEnforced:()=>require('./automaticNotificationActivationEvidence').webhookAuthIsMounted(app,new URL(TRIAL_USAGE_GATE_WEBHOOK_URL).pathname,requireVapiWebhookKey)});
const automaticNotificationActivation=createAutomaticNotificationActivation({prisma,fence:signupAssociationFence,
  readEvidence:readAutomaticActivationEvidence,getRelease:()=>process.env.RENDER_GIT_COMMIT,
  patchAssistant:(id,body)=>requestVapiResource(`assistant/${encodeURIComponent(id)}`,{method:'PATCH',body,readRetries:false,signal:AbortSignal.timeout(10000)}),
  readAssistant:id=>requestVapiResource(`assistant/${encodeURIComponent(id)}`),
  publishGate:(e,assistant)=>publishBusinessEditorGate({signup:e.signup,gate:e.gate,assistant,identity:{businessId:e.businessId,
    signupAttemptId:e.signup.signupAttemptId,assistantId:assistant.id,phoneNumberId:e.phone.id,aiNumber:e.phone.number}}),
  verifyApplied:async(e,after)=>{
    const fresh=await readAutomaticActivationEvidence({businessId:e.businessId,signupAttemptId:e.signup.signupAttemptId},true);
    const {isDeepStrictEqual}=require('node:util');
    return fresh.webhookAuthenticationEnforced===true&&fresh.gate?.status==='active'&&fresh.gate.businessId===e.businessId
      &&fresh.gate.assistantId===after.id&&fresh.gate.phoneNumberId===e.phone.id
      &&fresh.gate.subscriptionId===fresh.signup.subscriptionId
      &&isDeepStrictEqual(fresh.assistant.model,after.model)
      &&isDeepStrictEqual(fresh.gate.assistantSnapshot?.model,after.model)
      &&fingerprintAssistantContent(fresh.gate.assistantSnapshot||{})===fingerprintAssistantContent(after);
  }});
registerAutomaticNotificationActivation({app,requireAdmin,limiter:adminSignupRepairProcessRateLimiter,isAllowedOrigin,
  actorHash:req=>hasValidAdminSession(req)?crypto.createHash('sha256').update('automatic-notification-activation:v1\0')
    .update(parseCookies(req)[ADMIN_SESSION_COOKIE]).digest('hex'):'',service:automaticNotificationActivation});
const getSignupPendingGate=()=>({url:new URL(SIGNUP_PENDING_GATE_PATH,TRIAL_USAGE_GATE_WEBHOOK_URL).href,secret:getVapiWebhookSecret()});
registerPendingSetupGate({app,authenticate:requireVapiWebhookKey,limiter:adminSignupRepairProcessRateLimiter});
const noSendConnectionControl=createConnectionControl({prisma,fence:signupAssociationFence,getPendingGate:getSignupPendingGate,
 readStore:()=>JSON.parse(fs.readFileSync(signupDashboardPath,'utf8')),
 commitStore:project=>atomicCommitAssociationFile(signupDashboardPath,project),
 getSigningSecret:getProvisioningSigningSecret,getRelease:()=>process.env.RENDER_GIT_COMMIT,
 getPolicy:()=>readConnectionPolicy(path.dirname(signupDashboardPath)),readOverrides:()=>process.env.VAPI_BUSINESS_MAP||'',
 transport:createConnectionTransport({getVapiKey:()=>VAPI_API_KEY,getPendingGate:getSignupPendingGate,
  getTwilioCredentials:()=>({accountSid:TWILIO_ACCOUNT_SID,authToken:TWILIO_AUTH_TOKEN})}),
 enabled:()=>process.env.SIGNUP_CONNECTION_CONTROL_ENABLED==='true',
 applyEnabled:()=>process.env.SIGNUP_CONNECTION_APPLY_ENABLED==='true',
 singleWriter:()=>process.env.SIGNUP_ASSOCIATION_REPAIR_SINGLE_WRITER_CONFIRMED==='true'
  &&!require('node:cluster').isWorker&&Number(process.env.WEB_CONCURRENCY||1)===1,
});
registerConnectionControl({app,requireAdmin,limiter:adminSignupRepairProcessRateLimiter,isAllowedOrigin,
 actorHash:req=>hasValidAdminSession(req)?crypto.createHash('sha256').update('signup-no-send-connection-session:v1\0')
  .update(parseCookies(req)[ADMIN_SESSION_COOKIE]).digest('hex'):'',service:noSendConnectionControl});
const boundedMappingControl = createBoundedMappingControl({ prisma, fence: signupAssociationFence,
  readStore: () => JSON.parse(fs.readFileSync(signupDashboardPath, 'utf8')),
  getSigningSecret: getProvisioningSigningSecret, getRelease: () => process.env.RENDER_GIT_COMMIT,
  getOperatorPolicy: () => readOperatorPolicy(path.dirname(signupDashboardPath)),
  readOverrides: () => process.env.VAPI_BUSINESS_MAP || '',
  enabled: () => process.env.BOUNDED_MAPPING_CONTROL_ENABLED === 'true',
  applyEnabled: () => process.env.BOUNDED_MAPPING_APPLY_ENABLED === 'true',
  singleWriter: () => process.env.SIGNUP_ASSOCIATION_REPAIR_SINGLE_WRITER_CONFIRMED === 'true'
    && !require('node:cluster').isWorker && Number(process.env.WEB_CONCURRENCY || 1) === 1,
  probe: async target => { const evidence = await readSignupAssociationEvidence(target);
    return {complete:true,scope:target,release:process.env.RENDER_GIT_COMMIT,checkedAt:new Date().toISOString(),
      provider:evidence.provider,reserveNumbers:evidence.reserveNumbers}; },
});
registerBoundedMappingControlRoutes({ app, requireAdmin, limiter: adminSignupRepairProcessRateLimiter, isAllowedOrigin,
  actorHash: req => hasValidAdminSession(req) ? crypto.createHash('sha256').update('bounded-mapping-session:v1\0')
    .update(parseCookies(req)[ADMIN_SESSION_COOKIE]).digest('hex') : '', service: boundedMappingControl });
const signupFormObservations = createObservationService({ store: createPrismaObservationStore(prisma),
  authenticateAttempt: (id, token) => signupAttempts ? signupAttempts.authenticate(id, token) : null });
registerObservationRoutes({ app, service: signupFormObservations, isAllowedOrigin, requireAdmin,
  createLimiter: (_req, _res, next) => next(), updateLimiter: (_req, _res, next) => next() });

// Merge only tracker metadata into the freshest canonical store: one read/write
// per tick, preserving provider progress that changed while alerts were queued.
const saveAdminSignupTrackerChanges = createTrackerBatchSaver({ read: readSignupDashboardStore, write: writeSignupDashboardStore,
  findKey: findSignupDashboardExistingKey, normalize: enforceAgentTestReadyStatus });
async function signupDiagnosticKeyboard(record, episode) {
  if (!TELEGRAM_GUARDED_ACTIONS_ENABLED || !/^signup_[a-f0-9]{32}$/.test(record.signupAttemptId || '')) return null;
  const targetId = hashOperationalTarget(signupOperationalIdentity(record));
  const approval = await createTelegramApproval({ prismaClient: prisma, purpose: 'SIGNUP_CHECK',
    targetType: 'signup', targetId, expiresInMs: 15 * 60000,
    context: { signupAttemptId: record.signupAttemptId, openUrl: `${FRONTEND_APP_URL}/#/admin?tab=signups` },
    dedupeKey: `signup-check:${targetId}:${crypto.createHash('sha256').update(String(episode)).digest('hex')}` });
  return approval?.status === 'PENDING' && new Date(approval.expiresAt).getTime() > Date.now()
    ? buildApprovalKeyboard(approval, TELEGRAM_ACTION_SIGNING_SECRET) : null;
}
const processAdminSignupStalls = createStallProcessor({ list: listSignupDashboardRecords, saveMany: saveAdminSignupTrackerChanges,
  enqueue: queueTelegramAlertSafely, frontendUrl: FRONTEND_APP_URL, describeObservation: id => signupFormObservations.describeAttempt(id),
  diagnosticKeyboard: signupDiagnosticKeyboard });
async function processSignupProgressAlerts() {
  const submitted = await processAdminSignupStalls();
  const drafts = await signupFormObservations.processStalls({ enqueue: queueTelegramAlertSafely, frontendUrl: FRONTEND_APP_URL });
  return { submitted, drafts };
}

app.get(
  "/api/admin/cost-audit",
  requireAdmin,
  asyncRoute(async (req, res) => {
    res.json({ ok: true, audit: await getCostAudit({ days: req.query.days || 30 }) });
  })
);

app.get(
  "/api/admin/twilio/numbers",
  requireAdmin,
  asyncRoute(async (req, res) => {
    res.json({ ok: true, inventory: await getTwilioNumberInventory({ days: req.query.days || 90 }) });
  })
);

app.post(
  "/api/admin/cost-sync",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const result = await syncCallCosts({
      days: body.days || req.query.days || 30,
      limit: body.limit || req.query.limit || 1000,
      includeVapi: Boolean(body.includeVapi || isEnabled(req.query.includeVapi)),
    });
    res.json({ ok: true, ...result, audit: await getCostAudit({ days: body.days || req.query.days || 30 }) });
  })
);

app.get(
  "/api/admin/vapi/mappings",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    const mappings = await prisma.vapiBusinessMapping.findMany({
      include: { business: true },
      orderBy: { updatedAt: "desc" },
      take: 300,
    });
    const businesses = await prisma.business.findMany({ orderBy: { name: "asc" }, take: 300 });
    res.json({ ok: true, mappings, businesses });
  })
);

app.post(
  "/api/admin/businesses",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const requestedId = parsePositiveInt(body.id, 0);
    const name = String(body.name || "").trim().slice(0, 160);
    const phone = String(body.phone || "").trim().slice(0, 80);
    const ownerPhone = String(body.ownerPhone || phone).trim().slice(0, 80);
    const timezone = String(body.timezone || "America/Toronto").trim().slice(0, 80);
    const bookingLink = String(body.bookingLink || "").trim().slice(0, 300) || null;

    if (!name) return res.status(400).json({ error: "Business name is required." });
    if (!phone) return res.status(400).json({ error: "Business phone is required." });

    const businessData = { name, phone, timezone };
    const business = requestedId
      ? await prisma.business.upsert({
          where: { id: requestedId },
          update: businessData,
          create: { id: requestedId, ...businessData },
        })
      : await prisma.business.create({ data: businessData });

    const settings = await prisma.settings.upsert({
      where: { businessId: business.id },
      update: {
        ownerPhone,
        bookingLink,
      },
      create: {
        businessId: business.id,
        answerAfterRings: 3,
        afterHoursMode: "AI_ALWAYS_ON",
        ownerPhone,
        bookingLink,
      },
    });

    let mapping = null;
    const rawMatchValue = String(body.vapiMatchValue || "").trim();
    if (rawMatchValue) {
      const matchType = String(body.vapiMatchType || "phoneNumber").trim().slice(0, 80);
      const matchValue = matchType.toLowerCase().includes("phone")
        ? normalizePhoneForMatch(rawMatchValue)
        : rawMatchValue.toLowerCase();
      mapping = await upsertOwnedProviderMapping({ prisma, businessId: business.id, matchType, matchValue, label: String(body.vapiLabel || name).trim().slice(0, 120) || null });
    }

    res.status(201).json({ ok: true, business, settings, mapping });
  })
);

app.post(
  "/api/admin/vapi/mappings",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const businessId = parsePositiveInt(body.businessId, 1);
    const matchType = String(body.matchType || "assistantId").trim().slice(0, 80);
    const rawValue = String(body.matchValue || "").trim();
    if (!rawValue) return res.status(400).json({ error: "matchValue is required." });
    const matchValue = matchType.toLowerCase().includes("phone") ? normalizePhoneForMatch(rawValue) : rawValue.toLowerCase();
    const mapping = await upsertOwnedProviderMapping({ prisma, businessId, matchType, matchValue, label: String(body.label || "").trim().slice(0, 120) || null, include: { business: true } });
    res.status(201).json({ ok: true, mapping });
  })
);

app.delete(
  "/api/admin/vapi/mappings/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const id = parsePositiveInt(req.params.id);
    await prisma.vapiBusinessMapping.delete({ where: { id } });
    res.json({ ok: true });
  })
);

app.get('/api/admin/twilio/receipt-state', requireAdmin, receiptInspectionHandler({ prisma }));

app.post(
  '/api/admin/signups/prepare-number-fallback-recovery',
  adminSignupRepairProcessRateLimiter,
  requireAdmin,
  asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    if (!req.headers.origin || !isAllowedOrigin(req.headers.origin)
      || req.headers['x-myaipa-number-recovery'] !== '1'
      || !/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || ''))) {
      return res.status(403).json({error:'Trusted admin origin, JSON and number-recovery header are required.'});
    }
    const {signupAttemptId, expectedContextHash, apply, confirmation} = req.body || {};
    if (!/^signup_[a-f0-9]{32}$/.test(signupAttemptId || '') || typeof apply !== 'boolean'
      || confirmation !== 'PREPARE_NUMBER_FALLBACK_RECOVERY'
      || (apply && !/^[a-f0-9]{64}$/.test(expectedContextHash || ''))) {
      return res.status(400).json({error:'Exact signup, confirmation, apply flag and apply-time context hash are required.'});
    }
    const getRecord = id => {
      const matches = listSignupDashboardRecords().filter(r => r.signupAttemptId === id);
      if(matches.length !== 1) throw signupRecoveryError('Exact signup is not unique.', 'SIGNUP_RECOVERY_TARGET_INVALID');
      return matches[0];
    };
    const record = getRecord(signupAttemptId);
    const accountKey = require('./signupProvisioning').buildProvisioningAccountKey(record.ownerEmail,record.ownerPhone,record.businessName);
    const context = (await prisma.runtimeStore.findUnique({where:{key:contextStoreKey(accountKey)}}))?.data;
    const result = await prepareNumberFallbackRecovery({prisma,getRecord,signupAttemptId,
      expectedContextHash:apply ? expectedContextHash : context?.contextHash,
      actorHash:getAdminActorHash(req),signingSecret:getProvisioningSigningSecret(),
      enabled:process.env.SIGNUP_REGIONAL_AREA_FALLBACK_ENABLED === 'true',apply,
      readInventory:async()=>{
        const [twilioNumbers,vapiAssistants,vapiPhones] = await Promise.all([
          fetchTwilioIncomingPhoneNumbers({requireComplete:true}),
          fetchVapiCollection('assistant',['assistants','agents'],{requireComplete:true}),
          fetchVapiCollection('phone-number',['phoneNumbers','phone_numbers'],{requireComplete:true}),
        ]);
        return {complete:true,twilioNumbers,vapiAssistants,vapiPhones};
      },
    });
    res.setHeader('Cache-Control','no-store');
    res.json(result);
  })
);

app.get(
  "/api/admin/signups",
  requireAdmin,
  asyncRoute(async (_req, res) => {
    res.json({ ok: true, signups: listSignupDashboardRecords() });
  })
);

require('./signupFailureDiagnosis').registerFailureDiagnosisRoutes({app,requireAdmin,trace:provisioningRequestTrace,executionEvidence,
  readRecords:()=>Object.values(require('./recoveryFileStore').readRecoveryFileStore(signupDashboardPath))});
require('./signupExecutionCapture').registerRoutes({app,express,rateLimit,requireAdmin,evidence:executionEvidence,prisma,
  readRecords:()=>Object.values(require('./recoveryFileStore').readRecoveryFileStore(signupDashboardPath)),
  connectionValid:hasValidProvisioningConnectionKey,getSigningSecret:getProvisioningSigningSecret,parseAuthorization:getProvisioningAuthorizationInput});

app.post(
  '/api/admin/signups/recover-missing-assistant',
  adminSignupRepairProcessRateLimiter,
  requireAdmin,
  requireProvisioningAuthorization,
  asyncRoute(async (req, res) => {
    const { signupAttemptId, expectedPhone, confirmation, apply } = req.body || {};
    if (confirmation !== 'RECOVER_MISSING_ASSISTANT_ONLY' || !/^signup_[a-f0-9]{32}$/.test(signupAttemptId || '')
      || !/^\+1\d{10}$/.test(expectedPhone || '') || typeof apply !== 'boolean') {
      return res.status(400).json({ error: 'Exact signup, existing phone, confirmation and explicit apply flag are required.' });
    }
    const payload = await loadTrustedProvisioningContext(req);
    const authorization = req.provisioningAuthorization;
    const actorHash = getAdminActorHash(req);
    const verifyAbsent = async () => {
      await loadTrustedProvisioningContext(req);
      const [numberStage, assistantStage, importStage] = await Promise.all(
        ['twilio-number', 'vapi-assistant', 'vapi-import'].map(kind => readProvisioningStep({ prisma, kind,
          idempotencyKey: authorization.idempotencyKey })));
      const [twilioNumbers, assistants, vapiPhones] = await Promise.all([
        fetchTwilioIncomingPhoneNumbers({ requireComplete: true }),
        fetchVapiCollection('assistant', ['assistants', 'agents'], { requireComplete: true }),
        fetchVapiCollection('phone-number', ['phoneNumbers', 'phone_numbers'], { requireComplete: true }),
      ]);
      return assertMissingAssistantRecovery({ payload, signupAttemptId, expectedPhone,
        records: listSignupDashboardRecords(), numberStage: numberStage.data, assistantStage: assistantStage.data,
        importStage: importStage.data, twilioNumbers, assistants, vapiPhones });
    };
    // Dry run never releases a lock or calls a provider mutation.
    await verifyAbsent();
    if (!apply) return res.json({ ok: true, eligible: true, applied: false, aiNumberLast4: expectedPhone.slice(-4),
      numbersPurchased: 0, textsSent: 0, callsPlaced: 0, billingChanged: false });
    await recordAdminAuditEvent({ prisma, action: 'recover_missing_signup_assistant', outcome: 'requested', actorHash,
      targetType: 'signup', targetId: hashKey(signupAttemptId).slice(0, 24), details: { stage: 'vapi-assistant' } });
    const resourceName = buildProvisioningResourceName('vapi-assistant', authorization.idempotencyKey);
    const result = await runProvisioningStep({ prisma, kind: 'vapi-assistant', idempotencyKey: authorization.idempotencyKey,
      contextHash: authorization.contextHash,
      verifyCompleted: saved => verifySavedProvisioningResources('vapi-assistant', saved),
      reconcile: () => createSignupVapiAssistant({ normalizedPayload: payload, assignedPhone: expectedPhone, resourceName, reconcileOnly: true }),
      execute: () => createSignupVapiAssistant({ normalizedPayload: payload, assignedPhone: expectedPhone, resourceName }),
      missingAssistantRecovery: { actorHash, verifyAbsent },
    });
    await recordAdminAuditEvent({ prisma, action: 'recover_missing_signup_assistant', outcome: 'success', actorHash,
      targetType: 'signup', targetId: hashKey(signupAttemptId).slice(0, 24), details: { stage: 'vapi-assistant', reused: !!result.reused } });
    res.json({ ok: true, applied: true, assistantId: result.assistantId, reused: !!result.reused,
      numbersPurchased: 0, textsSent: 0, callsPlaced: 0, billingChanged: false });
  })
);

app.post(
  '/api/admin/signups/reconcile-completion-sms',
  adminSignupRepairProcessRateLimiter,
  requireAdmin,
  asyncRoute(async(req,res)=>{
    const {signupAttemptId,expectedMessageSid,confirmation}=req.body||{};
    if(confirmation!=='RECONCILE_DELIVERED_SETUP_SMS'||!/^signup_[a-f0-9]{32}$/.test(signupAttemptId||'')||!/^SM[a-f0-9]{32}$/i.test(expectedMessageSid||''))return res.status(400).json({error:'The exact signup, saved message ID and reconciliation confirmation are required.'});
    const signup=latestCompletionSignup(signupAttemptId);
    if(!signupDeliveryGatePassed(signup))return res.status(409).json({error:'The exact signup has not passed its mandatory agent delivery checks.'});
    const receipt=await reconcileSignupCompletionReceipt({prisma,expectedSid:expectedMessageSid,...completionReceiptProofOptions(signup)});
    const delivery=reconciledCompletionDelivery(signup,receipt);
    const apply=req.body.apply===true;
    if(apply){
      const current=latestCompletionSignup(signupAttemptId);
      if(!signupDeliveryGatePassed(current)||current.businessId!==signup.businessId||current.vapiAssistantId!==signup.vapiAssistantId||current.twilioPhoneNumber!==signup.twilioPhoneNumber||current.vapiPhoneNumberId!==signup.vapiPhoneNumberId||current.ownerPhone!==signup.ownerPhone||current.forwardingSetupId!==signup.forwardingSetupId)throw signupRecoveryError('Signup changed during reconciliation.', 'COMPLETION_TARGET_CHANGED');
      upsertSignupDashboardRecord({...current,...completionRecordFields(delivery),setupFollowupReconciledAt:new Date().toISOString()});
      await recordAdminAuditEvent({prisma,action:'reconcile_delivered_setup_sms',outcome:'success',actorHash:getAdminActorHash(req),targetType:'signup',targetId:hashOperationalTarget(signupOperationalIdentity(current)),details:{messageHash:hashKey(expectedMessageSid).slice(0,16),smsDelivered:true}});
    }
    res.json({ok:true,applied:apply,status:delivery.status,smsDelivered:true,textsSent:0,billingChanged:false});
  })
);

app.post(
  "/api/admin/signups/run-agent-delivery-test",
  adminSignupRepairProcessRateLimiter,
  requireAdmin,
  asyncRoute(async (req, res) => {
    if (String(req.body?.confirmation || "") !== "RUN_EXACT_AGENT_DELIVERY_TEST") {
      return res.status(400).json({ error: "Exact agent-delivery test confirmation is required." });
    }
    const phoneNumberId = String(req.body?.vapiPhoneNumberId || "").trim();
    if (!phoneNumberId || phoneNumberId.length > 160) {
      return res.status(400).json({ error: "A valid Vapi phone-number id is required." });
    }
    const matches = listSignupDashboardRecords().filter((record) => String(record.vapiPhoneNumberId || "").trim() === phoneNumberId);
    if (matches.length !== 1) {
      return res.status(409).json({ error: "The exact signup could not be selected safely." });
    }
    const signup = matches[0];
    const aiNumber = normalizePhoneForMatch(signup.twilioPhoneNumber || "");
    const vapiNumbers = await fetchVapiCollection("phone-number", ["phoneNumbers", "phone_numbers"]);
    const phoneMatches = vapiNumbers.filter((record) => (
      String(record?.id || "").trim() === phoneNumberId
      && normalizePhoneForMatch(getVapiPhoneNumber(record)) === aiNumber
    ));
    if (phoneMatches.length !== 1) {
      return res.status(409).json({ error: "The stored and live Vapi phone identities do not agree." });
    }
    let result;
    try {
      result = await testSignupAgentBeforeDelivery({ signup, vapiPhone: phoneMatches[0], force: true });
    } catch (error) {
      const code = String(error?.providerSignal || error?.providerCode || error?.code || "AGENT_TEST_FAILED").slice(0, 120);
      safelyNotifyRuntimeFailure(error, {
        area: "admin agent delivery recovery",
        operation: "verify the exact agent route and rerun both sample texts",
        whatFailed: "The exact agent delivery recovery did not pass",
        impact: "The agent remains held in testing and must not receive forwarded customer calls.",
        snapshot: { "AI number ending": aiNumber.slice(-4), "Failure code": code },
        lastCheckpoint: "The recovery selected one exact stored and live Vapi phone before running the delivery gate.",
        nextAction: code.includes("CONFLICT")
          ? "Open the exact incident and resolve the conflicting phone, assistant, or protected trial route. Nothing was overwritten automatically."
          : "Open the exact incident, correct the failed provider or routing check, then rerun this same recovery.",
        dedupeFingerprint: `admin-agent-delivery-test:${hashKey(phoneNumberId).slice(0, 24)}:${code}`,
      });
      error.telegramIncidentHandled = true;
      throw error;
    }
    await recordAdminAuditEvent({
      prisma,
      action: "run_exact_agent_delivery_test",
      outcome: "success",
      actorHash: getAdminActorHash(req),
      targetType: "vapi_phone",
      targetId: hashKey(phoneNumberId).slice(0, 24),
      details: {
        routeMode: String(result?.routeMode || signup.agentRouteBindingMode || "verified").slice(0, 40),
        passed: result?.readiness?.passed === true,
      },
    });
    res.json({
      ok: true,
      passed: result?.readiness?.passed === true,
      aiNumberLast4: aiNumber.slice(-4),
      routeMode: result?.routeMode || listSignupDashboardRecords().find((record) => String(record.vapiPhoneNumberId || "").trim() === phoneNumberId)?.agentRouteBindingMode || "",
      readiness: result.readiness,
    });
  })
);

app.post(
  "/api/admin/signups/repair-dashboard-login",
  adminSignupRepairProcessRateLimiter,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const subscriptionId = String(body.subscriptionId || "").trim();
    const targetId = hashKey(subscriptionId || "missing-subscription");
    const actorHash = getAdminActorHash(req);
    if (String(body.confirmation || "") !== "REPAIR_CUSTOMER_DASHBOARD_LOGIN") {
      return res.status(400).json({ error: "Explicit dashboard-login repair confirmation is required." });
    }

    try {
      const result = planCustomerDashboardLoginEmailRepair(readSignupDashboardStore(), {
        subscriptionId,
        currentEmail: body.currentEmail,
        newEmail: body.newEmail,
        phone: body.phone,
      });
      if (!result.unchanged) writeSignupDashboardStore(result.store);
      await recordAdminAuditEvent({
        prisma,
        action: "repair_customer_dashboard_login",
        outcome: result.unchanged ? "already_completed" : "success",
        actorHash,
        targetType: "signup",
        targetId,
        details: {
          correctedEmailHash: hashKey(result.record.dashboardLoginEmail),
          phoneLast4: normalizeCustomerDashboardPhone(body.phone).slice(-4),
        },
      });
      res.json({
        ok: true,
        unchanged: result.unchanged,
        targetId,
        phoneLast4: normalizeCustomerDashboardPhone(body.phone).slice(-4),
      });
    } catch (error) {
      await recordAdminAuditEvent({
        prisma,
        action: "repair_customer_dashboard_login",
        outcome: "failed",
        actorHash,
        targetType: "signup",
        targetId,
        details: { code: error?.code || "DASHBOARD_LOGIN_REPAIR_FAILED" },
      });
      throw error;
    }
  })
);

app.get(
  "/api/admin/faqs",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const businessId = parsePositiveInt(req.query.businessId, 1);
    const faqs = await prisma.fAQ.findMany({
      where: { businessId },
      orderBy: { updatedAt: "desc" },
      take: 300,
    });
    res.json({ ok: true, faqs });
  })
);

app.post(
  "/api/admin/faqs",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    if (!body.question || !body.answer) {
      return res.status(400).json({ error: "question and answer are required" });
    }
    const faq = await prisma.fAQ.create({
      data: {
        businessId: parsePositiveInt(body.businessId, 1),
        question: String(body.question).trim(),
        answer: String(body.answer).trim(),
        tags: String(body.tags || "").trim(),
      },
    });
    res.status(201).json({ ok: true, faq });
  })
);

app.put(
  "/api/admin/faqs/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid FAQ id" });
    const body = req.body || {};
    const faq = await prisma.fAQ.update({
      where: { id },
      data: {
        question: body.question == null ? undefined : String(body.question).trim(),
        answer: body.answer == null ? undefined : String(body.answer).trim(),
        tags: body.tags == null ? undefined : String(body.tags).trim(),
      },
    });
    res.json({ ok: true, faq });
  })
);

app.delete(
  "/api/admin/faqs/:id",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid FAQ id" });
    await prisma.fAQ.delete({ where: { id } });
    res.json({ ok: true });
  })
);

app.get(
  "/api/admin/settings",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const businessId = parsePositiveInt(req.query.businessId, 1);
    let settings = await prisma.settings.findUnique({ where: { businessId } });
    if (!settings) {
      const business = await prisma.business.findUnique({ where: { id: businessId } });
      if (!business) return res.status(404).json({ error: "Business not found" });
      settings = await prisma.settings.create({
        data: {
          businessId,
          answerAfterRings: 3,
          afterHoursMode: "AI_ALWAYS_ON",
          ownerPhone: business.phone,
          backupPhone: null,
          bookingLink: null,
        },
      });
    }
    res.json({ ok: true, settings });
  })
);

app.put(
  "/api/admin/settings",
  requireAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const businessId = parsePositiveInt(body.businessId, 1);
    const answerAfterRings = Math.min(10, Math.max(1, Number(body.answerAfterRings || 3)));
    const allowedModes = ["AI_ALWAYS_ON", "AI_BUSINESS_HOURS_ONLY", "VOICEMAIL_ONLY", "FORWARD_TO_OWNER"];
    const afterHoursMode = allowedModes.includes(String(body.afterHoursMode || "").toUpperCase())
      ? String(body.afterHoursMode).toUpperCase()
      : "AI_ALWAYS_ON";
    const leadAckSlaMinutes = Math.max(1, Math.min(30, Number(body.leadAckSlaMinutes || 2)));
    const averageJobValueCents = Math.max(0, Math.min(1_000_000_000, Number(body.averageJobValueCents || 0)));
    const tradeType = String(body.tradeType || "ELECTRICAL").trim().toUpperCase().slice(0, 80);
    const playbookVersion = String(body.playbookVersion || "electrician-v1").trim().toLowerCase().slice(0, 80);

    const settings = await prisma.settings.upsert({
      where: { businessId },
      update: {
        answerAfterRings,
        afterHoursMode,
        ownerPhone: String(body.ownerPhone || "").trim(),
        backupPhone: body.backupPhone ? String(body.backupPhone).trim() : null,
        bookingLink: body.bookingLink ? String(body.bookingLink).trim() : null,
        leadAckSlaMinutes,
        averageJobValueCents,
        tradeType,
        playbookVersion,
      },
      create: {
        businessId,
        answerAfterRings,
        afterHoursMode,
        ownerPhone: String(body.ownerPhone || "").trim(),
        backupPhone: body.backupPhone ? String(body.backupPhone).trim() : null,
        bookingLink: body.bookingLink ? String(body.bookingLink).trim() : null,
        leadAckSlaMinutes,
        averageJobValueCents,
        tradeType,
        playbookVersion,
      },
    });

    res.json({ ok: true, settings });
  })
);

function runtimeAreaForRoute(route = "") {
  const value = String(route || "").toLowerCase();
  if (value.includes("signup") || value.includes("verification")) return "customer signup";
  if (value.includes("webhooks/voice") || value.includes("vapi")) return "AI call processing";
  if (value.includes("sms") || value.includes("handoff")) return "text-message handoff";
  if (value.includes("billing") || value.includes("stripe") || value.includes("subscription")) return "billing and trial workflow";
  if (value.includes("dashboard")) return "customer dashboard";
  if (value.includes("admin")) return "admin workflow";
  return "application request";
}

async function preserveIncidentRemediationUpdate(incident, result, generation = 1) {
  const update = {
    ...result,
    incidentId: incident.incidentId,
    reasonCode: incident.reasonCode,
    completedAt: result.completedAt || new Date().toISOString(),
    adminUrl: result.referenceUrl || incident.adminUrl,
    buttonText: result.referenceUrl ? "Open repair workflow" : "Open exact incident",
  };
  if (!RUNTIME_TELEGRAM_ALERTS_ENABLED) {
    return { sent: false, queued: false, preserved: false, skipped: true, reason: "telegram_alerts_disabled" };
  }
  const queued = await queueTelegramAlertSafely({
    text: buildIncidentRemediationUpdate(update),
    adminUrl: update.adminUrl,
    buttonText: update.buttonText,
    dedupeKey: `remediation:${incident.incidentId}:g${generation}:${result.status}`,
  });
  if (!queued?.queued && !queued?.duplicate) {
    return { ...queued, sent: false, preserved: false };
  }
  const deliveryState = queued.delivered === true ? "sent" : "queued";
  const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, incident.incidentId, {
    ...result,
    completionReportPreservedAt: new Date().toISOString(),
    completionReportDelivery: deliveryState,
    completionReportOutboxId: queued.id,
    summary: result.actionTaken || `The ${result.status} remediation report was saved durably for Telegram delivery.`,
  });
  if (!transition.updated) {
    console.error("[telegram:remediation] completion report was queued but its incident state could not be updated", {
      incidentId: incident.incidentId,
      reason: transition.reason || "runtime_incident_store_failed",
    });
    return { ...queued, sent: deliveryState === "sent", preserved: false, reason: transition.reason };
  }
  return {
    ...queued,
    sent: deliveryState === "sent",
    queued: deliveryState === "queued",
    preserved: true,
    item: transition.item,
  };
}

async function createIncidentTelegramApprovalControls(incident, generation = 1) {
  if (!TELEGRAM_GUARDED_ACTIONS_ENABLED || !/^[a-f0-9]{24}$/.test(String(incident?.incidentId || ""))) {
    return { approval: null, replyMarkup: null };
  }
  try {
    const approval = await createTelegramApproval({
      prismaClient: prisma,
      purpose: "INCIDENT_REVIEW",
      targetType: "runtime_incident",
      targetId: incident.incidentId,
      context: {
        generation: Math.max(1, Number(generation) || 1),
        openUrl: incident.adminUrl,
      },
      dedupeKey: `incident:${incident.incidentId}:g${Math.max(1, Number(generation) || 1)}`,
    });
    return {
      approval,
      replyMarkup: approval?.status === "PENDING"
        ? buildApprovalKeyboard(approval, TELEGRAM_ACTION_SIGNING_SECRET)
        : null,
    };
  } catch (error) {
    console.error("[incident:telegram] approval controls unavailable", {
      incidentId: incident.incidentId,
      code: String(error?.code || "TELEGRAM_APPROVAL_CREATE_FAILED").slice(0, 80),
    });
    return { approval: null, replyMarkup: null };
  }
}

async function verifyRuntimeReadiness() {
  const startedAt = Date.now();
  let timeout;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        const error = new Error("The read-only database readiness probe timed out.");
        error.code = "DATABASE_READINESS_TIMEOUT";
        reject(error);
      }, INCIDENT_READINESS_TIMEOUT_MS);
    });
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeoutPromise]);
    return {
      status: "recovered",
      verified: true,
      actionTaken: "My AI PA ran a read-only production readiness check and did not replay the failed customer operation.",
      verification: `The production database answered the readiness query in ${Date.now() - startedAt} ms. This proves service recovery, not the original request's outcome or underlying root cause.`,
      nextAction: "No immediate infrastructure action is required. The failed customer operation was not replayed; reconcile it separately before any retry.",
    };
  } catch (error) {
    return {
      status: "needs_user",
      verified: false,
      actionTaken: "My AI PA ran a read-only production readiness check. It did not repeat the failed operation.",
      verification: `The database readiness check is still failing with ${String(error?.code || "DATABASE_UNAVAILABLE").slice(0, 80)}.`,
      nextAction: "Open Render → myaipa-api and myaipa-postgres, check the current deploy and database status, then rerun readiness after the service is healthy.",
    };
  } finally {
    clearTimeout(timeout);
  }
}

const activeIncidentRemediations = new Map();

async function runAutomatedRuntimeRemediation(incident, recordedItem) {
  const latestItem = (await listRuntimeIncidents(runtimeIncidentPath))
    .find((item) => item.id === incident.incidentId) || recordedItem;
  const latestRemediation = latestItem?.remediation || incident.remediation || {};
  const generation = Math.max(1, Number(latestRemediation.generation || 1));
  const lockKey = `${incident.incidentId}:g${generation}`;
  if (activeIncidentRemediations.has(lockKey)) return activeIncidentRemediations.get(lockKey);
  const task = runAutomatedRuntimeRemediationInternal(incident, latestItem)
    .finally(() => activeIncidentRemediations.delete(lockKey));
  activeIncidentRemediations.set(lockKey, task);
  return task;
}

async function runAutomatedRuntimeRemediationInternal(incident, recordedItem) {
  if(incident.reasonCode===INVESTIGATION_REASON&&!INCIDENT_INVESTIGATION_ENABLED)
    return {skipped:true,reason:'investigation_disabled'};
  const remediation = recordedItem?.remediation || incident.remediation || {};
  const generation = Math.max(1, Number(remediation.generation || 1));
  if (remediation.status === "not_required") return { skipped: true, reason: "not_required" };
  if (["resolved", "recovered", "repair_dispatched", "repair_ready", "failed"].includes(remediation.status)) {
    return { skipped: true, reason: "already_completed" };
  }
  if (remediation.status === "needs_user" && remediation.actionTaken) {
    return { skipped: true, reason: "already_reported" };
  }

  if (remediation.automatic !== true) {
    const result = {
      status: "needs_user",
      verified: false,
      actionTaken: "My AI PA classified and contained the incident, then stopped before any unsafe production mutation.",
      verification: "No payment, provider resource, message, credential, customer record, or destructive action was repeated.",
      nextAction: remediation.proposedSolution || incident.nextAction,
      completedAt: new Date().toISOString(),
    };
    await preserveIncidentRemediationUpdate(incident, result, generation);
    return result;
  }

  const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, incident.incidentId, {
    status: "repairing",
    summary: `The allowlisted ${remediation.action} playbook started.`,
  });
  if (!transition.updated && transition.reason === "terminal_remediation_state") {
    return { skipped: true, reason: transition.reason };
  }

  const handlers = {};
  if (remediation.action === "readiness_probe") {
    handlers.readiness_probe = async () => ({
      status: "resolved",
      verified: false,
      actionTaken: "My AI PA started a read-only production readiness check.",
      verification: "Verification is still pending.",
      nextAction: "Wait for the verified result.",
    });
    handlers.verify = verifyRuntimeReadiness;
  } else if (remediation.action === "codex_draft_repair") {
    handlers.verify = async () => findCodexIncidentRepairRun({
      incident,
      generation,
      token: await getIncidentRepairGitHubToken(),
      repository: GITHUB_INCIDENT_REPAIR_REPO,
    });
    handlers.codex_draft_repair = async () => {
      const signature = crypto.createHash("sha256").update(JSON.stringify({
        reasonCode: incident.reasonCode,
        route: incident.snapshot?.Route || "/unknown-route",
      })).digest("hex").slice(0, 24);
      const signatureBudget = await consumeRateLimit({
        key: `incident-code-repair:signature:${signature}`,
        maxRequests: 1,
        windowMs: INCIDENT_CODE_REPAIR_COOLDOWN_MS,
      });
      if (!signatureBudget.allowed) {
        return {
          status: "needs_user",
          verified: false,
          actionTaken: "The automatic code-repair circuit breaker stopped a repeated dispatch for the same route and failure signature.",
          verification: "No additional Codex job was started and no production state changed.",
          nextAction: "Review the existing incident-repair run before manually authorizing another draft.",
        };
      }
      const dailyBudget = await consumeRateLimit({
        key: "incident-code-repair:global-daily",
        maxRequests: INCIDENT_CODE_REPAIR_MAX_DAILY,
        windowMs: 24 * 60 * 60 * 1000,
      });
      if (!dailyBudget.allowed) {
        return {
          status: "needs_user",
          verified: false,
          actionTaken: "The daily automatic code-repair circuit breaker reached its configured limit.",
          verification: "No additional Codex job was started and no production state changed.",
          nextAction: "Review today's incident-repair runs and costs before manually authorizing another draft.",
        };
      }
      return dispatchCodexIncidentRepair({
        incident: {
          ...incident,
          priorIncidents: [
            `This fingerprint has been observed ${Math.max(1, Number(recordedItem?.knowledge?.recurrenceCount || recordedItem?.diagnostics?.occurrences || 1))} time(s).`,
            recordedItem?.knowledge?.rootCause ? `Last verified diagnosis: ${recordedItem.knowledge.rootCause}` : "No prior verified diagnosis is stored.",
            recordedItem?.knowledge?.fixedCommit ? `Last verified repair head: ${recordedItem.knowledge.fixedCommit}.` : "No prior verified repair head is stored.",
            recordedItem?.knowledge?.regressionEvidence ? `Prior regression evidence: ${recordedItem.knowledge.regressionEvidence}` : "No prior regression evidence is stored.",
          ].join(" "),
        },
        generation,
        token: await getIncidentRepairGitHubToken(),
        repository: GITHUB_INCIDENT_REPAIR_REPO,
        dispatchSecret: INCIDENT_REPAIR_DISPATCH_SECRET,
      });
    };
  } else if (remediation.action === "telegram_outbox_retry") {
    // The dedicated one-minute outbox worker owns this playbook. Running it
    // recursively from its own incident would risk generating more queue work.
    return { skipped: true, reason: "owned_by_outbox_worker" };
  }

  let result;
  try {
    result = await runIncidentRemediation({
      prisma,
      incident,
      plan: remediation,
      generation,
      handlers,
      onTransition: async (status) => {
        await updateRuntimeIncidentRemediation(runtimeIncidentPath, incident.incidentId, { status });
      },
    });
  } catch (error) {
    console.error("[incident:remediation] guarded playbook stopped", {
      incidentId: incident.incidentId,
      action: remediation.action,
      code: String(error?.code || "INCIDENT_REMEDIATION_FAILED").slice(0, 80),
    });
    result = {
      status: "needs_user",
      verified: false,
      actionTaken: `The guarded ${remediation.action} playbook started but stopped safely before it could prove recovery.`,
      verification: `The playbook returned ${String(error?.code || "INCIDENT_REMEDIATION_FAILED").slice(0, 80)}. The incident has not been marked fixed.`,
      nextAction: remediation.action === "codex_draft_repair"
        ? "Open GitHub Actions and verify the dedicated incident-repair token and OPENAI_API_KEY secret, then retry the repair workflow."
        : remediation.proposedSolution || incident.nextAction,
      completedAt: new Date().toISOString(),
    };
  }
  if (result.status === "in_progress") return result;
  if (result.status === "repair_dispatched" && remediation.codexFirst === true) {
    await updateRuntimeIncidentRemediation(runtimeIncidentPath, incident.incidentId, {
      ...result,
      codexMemoPreservedAt: remediation.codexMemoPreservedAt || new Date().toISOString(),
      summary: "The sanitized incident memo was accepted by the isolated Codex repair workflow. Telegram is waiting for the reviewed result.",
    });
    return result;
  }
  await preserveIncidentRemediationUpdate(incident, result, generation);
  return result;
}

async function safelyNotifyRuntimeFailure(error, context = {}) {
  if(!context.signupBugCaptureAttempted&&shouldCaptureRuntimeBug(context)){
    const bug=await safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,error,
      stage:runtimeBugStage({stage:error?.signupDiagnosticStage||context.signupStage,route:context.route}),attemptId:context.signupAttemptId,assistantFailure:context.assistantFailure,provisioningFailure:context.provisioningFailure,
      release:process.env.RENDER_GIT_COMMIT||''});
    if(!bug.recorded)console.warn('[bug-history] runtime capture unconfirmed; no capture retry');
  }
  const baseIncident = buildRuntimeIncident(error, context);
  const remediation = context.reasonCode === 'VAPI_CALL_SYNC_DELAYED' ? {
    action: 'none', status: 'verifying', automatic: false, requiresUser: false,
    proposedSolution: 'Wait for the next scheduled sync; investigate if the delay persists. Only a full successful sync clears this incident.',
    safetyBoundary: 'Do not replay customer texts, signups, payments, or resource purchases.',
  } : createIncidentRemediationPlan(baseIncident, {
    safeAutoRepairEnabled: INCIDENT_SAFE_AUTO_REPAIR_ENABLED && !TELEGRAM_GUARDED_ACTIONS_ENABLED,
    codeRepairEnabled: INCIDENT_CODE_REPAIR_ENABLED && (baseIncident.reasonCode !== INVESTIGATION_REASON || INCIDENT_INVESTIGATION_ENABLED),
    investigationEnabled: INCIDENT_INVESTIGATION_ENABLED,
    codeRepairConfigured: Boolean(
      incidentRepairCredentialConfigured()
      && GITHUB_INCIDENT_REPAIR_REPO
      && INCIDENT_REPAIR_DISPATCH_SECRET.length >= 32
    ),
  });
  const preparedIncident = { ...baseIncident, remediation };
  const exactAdminUrl = `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${preparedIncident.incidentId}`;
  const needsAttentionDestination = `Needs Attention → INC-${preparedIncident.incidentId.slice(0, 8).toUpperCase()}`;
  const providerDestination = String(preparedIncident.signInDestination || "").trim();
  const signInDestination = providerDestination && !/^needs attention\b/i.test(providerDestination)
    ? `${needsAttentionDestination}; then ${providerDestination}`
    : needsAttentionDestination;
  const incidentForDelivery = {
    ...preparedIncident,
    adminUrl: exactAdminUrl,
    signInDestination,
  };
  let recorded;
  try {
    recorded = await recordRuntimeIncident(runtimeIncidentPath, incidentForDelivery);
  } catch (storeError) {
    console.error("[runtime-incident] incident snapshot store failed", {
      incidentId: preparedIncident.incidentId,
      code: String(storeError?.code || "RUNTIME_INCIDENT_STORE_FAILED").slice(0, 80),
    });
    return { incidentId: preparedIncident.incidentId, recorded: false };
  }
  if (!recorded.recorded) {
    console.error("[runtime-incident] incident snapshot could not be persisted", {
      incidentId: preparedIncident.incidentId,
      reason: recorded.reason || "runtime_incident_store_failed",
    });
  }
  void (async () => {
    if (!recorded.recorded) {
      console.error("[incident:remediation] stopped because the incident memo was not preserved", {
        incidentId: preparedIncident.incidentId,
      });
      return;
    }
    if (remediation.codexFirst === true && remediation.automatic === true) {
      const memo = await updateRuntimeIncidentRemediation(runtimeIncidentPath, preparedIncident.incidentId, {
        status: remediation.status,
        codexMemoPreservedAt: new Date().toISOString(),
        summary: "A sanitized incident memo was saved for Codex review before any Telegram owner alert.",
      });
      if (!memo.updated) return;
      await runAutomatedRuntimeRemediation(incidentForDelivery, memo.item);
      return;
    }
    if (!RUNTIME_TELEGRAM_ALERTS_ENABLED) return;
    const controls = await createIncidentTelegramApprovalControls(
      incidentForDelivery,
      recorded.item?.remediation?.generation || 1
    );
    const queued = await queueTelegramAlertSafely({
      text: buildIncidentTelegramAlert(incidentForDelivery),
      adminUrl: exactAdminUrl,
      buttonText: "Open exact incident",
      dedupeKey: `initial:${preparedIncident.incidentId}:g${recorded.item?.remediation?.generation || 1}${context.reasonCode === 'VAPI_CALL_SYNC_DELAYED' ? `:${preparedIncident.severity}` : ''}`,
      inlineKeyboard: controls.replyMarkup,
    });
    if (!queued?.queued && !queued?.duplicate) return;
    const preservation = await updateRuntimeIncidentRemediation(runtimeIncidentPath, preparedIncident.incidentId, {
      status: recorded.item?.remediation?.status || remediation.status,
      initialReportPreservedAt: new Date().toISOString(),
      initialReportDelivery: queued.delivered === true ? "sent" : "queued",
      initialReportOutboxId: queued.id,
      summary: "The initial Telegram incident report was saved durably before delivery or remediation started.",
    });
    if (!preservation.updated) return;
    await drainTelegramOutbox("new-incident");
  })().catch((remediationError) => {
    console.error("[incident:remediation] asynchronous incident workflow stopped safely", {
      incidentId: preparedIncident.incidentId,
      code: String(remediationError?.code || "INCIDENT_REMEDIATION_FAILED").slice(0, 80),
    });
  });
  return { incidentId: preparedIncident.incidentId, recorded: recorded.recorded };
}

async function reportPreviousFatalIncident() {
  return reportStoredFatalIncident({
    filePath: fatalIncidentPath,
    notify: async (incident) => {
      const error = Object.assign(new Error(incident.message), { code: incident.reasonCode });
      const context = {
        area: "API process crash",
        reasonCode: incident.reasonCode,
        reason: `The previous API process stopped with this captured error: ${incident.message}`,
        release: incident.release,
        detectedAt: incident.recordedAt,
        whatFailed: "The My AI PA API process crashed and restarted",
        impact: "Requests may have failed until the hosting platform restarted the API process.",
        snapshot: {
          Origin: incident.origin,
          "Crash time": incident.recordedAt,
          Release: incident.release || "unknown",
        },
        lastCheckpoint: "The process-level crash monitor saved this redacted reason to the persistent My AI PA data disk before Node exited.",
        nextAction: "Open the server logs around the crash time, identify the failing workflow, and verify API readiness before retrying affected work.",
      };
      const baseIncident = buildRuntimeIncident(error, context);
      const remediation = createIncidentRemediationPlan(baseIncident, {
        safeAutoRepairEnabled: INCIDENT_SAFE_AUTO_REPAIR_ENABLED && !TELEGRAM_GUARDED_ACTIONS_ENABLED,
        codeRepairEnabled: INCIDENT_CODE_REPAIR_ENABLED && !TELEGRAM_GUARDED_ACTIONS_ENABLED,
        codeRepairConfigured: Boolean(
          incidentRepairCredentialConfigured()
          && GITHUB_INCIDENT_REPAIR_REPO
          && INCIDENT_REPAIR_DISPATCH_SECRET.length >= 32
        ),
      });
      const preparedIncident = { ...baseIncident, remediation };
      const exactAdminUrl = `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${preparedIncident.incidentId}`;
      const incidentForDelivery = {
        ...preparedIncident,
        adminUrl: exactAdminUrl,
        signInDestination: `Needs Attention → INC-${preparedIncident.incidentId.slice(0, 8).toUpperCase()}, then Render logs`,
      };
      const recorded = await recordRuntimeIncident(runtimeIncidentPath, incidentForDelivery);
      if (!recorded.recorded) {
        console.error("[fatal-incident] admin snapshot could not be persisted", {
          incidentId: preparedIncident.incidentId,
          reason: recorded.reason || "runtime_incident_store_failed",
        });
      }
      if (!RUNTIME_TELEGRAM_ALERTS_ENABLED || !recorded.recorded) {
        return { sent: false, queued: false, reason: "telegram_alert_not_preserved" };
      }
      const controls = await createIncidentTelegramApprovalControls(
        incidentForDelivery,
        recorded.item?.remediation?.generation || 1
      );
      const queued = await queueTelegramAlertSafely({
        text: buildIncidentTelegramAlert(incidentForDelivery),
        adminUrl: exactAdminUrl,
        buttonText: "Open exact incident",
        dedupeKey: `initial:${preparedIncident.incidentId}:g${recorded.item?.remediation?.generation || 1}`,
        inlineKeyboard: controls.replyMarkup,
      });
      if (queued.queued || queued.duplicate) {
        const preservation = await updateRuntimeIncidentRemediation(runtimeIncidentPath, preparedIncident.incidentId, {
          status: recorded.item?.remediation?.status || remediation.status,
          initialReportPreservedAt: new Date().toISOString(),
          initialReportDelivery: queued.delivered === true ? "sent" : "queued",
          initialReportOutboxId: queued.id,
          summary: "The initial Telegram fatal-incident report was saved durably before delivery or remediation started.",
        });
        if (preservation.updated) void drainTelegramOutbox("stored-fatal-incident");
        return { sent: false, queued: true, durable: true };
      }
      return { sent: false, queued: false, reason: "telegram_queue_failed" };
    },
  });
}

app.use((err, req, res, _next) => {
  const tracedProvisioningFailure = provisioningRequestTrace.failure(req, err);
  const status = err.statusCode || 500;
  const message = err.message || "Internal server error";
  const captureAttempted=req.signupAssistantFailureCaptureAttempted===true||req.signupProvisioningFailureCaptureAttempted===true;
  const journalAllowed=!captureAttempted&&shouldCaptureRuntimeBug({method:req.method});
  if (status >= 500 || err.code === "CALL_RECORD_IDENTITY_CONFLICT") {
    if (!tracedProvisioningFailure) console.error(err);
    if (!err.telegramIncidentHandled) {
      const route = typeof req?.route?.path === "string" ? req.route.path : req?.path || "";
      const area = runtimeAreaForRoute(route);
      safelyNotifyRuntimeFailure(err, {
        signupAttemptId:req.signupProvisioningAttemptId||req.signupDiagnosticAttemptId,
        signupStage:runtimeBugStage({stage:err.signupDiagnosticStage,route}),
        assistantFailure:req.signupAssistantFailure,
        provisioningFailure:req.signupProvisioningFailure,
        signupBugCaptureAttempted:captureAttempted,
        area,
        method: req?.method,
        route,
        status,
        upstreamStatus: err.upstreamStatus,
        businessName: err.businessName || "",
        snapshot: {
          "Business ID": err.businessId || "unconfirmed",
          ...((req.vapiWebhookAuthenticated && req.body?.message?.call?.id)
            ? { "Call ID": String(req.body.message.call.id).slice(0, 120) } : {}),
        },
        ...(err.callPersistenceFailure === true ? {
          reasonCode: 'CALL_RECORD_SAVE_FAILED',
          ...((req.vapiWebhookAuthenticated && req.body?.message?.call?.id)
            ? { dedupeFingerprint: `${String(req.body.message.call.id).slice(0, 120)}:call-record-save` } : {}),
        } : {}),
        whatFailed: err.callPersistenceFailure === true ? 'The post-call record could not be saved'
          : `${String(req?.method || "REQUEST").toUpperCase()} ${route || "application route"} returned an error`,
        impact: err.callPersistenceFailure === true
          ? 'Call history and trial-usage reconciliation may be incomplete. This does not prove the conversation or texts failed.'
          : area === "customer signup"
          ? "A customer could not complete signup or phone-agent setup from this request. No success should be assumed."
          : "The affected My AI PA request did not finish for the person using it.",
        lastCheckpoint: "The request reached the My AI PA API and failed before a successful response was returned.",
        nextAction: area === "customer signup"
          ? "Open Needs Attention, review the signup snapshot and provider state, then recover it only after duplicate provisioning is ruled out."
          : "Open Needs Attention and the server logs, verify the affected provider state, then retry only when duplicate work is ruled out.",
      });
    } else if(journalAllowed)void safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,error:err,
      stage:runtimeBugStage({stage:err.signupDiagnosticStage,route:req.route?.path}),attemptId:req.signupProvisioningAttemptId||req.signupDiagnosticAttemptId,assistantFailure:req.signupAssistantFailure,provisioningFailure:req.signupProvisioningFailure,release:process.env.RENDER_GIT_COMMIT||''});
  } else if(journalAllowed&&status>=400&&(req.signupProvisioningAttemptId||req.signupDiagnosticAttemptId||req.signupAssistantFailure)){
    void safelyRecordSignupBug({prisma,listSignups:listSignupDashboardRecords,error:err,
      stage:runtimeBugStage({stage:err.signupDiagnosticStage,route:req.route?.path}),attemptId:req.signupProvisioningAttemptId||req.signupDiagnosticAttemptId,assistantFailure:req.signupAssistantFailure,provisioningFailure:req.signupProvisioningFailure,release:process.env.RENDER_GIT_COMMIT||''});
  }
  const body = { error: message };
  if (String(err.code || "").startsWith("MAKE_SIGNUP_")) {
    body.code = err.code;
  }
  if (/^\/api\/integrations\/(?:twilio\/purchase-number|vapi\/(?:create-signup-assistant|import-twilio-number))$/.test(req.path || "")) {
    const diagnostic = sanitizeMakeFailureEnvelope({ providerCode: err.providerCode || err.cause?.code || err.code,
      providerStatus: err.providerStatus || err.upstreamStatus });
    if (diagnostic.providerCode) body.code = diagnostic.providerCode;
    if (diagnostic.providerStatus) body.providerStatus = diagnostic.providerStatus;
    const receiptFailure = receiptFailureEnvelope(err);
    if (receiptFailure) Object.assign(body, receiptFailure);
  }
  if (Number.isInteger(err.upstreamStatus) && err.upstreamStatus >= 400 && err.upstreamStatus <= 599) {
    body.upstreamStatus = err.upstreamStatus;
  }
  res.status(status).json(body);
});

function runBackgroundJob(jobName, task, phase = "scheduled") {
  return Promise.resolve()
    .then(task)
    .catch((err) => {
      console.error(`[${jobName}] ${phase} run failed`, err);
      if (jobName === 'Vapi call sync' && err.callSyncFailureRecorded) return null;
      safelyNotifyRuntimeFailure(err, {
        area: `${jobName} background job`,
        phase,
        whatFailed: `${jobName} background job failed`,
        ...(safeReadinessDiagnostic(err.readinessDiagnostic)?{
          signupAttemptId:err.signupAttemptId,businessName:err.businessName,
          snapshot:{'Failed check':'My AI PA SMS-backend readiness GET','Check result':err.readinessDiagnostic.phase,
            'Elapsed ms':err.readinessDiagnostic.elapsedMs,'Timeout ms':err.readinessDiagnostic.timeoutMs},
        }:{}),
        impact: "Scheduled My AI PA follow-up or maintenance work may be delayed until the next successful run.",
        lastCheckpoint: `The ${phase} job started but did not finish normally.`,
        nextAction: "Open the server logs and Needs Attention, confirm whether any partial provider action occurred, then run or wait for a safe retry.",
        ...(jobName === 'public provider status' ? providerStatusFailureContext(err) : {}),
      });
      return null;
    });
}

function incidentFromRuntimeAttentionItem(item) {
  if (!item?.id) return null;
  return {
    incidentId: item.id,
    severity: item.severity,
    whatFailed: item.title,
    reasonCode: item.incident?.reasonCode,
    reason: item.incident?.reason,
    impact: item.incident?.impact || item.summary,
    snapshot: item.snapshot || {},
    lastCheckpoint: item.incident?.lastCheckpoint,
    nextAction: item.incident?.nextAction,
    detectedAt: item.detectedAt,
    remediation: item.remediation,
    adminUrl: `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${item.id}`,
    signInDestination: `Needs Attention → INC-${item.id.slice(0, 8).toUpperCase()}`,
  };
}

function runtimeIncidentHasCustomerImpact(item) {
  if (String(item?.severity || "").toLowerCase() !== "critical") return false;
  const evidence = [
    item?.businessName,
    item?.summary,
    item?.incident?.impact,
    item?.snapshot?.Business,
    item?.snapshot?.business,
  ].filter(Boolean).join(" ");
  if (!evidence.trim()) return false;
  return !/no customer confirmed|no customer impact|synthetic|test only/i.test(evidence);
}

async function preserveDueCodexContainmentReports(now = Date.now()) {
  if (!RUNTIME_TELEGRAM_ALERTS_ENABLED) return { preserved: 0, skipped: true };
  let preserved = 0;
  const candidates = (await listRuntimeIncidents(runtimeIncidentPath))
    .filter((item) => item?.remediation?.codexFirst === true)
    .filter((item) => item?.remediation?.automatic === true)
    .filter((item) => !item?.remediation?.containmentReportPreservedAt)
    .filter((item) => !["resolved", "recovered", "repair_ready", "needs_user", "failed", "not_required"].includes(String(item?.remediation?.status || "")))
    .filter((item) => runtimeIncidentHasCustomerImpact(item))
    .filter((item) => now - new Date(item?.detectedAt || 0).getTime() >= INCIDENT_CONTAINMENT_NOTICE_AFTER_MS)
    .slice(0, 20);

  for (const item of candidates) {
    const incident = incidentFromRuntimeAttentionItem(item);
    if (!incident) continue;
    const business = item.businessName || item.snapshot?.Business || "A customer";
    const queued = await queueTelegramAlertSafely({
      text: [
        "🟡 MY AI PA — SAFELY CONTAINED",
        `${business}: ${item.title || "a customer workflow stopped"}.`,
        "My AI PA stopped before claiming the signup or repair succeeded. No duplicate phone, assistant, or billing action is being assumed.",
        "Codex is checking the cause now. You do not need to act yet; you will receive a plain-language result when the guarded investigation finishes.",
        `Reference: INC-${String(item.id).slice(0, 8).toUpperCase()}`,
      ].join("\n"),
      adminUrl: incident.adminUrl,
      buttonText: "Open contained issue",
      dedupeKey: `containment:${item.id}:g${Math.max(1, Number(item.remediation?.generation || 1))}`,
    });
    if (!queued?.queued && !queued?.duplicate) continue;
    const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, item.id, {
      status: item.remediation.status,
      containmentReportPreservedAt: new Date(now).toISOString(),
      containmentReportDelivery: queued.delivered === true ? "sent" : queued.duplicate ? "duplicate" : "queued",
      containmentReportOutboxId: queued.id,
      summary: "A short customer-impact containment notice was saved while Codex continued the guarded investigation.",
    });
    if (transition.updated) preserved += 1;
  }
  return { preserved, skipped: false };
}

async function preserveMissingInitialIncidentReports() {
  if (!RUNTIME_TELEGRAM_ALERTS_ENABLED) return { preserved: 0, skipped: true };
  let preserved = 0;
  const candidates = (await listRuntimeIncidents(runtimeIncidentPath))
    .filter((item) => !item?.remediation?.initialReportPreservedAt)
    .filter((item) => item?.remediation?.codexFirst !== true)
    .slice(0, 20);
  for (const item of candidates) {
    const incident = incidentFromRuntimeAttentionItem(item);
    if (!incident) continue;
    const generation = Math.max(1, Number(item.remediation?.generation || 1));
    const controls = await createIncidentTelegramApprovalControls(incident, generation);
    const queued = await queueTelegramAlertSafely({
      text: buildIncidentTelegramAlert(incident),
      adminUrl: incident.adminUrl,
      buttonText: "Open exact incident",
      dedupeKey: `initial:${item.id}:g${generation}`,
      inlineKeyboard: controls.replyMarkup,
    });
    if (!queued?.queued && !queued?.duplicate) continue;
    const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, item.id, {
      status: item.remediation?.status || "needs_user",
      initialReportPreservedAt: new Date().toISOString(),
      initialReportDelivery: queued.delivered === true ? "sent" : "queued",
      initialReportOutboxId: queued.id,
      summary: "The initial Telegram incident report was recovered and saved durably before remediation continued.",
    });
    if (transition.updated) preserved += 1;
  }
  return { preserved, skipped: false };
}

async function reconcileIncidentReportReceipts() {
  let initialReports = 0;
  let containmentReports = 0;
  let completionReports = 0;
  const acknowledgeAfterDelivery = [];
  for (const item of (await listRuntimeIncidents(runtimeIncidentPath)).slice(0, 100)) {
    let latest = item;
    const containmentReceipt = latest.remediation?.containmentReportDelivery === "queued"
      ? await getTelegramDeliveryReceipt(telegramOutboxPath, latest.remediation.containmentReportOutboxId)
      : null;
    if (containmentReceipt) {
      const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, latest.id, {
        status: latest.remediation.status,
        containmentReportDelivery: "sent",
        summary: "Telegram confirmed delivery of the customer-impact containment notice.",
      });
      if (transition.updated) {
        latest = transition.item;
        containmentReports += 1;
      }
    }
    const initialReceipt = latest.remediation?.initialReportDelivery === "queued"
      ? await getTelegramDeliveryReceipt(telegramOutboxPath, latest.remediation.initialReportOutboxId)
      : null;
    if (initialReceipt) {
      const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, latest.id, {
        status: latest.remediation.status,
        initialReportDelivery: "sent",
        summary: "Telegram confirmed delivery of the durable initial incident report.",
      });
      if (transition.updated) {
        latest = transition.item;
        initialReports += 1;
      }
    }
    const completionReceipt = latest.remediation?.completionReportDelivery === "queued"
      ? await getTelegramDeliveryReceipt(telegramOutboxPath, latest.remediation.completionReportOutboxId)
      : null;
    if (completionReceipt) {
      const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, latest.id, {
        status: latest.remediation.status,
        completionReportDelivery: "sent",
        summary: "Telegram confirmed delivery of the durable remediation follow-up.",
      });
      if (transition.updated) {
        latest = transition.item;
        completionReports += 1;
      }
    }
    if (
      latest.remediation?.completionReportDelivery === "sent"
      && ["resolved", "recovered"].includes(String(latest.remediation.status || ""))
      && ["TELEGRAM_OUTBOX_DELIVERY_RETRYING", "TELEGRAM_OUTBOX_DRAIN_FAILED"].includes(String(latest.incident?.reasonCode || ""))
    ) {
      acknowledgeAfterDelivery.push(latest.id);
    }
  }
  for (const incidentId of acknowledgeAfterDelivery) await acknowledgeRuntimeIncident(runtimeIncidentPath, incidentId);
  return { initialReports, containmentReports, completionReports, acknowledged: acknowledgeAfterDelivery.length };
}

async function resumeInterruptedIncidentRemediations() {
  if (!RUNTIME_TELEGRAM_ALERTS_ENABLED && !INCIDENT_CODE_REPAIR_ENABLED) {
    return { resumed: 0, skipped: true };
  }
  let resumed = 0;
  const candidates = (await listRuntimeIncidents(runtimeIncidentPath))
    .filter((item) => item?.remediation?.automatic === true)
    .filter((item) => ["queued", "repairing", "verifying"].includes(String(item.remediation.status || "")))
    .filter((item) => item.remediation.codexFirst === true
      ? item.remediation.codexMemoPreservedAt
      : item.remediation.initialReportPreservedAt)
    .slice(0, 20);
  for (const candidate of candidates) {
    let item = candidate;
    if (item.remediation.codexFirst !== true && item.remediation.initialReportDelivery !== "sent") continue;
    const incident = incidentFromRuntimeAttentionItem(item);
    if (!incident) continue;
    await runAutomatedRuntimeRemediation(incident, item);
    resumed += 1;
  }
  return { resumed, skipped: false };
}

async function reconcileDispatchedIncidentRepairs() {
  if (!INCIDENT_CODE_REPAIR_ENABLED || !incidentRepairCredentialConfigured() || !GITHUB_INCIDENT_REPAIR_REPO) {
    return { reconciled: 0, skipped: true };
  }
  const githubToken = await getIncidentRepairGitHubToken();
  if (!githubToken) return { reconciled: 0, skipped: true };
  let reconciled = 0;
  const now = Date.now();
  const candidates = (await listRuntimeIncidents(runtimeIncidentPath))
    .filter((item) => item?.remediation?.action === "codex_draft_repair")
    .filter((item) => item?.remediation?.status === "repair_dispatched")
    .filter((item) => now - new Date(item.remediation.updatedAt || item.detectedAt || 0).getTime() >= 10 * 60 * 1000)
    .slice(0, 5);
  for (const item of candidates) {
    const incident = incidentFromRuntimeAttentionItem(item);
    if (!incident) continue;
    try {
      let result = await findCodexIncidentRepairRun({
        incident,
        generation: item.remediation.generation || 1,
        token: githubToken,
        repository: GITHUB_INCIDENT_REPAIR_REPO,
        now,
      });
      if (!result && now - new Date(item.remediation.updatedAt || item.detectedAt || 0).getTime() >= 20 * 60 * 1000) {
        result = {
          status: "needs_user",
          verified: false,
          actionTaken: "My AI PA could not find the exact guarded GitHub repair run after the reconciliation window and did not start a replacement automatically.",
          verification: "No production fix is being claimed, and duplicate repair spending was avoided.",
          nextAction: "Open GitHub Actions, verify the incident-repair workflow and dedicated token, then decide whether a new draft should be authorized.",
          referenceUrl: `https://github.com/${GITHUB_INCIDENT_REPAIR_REPO}/actions/workflows/codex-incident-repair.yml`,
          completedAt: new Date(now).toISOString(),
        };
      }
      if (result?.status !== "needs_user") continue;
      const delivery = await preserveIncidentRemediationUpdate(
        incident,
        result,
        item.remediation.generation || 1
      );
      if (delivery.preserved) reconciled += 1;
    } catch (error) {
      console.error("[incident:remediation] GitHub repair reconciliation failed", {
        incidentId: item.id,
        code: String(error?.code || "GITHUB_INCIDENT_REPAIR_RECONCILIATION_FAILED").slice(0, 80),
      });
    }
  }
  return { reconciled, skipped: false };
}

async function reconcileReadyIncidentPullRequests() {
  if (!TELEGRAM_GUARDED_ACTIONS_ENABLED || !incidentRepairCredentialConfigured() || !GITHUB_INCIDENT_REPAIR_REPO) {
    return { ready: 0, pending: 0, skipped: true };
  }
  const githubToken = await getIncidentRepairGitHubToken();
  if (!githubToken) return { ready: 0, pending: 0, skipped: true };
  let ready = 0;
  let pending = 0;
  const candidates = (await listRuntimeIncidents(runtimeIncidentPath))
    .filter((item) => item?.remediation?.status === "repair_ready")
    .filter((item) => item?.remediation?.pullRequest && !item?.remediation?.telegramApprovalId)
    .slice(0, 5);
  for (const item of candidates) {
    const pull = item.remediation.pullRequest;
    try {
      const readiness = await inspectPullRequestLandingReadiness({
        token: githubToken,
        repository: GITHUB_INCIDENT_REPAIR_REPO,
        prNumber: pull.prNumber,
        headSha: pull.headSha,
      });
      if (readiness.reason === "pull_request_still_draft" && readiness.nodeId) {
        await markPullRequestReadyForReview({ token: githubToken, nodeId: readiness.nodeId });
        pending += 1;
        continue;
      }
      if (!readiness.ready) {
        pending += 1;
        continue;
      }
      const approval = await createTelegramApproval({
        prismaClient: prisma,
        purpose: "PR_LANDING",
        targetType: "pull_request",
        targetId: String(pull.prNumber),
        context: { prNumber: pull.prNumber, headSha: pull.headSha, openUrl: pull.prUrl },
        dedupeKey: `pr:${pull.prNumber}:${pull.headSha}`,
        expiresInMs: 2 * 60 * 60 * 1000,
      });
      if (approval?.status !== "PENDING") continue;
      const replyMarkup = buildApprovalKeyboard(approval, TELEGRAM_ACTION_SIGNING_SECRET);
      const queued = await queueTelegramAlertSafely({
        text: [
          "✅ MY AI PA — GUARDED REPAIR READY",
          `Pull request: #${pull.prNumber}`,
          `Exact head: ${pull.headSha.slice(0, 12)}`,
          "Independent tests passed, required checks are green, and no unresolved review thread remains.",
          "",
          "Approve only if you want this exact head squash-merged and its deployment monitored.",
        ].join("\n"),
        adminUrl: pull.prUrl,
        buttonText: "Open PR",
        inlineKeyboard: replyMarkup,
        dedupeKey: `pr-landing-approval:${pull.prNumber}:${pull.headSha}`,
      });
      if (!queued?.queued && !queued?.duplicate) continue;
      const transition = await updateRuntimeIncidentRemediation(runtimeIncidentPath, item.id, {
        status: "repair_ready",
        telegramApprovalId: approval.publicId,
        summary: `Telegram merge approval was preserved for PR #${pull.prNumber} at ${pull.headSha.slice(0, 12)}.`,
      });
      if (transition.updated) ready += 1;
    } catch (error) {
      pending += 1;
      console.error("[incident:pr-approval] readiness reconciliation failed", {
        incidentId: item.id,
        code: String(error?.code || "PR_APPROVAL_RECONCILIATION_FAILED").slice(0, 80),
      });
    }
  }
  return { ready, pending, skipped: false };
}

async function drainTelegramOutbox(phase = "scheduled") {
  try {
    await preserveDueCodexContainmentReports();
    await preserveMissingInitialIncidentReports();
    await reconcileReadyIncidentPullRequests();
    let result = await processTelegramOutbox({
      filePath: telegramOutboxPath,
      token: TELEGRAM_BOT_TOKEN,
      chatId: TELEGRAM_CHAT_ID,
    });
    if (!result.skipped && !result.busy) {
      await reconcileIncidentReportReceipts();
      const resumed = await resumeInterruptedIncidentRemediations();
      const codeRepairs = await reconcileDispatchedIncidentRepairs();
      if (resumed.resumed > 0 || codeRepairs.reconciled > 0) {
        const followUp = await processTelegramOutbox({
          filePath: telegramOutboxPath,
          token: TELEGRAM_BOT_TOKEN,
          chatId: TELEGRAM_CHAT_ID,
        });
        if (!followUp.skipped && !followUp.busy) {
          result = {
            ...result,
            processed: Number(result.processed || 0) + Number(followUp.processed || 0),
            sent: Number(result.sent || 0) + Number(followUp.sent || 0),
            sentItemIds: [...(result.sentItemIds || []), ...(followUp.sentItemIds || [])],
            retried: Number(result.retried || 0) + Number(followUp.retried || 0),
            permanentFailures: Number(result.permanentFailures || 0) + Number(followUp.permanentFailures || 0),
            remaining: followUp.remaining,
          };
          await reconcileIncidentReportReceipts();
        }
      }
    }
    if (result.retried || result.permanentFailures) {
      const reasonCode = result.permanentFailures
        ? "TELEGRAM_OUTBOX_MESSAGE_REJECTED"
        : "TELEGRAM_OUTBOX_DELIVERY_RETRYING";
      const error = Object.assign(new Error(
        result.permanentFailures
          ? "Telegram rejected one or more saved incident messages as malformed."
          : "Telegram delivery failed temporarily; saved incident messages remain queued for retry."
      ), { code: reasonCode });
      const baseIncident = buildRuntimeIncident(error, {
        area: "Telegram incident delivery",
        phase,
        severity: result.permanentFailures ? "critical" : "warning",
        reasonCode,
        reason: error.message,
        whatFailed: result.permanentFailures
          ? "Telegram rejected a saved My AI PA incident alert"
          : "Telegram incident delivery is retrying",
        impact: result.permanentFailures
          ? "At least one incident alert could not be delivered and needs a safe message-format review."
          : "Incident details are preserved on disk, but Telegram notification is delayed until delivery recovers.",
        snapshot: {
          "Messages processed": result.processed || 0,
          "Messages retrying": result.retried || 0,
          "Messages rejected": result.permanentFailures || 0,
          "Messages remaining": result.remaining || 0,
        },
        lastCheckpoint: "The alert was already redacted and saved in the persistent Telegram outbox before delivery was attempted.",
        nextAction: "Verify the Telegram bot credentials and API response in the server logs. Do not delete the outbox; it will retry automatically.",
      });
      const incident = {
        ...baseIncident,
        remediation: createIncidentRemediationPlan(baseIncident, {
          safeAutoRepairEnabled: INCIDENT_SAFE_AUTO_REPAIR_ENABLED,
        }),
      };
      const recorded = await recordRuntimeIncident(runtimeIncidentPath, incident);
      if (!recorded.recorded) {
        console.error("[telegram:outbox] delivery issue snapshot could not be persisted", {
          reason: recorded.reason || "runtime_incident_store_failed",
        });
      }
    } else if (!result.skipped && !result.busy) {
      if (Number(result.remaining || 0) !== 0) return result;
      for (const item of await listRuntimeIncidents(runtimeIncidentPath)) {
        if (
          ["TELEGRAM_OUTBOX_DELIVERY_RETRYING", "TELEGRAM_OUTBOX_DRAIN_FAILED"].includes(String(item?.incident?.reasonCode || ""))
          && !["resolved", "recovered"].includes(String(item?.remediation?.status || ""))
        ) {
          const recovery = {
            status: "recovered",
            verified: true,
            actionTaken: "My AI PA preserved the redacted alerts on disk and retried them through the durable Telegram outbox.",
            verification: "Telegram accepted every queued incident message and the saved outbox is now empty.",
            nextAction: "No action is required. Review the delivered incident reports in order.",
            completedAt: new Date().toISOString(),
          };
          await preserveIncidentRemediationUpdate({
            incidentId: item.id,
            reasonCode: item.incident?.reasonCode,
            adminUrl: `${FRONTEND_APP_URL}/#/admin?tab=attention&incident=${item.id}`,
          }, recovery, item.remediation?.generation || 1);
        }
      }
    }
    return result;
  } catch (error) {
    console.error("[telegram:outbox] drain failed", {
      phase,
      code: String(error?.code || "TELEGRAM_OUTBOX_DRAIN_FAILED").slice(0, 80),
    });
    const baseIncident = buildRuntimeIncident(error, {
      area: "Telegram incident delivery",
      phase,
      severity: "critical",
      reasonCode: "TELEGRAM_OUTBOX_DRAIN_FAILED",
      whatFailed: "The saved Telegram incident queue could not be processed",
      impact: "Incident messages remain on disk but cannot be delivered until the queue processor recovers.",
      lastCheckpoint: "My AI PA attempted to open and process the persistent Telegram outbox.",
      nextAction: "Check persistent-disk access and Telegram outbox logs, repair the queue processor, then allow the automatic retry to run.",
    });
    const incident = {
      ...baseIncident,
      remediation: createIncidentRemediationPlan(baseIncident, {
        safeAutoRepairEnabled: INCIDENT_SAFE_AUTO_REPAIR_ENABLED,
      }),
    };
    await recordRuntimeIncident(runtimeIncidentPath, incident);
    return { processed: 0, sent: 0, retried: 0, permanentFailures: 0, error: "outbox_drain_failed" };
  }
}

function startBackgroundJobs() {
  // Fixed public GET feeds only. No sends, private provider APIs or repair actions.
  let providerStatusReading=false;
  const refreshStatus=async()=>{if(providerStatusReading)return;providerStatusReading=true;
    try{await refreshProviderStatuses({prisma});}finally{providerStatusReading=false;}};
  if(process.env.PROVIDER_STATUS_POLL_ENABLED!=='false'){
    runBackgroundJob('public provider status',refreshStatus,'initial');
    setInterval(()=>runBackgroundJob('public provider status',refreshStatus),5*60*1000);
  }
  // Explicit staging-only opt-in. The production service is denied even if a
  // configuration mistake sets every staging flag. No production route change.
  if (stagingWorkerEnabled(process.env)) {
    const processStagingIntake = () => drainStagingIntakeQueue({ prisma, sendHandoff:async item=>{
      const lead = await prisma.lead.findUnique({ where:{id:item.leadId} });
      return createAndDispatchLeadHandoff({lead,businessId:item.businessId,callId:item.callDbId,sourceEventId:item.sourceEventId});
    } });
    runBackgroundJob('staging confirmed intake delivery',processStagingIntake,'initial');
    setInterval(()=>runBackgroundJob('staging confirmed intake delivery',processStagingIntake),15000);
  }
  runBackgroundJob("verified signup setup", processVerifiedSignupJobs, "initial");
  setInterval(() => runBackgroundJob("verified signup setup", processVerifiedSignupJobs), 15000);
  runBackgroundJob('signup completion delivery polling',pollPendingSignupCompletionMessages,'initial');
  setInterval(()=>runBackgroundJob('signup completion delivery polling',pollPendingSignupCompletionMessages),60*1000);
  runBackgroundJob('saved Twilio delivery reports', processTwilioStatusInbox, 'initial');
  setInterval(() => {
    runBackgroundJob('saved Twilio delivery reports', processTwilioStatusInbox);
  }, 5000);
  runBackgroundJob("signup text delivery polling", pollPendingSignupAgentTests, "initial");
  runBackgroundJob('signup progress alerts', processSignupProgressAlerts, 'initial');
  setInterval(() => runBackgroundJob('signup progress alerts', processSignupProgressAlerts), 60 * 1000);
  setInterval(() => {
    runBackgroundJob("signup text delivery polling", pollPendingSignupAgentTests);
  }, 60 * 1000);
  void drainTelegramOutbox("initial");
  runBackgroundJob("appointment reminders", processAppointmentReminders, "initial");
  runBackgroundJob("sensitive call-data cleanup", cleanupSensitiveCallData, "initial");
  runBackgroundJob("trial reminders", processTrialReminders, "initial");
  runBackgroundJob("trial usage policy", processTrialUsagePolicies, "initial");
  runBackgroundJob("lead handoff", processDueLeadHandoffs, "initial");

  setInterval(() => {
    runBackgroundJob("sensitive call-data cleanup", cleanupSensitiveCallData);
  }, SENSITIVE_CALL_CLEANUP_INTERVAL_MS);

  setInterval(() => {
    runBackgroundJob("trial reminders", processTrialReminders);
  }, TRIAL_REMINDER_CHECK_INTERVAL_MS);

  setInterval(() => {
    runBackgroundJob("trial usage policy", processTrialUsagePolicies);
  }, TRIAL_USAGE_POLICY_INTERVAL_MS);

  setInterval(() => {
    runBackgroundJob("lead handoff", processDueLeadHandoffs);
  }, LEAD_HANDOFF_CHECK_INTERVAL_MS);

  setInterval(() => {
    runBackgroundJob("appointment reminders", processAppointmentReminders);
  }, 5 * 60 * 1000);

  setInterval(() => {
    void drainTelegramOutbox();
  }, 60 * 1000);

  if (VAPI_AUTO_SYNC_ENABLED) {
    // Do not put the first history sweep on the API's startup critical path.
    setTimeout(() => runBackgroundJob("Vapi call sync", syncVapiCalls, "initial"), 30_000);
    setInterval(() => {
      runBackgroundJob("Vapi call sync", syncVapiCalls);
    }, VAPI_AUTO_SYNC_INTERVAL_MS);
  }

  setInterval(() => {
    runBackgroundJob("missed-call alert", markMissedCallAlerts);
  }, 5 * 60 * 1000);

  setInterval(() => {
    runBackgroundJob("daily owner digest", sendDailyDigest);
  }, 24 * 60 * 60 * 1000);
}

function startServer(port = PORT, host) {
  startBackgroundJobs();
  void reportPreviousFatalIncident().catch((error) => {
    console.error("[fatal-incident] stored crash report could not be processed", {
      code: String(error?.code || "FATAL_INCIDENT_REPORT_FAILED").slice(0, 80),
    });
  });
  const server = app.listen(port, host, () => {
    console.log(`My AI PA API listening on http://localhost:${port}`);
    if (TELEGRAM_GUARDED_ACTIONS_ENABLED) {
      void Promise.resolve().then(() => ensureTelegramActionWebhook({
        webhookUrl: TELEGRAM_WEBHOOK_URL,
        webhookSecret: TELEGRAM_WEBHOOK_SECRET,
      }, { token: TELEGRAM_BOT_TOKEN, stateStore: createTelegramWebhookState({
        prisma, token: TELEGRAM_BOT_TOKEN, webhookUrl: new URL(TELEGRAM_WEBHOOK_URL).toString(), webhookSecret: TELEGRAM_WEBHOOK_SECRET,
      }) })).catch((error) => {
        console.error("[telegram:approval] guarded webhook configuration failed", telegramWebhookFailureDiagnostics(error));
      });
    }
  });
  return server;
}

if (require.main === module) {
  console.log("[call-repair-review] AI configuration", require("./callRepairReview").configuration());
  startServer();
}

module.exports = {
  app,
  startServer,
  __test: {
    summarizeVapiToolCalls,
    summarizeVapiToolResults,
    summarizeCompositeNotificationHealth,
    handleTrialAssistantRequest,
    getTrialCallUsage,
    releaseTrialCallReservation,
    reserveTrialCall,
    readTrialGateConfiguration,
    writeTrialGateConfiguration,
    configureTrialGateForSignup,
    processVerifiedSignupJobs,
    processTwilioStatusInbox,
    signupDeliveryGatePassed,
    createBusinessStripeTrial,
    upsertSignupDashboardFromSubscription,
    upsertSignupDashboardRecord,
    deriveCustomerSetupStep,
    getVapiCost,
    getVapiDurationSeconds,
    getVapiRecordingUrl,
    getNextMonthlyAnniversary,
    getWebhookReplayKey,
    claimWebhookReplayStore,
    pruneWebhookReplayStore,
    mapVapiStatus,
    mergeVapiEndOfCallReport,
    summarizeCompositeNotificationHealth,
    createCustomerDashboardLoginCode,
    verifyCustomerDashboardLoginCode,
    maskCustomerDashboardPhone,
    createCustomerDashboardSessionToken,
    getCustomerDashboardSessionLookupHash,
    getCustomerDashboardLookupHash,
    normalizeCustomerDashboardPhone,
    customerDashboardPhonesMatch,
    getCustomerDashboardEmails,
    getCustomerDashboardAccessPriority,
    sortCustomerDashboardLoginRecords,
    planCustomerDashboardLoginEmailRepair,
    sanitizeCustomerStructuredData,
    sanitizeCustomerCall,
    sanitizeSupportDescription,
    redactSupportTextForAi,
    buildCustomerSupportDiagnostics,
    getRuleBasedSupportAnalysis,
    normalizeSupportAnalysis,
    normalizeSubmittedSupportAnalysis,
    getSupportSuggestionRateLimitDecision,
    getSupportReportRateLimitDecision,
    getClientIp,
    extractOpenAiResponseText,
    getSupportTicketNumber,
    sanitizeCustomerSupportReport,
    getSafeRepairDiagnostics,
    buildSupportRepairBrief,
    buildGithubSupportIssue,
    createGithubSupportIssue,
    sendSupportTelegramAlert,
    getVapiCustomerSafeMessages,
    getVapiArtifactMetrics,
    getVapiRecordingConsent,
    resolveTwilioRestAuth,
    normalizeTwilioMessage,
    getTwilioUsageCostByPrefix,
    normalizeTwilioProvisioningAreaCode,
    normalizeTwilioProvisioningVoiceUrl,
    getPublicSignupNetworkStats,
    getIncidentRemediationCanaryStatus,
    setPublicNetworkStatsLoaderForTests,
    purchaseTwilioPhoneNumber,
    createProviderHttpError,
    createOpenAiResponseError,
    createSmtpDeliveryError,
    buildSignupSmsRoutingFailureContext,
    safelyProvisionIsolatedSmsForSignup,
    reconcileVapiPhoneNumberImport,
    importTwilioPhoneNumberToVapi,
    ensureSignupAgentRoute,
    inspectSignupPhoneProvisioning,
    getVapiVoiceSignupExecutionBusinessId,
    getVapiVoiceSignupSmsEnvironment,
    getVoiceSignupReviewReasons,
    normalizeClientErrorType,
    normalizeClientErrorRoute,
    findSignupByOperationalTarget,
    findPendingSignupForDashboardRecord,
    isSupersededSignupDuplicate,
    isSignupSupersessionCandidate,
    signupHasProvisioningOrBillingResources,
    validateSignupSupersession,
    disablePendingSignupAttemptsForRecord,
    buildSupersededSignupRecord,
    buildSafeSignupSupersessionResult,
    getSignupProviderRecoveryDiagnostics,
    assertPendingSignupRecoveryIdentity,
    buildProvisioningReadbackAssessment,
    getVoiceSignupToolArguments,
    isRecoverableVoiceSignupStatus,
    buildRecoveredVoiceSignupPayload,
    findUniqueVapiPhoneForAssistant,
    isSyntheticPausedTestSignupArchiveEligible,
    isExpiredSyntheticSandboxReviewArchiveEligible,
    isStaleSignupArchiveEligible,
    mergeSignupDashboardWithTrialReminders,
    verifySignupCaptcha,
  },
};
