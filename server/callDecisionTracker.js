'use strict';
// Passive projection of recorded controller rules and a separate matching read.
// Never infers a decision from transcript wording or supplies send authority.
const {createHash}=require('node:crypto');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().filter(k=>x[k]!==undefined).map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const STEPS=Object.freeze({requestType:'Understand the job',jobDetails:'Clarify the job',safetyConcern:'Check safety',
 pricingApproval:'Explain prices',name:'Get caller name',streetAddress:'Get work address',city:'Get work city',
 callbackNumber:'Confirm callback number',preferredStartDate:'Get work-start time',bestCallbackTime:'Get callback time',
 additions:'Check for extra details',additionText:'Collect extra details',message:'Take a message',recap:'Check details',permission:'Ask permission for both texts',
 handoffChoice:'Offer to take a message', recoveryChoice:'Offer help or stop',submission:'Submit the request',closed:'End the call'});
const FIELDS=Object.freeze({requestType:'Job type',jobDetails:'Work',name:'Name',streetAddress:'Address',city:'City',
 preferredStartDate:'Work start',bestCallbackTime:'Callback time',safetyConcern:'Safety answer',pricingDiscussed:'Prices discussed',
 message:'Message',callbackNumberConfirmed:'Callback number approved'});
const RULES=Object.freeze({callback_assent_accepted:'The caller agreed to use this number.',
 person_requested:'The caller asked for a person. A message was offered because this route has no transfer tool.',
 complaint_reported:'A complaint needs human review. The agent offered to take a message.',
 handoff_unavailable:'No transfer was possible and no message was sent.',
 message_requested:'The caller chose to leave a message. Permission to send it is still required.',
 detail_declined:'The caller declined a required detail. The request remains incomplete.',
 answer_saved:'The answer supplied a required detail.',work_intent_identified:'The caller identified the work they wanted.',
 name_readback_requested:'The name was uncertain, so the agent asked the caller to confirm it.',
 name_from_context:'The question was cut short in the transcript. The current reply gave a name while the agent was waiting for one.',
 name_corrected:'The caller supplied a correction instead of confirming the suggested name.',
 context_recovered:'The question was clipped. The reply fit the detail being requested and came right after the same question.',
 clarification_requested:'The caller asked for help or a pause. No new detail was saved.',
 name_readback_confirmed:'The caller confirmed the name the agent read back.',
 name_readback_retry:'The name still needed confirmation, so the agent asked for it again.',
 caller_correction_saved:'The caller gave a correction, so the recap needs confirmation.',work_correction_saved:'The caller corrected the job, so prices and the recap need another check.',
 safety_answer_accepted:'The caller reported no current hazard.',pricing_accepted:'The caller agreed to continue after hearing the prices.',
 no_additions:'The caller had nothing else to add.',more_details_requested:'The caller wanted to add another detail.',addition_saved:'The extra detail was recorded.',
 recovery_offered:'The system offered another try without submitting or ending the call.',
 recovery_resumed:'The caller chose to retry; the original question was asked again without saving that choice as an answer.',
 pricing_question_needed:'The pricing terms were verified. The system asked for a fresh answer because the continuation question was unconfirmed.',
 recovery_choice_needed:'The system is waiting for a choice to retry or stop; no detail or permission was assumed.',
 recovery_declined:'The caller chose to finish without submitting the request.',
 correction_clarification:'The correction was unclear; earlier details were kept and clarification was requested.',
 explanation_requested:'The caller asked what the question meant; the system explained it without counting a failed answer.',
 bounded_clarification:'The system could not confirm this detail, so it asked in simpler words.',
 clarification_limit:'The system could not confirm the required answer and stopped at its clarification limit; no request was submitted.',
 permission_completion_unproven:'A complete permission question and clear answer were not proven.',
 permission_unconfirmed:'Permission was still unproven after clarification, so submission stopped.',
 city_spelling_matched:'The spelling matched the saved city. The caller still needs to confirm all details.',
 details_confirmed:'The caller confirmed the readback. Permission for texting is still required.',
 preference_unavailable:'The timing preference remained unclear and was left unspecified.',
 fresh_permission:'The complete current permission question and clear answer were verified.',
 safety_stop:'The caller reported a hazard, so safety came first.',recording_objection:'The caller objected to recording, so the call stopped.',
 caller_cancelled:'The caller asked to stop.',text_permission_declined:'The caller declined the texts.',pricing_declined:'The caller declined to continue after pricing.',
 callback_declined:'This number was not approved for a callback.',next_missing_fact:'The controller selected the next missing detail.'});
const clean=x=>String(x??'').replace(/[\r\n\t]/g,' ').replace(/\s+/g,' ').trim().slice(0,180);
// Keep old audits readable when the decision policy changes.
const supportedRules = value => ['controlled-intake-v1','controlled-intake-v2','controlled-intake-v3','controlled-intake-v4','controlled-intake-v5'].includes(value);
function project(file){
 const versions={agentPlaybooks:[...new Set((file.policyReferences||[]).map(p=>p.agentVersion).filter(v=>typeof v==='string'&&/^[a-zA-Z0-9_:-]{1,100}$/.test(v)))],
  agentPromptHashes:[...new Set((file.policyReferences||[]).map(p=>p.hash).filter(v=>/^[a-f0-9]{64}$/.test(v||'')))],
  controllerRules:[],backendReleases:[],policyHashes:[]};
 const empty=status=>({version:1,status,steps:[],versions,unavailableExchanges:0,limitation:'No decision is reconstructed from caller words. Full details require a recorded rule and a matching saved revision.'});
 if(file.valuesExpired)return empty('expired');
 const frames=new Map((file.frames||[]).map(f=>[f.id,f])),steps=[],seen=new Set();let unavailable=0;
 for(const c of (file.captures||[]).filter(c=>c.source==='controlled_runtime'&&c.name==='manage_controlled_request').slice(0,80)){
  if(require('./callEventTimeline').rejection(c))continue;
  const d=c.database?.decision,input=(c.inputHistory||[]).map(id=>frames.get(id)).findLast(e=>e?.kind==='speech'&&e.role==='user')?.text;
  if(d?.version!==1||!supportedRules(d.rulesVersion)||d.policyVersion!==1||!Number.isSafeInteger(d.revision)||d.revision<1||d.revision>80
   ||d.revision!==c.database.revision||d.revision!==c.result?.revision||c.result?.ok!==true
   ||c.database.source!=='RuntimeStore controlled intake read'||!c.database.fields||typeof c.database.fields!=='object'||Array.isArray(c.database.fields)
   ||hash(c.database.fields)!==d.fieldsSha256||typeof d.callbackNumberConfirmed!=='boolean'||d.callbackNumberConfirmed!==c.database.controlState?.callbackNumberConfirmed
   ||!Object.hasOwn(STEPS,d.stepBefore)||!Object.hasOwn(STEPS,d.stepAfter)||!['advanced','stayed','stopped'].includes(d.outcome)
   ||d.outcome==='advanced'&&d.stepBefore===d.stepAfter||d.outcome==='stayed'&&d.stepBefore!==d.stepAfter||d.outcome==='stopped'&&d.stepAfter!=='closed'
   ||!Array.isArray(d.changedFields)||d.changedFields.some(k=>typeof k!=='string'||!Object.hasOwn(FIELDS,k))||typeof input!=='string'||hash(input.trim())!==d.inputHash){unavailable++;continue;}
  if(seen.has(d.revision))continue;seen.add(d.revision);
  const saved=d.changedFields.map(field=>({field,label:FIELDS[field],value:field==='callbackNumberConfirmed'
   ?c.database.controlState?.callbackNumberConfirmed:c.database.fields?.[field]})).filter(x=>typeof x.value==='string'||typeof x.value==='boolean')
   .map(x=>({...x,value:typeof x.value==='string'?clean(x.value):x.value}));
  const completeSave=saved.length===d.changedFields.length;
  const backendRelease=/^[a-f0-9]{40}$/.test(d.backendRelease||'')?d.backendRelease:null;
  const proof=d.diagnostics?.reason==='exchange_reconciled'?'A complete timed exchange replaced a partial request. ':d.questionEvidence==='conversation_update'?'A timed transcript confirmed the clipped question. '
   :d.questionEvidence==='speech_turn'?'Speech events matched the question to this reply. '
   :d.questionEvidence==='speech_progress'?'Speech progress confirmed the clipped question. ':'';
  steps.push({revision:d.revision,evidence:c.id,...(proof?{questionEvidence:d.questionEvidence}:{}),input:clean(input),inputTruncated:input.trim().length>180,stepBefore:d.stepBefore,stepAfter:d.stepAfter,
   from:STEPS[d.stepBefore],to:STEPS[d.stepAfter],outcome:d.outcome,rule:typeof d.rule==='string'&&Object.hasOwn(RULES,d.rule)?d.rule:null,
   why:Object.hasOwn(RULES,d.rule)?proof+RULES[d.rule]:'The reason was not recorded.',saved,saveState:completeSave?'matching_database_revision_observed':'incomplete_saved_values',
   savedSummary:!completeSave?'The saved change was not fully recorded.':saved.length?saved.map(x=>x.label+': '+(x.value===true?'yes':x.value===false?'no':x.value)).join('; '):'No caller detail changed.',
   observedAt:c.database.observedAt||null,decisionRecordedAt:d.recordedAt||null,backendRelease,
   captureRelease:/^[a-f0-9]{40}$/.test(c.backendRelease||'')?c.backendRelease:null,
   clarificationCount:Number.isSafeInteger(d.clarificationCount)&&d.clarificationCount>=0?d.clarificationCount:null,
   rulesVersion:d.rulesVersion,policyVersion:d.policyVersion??null,policySha256:/^[a-f0-9]{64}$/.test(d.policySha256||'')?d.policySha256:null,
   observedPhase:['intake','sending','closed'].includes(c.database.controlState?.phase)?c.database.controlState.phase:null});
 }
 steps.sort((a,b)=>a.revision-b.revision);
 for(const s of steps){if(!versions.controllerRules.includes(s.rulesVersion))versions.controllerRules.push(s.rulesVersion);
  if(s.backendRelease&&!versions.backendReleases.includes(s.backendRelease))versions.backendReleases.push(s.backendRelease);
  if(s.policySha256&&!versions.policyHashes.includes(s.policySha256))versions.policyHashes.push(s.policySha256);}
 const coverageComplete=steps.length>0&&!unavailable&&!file.truncated&&steps.every((s,i)=>s.revision===i+1&&s.rule&&s.saveState==='matching_database_revision_observed');
 return{...empty(steps.length?(coverageComplete?'recorded':'partial'):'not_recorded'),steps,unavailableExchanges:unavailable,coverageComplete,
  currentStep:steps.at(-1)?.observedPhase==='closed'?'End the call':steps.at(-1)?.to||'Not recorded'};
}
function highlights(tracker){
 const steps=tracker.steps||[],attention=steps.findLast(s=>s.outcome!=='advanced');
 const following=attention&&steps.find(s=>s.revision>attention.revision&&s.outcome==='advanced');
 const previous=attention&&steps.findLast(s=>s.revision<attention.revision&&s.outcome==='advanced');
 return [...new Map((attention?(following?[attention,following]:[previous,attention]):steps.slice(-2)).filter(Boolean).map(s=>[s.revision,s])).values()].sort((a,b)=>a.revision-b.revision);
}
module.exports={project,highlights,STEPS,RULES,supportedRules};
