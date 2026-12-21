'use strict';
// Backend-only admission. No model-provided approval, recipient or claim token
// can authorize a send. The legacy phone claim endpoint remains closed.
const { assessConfirmationHistory } = require('./callConfirmation');
const { normalizeCombinedConfirmation } = require('./combinedCallConfirmation');
const {MODE:TESTONE_MODE,TARGET:TESTONE_TARGET,isTargetCall,normalizeTextConsent,missingIntake}=require('./testoneTextConsent');
const requestRecord=require('./testoneRequestRecord');
const {permissionHistory:defaultPermissionHistory,signupPermissionHistory:defaultSignupHistory}=require('./testonePermissionHistory');
const { callbackCorrectionConflict, MONDAY, matchesMondayLine, CALLBACK_TIME, callbackTimeConfirmed } = require('./automaticCallbackConfirmation');
const { executeCompositeNotifications, getVapiCompositeToolDefinition } = require('./compositeCallNotifications');
const { withDispatchLock, claimNotificationDispatch, completeNotificationDispatch, dispatchContext } = require('./smsNotificationDispatch');
const crypto = require('node:crypto');
const sunday = require('./sundayReceptionist');
const { captureConfirmedRequest } = require('./confirmedCallRequest');
const { receivedConfirmationCheck, evaluatedConfirmationCheck, confirmationAuditRecord, protectedHistoryCapture } = require('./confirmationDecisionDiagnostics');
const fail = code => Object.assign(new Error(code), { code });
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// A distinct name prevents this default-off path from changing legacy tools.
const SUMMARY_TOOL = /^send_call_summaries_auto_\d{4}_[a-f0-9]{8}_v\d+$/i;
const CONVERSATION_MAX_AGE_MS = 60000;
function requireFreshConversation(timestamp) {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || Date.now()-timestamp > CONVERSATION_MAX_AGE_MS
    || timestamp-Date.now() > 5000) throw fail('notification_conversation_stale_or_unverified');
}
function targetEnabled(env, businessId, automaticSignupEnrolled = false) {
  if (env.SMS_AUTOMATIC_NOTIFICATION_ENABLED !== 'true') throw fail('automatic_notification_disabled');
  if (env.SMS_NOTIFICATION_DISPATCH_ENABLED !== 'true') throw fail('notification_dispatch_disabled');
  let ids;
  try { ids = JSON.parse(env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS || 'null'); } catch { /* Refuse below. */ }
  if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)
    || (!ids.includes(businessId) && automaticSignupEnrolled !== true)) throw fail('notification_business_not_enabled');
}

function confirmationMessages(message) {
  // Only the authenticated provider's artifact, never tool arguments or an
  // arbitrary transcript/summary supplied by the model. Reject ambiguous forms.
  const rows = message?.artifact?.messages;
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000) throw fail('notification_conversation_required');
  return rows.map(row => {
    if (!row || !['user', 'bot', 'assistant', 'system', 'tool', 'tool_calls', 'tool_call_result'].includes(row.role)) throw fail('notification_conversation_invalid');
    const content = row.message ?? row.content ?? '';
    if (typeof content !== 'string' || content.length > 20000
      || (row.message != null && row.content != null && row.message !== row.content)) throw fail('notification_conversation_invalid');
    return { role: row.role === 'bot' ? 'assistant' : row.role, content };
  });
}
function validateContext(value, call) {
  if (!value || !Number.isSafeInteger(value.businessId) || value.businessId <= 0
    || value.eligible !== true || value.assistantId !== call.assistantId
    || value.phoneNumberId !== call.phoneNumberId || !value.businessName
    || !/^\+[1-9]\d{7,14}$/.test(value.from || '')
    || !/^\+[1-9]\d{7,14}$/.test(value.owner || '')
    || !/^\+[1-9]\d{7,14}$/.test(call.customer?.number || '')) throw fail('notification_route_or_eligibility_unproven');
  return value;
}
function validateArguments(input) {
  const schema = getVapiCompositeToolDefinition().function.parameters;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('notification_arguments_invalid');
  for (const key of schema.required) if (input[key] == null) throw fail('notification_arguments_invalid');
  for (const [key, value] of Object.entries(input)) {
    const property = schema.properties[key];
    if (!property || typeof value !== property.type
      || (property.type === 'string' && value.length > 1600)
      || (property.enum && !property.enum.includes(value))) throw fail('notification_arguments_invalid');
  }
  if (!input.name.trim() || !input.requestType || input.requestType === 'message' && !String(input.message || '').trim()) throw fail('notification_arguments_invalid');
}
async function executeAutomaticCallNotificationsInternal({ prisma, authenticated, message, toolCall, readContext,
  suppressionChecker, env = process.env, fetchImpl = global.fetch, captureRequest = captureConfirmedRequest, observeConfirmation,
  permissionHistory=defaultPermissionHistory, signupHistory=defaultSignupHistory, signal }) {
  let actionAttempted = false;
  let singleQuestion = false;
  let requestCapture = { state: 'not_saved', requestSaved: false, leadSaved: false };
  try {
    if (authenticated !== true) throw fail('notification_webhook_unauthorized');
    if (env.SMS_AUTOMATIC_NOTIFICATION_ENABLED !== 'true') throw fail('automatic_notification_disabled');
    const call = message?.call;
    if (!call || !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{1,179}$/.test(call.id || '')
      || typeof call.assistantId !== 'string' || !call.assistantId
      || typeof call.phoneNumberId !== 'string' || !call.phoneNumberId
      || !SUMMARY_TOOL.test(toolCall?.name || '') || typeof toolCall?.id !== 'string' || !toolCall.id
      || typeof readContext !== 'function' || typeof suppressionChecker !== 'function') throw fail('notification_context_invalid');
    if (message.toolCallList?.length !== 1) throw fail('notification_single_tool_required');
    // Provider SDK timestamp is optional. Missing timestamps must refuse here,
    // not silently turn an old artifact into current send authorization.
    const conversationTimestamp = message.timestamp;
    requireFreshConversation(conversationTimestamp);
    let conversation = confirmationMessages(message);
    // Select the pilot only from the verified server-owned route snapshot.
    // Reading context is not a send/claim. Other businesses retain their path.
    const controlledRuntime = require('./controlledCallRuntime');
    const controlledSession = await controlledRuntime.hasSession(prisma, call);
    const pilotContext = isTargetCall(call) || controlledSession || sunday.matchesLine(call) || matchesMondayLine(call) ? validateContext(await readContext(call),call) : null;
    const explicitTexts = pilotContext?.businessId === TESTONE_TARGET.businessId && pilotContext?.textPermissionMode === TESTONE_MODE;
    const sundayMode = sunday.matchesLine(call) && pilotContext.businessId === sunday.ROUTE.businessId &&
      pilotContext.automaticSignupEnrolled === true && pilotContext.sundayCallerId === true;
    const mondayMode = matchesMondayLine(call) && pilotContext.businessId === MONDAY.businessId &&
      pilotContext.automaticSignupEnrolled === true && pilotContext.automaticSignupToolName === toolCall.name;
    const callerIdMode = sundayMode || mondayMode;
    if (matchesMondayLine(call) && !mondayMode) throw fail('notification_route_or_eligibility_unproven');
    if (callerIdMode && controlledSession) throw fail('notification_route_or_eligibility_unproven');
    singleQuestion = controlledSession || explicitTexts && pilotContext.intakeRecoveryMode === true;
    // A yes to saving a draft is NOT a yes to send it. Keep the shared legacy
    // draft conversation guard intact; only this automatic path excludes it.
    const normalize = () => (explicitTexts || controlledSession ? normalizeTextConsent(conversation,call.customer?.number,message.artifact.messages)
      : normalizeCombinedConfirmation(conversation,call.customer?.number,message.artifact.messages)).map(row => row.role === 'assistant'
      && /should i save this request for review\?/i.test(row.content)
      ? { ...row, content: row.content + ' [Draft review does not authorize sending.]' } : row);
    let normalized=normalize(),proof=assessConfirmationHistory(normalized),assertSpokenHistory=()=>{};
    let callbackTime, clarification;
    if (callerIdMode) {
      ({normalized, proof, callbackTime, clarification} = sunday.sundayDecision(conversation, message, {monday:mondayMode}));
      if (proof.allowed) assertSpokenHistory=signupHistory.guardSunday(message);
    }
    if(!proof.allowed&&!mondayMode&&(explicitTexts||signupHistory.canWait?.({authenticated,message}))){
      const historyContext=pilotContext||validateContext(await readContext(call),call);
      const completed=await (explicitTexts?permissionHistory:signupHistory).wait({authenticated,message,context:historyContext,signal});
      if(completed.reconciled){
        message=completed.message;
        conversation=confirmationMessages(message);
        if (sundayMode) ({normalized,proof}=sunday.sundayDecision(conversation,message,{corroborated:completed.corroboratedSplit===true}));
        else {normalized=normalize();proof=assessConfirmationHistory(normalized);}
        assertSpokenHistory=completed.assertCurrent;
      }
    }
    observeConfirmation(normalized,proof,explicitTexts,pilotContext?.businessId === TESTONE_TARGET.businessId);
    if (mondayMode && !proof.allowed) {
      const refused = proof.reason === 'REFUSAL_CORRECTION_OR_UNCERTAINTY';
      const followUp = clarification === 'safety' ? sunday.SAFETY :
        clarification === 'number' ? 'Is this the best callback number?' : sunday.PERMISSION;
      return { ok:false, complete:false, actionAttempted:false, needsClarification:!refused, errorCode:proof.reason,
        receptionistGuidance: refused
          ? 'Nothing submitted. Respect refusal or withdrawal. Stop submission and follow safety instructions for any hazard.'
          : `Nothing submitted. If already clarified once, stop. Otherwise ask only: "${followUp}" Wait for the caller. Resolve missing details before asking for both texts. Require fresh permission before submitting. Never retry after refusal.` };
    }
    if (!proof.allowed) return { ok: false, complete: false, actionAttempted: false, needsClarification: true, errorCode: proof.reason };
    assertSpokenHistory();
    const context = pilotContext || validateContext(await readContext(call), call), fingerprint = hash(context);
    if (context.automaticSignupEnrolled === true && context.automaticSignupToolName !== toolCall.name) throw fail('notification_tool_binding_invalid');
    targetEnabled(env, context.businessId, context.automaticSignupEnrolled);
    let args = { ...toolCall.parameters, businessName: context.businessName };
    let recordRevision=null;
    const activeRecord = controlledSession ? controlledRuntime : requestRecord;
    if(controlledSession || requestRecord.enabled(context,call)){const prepared=await activeRecord.preparedArguments({prisma,message,context,provided:toolCall.parameters});args=prepared.args;recordRevision=prepared.revision;}
    validateArguments(args);
    if (callerIdMode) {
      const work = args.requestType !== 'message';
      if (mondayMode && work && !callbackTimeConfirmed(callbackTime, args.bestCallbackTime)) {
        return { ok:false, complete:false, actionAttempted:false, needsClarification:true,
          errorCode:'notification_intake_required', missingFields:['bestCallbackTime'],
          receptionistGuidance:`Nothing submitted. Use the caller's actual callback preference. If missing, ask once: "${CALLBACK_TIME}" Confirm the correction and ask for fresh permission for both texts before submitting. Never retry after refusal.` };
      }
      if (work && (!args.bestCallbackTime?.trim() || !args.preferredStartDate?.trim() || args.workDetailsConfirmed !== true)
          || args.safetyConcern !== 'none' || sunday.ambiguousFan.test(args.jobDetails || '') ||
          missingIntake(args).length || (sundayMode && /^(?:yes|yeah|yep|no|sure|it is)\b/i.test(args.bestCallbackTime || ''))) {
        throw fail('notification_intake_required');
      }
      delete args.rawPhoneNumber;
      delete args.callbackNumber;
    }
    if(explicitTexts){
      const missingFields=missingIntake(args);
      if(missingFields.length)return {ok:false,complete:false,actionAttempted:false,needsIntakeDetails:true,
        missingFields,errorCode:'notification_intake_required',message:'Nothing was submitted. Clarify only the missing details, update the recap, then obtain fresh permission for both texts. Do not repeat an unanswered question indefinitely.'};
    }
    if (callbackCorrectionConflict(conversation, args)) return {
      ok: false, complete: false, actionAttempted: false, needsClarification: true,
      errorCode: 'FRESH_SEND_CONFIRMATION_REQUIRED', clarification: 'CALLBACK_CORRECTION_NOT_CONFIRMED',
      message: callerIdMode ? 'Nothing was submitted. Confirm only the corrected callback preference and ask the two-text permission question again without reading digits.' : explicitTexts ? 'Nothing was submitted. Replace the old callback window with the immediate callback preference, confirm the correction, then ask permission for both business and caller texts and wait for fresh approval.'
        : 'No submission was attempted. Replace the old callback window with the caller’s immediate callback preference in bestCallbackTime. Read back the corrected details, ask the full text-permission question with the caller number, and wait for fresh approval before submitting.',
    };
    if (args.pricingDiscussed === true && !context.pricingOptions) throw fail('notification_pricing_policy_unproven');
    const fresh = async () => {
      assertSpokenHistory();
      if(recordRevision!==null){const prepared=await activeRecord.preparedArguments({prisma,message,context,provided:toolCall.parameters});if(prepared.revision!==recordRevision)throw fail('notification_record_revision_changed');}
      targetEnabled(env, context.businessId, context.automaticSignupEnrolled);
      requireFreshConversation(conversationTimestamp);
      assertSpokenHistory();
      if (hash(validateContext(await readContext(call), call)) !== fingerprint) throw fail('notification_authority_changed');
      // Eligibility reads can wait. Recheck mutable controls after the await.
      targetEnabled(env, context.businessId, context.automaticSignupEnrolled);
      requireFreshConversation(conversationTimestamp);
      assertSpokenHistory();
    };
    requestCapture = { state: 'unconfirmed', requestSaved: null, leadSaved: false };
    requestCapture = await captureRequest({ prisma, call, context, args, assertFresh: fresh,
      authorization: { source: 'authenticated_vapi_conversation', providerTimestamp: conversationTimestamp,
        conversationHash: hash(conversation), toolCallHash: hash(toolCall.id) } });
    if (requestCapture?.requestSaved !== true) throw fail('notification_request_not_saved');
    const endpoint = 'https://notification-dispatch.internal/dispatch';
    const check = 'https://notification-suppression.internal/check';
    const provider = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(String(env.TWILIO_ACCOUNT_SID || '').trim())}/Messages.json`;
    const transport = async (url, request) => {
      if (url === endpoint) {
        const input = JSON.parse(request.body);
        if (input.action === 'complete') return { ok: true, json: async () => await completeNotificationDispatch({ prisma, input }) };
        if (input.action !== 'claim' || input.callId !== call.id || input.from !== context.from
          || input.to !== (input.leg === 'owner' ? context.owner : call.customer.number)) throw fail('notification_claim_binding_invalid');
        const { key } = dispatchContext(input);
        const claim = await withDispatchLock(prisma, key, async tx => {
          // Recheck after lock waiting, not only at webhook entry. Admission
          // commits before any provider POST and is never automatically reset.
          await fresh();
          const admission = await claimNotificationDispatch({ prisma: { runtimeStore: tx.runtimeStore, $transaction: fn => fn(tx) }, input });
          if (admission.granted) {
            const row = await tx.runtimeStore.findUnique({ where: { key } });
            await tx.runtimeStore.update({ where: { key }, data: { data: { ...row.data,
              authorization: { version: 1, source: 'authenticated_vapi_conversation', businessId: context.businessId,
                leg: input.leg, callReference: crypto.createHash('sha256').update(call.id).digest('hex'),
                routeHash: fingerprint, conversationHash: hash(conversation), toolCallHash: hash(toolCall.id),
                providerTimestamp: conversationTimestamp,
                authorizedAt: new Date().toISOString() } } } });
          }
          return admission;
        });
        return { ok: true, json: async () => claim };
      }
      if (url === check) {
        await fresh();
        const suppressed = await suppressionChecker(JSON.parse(request.body).phoneNumber);
        if (typeof suppressed !== 'boolean') throw fail('notification_suppression_unavailable');
        return { ok: true, json: async () => ({ allowed: !suppressed, suppressed }) };
      }
      if (url !== provider || request.method !== 'POST') throw fail('notification_transport_refused');
      await fresh();
      targetEnabled(env, context.businessId, context.automaticSignupEnrolled);
      requireFreshConversation(conversationTimestamp);
      actionAttempted = true;
      return fetchImpl(url, { ...request, redirect: 'error', signal: AbortSignal.timeout(10000) });
    };
    const result = await executeCompositeNotifications({ args,
      env: { TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN,
        TWILIO_API_KEY_SID: env.TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET: env.TWILIO_API_KEY_SECRET,
        TWILIO_STATUS_CALLBACK_URL: env.TWILIO_STATUS_CALLBACK_URL,
        DEFAULT_FROM_NUMBER: context.from, DEFAULT_OWNER_TO_NUMBER: context.owner, OWNER_SMS_ENABLED: 'true',
        CALLER_NUMBER: call.customer.number, CALL_ID: call.id, SMS_NOTIFICATION_DISPATCH_URL: endpoint,
        SMS_SUPPRESSION_CHECK_URL: check, SMS_SUPPRESSION_API_KEY: 'backend-local',
        PRICING_SUMMARY_OPTIONS: context.pricingOptions ? JSON.stringify(context.pricingOptions) : '' },
      fetchImpl: transport, btoaImpl: value => Buffer.from(value).toString('base64'), URLSearchParamsImpl: URLSearchParams });
    return { ...result, requestCapture, actionAttempted, authorization: 'authenticated_provider_conversation', deliveryProven: false };
  } catch (e) {
    // Never expose raw provider/database errors or treat uncertainty as success.
    return { ok: false, complete: false, actionAttempted, requestCapture,
      ...(!actionAttempted && requestCapture.state==='not_saved' && /^notification_record_(?:prepare_required|recap_required|history_changed|fields_changed|revision_changed|expired)$/.test(e.code||'')
        ? e.code==='notification_record_recap_required'
          ? singleQuestion
            ? {needsRecapConfirmation:true,nextAction:'recap_prepared_facts_then_one_text_permission',message:'Nothing was submitted. Inspect the prepared request and follow its current instructions: recap those facts and end the same turn with the single complete two-text permission question. Wait for fresh clear approval. Do not ask Is that right? or a second text question. Do not restart completed intake.'}
            : {needsRecapConfirmation:true,nextAction:'reconfirm_prepared_recap_then_text_permission',message:'Nothing was submitted. The recap answer was not accepted. Inspect the prepared request and repeat only its recap, then ask Is that right? Wait for a clear recap answer. Only then ask the full two-text permission question and wait for approval. Asking text permission alone does not resolve this error. Do not restart completed intake.'}
          : {needsIntakeDetails:true,nextAction:'inspect_prepare_recap_permission',message:'Nothing was submitted. Inspect the saved request; resolve only the reported gap, prepare it again, confirm the recap and obtain fresh explicit permission. Do not repeat completed intake.'}:{}),
      requiresInspection: actionAttempted || requestCapture.state === 'unconfirmed',
      errorCode: /^notification_|^automatic_notification_/.test(e.code || '') ? e.code : 'notification_authority_unavailable' };
  }
}
async function executeAutomaticCallNotifications(options) {
  let confirmationCheck, diagnosticCallId, diagnosticToolId, protectedRows, verifiedTestone = false, diagnosticTextMode = false;
  // Diagnostic failures must not alter the original admission/send result.
  if (options.authenticated === true && typeof options.onConfirmationCheck === 'function') {
    try {
      confirmationCheck = receivedConfirmationCheck(options.message);
      diagnosticCallId = options.message?.call?.id;
      diagnosticToolId = options.toolCall?.id;
    } catch { /* No raw errors logged. */ }
  }
  const result = await executeAutomaticCallNotificationsInternal({ ...options, observeConfirmation: (normalized,proof,explicitTexts,verifiedRoute) => {
    protectedRows=normalized; verifiedTestone=verifiedRoute; diagnosticTextMode=explicitTexts;
    if (!confirmationCheck) return;
    try { confirmationCheck = evaluatedConfirmationCheck(confirmationCheck,normalized,proof); }
    catch { confirmationCheck = { ...confirmationCheck, phase: 'diagnostic_unavailable' }; }
  } });
  if (confirmationCheck && typeof options.onConfirmationCheck === 'function') {
    try {
      const record = confirmationAuditRecord(confirmationCheck,result,diagnosticCallId,diagnosticToolId);
      // Logging is a side channel only; never await it or modify the tool reply.
      if (record) {
        const encryptedHistory=protectedHistoryCapture({message:options.message,normalized:protectedRows,verifiedTestone,textPermissionMode:diagnosticTextMode,result});
        if(encryptedHistory)record.encryptedHistory=encryptedHistory;
        Promise.resolve(options.onConfirmationCheck(record)).catch(() => {});
      }
    } catch { /* Observability cannot turn a send/refusal into a different result. */ }
  }
  return result;
}
// Pure migration preparation, never patches a provider. The assistant's existing
// authenticated Server URL must deliver tool-calls with the conversation artifact.
// No Twilio credentials belong in the replacement function tool.
function automaticSummaryToolDefinition(name, {combined = true} = {}) {
  if (!SUMMARY_TOOL.test(name || '')) throw fail('notification_tool_name_invalid');
  return { type: 'function', function: { name,
    description: combined ? 'After one short recap and a combined question that explicitly requests texts to the team and this caller’s full number, submit owner and caller confirmation once only after fresh clear approval. A refusal or correction requires clarification and fresh approval. Do not retry uncertain outcomes; do not claim delivery from provider acceptance.' : 'After reading back the request and the caller clearly approves sending it now, submit owner and caller confirmation once. A refusal or correction requires clarification and fresh approval. Do not retry uncertain outcomes; do not claim delivery from provider acceptance.',
    parameters: { ...getVapiCompositeToolDefinition().function.parameters,
      required: [...getVapiCompositeToolDefinition().function.parameters.required, 'jobDetails'],
      properties: { ...getVapiCompositeToolDefinition().function.parameters.properties,
        jobDetails: {type:'string',description:'Required actual caller work description, preserved from intake and the recap; never just installation, repair or another request type. For a general message, use its actual content.'} } } } };
}
module.exports = { executeAutomaticCallNotifications, confirmationMessages, SUMMARY_TOOL, automaticSummaryToolDefinition };
