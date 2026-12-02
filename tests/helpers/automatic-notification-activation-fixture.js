'use strict';
const {createAutomaticNotificationActivation:create}=require('../../server/automaticNotificationActivation');
function fixture(){
 const id='signup_'+'a'.repeat(32),actor='b'.repeat(64),env={SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[7,9]'};
 const e={businessId:7,signup:{signupAttemptId:id,businessId:7,vapiAssistantId:'assistant',vapiPhoneNumberId:'phone',twilioPhoneNumber:'+13655550101',ownerPhone:'+19055550100',subscriptionStatus:'active',subscriptionId:'sub'},phone:{id:'phone',number:'+13655550101',assistantId:'assistant'},assistant:{id:'assistant',firstMessage:'Preserve greeting',model:{provider:'openai',model:'fixture',toolIds:['end','legacy'],messages:[{role:'system',content:'Business facts\n## MYAIPA ISOLATED SMS ROUTING\nShould I save this request for review?\n## END MYAIPA ISOLATED SMS ROUTING\nClosing'}]}},legacyTool:{id:'legacy',type:'code',function:{name:'send_call_summaries_0101_abcdef12_v2'},environmentVariables:[{name:'DEFAULT_FROM_NUMBER',value:'+13655550101'},{name:'DEFAULT_OWNER_TO_NUMBER',value:'+19055550100'}]},gate:{status:'active',businessId:7,assistantId:'assistant',phoneNumberId:'phone',phoneNumber:'+13655550101',subscriptionId:'sub'},webhookVerified:true};
 let row=null,clock=10000,valid=true,reads=0,patches=0,publishes=0,holds=0;
 const store={findUnique:async()=>row,create:async({data})=>{if(row)throw Error('duplicate');row=structuredClone(data);},update:async({data})=>{row={...row,...structuredClone(data)};}};
 const deps={prisma:{runtimeStore:store,$transaction:async fn=>fn({runtimeStore:store,$queryRaw:async()=>[]})},fence:{hold:()=>holds++,release:()=>holds--},
  readEvidence:async()=>{reads++;return structuredClone(e);},patchAssistant:async(_id,patch)=>{patches++;e.assistant.model=structuredClone(patch.model);},readAssistant:async()=>structuredClone(e.assistant),
  publishGate:async(_before,after)=>{publishes++;e.gate.assistantSnapshot=structuredClone(after);},verifyApplied:async()=>true,
  getRelease:()=> 'c'.repeat(40),getEnv:()=>env,now:()=>clock};
 const auth={actor,reauthorize:()=>valid?actor:''},target={businessId:7,signupAttemptId:id};
 return {e,env,deps,auth,target,service:create(deps),stats:()=>({reads,patches,publishes,holds,row}),advance:()=>clock+=61000,revoke:()=>valid=false};
}
module.exports={fixture};
