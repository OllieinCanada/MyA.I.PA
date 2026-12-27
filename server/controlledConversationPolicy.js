'use strict';
const {individualPricingPolicy} = require('../src/features/signup/pricingPolicy');
const MARKER = 'MYAIPA CONTROLLED CONVERSATION V1';
const BASE_PATH = '/api/integrations/vapi/controlled/v1';
const CLOSING = 'Thank you for calling. Goodbye.';
const hasMarker = assistant => assistant?.model?.messages?.some(m => m.role === 'system' && typeof m.content === 'string' && m.content.split('\n').includes(MARKER));
function markAssistant(assistant) {
  return {...assistant, model: {...assistant.model, messages: assistant.model.messages.map(m => m.role === 'system' && !m.content.split('\n').includes(MARKER)
    ? {...m, content: m.content.replace('## END MYAIPA AUTOMATIC CONFIRMATION', MARKER + '\n## END MYAIPA AUTOMATIC CONFIRMATION')} : m)},
  serverMessages: [...new Set([...(assistant.serverMessages || []), 'conversation-update', 'transcript', 'speech-update', 'assistant.speechStarted', 'user-interrupted', 'provider.failed'])]};
}
function policyForSignup(signup, snapshot) {
  const normalized = require('./signupAssistantVerification').buildNormalizedPayloadFromSignupRecord(signup);
  let source = normalized.pricing;
  // Older records can reuse only exact managed snapshot choices and amounts.
  // Caller messages and arbitrary pricing prose are never policy inputs.
  if (!require('../src/features/signup/pricingPolicy').hasIndividualPricingChoices(source) && snapshot) {
    const prompt = (snapshot.model?.messages || []).filter(m=>m.role==='system').map(m=>m.content).join('\n');
    const choices = [...prompt.matchAll(/^MYAIPA_PRICING_CHOICES: (.+)$/gm)];
    if (choices.length === 1) {
      const flags = JSON.parse(choices[0][1]);
      if (['includeVisitFee','includeHourlyRate','includeAssessment','includePartsExtra','installationFreeEstimate'].some(k=>typeof flags[k]!=='boolean')) throw Error('CONTROLLED_PRICE_CHOICES_UNPROVEN');
      const amount = label => {const found=[...prompt.matchAll(new RegExp('^- Signup '+label+': ([0-9]+(?:\\.[0-9]{1,2})?) dollars$','gm'))];return found.length===1?found[0][1]:'';};
      source = {...flags,repairVisitFee:source.repairVisitFee||amount('repair visit fee'),repairHourlyRate:source.repairHourlyRate||amount('repair hourly rate')};
    }
  }
  const pricing = individualPricingPolicy(source);
  return {version: 1, pricing, residentialElectrical: require('./signupSpeechPolicy').isResidentialElectrical(normalized)};
}
function eligibleGate(gate, env = process.env) {
  const summaries = gate?.assistantSnapshot?.model?.tools?.filter(t => /^send_call_summaries_auto_\d{4}_[a-f0-9]{8}_v\d+$/i.test(t.function?.name || '')) || [];
  return env.CONTROLLED_VOICE_ENABLED !== 'false' && summaries.length === 1
    && (hasMarker(gate?.assistantSnapshot) || require('./testoneIntakeRecovery').enabledGate(gate));
}
// Call 442. Match the server-selected binding, not a caller-supplied business
// or prompt. The direct template check also verifies the exact summary tool.
const SAFETY_ROUTE = Object.freeze({
  businessId: 77,
  assistantId: 'ada8ee7a-5c23-4ff3-a160-1b6acf07048a',
  phoneNumberId: 'df185e4e-6077-4a15-95b8-0e58d296a820',
});
function directSafetyRoute(gate, call, env = process.env) {
  if (env.CONTROLLED_VOICE_ENABLED === 'false' || gate?.businessId !== SAFETY_ROUTE.businessId
      || gate.assistantId !== SAFETY_ROUTE.assistantId || gate.phoneNumberId !== SAFETY_ROUTE.phoneNumberId
      || call?.type !== 'inboundPhoneCall' || !/^\+[1-9]\d{7,14}$/.test(call.customer?.number || '')) return false;
  const saved = {assistantId:gate.assistantId};
  return require('./directSignupReceptionist').conciseDirectResponse(saved,gate,call) !== saved;
}
function responseFor({response, gate, authenticatedCall, webhookUrl, webhookSecret, env = process.env}) {
  const direct = directSafetyRoute(gate, authenticatedCall, env);
  if (!direct && !eligibleGate(gate, env)) return response;
  if (direct) {
    const verified = require('./directSignupReceptionist').conciseDirectResponse(response,gate,authenticatedCall);
    if (verified === response) return response;
    response = verified;
  }
  if (!webhookSecret || !/^https:\/\//.test(webhookUrl || '')) throw Error('CONTROLLED_VOICE_AUTH_CONFIGURATION_REQUIRED');
  const source = response.assistant || {...gate.assistantSnapshot, model: {...gate.assistantSnapshot.model, ...(response.assistantOverrides?.model || {})}};
  if (!source?.model?.messages || source.model.provider === 'custom-llm' && source.model.model !== 'myaipa-controlled-v1') throw Error('CONTROLLED_VOICE_SOURCE_UNPROVEN');
  const marked = markAssistant(source);
  const model = {...marked.model, provider: 'custom-llm', model: 'myaipa-controlled-v1',
    url: new URL(webhookUrl).origin + BASE_PATH, metadataSendMode: 'variable', defaultsOmitEnabled: true,
    headers: {'x-vapi-secret': webhookSecret}, timeoutSeconds: 20};
  // Never retain an old provider credential/header, schema or model tuning.
  for (const key of ['temperature', 'maxTokens', 'numFastTurns', 'apiKey', 'credentialId', 'extraBody']) delete model[key];
  // Saved agents can reference a shared legacy endCall tool. Explicit empty
  // arrays clear inherited references so this controller owns one closing action.
  model.toolIds = []; model.toolRefs = [];
  const overrides = {...(response.assistantOverrides || {}), model, modelOutputInMessagesEnabled: true,
    serverMessages: marked.serverMessages, endCallPhrases: [], endCallMessage: CLOSING};
  // AssistantOverrides has no endCallFunctionEnabled field. Native endCall is
  // configured below; do not send the obsolete field, even from older overrides.
  delete overrides.endCallFunctionEnabled;
  model.tools = [...(model.tools || []).filter(t => t.type !== 'endCall'), {type: 'endCall',
    messages: [{type: 'request-start', content: CLOSING, blocking: true}]}];
  for (const key of ['maxDurationSeconds', 'firstMessage', 'firstMessageMode', 'firstMessageInterruptionsEnabled', 'voice', 'transcriber'])
    if (response.assistant?.[key] !== undefined) overrides[key] = response.assistant[key];
  if (direct && response.assistant?.startSpeakingPlan) overrides.startSpeakingPlan = response.assistant.startSpeakingPlan;
  return {assistantId: gate.assistantId, assistantOverrides: overrides};
}
module.exports = {SAFETY_ROUTE, directSafetyRoute, MARKER, BASE_PATH, CLOSING, hasMarker, markAssistant, policyForSignup, eligibleGate, responseFor};
