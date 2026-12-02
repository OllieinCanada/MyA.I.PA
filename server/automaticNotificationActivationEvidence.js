'use strict';
const {digest}=require('./signupAssociationRepair');
function createActivationEvidenceReader({listSignupDashboardRecords,isClosedSignup,assertBusinessEditorLifecycle,requestVapiResource,readTrialGateConfiguration,prisma,getVapiWebhookSecret,TRIAL_USAGE_GATE_WEBHOOK_URL,safeEqualString}) {
async function readAutomaticActivationEvidence(target, after=false) {
  const records=listSignupDashboardRecords();
  const matches=records.filter(s=>!isClosedSignup(s)&&s.businessId===target.businessId&&s.signupAttemptId===target.signupAttemptId);
  if(matches.length!==1)throw Error('Automatic notification signup identity is unproven');
  const signup=await assertBusinessEditorLifecycle(matches[0]);
  if(records.some(s=>!isClosedSignup(s)&&s.signupAttemptId!==signup.signupAttemptId
    &&[s.vapiAssistantId===signup.vapiAssistantId,s.vapiPhoneNumberId===signup.vapiPhoneNumberId,
      s.twilioPhoneNumber===signup.twilioPhoneNumber].some(Boolean)))throw Error('Automatic notification ownership conflict');
  const [assistant,phone,gate,business,calls]=await Promise.all([
    requestVapiResource(`assistant/${encodeURIComponent(signup.vapiAssistantId)}`),
    requestVapiResource(`phone-number/${encodeURIComponent(signup.vapiPhoneNumberId)}`),
    readTrialGateConfiguration({phoneNumberId:signup.vapiPhoneNumberId,phoneNumber:{number:signup.twilioPhoneNumber}}),
    prisma.business.findUnique({where:{id:target.businessId},include:{settings:true}}),
    requestVapiResource(`call?assistantId=${encodeURIComponent(signup.vapiAssistantId)}&limit=1000`),
  ]);
  const rows=Array.isArray(calls)?calls:(calls?.calls||calls?.data||calls?.results);
  if(!Array.isArray(rows)||rows.length>=1000||calls?.hasMore||calls?.nextCursor||calls?.nextBefore
    ||calls?.pagination?.nextCursor||calls?.pagination?.nextBefore||calls?.pagination?.hasMore
    ||rows.some(c=>c.assistantId!==assistant.id||c.status!=='ended'))throw Error('Automatic notification idle evidence is incomplete');
  if(!business||business.settings?.ownerPhone&&business.settings.ownerPhone!==signup.ownerPhone)throw Error('Automatic notification owner conflict');
  const bindings=[['assistantId',signup.vapiAssistantId],['phoneNumberId',signup.vapiPhoneNumberId],['phoneNumber',signup.twilioPhoneNumber]];
  const mappings=await prisma.vapiBusinessMapping.findMany({where:{OR:bindings.map(([matchType,matchValue])=>({matchType,matchValue}))}});
  if(mappings.some(m=>m.businessId!==target.businessId)||!bindings.every(([type,value])=>mappings.filter(m=>m.matchType===type&&m.matchValue===value).length===1))throw Error('Automatic notification mapping conflict');
  const secret=getVapiWebhookSecret();
  const server=phone.server?.url?phone.server:assistant.server;
  const webhookVerified=Boolean(secret&&server?.url===TRIAL_USAGE_GATE_WEBHOOK_URL&&safeEqualString(server?.secret||'',secret));
  let legacyTool=null;
  if(!after){
    const ids=assistant.model?.toolIds;
    if(!Array.isArray(ids)||ids.length>8)throw Error('Automatic notification tools are unproven');
    const tools=await Promise.all(ids.map(id=>requestVapiResource(`tool/${encodeURIComponent(id)}`)));
    const legacy=tools.filter(t=>/^send_call_summaries_\d{4}_[a-f0-9]{8}_v\d+$/i.test(t.function?.name||''));
    if(legacy.length!==1)throw Error('Automatic notification legacy tool is ambiguous');
    legacyTool=legacy[0];
  }
  const finalSignup=await assertBusinessEditorLifecycle(signup);
  if(digest(finalSignup)!==digest(signup))throw Error('Automatic notification signup changed during inspection');
  return {businessId:target.businessId,signup,assistant,phone,gate,legacyTool,webhookVerified,gateWebhookUrl:TRIAL_USAGE_GATE_WEBHOOK_URL};
}
return readAutomaticActivationEvidence;
}
module.exports={createActivationEvidenceReader};
