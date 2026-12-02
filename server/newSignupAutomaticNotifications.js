'use strict';
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { automaticSummaryToolDefinition, SUMMARY_TOOL } = require('./automaticCallNotifications');
const { updateMessages, assistantTimingPatch, assistantSecurityPatch, isManagedIsolatedTool,
  SHARED_CUSTOMER_TOOL_ID, SHARED_OWNER_TOOL_ID } = require('./vapiIsolatedSmsProvisioning');
const { automaticConfirmationPrompt } = require('./automaticConfirmationPrompt');
const { signupBusinessKey, isClosedSignup } = require('./signupBusinessIdentity');
const { readProvisioningStep } = require('./provisioningState');
const MODE = 'automatic_after_caller_approval';
const MARKER = 'new_signup_confirmed_texts_v1';
function toolName(assistantId, number) {
  return `send_call_summaries_auto_${number.slice(-4)}_${crypto.createHash('sha256').update(assistantId+'\0'+number).digest('hex').slice(0,8)}_v1`;
}
// Admission comes from a completed server-owned provisioning receipt, never a
// dashboard mode, model argument, name/email lookup, or provider metadata alone.
async function newSignupAutomaticPolicy({ prisma, signup, assistantId, aiNumber }) {
  if (!/^signup_[a-f0-9]{32}$/.test(signup?.signupAttemptId || '')) return false;
  const attempt = await prisma.signupAttempt.findUnique({where:{eventKey:signup.signupAttemptId}});
  if (!attempt || isClosedSignup(attempt)) return false;
  const key = signupBusinessKey(attempt.payload || {});
  if (!key || key !== signupBusinessKey(signup)) return false;
  const {data} = await readProvisioningStep({prisma,kind:'vapi-assistant',idempotencyKey:key});
  return data.status === 'completed' && data.result?.notificationMode === MODE
    && data.result?.assistantId === assistantId && data.result?.assignedPhone === aiNumber;
}
function newSignupAutomaticPatch({ assistant, aiNumber, tools = [], webhookUrl, webhookSecret }) {
  if (!assistant?.id || !/^\+1[2-9]\d{9}$/.test(aiNumber || '')
    || !/^https:\/\//.test(webhookUrl || '') || !webhookSecret) throw Error('NEW_SIGNUP_AUTOMATIC_CONFIGURATION_REQUIRED');
  const name = toolName(assistant.id, aiNumber);
  const removed = new Set([SHARED_CUSTOMER_TOOL_ID,SHARED_OWNER_TOOL_ID,...tools.filter(isManagedIsolatedTool).map(t=>t.id)]);
  const model = structuredClone(assistant.model || {});
  if (!Array.isArray(model.messages) || model.toolRefs?.length || assistant.toolRefs?.length || assistant.toolIds?.length) throw Error('NEW_SIGNUP_AUTOMATIC_MODEL_UNPROVEN');
  model.toolIds = (model.toolIds || []).filter(id => !removed.has(id));
  model.tools = (model.tools || []).filter(t => !SUMMARY_TOOL.test(t.function?.name || ''));
  if (model.tools.some(t=>/^send_call_summaries_/i.test(t.function?.name || ''))) throw Error('NEW_SIGNUP_AUTOMATIC_TOOL_CONFLICT');
  model.tools.push({...automaticSummaryToolDefinition(name),server:{url:webhookUrl,secret:webhookSecret}});
  const sourceMessages = model.messages.map(m=>m.role==='system' ? {...m,content:String(m.content).replace(/\n*## MYAIPA AUTOMATIC CONFIRMATION[\s\S]*?## END MYAIPA AUTOMATIC CONFIRMATION/g,'')} : m);
  model.messages = updateMessages(sourceMessages,name).map(m=>m.role==='system'
    ? {...m,content:automaticConfirmationPrompt(m.content,name)} : m);
  return {model,...assistantTimingPatch(assistant),...assistantSecurityPatch(assistant)};
}
function modelMatches(expected, live) {
  if (!live || !Array.isArray(live.tools)) return false;
  const actual = structuredClone(live), wanted = structuredClone(expected);
  for (const tool of wanted.tools || []) {
    const observed = actual.tools.find(t=>t.function?.name===tool.function?.name);
    if (SUMMARY_TOOL.test(tool.function?.name || '') && observed?.server) {
      // Provider responses can omit credential values. Visible mismatches refuse;
      // omission is not reported as provider-side credential verification.
      if (observed.server.secret != null && observed.server.secret !== tool.server.secret) return false;
      delete observed.server.secret; delete tool.server.secret;
    }
  }
  return isDeepStrictEqual(wanted,actual);
}
async function provisionNewSignupAutomaticNotifications({assistant,aiNumber,tools,webhookUrl,webhookSecret,patchAssistant,fetchAssistant}) {
  const patch = newSignupAutomaticPatch({assistant,aiNumber,tools,webhookUrl,webhookSecret});
  // Repeated setup reads verify/reuse exactly the same model. No tool creation,
  // credential export, draft replay, notification dispatch or blind retry.
  const reused = modelMatches(patch.model,assistant.model)
    && Object.entries(patch).filter(([k])=>k!=='model').every(([k,v])=>isDeepStrictEqual(assistant[k],v));
  if (!reused) await patchAssistant(assistant.id,patch);
  const live = await fetchAssistant(assistant.id);
  if (live.id!==assistant.id || !modelMatches(patch.model,live.model)
    || !Object.entries(patch).filter(([k])=>k!=='model').every(([k,v])=>isDeepStrictEqual(live[k],v))) throw Error('NEW_SIGNUP_AUTOMATIC_READBACK_FAILED');
  return {created:false,reused,updated:!reused,
    assistantId:assistant.id,toolId:'',toolName:toolName(assistant.id,aiNumber),notificationMode:MODE,
    audit:{healthy:true,checks:{automaticToolVerified:true,authenticatedCallbackConfigured:true,providerCredentialValueVerified:live.model.tools.find(t=>SUMMARY_TOOL.test(t.function?.name||''))?.server?.secret===webhookSecret,deliveryVerified:false}}};
}
function automaticExpectedConfig(config,assistantId,aiNumber) {
  return {...config,model:newSignupAutomaticPatch({assistant:{...config,id:assistantId},aiNumber,webhookUrl:'https://verification.invalid/vapi',webhookSecret:'verification-only'}).model};
}
module.exports={automaticExpectedConfig,MODE,MARKER,toolName,newSignupAutomaticPolicy,newSignupAutomaticPatch,provisionNewSignupAutomaticNotifications};
