'use strict';
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { automaticSummaryToolDefinition, SUMMARY_TOOL } = require('./automaticCallNotifications');
const { updateMessages, assistantTimingPatch, assistantSecurityPatch, isManagedIsolatedTool,
  SHARED_CUSTOMER_TOOL_ID, SHARED_OWNER_TOOL_ID } = require('./vapiIsolatedSmsProvisioning');
const { automaticConfirmationPrompt, restoreAutomaticResidentialPolicy } = require('./automaticConfirmationPrompt');
const { signupBusinessKey, isClosedSignup } = require('./signupBusinessIdentity');
const { readProvisioningStep } = require('./provisioningState');
const { DIRECT_VERSION, directSignupMessages } = require('./directSignupReceptionist');
const MODE = 'automatic_after_caller_approval';
const MARKER = 'new_signup_confirmed_texts_v1';
function toolName(assistantId, number) {
  return `send_call_summaries_auto_${number.slice(-4)}_${crypto.createHash('sha256').update(assistantId+'\0'+number).digest('hex').slice(0,8)}_v1`;
}
// Admission comes from a completed server-owned provisioning receipt, never a
// dashboard mode, model argument, name/email lookup, or provider metadata alone.
async function newSignupAutomaticEnrollment({ prisma, signup, assistantId, aiNumber }) {
  if (!/^signup_[a-f0-9]{32}$/.test(signup?.signupAttemptId || '')) return null;
  const attempt = await prisma.signupAttempt.findUnique({where:{eventKey:signup.signupAttemptId}});
  if (!attempt || isClosedSignup(attempt)) return null;
  const key = signupBusinessKey(attempt.payload || {});
  if (!key || key !== signupBusinessKey(signup)) return null;
  const {data} = await readProvisioningStep({prisma,kind:'vapi-assistant',idempotencyKey:key});
  return data.status === 'completed' && data.result?.notificationMode === MODE
    && data.result?.assistantId === assistantId && data.result?.assignedPhone === aiNumber ? data.result : null;
}
async function newSignupAutomaticPolicy(input) {
  return Boolean(await newSignupAutomaticEnrollment(input));
}
function newSignupAutomaticPatch({ assistant, aiNumber, tools = [], webhookUrl, webhookSecret, combined = true, legacyCombined = false, direct = false }) {
  if (!assistant?.id || !/^\+1[2-9]\d{9}$/.test(aiNumber || '')
    || !/^https:\/\//.test(webhookUrl || '') || !webhookSecret) throw Error('NEW_SIGNUP_AUTOMATIC_CONFIGURATION_REQUIRED');
  const name = toolName(assistant.id, aiNumber);
  const removed = new Set([SHARED_CUSTOMER_TOOL_ID,SHARED_OWNER_TOOL_ID,...tools.filter(isManagedIsolatedTool).map(t=>t.id)]);
  const model = structuredClone(assistant.model || {});
  if (!Array.isArray(model.messages) || model.toolRefs?.length || assistant.toolRefs?.length || assistant.toolIds?.length) throw Error('NEW_SIGNUP_AUTOMATIC_MODEL_UNPROVEN');
  model.toolIds = (model.toolIds || []).filter(id => !removed.has(id));
  model.tools = (model.tools || []).filter(t => !SUMMARY_TOOL.test(t.function?.name || ''));
  if (model.tools.some(t=>/^send_call_summaries_/i.test(t.function?.name || ''))) throw Error('NEW_SIGNUP_AUTOMATIC_TOOL_CONFLICT');
  const summary = automaticSummaryToolDefinition(name,{combined});
  if (direct) {
    if (!combined || legacyCombined || model.tools.length) throw Error('DIRECT_SIGNUP_TOOL_CONFLICT');
    summary.messages = [{type:'request-start',content:'',blocking:false}];
  }
  model.tools.push(summary);
  const sourceMessages = model.messages.map(message => {
    if (message.role !== 'system') return message;
    const content = restoreAutomaticResidentialPolicy(String(message.content));
    return {...message,content:direct ? content : content.replace(/\n*## MYAIPA AUTOMATIC CONFIRMATION[\s\S]*?## END MYAIPA AUTOMATIC CONFIRMATION/g,'')};
  });
  model.messages = direct ? directSignupMessages({...model,messages:sourceMessages},name) : updateMessages(sourceMessages,name).map(m=>m.role==='system'
    ? {...m,content:automaticConfirmationPrompt(m.content,name,{combined,legacyCombined})} : m);
  const patch = {model,...assistantTimingPatch(assistant),...assistantSecurityPatch({...assistant,model:{...assistant.model,messages:sourceMessages}}),
    server:{...(assistant.server || {}),url:webhookUrl,secret:webhookSecret},
    modelOutputInMessagesEnabled:false,
    serverMessages:[...new Set([...(assistant.serverMessages || []),'tool-calls','end-of-call-report','conversation-update','transcript'])]};
  return !direct && combined && !legacyCombined ? require('./controlledConversationPolicy').markAssistant(patch) : patch;
}
function configurationMatches(patch, live) {
  if (!live || !live.server || (live.server.secret != null && live.server.secret !== patch.server.secret)) return false;
  const actual = structuredClone(live.server), wanted = structuredClone(patch.server);
  // Vapi may omit credential values. The backend still requires its existing
  // webhook guard; omitted values are not reported as credential verification.
  delete actual.secret; delete wanted.secret;
  return isDeepStrictEqual(actual,wanted) && Object.entries(patch).filter(([k])=>k!=='server')
    .every(([k,v])=>isDeepStrictEqual(live[k],v));
}
async function provisionNewSignupAutomaticNotifications({assistant,aiNumber,tools,webhookUrl,webhookSecret,patchAssistant,fetchAssistant,direct=false}) {
  if (direct !== (assistant.metadata?.myaipaReceptionist === DIRECT_VERSION)) throw Error('DIRECT_SIGNUP_RECEIPT_MISMATCH');
  const patch = newSignupAutomaticPatch({assistant,aiNumber,tools,webhookUrl,webhookSecret,direct});
  // Repeated setup reads verify/reuse exactly the same model. No tool creation,
  // credential export, draft replay, notification dispatch or blind retry.
  const reused = configurationMatches(patch,assistant);
  if (!reused) await patchAssistant(assistant.id,patch);
  const live = await fetchAssistant(assistant.id);
  if (live.id!==assistant.id || !configurationMatches(patch,live)) throw Error('NEW_SIGNUP_AUTOMATIC_READBACK_FAILED');
  return {created:false,reused,updated:!reused,
    assistantId:assistant.id,toolId:'',toolName:toolName(assistant.id,aiNumber),notificationMode:MODE,
    audit:{healthy:true,checks:{automaticToolVerified:true,authenticatedCallbackConfigured:true,providerCredentialValueVerified:live.server.secret===webhookSecret,deliveryVerified:false}}};
}
function automaticExpectedConfig(config,assistantId,aiNumber,{combined=true,legacyCombined=false,direct=false}={}) {
  return {...config,...(combined&&!legacyCombined?{modelOutputInMessagesEnabled:false}:{}),model:newSignupAutomaticPatch({assistant:{...config,id:assistantId},aiNumber,webhookUrl:'https://verification.invalid/vapi',webhookSecret:'verification-only',combined,legacyCombined,direct}).model};
}
module.exports={DIRECT_VERSION,newSignupAutomaticEnrollment,automaticExpectedConfig,MODE,MARKER,toolName,newSignupAutomaticPolicy,newSignupAutomaticPatch,provisionNewSignupAutomaticNotifications};
