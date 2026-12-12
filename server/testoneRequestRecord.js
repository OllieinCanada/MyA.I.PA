'use strict';
// Testone-only durable intake. This module has no provider/message client.
const crypto=require('node:crypto');
const {acceptsConfirmation,assessConfirmationHistory}=require('./callConfirmation');
const {TARGET,MODE,QUESTIONS,isTargetCall,missingIntake,normalizeTextConsent}=require('./testoneTextConsent');
const {requestFields}=require('./confirmedCallRequest');
const intakeRecovery=require('./testoneIntakeRecovery');
const TOOL='manage_testone_request',MARKER='TESTONE REQUEST RECORD V4';
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const keyFor=call=>'testone-intake:v1:'+hash(call.id);
const fail=code=>Object.assign(Error(code),{code});
const FIELDS=['name','requestType','jobDetails','streetAddress','city','message','preferredStartDate','bestCallbackTime','pricingDiscussed','safetyConcern'];
function enabled(context,call){return context?.businessId===TARGET.businessId&&isTargetCall(call)&&context.requestRecordMode===true&&context.textPermissionMode===MODE;}
function history(message){
 const rows=message?.artifact?.messages;if(!Array.isArray(rows)||!rows.length||rows.length>1000)throw fail('notification_record_history_required');
 const out=[];
 for(const row of rows){if(!['bot','assistant','user'].includes(row.role))continue;const content=row.message??row.content;if(typeof content!=='string'||content.length>20000)throw fail('notification_record_history_invalid');
 const role=row.role==='bot'?'assistant':row.role,time=row.time,end=row.endTime,prior=out.at(-1);
 // Only identical same-role, overlapping provider intervals are duplicate events.
 if(prior&&prior.role===role&&prior.content===content&&Number.isFinite(time)&&Number.isFinite(end)&&Number.isFinite(prior.time)&&Number.isFinite(prior.end)&&time<end&&prior.time<prior.end&&time<prior.end&&end>prior.time)continue;
 out.push({role,content,time:Number.isFinite(time)?time:null,end:Number.isFinite(end)?end:null});
 }return out;
}
const textHistory=message=>history(message).map(({role,content})=>({role,content}));
// Intake/recap needs an affirmative answer, not a command such as "send it".
const affirmative="(?:yes|yeah|yep|yup|sure|correct|that(?:['’]s| is) (?:correct|right))";
const YES=new RegExp("^\\s*(?:(?:uh+|um+)[\\s,.!]+)*"+affirmative+"(?:[\\s,.;:!]+(?:and[\\s,.;:!]+)?(?:"+affirmative+"|please|thanks|thank you))*[\\s,.!]*$",'i');
const recapApproval=text=>YES.test(text)||/^(?:yes|yeah|yep|sure)[\s,.!]+that works[.!\s]*$/i.test(text);
const sendApproval=text=>acceptsConfirmation(text,'Should I send this request to the team now?');
const CALLBACK_QUESTION='Can the team call you back on this number?';
const numberQuestion=text=>/can the team call you back on this number[?.]?$/i.test(String(text).trim());
// Ordinary callback suitability only. Never reuse this grammar for SMS consent.
const callbackAssent=text=>YES.test(text)||/^(?:(?:(?:yes|yeah|yep|sure)[\s,.!]+)?(?:(?:of )?course|you (?:can|may)|(?:you can |please )?use (?:this|the same) number))(?:[\s,.!]+(?:please|thanks|thank you))?[.!\s]*$/i.test(text);
function numberConfirmed(message){const h=history(message);let confirmed=false;
 for(let i=0;i<h.length;i++)if(h[i].role==='assistant'&&numberQuestion(h[i].content)){
 const next=h[i+1];if(next?.role==='user')confirmed=callbackAssent(next.content.trim());
 }return confirmed;
}
const TIMING_MARKER='TESTONE TIMING QUESTIONS V5';
const TIMING_QUESTIONS=Object.freeze({preferredStartDate:'When would you prefer the work to start?',bestCallbackTime:'When would you prefer a callback?'});
const timingQuestion=(key,text)=>{const question=String(text).trim().split(/[.!?]\s+/).at(-1);return key==='bestCallbackTime'?/\b(when|what time|good time|prefer)\b.*\b(call|callback)\b|\bcall\b.*\b(when|what time)\b/i.test(question)&&! /\b(work|job|installation|repair)\b.*\b(start|done|begin)\b/i.test(question):/(when|what date|which date|prefer).*(work|job|installation|repair).*(start|done|begin)|when.*(?:start|schedule).*work/i.test(question);};
const timingMention=(key,text)=>key==='bestCallbackTime'?/\b(call me|callback|call back)\b/i.test(text):/\b(work|job|installation|repair)\b.*\b(start|next week|tomorrow|date|asap)\b|\b(start|schedule)\b.*\b(work|job|installation|repair)\b/i.test(text);
// A whole optional-preference decline only. "No preference, except after six"
// and "I don't know the exact time, but after six" still contain a constraint.
const declined=text=>/^(?:no(?: thanks| thank you)?|(?:(?:i have )?no (?:specific |particular )?preference)(?: (?:for|about|on) (?:the )?(?:callback(?: time)?|work(?: start)?(?: date| time)?|date|time|either))?|(?:i )?don['’]?t have (?:a |any )?(?:specific |particular )?preference(?: (?:for|about|on) (?:the )?(?:callback(?: time)?|work(?: start)?(?: date| time)?|date|time|either))?|not sure|i(?:'m| am) not sure|(?:i )?don['’]?t (?:know|mind)(?: (?:the )?(?:date|time|when))?|(?:it )?doesn['’]?t matter|anytime|any time|whenever|skip(?: it)?|not provided)[.!\s]*$/i.test(text.trim());
const incomplete=text=>YES.test(text.trim())||/^(?:wait|hold on|one moment|um|uh|sorry|what|no)[.!?\s]*$/i.test(text.trim());
function timingProgress(row,message){
 if(!row.timingMode)return null;const h=history(message),out={...row.timing};
 for(const key of Object.keys(TIMING_QUESTIONS)){
  if(key==='preferredStartDate'&&row.fields.requestType==='message'){out[key]='not_applicable';continue;}
  if(out[key]==='not_applicable')out[key]='not_asked';
  if(!['answered','declined'].includes(out[key]))out[key]=h.some(r=>r.role==='assistant'&&timingQuestion(key,r.content))?'asked':'not_asked';
 }return out;
}
function updateTiming(row,patch,message){
 if(!row.timingMode)return row;const h=history(message),last=h.at(-1),question=h.slice(0,-1).findLast(r=>r.role==='assistant')?.content||'';
 const fields={...row.fields,...patch},timing=timingProgress({...row,fields},message);
 for(const key of Object.keys(TIMING_QUESTIONS)){
  if(timing[key]==='not_applicable'){fields[key]='Not provided';continue;}
  const supplied=Object.hasOwn(patch,key),asked=timingQuestion(key,question),explicit=timingMention(key,last?.content||'');
  const answer=last?.role==='user'&&(asked||explicit),refused=answer&&declined(last.content);
  if(supplied){
   if(!patch[key].trim()||!answer||incomplete(last.content)&&!refused||/^not provided$/i.test(patch[key].trim())&&!refused)throw Object.assign(fail('notification_record_timing_answer_unproven'),{field:key});
   if(refused)fields[key]='Not provided';
   timing[key]=refused?'declined':'answered';
  }else if(refused){fields[key]='Not provided';timing[key]='declined';}
  if(timing[key]==='not_asked'&&fields[key]==='Not provided')delete fields[key];
 }return{...row,fields,timing};
}
function missing(fields,number,timing){let list=missingIntake(fields);if(!fields.requestType)list.unshift('requestType');
 if(fields.requestType==='message'){if(!fields.message?.trim())list.push('message');}
 else for(const k of ['jobDetails','streetAddress','city'])if(!fields[k]?.trim())list.push(k);
 if(typeof fields.pricingDiscussed!=='boolean')list.push('pricingDiscussed');if(!number)list.push('callbackNumber');if(timing)for(const key of Object.keys(TIMING_QUESTIONS))if(!['answered','declined','not_applicable'].includes(timing[key]))list.push(key);return [...new Set(list)];}
function pendingFor(row,message){const pending=missing(row.fields,numberConfirmed(message),timingProgress(row,message));if(row.intakeRecoveryMode&&intakeRecovery.scopeFor(row,history(message))!=='clear'&&!pending.includes('jobDetails'))pending.unshift('jobDetails');return pending;}
function provenNextUpdate(row,message,pending){
 const key=pending[0];
 if(key==='callbackNumber')return history(message).some(r=>r.role==='assistant'&&numberQuestion(r.content))?{action:'update',expectedRevision:row.revision,fields:{}}:null;
 if(!row.timingMode||!Object.hasOwn(TIMING_QUESTIONS,key||''))return null;
 const last=history(message).at(-1);if(last?.role!=='user'||!last.content.trim()||last.content.length>1600)return null;
 // Reuse the actual save validator. This is a proposed update, never a write,
 // authorization, guessed preference or replacement for the incoming number.
 try{const candidate=updateTiming(row,{[key]:last.content.trim()},message);
  return{action:'update',expectedRevision:row.revision,fields:{[key]:candidate.fields[key]}};
 }catch{return null;}
}
const preparedInstruction=row=>row.intakeRecoveryMode?'Recap only these prepared fields, describing times as preferences. End that same turn with May I text the business these details and send you a confirmation? Ask this one question, then wait. Do not ask Is that right? or a separate caller-text question. Corrections require update and prepare again. Clear fresh approval permits one send for both texts.':'Recap only these prepared fields, describing times as preferences. Ask Is that right? Resolve corrections through update and prepare again. Then ask the existing explicit two-text permission question once. Clear approval permits one send.';
function reply(row,message,recoveryQuestion,allowNextUpdate=true){const number=numberConfirmed(message),timing=timingProgress(row,message),pending=pendingFor(row,message),recovery=intakeRecovery.status(row,history(message),pending),bounded=recovery&&(recovery.field==='city'||recovery.jobScope!=='clear'),nextUpdate=allowNextUpdate?provenNextUpdate(row,message,pending):null;return{ok:true,actionAttempted:false,revision:row.revision,fields:row.fields,...(timing?{timing,nextQuestion:timing[pending[0]]==='not_asked'?TIMING_QUESTIONS[pending[0]]||null:null}:{}),...(recovery?{intakeRecovery:recovery}:{}),...(bounded?{nextQuestion:recoveryQuestion??null}:{}),callbackNumberConfirmed:number,...(pending[0]==='callbackNumber'?{nextQuestion:history(message).some(r=>r.role==='assistant'&&numberQuestion(r.content))?null:CALLBACK_QUESTION}:{}),...(nextUpdate?{nextUpdate,...(pending[0]!=='callbackNumber'?{nextQuestion:null}:{})}:{}),...(row.fixtureFlow?.awaitingWork?{nextQuestion:null}:{}),...(row.fixtureFlow?{fixture:{name:row.fixtureFlow.fixture,intent:row.fixtureFlow.intent,symptom:row.fixtureFlow.symptom,jobDuty:row.fixtureFlow.jobDuty}}:{}),missingFields:pending,nextField:pending[0]||null,ready:!pending.length,prepared:!!row.prepared,...(row.prepared?{submissionArguments:row.prepared.args}:{}),
 instruction:row.prepared&&!pending.length?preparedInstruction(row):row.fixtureFlow?.awaitingWork?'The ceiling-fan work question was already asked. Wait for the completed work answer; do not repeat the question or guess a work type. Preserve other saved details.':bounded?intakeRecovery.instruction(recovery):pending[0]==='callbackNumber'?'callbackNumber is a server-derived check, not a writable field. Use nextUpdate exactly when returned to evaluate the completed caller answer. Ask nextQuestion only when non-null. If already asked, wait for the completed answer; do not repeat the number question or request another number to repair a tool error. An unclear answer permits one brief clarification, then pause. This does not grant text permission.':nextUpdate?'The completed caller preference is available. Use nextUpdate exactly to save it; preserve all other fields. Do not ask its timing question again. This does not grant text permission.':timing&&pending.length&&timing[pending[0]]==='asked'?'This timing question was already asked. Use nextUpdate exactly when returned to save the completed caller answer; otherwise let the caller finish or clarify an incomplete answer once. Do not repeat the question.':pending[0]==='pricingDiscussed'?'pricingDiscussed is assistant bookkeeping, not a caller question. Save false after a free installation quote. For repairs, follow the saved safety/pricing policy and save true only after those rates were actually explained. Preserve all collected caller answers.':pending.length?'Ask only the next missing item. Preserve collected answers; do not restart completed questions.':'Intake facts are present. Prepare before recap and notification permission. Optional timing stays Not provided unless the caller supplies a separate preference.'};}
function scope(context,call){return hash([context,call.id,call.customer?.number]);}
function assertAccess({authenticated,message,context,env,toolCall}){
 if(authenticated!==true||!enabled(context,message?.call)||context.eligible!==true||context.assistantId!==message.call.assistantId||context.phoneNumberId!==message.call.phoneNumberId||!/^\+[1-9]\d{7,14}$/.test(message.call.customer?.number||'')||env.SMS_AUTOMATIC_NOTIFICATION_ENABLED!=='true'||env.SMS_NOTIFICATION_DISPATCH_ENABLED!=='true')throw fail('notification_record_scope_refused');
 if(!Number.isSafeInteger(message.timestamp)||Date.now()-message.timestamp>60000||message.timestamp-Date.now()>5000||message.toolCallList?.length!==1||typeof toolCall?.id!=='string'||!toolCall.id)throw fail('notification_record_freshness_required');
}
async function locked(prisma,call,fn){if(!prisma?.$transaction||!prisma.runtimeStore)throw fail('notification_record_store_unavailable');return prisma.$transaction(async tx=>{await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${keyFor(call)}))::text`;return fn(tx);},{maxWait:500,timeout:3000});}
async function execute({prisma,authenticated,message,toolCall,readContext,env=process.env}){
 try{if(authenticated!==true||typeof readContext!=='function'||!isTargetCall(message?.call))throw fail('notification_record_scope_refused');const context=await readContext(message.call);assertAccess({authenticated,message,context,env,toolCall});if(toolCall.name!==TOOL)throw fail('notification_record_tool_invalid');
 const a=toolCall.parameters;if(!a||Object.keys(a).some(k=>!['action','expectedRevision','fields'].includes(k))||!['update','prepare','inspect'].includes(a.action)||!Number.isSafeInteger(a.expectedRevision)||a.expectedRevision<0)throw fail('notification_record_arguments_invalid');
 const patch=a.fields||{};if(typeof patch!=='object'||Array.isArray(patch)||Object.entries(patch).some(([k,v])=>!FIELDS.includes(k)||(k==='pricingDiscussed'?typeof v!=='boolean':typeof v!=='string'||v.length>1600))||a.action!=='update'&&Object.keys(patch).length)throw fail('notification_record_arguments_invalid');
 if(patch.requestType&&!['installation','new installation','new_installation','repair','maintenance','quote','message','service'].includes(patch.requestType))throw fail('notification_record_arguments_invalid');
 for(const k of ['bestCallbackTime','preferredStartDate'])if(typeof patch[k]==='string'&&/^(yes|no|okay|ok|yeah)[.!\s]*$/i.test(patch[k]))throw fail('notification_record_timing_invalid');
 if(patch.bestCallbackTime!==undefined&&!context.timingQuestionsMode){
 const h=history(message),at=h.findLastIndex(r=>r.role==='user'),utterance=h[at]?.content||'',question=h.slice(0,at).findLast(r=>r.role==='assistant')?.content||'';
 if(!/\b(call me|callback|call back)\b/i.test(utterance)&&!/(when|what time|good time|prefer).*(call|callback)|call.*(when|what time)/i.test(question))throw fail('notification_record_callback_preference_unproven');
 }
 // Await only a missing final answer to an already completed callback or
 // timing question. Never hold a database transaction while speech finalizes.
 // The same original identity, revision and send guards still run afterward.
 if(a.action==='update'){
  const h=history(message),last=h.at(-1);
  const callbackRefresh=!Object.keys(patch).length&&numberQuestion(last?.content);
  const timingAnswer=context.timingQuestionsMode&&Object.keys(TIMING_QUESTIONS).some(k=>Object.hasOwn(patch,k)&&timingQuestion(k,last?.content));
  if(last?.role==='assistant'&&(callbackRefresh||timingAnswer))
   message=await require('./testoneTimingHistory').timingHistory.wait({authenticated,message});
 }
 return await locked(prisma,message.call,async tx=>{
 const key=keyFor(message.call),saved=await tx.runtimeStore.findUnique({where:{key}});let row=saved?.data||{version:1,scope:scope(context,message.call),revision:0,expiresAt:Date.now()+3600000,fields:context.timingQuestionsMode?{}:{preferredStartDate:'Not provided',bestCallbackTime:'Not provided'},...(context.timingQuestionsMode?{timingMode:true,timing:{preferredStartDate:'not_asked',bestCallbackTime:'not_asked'}}:{}),...(context.intakeRecoveryMode?{intakeRecoveryMode:true,intakeRecovery:{}}:{}),operations:[],prepared:null};
 if(!Number.isFinite(row.expiresAt)||row.expiresAt<Date.now())throw fail('notification_record_expired');
 if(row.scope!==scope(context,message.call))throw fail('notification_record_scope_changed');
 const op=hash([toolCall.id,a]);const oldOp=row.operations.find(x=>x.id===toolCall.id);if(oldOp){if(oldOp.hash!==op)throw fail('notification_record_operation_conflict');return reply(row,message,undefined,false);}
 if(a.action==='inspect'||a.expectedRevision!==row.revision)return{...reply(row,message,undefined,a.action==='inspect'),ok:a.action==='inspect',errorCode:a.action==='inspect'?null:'notification_record_revision_changed'};
 if(row.revision>=100)throw fail('notification_record_update_limit');
 let fixtureAction;const beforeUpdate=row;
 if(a.action==='update'){row=row.timingMode?{...updateTiming(row,patch,message),prepared:null}:{...row,fields:{...row.fields,...patch},prepared:null};}
 if(a.action==='update'&&row.intakeRecoveryMode){const fixture=intakeRecovery.fixtureTurn(row,beforeUpdate,history(message));row=intakeRecovery.rememberJob(fixture.row,history(message));fixtureAction=fixture.action;}
 const pending=pendingFor(row,message);let recoveryQuestion;
 if(a.action==='update'&&row.intakeRecoveryMode){const recovery=intakeRecovery.advance(row,history(message),pending);row=recovery.row;recoveryQuestion=recovery.nextQuestion;}
 if(a.action==='prepare'&&pending.length)return{...reply(row,message),ok:false,errorCode:'notification_record_intake_required'};
 if(a.action==='prepare'){
 const args={...row.fields,workDetailsConfirmed:true,businessName:context.businessName};
 requestFields(args,context,message.call); // Same validator used by durable request capture.
 const h=textHistory(message);row.prepared={args,historyHash:hash(h),historyLength:h.length,at:message.timestamp};
 }
 const fresh=await readContext(message.call);assertAccess({authenticated,message,context:fresh,env,toolCall});if(scope(fresh,message.call)!==row.scope)throw fail('notification_record_scope_changed');
 row={...row,revision:row.revision+1,operations:[...row.operations,{id:toolCall.id,hash:op}]};
 if(saved)await tx.runtimeStore.update({where:{key},data:{data:row}});else await tx.runtimeStore.create({data:{key,data:row}});
 return{...reply(row,message,recoveryQuestion),...(fixtureAction?{fixtureAction,nextQuestion:fixtureAction.question,instruction:intakeRecovery.fixtureInstruction(fixtureAction)}:{}),...(row.prepared?{submissionArguments:row.prepared.args}:{}),...(row.prepared?{instruction:preparedInstruction(row)}:{} )};
 });
 }catch(e){const guidance={notification_record_arguments_invalid:'Every action, including inspect, requires expectedRevision: use the latest returned revision, or 0 before any saved result. Use only declared intake fields. callbackNumber, rawPhoneNumber and callbackNumberConfirmed are not writable fields. For a callback-number answer use update with fields {} and the current revision; do not ask the caller for another number to repair a schema error. Inspect once if state is unclear; if still unsuccessful, pause without claiming a follow-up.',notification_record_timing_answer_unproven:'The supplied timing lacks matching spoken question/answer evidence in this request. Preserve saved fields; do not blame the phone number, promise a callback, or claim the preference was saved. Inspect once after speech history settles and use nextUpdate exactly when returned. Do not repeat a question with a completed answer. Let an unfinished caller answer finish; if it still cannot be verified, pause rather than loop.'};return{ok:false,actionAttempted:false,...(guidance[e.code]?{instruction:guidance[e.code]}:{}),...(Object.hasOwn(TIMING_QUESTIONS,e.field||'')?{field:e.field}:{}),errorCode:/^notification_/.test(e.code||'')?e.code:'notification_record_unavailable'};}
}
async function preparedArguments({prisma,message,context,provided}){
 const row=(await prisma.runtimeStore.findUnique({where:{key:keyFor(message.call)}}))?.data;
 if(!row||!Number.isFinite(row.expiresAt)||row.expiresAt<Date.now()||row.scope!==scope(context,message.call)||!row.prepared||message.timestamp-row.prepared.at>60000||row.prepared.at>message.timestamp)throw fail('notification_record_prepare_required');
 const h=textHistory(message),length=row.prepared.historyLength;
 if(h.length<length||hash(h.slice(0,length))!==row.prepared.historyHash)throw fail('notification_record_history_changed');
 // Any new caller detail, correction, question, refusal or incomplete answer invalidates preparation.
 const suffix=h.slice(length);
 // The verified recovery route now recaps and asks permission in one turn.
 // Bind it to the prepared prefix, a nonempty declarative recap, the complete
 // existing two-text question and its fresh answer. Legacy in-flight calls
 // can still finish their already-issued separate recap/permission sequence.
 const question=suffix.findLastIndex(r=>r.role==='assistant'&&QUESTIONS.some(q=>r.content.trim().toLowerCase().endsWith(q.toLowerCase())));
 const spoken=question>=0?suffix[question].content.trim():'';
 const clause=QUESTIONS.find(q=>spoken.toLowerCase().endsWith(q.toLowerCase()));
 const recapText=clause?[...suffix.slice(0,question).filter(r=>r.role==='assistant').map(r=>r.content),spoken.slice(0,-clause.length)].join(' ').trim():'';
 const source=history(message).slice(length).map(({role,content,time,end})=>({role,content,...(Number.isFinite(time)?{time}:{}),...(Number.isFinite(end)?{endTime:end}:{})}));
 const single=row.intakeRecoveryMode&&recapText&&!recapText.includes('?')
  &&!suffix.slice(0,question).some(r=>r.role==='user')
  &&assessConfirmationHistory(normalizeTextConsent(suffix,message.call.customer.number,source)).allowed
  &&suffix.slice(question+1).filter(r=>r.role==='user').every(r=>sendApproval(r.content.trim()));
 const recap=suffix.findIndex(r=>r.role==='assistant'&&/is that (right|correct)[?.]?$/i.test(r.content.trim()));
 if(!single){
  if(recap<0||suffix[recap+1]?.role!=='user'||!recapApproval(suffix[recap+1].content.trim()))throw fail('notification_record_recap_required');
  if(suffix.some((r,i)=>r.role==='user'&&i!==recap+1&&!sendApproval(r.content.trim())))throw fail('notification_record_prepare_required');
 }
 for(const k of FIELDS)if(provided[k]!==undefined&&provided[k]!==row.prepared.args[k])throw fail('notification_record_fields_changed');
 return {args:{...row.prepared.args},revision:row.revision};
}
function toolDefinition(){return{type:'function',function:{name:TOOL,description:'Testone private intake record. No notifications. After each completed caller answer use update to save changed fields only. Use returned revision; inspect on a revision conflict. Before recap/permission use prepare with no fields. Corrections require update then prepare again. Never infer callback timing from work timing. Never call send until prepared and separately approved.',parameters:{type:'object',additionalProperties:false,required:['action','expectedRevision'],properties:{action:{type:'string',enum:['update','prepare','inspect']},expectedRevision:{type:'integer',minimum:0},fields:{type:'object',additionalProperties:false,properties:Object.fromEntries(FIELDS.map(k=>[k,{type:k==='pricingDiscussed'?'boolean':'string'}]))}}}}};}
const quietToolDefinition=()=>({...toolDefinition(),messages:[{type:'request-start',content:''}]});
module.exports={TIMING_MARKER,TIMING_QUESTIONS,quietToolDefinition,TOOL,MARKER,enabled,execute,preparedArguments,toolDefinition,history,numberConfirmed,missing,keyFor};
