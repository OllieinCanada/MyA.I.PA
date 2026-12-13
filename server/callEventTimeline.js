'use strict';
// Evidence projection only. No model reasoning, provider calls, saves or retries.
const tracker=require('./callDecisionTracker');
const {sameSpokenQuestion}=require('./spokenQuestionMatch');
const {isDeepStrictEqual:equal}=require('node:util');
const REJECTIONS=Object.freeze({
 controlled_answer_question_mismatch:'The question in the received transcript did not match the question the controller was waiting for. This answer was not saved.',
 controlled_final_transcript_pending:'A completed caller answer had not been corroborated by the required provider event. This attempt did not save it.',
 controlled_submission_requires_inspection:'An earlier submission already needs receipt inspection. This attempt was blocked to prevent a duplicate.',
 controlled_turn_limit:'The call reached its configured step limit. This attempt did not save another answer.'});
const states=new Set(['delivered','failed','accepted','pending','not_submitted','disabled','needs_number','unconfirmed']);
const full=text=>typeof text==='string'?text.slice(0,5000):null;
const iso=n=>Number.isFinite(n)&&n>1e12&&n<1e13?new Date(n).toISOString():null;
const time=e=>e?.providerTime??Date.parse(e?.at||'');
const identity=e=>Number.isFinite(time(e))?JSON.stringify([time(e),e.role,e.text]):null;
const notSentRules=new Set(['clarification_limit','caller_cancelled','text_permission_declined','recording_objection','pricing_declined','callback_declined','safety_stop']);
function rejection(c){
 const r=c.rejection;
 return c.source==='controlled_runtime'&&c.name==='manage_controlled_request'&&!c.result&&r?.version===1
  &&Object.hasOwn(REJECTIONS,r.code)&&c.handlerFailure?.code===r.code&&r.stage==='before_intake_write'
  &&r.dispatchInvoked===false&&(r.httpStatus===409||r.httpStatus===200&&r.code==='controlled_final_transcript_pending'&&['waiting','stopped_waiting'].includes(r.outcome))?r:null;
}
// A timeless model request is linked only by its original full input, one
// timed provider turn, an earlier timed version and an unchanged scoped save.
function resolveUntimed(c,answer,question,speech,accepted,captures,frames){
 if(identity(answer)||!rejection(c)||c.rejection.code!=='controlled_final_transcript_pending')return null;
 const {extendsAnswer}=require('./controlledTurnEvidence'),matches=[];
 for(const s of accepted.values()){
  const prior=captures.find(x=>x.id===s.evidence),h=(prior?.inputHistory||[]).map(id=>frames.get(id)).filter(x=>x?.kind==='speech');
  const a=h.findLast(x=>x.role==='user'),q=h.slice(0,h.lastIndexOf(a)).findLast(x=>x.role==='assistant');
  if(!identity(a)||!identity(q)||!extendsAnswer(a.text,answer?.text)||s.revision!==c.database?.revision
   ||c.database?.source!=='RuntimeStore controlled intake read'||!equal(c.database.fields,prior.database.fields))continue;
  for(const [i,e]of speech.entries()){
   const pq=speech.slice(0,i).findLast(x=>x.role==='assistant'),at=Date.parse(c.receivedAt||'');
   if(e.role==='user'&&e.text===answer.text&&pq?.text===question?.text&&e.providerTime===a.providerTime&&pq.providerTime===q.providerTime
    &&(pq.text===q.text||extendsAnswer(q.text,pq.text))&&e.providerEndTime>=a.providerEndTime&&at>=e.providerEndTime&&at-e.providerEndTime<=5000)
    matches.push({answer:e,question:pq,anchor:s,evidence:prior.id});
  }
 }
 return matches.length===1?matches[0]:null;
}
function delivery(file,steps,rows){
 const captures=file.captures||[],latest=steps.at(-1),last=rows.at(-1),failed=last?.decision.status==='rejected'?last:null;
 const capture=failed&&captures.find(c=>c.id===failed.id),r=capture&&rejection(capture),db=capture?.database;
 const noSendCaptures=!captures.some(c=>/^send_call_summaries_/i.test(c.name||'')||c.result?.notificationResult);
 const observedNoSend=Boolean(!file.truncated&&noSendCaptures&&latest&&
  (notSentRules.has(latest.rule)&&latest.observedPhase==='closed'
   ||r&&(r.revision===latest.revision||last.linkage?.anchorCapture===latest.evidence)&&db?.revision===latest.revision&&db.source==='RuntimeStore controlled intake read'
    &&db.controlState?.phase==='intake'&&!db.prepared&&last.saved.state==='not_saved'&&last.saved.revision===latest.revision
    &&['FAILED','ABANDONED','MISSED'].includes(file.call?.status)));
 const trace=tracker.project(file),notAttempted=observedNoSend&&trace.coverageComplete;
 const send=captures.findLast(c=>c.result?.notificationResult)?.result.notificationResult;
 const legs={};
 for(const leg of ['owner','customer']){
  const n=file.notifications?.[leg],value=send?.[leg];
  let state=states.has(n?.state)?n.state:'unconfirmed',source='saved_notification_evidence';
  if(state==='delivered'&&n.receiptStatus!=='delivered')state='unconfirmed';
  if(['unconfirmed','pending'].includes(state)&&value?.sent===true&&/^(?:SM|MM)[a-f0-9]{32}$/i.test(value.messageId||'')){state='accepted';source='recorded_backend_send_result';}
  if(state==='unconfirmed'&&notAttempted){state='not_attempted';source='verified_controller_stop_before_submission';}
  const error=/^[a-z0-9_-]{1,80}$/i.test(String(n?.errorCode||''))?String(n.errorCode):null;
  legs[leg]={state,source,label:({delivered:'Delivered: carrier receipt confirms it.',failed:error?'Failed: reported error '+error+'. See the full record.':'Failed: no detailed error code was retained.',accepted:'Accepted by messaging provider; delivery not yet proven.',pending:'Delivery is pending.',not_attempted:'Not attempted: the call stopped before submission.',not_submitted:'No submission recorded for this recipient.',disabled:'Disabled by policy.',needs_number:'A confirmed number is missing.',unconfirmed:'Unknown: matching send or delivery evidence is missing.'})[state],
   receiptStatus:n?.receiptStatus||null,errorCode:n?.errorCode||null,receiptAt:n?.receiptAt||null};
 }
 const documents={};
 for(const kind of ['pdf','record']){
  const m=file.reportDelivery?.[kind];
  const acknowledged=m?.state==='accepted'&&m.documentAcknowledged===true&&Number.isSafeInteger(m.providerMessageId)&&m.providerMessageId>0;
  documents[kind]=m?{...m,state:m.state==='accepted'&&!acknowledged?'unconfirmed':m.state,documentAcknowledged:acknowledged,label:acknowledged?'Telegram acknowledged the attachment; opening is not proven.':m.state==='pending'?'Attachment queued; acceptance is not yet proven.':'Attachment outcome needs checking.'}
   :{state:'unknown',documentAcknowledged:false,label:'No attachment receipt is available in this snapshot.'};
 }
 return {...legs,telegram:documents};
}
function project(file={}){
 const empty={version:1,status:file.valuesExpired?'expired':'not_recorded',turns:[],coverage:{completeForRetainedEvidence:false,unlinkedAnswers:0,truncated:Boolean(file.truncated)},
  limitations:['Agent and caller words come from provider transcripts, not independently reviewed audio.','Save times are observations, not database commit timestamps.','Provider acceptance is separate from delivery and reading.']};
 if(file.valuesExpired)return empty;
 const t=tracker.project(file),accepted=new Map(t.steps.map(s=>[s.evidence,s])),frames=new Map((file.frames||[]).map(e=>[e.id,e]));
 const speech=(file.providerEvents||[]).filter(e=>e.kind==='speech'),turns=[],linked=new Set();
 const words=e=>e?{text:full(e.text),at:e.at||iso(e.providerTime),endAt:iso(e.providerEndTime),evidence:e.id,source:'provider_transcript',audioVerified:false}:null;
 for(const c of (file.captures||[]).slice(0,320)){
  if(c.source!=='controlled_runtime'||c.name!=='manage_controlled_request')continue;
  const history=(c.inputHistory||[]).map(id=>frames.get(id)).filter(e=>e?.kind==='speech');
  let answer=history.findLast(e=>e.role==='user');const i=history.lastIndexOf(answer);let question=history.slice(0,i).findLast(e=>e.role==='assistant');
  const resolved=resolveUntimed(c,answer,question,speech,accepted,file.captures||[],frames);
  if(resolved){answer=resolved.answer;question=resolved.question;}
  const s=accepted.get(c.id),r=rejection(c),key=identity(answer);if(key)linked.add(key);
  const anchor=r&&(resolved?.anchor||[...accepted.values()].find(s=>s.revision===r.revision)),anchorCapture=anchor&&(file.captures||[]).find(c=>c.id===anchor.evidence);
  const safeDb=r&&anchor&&c.database?.revision===anchor.revision&&c.database.source==='RuntimeStore controlled intake read'
    &&equal(c.database.fields,anchorCapture?.database.fields);
  const decision=s?{status:s.outcome==='stopped'?'stopped':s.outcome==='stayed'?'stayed':'accepted',rule:s.rule,why:s.why,evidence:c.id,at:s.decisionRecordedAt}
   :r?{status:r.outcome==='waiting'?'waiting':r.outcome==='stopped_waiting'?'stopped':'rejected',rule:r.code,
    why:r.outcome==='waiting'?'Waiting for the completed answer; this attempt did not save or send.':r.outcome==='stopped_waiting'?'The complete answer stayed unverified after three waits, so the call stopped without a new save or send.':REJECTIONS[r.code],evidence:c.id,httpStatus:r.httpStatus,at:c.responseCapturedAt}
    :{status:'unknown',rule:null,why:'No matching recorded decision and saved revision were available.',evidence:c.id};
  const saved=s?{state:s.saveState==='matching_database_revision_observed'?'verified':'unknown',revision:s.revision,changes:s.saved,
    fields:c.database.fields,summary:s.savedSummary,observedAt:s.observedAt,source:c.database.source}
   :r?{state:'not_saved',revision:safeDb?c.database.revision:null,changes:[],fields:safeDb?c.database.fields:null,
    summary:safeDb?'This answer was not saved. Earlier details match the saved record.':'This attempt did not save the answer; earlier saved values could not be independently matched.',observedAt:safeDb?c.database.observedAt:null,
    source:safeDb?c.database.source:'No independent saved snapshot for this rejection.'}
    :{state:'unknown',changes:[],summary:'Saving this answer could not be verified.'};
  const nextText=s?full(c.result.nextQuestion):safeDb?full(c.database.controlState?.pendingQuestion):null;
  const after=Number.isFinite(answer?.providerEndTime)?answer.providerEndTime:time(answer);
  const answerIndex=key?speech.findIndex(e=>identity(e)===key):-1;
  const following=answerIndex>=0?speech.slice(answerIndex+1):[],end=following.findIndex(e=>e.role==='user');
  const nextSpeech=following.slice(0,end<0?following.length:end).find(e=>e.role==='assistant'&&time(e)>=after&&sameSpokenQuestion(e.text,nextText));
  const differentSpeech=following.slice(0,end<0?following.length:end).find(e=>e.role==='assistant'&&time(e)>=after);
  const next={step:s?.to||null,question:nextText,state:r?r.outcome==='waiting'?'waiting':r.outcome==='stopped_waiting'?'stopped':'blocked':nextSpeech?'transcript_observed':nextText&&differentSpeech?'different_transcript':nextText?'planned_not_observed':'unknown',
   explanation:r?r.outcome==='waiting'?'No spoken reply was returned while waiting for completion.':r.outcome==='stopped_waiting'?'A polite closing was selected after the bounded wait; audible playback is not proven.':'No next reply was returned by this rejected attempt.':nextSpeech?'The next line appears in the provider transcript.':differentSpeech?'The next agent transcript differs from the planned line.':nextText?'The backend selected this line; later speech is not proven.':'Next-step evidence is missing.',speech:words(nextSpeech||differentSpeech)};
  const recordedTurn=c.database?.decision?.turn,computed=require('./controlledTurnEvidence').anchor(history.map(e=>({role:e.role,content:e.text,time:e.providerTime,endTime:e.providerEndTime})));
  const previous=s&&computed&&recordedTurn?.version===1&&computed.id===recordedTurn.id
   &&[...accepted.values()].find(p=>p.revision===recordedTurn.refinesRevision&&p.revision<s.revision);
  const previousCapture=previous&&(file.captures||[]).find(x=>x.id===previous.evidence),previousHistory=(previousCapture?.inputHistory||[]).map(id=>frames.get(id)).filter(e=>e?.kind==='speech');
  const previousTurn=require('./controlledTurnEvidence').anchor(previousHistory.map(e=>({role:e.role,content:e.text,time:e.providerTime,endTime:e.providerEndTime})));
  const refined=previous&&previousTurn?.id===computed.id&&require('./controlledTurnEvidence').extendsAnswer(previousHistory.findLast(e=>e.role==='user')?.text,answer?.text);
  turns.push({id:c.id,question:words(question),answer:words(answer),decision,saved,next,
   ...(refined?{refines:{revision:previous.revision,capture:previous.evidence,source:'recorded_turn_identity_and_matching_saved_revisions'}}:{}),
   ...(resolved?{linkage:{source:'original_input_timed_provider_turn_and_saved_anchor',anchorCapture:resolved.evidence}}:{}),
   expected:r?{field:r.expectedField,question:full(r.expectedQuestion),revision:r.revision,source:r.expectedQuestionSource}:null,
   receivedAt:c.receivedAt,respondedAt:c.responseCapturedAt,backendRelease:c.backendRelease||null,
   order:Number.isFinite(time(answer))?time(answer):Date.parse(c.receivedAt||'')});
 }
 // Keep terminal or late caller turns that have no captured backend attempt.
 // Never reconstruct their acceptance, failure cause or saved values.
 for(const [i,e]of speech.entries())if(e.role==='user'&&(!identity(e)||!linked.has(identity(e)))){
  turns.push({id:'unlinked-'+e.id,question:words(speech.slice(0,i).findLast(q=>q.role==='assistant')),answer:words(e),
   decision:{status:'unknown',rule:null,why:'This answer is in the final transcript, but its backend decision was not captured.'},
   saved:{state:'unknown',changes:[],summary:'No save is assumed for this answer.'},next:{state:'unknown',explanation:'Next step not linked to a backend decision.'},order:time(e)});
 }
 turns.sort((a,b)=>(Number.isFinite(a.order)?a.order:Infinity)-(Number.isFinite(b.order)?b.order:Infinity));
 const unlinkedAnswers=turns.filter(t=>t.decision.status==='unknown').length;
 const missingReasons=turns.filter(t=>!t.decision.rule).length;
 const result={...empty,status:turns.length?'recorded':'not_recorded',turns,coverage:{completeForRetainedEvidence:Boolean(turns.length&&!unlinkedAnswers&&!missingReasons&&!file.truncated),unlinkedAnswers,missingReasons,truncated:Boolean(file.truncated)}};
 result.delivery=delivery(file,t.steps,turns);
 return result;
}
function highlights(timeline){
 const turns=timeline.turns||[],attention=turns.findLast(t=>t.refines||['rejected','unknown','stopped','stayed','waiting'].includes(t.decision.status));
 if(!attention)return turns.slice(-2);
 const at=turns.indexOf(attention),next=turns.slice(at+1).find(t=>t.decision.status==='accepted'),previous=turns.slice(0,at).findLast(t=>t.decision.status==='accepted');
 return [...new Map((next?[attention,next]:previous?[previous,attention]:[attention]).map(t=>[t.id,t])).values()];
}
function recordLink(file,audience='admin'){
 if(file.demonstration)return 'full-record.txt';
 if(!Number.isSafeInteger(file.call?.id)||file.call.id<1)return null;
 return 'https://api.myaipa.ca/api/'+(audience==='customer'?'customer/dashboard':'admin')+'/calls/'+file.call.id+'/audit?format=markdown';
}
module.exports={REJECTIONS,rejection,project,highlights,recordLink};
