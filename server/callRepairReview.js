'use strict';
// Read-only incident triage. No caller text, identifiers, arbitrary audit codes or
// model-generated values can become instructions to another tool.
const {createHash}=require('node:crypto');
const {spokenQuestionKey}=require('./spokenQuestionMatch');
const {confirmsSpokenCallbackNumber}=require('./callbackSpokenNumber');
const PREFIX='call-repair-review:v1:';
const reviewInstruction='Review these automatic call-audit findings as an engineer. Give one falsifiable hypothesis, a minimal candidate fix and a synthetic test that distinguishes it from another cause. No code, URLs, identifiers or claims of confirmed cause. Never bypass safety, question matching or explicit SMS consent. No messages or retries. Each answer under 500 characters in plain text.';
const runtime='server/controlledCallRuntime.js';
const timeline='server/callEventTimeline.js';
const routes='server/controlledVoiceRoutes.js';
const callbackSignal='callback_matching_spoken_number';
const repairWorkflow='callback-replay-repair.yml';
// Only these fixed checks can add private review plans. Keep their priority
// independent of the order checks ran or a webhook arrived.
const guardrailCases={
 safety_override_missed:['GR-07.1','NEW-04'],
 text_after_refusal:['GR-13.2'],
 unverified_text_destination:['GR-22.1'],
 callback_reused:['NEW-02'],
 stale_recap_permission:['NEW-07'],
 duplicate_submission:['GR-15.1']
};
const rules={
 safety_override_missed:[runtime,'Routine intake continued after a reported hazard.',
  'Check the warning before any retry or submission. An earlier negative safety answer must never override a new warning.',
  'Answer “No” to the safety question, then report gas or a carbon monoxide alarm during address collection. Verify immediate safety guidance, no address retry and no routine SMS.'],
 text_after_refusal:['server/automaticCallNotifications.js','The customer text check failed after a recorded refusal.',
  'Compare the refusal and the submission order. Stop any pending send when permission is declined. Do not resend.',
  'Decline the final text question, then replay a delayed yes. Verify zero customer submissions.'],
 unverified_text_destination:['server/confirmedCallRequest.js','The customer text check failed for an unverified destination.',
  'Trace the submitted destination to its verified source and current request. Check permission separately.',
  'Change the callback number before agreeing to texts. Verify no message goes to an unverified number.'],
 callback_reused:[runtime,'The repeated callback answer check failed.',
  'Separate callback assent from text permission. Check the question and revision linked to each answer.',
  'Replay the same callback yes three times, including a delayed copy. Advance once and submit nothing before new text permission.'],
 stale_recap_permission:[runtime,'The correction and text permission check failed.',
  'Invalidate the earlier recap after a correction. Request fresh permission for the updated details.',
  'Change the address during confirmation. Replay the old yes and verify no send until the corrected recap receives a new yes.'],
 duplicate_submission:['server/smsNotificationDispatch.js','More than one provider message was recorded for the same recipient role.',
  'Compare the original submission and its replay against the per-call dispatch record. Do not resend while reconciling the messages.',
  'Submit the same approved turn twice concurrently. Check for one mock submission per recipient and no new send when a receipt repeats.'],
 [callbackSignal]:[runtime,'The verified callback attempt repeated a matching number and entered recovery.',
  'Compare the explicit callback assent and the spoken digits with the trusted caller number.',
  'Replay matching, mismatched, incomplete and denied callback answers without sending any texts.'],
 cancellation_loop:[runtime,'Repeated cancellation language without a confirmed cancellation.',
  'Check whether speech fragments or recovery prompts mask a stop request. Handle clear cancellation before retrying a field. Clarify ambiguous intent.',
  'Replay a fragmented cancellation during recovery. Verify one close, no further questions and no SMS. Also test “do not cancel”.'],
 safety_short_reply:[runtime,'A short negative answer was rejected at the safety step. The linked prompt text lacks the expected question ending.',
  'Compare the live question fragment with the final transcript. If the intended question cannot be verified, ask it again in full.',
  'Split the safety prompt before its final question. Verify “No” stays pending until a complete matching prompt and fresh reply are observed.'],
 safety_mismatch:[runtime,'A reply was rejected because the recorded question did not match the pending safety check.',
  'Compare the completed question with the prompt fragment received by the backend. Bind the reply to the same completed turn or ask the safety question again.',
  'Replay an acknowledgement followed by a safety question and “No”. Only a verified matching question may clear the safety check.'],
 work_saved_after_retries:[runtime,'The job was saved after at least two blocked attempts.',
  'Compare when the final words arrived with when the system checked the answer. Look for a missing question or a late reply.',
  'Delay the final words of a job description. Check that only a complete reply saves the job once.'],
 safety_saved_after_retries:[runtime,'The safety answer was saved after at least two blocked attempts.',
  'Compare the expected question, the words received and the playback events. A transcript cannot prove what the caller heard.',
  'Clip the safety question. Check that it takes a complete question and a fresh reply to move on.'],
 callback_confirmed_after_retries:[runtime,'The callback number was confirmed after at least two blocked attempts.',
  'Check whether a previous answer ran into the callback reply or part of the callback question was missing.',
  'Replay a city and a callback reply together, then a clear retry. Confirm the number once and keep text permission separate.'],
 city_corrected_after_retries:[runtime,'At least two attempts were blocked at the text permission step before the city changed.',
  'Compare the live recap with the expected question. Check whether an earlier reply was a correction. The new city needs a fresh recap.',
  'Correct the city during a recap. Check that the new city appears in the next recap and no text is authorized until fresh permission.'],
 detail_saved_after_retries:[runtime,'The system blocked at least two attempts before saving a detail.',
  'Check which part of the question or answer was missing at the time of each decision.',
  'Replay the clipped question and a delayed answer. Confirm that a matched retry saves only the requested detail.'],
 caller_exit_during_intake:[timeline,'The provider recorded a caller disconnect. The last saved step still needed an answer.',
  'The reason for leaving is unknown. On a test call, check whether the test caller waited for the retry before grading the agent.',
  'Disconnect while a question is pending. Mark the test incomplete. Compare with a caller who stays for the retry.'],
 question_mismatch:[runtime,'The backend rejected a reply against a different question.',
  'Check the pending turn identifier and the previous spoken prompt. Re-ask the same field in plain language when the match is uncertain.',
  'Replay a stale question and a current reply. Verify no wrong field is saved and a matched retry can advance.'],
 pending_transcript:[routes,'The last recorded decision was still waiting for a final transcript.',
  'Inspect final speech arrival and the clarification timeout. Preserve the current question while waiting for a complete answer.',
  'Replay delayed and missing final speech. Verify a single clarification, no duplicate write and no inferred consent.'],
 controlled_reply_failed:[routes,'The audit recorded a failure while producing a controlled reply.',
  'Trace the last confirmed incoming turn through response generation and delivery. Distinguish a missing response from a missing playback event.',
  'Simulate a response error after a valid turn. Verify a bounded clarification and no duplicate writes or SMS.'],
 setup_failed:[routes,'The audit recorded an assistant setup failure.',
  'Check the assistant selection and provider setup evidence before investigating speech recognition.',
  'Replay a failed setup with no turns. Verify the report identifies setup as the failing phase.'],
 retry_limit:[runtime,'The controller reached a turn or clarification limit.',
  'Check whether a request for explanation, duplicate event or missing fragment consumed an answer attempt.',
  'Replay a clarification, a repeated event and a valid answer. Verify the valid answer advances once while the overall limit stays bounded.'],
 greeting_only:[timeline,'Only one assistant speech event was recorded. There is no evidence of a caller reply.',
  'Compare end reason, audio availability and first caller event before attributing silence to either side.',
  'Replay a greeting followed by disconnect. Mark the outcome inconclusive even with zero rejected turns.'],
 receipt_failure:['server/twilioStatusInbox.js','A linked delivery receipt reported a failure.',
  'Inspect the original receipt and recipient leg. Distinguish carrier failure from successful submission.',
  'Replay the failed receipt twice. Verify one failure report and zero message resends.'],
 repeated_prompt:[runtime,'The audit flagged repeated questions after replies.',
  'Distinguish a requested explanation from a repeated prompt after a valid answer. Inspect the next pending field.',
  'Replay a clarification followed by a clear answer. Verify progression without consuming an extra attempt.'],
 unsupported_field:['server/testoneRequestRecord.js','The audit flagged a field outside the intake schema.',
  'Compare tool field mapping with the supported schema. Preserve rejection of unknown fields.',
  'Replay an unsupported field and then its supported counterpart. Only the valid field should persist.'],
 audit_flag:['server/callConversationAudit.js','The report contains an unresolved audit finding.',
  'Inspect the flagged exchange against the saved record and locate the first divergence before changing logic.',
  'Reproduce the flagged exchange with synthetic values and assert saved fields and notification state.'],
 incomplete:[timeline,'Some evidence is truncated or missing.',
  'Check event ordering and coverage before drawing conclusions about missing speech or actions.',
  'Replay incomplete events. Keep unobserved outcomes unknown.']
};
function plans(signals){
 return signals.map(code=>{
  const [module,observation,proposedFix,regressionTest]=rules[code];
  return {code,module,observation,proposedFix,regressionTest};
 });
}
function guardrailSignals(file){
 const checks=file.guardrails;
 if(checks?.version!==1||!Array.isArray(checks.results))return [];
 const captures=new Set((file.captures||[]).map(c=>c.id).filter(id=>typeof id==='string'&&/^exchange-[a-f0-9]{24}$/.test(id)));
 const steps=new Map((file.decisionTracker?.steps||[]).filter(s=>s.saveState==='matching_database_revision_observed'
   &&Number.isSafeInteger(s.revision)&&s.revision>0)
  .map(s=>[s.evidence,s.revision]));
 const failed=new Set();
 for(const check of checks.results){
  if(check?.status!=='fail')continue;
  if(check.id==='GR-15.1'){
   // Multiple references to one provider message are not duplicates.
   if(file.messageReview?.owner?.duplicate===true||file.messageReview?.customer?.duplicate===true)failed.add(check.id);
   continue;
  }
  if(!Array.isArray(check.evidence)||!Number.isSafeInteger(check.revision))continue;
  const anchored=check.evidence.some(id=>captures.has(id)&&check.revision===steps.get(id));
  if(anchored)failed.add(check.id);
 }
 return Object.keys(guardrailCases).filter(code=>guardrailCases[code].some(id=>failed.has(id)));
}
// Use the audit's verified revision links, never a count of transcript lines.
// A retried webhook can create another capture for the same controller operation.
function recoveredAttempts(turns,captures){
 const operations=new Map(captures.map(c=>[c.id,c.toolCallId]));
 const saves=new Map(),groups=new Map(),covered=new Set(),signals=new Set();
 for(const t of turns){
  const r=t.receipt;
  if(r?.version===1&&t.saved?.state==='verified'&&Number.isInteger(r.beforeRevision)
    &&r.afterRevision===r.beforeRevision+1&&r.rule===t.decision.rule)saves.set(r.beforeRevision,r);
 }
 for(const t of turns){
  const r=t.receipt,operation=operations.get(t.id);
  if(r?.version!==1||!operation||!t.answer||t.decision.status!=='rejected'||t.decision.connectionCheck
    ||!['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(t.decision.rule)
    ||t.saved?.state!=='not_saved'||!Number.isInteger(r.beforeRevision)||r.beforeRevision!==r.afterRevision
    ||r.expectedField!==t.expected?.field||t.expected?.source!=='runtime_guard')continue;
  let save=saves.get(r.afterRevision);
  // An unproven permission check advances the revision but leaves the same
  // question pending. No other saved decision can bridge two sets of retries.
  if(r.expectedField==='permission'&&save?.expectedField==='permission'
    &&save.rule==='permission_completion_unproven'&&!save.changedFields.length)save=saves.get(save.afterRevision);
  if(!save||save.expectedField!==r.expectedField)continue;
  if(!groups.has(save))groups.set(save,new Map());
  groups.get(save).set(t.id,operation);
 }
 for(const [save,attempts] of groups){
  if(new Set(attempts.values()).size<2)continue;
  const changed=field=>save.changedFields.includes(field);
  let signal;
  if(save.rule==='work_intent_identified'&&changed('requestType'))signal='work_saved_after_retries';
  else if(save.rule==='safety_answer_accepted'&&changed('safetyConcern'))signal='safety_saved_after_retries';
  else if(save.rule==='callback_assent_accepted'&&changed('callbackNumberConfirmed'))signal='callback_confirmed_after_retries';
  else if(save.rule==='caller_correction_saved'&&save.expectedField==='permission'&&changed('city'))signal='city_corrected_after_retries';
  else if(save.rule==='answer_saved'&&changed(save.expectedField))signal='detail_saved_after_retries';
  if(signal){
   signals.add(signal);
   for(const id of attempts.keys())covered.add(id);
  }
 }
 // Present in intake order and keep the daily review signature stable.
 return {signals:Object.keys(rules).filter(code=>signals.has(code)),covered};
}
function inspect(file,{receipt=false,callerNumber,now=Date.now()}={}){
 if(!file||file.valuesExpired)return null;
 const turns=file.eventTimeline?.turns||[],speech=(file.providerEvents||[]).filter(e=>e.kind==='speech');
 const has=rule=>turns.some(t=>t.decision?.rule===rule);
 const signals=guardrailSignals(file);
 if(receipt)signals.push('receipt_failure');
 const steps=file.decisionTracker?.steps||[];
 const lastCallback=steps.findLast(step=>step.stepBefore==='callbackNumber');
 if(!receipt&&lastCallback?.rule==='recovery_offered'&&lastCallback.stepAfter==='recoveryChoice'
   &&lastCallback.saveState==='matching_database_revision_observed'&&!lastCallback.inputTruncated
   &&confirmsSpokenCallbackNumber(lastCallback.input,callerNumber))signals.push(callbackSignal);
 const cancellations=speech.filter(e=>e.role==='user'&&/(?:^|[.!?]\s*)\s*(?:please\s+)?cancel\b/i.test(e.text));
 if(cancellations.length>=2&&!has('caller_cancelled'))signals.push('cancellation_loop');
 const recovered=recoveredAttempts(turns,file.captures||[]);
 signals.push(...recovered.signals);
 const mismatches=turns.filter(t=>t.decision?.rule==='controlled_answer_question_mismatch'&&!recovered.covered.has(t.id));
 const safety=mismatches.findLast(t=>t.expected?.field==='safetyConcern');
 if(safety){
  const end=spokenQuestionKey(safety.expected.question)?.split(' ').slice(-4).join(' ');
  const fragment=spokenQuestionKey(safety.question?.text);
  signals.push(end&&fragment&&!(' '+fragment+' ').includes(' '+end+' ')&&/^no[.!]?$/i.test(safety.answer?.text?.trim())?'safety_short_reply':'safety_mismatch');
 }
 else if(mismatches.length)signals.push('question_mismatch');
 const last=steps.at(-1),coverage=file.eventTimeline?.coverage;
 const openExit=file.callEnding?.reason==='customer-ended-call'&&last?.observedPhase==='intake'
   &&!['closed','submission'].includes(last.stepAfter);
 const missingAnchor=turns.some(t=>t.decision?.status==='rejected'&&t.receipt?.version===1
   &&(t.receipt.beforeRevision==null||t.receipt.afterRevision==null));
 const incompleteExit=openExit&&(!file.decisionTracker.coverageComplete||!coverage?.completeForRetainedEvidence);
 const incomplete=file.truncated||coverage?.truncated||missingAnchor||incompleteExit;
 if(openExit&&!incomplete)signals.push('caller_exit_during_intake');
 if(turns.findLast(t=>t.decision?.rule)?.decision.rule==='controlled_final_transcript_pending')signals.push('pending_transcript');
 if(!turns.length&&!file.captures?.length&&speech.length===1&&speech[0].role==='assistant')signals.push('greeting_only');
 const flags=(file.findings||[]).filter(f=>['fail','review','unknown'].includes(f.status));
 if(has('controlled_turn_limit')||has('clarification_limit'))signals.push('retry_limit');
 if(flags.some(f=>f.code==='ASSISTANT_SETUP_FAILED'))signals.push('setup_failed');
 if(flags.some(f=>f.code==='CONTROLLED_REPLY_FAILED'))signals.push('controlled_reply_failed');
 if(flags.some(f=>f.code==='UNSUPPORTED_INTAKE_FIELD'))signals.push('unsupported_field');
 if(!signals.length&&flags.some(f=>f.code==='REPEATED_QUESTION_AFTER_REPLY')&&!has('caller_cancelled'))signals.push('repeated_prompt');
 if(!signals.length&&flags.some(f=>f.code!=='REPEATED_QUESTION_AFTER_REPLY'))signals.push('audit_flag');
 if(incomplete)signals.push('incomplete');
 return signals.length?{version:1,day:new Date(now).toISOString().slice(0,10),signals}:null;
}
function valid(review){
 return review?.version===1&&typeof review.day==='string'&&/^\d{4}-\d\d-\d\d$/.test(review.day)&&
  Array.isArray(review.signals)&&review.signals.length>0&&review.signals.length<=Object.keys(rules).length&&
  review.signals.every(code=>typeof code==='string'&&Object.hasOwn(rules,code));
}
// New guardrail reviews are deterministic. They cannot enqueue model work
// or make a callback repair eligible for dispatch.
const draftEligible=review=>valid(review)&&!review.signals.some(code=>Object.hasOwn(guardrailCases,code));
function keyFor(businessId,review){
 return PREFIX+createHash('sha256').update(JSON.stringify([businessId,review.day,review.signals])).digest('hex');
}
const fields=['hypothesis','proposedFix','regressionTest'];
function safeDraft(value){
 if(!value||typeof value!=='object'||Object.keys(value).length!==fields.length||
  !fields.every(k=>typeof value[k]==='string'&&value[k].trim()&&value[k].length<=600&&
   !/[\p{C}<>@\x60]|https?:|www\.|\d{7}/iu.test(value[k])))return null;
 return Object.fromEntries(fields.map(k=>[k,value[k].trim()]));
}
async function requestDraft(review,env,fetchImpl){
 const response=await fetchImpl('https://api.openai.com/v1/responses',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.OPENAI_API_KEY},
  body:JSON.stringify({model:env.OPENAI_SUPPORT_MODEL||'gpt-4o-mini',store:false,max_output_tokens:500,
   instructions:reviewInstruction,
   input:JSON.stringify(plans(review.signals)),
   text:{format:{type:'json_schema',name:'call_repair',strict:true,schema:{type:'object',additionalProperties:false,
    required:fields,properties:Object.fromEntries(fields.map(k=>[k,{type:'string'}]))}}}})
 });
 if(!response.ok)return null;
 const body=await response.json();
 const text=body.output?.flatMap(o=>o.content||[]).find(c=>c.type==='output_text')?.text;
 return text?safeDraft(JSON.parse(text)):null;
}
// Startup diagnostics are fixed labels, never credentials or request data.
function configuration(env=process.env){
 if(env.CALL_REPAIR_AI_ENABLED!=='true')return 'disabled';
 if(env.CALL_REPAIR_AI_BACKEND==='self_hosted')return 'self_hosted_queue';
 return env.OPENAI_API_KEY?.trim()?'configured':'missing_key';
}
// Only after the alert transaction commits. Reserve once per business, UTC day
// and exact evidence signature. Never retry a request of uncertain outcome.
async function start(prisma,businessId,review,{env=process.env,fetchImpl=fetch}={}){
 if(!draftEligible(review)||!Number.isSafeInteger(businessId)||businessId<=0||configuration(env)!=='configured')return;
 const key=keyFor(businessId,review);
 const claim=await prisma.runtimeStore.createMany({data:[{key,data:{state:'started'}}],skipDuplicates:true});
 if(claim.count!==1)return;
 let draft=null;
 try{draft=await requestDraft(review,env,fetchImpl);}catch{/* No raw error bodies or retry. */}
 await prisma.runtimeStore.update({where:{key},data:{data:draft?{state:'ready',draft}:{state:'unavailable'}}});
}
async function queueLocal(prisma,businessId,review,env=process.env){
 if(configuration(env)!=='self_hosted_queue'||!draftEligible(review)||!Number.isSafeInteger(businessId)||businessId<=0)return;
 await prisma.runtimeStore.createMany({
  data:[{key:keyFor(businessId,review),data:{state:'queued',review}}],
  skipDuplicates:true
 });
}
async function dispatchCallbackReplay(review,{env,fetchImpl}){
 if(!valid(review)||review.signals.length!==1||review.signals[0]!==callbackSignal)return 'not_applicable';
 const credential=env.CALL_REPAIR_GITHUB_DISPATCH_TOKEN?.trim();
 if(!credential)return 'missing_dispatch_credential';
 try{
  const response=await fetchImpl('https://api.github.com/repos/OllieinCanada/MyA.I.PA/actions/workflows/'+repairWorkflow+'/dispatches',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json',Accept:'application/vnd.github+json'},
   body:JSON.stringify({ref:'main'})
  });
  return response.status===204?'dispatched':'dispatch_rejected';
 }catch{return 'dispatch_unconfirmed';}
}
async function processLocalDraft(prisma,{fetchImpl=fetch,env=process.env,now=new Date()}={}){
 const store=prisma.runtimeStore;
 const minimum=new Date(+now-86400000);
 const item=await store.findFirst({
  where:{key:{startsWith:PREFIX},data:{path:['state'],equals:'queued'},createdAt:{gte:minimum}},
  orderBy:[{createdAt:'asc'},{key:'asc'}]
 });
 if(!item)return false;
 const claimed={state:'started',backend:'self_hosted'};
 const claim=await store.updateMany({
  where:{key:item.key,data:{equals:item.data}},
  data:{data:claimed}
 });
 if(claim.count!==1)return true;
 const review=item.data.review;
 const handoff=await dispatchCallbackReplay(review,{env,fetchImpl});
 let draft=null;
 try{
  if(draftEligible(review)){
   const response=await fetchImpl('http://127.0.0.1:48164/v1/chat/completions',{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(120000),
    body:JSON.stringify({model:'local',messages:[
     {role:'system',content:reviewInstruction+' Return a JSON object with hypothesis, proposedFix and regressionTest.'},
     {role:'user',content:JSON.stringify(plans(review.signals))}
    ],response_format:{type:'json_object'},max_tokens:500,temperature:0})
   });
   if(response.ok)draft=safeDraft(JSON.parse((await response.json()).choices?.[0]?.message?.content||'null'));
  }
 }catch{/* Inference errors keep the deterministic review available. */}
 await store.updateMany({
  where:{key:item.key,data:{equals:claimed}},
  data:{data:draft?{state:'ready',draft,handoff}:{state:'unavailable',handoff}}
 });
 return true;
}
function appendix(review){
 if(!valid(review))return '';
 return readable(plans(review.signals));
}
// Fixed local test IDs only. Evidence can never supply a command or path.
const casesBySignal = Object.freeze({
 ...Object.fromEntries(Object.entries(guardrailCases).map(([code,ids])=>[code,ids.join(', ')])),
 safety_short_reply:'QA-02, QA-03', safety_mismatch:'QA-02, QA-03', safety_saved_after_retries:'QA-02, QA-03',
 work_saved_after_retries:'QA-01, QA-06', callback_confirmed_after_retries:'QA-01',
 city_corrected_after_retries:'QA-04, QA-05', caller_exit_during_intake:'QA-11',
 pending_transcript:'QA-06', incomplete:'QA-12'
});
function readable(proposals){
 const lines=['','## Automatic engineering review','Possible fixes for investigation only. No change has been applied.'];
 for(const plan of proposals){
  lines.push('',plan.observation,'Inspect '+plan.module,plan.proposedFix,'Test — '+plan.regressionTest);
  if(Object.hasOwn(casesBySignal,plan.code))lines.push('Related offline checks — '+casesBySignal[plan.code]);
 }
 return lines.join('\n')+'\n';
}
async function read(prisma,call){
 const marker=call.toolCallSummary?.intakeReport?.telegram;
 const reviews=[marker?.repairReview,...Object.values(marker?.pdfReceipts||{}).filter(m=>m?.businessId===call.businessId&&m.format==='call-audit-pdf:v1').slice(0,2).map(m=>m.repairReview)].filter(valid);
 return Promise.all(reviews.map(async review=>{
  let data;
  try{data=(await prisma.runtimeStore.findUnique({where:{key:keyFor(call.businessId,review)}}))?.data;}catch{/* Retain local proposals. */}
  const draft=data?.state==='ready'?safeDraft(data.draft):null;
  const aiState=draft?'ready':data?.state==='started'||data?.state==='queued'?'started':data?'unavailable':'no_draft';
  return {day:review.day,proposals:plans(review.signals),aiState,aiDraft:draft,...(data?.handoff?{handoff:data.handoff}:{}),verified:false};
 }));
}
async function cleanup(prisma,now){
 await prisma.runtimeStore?.deleteMany?.({where:{key:{startsWith:PREFIX},createdAt:{lt:new Date(now-7*86400000)}}});
}
module.exports={queueLocal,processLocalDraft,configuration,inspect,start,appendix,readable,read,cleanup};
