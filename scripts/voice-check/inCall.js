'use strict';
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {checkEvent}=require('./directory');

const closing='Thank you for calling Monday Electrical. Have a great day!';
const uncertain="I couldn't confirm both texts.";
const header='x-private-call';
const windowMs=12000;
function check(ok){if(!ok)throw Error('inactive live request');}

function spokenStatus(rows){
  const accepted=rows.filter(r=>['queued','accepted','sending','sent','delivered'].includes(r.status)&&!r.code);
  if(accepted.length===2){
    if(accepted.every(r=>['sent','delivered'].includes(r.status)))return "I've sent both texts.";
    return "I've submitted both texts. They're still processing.";
  }
  if(accepted.length===1)return "I could only confirm one text was submitted.";
  if(!rows.length)return "I haven't sent any texts.";
  return uncertain;
}

// Replace the same named function for this one call. No updates to the
// saved assistant, existing tool messages or any inbound number.
function overrides(a,c,stage,server){
  const [old,tail,...extra]=a.model.messages[0].content.split('PRIVATE TOOL CLOSING:');
  const original='Neither tool sends messages. Final consent is checked after hang-up.';
  check(tail && !extra.length && old.includes(original) && old.includes(c.permission) &&
    c.assistantEnd==='Goodbye' && c.name==='Monday Electrical private outbound QA' &&
    c.qaLabel==='Monday Electrical TEST' && c.testBusiness===78 && c.fastClose===true);
  const prompt=old.replace(original,'The first tool checks details. The final tool waits for an independent consent and SMS check.')
    .replace('Never claim the request was recorded or that texts were sent or delivered.',
      'Never infer or invent a message status. Only the final tool can announce a verified SMS outcome.')
    .replace('If a tool fails, say only that you could not complete the request and close without retrying.',
      'If the intake check fails, explain briefly and close without retrying.').trimEnd()+
    '\n\nPRIVATE CALL ENDING: After a clear answer approving both texts, invoke '+c.stage+
    ' immediately and silently once. It speaks the status and the full farewell. Do not add to it or repeat it. Never retry, even after a correction or a tool error. '+
    'After a refusal or unclear final answer do not invoke it. Say "I won’t send any texts. '+closing+'" '+
    'For every routine closing, the farewell is "'+closing+'" exactly once. When the final tool returns, it has already spoken this for you. Wait for the caller. Do not say goodbye or end the call yet. '+
    'Allow a final reply. After a courtesy reply such as "You too" or "Thanks", invoke endCall once. Its message acknowledges the caller aloud. Never say goodbye yourself. '+
    'For silence after the farewell invoke endCall only at the timeout. Never reopen intake or repeat the farewell. '+
    'Do not end when the caller asks you to wait, asks a question, reports danger or withdraws consent. Respond to that first. Never promise to change a submitted text.';
  const hooks=structuredClone(c.hooks);
  const interrupt=hooks[0].do[0].message,quiet=hooks[1].do[0].message;
  interrupt.content=interrupt.content.replace('Once closing, honor any withdrawal or danger, but do not respond to courtesy words or say goodbye twice.',
    'While closing, listen and acknowledge the final reply once. Prioritize withdrawal and danger. Never repeat the farewell or resend.');
  quiet.content='If the farewell has been spoken, invoke endCall now. The tool speaks the closing acknowledgment. If the SMS tool is pending, keep waiting. Otherwise: '+
    quiet.content.replace('After staging or a farewell, do not reopen the conversation or repeat the goodbye. ','');
  hooks[1].options.timeoutSeconds=5;
  const tool={type:'function',async:false,server,
    function:{name:c.stage,parameters:stage.function.parameters,
      description:'After separate, explicit approval for both texts only. Wait for the spoken result. Never repeat.'},
    messages:[{type:'request-start',content:'Thanks, one moment.',blocking:false},
      {type:'request-failed',role:'assistant',content:uncertain+' '+closing,endCallAfterSpokenEnabled:false}]};
  // The filtered subscription did not emit server transcripts on WebSocket
  // calls. Subscribe to all transcripts and check finality locally.
  return {server,serverMessages:['speech-update','status-update','user-interrupted','transcript'],
    maxDurationSeconds:300,hooks,endCallPhrases:[],
    model:{provider:'openai',model:'gpt-4o',messages:[{role:'system',content:prompt}],tools:[tool,{type:'endCall',messages:[{type:'request-start',content:'Thank you.',blocking:true}]}]}};
}

function publicMessages(messages){
  return messages?.filter(m=>m.role!=='system').map(row=>{
    const {role,message,content,time,endTime,toolCallId,result}=row;
    const toolCalls=row.toolCalls?.map(t=>({id:t.id,function:{name:t.function?.name,arguments:t.function?.arguments}}));
    return {role,message,content,time,endTime,toolCallId,result,toolCalls,metadata:{llmConsumedTranscript:row.metadata?.llmConsumedTranscript}};
  });
}
const args=x=>typeof x==='string'?JSON.parse(x):x;

// The authenticated webhook can hold one voice response open. It has
// neither provider access nor an SMS capability. Only the signed operator
// can validate the transcript and authorize individual sends.
function createWindow(c,host,book,claims,checkBinding){
  check(book && c.fastClose && !c.setupOnly);
  const key=randomBytes(32).toString('hex');
  let pending,used=false,lastStart=0,discardedThrough=0,ended=false;
  // Retain recent observations in arrival order. An older timestamp can
  // carry a correction even after the matching final has been delivered.
  const transcripts=[];
  const words=v=>typeof v==='string'?v.toLowerCase().replace(/[.,!]/g,' ').replace(/\s+/g,' ').trim():'';
  function interrupted(){
    if(!pending)return false;
    const answer=pending.call.artifact.messages.at(-2);
    const cutoff=Math.min(answer.endTime,pending.stageTime);
    if(lastStart>=cutoff || discardedThrough>=answer.time)return true;
    const expected=words(answer.message??answer.content);
    return transcripts.some(t=>{
      if(t.time<answer.time)return false;
      // An interim prefix during this answer is neither a second turn
      // nor independent evidence of consent. Never ignore a correction,
      // an untrusted timestamp, or new speech after the answer.
      if(t.partial && !t.disputed && t.time<answer.endTime && words(t.text) &&
        (expected+' ').startsWith(words(t.text)+' '))return false;
      // A new speech start always wins. Without one, only an authenticated
      // matching final can explain an event at or after the tool timestamp.
      if(t.disputed || !expected || words(t.text)!==expected)return true;
      return t.time>=pending.stageTime && (!t.final || t.time>Date.now()+2000);
    });
  }
  function settled(){
    if(!pending.early || pending.call.liveStage.confirmation)return true;
    const {call,stageTime}=pending,answer=call.artifact.messages.at(-2),now=Date.now();
    const lastTranscript=transcripts.findLast(t=>t.time>=answer.time);
    // Waiting alone cannot turn provisional speech into consent. Require
    // an independently received, authenticated, final caller transcript.
    if(answer.role!=='user' || !(answer.time<stageTime) || answer.endTime-stageTime>500 ||
      !lastTranscript?.final || lastTranscript.disputed ||
      !(lastTranscript.time>=answer.time && lastTranscript.time<=now) ||
      !words(lastTranscript.text) || words(lastTranscript.text)!==words(answer.message??answer.content) ||
      now<Math.max(answer.endTime,call.liveStage.time,lastTranscript.receivedAt)+300)return false;
    call.liveStage.confirmation={transcriptType:'final',text:lastTranscript.text,
      timestamp:lastTranscript.time,receivedAt:lastTranscript.receivedAt,settledAt:now};
    return true;
  }
  function finish(rows=claims,interrupted=false){
    if(!pending)return;
    const {resolve,call,timer}=pending;
    clearTimeout(timer);
    pending=null;
    const status=spokenStatus(rows);
    // On fresh speech, let the model address a possible safety concern
    // instead of talking over the caller with the ordinary closing.
    const message=interrupted
      ? {role:'system',type:'request-complete',content:'Listen to the new caller turn. Prioritize danger or withdrawal. No further texts. Never retry. Use only this status if relevant: '+status}
      : {role:'assistant',type:'request-complete',content:status+' '+closing,endCallAfterSpokenEnabled:false};
    resolve({results:[{toolCallId:call.liveStage.toolCallId,result:status,message}]});
  }
  function event(event,value){
    check(typeof value==='string' && /^[0-9a-f]{64}$/.test(value) &&
      timingSafeEqual(Buffer.from(value),Buffer.from(key)));
    const m=event.message,{call}=m;
    checkBinding(call);
    const time=Date.now();
    if(m.type!=='tool-calls'){
      if(m.type==='status-update' && ['ended','forwarding','transferred'].includes(m.status))ended=true;
      const at=Number.isFinite(m.timestamp)?m.timestamp:time;
      if(m.type==='user-interrupted' || (m.type==='speech-update' && m.role==='user' && m.status==='started'))
        lastStart=Math.max(lastStart,at);
      if(m.type==='transcript' && m.role==='user'){
        // Never forget a potential conflict on overflow within this answer.
        if(transcripts.length>=32)discardedThrough=Math.max(discardedThrough,transcripts.shift().time);
        transcripts.push({time:at,text:m.transcript,receivedAt:time,
          partial:m.transcriptType==='partial' && Number.isFinite(m.timestamp),
          final:m.transcriptType==='final' && Number.isFinite(m.timestamp),
          disputed:!!m.interrupted || !!m.isFiltered || !!m.detectedThreats?.length ||
            (m.originalTranscript!=null && words(m.originalTranscript)!==words(m.transcript))});
      }
      if(ended || interrupted())finish(claims,true);
      return {};
    }
    check(!used && !ended && Number.isFinite(m.timestamp) && m.timestamp<=time+2000 &&
      time-m.timestamp<5000 && !call.endedAt && !call.endedReason);
    const [receipt]=checkEvent(event,c,call.id,book).results;
    const tool=(m.toolCallList||m.toolCalls)[0];
    check(tool.function.name===c.stage);
    used=true;
    const messages=publicMessages(m.artifact?.messages);
    check(messages?.length>=2);
    // Some tool requests carry the current call in toolCallList only.
    // Never append, substitute or infer speech or a caller answer.
    const last=messages.at(-1);
    if(last.role==='user'){
      messages.push({role:'tool_calls',time:m.timestamp,toolCalls:[{id:tool.id,
        function:{name:c.stage,arguments:tool.function.arguments}}]});
    }else{
      const t=last.toolCalls?.[0];
      check(last.role==='tool_calls' && last.toolCalls.length===1 && t.id===tool.id &&
        t.function.name===c.stage && isDeepStrictEqual(args(t.function.arguments),args(tool.function.arguments)));
    }
    const stageTime=messages.at(-1).time;
    const {id,type,assistantId,phoneNumberId}=call;
    const evidence={id,type,assistantId,phoneNumberId,status:'in-progress',customer:{number:c.to},
      artifact:{messages},liveStage:{time,...receipt}};
    return new Promise(resolve=>{
      pending={call:evidence,stageTime,early:messages.at(-2).endTime>stageTime,
        resolve,expires:time+windowMs,timer:setTimeout(finish,windowMs)};
      if(interrupted())finish(claims,true);
      else if(!JSON.parse(receipt.result).ready || !Number.isFinite(stageTime))finish();
    });
  }
  function current(){
    if(pending && Date.now()>=pending.expires)finish();
    if(pending && !settled()){
      if(Date.now()-pending.call.liveStage.time>=3000)finish();
      return;
    }
    return pending?.call;
  }
  return {event,current,finish,plan:(a,t)=>overrides(a,c,t,{
    url:host+'/private-live',timeoutSeconds:16,headers:{[header]:key}})};
}
module.exports={createWindow,publicMessages,spokenStatus,overrides};
