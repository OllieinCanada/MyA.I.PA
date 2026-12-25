'use strict';
// Only the five-case V2.2 WebSocket lab constructs this observer. Its one
// command contains no caller data, tool arguments, speech or decision.
const {norm}=require('./copyPolicy');
const delayMs=3000;
const reminder='Opening turn recovery only. WAIT_FOR_OPENING leaves the turn unhandled. If no other request or response has started for the first caller turn, silently call next_firstry_turn once now for that same turn. Preserve the caller’s ordinary details. If danger is mentioned use {} immediately. Do not speak, ask again, confirm anything or infer safety, pricing or SMS permission. If already handled, wait silently.';

// A targeted, signed run may use the provider's own response clock.
// The server deadline then only opens a bounded window for its result.
function hooks(model){
  const list=[{on:'customer.speech.timeout',options:{timeoutSeconds:14,triggerMaxCount:1,triggerResetMode:'never'},
    do:[{type:'say',exact:"I'm still here."}]}];
  if(model)list.push({on:'model.response.timeout',do:[{type:'message.add',triggerResponseEnabled:true,
    message:{role:'system',content:reminder+' Only once per call. Never retry a protected decision.'}}]});
  return list;
}
function watch(send,quiet,log,native=()=>false){
  let timer,superseded=false,closed=false,started=false,speaking=false,finalAt,stopAt,lastAt=0,invalidThrough=-1,issuedAt;
  function cancel(){
    clearTimeout(timer);
    timer=undefined;
  }
  function close(){closed=true;cancel();}
  function fire(){
    if(closed)return;
    close(); // reserve before I/O, including a timeout or unknown delivery
    const now=Date.now();
    if(!quiet()||now-Math.max(finalAt,stopAt)>5000)return;
    issuedAt=now;
    if(native()){
      log('opening-recovery',{status:'awaiting-native'});
      return;
    }
    log('opening-recovery',{status:'requested',delayMs});
    send({type:'add-message',triggerResponseEnabled:true,message:{role:'system',content:reminder}})
      .then(status=>log('opening-recovery',{status}))
      .catch(()=>log('opening-recovery',{status:'unconfirmed'}));
  }
  // Called only after private-event authentication and session binding.
  function accept(m,now){
    if(closed){
      if(issuedAt!=null&&(m.type==='user-interrupted'||m.type==='transcript'&&m.role==='user'||
         m.type==='speech-update'&&m.status==='started'))superseded=true;
      return;
    }
    if(m.call.endedAt||m.call.endedReason||m.type==='user-interrupted'||m.type==='tool-calls'||
       m.type==='status-update'&&['ended','transferred','forwarding'].includes(m.status))return close();
    if(!['speech-update','transcript'].includes(m.type))return;
    if(m.role!=='user'){
      if(started&&m.role==='assistant')close();
      return;
    }
    const t=m.timestamp;
    if(!Number.isSafeInteger(t)||now-t>2000||t>now+1000||m.isFiltered||m.interrupted||
       m.detectedThreats?.length)return close();
    if(t<lastAt||t<=invalidThrough){
      // An out-of-order interim can invalidate quiet, never establish it.
      // Keep the high-water mark. Require BOTH a newer final and a newer
      // stop, in either order, before starting a fresh three-second timer.
      if(m.type!=='transcript'||m.transcriptType!=='partial'||
         typeof m.transcript!=='string'||m.transcript.length>500||
         m.originalTranscript!=null&&norm(m.originalTranscript)!==norm(m.transcript))return close();
      cancel();
      invalidThrough=lastAt;
      finalAt=stopAt=undefined;
      return;
    }
    lastAt=t;
    cancel();
    if(m.type==='speech-update'){
      if(m.status==='started'){
        started=speaking=true;
        stopAt=finalAt=undefined;
        return;
      }
      if(m.status!=='stopped'||!started)return;
      speaking=false;
      stopAt=t;
    }else{
      if(m.transcriptType==='partial'){finalAt=undefined;return;}
      if(m.transcriptType!=='final'||typeof m.transcript!=='string'||!norm(m.transcript)||
         m.transcript.length>500||m.originalTranscript!=null&&norm(m.originalTranscript)!==norm(m.transcript))return close();
      finalAt=t;
    }
    if(!speaking&&finalAt!=null&&stopAt!=null)timer=setTimeout(fire,delayMs);
  }
  // Only the missing opening can use a short response window after the
  // reminder. A later question never inherits it.
  function matches(end,now){
    return !superseded&&issuedAt!=null&&now>=issuedAt&&now-issuedAt<(native()?6000:3000)&&
      Math.abs(end-stopAt)<2000&&end<=issuedAt;
  }
  return {accept,close,matches,active:()=>!closed,issued:()=>issuedAt!=null};
}
module.exports={watch,delayMs,hooks};
