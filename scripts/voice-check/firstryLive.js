'use strict';
// One QA call only. No party or message body is selected by the model.
const crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const cfg=require('./firstry.json');
const {policy}=require('./firstryScope');
const {preview,review,sms,permission,clarifyAsk,repeat}=require('./firstry');
const {norm}=require('./copyPolicy');
const recap=require('./firstryRecap');
const rates=require('./firstryRates');
const consent=require('./firstryConsent');
const {spokenStatus,publicMessages}=require('./inCall');
const {ask,same,playback}=require('./firstryPlayback');
const farewell='Thank you for calling First Try Electrical. Have a great day!';
const stage='confirm_firstry_test_texts';
const label='Firstry Electrical TEST';
const bodies=['team copy: Test request confirmed. No service order was created.',
 'caller confirmation: Your test is complete. No visit or callback was booked.']
 .map(body=>label+' - '+body+' Reply STOP to opt out.');
const ensure=(value,reason)=>{if(!value)throw Object.assign(Error('Rejected QA event'),{safe:reason});};
const prompt=cfg.instructions
 .replace('ONLY panel upgrades, breaker issues, lighting installation, EV charger installation and emergency electrical service.',policy.instructions)
 .replace(' A ceiling fan alone and whole-house rewiring are unlisted.','')
 .replace('For a routine job respond "I can help with [specific job].', 'For a routine job respond "I can take your request for [specific job].')
 .replace('Clarify generic wiring or installation with one question about the specific job.', 'Clarify only the missing task or job type. For example, “What do you need done with the fan?” Ask once and wait. If still unclear, offer human follow-up without promising it or sending texts.')
 .replace('If service or town is outside the list, state the limitation, suggest checking directly with the business and close. No price, personal questions or texts.',
  'If the town is outside the service area, the work is explicitly excluded or clearly unrelated to electrical work, explain the limitation and close without pricing, intake or texts. Otherwise continue with the usual intake.')
 .replace('For covered repairs only,','For repairs and diagnostic service visits,')
 .replace('new installations get a free quote offer once.', 'offer a free quote once for a new installation. For related work the team must confirm, present pricing conditionally, without guaranteeing the job.')
 .replace('6. Examples','6. Examples\n“I’m looking to get a ceiling fan repair.” → “I can take your ceiling fan repair request. Is there an electrical safety concern right now?” → “No.” → “Which town is the work in?”')
 .replace('You cannot book, dispatch, contact anyone or send real texts.', 'You cannot book, dispatch or contact staff. With explicit consent, two real test texts go only to the person on this line.')
 .replace('Simulated verified incoming line.', 'Verified outbound test recipient. Both texts go to this same phone. No actual job will be created.')
 .replace('No preview on','No texts on')
 .replace('Check the town before pricing, name or street.', 'If no town was stated, ask only "Which town is the work in?" Wait for an answer before giving a quote or asking for a name or street.')
 .replace('"Kitchen lights in Fort Erie." →', '"Kitchen lights." → "Which town is the work in?" → "Fort Erie." →')
 .replace('A quote first. What time is best', 'What time is best')
 .replace(sms,ask)
 .replace('WAIT for an explicit answer to both texts.', 'Stop speaking. No tool in the question turn. Wait for a NEW caller reply explicitly approving both texts.')
 .replace('sure or yes you may','sure, sure go ahead, or yes you may')
 .replace(/Only after clear consent call preview_pair.*\nE\. /,
 'Only after a clear yes to the standalone two-text question, silently invoke '+stage+' once. Wait. The tool speaks the actual status and the full farewell for you. Never guess the outcome, repeat the farewell or call it twice. After its spoken result wait for one final reply. If the tool fails, never claim success.\nE. Only if the tool has not spoken a farewell: ')
 .replace('After a work preference ask only the callback question without echoing the answer.',
 'After receiving the work preference, your entire reply is "What time is best for the team to call you back?" Do not echo or add anything.')
 .replace('preferred work start, then','"When would you prefer the work to start?", then');
ensure(prompt.includes(policy.instructions)&&!/(?:outside the list|are unlisted|For covered repairs only)/.test(prompt),'scope-prompt-drift');
function plan(c,a,tools,host,key){
 ensure(a.name===cfg.name&&a.model.messages[0].content===cfg.instructions&&
   a.firstMessage===cfg.firstMessage&&a.voice?.voiceId==='Jess'&&!a.server?.url&&!a.serverUrl&&
   tools.length===1&&tools[0].type==='endCall'&&tools[0].id===c.toolIds[0]&&!tools[0].server?.url&&
   tools[0].messages?.length===1&&tools[0].messages[0].blocking===true&&tools[0].messages[0].content==='Thank you.',
   'unexpected-voice-config');
 ensure(c.stage===stage&&c.permission===ask&&c.qaLabel===label&&c.inCallSms===true&&
   !c.review&&!c.directory&&!c.setupOnly&&c.name===cfg.name,'unexpected-plan');
 const plan=voicePlan(c.toolIds,host,key);
 return c.hybridPhone===true?require('./firstryHybrid').configure(plan,{phone:true}):plan;
}
// Shared voice configuration. The isolated simulation replaces all tool
// bindings with inline, non-delivering tools and has no phone transport.
function voicePlan(toolIds,host,key){
 const server={url:host+'/private-live',headers:{'x-private-call':key},timeoutSeconds:18};
 return {
  firstMessage:'Hi, this is the automated First Try Electrical test receptionist. This test is recorded. How can I help you?',
  firstMessageMode:'assistant-speaks-first',server,serverMessages:['speech-update','status-update','user-interrupted','transcript','conversation-update'],
  endCallPhrases:[],maxDurationSeconds:280,silenceTimeoutSeconds:25,backgroundSound:'off',
  transcriber:cfg.transcriber,voice:cfg.voice,
  hooks:[{on:'customer.speech.timeout',options:{timeoutSeconds:7,triggerMaxCount:1,triggerResetMode:'onUserSpeech'},
   do:[{type:'message.add',triggerResponseEnabled:true,message:{role:'system',content:'If you already said the farewell, invoke endCall. If the SMS tool is pending wait. Otherwise ask only about a missing detail. Silence is never permission.'}}]}],
  model:{provider:'openai',model:'gpt-4o',temperature:0.1,messages:[{role:'system',content:prompt}],
   toolIds,tools:[{type:'function',async:false,server,function:{name:stage,
    description:'Only for explicit consent to BOTH test texts to this number. No parameters. Never retry.',
    parameters:{type:'object',properties:{},required:[]}},
    messages:[{type:'request-start',content:'',blocking:false},
    {type:'request-failed',role:'assistant',content:"I couldn't verify the text status. "+farewell,endCallAfterSpokenEnabled:false}]}]}
 };
}
// These offline reviews cannot authorize a delivery. Transport, session and
// completed speech are independently verified in the live operator.
const proof=rows=>checkProof(rows,false);
const previewProof=rows=>checkProof(rows,true);
const words=r=>r.message??r.content;

function checkProof(rows,hybrid){
 ensure(rows.length>=2&&rows.length<150,'history');
 const last=rows.at(-1),q=rows.at(-2);
 const heard=last.metadata?.llmConsumedTranscript;
 ensure(last.role==='user'&&['bot','assistant'].includes(q.role)&&
   same(words(q),ask)&&permission(words(last))&&(heard==null||permission(heard)),'incomplete-consent');
 const mapped=rows.map(r=>{
  const raw=r.message??r.content;
  ensure(typeof raw==='string'&&(!r.content||!r.message||r.content===r.message),'ambiguous');
  if(r.role==='user')return r;
  ensure(['bot','assistant'].includes(r.role)&&!same(raw,sms)&&
    (!/^(?:may|can) i (?:send|text)\b/.test(norm(raw))||same(raw,ask)||same(raw,clarifyAsk)),'wrong-question');
  return same(raw,ask)?{...r,message:sms,content:sms}:r;
 });
 const findings=review(mapped,{testCopies:true,hybrid});
 ensure(!findings.length,'guard-'+findings.join('-'));
 return mapped;
}
// Partial hypotheses can only veto a reply. A standalone affirmative may
// be revised to another affirmative from the same family during one turn.
// The independent final and the complete answer must still match exactly.
function consistentPartial(partial,answer){
 const words=norm(partial);
 if(!words||/[?]/.test(partial))return false;
 if((norm(answer)+' ').startsWith(words+' '))return true;
 return /^(yes|yeah|yep|yup)$/.test(words)&&permission(partial)&&
   /^(yes|yeah|yep|yup)\b/.test(norm(answer))&&permission(answer);
}
// Vapi can include two revisions of a single utterance in the initial tool
// snapshot. Reject every other pair. This is never consent by itself: the
// independent final, single speech window and complete playback still apply.
function singleApproval(rows,question,now){
 const a=rows.at(-1),p=rows.at(-2),q=rows.at(-3);
 if(a?.role!=='user'||p?.role!=='user')return;
 ensure(['bot','assistant'].includes(q?.role)&&same(words(q),question)&&
   Number.isFinite(q.endTime)&&q.endTime<=p.time&&p.time<=a.time&&a.time-p.time<=250&&
   p.endTime-a.time>=80&&p.endTime<=a.endTime&&a.endTime<=now&&
   [p,a].every(r=>Number.isFinite(r.time)&&Number.isFinite(r.endTime)&&
     typeof words(r)==='string'&&permission(words(r))&&
     (r.content==null||r.message==null||r.message===r.content)&&
     (r.metadata?.llmConsumedTranscript==null||
       permission(r.metadata.llmConsumedTranscript)&&norm(r.metadata.llmConsumedTranscript)===norm(words(r))))&&
   (norm(words(a))+' ').startsWith(norm(words(p))+' '),'disputed-answer');
 rows.splice(-2,1);
}
// Private lab and isolated phone operator only. Return fixed codes, never
// the partial words. Only "complete" can qualify a turn for further checks.
function labTurn(edges,transcripts,answer,questionEnd,balanced=false,affirmed=false){
 const turn=edges.filter(e=>e.time>=questionEnd);
 const [start,stop]=turn;
 const finals=transcripts.filter(t=>t.final);
 if(turn.length>2)return 'multiple-speech-edges';
 if(finals.length>1)return 'multiple-finals';
 if(turn.some(e=>e.disputed))return 'disputed-speech';
 if(start&&(start.status!=='started'||Math.abs(start.time-answer.time)>1500))return 'speech-start';
 if(stop&&(stop.status!=='stopped'||stop.time<=start.time||Math.abs(stop.time-answer.endTime)>1500))return 'speech-stop';
 if(!stop||!finals.length)return 'waiting';
 const [final]=finals;
 if(final.time<stop.time||final.time-stop.time>1500)return 'final-timing';
 if(transcripts.at(-1)!==final)return 'after-final';
 let conflict;
 for(const t of transcripts){
   if(t.time<questionEnd)return 'before-question-end';
   // Independent ASR and speech detectors can disagree about onset.
   // Only a positive interim inside the same timed user row can cross
   // this boundary. The separate final, stop, playback and vetoes stand.
   if(t.time<start.time-300&&!(affirmed&&!t.final&&!t.disputed&&
      t.time>=start.time-1000&&t.time>=answer.time&&t.time<=answer.endTime&&
      permission(t.text)&&consistentPartial(t.text,final.text)))return 'before-speech-window';
   if(t.final)continue;
   // A completed affirmative may be echoed by the recognizer just after
   // stop, before the final. A fragment, change or later turn cannot qualify.
   if(t.time>stop.time&&(t.time-stop.time>(balanced?500:200)||t.time>=final.time||t.disputed||
     !permission(t.text)||norm(t.text)!==norm(final.text)))return 'after-speech-window';
   if(!norm(t.text))return 'empty-partial';
   if(/\?/.test(t.text))conflict??='questioning-partial';
   else if(!consistentPartial(t.text,final.text))conflict??='conflicting-partial';
 }
 if(conflict)return conflict;
 if(norm(final.text)!==norm(answer.message??answer.content))return 'conflicting-final';
 return 'complete';
}
// A single, intact turn can be unclear even when its final sounds positive.
// Inspect every hypothesis, including the one Vapi used, before asking again.
// Unknown words are held, never dismissed as harmless ASR noise.
function canClarify(turn,rows,relevant,possibleReply){
 if(!['complete','conflicting-partial','questioning-partial','conflicting-final'].includes(turn))return false;
 const answer=rows.at(-1),q=rows.at(-2),heard=answer.metadata?.llmConsumedTranscript;
 if(rows.filter(r=>r.role!=='user'&&same(words(r),ask)).length!==1||
    !(q.time<q.endTime&&q.endTime<=answer.time&&answer.time<answer.endTime)||
    !possibleReply(words(answer))||(heard!=null&&!possibleReply(heard)))return false;
 // A partial "may" is only a prefix if both completed transcripts are
 // "maybe". It can route to clarification, never to authorization.
 const maybe=norm(words(answer))==='maybe'&&norm(relevant.at(-1)?.text)==='maybe'&&
   (heard==null||norm(heard)==='maybe');
 return relevant.every(t=>!t.disputed&&(possibleReply(t.text)||
   (!t.final&&(/^(?:ye|yea|y|you|guess)$/.test(norm(t.text))||maybe&&norm(t.text)==='may'))));
}
// Conversation updates can arrive before the tool, between questions or
// even after approval. They may revoke a decision but never grant it.
function vetoInUpdate(rows,offer,since,possibleReply){
 let asked=false;
 for(const r of rows){
  if(['bot','assistant'].includes(r.role)&&[offer,clarifyAsk].some(q=>same(words(r),q)))asked=true;
  if(r.role!=='user')continue;
  for(const text of [r.message,r.content,r.originalTranscript,r.metadata?.llmConsumedTranscript]){
   if(text==null)continue;
   if(consent.blocked(text))return true;
   if((asked||r.time>=since)&&!possibleReply(text)&&!repeat.test(norm(text)))return true;
  }
 }
 return false;
}
const clarifyCode='CLARIFY_SMS';
// Strip only this call's own non-sending tool exchange. Retain both spoken
// question/answer pairs for independent review and never splice caller turns.
function afterClarification(rows,record){
 const {history,id,issued}=record;
 // A premature request may precede the first answer. Vapi can also log
 // blocking assistant audio just before its corresponding tool result.
 const speech=rows.slice();
 const index=history.length-(record.early&&rows[history.length-1]?.role==='tool_calls'?1:0);
 const [request]=speech.splice(index,1);
 const resultIndex=history.length+(speech[history.length]?.role==='tool_call_result'?0:1);
 const [result]=speech.splice(resultIndex,1);
 const question=speech[history.length];
 const tool=request?.toolCalls?.[0];
 ensure(isDeepStrictEqual(speech.slice(0,history.length),history)&&
   request?.role==='tool_calls'&&request.toolCalls?.length===1&&tool.id===id&&tool.function.name===stage&&
   result?.role==='tool_call_result'&&result.toolCallId===id&&
   [clarifyCode,JSON.stringify(clarifyCode)].includes(result.result)&&
   ['bot','assistant'].includes(question?.role)&&norm(words(question))===norm(clarifyAsk)&&
   request.time>=(record.early?history.at(-2).endTime:history.at(-1).time)&&
   request.time<=result.time&&request.time<=question.time&&
   question.time>=issued&&question.endTime>question.time,'invalid-clarification');
 return speech;
}
function create(c,host,claims,bind,sound){
 const edges=[];
 const decisions=c.memory22===true?require('./firstryDecision22'):require('./firstry');
 const {permission,unclear}=decisions;
 const possibleReply=s=>permission(s)||unclear(s);
 const simulation=c.simulationOnly===true;
 const phone=c.firstry===true&&c.hybridPhone===true&&c.inCallSms===true;
 ensure(!(simulation&&phone),'ambiguous-transport');
 const intake=simulation||phone?recap.create():null;
 let clarification,veto=false;
 // An update may precede the tool or arrive while it is settling.
 // A snapshot can invalidate an approval but never supply one.
 let snapshotHazard=false;
 const revisions=new Map();
 const advisory=simulation&&c.ordered===true&&c.vapiLed===true&&c.advisory===true;
 const balanced=advisory||simulation&&c.ordered===true&&c.balanced===true&&!c.vapiLed;
 // One tool snapshot, one utterance. Never drop a version before the
 // router has checked every original for danger, disagreement and vetoes.
 let echo;
 function sameAnswer(rows,question,now){
   echo=undefined;
   if(rows.length!==3)return false;
   const [,p,a]=rows;
   if(![p,a].every(r=>r.originalTranscript==null||
      permission(r.originalTranscript)&&norm(r.originalTranscript)===norm(words(r))))return false;
   try{singleApproval(rows.slice(),question,now);}catch{return false;}
   if(p.time>=a.time||p.endTime>=a.endTime)return false;
   echo={time:p.time,answer:a.time,text:norm(words(p))};
   return true;
 }
 function observeUpdate(rows){
   for(const r of rows){
     if(r.role!=='user')continue;
     const texts=[r.message,r.content,r.originalTranscript,r.metadata?.llmConsumedTranscript].filter(x=>typeof x==='string');
     if(texts.some(turnRisk))snapshotHazard=true;
     if(!Number.isFinite(r.time)||!texts.length||revisions.size>=480||
        r.isFiltered||r.interrupted||r.detectedThreats?.length){veto=true;continue;}
     const prev=revisions.get(r.time);
     revisions.set(r.time,{
       consistent:(prev?.consistent??true)&&texts.every(x=>norm(x)===norm(texts[0]))&&(!prev||prev.text===norm(texts[0])),
       text:norm(texts[0]),
       positive:(prev?.positive??true)&&texts.every(permission),
       negative:prev?.negative||texts.some(x=>/^(no|nope|nah|stop|wait|dont|do not)\b/.test(norm(x)))
     });
   }
 }
 function conflicts(mapped){
   const offer=mapped[0],q=mapped.at(-2),answer=mapped.at(-1);
   for(const [time,row] of revisions){
     if(time>=offer.time&&row.negative)return true;
     if(balanced&&echo?.time===time&&echo.answer===answer.time&&row.positive&&row.consistent&&row.text===echo.text)continue;
     if(time>=q.time&&(time!==answer.time||permission(words(answer))&&!row.positive))return true;
   }
   return false;
 }
 function consentRows(messages){
  if(intake)ensure(Array.isArray(messages)&&!consent.disputed(messages),'disputed-answer');
  const history=publicMessages(messages);
  const rows=intake?intake.consentHistory(pricing.history(history,false)):history;
  return clarification?afterClarification(rows,clarification):rows;
 }
 const expected=ask;
 const spoken=playback(simulation&&c.memory22===true?sound:undefined);
 const pricing=intake?rates.create(spoken):null;
 const consumed=new Set();
 const memory22=c.memory22===true;
 const understanding23=c.understanding23===true;
 if(c.callback23!==undefined)ensure(understanding23&&require('./firstryManager23').valid(c.callback23),'callback-profile');
 const turnRisk=understanding23?require('./firstryUnderstanding23').risk:require('./firstryOrder').risk;
 if(understanding23)ensure(memory22&&simulation&&c.ordered===true&&!c.vapiLed&&!c.handset&&!c.inCallSms&&!c.grimsbyTest&&!c.testTexts,'understanding-profile');
 if(memory22)ensure(simulation&&balanced&&c.combined===true&&!c.conversation&&!c.advisory&&!c.firstry,'memory-profile');
 const opening=memory22?c.opening:null;
 const v3=simulation&&c.ordered===true&&c.vapiLed===true;
 const ordered=v3?require('./firstryV3').create(advisory?sameAnswer:null):simulation&&c.ordered===true?require('./firstryOrder').create(spoken,balanced?sameAnswer:null,balanced&&c.conversation===true,balanced&&c.combined===true,memory22,c.grimsbyTest===true,understanding23,c.callback23):null;
 const combined=balanced&&!v3&&c.combined===true;
 const verify=intake?rows=>consent.verify(rows,!!clarification):proof;
 const key=crypto.randomBytes(32).toString('hex');
 let timedApproval=false,ended=false,used=false,pending,lastSpeech=0,lastInterrupt=0,reason='waiting',transcripts=[];
 function clarify(now,why){
  const {call,resolve,timer,prefix}=pending;
  const id=call.liveStage.toolCallId;
  clearTimeout(timer);
  pending=null;
  reason=why;
  clarification={history:structuredClone(call.artifact.messages.slice(0,-1)),id,issued:now,early:!!prefix,
    edgeCount:edges.length,transcriptCount:transcripts.length,callId:call.id};
  resolve({results:[{toolCallId:id,result:clarifyCode,message:{role:'assistant',type:'request-complete',
    content:clarifyAsk,endCallAfterSpokenEnabled:false}}]});
 }
 function finish(status=claims,interrupt=false){
  if(!pending)return;
  const {timer,resolve,call}=pending;clearTimeout(timer);pending=null;
  const speech=spokenStatus(status);
  const message=interrupt?{role:'system',type:'request-complete',content:'Stop. Attend to new danger or withdrawal. No retries. Status: '+speech}:
   {role:'assistant',type:'request-complete',content:speech+' '+farewell,endCallAfterSpokenEnabled:false};
  resolve({results:[{toolCallId:call.liveStage.toolCallId,result:speech,message}]});
 }
 // An early tool request is only a wait window. Require a fresh, authenticated
 // snapshot of the same conversation AND a separate final transcript event.
 function snapshot(m,now){
  const {prefix,row,call}=pending;
  const rows=consentRows(m.messages??m.artifact?.messages);
  ensure(Number.isFinite(m.timestamp)&&m.timestamp>=row.time&&m.timestamp<=now+1000&&
   isDeepStrictEqual(rows.slice(0,prefix.length),prefix),'changed-history');
  const tail=rows.slice(prefix.length);
  const idx=tail.findIndex(r=>r.role==='tool_calls');
  if(idx>=0){
   const [tool]=tail.splice(idx,1);
   ensure(tool.toolCalls?.length===1&&tool.toolCalls[0].id===call.liveStage.toolCallId&&
    tool.toolCalls[0].function.name===stage,'other-tool');
  }
  if(!tail.length&&!pending.answer)return;
  const a=tail.at(-1),start=tail[0]?.time;
  const matches=intake&&!clarification&&tail.length===1?possibleReply:permission;
  ensure(tail.length<=2&&tail.every(r=>r.role==='user'&&matches(r.message??r.content)&&
    (!r.content||!r.message||r.message===r.content)&&
    (r.metadata?.llmConsumedTranscript==null||matches(r.metadata.llmConsumedTranscript))&&
    Number.isFinite(r.time)&&Number.isFinite(r.endTime)&&r.time>=row.time&&r.endTime>r.time&&r.endTime<=now)&&
    (tail.length===1||(start<=a.time&&tail[0].endTime>a.time&&tail[0].endTime<=a.endTime&&
     norm(a.message??a.content).startsWith(norm(tail[0].message??tail[0].content)+' '))),'disputed-answer');
  if(pending.answer&&isDeepStrictEqual(pending.answer,a))return;
  ensure(!pending.answer||(!call.liveStage.confirmation&&pending.answer.endTime>a.time&&
    pending.answer.time<=a.time&&norm(a.message??a.content).startsWith(norm(pending.answer.message??pending.answer.content)+' ')),'changed-answer');
  const turns=[...prefix,a];
  pending.mapped=verify(turns);
  pending.answer=a;
  pending.observed=now;
  call.artifact.messages=[...turns,row];
  call.liveStage.snapshotAt=now;
 }
 // Preserve the provider rows for the history, consent policy and age checks.
 // A timing comparison may use a different origin only with both live streams.
 function playbackPair(q,a,clarified){
  return memory22&&spoken.fixed&&lastInterrupt<q.time&&spoken.sound?.align?.(q,a,clarified?'CLARIFY_SMS':'OFFER')||{question:q,answer:a};
 }
 function current(){
  if(!pending||ended)return;
  const {answer,call,mapped,stageTime}=pending;
  const now=Date.now();
  if(!call.liveStage.confirmation&&now-call.liveStage.time>(pending.prefix?5000:memory22?3600:2600)){
   reason='missing-final';finish();return;
  }
  if(!answer)return;
  const questionEnd=mapped.at(-2).endTime;
  const firstOffer=combined&&ordered&&!clarification&&!claims.length&&!call.liveStage.confirmation;
  const age=now-answer.endTime;
  const late=firstOffer&&age>=5000&&age<7000;
  const question=call.artifact.messages.at(-3);
  const pair=playbackPair(question,answer,clarification);
  const played=!intake||spoken.complete(pair.question,pair.answer,clarification?clarifyAsk:ask,lastInterrupt);
  if(!played&&!(late&&spoken.repeatOnly(question,answer,lastInterrupt))){
   reason=lastInterrupt>=questionEnd?'interrupted':'unverified-playback';
   finish(claims,true);
   return;
  }
  const relevant=transcripts.filter(t=>t.time>=questionEnd);
  const final=relevant.findLast(t=>t.final);
  let turn=intake?labTurn(edges,relevant,pair.answer,questionEnd,balanced,pending.affirmed):null;
  // A refusal can overlap the offer, or predate a request to repeat it.
  // An ordinary "No" to the earlier safety question is unrelated.
  if(intake){
   const offer=mapped[0];
   if(transcripts.some(t=>t.time<questionEnd&&(consent.blocked(t.text)||
      (t.time>=offer.time&&(t.originalNegative||/\b(no|nope|nah|never|dont|do not|wait|hold on|not now|not yet)\b/.test(norm(t.text))))))){
     reason='withdrawn';finish(claims,true);return;
   }
  }
  if(clarification&&(edges.slice(clarification.edgeCount).some(e=>e.time<questionEnd)||
      transcripts.slice(clarification.transcriptCount).some(e=>e.time<questionEnd)||
      lastInterrupt>=clarification.history.at(-2).endTime)){
    reason='interrupted';finish(claims,true);return;
  }
  // A delayed tool can justify a fresh question only. Missing speech
  // events also require a new question unless the V2.2 timed check
  // corroborates one explicit answer. Follow-ups require both edges.
  if(firstOffer&&age>=0&&age<7000&&lastInterrupt<questionEnd&&
     final&&final.time>=answer.time&&final.time<=now&&final===relevant.at(-1)&&
     relevant.filter(t=>t.final).length===1&&permission(final.text)&&
     norm(final.text)===norm(words(answer))&&permission(words(answer))&&
     (answer.metadata?.llmConsumedTranscript==null||permission(answer.metadata.llmConsumedTranscript))&&
     relevant.every(t=>!t.disputed&&t.time<=final.time&&consistentPartial(t.text,final.text))){
    const marks=edges.filter(e=>e.time>=questionEnd);
    const missing=turn==='waiting'&&!marks.length;
    const [start,stop]=marks;
    const shifted=late&&turn==='speech-start'&&marks.length===2&&
      !start.disputed&&!stop.disputed&&start.status==='started'&&stop.status==='stopped'&&
      start.time<stop.time&&Math.abs(start.time-answer.time)<=2000&&
      Math.abs(stop.time-answer.endTime)<=1500&&final.time>=stop.time&&final.time-stop.time<=1500&&
      relevant.every(t=>t.final||t.time>=start.time-300&&t.time<=stop.time);
    // The recognizer can emit an affirmative hypothesis shortly before
    // speech-start. Keep labTurn's 300 ms approval boundary unchanged.
    const early=turn==='before-speech-window'&&played&&marks.length===2&&
      relevant.every(t=>t.final||t.time>=start.time-500&&t.time<=stop.time&&permission(t.text));
    // Wait longer only for absent detector events. Never infer an
    // edge or override a single, disputed or out-of-order marker.
    const missing22=memory22&&missing&&!late&&played;
    if(missing22&&now<Math.max(final.received,answer.endTime,call.liveStage.time)+1500)return;
    if(missing22&&pending.affirmed&&age<=5000&&!echo&&
       decisions.timedAffirmative(answer,relevant,stageTime)){
      turn='complete';
      pending.timed=true;
    }else if(missing||early||late&&(turn==='complete'||shifted)){
      if(now<Math.max(final.received,answer.endTime,call.liveStage.time)+500)return;
      clarify(now,missing?'missing-speech-edges':early?'early-affirmative':'late-approval');
      return;
    }
  }
  if(!played){reason='unverified-playback';finish(claims,true);return;}
  // All other timing, safety, history or missing-final failures stay held.
  // Wait for the same settlement window as an approval, with zero claims.
  const heard=answer.metadata?.llmConsumedTranscript;
  const uncertain=!permission(words(answer))||(heard!=null&&!permission(heard))||(final&&!permission(final.text));
  // A final may precede the speech stop very slightly. Only a genuinely
  // unclear answer can request a fresh yes in that case. Never accept a
  // positive response on this path or synthesize a consent timestamp.
  const stop=edges.at(-1);
  const earlyUnclear=ordered&&turn==='final-timing'&&unclear(words(answer))&&
    final&&!final.disputed&&unclear(final.text)&&norm(final.text)===norm(words(answer))&&
    relevant.at(-1)===final&&stop?.status==='stopped'&&stop.time>final.time&&stop.time-final.time<=100&&
    relevant.every(x=>x.time>=questionEnd&&x.time<=final.time);
  // Missing both user edges can also accompany an unambiguous "Maybe".
  // Only its literal prefix may precede the matching final. This permits
  // the same one clarification and cannot create a permission decision.
  const unmarkedMaybe=firstOffer&&turn==='waiting'&&age>=0&&!edges.some(e=>e.time>=questionEnd)&&
    final&&final===relevant.at(-1)&&norm(final.text)==='maybe'&&norm(words(answer))==='maybe'&&
    (heard==null||norm(heard)==='maybe')&&relevant.every(t=>!t.disputed&&t.time<=final.time&&
      !t.text.includes('?')&&/^(may|maybe)$/.test(norm(t.text)));
  if(intake&&!clarification&&!claims.length&&!call.liveStage.confirmation&&lastInterrupt<questionEnd&&
     final?.time>=answer.time&&final.time<=now&&now-answer.endTime<=5000&&
     (uncertain||turn!=='complete')&&canClarify(earlyUnclear||unmarkedMaybe?'complete':turn,mapped,relevant,possibleReply)){
    if(now<Math.max(final.received,answer.endTime,pending.observed||0)+500)return;
    clarify(now,unmarkedMaybe?'missing-speech-edges':turn==='complete'?'unclear-reply':turn);
    return;
  }
  let hold;
  if(lastInterrupt>=questionEnd)hold='interrupted';
  else if(intake&&turn==='waiting'&&!relevant.some(t=>t.disputed))return;
  else if(intake&&turn!=='complete'&&turn!=='waiting')hold=turn;
  else if(uncertain)hold='unclear-reply';
  else if(!intake&&lastSpeech>=(pending.prefix?answer.endTime:Math.min(answer.endTime,stageTime)))hold='interrupted';
  else for(const t of relevant){
    if(t.disputed){hold=t.final?'disputed-final':'disputed-partial';break;}
    if(!t.final){
      const words=answer.message??answer.content;
      const consistent=intake?consistentPartial(t.text,words):
        t.time<answer.endTime&&norm(t.text)&&(norm(words)+' ').startsWith(norm(t.text)+' ');
      if(!consistent){
        hold='conflicting-partial';break;
      }
    }else if(!permission(t.text)||norm(t.text)!==norm(answer.message??answer.content)&&
        !(pending.prefix&&t.time<answer.endTime&&norm(answer.message??answer.content).startsWith(norm(t.text)+' '))){
      hold='unconfirmed-final';break;
    }
  }
  if(hold){reason=intake?hold:'interrupted';finish(claims,true);return;}
  if(turn==='waiting')return;
  if(!call.liveStage.confirmation){
    if(!final||relevant.at(-1)!==final||final.time<answer.time||norm(final.text)!==norm(answer.message??answer.content)||
       now<Math.max(final.received,answer.endTime,pending.observed||0)+500)return;
    // In the hybrid operator the same-call playback, one completed speech
    // turn and independent matching final above are authoritative. Never
    // re-run field extraction against a mutable conversation snapshot.
    if(intake){
      if(memory22&&!pending.affirmed){reason='missing-sms-signal';finish(claims,true);return;}
      if(turn!=='complete'||now-answer.endTime>5000||final.time>now||final.disputed||
         !permission(final.text)||!permission(words(answer))){
        reason='unsettled';finish();return;
      }
    }else{
      const rows=[...mapped.slice(0,-1),{...mapped.at(-1),message:final.text}];
      const verdict=preview(mapped,[{session:call.id,rows,kind:'snapshot',final:true,at:Math.max(answer.endTime,final.received)}],
       {session:call.id,verified:true,now,testCopies:true});
      if(verdict.copies!==2){reason='unsettled';finish();return;}
    }
    call.liveStage.confirmation={settledAt:now,...(pending.timed?{timed:true}:{})};
    reason='verified';
  }
  return call;
 }
 function event(event,value){
  ensure(typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)&&crypto.timingSafeEqual(Buffer.from(value),Buffer.from(key)),'private');
  const m=event.message,{call}=m,now=Date.now();
  bind(call);
  if(m.type!=='tool-calls'){
   opening?.accept(m,now);
   if(intake&&(memory22||m.type!=='voice-input'))spoken.record(m,now);
   if(intake&&m.type==='conversation-update'){
    const rows=m.messages??m.artifact?.messages;
    if(ordered&&Array.isArray(rows)){
      ordered.observe?.(rows);
      observeUpdate(rows);
      if(snapshotHazard||pending&&conflicts(pending.mapped))veto=true;
    }
    const since=clarification?.history.at(-2).endTime??pending?.mapped?.at(-2).endTime;
    if(Array.isArray(rows)&&(vetoInUpdate(rows,expected,since,possibleReply)||(ordered?ordered.alters(rows):intake.changedDecisions(rows,pricing.changed))))veto=true;
    if(Array.isArray(rows)&&pending?.call.liveStage.confirmation&&rows.some(r=>
       r.role==='user'&&r.time>=pending.answer.time&&
       (r.time!==pending.answer.time||!permission(words(r))||
        (r.metadata?.llmConsumedTranscript!=null&&!permission(r.metadata.llmConsumedTranscript)))))veto=true;
   }
   if(veto){reason='withdrawn';finish(claims,true);if(!ordered)return {};}
   if(pending?.prefix&&m.type==='conversation-update'){
    try{snapshot(m,now);}catch(e){reason=e.safe||'invalid-update';finish(claims,true);}
   }
   if(m.type==='status-update'&&['ended','forwarding','transferred'].includes(m.status))ended=true;
   if(m.type==='user-interrupted')lastInterrupt=Math.max(lastInterrupt,Number.isFinite(m.timestamp)?m.timestamp:now);
   if(m.type==='user-interrupted'||m.type==='speech-update'&&m.role==='user'&&m.status==='started')
    lastSpeech=Math.max(lastSpeech,Number.isFinite(m.timestamp)?m.timestamp:now);
   if(pending?.prefix&&m.type==='user-interrupted'){reason='interrupted';finish(claims,true);}
   if(intake&&m.type==='speech-update'&&m.role==='user'){
    if(edges.length>=300)ended=true;
    else edges.push({status:m.status,time:Number.isFinite(m.timestamp)?m.timestamp:now,
     disputed:!Number.isFinite(m.timestamp)||m.timestamp>now+1000||m.interrupted});
   }
   if(m.type==='transcript'&&m.role==='user'){
    if(transcripts.length>=480)ended=true;
    else{
     const invalid=!Number.isFinite(m.timestamp)||!['partial','final'].includes(m.transcriptType)||
       m.timestamp>now+2000||m.interrupted||m.isFiltered||m.detectedThreats?.length;
     const revised=m.originalTranscript!=null&&norm(m.originalTranscript)!==norm(m.transcript);
     // A late withdrawal can predate the end of the permission question.
     // Preserve it even if the provider revised the text to an innocuous final.
     if(ordered&&pending&&(consent.blocked(m.originalTranscript)||consent.blocked(m.transcript)||
        turnRisk(m.originalTranscript)||turnRisk(m.transcript))){
       veto=true;reason='withdrawn';
     }
     transcripts.push({time:Number.isFinite(m.timestamp)?m.timestamp:now,received:now,
       text:m.transcript,final:m.transcriptType==='final',disputed:invalid||revised,
       ...(ordered&&revised?{revisionOnly:!invalid,
         sameDetail:memory22&&!invalid&&require('./firstryMemory').sameDetail(m.originalTranscript,m.transcript),
         originalNegative:/\b(no|nope|nah|never|dont|do not|wait|hold on|stop)\b/.test(norm(m.originalTranscript)),
         originalBlocked:consent.blocked(m.originalTranscript),
         originalRisk:turnRisk(m.originalTranscript)}:{})});
    }
   }
   if(ended||ordered&&veto)finish(claims,true);else current();
   return {};
  }
  if(ordered){
   const tools=m.toolCallList||m.toolCalls,t=tools?.[0];
   ensure(!pending&&!ended&&!call.endedAt&&!call.endedReason&&Number.isFinite(m.timestamp)&&
     now-m.timestamp<5000&&m.timestamp<=now+2000&&Array.isArray(tools)&&Array.isArray(m.artifact?.messages),'inactive');
   // A delayed original and the recovery can both reach the same
   // opening. Acknowledge the loser without replaying the safety question.
   if(opening?.issued()&&!ordered.isOpening()&&!snapshotHazard&&!veto&&
      tools.length>=1&&tools.length<=2&&tools.every(x=>x?.function?.name===require('./firstryOrder').name&&
        typeof x.id==='string'&&x.id.length>0&&x.id.length<=200)&&
      ordered.openingEcho(m.artifact.messages,transcripts,tools)){
     return {results:tools.map(x=>({toolCallId:x.id,result:'SAME_TURN'}))};
   }
   const batch=tools.length>1;
   ensure(tools.length>=1&&tools.length<=(memory22?8:ordered.isOpening?.()?2:1)&&
     tools.every(item=>(v3?require(advisory?'./firstryV4':'./firstryV3').actions.includes(item?.function?.name):item?.function?.name===require('./firstryOrder').name)&&
     typeof item.id==='string'&&item.id&&item.id.length<=200&&!consumed.has(item.id))&&
     new Set(tools.map(item=>item.id)).size===tools.length,'invalid-tools');
   // One transition, one spoken response, one result per authenticated ID.
   const respond=choice=>({results:[choice,...tools.slice(1).map(item=>({toolCallId:item.id,result:'SAME_TURN'}))]});
   let turn=t,batchRisk=false,batchVeto=false,smsConsent;
   if(memory22){
     const decoder=understanding23?require('./firstryUnderstanding23'):require('./firstryTurn22');
     const combined=decoder.combine(tools,ordered.phase(),turnRisk);
     ensure(combined,'invalid-arguments');
     batchRisk=combined.hazard;batchVeto=combined.veto;smsConsent=combined.smsConsent;
     turn={id:t.id,function:{name:t.function.name,arguments:combined.values},hint:combined.hint};
   }else if(batch){
     ensure(tools.every(item=>require('./firstryDetails').read(item)),'invalid-arguments');
     turn={id:t.id,function:{name:t.function.name,arguments:{}}};
   }
   if(batch)opening?.close();
   for(const item of tools)consumed.add(item.id);
   const choice=ordered.step(turn,m.artifact.messages,now,lastInterrupt,transcripts,veto||batchVeto,
     snapshotHazard||batchRisk,edges,opening);
   if(choice.result!=='WAIT_FOR_OPENING')opening?.close();
   if(!choice.mapped)return respond(choice);
   // Reuse the original single-window proof and 500 ms settlement. The
   // router cannot approve its own result or authorize a transport.
   const {mapped,clarified}=choice;
   ensure(!used||clarified&&clarification&&!clarification.attempted&&clarification.callId===call.id&&
     m.timestamp>clarification.issued&&t.id!==clarification.id,'invalid-clarification');
   if(clarified)clarification.attempted=true;
   used=true;
   const row={role:'tool_calls',time:m.timestamp,toolCalls:[t]};
   const evidence={id:call.id,type:call.type,artifact:{messages:[...mapped,row]},liveStage:{time:now,toolCallId:t.id}};
   return new Promise(resolve=>{
    pending={call:evidence,mapped,affirmed:memory22&&smsConsent==='yes',stageTime:m.timestamp,answer:mapped.at(-1),row,resolve,timer:setTimeout(()=>finish(),6000)};
    reason='settling';
    if(ordered&&conflicts(mapped)){veto=true;reason='changed-answer';finish(claims,true);}
    else current();
   }).then(response=>{
    const clarify=response.results[0].result===clarifyCode;
    // An authenticated event can settle a decision just before the lab
    // appends its observation. Recheck the complete traces at publication.
    const approval=!!evidence.liveStage.confirmation&&!ended&&!veto&&reason==='verified';
    const pair=approval&&playbackPair(mapped.at(-2),mapped.at(-1),clarified);
    const verified=approval&&(!spoken.fixed||spoken.complete(pair.question,pair.answer,
      clarified?clarifyAsk:ask,lastInterrupt));
    if(approval&&!verified)reason='unverified-playback';
    const hazard=snapshotHazard||transcripts.some(x=>x.originalRisk||turnRisk(x.text));
    const receipt=ordered.settle(t.id,clarify,verified,hazard);
    if(verified&&evidence.liveStage.confirmation.timed)timedApproval=true;
    return respond(receipt);
   });
  }
  const followup=clarification&&!clarification.attempted&&!claims.length&&clarification.callId===call.id;
  ensure((!used||followup)&&!veto&&!ended&&!call.endedAt&&!call.endedReason&&Number.isFinite(m.timestamp)&&
   now-m.timestamp<5000&&m.timestamp<=now+2000,'inactive');
  const tools=m.toolCallList||m.toolCalls,t=tools?.[0];
  if(!used&&pricing&&tools?.length===1&&t?.function?.name===rates.name){
   ensure(Array.isArray(m.artifact?.messages)&&!consent.disputed(m.artifact.messages),'history');
   return {results:[pricing.issue(t,publicMessages(m.artifact.messages),now,lastInterrupt,lastSpeech)]};
  }
  if(!used&&intake&&tools?.length===1&&t?.function?.name===recap.name){
   ensure(Array.isArray(m.artifact?.messages),'history');
   // Word and speech clocks can also drift on a short clarification.
   // Require an independent matching final and exactly one completed turn.
   // This callback cannot settle a recap or SMS permission.
   function confirmDelayedTurn(answer,questionEnd){
    const turn=transcripts.filter(x=>x.time>=questionEnd),final=turn.at(-1);
    if(!final?.final||final.time>now||final.text.includes('?')||
       labTurn(edges,[final],answer,questionEnd)!=='complete')return false;
    const start=edges.at(-2).time,stop=edges.at(-1).time;
    return start===lastSpeech&&turn.every(x=>!x.disputed&&(x===final||
      (!x.final&&x.time>=start-300&&x.time<=stop&&!x.text.includes('?')&&norm(x.text)&&
        (norm(final.text)+' ').startsWith(norm(x.text)+' '))));
   }
   let history;
   try{history=pricing.history(publicMessages(m.artifact.messages),true);}
   catch(e){
    if(e.safe!=='unverified-rates')throw e;
    veto=true;
    return {results:[{toolCallId:t.id,result:'HOLD'}]};
   }
   const result=intake.answer(t,history,now,lastInterrupt,lastSpeech,confirmDelayedTurn);
   return {results:[{toolCallId:t.id,result}]};
  }
  ensure(tools?.length===1&&t.id&&t.function?.name===stage,'tool');
  used=true;
  try{
   if(followup){
    clarification.attempted=true;
    ensure(t.id!==clarification.id&&m.timestamp>clarification.issued,'replayed-clarification');
   }
   const msgs=consentRows(m.artifact.messages);
   const row=msgs.at(-1).role==='tool_calls'?msgs.pop():{role:'tool_calls',time:m.timestamp,toolCalls:[t]};
   ensure(row.toolCalls?.length===1&&row.toolCalls[0].id===t.id&&row.toolCalls[0].function.name===stage&&
    row.time<=now&&row.time>msgs.at(-1).time&&now-msgs.at(-1).endTime<5000,'stage');
   if(intake)singleApproval(msgs,followup?clarifyAsk:expected,now);
   const q=msgs.at(-1);
   const early=['bot','assistant'].includes(q.role)&&same(q.message??q.content,followup?clarifyAsk:expected)&&
     Number.isFinite(q.endTime)&&q.endTime<=row.time&&q.time<q.endTime;
   const mapped=early?null:verify(msgs);
   const evidence={id:call.id,type:call.type,assistantId:call.assistantId,phoneNumberId:call.phoneNumberId,
    status:'in-progress',customer:{number:c.to},artifact:{messages:[...msgs,row]},liveStage:{time:now,toolCallId:t.id}};
   if(followup)evidence.liveStage.clarified=true;
   return new Promise(resolve=>{
    pending={call:evidence,mapped,stageTime:row.time,answer:early?null:q,prefix:early?msgs:null,row,resolve,timer:setTimeout(()=>finish(),14200)};
    reason='settling';current();
   });
  }catch(e){
   reason=e.safe||'invalid';
   return {results:[{toolCallId:t.id,result:'Held. No texts sent.',message:{type:'request-complete',role:'assistant',
    content:"I didn't send any texts. "+farewell,endCallAfterSpokenEnabled:false}}]};
  }
 }
 return {callbackNote:()=>snapshotHazard||transcripts.some(x=>x.originalRisk||turnRisk(x.text))?null:ordered?.callbackNote?.(),
  reserveReminder:gap=>!ended&&!veto&&!snapshotHazard&&!pending&&ordered?.reserveReminder?.(gap),
  plan:(a,tools)=>plan(c,a,tools,host,key),event,current,finish,diagnostic:()=>ordered?.diagnostic(),timedApproval:()=>timedApproval,reason:()=>reason,
  ...(c.simulationOnly===true?{simulationPlan:()=>voicePlan([],host,key)}:{})};
}
module.exports={create,proof,previewProof,ask,previewAsk:ask,clarifyAsk,stage,label,bodies};
