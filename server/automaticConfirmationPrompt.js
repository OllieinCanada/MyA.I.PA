'use strict';
const {PROMPT_MARKER}=require('./vapiIsolatedSmsProvisioning');
const {INTAKE_POLICY}=require('./serviceIntakePrompt');
const {confirmationConversationPolicy}=require('./confirmationConversationPolicy');
const {RESIDENTIAL_CONVERSATION_POLICY}=require('./signupSpeechPolicy');
const oldResidentialConsent="After additions are finished, follow the current workflow's separate recap, confirmation and standalone permission question.";
const newResidentialConsent="After additions are finished, follow the current workflow's one combined recap and text-permission question, including this call's full number.";
function combinedResidentialPolicy(prompt){
 return prompt.replace(oldResidentialConsent,newResidentialConsent);
}
function restoreAutomaticResidentialPolicy(prompt){
 return prompt.replace(RESIDENTIAL_CONVERSATION_POLICY.replace(oldResidentialConsent,newResidentialConsent),RESIDENTIAL_CONVERSATION_POLICY);
}
const intakeStart='## MYAIPA CONFIRMED SERVICE INTAKE',intakeEnd='## END MYAIPA CONFIRMED SERVICE INTAKE';
function automaticConfirmationPrompt(prompt,name,{combined=true,legacyCombined=false}={}){
 const end='## END MYAIPA ISOLATED SMS ROUTING';
 if(prompt.split(PROMPT_MARKER).length!==2||prompt.split(end).length!==2||prompt.indexOf(end)<prompt.indexOf(PROMPT_MARKER))throw Error('AUTOMATIC_CONNECTION_PROMPT_REVIEW_REQUIRED');
 // Use the exact combined sentence recognized by the automatic route, with
 // the actual caller number. Legacy draft tools retain their separate guard.
 const block=`## MYAIPA AUTOMATIC CONFIRMATION\n${confirmationConversationPolicy('automatic',{combined,legacyCombined})}\nOnly after clear caller approval, call ${name} once. A refusal before submission prevents it; a correction requires a new read-back and approval. Never ask for manual operator approval. Do not retry an unknown outcome. Provider acceptance is not delivery. Report the tool result honestly; never promise delivery or claim submission if it failed.\n## END MYAIPA AUTOMATIC CONFIRMATION`;
 let updated=prompt.slice(0,prompt.indexOf(PROMPT_MARKER))+block+prompt.slice(prompt.indexOf(end)+end.length);
 // The shared intake policy intentionally remains draft-only for legacy tools.
 // Migrate its exact known block in this candidate only; never append a
 // conflicting override or rewrite unknown custom business instructions.
 if(updated.includes(intakeStart)){
   if(updated.split(intakeStart).length!==2||!updated.includes(INTAKE_POLICY))throw Error('AUTOMATIC_CONNECTION_PROMPT_REVIEW_REQUIRED');
   const prefix=INTAKE_POLICY.slice(0,INTAKE_POLICY.indexOf('CURRENT DRAFT CONSENT AND CLARIFICATION:'))
    .replaceAll('permission to save a draft','permission to submit the request');
   const policy=prefix+'CURRENT AUTOMATIC CONSENT AND CLARIFICATION:\n'
    +confirmationConversationPolicy('automatic',{combined,legacyCombined})+'\n'
    +'- A refusal or correction before submission blocks execution until fresh corrected readback and clear approval.\n'
    +'- Invoke the automatic tool once. Unknown outcomes require receipt inspection, never retries.\n'
    +'- Distinguish requestSaved, accepted, not sent and unknown from verified delivery. Do not claim completion when the tool reports failure. No manual operator approval is required.\n'+intakeEnd;
   updated=updated.replace(INTAKE_POLICY,policy);
 }
 if(['Should I save this request for review?','spoken yes never authorizes','saved for manual review','An authenticated human must'].some(text=>updated.includes(text)))throw Error('AUTOMATIC_CONNECTION_PROMPT_REVIEW_REQUIRED');
 if(combined) updated=combinedResidentialPolicy(updated);
 return updated;
}

// Refresh only exact managed automatic policies in an existing transient
// snapshot. This grants no enrollment and makes no provider/configuration write.
function refreshAutomaticConfirmationSnapshot(assistant) {
 const tools=assistant?.model?.tools;
 if(!Array.isArray(tools)||!tools.some(t=>/^send_call_summaries_auto_\d{4}_[a-f0-9]{8}_v\d+$/i.test(t.function?.name||'')))return assistant;
 const legacy=confirmationConversationPolicy('automatic',{legacyCombined:true});
 const current=confirmationConversationPolicy('automatic');
 const messages=assistant.model.messages;
 if(!Array.isArray(messages)||!messages.some(m=>m.role==='system'&&typeof m.content==='string'
   &&m.content.includes('## MYAIPA AUTOMATIC CONFIRMATION\n')&&(m.content.includes(legacy)||m.content.includes(current))))return assistant;
 const {automaticSummaryToolDefinition,SUMMARY_TOOL}=require('./automaticCallNotifications');
 const {isDeepStrictEqual}=require('node:util');
 const originalSchema=require('./compositeCallNotifications').getVapiCompositeToolDefinition().function.parameters;
 if(tools.some(t=>SUMMARY_TOOL.test(t.function?.name||'')
   && !isDeepStrictEqual(t.function.parameters,originalSchema)
   && !isDeepStrictEqual(t.function.parameters,automaticSummaryToolDefinition(t.function.name).function.parameters)))return assistant;
 return {...assistant,modelOutputInMessagesEnabled:false,
  serverMessages:[...new Set([...(assistant.serverMessages||[]),'conversation-update','transcript'])],
  model:{...assistant.model,
   messages:messages.map(m=>m.role==='system'?{...m,content:m.content.split(legacy).join(current)}:m),
   tools:tools.map(t=>SUMMARY_TOOL.test(t.function?.name||'')
     ? {...t,function:{...t.function,parameters:automaticSummaryToolDefinition(t.function.name).function.parameters}}:t)}};
}

module.exports={combinedResidentialPolicy,automaticConfirmationPrompt,restoreAutomaticResidentialPolicy,refreshAutomaticConfirmationSnapshot};
