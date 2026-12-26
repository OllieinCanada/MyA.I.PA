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
module.exports={missed,idle,watch};
