'use strict';
// A single existing assistant only. This module never places calls or sends SMS.
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { confirmationConversationPolicy } = require('../server/confirmationConversationPolicy');
const { promptHash } = require('../server/trialSnapshotPublication');
const { fingerprintAssistantContent } = require('../server/signupAssistantVerification');
const { isClosedSignup } = require('../server/signupBusinessIdentity');
const { automaticSummaryToolDefinition } = require('../server/automaticCallNotifications');
const TARGET = Object.freeze({ businessId:57, assistantId:'9ff7159f-3b58-4ba7-99c4-8a9d263d4b96',
  phoneNumberId:'d958504c-0d34-46e7-ab1a-e39287cad7b2', number:'+13653346636' });
const MARKER = 'TESTONE OBJECTIVE INTAKE PILOT v1';
const TOOL_NAME = 'send_call_summaries_auto_6636_1f3e13e8_v1';
const END_CALL_ID = '1bf11961-f731-43b7-9f97-d765acdb51cd';
const POLICY = `${MARKER}
- Sound like a helpful receptionist: short acknowledgements, one question per turn, flexible ordering. Reuse information the caller already supplied. Do not read internal field names or a checklist aloud.
- First understand whether this is an installation/quote, repair/service, general message or a current hazard. Apply only the existing business's relevant pricing and safety policy. Do not give repair rates before identifying the request type; never change saved rates, invent a quote, book a visit or promise dispatch.
- For a job, collect the caller's name, specific work, street and city, preferred work-start timing and separate callback preference. For a message, collect the name, message and callback preference; do not invent a job address or work date. Let callers decline optional preferences; record that they were not provided rather than guessing.
- Keep three separate facts: whether the incoming number is suitable, when work is preferred, and when the team should call. A yes to the number question is NEVER a callback time. Ask the missing callback preference: "When is a good time for the team to call you?" Do not submit Yes, No, Okay or an invented callback window in that field.
- Caller corrections replace the prior value in your working request AND tool arguments immediately. Before sending, check the latest correction against every argument. In particular, immediate callback replaces an earlier 9-to-5 window. Preserve the caller's street wording; ask for spelling if unclear rather than substituting a similar street.
- An interrupted question stays unfinished. Let the caller finish; use any relevant details they supplied, then ask only the missing part in shorter words. A short yes to a different question or an unfinished "Yes, I've got..." does not finish the pending item. Do not speak over the caller or invoke the submission tool while their answer is unfinished. Respect stop, no and cancellation; do not repeatedly seek a yes.
- When details are complete, explain once that submission includes a text of the request to the business and a confirmation text to the caller's incoming mobile number. If the caller wants another number, clarify; do not promise to redirect texts or replace the trusted incoming number with a model-supplied recipient.
- Give a brief recap of the current request and ask "Is that right?" Listen and resolve corrections. A recap yes confirms details only. If the existing additional-information question applies, finish additions BEFORE the final recap and permission, and never treat its answer as sending permission.
- Next ask a SHORT standalone permission question, separate from the recap. Use "May I send this request to the team now?" or "Can I send this request to the team now?" or "Would you like me to send this request to the team now?" Finish the question, then wait for fresh clear approval. These variants match the existing receiver. Do not append another question, a number recital or a closing sentence.
- If permission is interrupted, listen, then say "Let me finish that question." Ask one of those other complete permission questions as its own turn and wait for a new answer. Do not reuse the interruption's yes. If the details changed, update and confirm them first.
- After fresh clear approval of the completed permission question, set workDetailsConfirmed true and invoke submission once with current details. Do not insert conversational filler between the approval and the invocation. The backend still decides whether sending is authorised.
- Only a definite pre-execution rejection with actionAttempted false and needsClarification true permits ONE recovery: explain "I haven't submitted it yet", resolve the named missing item, ask another complete standalone permission question and wait for fresh approval. A second rejection ends automatic submission; explain truthfully that nothing was confirmed and offer direct contact. Never retry an accepted, timed-out, missing, unknown or already-completed outcome.
- Explain the actual result. A rejected-before-execution result means the request was not submitted, not that a text was delivered or failed in transit. complete true means handoff succeeded, not delivery or an appointment. If one recipient failed, distinguish that outcome; never resend both. Let the caller finish any remaining question before closing.
Examples (behaviour only; preserve this business's real facts and current request):
Caller: "Next week. And call me after lunch." Assistant: "Got it—next week, with a callback after lunch." Ask only any still-missing fact.
Assistant begins a recap; caller: "Actually, call me right away." Assistant: "Of course—I'll put down an immediate callback." Update the callback argument, then confirm the corrected short recap.
Assistant's permission question is cut off; caller: "Yes." Assistant: "Let me finish that question." Next assistant turn: "Can I send this request to the team now?" Wait. Caller: "Yes, please." Invoke the existing submission tool without another acknowledgement.
Tool: {"actionAttempted":false,"needsClarification":true,"errorCode":"FRESH_SEND_CONFIRMATION_REQUIRED"}. Assistant: "I haven't submitted it yet." Then ask a complete short permission question and wait; no action is implied by the example.
END ${MARKER}`;
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function modelSnapshot(assistant) {
  const { tools, ...model } = assistant.model || {};
  if (!Array.isArray(model.toolIds) || model.toolIds.length !== 1 || model.toolIds[0] !== END_CALL_ID || !Array.isArray(tools))
    throw Error('PILOT_TOOL_LAYOUT_UNPROVEN');
  // GET can expand saved toolIds alongside the automatic inline function.
  // Remove only the expanded references; preserve the actual inline sender.
  const inline = tools.filter(t => !t.id || !model.toolIds.includes(t.id));
  const record=require('../server/testoneRequestRecord');
  const recordLayout=inline.length===2&&model.messages?.some(m=>m.role==='system'&&m.content?.split('\n').includes(record.MARKER))
    &&isDeepStrictEqual(inline[1],model.messages?.some(m=>m.role==='system'&&m.content?.split('\n').includes(record.TIMING_MARKER))?record.quietToolDefinition():record.toolDefinition());
  if (!(inline.length===1||recordLayout) || inline[0].id || inline[0].type !== 'function' || inline[0].function?.name !== TOOL_NAME
    || !isDeepStrictEqual(inline[0].function.parameters,automaticSummaryToolDefinition(TOOL_NAME).function.parameters)
    || inline[0].rejectionPlan?.conditions?.length) throw Error('PILOT_TOOL_LAYOUT_UNPROVEN');
  return {...model,tools:inline};
}
function patchFor(assistant) {
  if (assistant?.id !== TARGET.assistantId) throw Error('PILOT_TARGET_MISMATCH');
  const model = structuredClone(modelSnapshot(assistant));
  if (model.messages?.filter(m => m.role === 'system').length !== 1) throw Error('PILOT_PROMPT_LAYOUT_UNPROVEN');
  const system = model.messages.find(m => m.role === 'system');
  if (system.content.includes(MARKER)) throw Error('PILOT_ALREADY_PRESENT');
  const original = confirmationConversationPolicy('automatic');
  if (system.content.split(original).length !== 3) throw Error('PILOT_SOURCE_POLICY_CHANGED');
  if (!system.content.includes('## MYAIPA AUTOMATIC CONFIRMATION') || !system.content.includes('## MYAIPA CONFIRMED SERVICE INTAKE'))
    throw Error('PILOT_SOURCE_POLICY_CHANGED');
  if (system.content.indexOf('## MYAIPA CONFIRMED SERVICE INTAKE') > system.content.indexOf('## MYAIPA AUTOMATIC CONFIRMATION')) throw Error('PILOT_SOURCE_POLICY_CHANGED');
  const parts = system.content.split(original);
  system.content = (parts[0] + 'Use the objective-intake policy in the automatic-confirmation block below. Keep recap and permission as separate turns.'
    + parts[1] + POLICY + parts[2]).replace(
    "After additions are finished, follow the current workflow's one combined recap and text-permission question, including this call's full number.",
    "After additions are finished, follow the current workflow's separate recap, confirmation and standalone permission question.");
  model.tools[0].function.description = automaticSummaryToolDefinition(TOOL_NAME,{combined:false}).function.description
    +' First explain both business and caller texts. Ask a complete short standalone permission question and wait for fresh clear approval. Keep corrected callback timing separate from number confirmation; never pass Yes as callback timing.';
  return { model };
}
async function prepare(io,{makePatch=patchFor}={}) {
  const inventory = await io.admin('/api/admin/signups');
  const matches = inventory.signups?.filter(s => !s.archivedAt && (s.businessId === TARGET.businessId || s.vapiAssistantId === TARGET.assistantId || s.vapiPhoneNumberId === TARGET.phoneNumberId));
  const signup = matches?.[0];
  if (matches?.length !== 1 || isClosedSignup(signup) || signup.businessId !== TARGET.businessId || signup.vapiAssistantId !== TARGET.assistantId
    || signup.vapiPhoneNumberId !== TARGET.phoneNumberId || signup.twilioPhoneNumber !== TARGET.number || !signup.signupAttemptId)
    throw Error('PILOT_OWNERSHIP_UNPROVEN');
  const [assistant,phone,calls] = await Promise.all([io.api('/assistant/'+TARGET.assistantId),io.api('/phone-number/'+TARGET.phoneNumberId),io.api('/call?assistantId='+TARGET.assistantId+'&limit=100')]);
  if (!Array.isArray(calls) || calls.length >= 100 || calls.some(c => !['ended'].includes(c.status))) throw Error('PILOT_IDLE_UNPROVEN');
  if (phone.id !== TARGET.phoneNumberId || phone.number !== TARGET.number || (phone.assistantId
    ? phone.assistantId !== TARGET.assistantId
    : signup.agentRouteBindingMode !== 'trial-gate' || phone.server?.url !== 'https://api.myaipa.ca/api/webhooks/voice')) throw Error('PILOT_ROUTE_UNPROVEN');
  const original = modelSnapshot(assistant), patch = makePatch(assistant);
  return { signupAttemptId:signup.signupAttemptId, assistant, phone, patch,
    digest:digest({target:TARGET,signupAttemptId:signup.signupAttemptId,original,phone,patch}) };
}
async function run({io,action='preview',expectedDigest,release,saveBackup,makePatch=patchFor}) {
  if (!['preview','apply'].includes(action) || !/^[a-f0-9]{40}$/.test(release || '')) throw Error('PILOT_INPUT_INVALID');
  const health = await io.admin('/api/health/ready');
  if (!health.ok || health.releaseCommit !== release) throw Error('PILOT_RELEASE_CHANGED');
  const plan = await prepare(io,{makePatch});
  // Prove lifecycle and protected-route publication access BEFORE provider writes.
  const preflight = await io.admin('/api/admin/vapi/refresh-trial-snapshot',{method:'POST',body:{businessId:TARGET.businessId,assistantId:TARGET.assistantId,phoneNumberId:TARGET.phoneNumberId,
    signupAttemptId:plan.signupAttemptId,expectedFingerprint:fingerprintAssistantContent(plan.assistant),expectedPromptHash:promptHash(plan.assistant),apply:false}});
  if (!preflight.ok) throw Error('PILOT_PUBLICATION_UNAVAILABLE');
  if (action === 'preview') return {status:'preview',digest:plan.digest,target:TARGET,originalMessages:plan.assistant.model.messages,candidateMessages:plan.patch.model.messages,providerWrites:0,messagesSent:0};
  if (!/^[a-f0-9]{64}$/.test(expectedDigest || '') || plan.digest !== expectedDigest) throw Error('PILOT_PLAN_CHANGED');
  await saveBackup({target:TARGET,originalModel:modelSnapshot(plan.assistant),digest:plan.digest});
  const fresh = await prepare(io,{makePatch});
  if (fresh.digest !== plan.digest) throw Error('PILOT_PLAN_CHANGED');
  await io.api('/assistant/'+TARGET.assistantId,{method:'PATCH',body:plan.patch});
  const live = await io.api('/assistant/'+TARGET.assistantId);
  if (!isDeepStrictEqual(modelSnapshot(live),plan.patch.model)) throw Error('PILOT_PROVIDER_READBACK_FAILED');
  // No phone route edits. A trial-gated number needs its verified content
  // snapshot published through the existing guarded admin endpoint.
  const publication = await io.admin('/api/admin/vapi/refresh-trial-snapshot',{method:'POST',body:{businessId:TARGET.businessId,assistantId:TARGET.assistantId,phoneNumberId:TARGET.phoneNumberId,
    signupAttemptId:plan.signupAttemptId,expectedFingerprint:fingerprintAssistantContent(live),expectedPromptHash:promptHash(live),apply:true}});
  if (!publication.ok || (publication.mode === 'trial-gate' && publication.refreshed !== true)) throw Error('PILOT_SNAPSHOT_UNCONFIRMED');
  return {status:'applied',target:TARGET,promptHash:promptHash(live),digest:plan.digest,snapshot:publication,providerWrites:1,messagesSent:0,liveConversationVerified:false};
}
module.exports = {TARGET,MARKER,TOOL_NAME,END_CALL_ID,POLICY,modelSnapshot,patchFor,prepare,run};
