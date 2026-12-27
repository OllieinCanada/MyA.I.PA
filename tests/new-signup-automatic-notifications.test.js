'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MODE,MARKER,DIRECT_VERSION,newSignupAutomaticEnrollment,toolName,newSignupAutomaticPolicy,newSignupAutomaticPatch,provisionNewSignupAutomaticNotifications}=require('../server/newSignupAutomaticNotifications');
const {buildExpectedSignupAssistantConfig,assessSignupAssistantContentWithReceipt}=require('../server/signupAssistantVerification');
const {signupBusinessKey}=require('../server/signupBusinessIdentity');
const {provisioningStateKey}=require('../server/provisioningState');
const {createAutomaticNotificationContextReader}=require('../server/automaticNotificationContext');
const {executeAutomaticCallNotifications}=require('../server/automaticCallNotifications');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
function fixture(n=7){
 const signup={signupAttemptId:'signup_'+String(n).repeat(32),businessName:'Synthetic Electric '+n,businessType:'Electrical',serviceArea:'Toronto',
  serviceSummary:'Panel repairs',ownerEmail:`owner${n}@example.invalid`,ownerPhone:`+1905555010${n}`,twilioPhoneNumber:`+1905555020${n}`,
  vapiAssistantId:'fixture-assistant-'+n,vapiPhoneNumberId:'fixture-phone-'+n,businessId:n,subscriptionId:'fixture-sub-'+n,
  subscriptionStatus:'trialing',trialStartAt:Date.now()-1000,trialEndAt:Date.now()+86400000,status:'setup_ready'};
 const config=buildExpectedSignupAssistantConfig(signup,{resourceName:'fixture-agent-'+n});
 let live={...config,id:signup.vapiAssistantId,metadata:{myaipaSignupNotifications:MARKER}};
 const receipt={status:'completed',result:{assistantId:live.id,assignedPhone:signup.twilioPhoneNumber,notificationMode:MODE}};
 const db=createDispatchStub();const key=provisioningStateKey('vapi-assistant',signupBusinessKey(signup));
 db.rows.set(key,{key,data:receipt});db.db.signupAttempt={findUnique:async()=>({eventKey:signup.signupAttemptId,payload:signup})};
 db.db.business={findUnique:async()=>({id:n,name:signup.businessName,settings:{ownerPhone:signup.ownerPhone}})};
 const options={assistant:live,aiNumber:signup.twilioPhoneNumber,tools:[],webhookUrl:'https://fixture.invalid/api/voice',webhookSecret:'INERT-FIXTURE',
  patchAssistant:async(id,patch)=>{assert.equal(id,live.id);live={...live,...structuredClone(patch)};},fetchAssistant:async()=>structuredClone(live)};
 return {signup,config,receipt,db,key,options,get live(){return live;},set live(v){live=v;}};
}
test('controller context requires the exact signup receipt; legacy contexts keep their old fingerprint',async()=>{
 const f=fixture();await provisionNewSignupAutomaticNotifications(f.options);
 const gate={status:'active',businessId:7,assistantId:f.live.id,phoneNumberId:f.signup.vapiPhoneNumberId,phoneNumber:f.signup.twilioPhoneNumber,
  subscriptionId:f.signup.subscriptionId,signupAttemptId:f.signup.signupAttemptId,assistantSnapshot:f.live};
 const options={prisma:f.db.db,readGate:async()=>gate,listSignups:()=>[f.signup],resolveBusinessId:async()=>7};
 const call={id:'fixture-controlled-context',assistantId:f.live.id,phoneNumberId:f.signup.vapiPhoneNumberId,customer:{number:'+19055550999'}};
 const legacy=await createAutomaticNotificationContextReader(options)(call);
 assert.equal(Object.hasOwn(legacy,'controlledVoiceEligible'),false);
 const enriched=await createAutomaticNotificationContextReader({...options,includeControlled:true})(call);
 assert.equal(enriched.controlledVoiceEligible,true);assert.equal(enriched.controlledSummaryToolName,toolName(f.live.id,f.signup.twilioPhoneNumber));
 assert.equal(enriched.turnPolicy,2);assert.equal(Object.hasOwn(legacy,'turnPolicy'),false);
 const {controlledVoiceEligible,controlledPolicy,controlledSummaryToolName,turnPolicy,...unchanged}=enriched;assert.deepEqual(unchanged,legacy);
 f.db.rows.set(f.key,{key:f.key,data:{...f.receipt,status:'running'}});
 assert.equal((await createAutomaticNotificationContextReader({...options,includeControlled:true})(call)).controlledVoiceEligible,undefined);
});
test('new setup installs one automatic tool, preserves endCall and business details, and reuses exact configuration',async()=>{
 const f=fixture();let patches=0;const patch=f.options.patchAssistant;f.options.patchAssistant=async(...a)=>{patches++;return patch(...a);};
 const first=await provisionNewSignupAutomaticNotifications(f.options);assert.equal(first.notificationMode,MODE);assert.equal(first.audit.healthy,true);
 assert.deepEqual(f.live.model.toolIds,['1bf11961-f731-43b7-9f97-d765acdb51cd']);
 assert.equal(f.live.model.tools[0].server,undefined);assert.equal(f.live.server.url,f.options.webhookUrl);
 assert.ok(f.live.serverMessages.includes('tool-calls'));
 assert.equal(f.live.model.tools.length,1);assert.equal(f.live.model.tools[0].type,'function');
 const prompt=f.live.model.messages[0].content;assert.match(prompt,/May I text the team and send your confirmation to/);
 assert.doesNotMatch(prompt,/Should I save this request for review|Phone tools cannot send texts/);assert.match(prompt,/Synthetic Electric 7/);
 assert.equal(assessSignupAssistantContentWithReceipt({expectedConfig:f.config,liveAssistant:f.live,durableReceipt:{data:f.receipt},assistantId:f.live.id}).passed,true);
 const again=await provisionNewSignupAutomaticNotifications({...f.options,assistant:f.live});assert.equal(again.reused,true);assert.equal(patches,1);
 assert.equal((f.live.model.messages[0].content.match(/## MYAIPA AUTOMATIC CONFIRMATION\n/g)||[]).length,1);
 f.live.model.messages[0].content=f.live.model.messages[0].content.replace('Synthetic Electric 7','Another business');
 assert.equal(assessSignupAssistantContentWithReceipt({expectedConfig:f.config,liveAssistant:f.live,durableReceipt:{data:f.receipt},assistantId:f.live.id}).passed,false);
});
test('readback can omit credential values without claiming they were verified; wrong visible credential fails',async()=>{
 const f=fixture();f.options.fetchAssistant=async()=>{const a=structuredClone(f.live);delete a.server.secret;return a;};
 const r=await provisionNewSignupAutomaticNotifications(f.options);assert.equal(r.audit.checks.providerCredentialValueVerified,false);
 f.options.fetchAssistant=async()=>{const a=structuredClone(f.live);a.server.secret='wrong';return a;};
 await assert.rejects(provisionNewSignupAutomaticNotifications({...f.options,assistant:f.live}),/READBACK_FAILED/);
});
test('enrollment needs a completed exact assistant/number receipt and exact open signup business identity',async()=>{
 const f=fixture();const input={prisma:f.db.db,signup:f.signup,assistantId:f.live.id,aiNumber:f.signup.twilioPhoneNumber};
 assert.equal(await newSignupAutomaticPolicy(input),true);
 for(const result of [{...f.receipt.result,notificationMode:undefined},{...f.receipt.result,assistantId:'other'}, {...f.receipt.result,assignedPhone:'+19055550999'}]){
  f.db.rows.set(f.key,{key:f.key,data:{status:'completed',result}});assert.equal(await newSignupAutomaticPolicy(input),false);
 }
 f.db.rows.set(f.key,{key:f.key,data:{...f.receipt,status:'running'}});assert.equal(await newSignupAutomaticPolicy(input),false);
 f.db.rows.set(f.key,{key:f.key,data:f.receipt});assert.equal(await newSignupAutomaticPolicy({...input,signup:{...f.signup,businessName:'Other'}}),false);
 f.db.db.signupAttempt.findUnique=async()=>({status:'archived',payload:f.signup});assert.equal(await newSignupAutomaticPolicy(input),false);
});
for(const direct of [false,true])for(const n of [7,8])test((direct?'direct':'controlled')+' new business '+n+' automatically sends to its owner and caller without the legacy allowlist, once only',async()=>{
 const f=fixture(n);
 if(direct){
  f.receipt.result.receptionistVersion=DIRECT_VERSION;
  f.live.metadata.myaipaReceptionist=DIRECT_VERSION;
 }
 await provisionNewSignupAutomaticNotifications({...f.options,direct});
 const gate={status:'active',businessId:n,assistantId:f.live.id,phoneNumberId:f.signup.vapiPhoneNumberId,phoneNumber:f.signup.twilioPhoneNumber,
  subscriptionId:f.signup.subscriptionId,signupAttemptId:f.signup.signupAttemptId,assistantSnapshot:f.live};
 const readContext=createAutomaticNotificationContextReader({prisma:f.db.db,readGate:async()=>gate,listSignups:()=>[f.signup],resolveBusinessId:async()=>n});
 const call={id:'fixture-call-'+n,assistantId:f.live.id,phoneNumberId:f.signup.vapiPhoneNumberId,customer:{number:'+19055550999'}};
 const posts=[],env={SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[51]',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'};
 const options={prisma:f.db.db,authenticated:true,env,readContext,suppressionChecker:async()=>false,
  message:{timestamp:Date.now(),call,toolCallList:[{}],artifact:{messages:[{role:'bot',message:'Callback request. May I text the team and send your confirmation to +19055550999?'},{role:'user',message:'Yes please.'}]}},
  toolCall:{id:'tool-'+n,name:toolName(f.live.id,f.signup.twilioPhoneNumber),parameters:{businessName:'untrusted',requestType:'message',name:'Fixture Caller',message:'Synthetic callback request',pricingDiscussed:false}},
  fetchImpl:async(url,request)=>{posts.push(Object.fromEntries(new URLSearchParams(request.body)));return {ok:true,status:201,json:async()=>({sid:'SM'+String(posts.length).padStart(32,'0'),status:'queued'})};}};
 assert.equal((await readContext(call)).automaticSignupEnrolled,true);
 if(direct){
  const withController=createAutomaticNotificationContextReader({prisma:f.db.db,readGate:async()=>gate,listSignups:()=>[f.signup],resolveBusinessId:async()=>n,includeControlled:true});
  assert.equal((await withController(call)).controlledVoiceEligible,undefined);
  for(const [question,answer] of [
   ['Is there an electrical safety concern right now?','No.'],
   ['Is the number you\'re calling from the best callback number?','Yes.'],
   ['Would you like to continue?','Yes.'],
   [options.message.artifact.messages[0].message,'No, please do not text me.'],
   [options.message.artifact.messages[0].message,'Actually the address is 280 Maple Street, yes you may text.']
  ]){
   const message={...options.message,artifact:{messages:[{role:'bot',message:question},{role:'user',message:answer}]}};
   const denied=await executeAutomaticCallNotifications({...options,message,readContext:withController});
   assert.equal(denied.actionAttempted,false,question);
   assert.equal(posts.length,0);
  }
 }
 const result=await executeAutomaticCallNotifications(options);assert.equal(result.complete,true);assert.equal(result.deliveryProven,false);
 assert.deepEqual(posts.map(p=>p.To),[f.signup.ownerPhone,call.customer.number]);assert.ok(posts.every(p=>p.From===f.signup.twilioPhoneNumber));
 await executeAutomaticCallNotifications(options);assert.equal(posts.length,2);
 env.SMS_AUTOMATIC_NOTIFICATION_ENABLED='false';assert.equal((await executeAutomaticCallNotifications(options)).complete,false);assert.equal(posts.length,2);
});
test('legacy receipt and model/tool-controlled mode cannot enable automatic sending for another tenant',async()=>{
 const f=fixture();delete f.receipt.result.notificationMode;
 assert.equal(await newSignupAutomaticPolicy({prisma:f.db.db,signup:{...f.signup,smsNotificationMode:MODE},assistantId:f.live.id,aiNumber:f.signup.twilioPhoneNumber}),false);
});
test('actual assistant creation marks only fresh assistants; old deterministic-name reuse stays draft-only',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');const source=fs.readFileSync(require.resolve('../server/index'),'utf8');
 const start=source.indexOf('async function createSignupVapiAssistant('),end=source.indexOf('\nasync function reconcileVapiPhoneNumberImport',start);
 for(const existing of [null,{id:'existing-legacy'},{id:'existing-new',metadata:{myaipaSignupNotifications:MARKER}}]){
  const f=fixture();let created,live={...f.config,id:existing?.id||'new-provider',metadata:existing?.metadata};
  const context={DIRECT_VERSION,VAPI_API_KEY:'INERT',NEW_SIGNUP_SMS_MODE:MODE,NEW_SIGNUP_SMS_MARKER:MARKER,AUTOMATIC_SUMMARY_TOOL:/^send_call_summaries_auto_/,
   buildSignupAssistantConfig:()=>structuredClone(f.config),findSignupVapiAssistantByResourceName:async()=>existing,
   requestVapiResource:async(path,options)=>{if(options?.method==='POST'){created=options.body;live={...options.body,id:'new-provider'};}return live;},
   assessSignupAssistantContent:()=>({passed:true,expectedFingerprint:'fixture-content'}),getVapiAssistantName:a=>a.name,String,Error};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  const r=await context.createSignupVapiAssistant({newSignup:true,normalizedPayload:{},assignedPhone:f.signup.twilioPhoneNumber,resourceName:'fixture'});
  if(!existing){
   assert.equal(created.metadata.myaipaReceptionist,DIRECT_VERSION);
   assert.equal(r.receptionistVersion,DIRECT_VERSION);
   assert.equal(created.metadata.myaipaSignupNotifications,MARKER);assert.equal(r.notificationMode,MODE);}
  else if(existing.metadata){assert.equal(r.notificationMode,MODE);assert.equal(created,undefined);}
  else {assert.equal(r.notificationMode,undefined);assert.equal(created,undefined);}
  if(existing) assert.equal(r.receptionistVersion,undefined);
  else {
   const repair=await context.createSignupVapiAssistant({normalizedPayload:{},assignedPhone:f.signup.twilioPhoneNumber,resourceName:'repair'});
   assert.equal(repair.receptionistVersion,undefined);
   assert.equal(created.metadata.myaipaReceptionist,undefined);
  }
 }
});

test('exact previous automatic template stays verifiable without trusting arbitrary old prompts or changed business facts',()=>{
 const f=fixture();const {automaticExpectedConfig}=require('../server/newSignupAutomaticNotifications');
 const old=automaticExpectedConfig(f.config,f.live.id,f.signup.twilioPhoneNumber,{combined:false});
 const input={expectedConfig:f.config,liveAssistant:structuredClone({...old,id:f.live.id}),durableReceipt:{data:f.receipt},assistantId:f.live.id};
 const result=assessSignupAssistantContentWithReceipt(input);
 assert.equal(result.passed,true);assert.equal(result.verificationSource,'durable_legacy_automatic_signup_receipt');
 input.liveAssistant.model.messages[0].content+=' Unexpected custom instruction.';
 assert.equal(assessSignupAssistantContentWithReceipt(input).passed,false);
 input.liveAssistant=structuredClone({...old,id:f.live.id});input.expectedConfig=buildExpectedSignupAssistantConfig({...f.signup,businessName:'Changed business'}, {resourceName:'fixture-agent-7'});
 assert.equal(assessSignupAssistantContentWithReceipt(input).passed,false);
});

test('residential automatic prompt and receipt verification remain idempotent across setup reads',async()=>{
 const f=fixture();const payload={...f.signup,businessType:'Electrical',specializations:['Residential']};
 f.config=buildExpectedSignupAssistantConfig(payload,{resourceName:'fixture-agent-7'});
 f.live={...f.config,id:f.signup.vapiAssistantId,metadata:{myaipaSignupNotifications:MARKER}};
 const options={...f.options,assistant:f.live};
 await provisionNewSignupAutomaticNotifications(options);
 const again=await provisionNewSignupAutomaticNotifications({...options,assistant:f.live});
 assert.equal(again.reused,true);
 assert.equal(assessSignupAssistantContentWithReceipt({expectedConfig:f.config,liveAssistant:f.live,durableReceipt:{data:f.receipt},assistantId:f.live.id}).passed,true);
});

test('fresh automatic signup provisions natural fixture and city instructions without changing tool or consent authority',async()=>{
 const f=fixture();const before=structuredClone(f.live);
 await provisionNewSignupAutomaticNotifications(f.options);
 const text=f.live.model.messages[0].content;
 for(const rule of ['Do you mean a ceiling fan or light fitting, or the ceiling itself?',
  'Missing is different from unclear','spelling at most once','postal-code clarification at most once',
  'Never repeat an issued spelling question','Current hazards always take priority',
  'Finish the entire permission question','May I text the team and send your confirmation to'])assert.ok(text.includes(rule),rule);
 assert.deepEqual(f.live.voice,before.voice);assert.equal(f.live.model.tools.length,1);
 assert.equal(f.live.model.tools[0].function.name,toolName(f.live.id,f.signup.twilioPhoneNumber));
 assert.equal(text.includes('manage_testone_request'),false);
 assert.equal((await provisionNewSignupAutomaticNotifications({...f.options,assistant:f.live})).reused,true);
});

for(const combined of [true,false])test('receipt verification preserves the exact pre-natural-intake automatic template: combined='+combined,()=>{
 const f=fixture();const {automaticExpectedConfig}=require('../server/newSignupAutomaticNotifications');
 const {legacyIntakeAssistant}=require('../server/serviceIntakePrompt');
 const old=legacyIntakeAssistant(automaticExpectedConfig(f.config,f.live.id,f.signup.twilioPhoneNumber,{combined}));
 const input={expectedConfig:structuredClone(f.config),liveAssistant:structuredClone({...old,id:f.live.id}),durableReceipt:{data:structuredClone(f.receipt)},assistantId:f.live.id};
 const before=JSON.stringify(input);let result=assessSignupAssistantContentWithReceipt(input);
 assert.equal(result.passed,true);assert.equal(result.verificationSource,'durable_legacy_automatic_signup_receipt');assert.equal(JSON.stringify(input),before);
 for(const mutate of [x=>x.liveAssistant.model.messages[0].content+=' Unexpected instruction.',
  x=>x.liveAssistant.model.messages[0].content=x.liveAssistant.model.messages[0].content.replace('Synthetic Electric 7','Other business'),
  x=>x.liveAssistant.model.messages[0].content=x.liveAssistant.model.messages[0].content.replace('Never infer a city','You may infer a city'),
  x=>x.durableReceipt.data.status='running',x=>x.durableReceipt.data.result.assistantId='another-assistant',
  x=>x.liveAssistant.voice.voiceId='Different Voice']){
  const changed=structuredClone(input);mutate(changed);assert.equal(assessSignupAssistantContentWithReceipt(changed).passed,false);
 }
});

for(const question of ['Which city or town is that in?','Could you spell the city for me?',
 'Could you give the postal code to help clarify the city?', 'Do you mean a ceiling fan or light fitting, or the ceiling itself?'])test('signup clarification yes never authorizes either text: '+question,async()=>{
 const f=fixture();await provisionNewSignupAutomaticNotifications(f.options);let sends=0;
 const context={businessId:7,businessName:f.signup.businessName,assistantId:f.live.id,phoneNumberId:f.signup.vapiPhoneNumberId,
  from:f.signup.twilioPhoneNumber,owner:f.signup.ownerPhone,eligible:true,automaticSignupEnrolled:true,signupAttemptId:f.signup.signupAttemptId,
  automaticSignupToolName:toolName(f.live.id,f.signup.twilioPhoneNumber)};
 const result=await executeAutomaticCallNotifications({prisma:f.db.db,authenticated:true,readContext:async()=>context,
  env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'},
  suppressionChecker:async()=>false,message:{timestamp:Date.now(),toolCallList:[{}],
   call:{id:'synthetic-clarification',assistantId:f.live.id,phoneNumberId:f.signup.vapiPhoneNumberId,customer:{number:'+19055550999'}},
   artifact:{messages:[{role:'bot',message:question},{role:'user',message:'Yes.'}]}},
  toolCall:{id:'clarification-send',name:context.automaticSignupToolName,parameters:{requestType:'message',name:'Fixture Caller',message:'Callback',pricingDiscussed:false}},
  captureRequest:async()=>{throw Error('must not capture');},fetchImpl:async()=>{sends++;throw Error('must not send');}});
 assert.equal(result.actionAttempted,false);assert.equal(result.complete,false);assert.equal(sends,0);
 assert.equal(result.needsClarification,true);assert.equal(result.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');
});


test('exact previous combined policy and its original model-output setting remain receipt-bound',()=>{
 const f=fixture();const {automaticExpectedConfig}=require('../server/newSignupAutomaticNotifications');
 const old=automaticExpectedConfig(f.config,f.live.id,f.signup.twilioPhoneNumber,{legacyCombined:true});
 const input={expectedConfig:f.config,liveAssistant:{...old,id:f.live.id},durableReceipt:{data:f.receipt},assistantId:f.live.id};
 assert.equal(assessSignupAssistantContentWithReceipt(input).passed,true);
 input.liveAssistant=structuredClone(input.liveAssistant);input.liveAssistant.model.messages[0].content+=' Unreviewed instruction.';
 assert.equal(assessSignupAssistantContentWithReceipt(input).passed,false);
});

test('call 441: ask only the electrical safety question, then listen on the affected inbound route', async () => {
  const { conciseDirectResponse } = require('../server/directSignupReceptionist');
  const f = fixture();
  f.receipt.result.receptionistVersion = DIRECT_VERSION;
  f.live.metadata.myaipaReceptionist = DIRECT_VERSION;
  await provisionNewSignupAutomaticNotifications({ ...f.options, direct: true });
  const gate = { status: 'active', businessId: 77, assistantSnapshot: f.live,
    assistantId: f.live.id, phoneNumberId: f.signup.vapiPhoneNumberId, phoneNumber: f.signup.twilioPhoneNumber };
  const call = { type: 'inboundPhoneCall', phoneNumberId: gate.phoneNumberId };
  const saved = { assistantId: gate.assistantId };
  const original = structuredClone(f.live);
  const normal = conciseDirectResponse(saved, { ...gate, businessId: 7 }, call).assistantOverrides;
  const override = conciseDirectResponse(saved, gate, call).assistantOverrides;
  const question = 'Is there an electrical safety concern right now?';
  const prompt = override.model.messages[0].content;
  assert.equal(prompt.split(question).length - 1, 1);
  assert.ok(prompt.includes('say only "' + question + '" End your turn immediately. No examples, lists or follow-up question.'));
  assert.ok(prompt.includes('Silence, doubt and mixed answers never clear safety.'));
  assert.ok(prompt.includes('After a safety denial go straight to applicable saved pricing'));
  assert.ok(prompt.includes('For current danger stop routine intake, pricing and submission.'));
  const expected = structuredClone(normal);
  expected.model.messages[0].content = normal.model.messages[0].content.replace(
    'ask once if still unknown: "' + question + '"',
    'if safety is still unknown, say only "' + question + '" End your turn immediately. No examples, lists or follow-up question. Ask once. After a clear no, do not recheck unless new information suggests danger.');
  assert.deepEqual(override, expected);
  const capped = conciseDirectResponse({ assistant: { ...f.live, maxDurationSeconds: 42 } }, gate, call);
  assert.deepEqual(capped.assistant.model, override.model);
  assert.equal(capped.assistant.maxDurationSeconds, 42);
  assert.deepEqual(f.live, original);
  assert.equal(conciseDirectResponse(saved, gate, { ...call, phoneNumberId: 'other' }), saved);
  assert.equal(conciseDirectResponse(saved, gate, { ...call, type: 'outboundPhoneCall' }), saved);
});

test('new direct assistants preserve tenant policies across saved calls, capped calls and setup retries',async()=>{
 const {eligibleGate,responseFor}=require('../server/controlledConversationPolicy');
 const {sanitizeTransientAssistant}=require('../server/trialUsagePolicy');
 const {refreshAutomaticConfirmationSnapshot}=require('../server/automaticConfirmationPrompt');
 const {confirmationConversationPolicy}=require('../server/confirmationConversationPolicy');
 const tenants=[
  {businessName:'North Power',businessType:'Electrical',serviceSummary:'Lighting and fan repairs',specializations:['Residential'],
   pricing:{includeVisitFee:true,repairVisitFee:'137.25',includeHourlyRate:false,repairHourlyRate:'989',includeAssessment:true}},
  {businessName:'South Water',businessType:'Plumbing',serviceSummary:'Water pipe repairs',
   pricing:{includeHourlyRate:true,repairHourlyRate:'92.5',includePartsExtra:true}},
  {businessName:'West Books',businessType:'Accounting',serviceSummary:'Payroll and bookkeeping'}
 ];
 for (const [i,tenant] of tenants.entries()) {
  const f=fixture(5+i);
  const config=buildExpectedSignupAssistantConfig({...f.signup,...tenant},{resourceName:'fixture-agent-'+i});
  f.live={...f.live,...config,metadata:{...f.live.metadata,myaipaReceptionist:DIRECT_VERSION}};
  f.receipt.result.receptionistVersion=DIRECT_VERSION;
  const options={...f.options,assistant:f.live,direct:true};
  await provisionNewSignupAutomaticNotifications(options);
  const {model,firstMessage}=f.live;
  assert.equal(model.provider,'openai');assert.equal(model.model,'gpt-4o');
  assert.equal(firstMessage,config.firstMessage);assert.ok(firstMessage.includes(tenant.businessName));
  const prompt=model.messages[0].content;
  {
    const {conciseDirectResponse}=require('../server/directSignupReceptionist');
    const gate={status:'active',assistantSnapshot:f.live,assistantId:f.live.id,phoneNumberId:'phone',phoneNumber:f.signup.twilioPhoneNumber};
    const inbound={type:'inboundPhoneCall',phoneNumberId:'phone'};
    const saved={assistantId:f.live.id};
    const patch=conciseDirectResponse(saved,gate,inbound).assistantOverrides;
    assert.match(patch.model.messages[0].content,/Acknowledge the specific job once/);
    assert.match(patch.model.messages[0].content,/End the recap with a period/);
    assert.ok(patch.model.messages[0].content.includes(tenant.serviceSummary));
    assert.deepEqual(patch.model.tools,model.tools);
    assert.equal(patch.startSpeakingPlan.waitSeconds,0.25);
    assert.deepEqual(patch.startSpeakingPlan.smartEndpointingPlan,f.live.startSpeakingPlan.smartEndpointingPlan);
    assert.equal(f.live.startSpeakingPlan.waitSeconds,0.4);
    assert.equal(conciseDirectResponse(saved,gate,{...inbound,phoneNumberId:'other'}),saved);
    const capped=conciseDirectResponse({assistant:{...f.live,maxDurationSeconds:42}},gate,inbound);
    assert.equal(capped.assistant.maxDurationSeconds,42);
    assert.deepEqual(capped.assistant.model,patch.model);
    if(i===0) {
      const {MONDAY,CALLBACK_TIME}=require('../server/automaticCallbackConfirmation');
      const {SUNDAY_PERMISSION}=require('../server/voicePhrasesV12');
      const snapshot=structuredClone(f.live);
      const tool=snapshot.model.tools[0].function;
      const nextName=toolName(MONDAY.assistantId,gate.phoneNumber);
      snapshot.model.messages[0].content=prompt.replaceAll(tool.name,nextName);
      tool.name=nextName;
      snapshot.id=MONDAY.assistantId;
      const active={...gate,...MONDAY,assistantSnapshot:snapshot};
      const call={...inbound,phoneNumberId:MONDAY.phoneNumberId,customer:{number:'+19055550102'}};
      const response={assistantId:MONDAY.assistantId};
      const pilot=conciseDirectResponse(response,active,call).assistantOverrides.model;
      const text=pilot.messages[0].content;
      assert.ok(text.indexOf(CALLBACK_TIME)>text.indexOf('When would you ideally like the work to begin?'));
      assert.ok(text.indexOf(SUNDAY_PERMISSION)>text.indexOf(CALLBACK_TIME));
      assert.match(text,/Move on immediately/);
      assert.match(text,/update only that field/);
      assert.match(text,/Never reuse pricing, callback or recap assent/);
      assert.doesNotMatch(text,/Use the exact safety and callback questions/);
      assert.match(text,/137\.25 dollars/);
      assert.match(text,/downed, arcing, or sparking wire/);
      assert.match(text,/objects to recording/);
      assert.doesNotMatch(text,/full caller number|including this call's full number|read its digits/i);
      assert.equal(pilot.tools[0].function.parameters.properties.rawPhoneNumber,undefined);
      assert.ok(tool.parameters.properties.rawPhoneNumber);
      for (const [route,request] of [[active,{...call,customer:{}}],[{...active,businessId:79},call]]) {
        assert.ok(!conciseDirectResponse(response,route,request).assistantOverrides.model.messages[0].content.includes(SUNDAY_PERMISSION));
      }
    }
  }
  assert.ok(prompt.includes(tenant.serviceSummary));assert.ok(prompt.includes(confirmationConversationPolicy('automatic')));
  assert.doesNotMatch(prompt,/Monday Electrical|7242_4290b698|MYAIPA CONTROLLED|standalone permission question|989 dollars/);
  assert.match(prompt,/Never ask again after yes/);assert.match(prompt,/A pricing yes advances to name/);
  assert.equal(model.tools.length,1);
  assert.equal(model.tools[0].function.name,toolName(f.live.id,f.signup.twilioPhoneNumber));
  assert.deepEqual(model.tools[0].messages,[{type:'request-start',content:'',blocking:false}]);
  if(i===0) {
   assert.match(prompt,/137\.25 dollars/);assert.doesNotMatch(prompt,/92\.5 dollars/);
   assert.match(prompt,/A plain no here clears danger and keeps the job/);
   assert.match(prompt,/Is there an electrical safety concern right now/);
   assert.match(prompt,/downed, arcing, or sparking wire/);
  } else if(i===1) {
   assert.match(prompt,/92\.5 dollars per hour/);assert.doesNotMatch(prompt,/137\.25 dollars|Is there an electrical safety concern/);
  } else assert.doesNotMatch(prompt,/electrical safety|Safety and priority gate|137\.25 dollars|92\.5 dollars/);
  const gate={assistantId:f.live.id,assistantSnapshot:sanitizeTransientAssistant(f.live)};
  assert.equal(eligibleGate(gate,{CONTROLLED_VOICE_ENABLED:'true'}),false);
  for (const response of [{assistantId:gate.assistantId},{assistant:refreshAutomaticConfirmationSnapshot(gate.assistantSnapshot)}]) {
   assert.equal(responseFor({response,gate}),response);
   if(response.assistant) assert.deepEqual(response.assistant.model,model);
  }
  const input={expectedConfig:config,liveAssistant:f.live,durableReceipt:f.receipt,assistantId:f.live.id};
  assert.equal(assessSignupAssistantContentWithReceipt(input).passed,true);
  const swapped=structuredClone(f.live);
  swapped.model.tools[0].function.name=toolName('another-assistant',f.signup.twilioPhoneNumber);
  assert.equal(assessSignupAssistantContentWithReceipt({...input,liveAssistant:swapped}).passed,false);
  const legacy=require('../server/newSignupAutomaticNotifications').automaticExpectedConfig(config,f.live.id,f.signup.twilioPhoneNumber);
  assert.equal(assessSignupAssistantContentWithReceipt({...input,liveAssistant:legacy}).passed,false);
  assert.equal((await provisionNewSignupAutomaticNotifications({...options,assistant:f.live})).reused,true);
 }
});

test('the server receipt selects direct mode only for its exact assistant and phone',async()=>{
 const f=fixture();
 const input={prisma:f.db.db,signup:{...f.signup,receptionistVersion:DIRECT_VERSION},assistantId:f.live.id,aiNumber:f.signup.twilioPhoneNumber};
 assert.equal((await newSignupAutomaticEnrollment(input)).receptionistVersion,undefined);
 f.receipt.result.receptionistVersion=DIRECT_VERSION;
 assert.equal((await newSignupAutomaticEnrollment(input)).receptionistVersion,DIRECT_VERSION);
 for(const wrong of [{assistantId:'other'},{aiNumber:'+19055550888'}]) assert.equal(await newSignupAutomaticEnrollment({...input,...wrong}),null);
 await assert.rejects(provisionNewSignupAutomaticNotifications({...f.options,direct:true}),/RECEIPT_MISMATCH/);
 f.live.metadata.myaipaReceptionist=DIRECT_VERSION;
 await assert.rejects(provisionNewSignupAutomaticNotifications(f.options),/RECEIPT_MISMATCH/);
});

test('442 uses the controller only on the verified inbound binding, with the saved pricing and receipt',async()=>{
  const {SAFETY_ROUTE, responseFor}=require('../server/controlledConversationPolicy');
  const {assertControlledResponse}=require('./helpers/controlled-response-contract');
  const f=fixture();
  const {businessId,assistantId,phoneNumberId}=SAFETY_ROUTE;
  Object.assign(f.signup,{businessId,vapiAssistantId:assistantId,vapiPhoneNumberId:phoneNumberId,
    pricing:{includeVisitFee:true,repairVisitFee:'800',includeHourlyRate:true,repairHourlyRate:'80',
      includePartsExtra:true,includeAssessment:true,installationFreeEstimate:true}});
  f.db.db.business.findUnique=async()=>({id:businessId,name:f.signup.businessName,settings:{ownerPhone:f.signup.ownerPhone}});
  Object.assign(f.receipt.result,{assistantId,receptionistVersion:DIRECT_VERSION});
  f.live={...buildExpectedSignupAssistantConfig(f.signup,{resourceName:'fixture-agent'}),id:assistantId,
    metadata:{myaipaReceptionist:DIRECT_VERSION,myaipaSignupNotifications:MARKER}};
  await provisionNewSignupAutomaticNotifications({...f.options,assistant:f.live,direct:true});
  const snapshot=structuredClone(f.live);
  const gate={...SAFETY_ROUTE,status:'active',assistantSnapshot:f.live,phoneNumber:f.signup.twilioPhoneNumber,
    subscriptionId:f.signup.subscriptionId,signupAttemptId:f.signup.signupAttemptId};
  const call={id:'synthetic-inbound-442',type:'inboundPhoneCall',phoneNumberId,customer:{number:'+19055550102'}};
  const response={assistantId};
  const options={gate,response,authenticatedCall:call,webhookUrl:f.options.webhookUrl,webhookSecret:f.options.webhookSecret};
  const saved=responseFor(options);
  assertControlledResponse(saved);
  assert.equal(saved.assistantOverrides.startSpeakingPlan.waitSeconds,0.25);
  assert.equal(saved.assistantOverrides.model.url,'https://fixture.invalid/api/integrations/vapi/controlled/v1');
  assert.ok(saved.assistantOverrides.serverMessages.includes('transcript'));
  const capped=responseFor({...options,response:{assistant:{...snapshot,maxDurationSeconds:42}}});
  assertControlledResponse(capped);
  assert.equal(capped.assistantOverrides.maxDurationSeconds,42);
  assert.deepEqual(capped.assistantOverrides.model,saved.assistantOverrides.model);
  assert.deepEqual(f.live,snapshot);
  for (const patch of [{authenticatedCall:null},{env:{CONTROLLED_VOICE_ENABLED:'false'}},
    {gate:{...gate,businessId:7}},{gate:{...gate,status:'paused'}},
    {gate:{...gate,assistantSnapshot:{...snapshot,model:{...snapshot.model,messages:[]}}}},
    ...[{type:'outboundPhoneCall'},{assistantId:'other'},{phoneNumberId:'other'},{customer:{}}]
      .map(fields=>({authenticatedCall:{...call,...fields}}))]) {
    assert.equal(responseFor({...options,...patch}),response);
  }
  const read=createAutomaticNotificationContextReader({prisma:f.db.db,readGate:async()=>gate,
    listSignups:()=>[f.signup],resolveBusinessId:async()=>businessId,includeControlled:true});
  const ctx=await read({...call,assistantId});
  assert.equal(ctx.controlledVoiceEligible,true);
  assert.equal(ctx.controlledPolicy.directSafety,true);
  assert.equal(ctx.controlledPolicy.pricing.repairVisitFee,'800');
  assert.equal(ctx.controlledPolicy.pricing.repairHourlyRate,'80');
  assert.equal((await read({...call,assistantId,type:'outboundPhoneCall'})).controlledVoiceEligible,undefined);
  f.receipt.status='running';
  assert.equal((await read({...call,assistantId})).controlledVoiceEligible,undefined);
});
