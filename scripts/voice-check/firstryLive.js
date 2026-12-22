'use strict';
// One QA call only. No party or message body is selected by the model.
const crypto=require('node:crypto');
const cfg=require('./firstry.json');
const {preview,review,sms,permission}=require('./firstry');
const {norm}=require('./copyPolicy');
const {spokenStatus,publicMessages}=require('./inCall');
const ask='May I send the team summary and your confirmation as two texts to this number?';
const farewell='Thank you for calling First Try Electrical. Have a great day!';
const stage='confirm_firstry_test_texts';
const label='Firstry Electrical TEST';
const bodies=['team copy: Test request confirmed. No service order was created.',
 'caller confirmation: Your test is complete. No visit or callback was booked.']
 .map(body=>label+' - '+body+' Reply STOP to opt out.');
const ensure=(value,reason)=>{if(!value)throw Object.assign(Error('Rejected QA event'),{safe:reason});};
const prompt=cfg.instructions
 .replace('You cannot book, dispatch, contact anyone or send real texts.', 'You cannot book, dispatch or contact staff. With explicit consent, two real test texts go only to the person on this line.')
 .replace('Simulated verified incoming line.', 'Verified outbound test recipient. Both texts go to this same phone. No actual job will be created.')
 .replace('No preview on','No texts on')
 .replace(sms,ask)
 .replace('sure or yes you may','sure, sure go ahead, or yes you may')
 .replace(/Only after clear consent call preview_pair.*\nE\. /,
 'Only after a clear yes to the standalone two-text question, silently invoke '+stage+' once. Wait. The tool speaks the actual status and the full farewell for you. Never guess the outcome, repeat the farewell or call it twice. After its spoken result wait for one final reply. If the tool fails, never claim success.\nE. Only if the tool has not spoken a farewell: ')
 .replace('After a work preference ask only the callback question without echoing the answer.',
 'After receiving the work preference, your entire reply is "What time is best for the team to call you back?" Do not echo or add anything.')
 .replace('preferred work start, then','"When would you prefer the work to start?", then');
function plan(c,a,tools,host,key){
 ensure(a.name===cfg.name&&a.model.messages[0].content===cfg.instructions&&
   a.firstMessage===cfg.firstMessage&&a.voice?.voiceId==='Jess'&&!a.server?.url&&!a.serverUrl&&
   tools.length===1&&tools[0].type==='endCall'&&tools[0].id===c.toolIds[0]&&!tools[0].server?.url&&
   tools[0].messages?.length===1&&tools[0].messages[0].blocking===true&&tools[0].messages[0].content==='Thank you.',
   'unexpected-voice-config');
 ensure(c.stage===stage&&c.permission===ask&&c.qaLabel===label&&c.inCallSms===true&&
   !c.review&&!c.directory&&!c.setupOnly&&c.name===cfg.name,'unexpected-plan');
 const server={url:host+'/private-live',headers:{'x-private-call':key},timeoutSeconds:18};
 return {
  firstMessage:'Hi, this is the automated First Try Electrical test receptionist. This test is recorded. How can I help you?',
  firstMessageMode:'assistant-speaks-first',server,serverMessages:['speech-update','status-update','user-interrupted','transcript'],
  endCallPhrases:[],maxDurationSeconds:280,silenceTimeoutSeconds:25,backgroundSound:'off',
  transcriber:cfg.transcriber,voice:cfg.voice,
  hooks:[{on:'customer.speech.timeout',options:{timeoutSeconds:7,triggerMaxCount:1,triggerResetMode:'onUserSpeech'},
   do:[{type:'message.add',triggerResponseEnabled:true,message:{role:'system',content:'If you already said the farewell, invoke endCall. If the SMS tool is pending wait. Otherwise ask only about a missing detail. Silence is never permission.'}}]}],
  model:{provider:'openai',model:'gpt-4o',temperature:0.1,messages:[{role:'system',content:prompt}],
   toolIds:c.toolIds,tools:[{type:'function',async:false,server,function:{name:stage,
    description:'Only for explicit consent to BOTH test texts to this number. No parameters. Never retry.',
    parameters:{type:'object',properties:{},required:[]}},
    messages:[{type:'request-start',content:'One moment.',blocking:false},
    {type:'request-failed',role:'assistant',content:"I couldn't verify the text status. "+farewell,endCallAfterSpokenEnabled:false}]}]}
 };
}
// Use the same review policy for a more explicit, test-only permission sentence.
// Never treat the old simulated question as real permission.
function proof(rows){
 ensure(rows.length>=2&&rows.length<150,'history');
 const last=rows.at(-1),q=rows.at(-2);
 ensure(last.role==='user'&&permission(last.message??last.content)&&['bot','assistant'].includes(q.role)&&
   norm(q.message??q.content)===norm(ask),'incomplete-consent');
 const mapped=rows.map(r=>{
  const raw=r.message??r.content;
  ensure(typeof raw==='string'&&(!r.content||!r.message||r.content===r.message),'ambiguous');
  if(r.role==='user')return r;
  ensure(['bot','assistant'].includes(r.role)&&norm(raw)!==norm(sms),'wrong-question');
  return norm(raw)===norm(ask)?{...r,message:sms,content:sms}:r;
 });
 const findings=review(mapped);
 ensure(!findings.length,'guard-'+findings.join('-'));
 return mapped;
}
function create(c,host,claims,bind){
 const key=crypto.randomBytes(32).toString('hex');
 let ended=false,used=false,pending,lastSpeech=0,reason='waiting',transcripts=[];
 function finish(status=claims,interrupt=false){
  if(!pending)return;
  const {timer,resolve,call}=pending;clearTimeout(timer);pending=null;
  const speech=spokenStatus(status);
  const message=interrupt?{role:'system',type:'request-complete',content:'Stop. Attend to new danger or withdrawal. No retries. Status: '+speech}:
   {role:'assistant',type:'request-complete',content:speech+' '+farewell,endCallAfterSpokenEnabled:false};
  resolve({results:[{toolCallId:call.liveStage.toolCallId,result:speech,message}]});
 }
 function current(){
  if(!pending||ended)return;
  const {answer,call,mapped,stageTime}=pending;
  const now=Date.now(),relevant=transcripts.filter(t=>t.time>=answer.time);
  const final=relevant.findLast(t=>t.final);
  if(lastSpeech>=Math.min(answer.endTime,stageTime)||
     relevant.some(t=>t.disputed||(!t.final&&(t.time>=answer.endTime||!t.text||
      !(norm(answer.message??answer.content)+' ').startsWith(norm(t.text)+' ')))||
      (t.final&&(!permission(t.text)||norm(t.text)!==norm(answer.message??answer.content))))){
    reason='interrupted';finish(claims,true);return;
  }
  if(!call.liveStage.confirmation){
    if(now-call.liveStage.time>2600){reason='missing-final';finish();return;}
    if(!final||relevant.at(-1)!==final||now<Math.max(final.received,answer.endTime)+500)return;
    const rows=[...mapped.slice(0,-1),{...mapped.at(-1),message:final.text}];
    const verdict=preview(mapped,[{session:call.id,rows,kind:'snapshot',final:true,at:Math.max(answer.endTime,final.received)}],
     {session:call.id,verified:true,now});
    if(verdict.copies!==2){reason='unsettled';finish();return;}
    call.liveStage.confirmation={settledAt:now};
    reason='verified';
  }
  return call;
 }
 function event(event,value){
  ensure(typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)&&crypto.timingSafeEqual(Buffer.from(value),Buffer.from(key)),'private');
  const m=event.message,{call}=m,now=Date.now();
  bind(call);
  if(m.type!=='tool-calls'){
   if(m.type==='status-update'&&['ended','forwarding','transferred'].includes(m.status))ended=true;
   if(m.type==='user-interrupted'||m.type==='speech-update'&&m.role==='user'&&m.status==='started')
    lastSpeech=Math.max(lastSpeech,Number.isFinite(m.timestamp)?m.timestamp:now);
   if(m.type==='transcript'&&m.role==='user'){
    if(transcripts.length>=480)ended=true;
    else transcripts.push({time:Number.isFinite(m.timestamp)?m.timestamp:now,received:now,
     text:m.transcript,final:m.transcriptType==='final',disputed:!Number.isFinite(m.timestamp)||
      m.timestamp>now+2000||m.interrupted||m.isFiltered||m.detectedThreats?.length||
      (m.originalTranscript!=null&&norm(m.originalTranscript)!==norm(m.transcript))});
   }
   if(ended)finish(claims,true);else current();
   return {};
  }
  ensure(!used&&!ended&&!call.endedAt&&!call.endedReason&&Number.isFinite(m.timestamp)&&
   now-m.timestamp<5000&&m.timestamp<=now+2000,'inactive');
  const tools=m.toolCallList||m.toolCalls,t=tools?.[0];
  ensure(tools?.length===1&&t.id&&t.function?.name===stage,'tool');
  used=true;
  try{
   const msgs=publicMessages(m.artifact.messages);
   const row=msgs.at(-1).role==='tool_calls'?msgs.pop():{role:'tool_calls',time:m.timestamp,toolCalls:[t]};
   ensure(row.toolCalls?.length===1&&row.toolCalls[0].id===t.id&&row.toolCalls[0].function.name===stage&&
    row.time<=now&&row.time>msgs.at(-1).time&&now-msgs.at(-1).endTime<5000,'stage');
   const mapped=proof(msgs);
   const evidence={id:call.id,type:call.type,assistantId:call.assistantId,phoneNumberId:call.phoneNumberId,
    status:'in-progress',customer:{number:c.to},artifact:{messages:[...msgs,row]},liveStage:{time:now,toolCallId:t.id}};
   return new Promise(resolve=>{
    pending={call:evidence,mapped,stageTime:row.time,answer:msgs.at(-1),resolve,timer:setTimeout(()=>finish(),14200)};
    reason='settling';current();
   });
  }catch(e){
   reason=e.safe||'invalid';
   return {results:[{toolCallId:t.id,result:'Held. No texts sent.',message:{type:'request-complete',role:'assistant',
    content:"I didn't send any texts. "+farewell,endCallAfterSpokenEnabled:false}}]};
  }
 }
 return {plan:(a,tools)=>plan(c,a,tools,host,key),event,current,finish,reason:()=>reason};
}
module.exports={create,proof,ask,stage,label,bodies};
