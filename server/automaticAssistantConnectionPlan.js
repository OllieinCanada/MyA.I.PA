'use strict';
const crypto=require('node:crypto');
const {automaticSummaryToolDefinition}=require('./automaticCallNotifications');
const {getTrialLifecycle}=require('./trialUsagePolicy');
const {PROMPT_MARKER}=require('./vapiIsolatedSmsProvisioning');
const {fingerprintAssistantContent}=require('./signupAssistantVerification');

// Local preparation only: no provider client, writes, flags or dispatch.
function prepareAutomaticAssistantConnection({assistant,legacyTool,phone,signup,businessId,gate,gateWebhookUrl='',webhookVerified=false,webhookAuthenticationEnforced=false}) {
 const refuse=()=>{throw Error('AUTOMATIC_CONNECTION_IDENTITY_UNPROVEN');};
 const legacyToolId=legacyTool?.id;
 const bindings=Object.fromEntries((legacyTool?.environmentVariables||[]).map(v=>[v.name,v.value]));
 if(!Number.isSafeInteger(businessId)||businessId<1||signup?.businessId!==businessId
  ||assistant?.id!==signup.vapiAssistantId||phone?.id!==signup.vapiPhoneNumberId||phone?.number!==signup.twilioPhoneNumber
  ||!/^\+1[2-9]\d{9}$/.test(phone.number||'')||!legacyToolId
  ||legacyTool.type!=='code'||!/^send_call_summaries_\d{4}_[a-f0-9]{8}_v\d+$/i.test(legacyTool.function?.name||'')
  ||bindings.DEFAULT_FROM_NUMBER!==phone.number||bindings.DEFAULT_OWNER_TO_NUMBER!==signup.ownerPhone)refuse();
 for(const resource of [assistant,phone])for(const claim of [resource.businessId,resource.metadata?.businessId])
  if(claim!=null&&String(claim)!==String(businessId))refuse();
 if(gate?.signupAttemptId&&gate.signupAttemptId!==signup.signupAttemptId)refuse();
 const exactGate=gate?.status==='active'&&gate.businessId===businessId&&gate.assistantId===assistant.id
  &&gate.phoneNumberId===phone.id&&gate.phoneNumber===phone.number&&Boolean(signup.subscriptionId)&&gate.subscriptionId===signup.subscriptionId;
 const serverUrl=phone.server?.url||phone.serverUrl||'';
 const protectedRoute=!phone.assistantId&&!phone.squadId&&exactGate&&(webhookVerified===true||webhookAuthenticationEnforced===true)
  &&/^https:\/\//.test(gateWebhookUrl)&&serverUrl===gateWebhookUrl&&gate.assistantSnapshot
  &&fingerprintAssistantContent(gate.assistantSnapshot)===fingerprintAssistantContent(assistant);
 if(phone.squadId||!(phone.assistantId===assistant.id&&!serverUrl||protectedRoute))refuse();
 const model=structuredClone(assistant.model||{});
 if(model.toolRefs?.length||assistant.toolRefs?.length||assistant.toolIds?.length||!Array.isArray(model.toolIds)
   ||model.toolIds.filter(id=>id===legacyToolId).length!==1||new Set(model.toolIds).size!==model.toolIds.length)refuse();
 const messages=model.messages||[],systems=messages.filter(m=>m.role==='system');
 if(systems.length!==1||typeof systems[0].content!=='string')refuse();
 const prompt=systems[0].content,end='## END MYAIPA ISOLATED SMS ROUTING';
 if(prompt.split(PROMPT_MARKER).length!==2||prompt.split(end).length!==2||prompt.indexOf(end)<prompt.indexOf(PROMPT_MARKER))refuse();
 const name='send_call_summaries_auto_'+phone.number.slice(-4)+'_'+crypto.createHash('sha256').update(assistant.id+'\0'+phone.id).digest('hex').slice(0,8)+'_v1';
 const tool=automaticSummaryToolDefinition(name);
 if((model.tools||[]).some(t=>/^send_call_summaries_/i.test(t.function?.name||'')))refuse();
 const updated=require('./automaticConfirmationPrompt').automaticConfirmationPrompt(prompt,name);
 systems[0].content=updated;
 model.toolIds=model.toolIds.filter(id=>id!==legacyToolId);model.tools=[...(model.tools||[]),tool];
 const lifecycle=getTrialLifecycle(signup);
 const missing=[];
 if(!['trial','paid'].includes(lifecycle.state))missing.push('verified_normal_account_eligibility');
 if(!exactGate)missing.push('normal_active_phone_gate');
 if(webhookVerified!==true&&webhookAuthenticationEnforced!==true)missing.push('authenticated_webhook_configuration');
 return {candidatePrepared:true,applyAllowed:false,liveTestAllowed:false,missingPrerequisites:missing,
   notificationMode:'automatic_after_caller_approval',existingDraftsWillBeSent:false,
   maximumMessagesPerNewApprovedCall:{owner:1,customer:1},
   preparedFor:{businessId,signupAttemptId:signup.signupAttemptId||null,assistantId:assistant.id,phoneNumberId:phone.id},
   sourceFingerprint:crypto.createHash('sha256').update(JSON.stringify({assistant,legacyTool,phone,signup,businessId,gate,gateWebhookUrl,webhookVerified,webhookAuthenticationEnforced})).digest('hex'),
   configurationProposal:{enableOnlyAfterSeparateApproval:['SMS_AUTOMATIC_NOTIFICATION_ENABLED','SMS_NOTIFICATION_DISPATCH_ENABLED'],
     targetAllowlistBusinessId:businessId,preserveUnrelatedAllowlistEntries:true},
   toolName:name,assistantPatch:{model},requiresGateSnapshotRefresh:Boolean(protectedRoute),
   ...(protectedRoute?{protectedGatePatch:{assistantSnapshot:{...structuredClone(gate.assistantSnapshot),model:structuredClone(model)}}}:{}),
   requiresSeparateApproval:['provider_configuration_change','scoped_automatic_and_dispatch_flags','live_test'],
   limitation:'Preparation only. Does not attach billing, activate a trial, install a gate, change webhook credentials or send anything.'};
}
module.exports={prepareAutomaticAssistantConnection};
