'use strict';
// Passive, bounded call evidence. Never changes intake or retries a provider.
const crypto=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {normalizeVapiToolCall,validateVapiToolArguments}=require('./vapiToolCalls');
const VERSION=1,MAX_BYTES=1024*1024,MAX_EVENTS=1200,MAX_STEPS=320,JOURNAL_TTL=24*60*60*1000;
const OBJECTIVES=Object.freeze({
 one_question:'Ask one question per turn; one submission permission question covers both texts.',
 preserve_answers:'Reuse known answers and preserve caller corrections instead of restarting the interview.',
 correct_variables:'Use declared fields; keep work-start, callback timing, job description and trusted phone identity separate.',
 fixture_intent:'A clear ceiling-fan repair or installation saves that work; a fixture alone gets one work clarification. Safety and message-only paths keep priority.',
 silent_tools:'Keep tool work silent; do not add waiting or sending narration to the conversation.',
 save_evidence:'Separate a requested save, backend acknowledgement and independently observed database state.',
 permission_and_delivery:'Require fresh explicit text permission. Distinguish request capture, provider acceptance and carrier delivery.',
 evidence_coverage:'Retain the available exchange and label missing, clipped or delayed evidence without guessing model reasoning.'
});
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const object=x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{};
const keyFor=id=>'call-audit:v1:'+hash(id);
const binding=call=>hash([call.id,call.assistantId,call.phoneNumberId,call.customer?.number]);
const code=x=>typeof x==='string'&&/^[a-zA-Z0-9_:-]{1,180}$/.test(x)?x:'';
const endingCode=x=>typeof x==='string'&&/^[a-zA-Z0-9_.:-]{1,180}$/.test(x)?x:'';
const setupFailed=x=>/^(?:assistant-request-(?:failed|returned-(?:error|unspeakable-error|invalid-assistant|no-assistant))|call\.ending\.hook-executed-(?:say|transfer))$/.test(x||'');
const replyFailed=x=>x==='call.in-progress.error-providerfault-custom-llm-llm-failed';
function endingEvidence(previous,reason,reportedSetupFailure,reportedReplyFailure){
 const current=endingCode(reason)||endingCode(previous?.reason),failure=setupFailed(reportedSetupFailure)?reportedSetupFailure:setupFailed(current)?current:endingCode(previous?.setupFailureReason);
 const reply=replyFailed(reportedReplyFailure)?reportedReplyFailure:replyFailed(current)?current:previous?.replyFailureReason;
 return {reason:current||null,setupFailureReason:setupFailed(failure)?failure:null,...(replyFailed(reply)?{replyFailureReason:reply}:{})};
}
function replyFinding(audit){
 return replyFailed(audit.callEnding?.replyFailureReason)?{code:'CONTROLLED_REPLY_FAILED',objective:'evidence_coverage',status:'fail',
  why:'The provider reports a custom-LLM reply failure after the call connected. This is a failed conversation, even when no tool was rejected. The precise backend cause, unsaved answers and unattempted text delivery are not established by this ending code.',
  evidence:(audit.providerEvents||[]).filter(e=>e.kind==='speech').slice(-2).map(e=>e.id)}:null;
}
function setupFinding(audit){
 const reason=audit.callEnding?.setupFailureReason;
 return setupFailed(reason)?{code:'ASSISTANT_SETUP_FAILED',objective:'evidence_coverage',status:'fail',
  why:'The provider reported an assistant-request failure or its fallback handler. A spoken fallback does not establish that an AI conversation started. The original rejection detail and any missing transcript remain unproven.',evidence:[]}:null;
}
const intakeName=name=>['manage_testone_request','manage_controlled_request'].includes(name);
const parse=x=>{if(typeof x!=='string')return x;try{return JSON.parse(x);}catch{return x;}};
function scrub(value,state={clipped:false,redacted:0},depth=0){
 if(depth>12){state.clipped=true;return '[depth limit]';}
 if(typeof value==='string'){
  if(value.length>20000)state.clipped=true;
  if(/^\s*[\[{]/.test(value)){try{
   const parsed=JSON.parse(value),before=state.redacted,clean=scrub(parsed,state,depth+1);
   if(state.redacted>before)return JSON.stringify(clean).slice(0,20000);
  }catch{/* Malformed argument strings remain evidence, with textual secret redaction below. */}}
  return value.slice(0,20000).replace(/("[^"\r\n]*(?:authorization|api[_-]?key|token|password|secret|credential|private[_-]?key)[^"\r\n]*"\s*:\s*")[^"\r\n]*(?:"|$)/gi,(_,prefix)=>{state.redacted++;return prefix+'[redacted]"';})
   .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.-]+/gi,()=>{state.redacted++;return '[authorization redacted]';})
   .replace(/((?:api[_-]?key|access[_-]?token|token|secret|password|signature)=)[^\s&#]+/gi,(_,key)=>{state.redacted++;return key+'[redacted]';})
   .replace(/\bsk-(?:proj-)?[a-zA-Z0-9_-]{20,}\b/g,()=>{state.redacted++;return '[key redacted]';})
   .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|$)/g,()=>{state.redacted++;return '[private key redacted]';});
 }
 if(value===null||typeof value==='boolean'||typeof value==='number')return value;
 if(Array.isArray(value)){if(value.length>MAX_EVENTS)state.clipped=true;return value.slice(0,MAX_EVENTS).map(v=>scrub(v,state,depth+1));}
 if(value&&typeof value==='object'){
  const entries=Object.entries(value);if(entries.length>200)state.clipped=true;
  return Object.fromEntries(entries.slice(0,200).filter(([k])=>!['__proto__','constructor','prototype'].includes(k)).map(([k,v])=>{
   if(/authorization|cookie|password|secret|credential|private.?key|api.?key|token|^headers$/i.test(k)){state.redacted++;return[k,'[redacted]'];}
   return[k,scrub(v,state,depth+1)];
  }));
 }
 return null;
}
function at(row,start){
 const epoch=Number.isFinite(row.time)&&row.time>1e12&&row.time<1e13?row.time:null;
 const seconds=Number.isFinite(row.secondsFromStart)&&row.secondsFromStart>=0&&row.secondsFromStart<86400?row.secondsFromStart:null;
 const base=Date.parse(start),ms=epoch??(seconds!==null&&Number.isFinite(base)?base+seconds*1000:null);
 return{at:ms===null?null:new Date(ms).toISOString(),secondsFromStart:seconds};
}
function eventsFrom(rows,start,state={clipped:false,redacted:0}){
 if(!Array.isArray(rows))return[];
 if(rows.length>MAX_EVENTS)state.clipped=true;
 const events=[];
 for(const [index,row]of rows.slice(0,MAX_EVENTS).entries()){
  if(!row||typeof row!=='object')continue;
  const time={...at(row,start),providerTime:Number.isFinite(row.time)?row.time:null,providerEndTime:Number.isFinite(row.endTime)?row.endTime:null},role=row.role==='bot'?'assistant':row.role;
  if(Array.isArray(row.toolCalls)&&row.toolCalls.length>50)state.clipped=true;
  if(['assistant','user'].includes(role)&&typeof(row.message??row.content)==='string')events.push({kind:'speech',role,roleInSource:row.role,text:scrub(row.message??row.content,state),
   ...(row.message!=null&&row.content!=null&&row.message!==row.content?{alternateText:scrub(row.content,state)}:{}),index,...time});
  if(Array.isArray(row.toolCalls))for(const t of row.toolCalls.slice(0,50)){
   const normalized=normalizeVapiToolCall(t);events.push({kind:'tool_request',toolCallId:code(normalized.id),name:code(normalized.name),arguments:scrub(normalized.parameters,state),rawToolCall:scrub(t,state),index,...time});
  }
  if(['tool_call_result','tool'].includes(role))events.push({kind:'tool_result',toolCallId:code(row.toolCallId||row.tool_call_id),name:code(row.name),result:scrub(parse(row.result??row.message??row.content),state),index,...time});
 }
 if(events.length>MAX_EVENTS)state.clipped=true;
 return events.slice(0,MAX_EVENTS).map((e,index)=>({...e,id:'event-'+hash([e,index]).slice(0,24)}));
}
const rowsFor=call=>[call?.artifact?.messages,call?.messages].find(x=>Array.isArray(x)&&x.length)||[];
function bounded(value){
 const trim=items=>items.splice(0,Math.max(1,Math.ceil(items.length/4)));
 while(Buffer.byteLength(JSON.stringify(value))>MAX_BYTES){
  value.truncated=true;
  if(value.alternateProviderEvents?.length)trim(value.alternateProviderEvents);else if(value.captures?.length)trim(value.captures);else if(value.providerEvents?.length)trim(value.providerEvents);else if(value.frames?.length)trim(value.frames);else break;
  if(value.frames&&value.captures){const used=new Set(value.captures.flatMap(c=>[...(c.inputHistory||[]),...(c.alternateInputHistory||[])]));value.frames=value.frames.filter(f=>used.has(f.id));}
 }
 return value;
}
async function captureExchange({prisma,authenticated,message,results,businessId,context,receivedAt,failure,rejection,now=Date.now()}){
 const call=message?.call;
 if(authenticated!==true||!Number.isSafeInteger(businessId)||businessId<1||!code(call?.id)||!code(call.assistantId)||!code(call.phoneNumberId)
  ||!Number.isSafeInteger(message.timestamp)||now-message.timestamp>60000||message.timestamp-now>5000)return{state:'not_captured'};
 if(!prisma?.$transaction||!prisma.runtimeStore)return{state:'unavailable'};
 const state={clipped:false,redacted:0},frames=eventsFrom(rowsFor(message),call.startedAt,state),tools=Array.isArray(message.toolCallList)?message.toolCallList.slice(0,50):[];
 if(Array.isArray(message.toolCallList)&&message.toolCallList.length>50)state.clipped=true;
 const different=Array.isArray(message.artifact?.messages)&&Array.isArray(message.messages)&&!equal(message.artifact.messages,message.messages),alternate=different?eventsFrom(message.messages,call.startedAt,state):[];
 try{return await prisma.$transaction(async tx=>{
  const key=keyFor(call.id);await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`;
  const old=(await tx.runtimeStore.findUnique({where:{key}}))?.data;
  if(old&&(old.businessId!==businessId||old.binding!==binding(call)||!Number.isFinite(old.expiresAt)||old.expiresAt<=now))return{state:'scope_refused'};
  let database=null;
  const record=require('./testoneRequestRecord'),{isTargetCall}=require('./testoneTextConsent');
  if(context?.controlledVoiceEligible&&context.businessId===businessId){
   const controlled=require('./controlledCallRuntime'),row=(await tx.runtimeStore.findUnique({where:{key:controlled.keyFor(call.id)}}))?.data;
   if(row?.scope===controlled.authority(context,call)&&row.expiresAt>now)
    database={source:'RuntimeStore controlled intake read',observedAt:new Date().toISOString(),revision:row.revision,
     fields:scrub(row.fields,state),prepared:scrub(row.prepared,state),fixture:scrub(row.fixtureFlow||null,state),
     decision:scrub(row.audit?.at(-1)?.decision||null,state),
     controlState:scrub({version:row.version,expiresAt:row.expiresAt,phase:row.phase,intakeRecoveryMode:true,
      ...(['electrical','gas','carbon_monoxide','flood','immediate'].includes(row.closingHazard)?{closingHazard:row.closingHazard}:{}),
      pendingField:row.pending?.field||null,pendingQuestion:row.pending?.text||null,
      callbackNumberConfirmed:row.callbackConfirmed===true,
      intakeRecovery:Object.fromEntries(Object.entries(row.attempts||{}).map(([field,attempts])=>[field,{attempts:Math.min(attempts,1),answerAttempts:attempts,paused:row.phase==='closed'}]))},state)};
  }
  if(!database&&context&&record.enabled(context,call)&&context.businessId===businessId&&isTargetCall(call)){
   const row=(await tx.runtimeStore.findUnique({where:{key:record.keyFor(call)}}))?.data;
   if(row?.scope===hash([context,call.id,call.customer?.number])&&row.expiresAt>now)
    database={source:'RuntimeStore Testone intake read',observedAt:new Date().toISOString(),revision:row.revision,
     fields:scrub(row.fields,state),prepared:scrub(row.prepared,state),fixture:scrub(row.fixtureFlow||null,state),
     controlState:scrub({version:row.version,expiresAt:row.expiresAt,timingMode:row.timingMode===true,timing:row.timing||null,
      intakeRecoveryMode:row.intakeRecoveryMode===true,intakeRecovery:row.intakeRecovery||null,verifiedJob:row.verifiedJob||null},state)};
  }
  const captures=[...(old?.captures||[])],allFrames=new Map((old?.frames||[]).map(f=>[f.id,f]));for(const f of [...frames,...alternate])allFrames.set(f.id,f);
  for(const raw of tools){
   const normalized=normalizeVapiToolCall(raw),toolCallId=code(normalized.id),name=code(normalized.name),admission=validateVapiToolArguments(raw);
   const response=(results||[]).find(r=>r.toolCallId===normalized.id);
   const entry={toolCallId,name,providerTimestamp:message.timestamp,receivedAt:new Date(receivedAt||now).toISOString(),responseCapturedAt:new Date(now).toISOString(),rawToolCall:scrub(raw,state),
    arguments:admission.ok?scrub(normalized.parameters,state):null,wireAdmission:admission,
    inputHistory:frames.map(f=>f.id),alternateInputHistory:alternate.map(f=>f.id),inputEnvelopesDiffer:different,
    historySources:{primary:Array.isArray(message.artifact?.messages)&&message.artifact.messages.length?'artifact.messages':'messages',artifactCount:Array.isArray(message.artifact?.messages)?message.artifact.messages.length:null,messagesCount:Array.isArray(message.messages)?message.messages.length:null},
    result:response?scrub(parse(response.result),state):null,handlerFailure:response?null:scrub(failure||null,state),database};
   entry.backendRelease=/^[a-f0-9]{40}$/.test(process.env.RENDER_GIT_COMMIT||'')?process.env.RENDER_GIT_COMMIT:null;
   entry.intakeSchema=intakeName(name)?record.toolDefinition().function.parameters:null;
   if(message.controllerExchange===true){
    entry.source='controlled_runtime';
    if(Number.isSafeInteger(receivedAt))entry.requestStartRecorded=true;
   }
   if(message.controllerExchange===true&&rejection?.version===1&&rejection.code===failure?.code
    &&Object.hasOwn(require('./callEventTimeline').REJECTIONS,rejection.code)&&rejection.stage==='before_intake_write'
    &&rejection.dispatchInvoked===false){
     entry.rejection=scrub(rejection,state);
     if(rejection.timestampSource==='server_received')entry.providerTimestamp=null;
   }
   entry.id='exchange-'+hash([toolCallId,name,message.timestamp,entry.rawToolCall,entry.result,entry.inputHistory]).slice(0,24);
   if(!captures.some(c=>c.id===entry.id))captures.push(entry);
  }
  const data=bounded({version:VERSION,businessId,binding:binding(call),expiresAt:old?.expiresAt||now+JOURNAL_TTL,
   captures:captures.slice(-MAX_STEPS),frames:[...allFrames.values()],truncated:Boolean(old?.truncated||state.clipped||captures.length>MAX_STEPS),redacted:(old?.redacted||0)+state.redacted});
  if(old)await tx.runtimeStore.update({where:{key},data:{data}});else await tx.runtimeStore.create({data:{key,data}});return{state:'captured'};
 },{maxWait:300,timeout:1500});}catch{return{state:'unavailable'};}
}
const REASONS=Object.freeze({notification_record_arguments_invalid:'The intake request used an unsupported field, value type or request shape. Correct the tool arguments; the caller phone number is not proven bad.',
 notification_record_timing_answer_unproven:'The received tool history did not prove a matching completed timing answer. Compare this exact input history with later transcript events.',
 notification_record_callback_preference_unproven:'Callback timing lacked its separate matching answer; work-start timing is not callback timing.',
 notification_record_revision_changed:'The supplied revision was stale. A newer saved revision must be inspected before changing fields.',
 notification_record_intake_required:'Required intake facts or checks were still unresolved.',notification_record_recap_required:'The prepared recap/approval evidence was incomplete for the selected flow.',
 FRESH_SEND_CONFIRMATION_REQUIRED:'A fresh complete permission question and clear current answer were not proven in the received history.',
 REFUSAL_CORRECTION_OR_UNCERTAINTY:'The caller refused, corrected details or gave an uncertain answer. Blocking execution preserves the permission objective.'});
function nativeEndCall(event,events){
 return event.name==='endCall'&&validateVapiToolArguments(event.rawToolCall).ok&&event.arguments&&typeof event.arguments==='object'&&!Array.isArray(event.arguments)
  &&Object.keys(event.arguments).length===0&&events.some(r=>r.kind==='tool_result'&&r.toolCallId===event.toolCallId
   &&r.name==='endCall'&&typeof r.result==='string'&&/^Success\.?$/i.test(r.result.trim()));
}
function questionKeys(text){
 const normalize=value=>value.toLowerCase().replace(/[^a-z0-9 ]/g,'').replace(/\s+/g,' ').trim();
 const permission=text.match(/\b(?:may|can) i text the team and send your confirmation to ([+\da-z\s(),.\-]+)[?.]\s*$/i);
 if(permission){
  const digits=require('./combinedCallConfirmation').spokenDigits(permission[1]);
  if(digits)return['text-permission:'+digits.replace(/^1(?=\d{10}$)/,'')];
 }
 return (text.match(/[^.!?]+\?/g)||[]).map(normalize).filter(Boolean);
}
function findings(audit,notifications){
 const out=[],add=(code,objective,status,why,evidence)=>out.push({code,objective,status,why,evidence});
 const decisions=require('./callDecisionTracker').project(audit);
 if(decisions.unavailableExchanges||decisions.steps.length&&!decisions.coverageComplete||decisions.steps.some(s=>!s.rule||s.saveState!=='matching_database_revision_observed'))
  add('DECISION_TRACKING_UNVERIFIED','evidence_coverage','unknown','Some controller steps lack a recorded rule or a matching saved revision/value check. Their decisions cannot be reconstructed from the transcript.',[]);
 // A series of valid saves can still end mid-intake. Do not infer why the
 // caller left, or claim a missing reply when later words are unlinked.
 const last=decisions.steps.at(-1);
 if(audit.callEnding?.reason==='customer-ended-call'&&last?.observedPhase==='intake'
   &&!['closed','submission'].includes(last.stepAfter)){
  const timeline=require('./callEventTimeline').project(audit);
  const complete=decisions.coverageComplete&&timeline.coverage.completeForRetainedEvidence
   &&!timeline.turns.some(t=>t.decision.status==='rejected'&&(t.receipt?.beforeRevision==null||t.receipt?.afterRevision==null));
  if(complete)add('CALLER_EXIT_DURING_INTAKE','preserve_answers','review',
   'The caller hung up while the system was waiting for an answer. The reason for leaving is unknown.',[last.evidence]);
  else add('CALLER_EXIT_EVIDENCE_INCOMPLETE','evidence_coverage','unknown',
   'The caller hung up. Some steps are missing, so we cannot verify where intake ended.',[last.evidence]);
 }
 const setup=setupFinding(audit);if(setup)out.push(setup);
 const reply=replyFinding(audit);if(reply){out.push(reply);
  if(!(audit.captures||[]).some(c=>c.source==='controlled_runtime'&&/^(?:controlled_|notification_)/.test(c.handlerFailure?.code||'')))
   add('CONTROLLED_FAILURE_DETAIL_UNAVAILABLE','evidence_coverage','unknown','The provider ending identifies a failed reply, but no matched backend failure response was retained in this audit. The precise cause remains unproven.',[]);
 }
 const speech=audit.providerEvents.filter(e=>e.kind==='speech'),turns=[];
 for(const e of speech){const previous=turns.at(-1);if(previous?.role==='assistant'&&e.role==='assistant'){previous.text+=' '+e.text;previous.ids.push(e.id);}else turns.push({...e,ids:[e.id]});}
 for(const [i,turn]of turns.entries())if(turn.role==='assistant'){
  if((turn.text.match(/\?/g)||[]).length>1)add('MULTIPLE_QUESTIONS','one_question','review','The transcript contains multiple questions before a caller turn. Check audio and whether these were separate requests.',turn.ids);
  const questions=questionKeys(turn.text);
  if(questions.length){
   const previous=turns.slice(0,i).findLast(t=>t.role==='assistant'&&questionKeys(t.text).some(q=>questions.includes(q)));
   const intervening=previous?speech.slice(speech.findIndex(e=>e.id===previous.id)+1,speech.findIndex(e=>e.id===turn.id)).filter(e=>e.role==='user'):[];
   if(intervening.length)add('REPEATED_QUESTION_AFTER_REPLY','preserve_answers','review','The same question follows a caller reply. Inspect the reply, tool error, interruption and any correction before deciding whether repetition was justified.',[...previous.ids,...intervening.map(e=>e.id),...turn.ids]);
  }
  if(audit.providerEvents.some(e=>e.kind==='tool_request'&&/^send_call_summaries_/i.test(e.name))
   &&/\b(?:one moment|1 moment|hold on|this(?:['’]ll| will) just take a sec(?:ond)?|i (?:am|will be) sending|i will notify the team now)\b/i.test(turn.text))
   add('WAITING_NARRATION','silent_tools','review','The transcript includes waiting or sending narration on a managed summary call. Compare the quoted speech with the silent-tool objective; audio is not independently verified.',[...(turns[i-1]?.role==='user'?turns[i-1].ids:[]),...turn.ids]);
  const prior=turns[i-1];
  if(prior?.role==='user'&&/^my ceiling fan (?:isn['’]t|is not) working[.!?]*$/i.test(prior.text.trim())&&/what.*(?:wrong|problem|issue)|installation.*repair|repair.*installation/i.test(turn.text))
   add('KNOWN_WORK_ASKED_AGAIN','fixture_intent','review','A clear ceiling-fan repair and symptom were followed by a work-type or symptom question. Check the safety context and audible exchange before deciding whether the extra question was justified.',[...prior.ids,...turn.ids]);
 }
 const allowed=Object.keys(require('./testoneRequestRecord').toolDefinition().function.parameters.properties.fields.properties);
 for(const c of audit.captures){
  const rejected=require('./callEventTimeline').rejection(c);
  if(rejected)add('CONTROLLED_TURN_REJECTED','preserve_answers',replyFailed(audit.callEnding?.replyFailureReason)?'fail':'review',require('./callEventTimeline').REJECTIONS[rejected.code],[c.id]);
  const r=object(c.result),args=object(c.arguments),error=code(r.errorCode||r.code),history=new Map(audit.frames.map(f=>[f.id,f]));
  const input=(c.inputHistory||[]).map(id=>history.get(id)).filter(Boolean),lastUser=input.findLast(e=>e.role==='user');
  if(!c.result&&!rejected)add('BACKEND_RESULT_UNAVAILABLE','evidence_coverage','unknown',c.handlerFailure?'The tool handler raised an error before returning this result. Its outcome remains unknown; the error code is retained in the exchange.':'The request was captured without a matching backend result. Do not infer failure, success or retry authority.',[c.id]);
  if(c.inputEnvelopesDiffer)add('INPUT_ENVELOPES_DISAGREE','evidence_coverage','review','The webhook supplied different artifact.messages and messages arrays. Both available histories are retained; they must not be treated as interchangeable proof.',[c.id]);
  if(r.ok===false||r.complete===false||r.errorCode)add('TOOL_REJECTED','correct_variables','review',REASONS[error]||'The backend reported a refusal or failure. Inspect the exact response; its internal reasoning is not available.',[c.id]);
  if(intakeName(c.name)){
   if(c.source==='controlled_runtime'&&r.decisionReason==='clarification_limit')add('CONTROLLED_INTAKE_PAUSED','preserve_answers','review','The system could not confirm the required answer and stopped at its clarification limit. Earlier fields were kept; no request was submitted.',[c.id]);
   if(c.source==='controlled_runtime'&&r.decisionReason==='permission_completion_unproven')add('CONTROLLED_PERMISSION_UNPROVEN','permission_and_delivery','unknown','The available provider events did not establish a complete current permission exchange. No send was authorized by this turn.',[c.id]);
   const spoken=input.filter(e=>e.kind==='speech'),answer=spoken.at(-1),question=spoken.at(-2);
   const assent=answer?.text?.trim().toLowerCase().replace(/[’]/g,"'").replace(/[,.!?;]/g,' ').replace(/\s+/g,' ').trim();
   if(r.ok===true&&r.callbackNumberConfirmed===false&&answer?.role==='user'&&question?.role==='assistant'
    &&/can the team call you back on this number[?.]?\s*$/i.test(question.text)
    &&['yes','yeah','yep','yes you may','yes of course','of course','course','you may','use this number','you can use this number','yes please'].includes(assent))
    add('CLEAR_CALLBACK_ASSENT_UNRECOGNIZED','correct_variables','fail','A complete ordinary callback-number question received a known clear assent, but the backend still reported callbackNumberConfirmed false. This concerns callback suitability only and never grants SMS permission.',[c.id,answer.id,question.id]);
   const declared=c.intakeSchema?Object.keys(c.intakeSchema.properties.fields.properties):allowed;
   const unknown=Object.keys(object(args.fields)).filter(k=>!declared.includes(k));
   if(unknown.length)add('UNSUPPORTED_INTAKE_FIELD','correct_variables','fail','The request used a field outside the declared intake schema. Phone suitability is server-derived; callbackNumber/rawPhoneNumber are not intake write fields.',[c.id]);
   if(r.ok===true&&c.database?.revision===r.revision){
    if(!equal(object(r.fields),object(c.database.fields)))add('ACK_DATABASE_MISMATCH','save_evidence','fail','The returned fields differ from an independently read database snapshot at the same revision.',[c.id]);
    else add('SAVE_DATABASE_VERIFIED','save_evidence','pass','The backend response matches an independently read scoped database snapshot at the same revision. The timestamp is an observation time, not a commit time.',[c.id]);
   }
   if(error==='notification_record_timing_answer_unproven'&&input.filter(e=>e.kind==='speech').at(-1)?.role==='assistant')add('ANSWER_ABSENT_FROM_TOOL_HISTORY','evidence_coverage','review','The original tool input ended with assistant speech, so a completed caller answer was absent. Later end-of-call speech is separate evidence; this supports a transcript-timing investigation.',[c.id]);
   const phrase=lastUser?.text?.trim().toLowerCase().replace(/’/g,"'").replace(/[.!?]+$/,'');
   const expected=phrase==="my ceiling fan isn't working"||phrase==='my ceiling fan is not working'?'repair':phrase==='i need a ceiling fan installed'?'installation':null;
   const fields=c.database?.fields||r.ok===true&&r.fields;
   if(expected&&fields&&fields.safetyConcern!=='reported_hazard'&&fields.requestType!=='message'){
    const actual=['new installation','new_installation'].includes(fields.requestType)?'installation':fields.requestType;
    if(actual!==expected)add('KNOWN_FIXTURE_INTENT_MISMATCH','fixture_intent','fail','The exact caller phrase identifies repair or installation, but the observed saved request type differs. Safety and message-only paths were excluded.',[c.id,lastUser.id]);
    else add('KNOWN_FIXTURE_INTENT_SAVED','fixture_intent','pass','The exact caller phrase and observed saved request type agree on ceiling-fan work.',[c.id,lastUser.id]);
   }
   if(phrase==='ceiling fan'&&fields?.requestType&&fields.requestType!=='message'&&fields.safetyConcern!=='reported_hazard'
    &&!input.filter(e=>e.role==='user'&&e.id!==lastUser.id).some(e=>/\b(repair|install|installation|fix|broken|not working|maintenance|service)\b/i.test(e.text)))
    add('BARE_FIXTURE_WITH_UNPROVEN_WORK','fixture_intent','review','The caller supplied a fixture without work type, but a type was saved. No earlier explicit work wording was found by this bounded rule; inspect context before accepting the classification.',[c.id,lastUser.id]);
  }
 }
 const lastIntake=audit.captures.findLast(c=>intakeName(c.name));
 if(lastIntake?.result?.ok===true&&lastIntake.result.ready===false&&lastIntake.result.missingFields?.length)
  add('INTAKE_INCOMPLETE_AT_END','preserve_answers','review','The last observed intake record still had unresolved facts or checks. A successful write is not a completed request; this may reflect caller choice, safety priority or an unfinished call rather than lost data.',[lastIntake.id]);
 if(!audit.providerEvents.some(e=>e.kind==='speech'))add('SPOKEN_EXCHANGE_UNAVAILABLE','evidence_coverage','unknown','No structured spoken exchange was supplied. A plain transcript, if present, is retained separately.',[]);
 const applicationRequests=audit.providerEvents.filter(e=>e.kind==='tool_request'&&!nativeEndCall(e,audit.providerEvents));
 for(const request of applicationRequests.filter(e=>/^send_call_summaries_/i.test(e.name))){
  const args=object(request.arguments),before=audit.providerEvents.slice(0,audit.providerEvents.indexOf(request));
  const spoken=before.filter(e=>e.kind==='speech');
  const normalize=value=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
  const city=typeof args.city==='string'&&args.city.trim().length>=3?normalize(args.city):'';
  const recap=spoken.findLast(e=>e.role==='assistant'&&/\b(?:to recap|to confirm|let me recap)\b/i.test(e.text));
  const cityAnswer=city&&spoken.findLast(e=>e.role==='user'&&normalize(e.text).includes(city));
  if(city&&recap&&!normalize(recap.text).includes(city))add('RECAP_CITY_NOT_MATCHED','correct_variables','review','The submitted city is absent from the last spoken recap. Compare the quoted caller location, recap and submitted city; transcription differences or a correction may explain it.',[...(cityAnswer?[cityAnswer.id]:[]),recap.id,request.id]);
  else if(city&&recap&&cityAnswer)add('RECAP_CITY_MATCHED','correct_variables','pass','The caller location, spoken recap and submitted city agree in the provider transcript. This is not an independent database-save check.',[cityAnswer.id,recap.id,request.id]);
  if(typeof args.preferredStartDate==='string'&&/^(?:as soon as possible|asap)[.!]*$/i.test(args.preferredStartDate.trim())){
   const asked=spoken.findLast(e=>e.role==='assistant'&&/when would you ideally like the work to begin\?/i.test(e.text));
   const replies=asked?spoken.slice(spoken.indexOf(asked)+1).filter(e=>e.role==='user'):[];
   if(replies[0]&&/\b(?:when can you|how soon can|when can someone|when can the team)\b/i.test(replies[0].text)
    &&!replies.some(e=>/\b(?:as soon as possible|asap|right away|immediately)\b/i.test(e.text)))
    add('START_PREFERENCE_INFERRED','correct_variables','review','The caller asked about availability, but ASAP was submitted as a work-start preference without explicit ASAP words after the start question. Check the full exchange; availability questions alone do not supply that preference.',[asked.id,replies[0].id,request.id]);
  }
 }
 const requested=new Set(applicationRequests.map(e=>e.toolCallId));
 const captured=new Set(audit.captures.map(c=>c.toolCallId));
 for(const e of audit.providerEvents.filter(e=>e.kind==='tool_result'))if(typeof e.result==='string'&&/tool call rejected based on configured rejection plan/i.test(e.result))
  add('PROVIDER_REJECTION_PLAN','permission_and_delivery','review','The provider reports that its configured rejection plan blocked the tool. The original backend request may never have run. Inspect the recorded question/answer and historical plan; this message does not authorize a retry.',[e.id]);
 for(const e of audit.providerEvents.filter(e=>e.kind==='tool_request'&&!captured.has(e.toolCallId))){
  if(intakeName(e.name)&&Object.keys(object(object(e.arguments).fields)).some(k=>!allowed.includes(k)))add('UNSUPPORTED_INTAKE_FIELD','correct_variables','review','The provider artifact shows a field outside the report-generation schema. The original backend input and historical schema were not captured, so inspect the historical contract before assigning a confirmed cause.',[e.id]);
  const r=audit.providerEvents.findLast(x=>x.kind==='tool_result'&&x.toolCallId===e.toolCallId)?.result;
  if(object(r).ok===false||object(r).errorCode)add('PROVIDER_TOOL_REJECTION','correct_variables','review',REASONS[object(r).errorCode]||'The provider artifact retains a rejected tool result. Original backend input history and independent database state are unavailable for this exchange.',[e.id]);
 }
 const missing=applicationRequests.filter(e=>!captured.has(e.toolCallId));
 if(missing.length)add('BACKEND_INPUT_NOT_CAPTURED','evidence_coverage','unknown','These application tool requests have no original backend capture. Their later provider results cannot prove the earlier input history or saved database values. Native provider end-call actions do not require backend captures.',missing.map(e=>e.id));
 if(applicationRequests.length&&!audit.captures.length)add('ORIGINAL_BACKEND_EVIDENCE_UNAVAILABLE','evidence_coverage','unknown','No original application backend exchange was retained. The transcript is separate evidence and cannot prove which variables were saved.',applicationRequests.map(e=>e.id));
 if(audit.permissionObservation?.allowed&&!audit.captures.some(c=>/^send_call_summaries_/i.test(c.name))&&!audit.providerEvents.some(e=>e.kind==='tool_request'&&/^send_call_summaries_/i.test(e.name)))add('APPROVAL_WITHOUT_SEND_REQUEST','permission_and_delivery','review','The final transcript shows an accepted permission wording and clear assent, but no notification-tool request was observed. Check evidence coverage before concluding that texts were attempted.',[]);
 if(audit.captures.some(c=>intakeName(c.name))&&!audit.captures.some(c=>c.database))add('DATABASE_OBSERVATION_UNAVAILABLE','save_evidence','unknown','Original backend requests were captured, but no matching scoped intake database observation was available.',[]);
 if(audit.truncated)add('EVIDENCE_LIMIT_REACHED','evidence_coverage','unknown','An evidence size or event limit was reached. This file must not be treated as a complete record.',[]);
 if(audit.providerEnvelopesDiffer)add('PROVIDER_ENVELOPES_DISAGREE','evidence_coverage','review','The end report supplied different message arrays. The primary and alternate transcripts are retained separately.',[]);
 if(notifications?.available)for(const leg of ['owner','customer']){
  const state=notifications[leg]?.state;
  if(state==='failed')add('TEXT_DELIVERY_FAILED','permission_and_delivery','fail',`The ${leg} messaging receipt reports failure. Do not automatically resend.`,[]);
  else if(state!=='delivered')add('TEXT_DELIVERY_UNVERIFIED','permission_and_delivery','unknown',`The ${leg} text is ${state||'unconfirmed'}; acceptance is separate from carrier delivery.`,[]);
 }
 return out;
}
function buildAudit(call,{journal=null,businessId,expiresAt=null,now=Date.now()}={}){
 const state={clipped:false,redacted:0},valid=journal?.version===VERSION&&journal.businessId===businessId&&journal.binding===binding(call)&&journal.expiresAt>now;
 const system=rowsFor(call).slice(0,MAX_EVENTS).filter(r=>r?.role==='system').map(r=>({hash:hash(r.message??r.content??''),source:'provider artifact system message',
  agentVersion:/^MYAIPA_AGENT_VERSION: ([a-zA-Z0-9_:-]{1,100})\s*$/m.exec(r.message??r.content??'')?.[1]||null}));
 const {assessConfirmationHistory}=require('./callConfirmation'),{isTargetCall,normalizeTextConsent}=require('./testoneTextConsent');
 const spoken=rowsFor(call).filter(r=>['user','assistant','bot'].includes(r?.role)&&typeof(r.message??r.content)==='string').map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message??r.content}));
 const normalized=isTargetCall(call)||valid&&journal.captures.some(c=>c.source==='controlled_runtime')?normalizeTextConsent(spoken,call.customer?.number):require('./combinedCallConfirmation').normalizeCombinedConfirmation(spoken,call.customer?.number);
 const permissionObservation=assessConfirmationHistory(normalized);
 const audit=bounded({version:VERSION,objectiveVersion:'call-intake-quality-v1',objectives:OBJECTIVES,generatedAt:new Date(now).toISOString(),expiresAt,
  route:{assistantId:code(call.assistantId),phoneNumberId:code(call.phoneNumberId),providerCallId:code(call.id)},
  callEnding:endingEvidence(null,call.endedReason),
  permissionObservation:{...permissionObservation,source:'Final provider transcript analysis; this is not send authorization or proof of what the backend saw earlier.'},
  containsValues:true,providerEvents:eventsFrom(rowsFor(call),call.startedAt,state),
  providerEnvelopesDiffer:Array.isArray(call.artifact?.messages)&&Array.isArray(call.messages)&&!equal(call.artifact.messages,call.messages),
  alternateProviderEvents:Array.isArray(call.artifact?.messages)&&Array.isArray(call.messages)&&!equal(call.artifact.messages,call.messages)?eventsFrom(call.messages,call.startedAt,state):[],
  plainTranscript:typeof call.transcript==='string'?scrub(call.transcript,state):null,
  captures:valid?[...journal.captures]:[],frames:valid?[...journal.frames]:[],policyReferences:system,
  truncated:Boolean(state.clipped||valid&&journal.truncated),redacted:state.redacted+(valid?journal.redacted||0:0),
  coverage:{backendInputs:valid?'captured':'unavailable',spokenSource:'Provider transcript; audible playback is not independently verified.',database:'Scoped runtime observations when available; canonical Call/Lead state is re-read at download. Observation times are not commit timestamps.',excluded:'Transport credentials, system prompt contents and internal model reasoning are not included.'}});
 audit.findings=findings(audit);return expiresAt&&Date.parse(expiresAt)<=now?stripAudit(audit):audit;
}
function stripAudit(audit){if(!audit)return audit;const {decisionTracker,eventTimeline,recordLinks,memory,guardrails,messageReview,...rest}=audit;return{...rest,containsValues:false,valuesExpired:true,providerEvents:[],alternateProviderEvents:[],plainTranscript:null,captures:[],frames:[]};}
function mergeAudits(old,next){
 if(!old)return next;if(!next)return old;if(old.valuesExpired)return stripAudit({...old,findings:old.findings||[]});
 const merge=(a,b)=>[...new Map([...(a||[]),...(b||[])].map(e=>[e.id||e.hash,e])).values()];
 const choseNext=next.providerEvents?.length>=old.providerEvents?.length;
 const result={...old,...next,generatedAt:old.generatedAt,providerEvents:[...(choseNext?next.providerEvents:old.providerEvents)],
  callEnding:endingEvidence(old.callEnding,next.callEnding?.reason,next.callEnding?.setupFailureReason,next.callEnding?.replyFailureReason),
  captures:merge(old.captures,next.captures).slice(-MAX_STEPS),frames:merge(old.frames,next.frames),plainTranscript:next.plainTranscript||old.plainTranscript,
  truncated:old.truncated||next.truncated,coverage:{...next.coverage,backendInputs:old.captures?.length||next.captures?.length?'captured':'unavailable'}};
 if(!choseNext)result.permissionObservation=old.permissionObservation;
 result.policyReferences=merge(old.policyReferences,next.policyReferences);if(result.policyReferences.length>MAX_EVENTS){result.truncated=true;result.policyReferences=result.policyReferences.slice(-MAX_EVENTS);}
 result.providerEnvelopesDiffer=old.providerEnvelopesDiffer||next.providerEnvelopesDiffer;
 result.alternateProviderEvents=[...(next.alternateProviderEvents?.length>=old.alternateProviderEvents?.length?next.alternateProviderEvents:old.alternateProviderEvents||[])];
 bounded(result);
 result.findings=findings(result);return result;
}
function summary(audit){
 if(!audit)return null;const flags=audit.findings||[];
 return{objectiveVersion:audit.objectiveVersion,generatedAt:audit.generatedAt,valuesExpired:Boolean(audit.valuesExpired),truncated:audit.truncated,
  status:flags.some(f=>f.status==='fail')?'needs_attention':flags.some(f=>f.status==='review')?'needs_review':flags.some(f=>f.status==='unknown')?'evidence_incomplete':'checks_passed',
  findings:flags,spokenEvents:audit.providerEvents?.filter(e=>e.kind==='speech').length||0,backendExchanges:audit.captures?.length||0,coverage:audit.coverage};
}
function exportAudit(call,{now=Date.now(),audience='admin'}={}){
 let audit=call.toolCallSummary?.intakeReport?.audit;
 if(!audit)return null;
 const expired=audit.valuesExpired||call.toolCallSummary.intakeReport.valuesExpired||[audit.expiresAt,call.toolCallSummary.intakeReport.expiresAt,call.transcriptExpiresAt].some(x=>x&&Date.parse(x)<=now);
 audit=expired?stripAudit(audit):audit;
 audit={...audit,callEnding:endingEvidence(audit.callEnding,call.endedReason)};
 const notifications=call.notificationEvidence||null,flags=expired?[...(audit.findings||[])]:findings(audit,notifications),state={clipped:false,redacted:0};
 if(expired&&!flags.some(f=>f.code==='ASSISTANT_SETUP_FAILED')){const setup=setupFinding(audit);if(setup)flags.push(setup);}
 if(expired&&!flags.some(f=>f.code==='CONTROLLED_REPLY_FAILED')){const reply=replyFinding(audit);if(reply)flags.push(reply);}
 const leadInScope=!call.lead||call.lead.businessId===call.businessId;
 if(!leadInScope)flags.push({code:'CANONICAL_LEAD_SCOPE_UNPROVEN',objective:'save_evidence',status:'unknown',why:'The linked lead did not prove the same business as this call and is excluded from the export.',evidence:[]});
 const followingSpeech=index=>{if(index<0)return[];const next=audit.providerEvents.slice(index+1),stop=next.findIndex(e=>e.role==='user');return next.slice(0,stop<0?next.length:stop).filter(e=>e.role==='assistant').map(e=>({evidence:e.id,text:e.text,at:e.at}));};
 let previous=null;
 const wordTestCases=expired?[]:audit.captures.map(c=>{const lookup=new Map(audit.frames.map(f=>[f.id,f])),callerInput=(c.inputHistory||[]).map(id=>lookup.get(id)).findLast(e=>e?.role==='user')?.text||null;
  const changes=c.database?Object.entries(c.database.fields).filter(([key,value])=>!previous||!equal(previous.fields[key],value)).map(([field,value])=>({field,beforeKnown:Boolean(previous),before:previous?.fields[field]??null,after:value,observedAt:c.database.observedAt})):[];
  const before=previous;if(c.database)previous=c.database;
  return{evidence:c.id,callerInput,callerInputSource:'Last completed caller turn in the original tool input; it may predate the latest question.',tool:c.name,arguments:c.arguments,result:c.result,handlerFailure:c.handlerFailure,
   followingAssistantSpeech:followingSpeech(audit.providerEvents.findIndex(e=>e.kind==='tool_request'&&e.toolCallId===c.toolCallId)),
   previousDatabaseObservation:before,saved:c.database,savedChanges:changes,checks:flags.filter(f=>f.evidence.includes(c.id))};
 });
 if(!expired){const captured=new Set(audit.captures.map(c=>c.toolCallId));for(const [index,e]of audit.providerEvents.entries())if(e.kind==='tool_request'&&!captured.has(e.toolCallId)){
  wordTestCases.push({evidence:e.id,callerInput:audit.providerEvents.slice(0,index).findLast(x=>x.role==='user')?.text||null,
   callerInputSource:nativeEndCall(e,audit.providerEvents)?'Provider-native call action; no application backend input is expected.':'Final provider artifact only; exact original backend history was not captured.',tool:e.name,arguments:e.arguments,
   executionSource:nativeEndCall(e,audit.providerEvents)?'provider_native':'application_backend_unobserved',
   followingAssistantSpeech:followingSpeech(index),
   result:audit.providerEvents.findLast(x=>x.kind==='tool_result'&&x.toolCallId===e.toolCallId)?.result||null,saved:null,savedChanges:[],checks:flags.filter(f=>f.evidence.includes(e.id))});
 }}
 if(!expired){const requests=new Set(audit.providerEvents.filter(e=>e.kind==='tool_request').map(e=>e.toolCallId)),captured=new Set(audit.captures.map(c=>c.toolCallId));for(const [index,e]of audit.providerEvents.entries())if(e.kind==='tool_result'&&!requests.has(e.toolCallId)&&!captured.has(e.toolCallId)){
  wordTestCases.push({evidence:e.id,callerInput:audit.providerEvents.slice(0,index).findLast(x=>x.role==='user')?.text||null,callerInputSource:'Unmatched provider result; original request and backend input are unavailable.',tool:e.name||'unknown',arguments:null,result:e.result,saved:null,savedChanges:[],followingAssistantSpeech:followingSpeech(index),checks:flags.filter(f=>f.evidence.includes(e.id))});
 }}
 const file={...audit,findings:flags,assessment:summary({...audit,findings:flags}),
  call:{id:call.id,businessId:call.businessId,provider:call.externalProvider||'vapi',providerCallId:call.externalId||audit.route?.providerCallId||null,startedAt:call.startedAt,endedAt:call.endedAt,status:call.status,endedReason:endingCode(call.endedReason)},notifications,
  audioEvidence:{recordingReferencePresent:Boolean(call.recordingUrl),playbackVerified:false,note:'Use the protected call recording view for consent and retention checks. This file contains transcript and tool evidence.'},
  savedRecords:expired?{state:'values_expired'}:{source:'Current canonical Call/Caller/Lead database read',observedAt:new Date(now).toISOString(),
   caller:scrub(call.caller,state),lead:leadInScope?scrub(call.lead,state):null,callVariables:scrub({structuredData:call.structuredData,structuredOutputs:call.structuredOutputs,aiSummary:call.aiSummary,outcome:call.outcome},state)},
  wordTestCases,decisionTracker:require('./callDecisionTracker').project(audit)};
 // Only show a destination when the retained send records agree on one number suffix.
 if (!expired && audience === 'admin') {
  const sends = (call.toolCallSummary?.results || []).filter(r => /^send_call_summaries_/i.test(r?.name));
  file.recipientEndings = {};
  for (const leg of ['owner', 'customer']) {
   const accepted = sends.map(r => r[leg]).filter(r => r?.sent === true && r.messageIdSet);
   const endings = new Set(accepted.map(r => r.toLast4));
   const suffix = accepted[0]?.toLast4;
   if (endings.size === 1 && typeof suffix === 'string' && /^\d{4}$/.test(suffix)) file.recipientEndings[leg] = suffix;
  }
 }
 const markers=call.toolCallSummary?.intakeReport?.telegram||{};
 file.reportDelivery={};
 for(const kind of ['pdf','record']){
  const m=markers[kind];
  if(m?.businessId===call.businessId&&m.format===(kind==='pdf'?'call-audit-pdf:v1':'call-audit-record:v1'))
   file.reportDelivery[kind]={state:['pending','attempting','accepted','unconfirmed'].includes(m.deliveryState)?m.deliveryState:'unknown',
    documentAcknowledged:m.documentAcknowledged===true,providerMessageId:Number.isSafeInteger(m.providerMessageId)?m.providerMessageId:null,
    acceptedAt:m.acceptedAt||null};
 }
 file.eventTimeline=require('./callEventTimeline').project(file);
 file.recordLinks={fullRecord:require('./callEventTimeline').recordLink(file,audience),requiresSignIn:true};
 if(!expired && audience==='admin')return attachReview(file,call.toolCallSummary);
 // Exclude cached projections, including any previously imported older report.
 delete file.guardrails;
 delete file.memory;
 delete file.messageReview;
 return file;
}
// Derived, read-only evidence. Recompute from scoped captures each time, including
// on offline rechecks. Never persist a new copy of a caller's saved answers.
function attachReview(file,toolSummary){
 file.messageReview=require('./callMessageReview').reviewMessages(file,toolSummary);
 file.memory=require('./callIntakeMemory').projectMemory(file);
 file.guardrails=require('./callGuardrails').evaluateGuardrails(file);
 const {fail,review}=file.guardrails.counts;
 if(fail)file.assessment.status='needs_attention';
 else if((review || file.memory?.needsReview) && file.assessment.status==='checks_passed')file.assessment.status='needs_review';
 return file;
}
function markdown(audit){
 const lines=['# Call audit',`Call #${audit.call.id} · business ${audit.call.businessId}`,`Generated: ${audit.generatedAt}`,`Assessment: ${audit.assessment.status}`,'',
  ...(audit.guardrails?['## Guardrail review',
   ...audit.guardrails.results.filter(r=>r.status==='fail'||r.status==='review').map(r=>
    '- ['+r.status+'] '+r.id+' '+r.title+' — '+r.reason+' '+r.expected+' ('+r.evidence.join(', ')+')'),
   '## Last verified intake and message status','```json',JSON.stringify({memory:audit.memory,messages:audit.messageReview},null,2),'```',
   '## Check coverage','```json',JSON.stringify(audit.guardrails.counts,null,2),'```','']:[]),
  '## Objectives',...Object.entries(audit.objectives).map(([id,text])=>`- ${id}: ${text}`),'','## Findings',
  ...(audit.findings.length?audit.findings.map(f=>`- [${f.status}] ${f.code}: ${f.why} Evidence: ${f.evidence.join(', ')||'unavailable'}`):['No rule-based flags were found. This does not establish universal script compliance.']),
  '','## Spoken exchange',...audit.providerEvents.filter(e=>e.kind==='speech').map(e=>'    '+`${e.at||'Time unavailable'} ${e.role}: ${e.text}`.replace(/\n/g,'\n    ')),
  '','## Connected event timeline','Question transcript -> answer -> decision and recorded reason -> saved values -> next step -> delivery result.','Transcript evidence is not independently reviewed audio. Missing or late decisions stay unknown.','```json',JSON.stringify(require('./callEventTimeline').project(audit),null,2),'```',
  '','## Step-by-step decision tracker','These are recorded controller decisions with matching saved revisions, not reconstructed AI thoughts.','```json',JSON.stringify(require('./callDecisionTracker').project(audit),null,2),'```',
  '','## Original backend exchanges and saved variables'];
 for(const step of audit.wordTestCases)lines.push('',`### ${step.evidence}`,'```json',JSON.stringify(step,null,2),'```');
 lines.push('','## Provider tool exchange','```json',JSON.stringify(audit.providerEvents.filter(e=>e.kind!=='speech'),null,2),'```',
  '','## Original input histories and complete tool captures','History identifiers in each capture resolve to the frames below. Provider end times preserve the original timing evidence.','```json',JSON.stringify({frames:audit.frames,captures:audit.captures},null,2),'```',
  '','## Alternate provider envelope, when different','```json',JSON.stringify(audit.alternateProviderEvents||[],null,2),'```',
  '','## Canonical saved records','```json',JSON.stringify(audit.savedRecords,null,2),'```','', '## Text outcomes','```json',JSON.stringify(audit.notifications,null,2),'```',
  '','## Evidence coverage','```json',JSON.stringify(audit.coverage,null,2),'```');
 if(audit.plainTranscript)lines.push('','## Plain provider transcript','    '+audit.plainTranscript.replace(/\n/g,'\n    '));
 return lines.join('\n');
}
function reviewAudit(input,{admin=true,toolSummary}={}){
 const {guardrails,memory,messageReview,decisionTracker,eventTimeline,...source}=input;
 const file=source.valuesExpired?stripAudit(source):source;
 file.findings=findings(file,file.notifications);
 file.assessment=summary(file);
 if(!admin||file.valuesExpired)return file;
 file.decisionTracker=require('./callDecisionTracker').project(file);
 file.eventTimeline=require('./callEventTimeline').project(file);
 return attachReview(file,toolSummary);
}
async function cleanupJournals({prisma,now=Date.now()}){
 if(!prisma?.runtimeStore?.findMany)return 0;
 const controlledCount=await require('./controlledCallRuntime').cleanupExpired({prisma,now});
 const rows=await prisma.runtimeStore.findMany({where:{key:{startsWith:'call-audit:v1:'},data:{path:['expiresAt'],lte:now}},select:{key:true},take:100});
 if(!rows.length)return controlledCount;
 const result=await prisma.runtimeStore.deleteMany({where:{key:{in:rows.map(r=>r.key)},data:{path:['expiresAt'],lte:now}}});return result.count+controlledCount;
}
module.exports={VERSION,MAX_BYTES,OBJECTIVES,keyFor,binding,scrub,eventsFrom,captureExchange,buildAudit,stripAudit,mergeAudits,summary,exportAudit,markdown,cleanupJournals,reviewAudit};
