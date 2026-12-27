'use strict';
const { selectTrialSignup } = require('./trialSignupSelection');
const { getTrialLifecycle } = require('./trialUsagePolicy');
const { normalizeE164 } = require('./compositeCallNotifications');
const { pricingSummaryOptionsFromAssistant } = require('../src/features/signup/pricingPolicy');
const { snapshotMode } = require('./testoneTextConsent');
// Opt in one verified business / assistant / receiving line. Never select
// from caller input, a phone suffix, or a signup preference.
const PRICE_ROUTE = '20326e8fb420839388123b5f60b8f74e39be84a83ad786efdc2fa0bc190a700d';
function pricingRecoveryRoute(gate, from) {
  const identity = [gate.businessId, gate.assistantId, gate.phoneNumberId, from];
  return require('node:crypto').createHash('sha256').update(JSON.stringify(identity)).digest('hex') === PRICE_ROUTE;
}
const refuse = () => { throw Object.assign(new Error('notification_route_or_eligibility_unproven'), { code: 'notification_route_or_eligibility_unproven' }); };

// Existing exact voice-gate and open-signup selection; no name/contact matching,
// provisioning, subscription updates, trial reservations or provider reads.
function createAutomaticNotificationContextReader({ prisma, readGate, listSignups, resolveBusinessId, includeControlled = false }) {
  return async call => {
    const routed = await resolveBusinessId(call);
    const gate = await readGate(call);
    if (!gate || gate.status !== 'active' || gate.businessId !== routed
      || gate.assistantId !== call.assistantId || gate.phoneNumberId !== call.phoneNumberId) refuse();
    const signup = selectTrialSignup(listSignups(), gate);
    if (!signup) refuse();
    const lifecycle = getTrialLifecycle(signup);
    if (lifecycle.state !== 'paid' && !(lifecycle.state === 'trial' && lifecycle.endAt > Date.now())) refuse();
    const business = await prisma.business.findUnique({ where: { id: routed }, include: { settings: true } });
    const from = normalizeE164(gate.phoneNumber), owner = normalizeE164(signup.ownerPhone);
    if (!business || business.id !== routed || !business.name || !from || !owner
      || (business.settings?.ownerPhone && normalizeE164(business.settings.ownerPhone) !== owner)
      || normalizeE164(signup.twilioPhoneNumber) !== from
      || (call.phoneNumber?.number && normalizeE164(call.phoneNumber.number) !== from)) refuse();
    const automaticSignupEnrolled = await require('./newSignupAutomaticNotifications').newSignupAutomaticPolicy({prisma,signup,assistantId:gate.assistantId,aiNumber:from});
    const textPermissionMode = snapshotMode(gate);
    const requestRecordMode = gate.businessId===57 && require('./testoneTextConsent').isTargetCall(gate) && gate.assistantSnapshot?.model?.messages?.some(m=>m.role==='system'&&typeof m.content==='string'&&m.content.split('\n').includes(require('./testoneRequestRecord').MARKER));
    const timingQuestionsMode = requestRecordMode && gate.assistantSnapshot.model.messages.some(m=>m.role==='system'&&m.content?.split('\n').includes(require('./testoneRequestRecord').TIMING_MARKER));
    const intakeRecoveryMode = timingQuestionsMode && require('./testoneIntakeRecovery').enabledGate(gate);
    const controlled = require('./controlledConversationPolicy');
    const directSafety = includeControlled && automaticSignupEnrolled && controlled.directSafetyRoute(gate,call);
    const controlledVoiceEligible = directSafety || (controlled.eligibleGate(gate) && (intakeRecoveryMode || automaticSignupEnrolled));
    const summaryTools = gate.assistantSnapshot?.model?.tools?.filter(t=>/^send_call_summaries_auto_\d{4}_[a-f0-9]{8}_v\d+$/i.test(t.function?.name||'')) || [];
    const controlledSummaryToolName = automaticSignupEnrolled ? require('./newSignupAutomaticNotifications').toolName(gate.assistantId,from) : summaryTools.length === 1 ? summaryTools[0].function.name : '';
    const controlledPolicy = includeControlled && controlledVoiceEligible && controlledSummaryToolName
      ? controlled.policyForSignup(signup,gate.assistantSnapshot) : null;
    if (directSafety) controlledPolicy.directSafety = true;
    return {
      ...(automaticSignupEnrolled && require('./sundayReceptionist').overridesFor(gate) ? {sundayCallerId:true} : {}),
      ...(includeControlled && controlledVoiceEligible && pricingRecoveryRoute(gate,from) ? {pricingRecovery:true} : {}),
      ...(controlledPolicy ? {controlledVoiceEligible:true,turnPolicy:2,controlledPolicy,controlledSummaryToolName} : {}), ...(intakeRecoveryMode?{intakeRecoveryMode:true}:{}), ...(timingQuestionsMode?{timingQuestionsMode:true}:{}), ...(requestRecordMode?{requestRecordMode:true}:{}), ...(textPermissionMode ? {textPermissionMode} : {}), ...(automaticSignupEnrolled ? {automaticSignupEnrolled:true,automaticSignupToolName:require('./newSignupAutomaticNotifications').toolName(gate.assistantId,from)} : {}), businessId: routed, businessName: require('./privateQaAllowance').mondayDisplayName(gate, business.name), assistantId: gate.assistantId,
      phoneNumberId: gate.phoneNumberId, from, owner, eligible: true,
      signupAttemptId: signup.signupAttemptId, subscriptionId: signup.subscriptionId,
      lifecycle: lifecycle.state, periodEnd: lifecycle.endAt,
      pricingOptions: pricingSummaryOptionsFromAssistant(gate.assistantSnapshot || {}) };
  };
}
module.exports = { createAutomaticNotificationContextReader };
