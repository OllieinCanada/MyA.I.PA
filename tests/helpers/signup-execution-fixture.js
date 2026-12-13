'use strict';
const crypto=require('node:crypto');
const {normalizeSignupProvisioningPayload}=require('../../server/signupProvisioning');
const {contextStoreKey}=require('../../server/signupProvisioningContext');
const {createExecutionEvidence,ROUTES}=require('../../server/signupExecutionEvidence');
function fixture(){
 const secret='SYNTHETIC_EXECUTION_SIGNING_SECRET',connection='SYNTHETIC_EXECUTION_CONNECTION_SECRET';
 const payload=normalizeSignupProvisioningPayload({business:{name:'SYNTHETIC PRIVATE BUSINESS'},owner:{email:'synthetic@example.test',phone:'+19055550123'}},{signingSecret:secret});
 const attemptId='signup_'+'d'.repeat(32),proof=payload.provisioning,stored=new Map();
 stored.set(contextStoreKey(proof.idempotencyKey),{payload,contextHash:proof.contextHash,signupEventKey:attemptId});
 const prisma={runtimeStore:{
  create:async({data})=>{stored.set(data.key,structuredClone(data.data));return data;},
  findUnique:async({where})=>stored.has(where.key)?{data:stored.get(where.key)}:null,
  findMany:async({where})=>[...stored].filter(([key,data])=>key.startsWith(where.key.startsWith)&&where.AND.every(c=>data[c.data.path[0]]===c.data.equals)).map(([key,data])=>({key,data})),
 },$transaction(){throw Error('Diagnostic must never lock or claim');}};
 const evidence=createExecutionEvidence({enabled:()=>true,getSecret:()=>secret,getPrisma:()=>prisma,maxPending:200});
 const observation=evidence.issue(attemptId,proof),headers={'x-myaipa-integration-key':connection,'x-provisioning-token':proof.authorizationToken,
  'x-myaipa-observation-id':observation.id,'x-myaipa-observation-time':observation.issuedAt,'x-myaipa-observation-token':observation.token};
 const query={idempotencyKey:proof.idempotencyKey,contextHash:proof.contextHash,areaCode:proof.preferredAreaCode,region:proof.preferredRegion,
  voiceUrl:'https://example.invalid/SYNTHETIC_WEBHOOK_SECRET',voiceMethod:'POST'};
 const req={method:'POST',path:ROUTES.purchase,headers,query,body:{}};
 const deps={evidence,prisma,connectionValid:r=>r.headers['x-myaipa-integration-key']===connection,getSigningSecret:()=>secret,
  parseAuthorization:r=>({idempotencyKey:r.query.idempotencyKey,contextHash:r.query.contextHash,authorizationToken:r.headers['x-provisioning-token']})};
 const context=stage=>evidence.context({attemptId,proof,observation,stage,traceId:crypto.randomUUID(),privateValues:[secret,connection,payload.business.name,payload.owner.email,payload.owner.phone]});
 return{...deps,deps,attemptId,payload,proof,observation,headers,query,req,stored,context};
}
async function examples(){
 const f=fixture(),{buildInputComparison,withAuthentication}=require('../../server/signupInputComparison');
 const compare=req=>withAuthentication(withAuthentication(buildInputComparison(req,{context:f.payload}),'connectionKey','accepted'),'authorizationToken','accepted');
 const ctx=f.context('purchase'),comparison=compare(f.req);
 f.evidence.recordInputs(ctx,comparison,{point:'make_prepared'});
 f.evidence.recordInputs(ctx,comparison);
 const request={PhoneNumber:'+12895550123',FriendlyName:'SYNTHETIC PRIVATE BUSINESS',VoiceUrl:f.query.voiceUrl,VoiceMethod:'POST'};
 const response=await f.evidence.run(ctx,()=>f.evidence.observedFetch('https://api.twilio.com/2010-04-01/Accounts/ACsynthetic/IncomingPhoneNumbers.json',
  {method:'POST',body:new URLSearchParams(request).toString()},async()=>new Response(JSON.stringify({phone_number:request.PhoneNumber,voice_method:'POST'}),{status:201})));
 f.evidence.responseBody(response,await response.json());
 const assistantCtx=f.context('assistant-create'),assistantReq={...f.req,path:ROUTES['assistant-create'],query:{idempotencyKey:f.proof.idempotencyKey,contextHash:f.proof.contextHash,assignedPhone:'+12895550123'}};
 f.evidence.recordInputs(assistantCtx,compare(assistantReq),{point:'make_prepared'});f.evidence.recordInputs(assistantCtx,compare(assistantReq));
 const assistant=await f.evidence.run(assistantCtx,()=>f.evidence.observedFetch('https://api.vapi.ai/assistant',{method:'POST',body:JSON.stringify({name:'SYNTHETIC PRIVATE BUSINESS',firstMessage:'PRIVATE PROMPT'})},async()=>new Response(JSON.stringify({id:crypto.randomUUID()}),{status:201})));
 f.evidence.responseBody(assistant,await assistant.json());
 // A sealed example of the real-world organization-conflict response shape.
 const importCtx=f.context('assistant-import'),importPayload={twilioPhoneNumber:'+12895550123',twilioAccountSid:'AC'+'a'.repeat(32),twilioAuthToken:'b'.repeat(32),assistantId:crypto.randomUUID(),name:'Synthetic phone',smsEnabled:false};
 const importReq={...f.req,path:ROUTES['assistant-import'],query:{idempotencyKey:f.proof.idempotencyKey,contextHash:f.proof.contextHash,twilioPhoneNumber:importPayload.twilioPhoneNumber,assistantId:importPayload.assistantId}};
 f.evidence.bindRequest(importReq,{attemptId:f.attemptId,payload:f.payload,traceId:importCtx.traceId,comparison:compare(importReq)});
 const refused=await f.evidence.run(importCtx,()=>f.evidence.observedFetch('https://api.vapi.ai/phone-number/import/twilio',{method:'POST',body:JSON.stringify(importPayload)},async()=>new Response(JSON.stringify({message:'Phone number +12895550123 already in use by another org.'}),{status:400})));
 f.evidence.responseBody(refused,await refused.json());
 f.evidence.recordFailure(importReq,{providerCode:'VAPI_TWILIO_IMPORT_FAILED',providerStatus:400,providerDetail:'Phone number +12895550123 already in use by another org.'});
 // A separate synthetic missing-field example. It never dispatches a provider.
 const missingReq={...f.req,path:ROUTES['assistant-import'],query:{idempotencyKey:f.proof.idempotencyKey,contextHash:f.proof.contextHash,twilioPhoneNumber:'+12895550123'}};
 f.evidence.recordInputs(f.context('assistant-import'),compare(missingReq),{point:'make_error',error:{code:'PROVISIONING_REQUIRED_INPUT_INVALID',message:'Required input assistantId is missing. No provider request was made by this synthetic example.'}});
 await f.evidence.flush();return{syntheticOnly:true,liveConnected:false,...await f.evidence.read(f.attemptId,f.proof.idempotencyKey)};
}
module.exports={fixture,examples};
