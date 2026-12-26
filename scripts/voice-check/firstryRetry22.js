'use strict';
// One quiet reminder per ordinary question. The router alone supplies
// the text and reserves the attempt. No transcript is an answer here.
const {norm}=require('./copyPolicy');
const checkIn=/^(?:hello|hi|hey|sorry|pardon|what|huh|hello hello|are you there|can you hear me|what was that|come again)$/;
const repeat=/^(?:(?:can|could|would) you )?(?:please )?(?:repeat|repeat that|say that again)(?: please)?$/;
const missed=text=>checkIn.test(norm(text))||repeat.test(norm(text));
const idle=text=>/^(?:im|i am|and) still here$/.test(norm(text));
function watch(reserve,send,available){
  let timer,armed=false,speaking=false;
  function cancel(){clearTimeout(timer);armed=false;}
  function schedule(){
    clearTimeout(timer);
    if(!armed||speaking)return;
    timer=setTimeout(()=>{
      cancel();
      if(!available())return;
      const content=reserve();
      if(content)send({type:'say',content,endCallAfterSpoken:false});
    },7000);
  }
  function accept(m){
    if(!armed||!m)return;
    if(m.type==='tool-calls'||m.type==='user-interrupted'||
       m.type==='status-update'&&['ended','transferred','forwarding'].includes(m.status))return cancel();
    if(m.type==='speech-update'){
      speaking=m.status!=='stopped';
      schedule();
    }
    if(m.type==='transcript'&&m.role==='user')schedule();
  }
  return {accept,cancel,arm(){cancel();armed=true;speaking=false;}};
}
// Handset only. Only authenticated, paired speech events can start the
// short clock. Either transport can veto it, even with a partial arriving
// before speech-start. Silence alone never starts this clock.
function handset(reserve,send,available){
  let timer,armedAt,started,stopped,heard=false;
  const quiet=watch(()=>reserve(false),draft=>{cancel();send(draft);},available);
  function cancel(){
    quiet.cancel();
    clearTimeout(timer);
    armedAt=started=stopped=undefined;
  }
  function arm(ordinary=false){
    cancel();
    armedAt=Date.now();
    heard=false;
    if(ordinary)quiet.arm();
  }
  function fire(){
    cancel();
    if(!available())return;
    const content=reserve(true);
    if(content)send({type:'say',content,endCallAfterSpoken:false},true);
  }
  function accept(m,src){
    if(armedAt==null||!m)return;
    if(m.call?.endedAt||m.call?.endedReason||m.type==='tool-calls'||m.type==='user-interrupted'||
       m.type==='status-update'&&['ended','transferred','forwarding'].includes(m.status))return cancel();
    if(m.type==='conversation-update'){
      const rows=m.messages??m.artifact?.messages;
      if(Array.isArray(rows)&&rows.some(r=>r?.role==='user'&&r.time>=armedAt))return cancel();
    }
    if(started!=null&&m.type==='voice-input')return cancel();
    if(m.type==='transcript'&&m.role==='user'){
      heard=true;
      clearTimeout(timer);
      quiet.accept(m);
      return;
    }
    if(m.type!=='speech-update')return;
    if(m.isFiltered||m.interrupted||m.detectedThreats?.length)return cancel();
    if(m.role==='assistant'){
      if(started!=null&&m.status==='started')return cancel();
      if(src==='socket')quiet.accept(m);
      return;
    }
    if(m.role!=='user'||!['started','stopped'].includes(m.status))return cancel();
    if(m.status==='started'&&stopped!=null)return cancel();
    quiet.accept(m);
    if(src!=='server'||heard)return;
    const at=m.timestamp,now=Date.now();
    if(!Number.isSafeInteger(at)||at<armedAt||at>now+1000||now-at>2000)return cancel();
    if(m.status==='started'){
      if(started!=null&&started!==at)return cancel();
      started=at;
    }else if(stopped==null&&started!=null&&at>started){
      stopped=at;
      timer=setTimeout(fire,3000);
    }else if(at!==stopped)return cancel();
  }
  return {arm,accept,cancel};
}
module.exports={missed,idle,watch,handset};
