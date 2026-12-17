'use strict';
// A bounded call brief. The separate record retains the full evidence.
const {scrub}=require('./callConversationAudit');
const checksById=new Map(require('./callGuardrailCatalog').map(check=>[check.id,check]));
const LABELS={
 CALLER_EXIT_DURING_INTAKE:['The caller left before intake finished','The agent still needed an answer. We do not know why the caller left.','Check the last question and the end of the recording.'],
 CALLER_EXIT_EVIDENCE_INCOMPLETE:['The call ended with steps missing','We cannot tell which answers were saved before the caller left.','Check the last saved step and any replies that could not be matched.'],
 CONTROLLED_TURN_REJECTED:['An answer was blocked before saving','The recorded backend guard rejected this attempt. The connected timeline shows its exact question, answer and reason.','Read the blocked step and its full record before another test.'],
 DECISION_TRACKING_UNVERIFIED:['Some step records could not be checked','A recorded rule or a matching saved-value check is missing. We have not guessed why the system moved or stayed.','Open the full record and compare the decision with its saved revision and values.'],
 CONTROLLED_REPLY_FAILED:['The AI stopped after your answer','The call connected, but the provider could not get the next AI reply. This call did not finish successfully.','Inspect the controller error before another test. Saved answers and text delivery must be checked separately.'],
 CONTROLLED_FAILURE_DETAIL_UNAVAILABLE:['The exact cause still needs checking','The ending code tells us which part failed, but no matching backend error was saved in this audit.','Read the call-linked provider error and backend diagnostic before choosing a repair.'],
 ASSISTANT_SETUP_FAILED:['The AI receptionist could not connect','The provider reported an assistant setup failure. A spoken fallback message does not prove an AI conversation started.','Check the assistant response and provider rejection detail. Do not assume missing caller words or replay old texts.'],
 BACKEND_RESULT_UNAVAILABLE:['A captured step has no matching reply','The input was retained, but its backend response was not. Success, failure and retry permission remain unverified.','Read the captured step and any handler error; do not resend from a missing reply.'],
 DATABASE_OBSERVATION_UNAVAILABLE:['Saved values were not independently checked','Tool inputs were retained, but no separate scoped database snapshot was available. A reply alone does not prove a save.','Compare the submitted values with a fresh authorized database observation.'],
 SPOKEN_EXCHANGE_UNAVAILABLE:['Speaker-by-speaker transcript is unavailable','No structured spoken turns were supplied. Any plain transcript remains in the full record.','Inspect the retained transcript and provider event coverage before judging the conversation.'],
 EVIDENCE_LIMIT_REACHED:['Some evidence exceeded its retention limit','An event or size limit clipped the evidence. This report cannot claim a complete record.','Read the full record\'s coverage notes and obtain the missing portion if still retained.'],
 RECAP_CITY_NOT_MATCHED:['The recap and submitted city need checking','The city passed to the sending step was not found in the last recap. Check the quoted location and submitted value.','Compare the city words and submitted city in the full record; do not silently replace either.'],
 START_PREFERENCE_INFERRED:['Availability was turned into an ASAP request','The caller asked when someone was available; the tool submitted ASAP without that preference being stated.','Keep availability questions separate from the caller\'s preferred work-start answer.'],
 BACKEND_INPUT_NOT_CAPTURED:['An original application input is missing','The transcript exists, but this step has no original backend capture. Its later result cannot prove what was saved.','Inspect the named application step in the full record; do not infer lost transcript or resend.'],
 ORIGINAL_BACKEND_EVIDENCE_UNAVAILABLE:['Original save evidence was not retained','The conversation can be reviewed, but the original application exchange cannot be independently reconstructed.','Compare the retained transcript and current saved values; label the missing earlier evidence explicitly.'],
 WAITING_NARRATION:['Tool work was spoken aloud','The agent added a waiting or sending phrase where the call policy requires silent tool work.','Keep the tool step silent; compare the surrounding answer and next spoken line.'],
 CONTROLLED_INTAKE_PAUSED:['An answer stayed unclear','Earlier answers were kept, but the request paused after its clarification limit.','Compare the caller words with the missing field. Nothing was submitted by this pause.'],
 CONTROLLED_PERMISSION_UNPROVEN:['Text permission could not be verified','The speech events did not prove a complete current permission exchange.','Check the question, interruption events and final answer. Do not count setup texts or resend.'],
 CLEAR_CALLBACK_ASSENT_UNRECOGNIZED:['The callback answer was missed','The caller said yes, but the callback answer stayed "not confirmed".','Check the callback-answer parser and the original input history.'],
 UNSUPPORTED_INTAKE_FIELD:['The save used the wrong field','The tool used a field name that the saved-record rules do not allow.','Use the declared field name; inspect the saved revision before retrying.'],
 ACK_DATABASE_MISMATCH:['The save reply and database disagree','The reply and a separate database read show different values at the same revision.','Compare the exact reply with the saved record.'],
 MULTIPLE_QUESTIONS:['The assistant may have asked two questions','The transcript has more than one question before the caller answers. Audio needs checking.','Listen to this turn; check whether it was one or two spoken requests.'],
 REPEATED_QUESTION_AFTER_REPLY:['A question may have been repeated','The same question appears again after a caller reply. A correction may explain it.','Check the reply, tool error and recording before changing the script.'],
 KNOWN_WORK_ASKED_AGAIN:['Known ceiling-fan work was asked again','The caller already described a repair, but the next turn asked about that work again.','Check the saved fixture, work type and next missing step.'],
 KNOWN_FIXTURE_INTENT_MISMATCH:['The saved job does not match the words','Clear repair or installation words do not match the saved job type.','Compare requestType and jobDetails with the caller quote.'],
 ANSWER_ABSENT_FROM_TOOL_HISTORY:['The answer was missing from the tool input','The input ended before the caller answer arrived. A later transcript is separate evidence.','Compare tool-input time with the completed caller turn.'],
 INTAKE_INCOMPLETE_AT_END:['The request was still missing answers','Some required answers were missing when the call ended. A hangup or safety stop may explain it.','Check missing fields and the end of the recording.'],
 TOOL_REJECTED:['A tool step was refused','The backend refused this step. This can be a correct permission or input check.','Read the exact error and the original tool input in call details.'],
 TEXT_DELIVERY_FAILED:['A text failed','The saved send result or carrier receipt reports failure. Acceptance alone is not delivery.','Check the receipt and error. Do not resend automatically.'],
 TEXT_DELIVERY_UNVERIFIED:['Text delivery is not confirmed','The available receipt does not prove that this text arrived.','Check the current carrier receipt in call details.'],
 APPROVAL_WITHOUT_SEND_REQUEST:['Permission had no matching send request','The transcript looks approved, but no matching send request was observed.','Check the original tool history and dispatch result.']
};
const order={fail:0,review:1,unknown:2,pass:3};
function uncertainty(file){
 const confidence='Speech confidence: not recorded in this audit; no score is assumed.';
 const rule='Expected: ask one missing fact; pause at the configured clarification limit.';
 if(file.valuesExpired)return[confidence,'Unclear: retained caller evidence has expired.','Handling: unavailable after expiry.','Rule check: unknown; expired evidence cannot prove correct handling.',rule];
 const flags=(file.findings||[]).filter(f=>f.status!=='pass');
 const has=code=>flags.some(f=>f.code===code);
 const latest=(file.captures||[]).filter(c=>c.database).sort((a,b)=>b.database.revision-a.database.revision)[0]?.database;
 const recovery=latest?.controlState?.intakeRecovery;
 const valid=Boolean(recovery&&typeof recovery==='object'&&!Array.isArray(recovery)&&Object.values(recovery).every(v=>v&&typeof v==='object'&&Number.isSafeInteger(v.attempts)&&v.attempts>=0&&v.attempts<=100&&typeof v.paused==='boolean'));
 const counters=valid?Object.values(recovery):[];
 const attempts=counters.reduce((n,v)=>n+v.attempts,0),paused=counters.some(v=>v.paused===true);
 const unclear=has('ANSWER_ABSENT_FROM_TOOL_HISTORY')?'Unclear: the completed answer was absent from the received tool history.'
  :has('KNOWN_WORK_ASKED_AGAIN')?'Unclear: known work was treated as needing another work question.'
  :has('INTAKE_INCOMPLETE_AT_END')?'Unclear: the request still had missing answers at call end.'
  :'Unclear: no specific uncertainty was established by the recorded rules.';
 const handling=latest?.controlState?.intakeRecoveryMode===true&&valid
  ?`Handling: ${attempts} recorded clarification step(s); ${paused?'pause recorded':'no pause recorded'}.`
  :'Handling: clarification counters and pause state were not recorded.';
 const check=flags.some(f=>['MULTIPLE_QUESTIONS','REPEATED_QUESTION_AFTER_REPLY','KNOWN_WORK_ASKED_AGAIN'].includes(f.code))
  ?'Rule check: needs review; extra or repeated questions were flagged.'
  :'Rule check: unknown; a complete clarification sequence was not verified.';
 return[confidence,unclear,handling,check,rule];
}
function text(value,limit=180){
 return String(scrub(String(value??''))).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[–—]/g,'-')
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[email hidden]').replace(/\+\d{10,15}\b|\b(?:1[- .]?)?(?:\(\d{3}\)|\d{3})[- .]\d{3}[- .]\d{4}\b|\b1?\d{10}\b/g,'[number hidden]')
  .replace(/[^\x20-\x7e]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
}
function issueEvidence(file,flag){
 if(flag.code==='DECISION_TRACKING_UNVERIFIED')return 'A step record is missing or did not match its saved-value check.';
 if(flag.code==='CONTROLLED_REPLY_FAILED')return 'Provider ending: '+text(file.callEnding?.replyFailureReason||file.call?.endedReason||'unavailable',140);
 if(flag.code==='CONTROLLED_FAILURE_DETAIL_UNAVAILABLE')return 'No matched backend failure response was retained in this audit.';
 if(flag.code==='ASSISTANT_SETUP_FAILED')return 'Provider setup reason: '+text(file.callEnding?.setupFailureReason||file.call?.endedReason||'unavailable',140);
 if(file.valuesExpired)return 'The caller words and saved values have expired.';
 if(flag.code==='TEXT_DELIVERY_FAILED')return ['owner','customer'].filter(leg=>file.notifications?.[leg]?.state==='failed').map(leg=>`${leg==='owner'?'Owner':'Caller'} text: failed; error ${text(file.notifications[leg].errorCode||'unknown',35)}; receipt ${text(file.notifications[leg].receiptAt||'time unknown',30)}`).join('. ');
 if(flag.code==='BACKEND_INPUT_NOT_CAPTURED')return 'Application input: not retained. Transcript: '+((file.providerEvents||[]).some(e=>e.kind==='speech')?'available.':'unavailable.');
 const step=(file.wordTestCases||[]).find(s=>(flag.evidence||[]).includes(s.evidence));
 const capture=(file.captures||[]).find(s=>(flag.evidence||[]).includes(s.id));
 if(flag.code==='UNSUPPORTED_INTAKE_FIELD'){
  const fields=step?.arguments?.fields||capture?.arguments?.fields||{},allowed=capture?.intakeSchema?.properties?.fields?.properties||{};
  const keys=Object.keys(fields).filter(k=>!Object.hasOwn(allowed,k));
  return 'Tool fields: '+text((keys.length?keys:Object.keys(fields)).join(', '),92);
 }
 const input=step?.callerInput||(file.frames||[]).find(s=>(flag.evidence||[]).includes(s.id)&&s.role==='user')?.text
  ||capture?.inputHistory?.map(id=>(file.frames||[]).find(f=>f.id===id)).findLast(f=>f?.role==='user')?.text;
 if(flag.code==='CONTROLLED_INTAKE_PAUSED')return `Caller: "${text(input||'quote unavailable',55)}"; still missing: ${text((capture?.result?.missingFields||[]).join(', ')||'see full record',60)}.`;
 if(flag.code==='CONTROLLED_PERMISSION_UNPROVEN')return `Caller: "${text(input||'quote unavailable',55)}"; complete permission speech was not established.`;
 const result=step?.result||capture?.result;
 if(flag.code==='INTAKE_INCOMPLETE_AT_END')return 'Still missing: '+text((result?.missingFields||[]).join(', ')||'see original intake result',145);
 if(flag.code==='ANSWER_ABSENT_FROM_TOOL_HISTORY')return `Tool input received: ${text(capture?.receivedAt||'time unknown',30)}; the completed caller answer was absent.`;
 if(flag.code==='TOOL_REJECTED')return `Tool error: ${text(result?.errorCode||result?.code||'unknown',85)}${input?'; caller: "'+text(input,50)+'"':''}`;
 if(flag.code==='CLEAR_CALLBACK_ASSENT_UNRECOGNIZED')return `Caller: "${text(input||'quote unavailable',55)}"; callbackNumberConfirmed=${result?.callbackNumberConfirmed===false?'false':'unknown'}.`;
 if(input)return `Caller: "${text(input,90)}"`;
 const spoken=(file.providerEvents||[]).find(s=>(flag.evidence||[]).includes(s.id)&&s.kind==='speech');
 return spoken?`${spoken.role==='user'?'Caller':'Assistant'}: "${text(spoken.text,140)}"`:'Evidence: '+text((flag.evidence||[]).join(', ')||'no matching original input',100);
}
function transcriptEvidence(file,flag){
 if(file.valuesExpired)return[];
 const lookup=new Map([...(file.frames||[]),...(file.providerEvents||[])].map(e=>[e.id,e]));
 const linked=(flag.evidence||[]).map(id=>lookup.get(id)).filter(e=>e?.kind==='speech');
 const last=role=>linked.findLast(e=>e.role===role);
 const firstAgent=linked.find(e=>e.role==='assistant'),agent=last('assistant'),caller=last('user');
 const selected=flag.code==='REPEATED_QUESTION_AFTER_REPLY'?[firstAgent,caller,agent]:flag.code==='CONTROLLED_REPLY_FAILED'?[agent,caller]:[caller,agent];
 return selected.filter((e,i,rows)=>e&&rows.findIndex(r=>r?.id===e.id)===i).map(e=>{
  let quote=text(e.text,2000);
  if(flag.code==='REPEATED_QUESTION_AFTER_REPLY')quote=quote.match(/\b(?:may|can) i text the team.*$/i)?.[0]||quote;
  if(quote.length>62)quote=quote.slice(0,59)+'...';
  const seconds=e.secondsFromStart,stamp=Number.isFinite(seconds)&&seconds>=0?`${Math.floor(seconds/60)}:${String(Math.floor(seconds)%60).padStart(2,'0')} `:'';
  return `${stamp}${e.role==='user'?'Caller':'Agent'}: "${quote}"`;
 });
}
// Guardrails are a private post-call review. A missing, expired or unrelated
// capture must never turn into an explanation of a particular caller reply.
function privateChecks(file, audience){
 const review=file.guardrails;
 if(audience!=='admin'||file.valuesExpired||review?.version!==1||!Array.isArray(review.results))return {};
 const counts={pass:0,fail:0,review:0,unknown:0,na:0};
 const results=review.results.filter(r=>checksById.has(r?.id)&&typeof r.status==='string'&&Object.hasOwn(counts,r.status));
 if(!results.length)return {};
 for(const r of results)counts[r.status]++;
 const score=counts.pass+' pass / '+counts.fail+' fail / '+counts.review+' review / '+counts.unknown+' unknown / '+counts.na+' N/A';
 if(!counts.fail)return {score,incomplete:Boolean(counts.review||counts.unknown||!counts.pass)};
 const failures=results.filter(r=>r.status==='fail');
 const priority=['GR-07.1','NEW-04','GR-07.2','GR-13.2','GR-22.1','NEW-02','NEW-07','GR-17.1','GR-15.1'];
 const focus=priority.map(id=>failures.find(r=>r.id===id)).find(Boolean)||failures[0];
 const check=checksById.get(focus.id);
 return {score,guardrail:{
  heading:'FAILED  /  '+focus.id+'  /  '+check.title,
  reason:text(focus.reason||'Check the evidence in the full record.',240),
  retest:'Retest - '+check.expected,
  capture:Array.isArray(focus.evidence)&&typeof focus.evidence[0]==='string'?focus.evidence[0]:null,
  revision:focus.revision
 }};
}
function brief(file,{audience='admin'}={}){
 const trackerModule=require('./callDecisionTracker'),tracker=trackerModule.project(file);
 const {score,incomplete,guardrail}=privateChecks(file,audience);
 const all=[...(file.findings||[])],byCode=new Map();
 if(['owner','customer'].some(leg=>file.notifications?.[leg]?.state==='failed')&&!all.some(f=>f.code==='TEXT_DELIVERY_FAILED'))all.push({code:'TEXT_DELIVERY_FAILED',status:'fail',evidence:[]});
 const priority=code=>({CONTROLLED_REPLY_FAILED:0,ASSISTANT_SETUP_FAILED:0,TEXT_DELIVERY_FAILED:0,START_PREFERENCE_INFERRED:1,RECAP_CITY_NOT_MATCHED:2,REPEATED_QUESTION_AFTER_REPLY:3,WAITING_NARRATION:4})[code]??5;
 for(const f of all.filter(f=>f.status!=='pass').sort((a,b)=>(order[a.status]??2)-(order[b.status]??2)||priority(a.code)-priority(b.code)))if(!byCode.has(f.code))byCode.set(f.code,f);
 const unique=[...byCode.values()];
 const selected=unique.filter(f=>(f.code!=='TOOL_REJECTED'||!unique.some(x=>x.code==='UNSUPPORTED_INTAKE_FIELD'&&x.evidence?.some(id=>f.evidence?.includes(id))))
  &&(f.code!=='INTAKE_INCOMPLETE_AT_END'||!unique.some(x=>x.code==='CONTROLLED_INTAKE_PAUSED'&&x.evidence?.some(id=>f.evidence?.includes(id))))).slice(0,tracker.steps.length?1:2);
 const failed=unique.filter(f=>f.status==='fail').length,review=unique.filter(f=>f.status==='review').length,unknown=unique.filter(f=>f.status==='unknown').length;
 const worked=[];
 if(all.some(f=>f.code==='SAVE_DATABASE_VERIFIED'&&f.status==='pass'))worked.push(tracker.steps.length?'Saved answers matched a separate check of the stored record.':'Saved values matched a separate database read at the same revision.');
 if(all.some(f=>f.code==='KNOWN_FIXTURE_INTENT_SAVED'&&f.status==='pass'))worked.push('The ceiling-fan repair or installation matched the saved job type.');
 if(all.some(f=>f.code==='RECAP_CITY_MATCHED'&&f.status==='pass'))worked.push('Caller location, spoken recap and submitted city agree in the transcript.');
 for(const [leg,label]of [['owner','Owner'],['customer','Caller']])if(file.notifications?.[leg]?.state==='delivered')worked.push(`${label} text: a carrier receipt confirms delivery.`);
 const speech=(file.providerEvents||[]).filter(e=>e.kind==='speech');
 if(!file.valuesExpired&&speech.length)worked.push(`Transcript retained: ${speech.length} speaker turns are available for review.`);
 if(!worked.length)worked.push('No successful step could be independently checked from this record.');
 const latest=(file.captures||[]).filter(c=>c.database).sort((a,b)=>b.database.revision-a.database.revision)[0]?.database;
 const timing=selected.some(f=>/START_PREFERENCE|TIMING|ANSWER_ABSENT/.test(f.code));
 const keys=timing?['preferredStartDate','bestCallbackTime','city','requestType','jobDetails']:['requestType','city','preferredStartDate','bestCallbackTime','jobDetails'];
 const labels={requestType:'Job type',jobDetails:'Work',city:'City',preferredStartDate:'Work start',bestCallbackTime:'Callback'};
 const format=fields=>keys.filter(k=>Object.hasOwn(fields||{},k)).slice(0,5).map(k=>`${labels[k]||k}: ${text(fields[k],65)}`).join('; ');
 const submitted=(file.providerEvents||[]).findLast(e=>e.kind==='tool_request'&&/^send_call_summaries_/i.test(e.name))?.arguments;
 const saved=latest?(tracker.steps.length?'Saved details checked: ':`Database observed (revision ${latest.revision}): `)+format(latest.fields)
  :submitted?`Submitted values; database read-back unavailable: ${format(submitted)}`:'Saved-value evidence is unavailable; no successful save is assumed.';
 const controlledStop=(file.captures||[]).findLast(c=>c.source==='controlled_runtime'&&c.name==='manage_controlled_request');
 const noSubmission=controlledStop?.database?.controlState?.phase==='closed'&&!controlledStop.database.prepared
  &&['detail_declined','handoff_unavailable','recovery_declined','clarification_limit','caller_cancelled','text_permission_declined','recording_objection','pricing_declined','callback_declined','safety_stop'].includes(controlledStop.result?.decisionReason);
 const delivery=leg=>({delivered:'delivered (carrier receipt)',failed:file.notifications?.[leg]?.receiptStatus?'failed (carrier receipt)':'send failed (saved result)',accepted:'accepted; delivery not confirmed',pending:'pending',not_submitted:'not submitted',unconfirmed:'not confirmed',disabled:'disabled by policy',needs_number:'waiting for a confirmed number'})[file.notifications?.[leg]?.state]||(noSubmission?'not submitted (controller stopped before permission)':'unknown');
 return{guardrail,score,title:failed||guardrail?'CALL PROBLEM':unique.length?'CALL NEEDS CHECKING':incomplete?'CALL REVIEW':'CALL CHECKS PASSED',
  summary:guardrail?.reason||(failed?`${failed} confirmed problem${failed===1?'':'s'}. ${review} item${review===1?'':'s'} need review; ${unknown} lack evidence.`:unique.length?'We cannot give this call an all-clear yet. The items below need checking.':'No recorded rule found a problem. This does not prove every spoken detail was correct.'),
  worked:worked.slice(0,3),issues:selected.map(f=>{const known=LABELS[f.code];return{code:f.code,status:f.status,title:known?.[0]||'Some call evidence needs checking',why:known?.[1]||text(f.why,170),next:known?.[2]||'Open call details and compare the original exchange with the saved record.',evidence:issueEvidence(file,f),transcript:transcriptEvidence(file,f)};}),
  saved:file.valuesExpired?'The saved words and values have expired.':saved,
  coverage:file.valuesExpired?'Transcript and value retention expired.':tracker.steps.length?`${tracker.steps.length} steps tracked; ${speech.length} speaking turns kept. The recording was not listened to.`:`Transcript: ${speech.length?speech.length+' turns retained':'not supplied'}. Original backend: ${(file.captures||[]).length} exchange(s). Audio: not reviewed.`,
  texts:`Owner text: ${delivery('owner')}. Caller text: ${delivery('customer')}.`,
  uncertainty:uncertainty(file),remaining:Math.max(0,unique.length-selected.length),expired:Boolean(file.valuesExpired),
  reference:`Call #${Number.isSafeInteger(file.call?.id)?file.call.id:'unknown'} | Business ${Number.isSafeInteger(file.call?.businessId)?file.call.businessId:'unknown'} | ${text(file.call?.endedAt||file.generatedAt||'time unavailable',32)}`,
  tracker,trackerHighlights:trackerModule.highlights(tracker),
  generated:text(file.generatedAt||'unknown',32),synthetic:Boolean(file.demonstration)};
}
// Standard PDF fonts need no process, browser, network, filesystem or dependency.
// Compact briefs use Courier. Longer timelines use bounded Helvetica cells.
function renderPdf(file,{audience='admin'}={}){
 const timeline=require('./callEventTimeline').project(file);
 const b=brief(file,{audience});
 if (!file.valuesExpired && timeline.turns.length && file.captures?.some(c => c.source === 'controlled_runtime')) {
  // Keep the detailed side-by-side question check for calls with only one or two entries.
  if (timeline.turns.length <= 2) return renderConnectedPdf(file, timeline, audience, b);
  const pages = require('./callReviewPages').render(file, timeline, b, text, audience);
  return writePages(pages, require('./callEventTimeline').recordLink(file, audience), 'Helvetica');
 }
 const ops=[],escape=s=>text(s,1000).replace(/([\\()])/g,'\\$1');
 function line(value,x,y,size=11,bold=false,color='0.12 0.16 0.23'){
  if(y<34||y>765)throw Error('Single-page call brief exceeded its layout.');
  ops.push(`${color} rg BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escape(value)}) Tj ET`);
 }
 function wrap(value,x,y,{size=10.5,max=3,width=520,bold=false}={}){
  const limit=Math.floor(width/(size*0.6)),words=text(value,2000).split(' '),rows=[];let row='';
  for(let word of words){while(word.length>limit){if(row){rows.push(row);row='';}rows.push(word.slice(0,limit));word=word.slice(limit);}if((row?row.length+1:0)+word.length>limit){rows.push(row);row='';}row+=(row?' ':'')+word;}
  if(row)rows.push(row);if(rows.length>max){rows.length=max;rows[max-1]=rows[max-1].slice(0,limit-3)+'...';}
  for(const [i,r]of rows.entries())line(r,x,y-i*14,size,bold);return y-rows.length*14;
 }
 function heading(value,y){line(value,46,y,12,true);ops.push(`0.8 0.84 0.89 RG 0.6 w 46 ${y-7} m 566 ${y-7} l S`);}
 ops.push('0.96 0.97 0.99 rg 0 0 612 792 re f');
 const title=b.title==='CALL CHECKS PASSED'&&timeline.coverage.unlinkedAnswers?'CALL NEEDS CHECKING':b.title;
 line('MY AI PA | '+title,46,749,18,true,title==='CALL PROBLEM'?'0.65 0.12 0.15':'0.12 0.25 0.4');
 line(b.reference,46,727,9);if(b.synthetic)line('EXAMPLE ONLY - NO REAL CALL OR TEXT WAS SENT',46,710,9,true);
 if(b.score)line(b.score,b.synthetic?297:46,710,b.synthetic?8.5:10,true);
 if(b.guardrail){
  wrap(b.guardrail.heading,46,689,{size:11,bold:true,max:1});
  wrap(b.guardrail.reason,46,673,{size:10,max:2});
 }else wrap(b.summary,46,687,{size:11,max:2});
 heading('WHAT WORKED - AND WHY',642);
 let y=619;for(const item of b.worked)y=wrap('- '+item,46,y,{max:1})-3;
 heading('TRANSCRIPT CHECK - WHAT HAPPENED AND WHY',558);
 y=535;
 for(const issue of b.issues){
  line((issue.status==='fail'?'PROBLEM: ':issue.status==='review'?'CHECK: ':'MISSING EVIDENCE: ')+text(issue.title,55),46,y,11,true);
  y-=17;
  if(issue.transcript.length){for(const quote of issue.transcript)y=wrap(quote,46,y,{size:10,max:1});}
  else y=wrap(issue.evidence,46,y,{size:10,max:2});
  y=wrap('Why: '+issue.why,46,y-1,{size:10,max:2});
  y-=18;
 }
 if(!b.issues.length)wrap(b.guardrail?'See the failed check above and the full record for supporting evidence.':'No rule-based problems were found in the available record.',46,y,{max:2});
 if(b.trackerHighlights.length){
  heading('STEP TRACKER - NOW: '+b.tracker.currentStep.toUpperCase(),435);
  let stepY=413;
  for(const step of b.trackerHighlights){
   const excerpt=(value,n)=>{const s=text(value,2000);return s.length>n?s.slice(0,n-3)+'...':s;};
   line((step.outcome==='advanced'?'MOVED: ':step.outcome==='stayed'?'STAYED: ':'STOPPED: ')+step.from+' -> '+step.to,46,stepY,10.5,true);
   stepY=wrap('Heard: "'+excerpt(step.input,28)+'" | Saved: '+excerpt(step.savedSummary,30),46,stepY-16,{size:10.5,max:1});
   stepY=wrap('Why: '+step.why,46,stepY,{size:10.5,max:1})-8;
  }
  if(!b.remaining)line(`${b.trackerHighlights.length} of ${b.tracker.steps.length} steps shown; the full record has all retained steps.`,46,308,9);
 }
 if(b.remaining)line(`${b.remaining} other flag(s) are in the full audit file.`,46,308,9);
 heading('SAVED OR SUBMITTED - KEEP THE DIFFERENCE CLEAR',288);
 wrap(b.saved,46,266,{size:10,max:3});wrap(b.texts,46,220,{size:10,max:2});
 heading(b.tracker.steps.length?'WHAT WE KNOW AND WHAT IS MISSING':'EVIDENCE AND UNCERTAINTY',178);
 wrap(b.coverage,46,157,{size:10,max:1});
 wrap(b.uncertainty[0],46,143,{size:10,max:1});
 const versions=b.tracker.versions;
 wrap(b.tracker.steps.length?'Rules: '+versions.controllerRules.join(', ')+' | App: '+(versions.backendReleases.map(s=>s.slice(0,8)).join(', ')||'not recorded')+' | Agent rules: '+(versions.agentPlaybooks.join(', ')||'not recorded')
  :b.tracker.status==='expired'?'Step tracker: its saved words and values have expired.':'Step tracker: not recorded for this call; no decisions were guessed.',46,129,{size:9.5,max:1});
 heading('WHAT TO CHECK NEXT',103);
 wrap(b.guardrail?.retest||b.issues[0]?.next||'Keep the full record for word testing. Compare future calls with this one.',46,82,{size:10,max:2});
 line('Full transcript + tool/state evidence: companion record TXT or this call in Calls.',46,48,8.5);
 line('1 page | Evidence only; no automatic fix or resend | Transcript is not audio proof.',46,35,8);
 return writePages([ops], require('./callEventTimeline').recordLink(file, audience), 'Courier');
}
function writePages(pages, recordUrl, font) {
 const kids = pages.map((_, index) => (5 + index * 2) + ' 0 R').join(' ');
 const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
  `<< /Type /Font /Subtype /Type1 /BaseFont /${font} >>`,
  `<< /Type /Font /Subtype /Type1 /BaseFont /${font}-Bold >>`
 ];
 const link = recordUrl ? `/Annots [${5 + pages.length * 2} 0 R]` : '';
 for (const ops of pages) {
  const stream = ops.join('\n');
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${objects.length+2} 0 R ${link} >>`);
  objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
 }
 if (recordUrl) {
  const uri = recordUrl.replace(/([\\()])/g, '\\$1');
  objects.push(`<< /Type /Annot /Subtype /Link /Rect [36 43 576 64] /Border [0 0 0] /A << /S /URI /URI (${uri}) >> >>`);
 }
 let pdf='%PDF-1.4\n',offsets=[0];for(const [i,obj]of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;}
 const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
 pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;return Buffer.from(pdf);
}
function renderConnectedPdf(file,timeline,audience,b){
 const ops=[],selected=require('./callEventTimeline').highlights(timeline),last=timeline.turns.at(-1);
 const clipped=(value,n)=>{const s=text(value,5000);return s.length>n?s.slice(0,n-3)+'...':s;};
 const line=(value,x,y,size=10.5,bold=false,color='0.12 0.16 0.23')=>{
  if(y<32||y>765)throw Error('Connected call PDF exceeded one page.');
  ops.push(`${color} rg BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text(value,1000).replace(/([\\()])/g,'\\$1')}) Tj ET`);
 };
 const wrap=(value,y,max=2,size=10.5)=>{
  const limit=Math.floor(520/(size*0.6)),words=text(value,2000).split(' '),rows=[];let row='';
  for(let word of words){while(word.length>limit){if(row){rows.push(row);row='';}rows.push(word.slice(0,limit));word=word.slice(limit);}if((row?row.length+1:0)+word.length>limit){rows.push(row);row='';}row+=(row?' ':'')+word;}
  if(row)rows.push(row);if(rows.length>max){rows.length=max;rows[max-1]=rows[max-1].slice(0,limit-3)+'...';}
  rows.forEach((r,i)=>line(r,46,y-i*14,size));return y-rows.length*14;
 };
 const heading=(s,y)=>{line(s,46,y,12,true);ops.push(`0.8 0.84 0.89 RG 0.6 w 46 ${y-7} m 566 ${y-7} l S`);};
 ops.push('0.96 0.97 0.99 rg 0 0 612 792 re f');
 const title=b.title==='CALL CHECKS PASSED'&&timeline.coverage.unlinkedAnswers?'CALL NEEDS CHECKING':b.title;
 line('MY AI PA | '+title,46,749,18,true,title==='CALL PROBLEM'?'0.65 0.12 0.15':'0.12 0.25 0.4');
 line(b.reference,46,728,9);
 if(b.synthetic)line('EXAMPLE ONLY - NO REAL CALL OR TEXT WAS SENT',46,710,9,true);
 if(b.score)line(b.score,b.synthetic?297:46,710,b.synthetic?8.5:10,true);
 const problem=last.next.state==='clarification_returned'?'The assistant asked again without saving a new answer. Audio playback is unverified.'
  :last.decision.rule==='name_readback_requested'?'The agent asked the caller to confirm the name it heard. The name is still unconfirmed.'
  :last.decision.status==='rejected'?'The last answer was blocked before saving. Earlier saved details are shown below.'
  :last.decision.status==='unknown'?'The last answer is in the transcript, but its save or rejection was not recorded.'
  :b.issues[0]?.code==='REPEATED_QUESTION_AFTER_REPLY'&&last.decision.questionEvidence&&last.decision.status==='accepted'&&timeline.turns.at(-2)?.decision.connectionCheck
    ?'The caller checked the connection. The agent repeated the question and the system matched the next answer to it.'
  :b.issues[0]?.code==='REPEATED_QUESTION_AFTER_REPLY'&&timeline.turns.some(t=>t.decision.rule==='recovery_offered')?'Help was offered without ending the call. Repeated questions are retained for review in the full record.'
  :b.issues[0]?b.issues[0].title+'. '+b.issues[0].why:'The call steps were recorded. Check the separate delivery results below.';
 if(b.guardrail){
  line(clipped(b.guardrail.heading,76),46,690,11,true,'0.65 0.12 0.15');
  wrap(b.guardrail.reason,674,2,10);
  wrap(b.guardrail.retest,646,2,10);
 }else if(last.decision.rule==='safety_stop'){
  line('Safety stop. Backend reply recorded. Playback is unverified.',46,690,11,true);
  wrap(last.next.question||'The response wording is missing.',674,4,10);
 }else{wrap(problem,688,2,11);wrap('Worked: '+b.worked[0],645,1);}
 heading('CONNECTED TIMELINE / STEP TRACKER',614);
 let y=591;
 for(const [i,turn]of selected.entries()){
  const label=({recovery_offered:'HELP OFFERED',recovery_resumed:'TRYING AGAIN',recovery_choice_needed:'WAITING FOR CHOICE',
   name_readback_requested:'NAME CHECK',name_readback_retry:'ASKED NAME AGAIN'})[turn.decision.rule]
    || (turn.next.state==='clarification_returned'?'ASKED AGAIN':turn.next.state==='recovery_question_returned'?'QUESTION REPEATED':({accepted:'SAVED',stayed:'WAITED',stopped:'STOPPED',rejected:'BLOCKED',unknown:'NOT RECORDED'})[turn.decision.status]);
  line(`${i+1}. ${label}`,46,y,11,true);y-=17;
  y=wrap((turn.decision.questionEvidence?'Clipped transcript: ':'Asked: ')+(turn.question?'"'+clipped(turn.question.text,140)+'"':'The earlier question was not retained.'),y,2);
  if(turn.decision.status==='rejected'&&turn.expected?.question)y=wrap('Expected: "'+clipped(turn.expected.question,140)+'"',y,2);
  y=wrap('Answer: '+(turn.answer?'"'+clipped(turn.answer.text,140)+'"':'Caller words were not retained.'),y,2);
  const short={controlled_answer_question_mismatch:'The received question did not match the saved question. This answer was blocked.',controlled_final_transcript_pending:'The complete answer could not be matched to final speech evidence.',controlled_submission_requires_inspection:'An earlier submission needs checking. A duplicate was blocked.',controlled_turn_limit:'The call reached its step limit.'};
  y=wrap('Why: '+(turn.next.state==='clarification_returned'?turn.decision.why:short[turn.decision.rule]||turn.decision.why),y,2);
  let saved=turn.saved.summary;
  if(turn.saved.state==='not_saved'&&turn.saved.fields){
   const names={requestType:'Job',jobDetails:'Work',name:'Name',city:'City',safetyConcern:'Safety'};
   const kept=Object.entries(turn.saved.fields).filter(([k])=>Object.hasOwn(names,k)).slice(0,2).map(([k,v])=>names[k]+': '+v).join('; ');
   saved='No new save.'+(kept?' Kept '+kept.replace(/[.!?]+$/,'')+'.':' Earlier details were kept.');
  }
  y=wrap('Saved: '+saved,y,2);
  const next=turn.next.state==='clarification_returned'?'Prompt returned. Audible playback unverified.':turn.next.state==='guarded_help_returned'?'Help returned; no automatic hangup or submission retry.':turn.next.state==='recovery_question_returned'?'Correct question returned; speech not yet proven.':turn.next.state==='blocked'?'No next reply from this attempt.'
   :turn.next.step?turn.next.step+'. '+(turn.next.state==='transcript_observed'?'Next line is in the transcript.':turn.next.state==='different_transcript'?'A different next line was recorded.':'Planned; next speech was not recorded.')
    :'Next step was not recorded.';
  y=wrap('Next: '+next,y,1)-11;
 }
 const deliveryY=Math.min(y-1,270);heading('TEXTS AND REPORT DELIVERY',deliveryY);let dy=deliveryY-23;
 dy=wrap('Owner text: '+(b.synthetic?'Simulation only. ':'')+timeline.delivery.owner.label,dy,2);
 dy=wrap('Caller text: '+(b.synthetic?'Simulation only. ':'')+timeline.delivery.customer.label,dy,2);
 const docs=timeline.delivery.telegram;
 for(const [kind,label]of [['pdf','Telegram PDF'],['record','Telegram full record']]){
  const doc=docs[kind],outcome=doc.documentAcknowledged?'acknowledged; opening is not proven.':doc.state==='pending'?'queued; acceptance is not yet proven.':doc.state==='attempting'?'being sent; acceptance is not yet proven.':'unconfirmed; check its receipt in Calls.';
  dy=wrap(label+': '+outcome,dy,1);
 }
 const evidenceY=Math.min(dy-8,133);heading('WHAT WE KNOW AND WHAT IS MISSING',evidenceY);
 wrap(`${selected.length}/${timeline.turns.length} steps shown; ${timeline.coverage.unlinkedAnswers} unlinked, ${timeline.coverage.missingReasons||0} reasons missing; no decisions were guessed.`,evidenceY-22,1,10);
 wrap('Words are from transcripts. Audio was not independently reviewed. Save times are observations.',evidenceY-36,2,10);
 const name=file.demonstration?'full-record.txt':`call-${file.call?.id}-record.txt`;
 line('Full record: '+name+(file.demonstration?' (beside this PDF)':' in Telegram. Open saved record: sign-in required.'),46,53,9.5,false,'0.05 0.25 0.65');
 line('1 page | Full quotes, error codes, saved values and delivery evidence are in the full record.',46,35,8.5);
 return writePages([ops], require('./callEventTimeline').recordLink(file, audience), 'Courier');
}
module.exports={brief,renderPdf};
