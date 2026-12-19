'use strict';
// Private repair harness only. The controller owns the caller-facing track.
// This module never treats model-generated speech as a playout acknowledgement.
const {randomUUID}=require('node:crypto');
const {session,pricing,questions}=require('./session');
const {spokenQuestionKey:key}=require('../../../server/spokenQuestionMatch');
const FRAME=160, MS=20, HOLD=1000;
const active=b=>(b&127)<112;
const pad=clip=>{
  if(!Buffer.isBuffer(clip)||!clip.some(active)||clip.length>240000)throw Error('Missing speech');
  const out=Buffer.alloc(Math.ceil(clip.length/FRAME)*FRAME,255);
  clip.copy(out);
  return out;
};

// Sink runs independently of the sender. It consumes one frame per tick
// and reports the bytes it received only after the last frame drained.
function receiver(){
  let reading;
  return {
    write({id,seq,data},at){
      if(!reading)reading={id,frames:[],started:at,last:-Infinity};
      if(id!==reading.id||seq!==reading.frames.length||data.length!==FRAME||
        at<reading.last+MS)throw Error('Out of order media');
      reading.frames.push(Buffer.from(data));
      reading.last=at;
    },
    clear(){reading=undefined;},
    drain(at){
      if(!reading||at<reading.last+MS)return null;
      const {id,frames,started}=reading;
      reading=undefined;
      return {id,started,end:at,bytes:Buffer.concat(frames)};
    }
  };
}
function bridge({clips,sink=receiver()}){
  const control=session(),history=[],consumed=new Set();
  const approved=new Map([...clips].map(([text,data])=>[text,pad(data)]));
  let play,caller,now=0,quietUntil=0,failed,lastClause=0,opened=0;
  let proposed='',answered=false;
  const state=()=>control.snapshot();
  function clock(at){
    if(!Number.isFinite(at)||at<now)throw Error('Invalid clock');
    now=at;
  }
  function stop(reason){
    sink.clear();play=null;failed=reason;
  }
  function emit(type,token,extra={}){
    control.receive({type,session:state().id,token,id:randomUUID(),at:now,...extra});
  }
  function start(){
    const {turn}=state();
    if(!turn||failed||caller||play||answered||now<quietUntil)return;
    // Only a matching GPT-Live proposal can open the greeting, name
    // and address turns. Protected audio is owned by the controller.
    if(turn.field!=='price'&&turn.field!=='safety'){
      if(!['job','name','streetAddress'].includes(turn.field))return stop('outside_repair_test');
      if(key(proposed)!==key(turn.text))return;
    }
    const index=turn.field==='price'?lastClause:null;
    const script=index===null?turn.text:pricing[index];
    const data=approved.get(script);
    if(!data)return stop('missing_clip');
    play={id:randomUUID(),token:turn.token,field:turn.field,index,script,data,offset:0,start:now,next:now};
    history.push({field:turn.field,index,start:now});
    proposed='';
  }
  function tick(at){
    clock(at);
    if(failed||state().closed)return;
    if(caller&&caller.end!=null&&at-caller.end>6000)return stop('missing_final');
    if(!caller&&!play&&at-opened>30000)return stop('turn_timeout');
    start();
    if(!play||at<play.next)return;
    const p=play;
    try{
      if(p.offset<p.data.length){
        const data=Buffer.from(p.data.subarray(p.offset,p.offset+FRAME));
        sink.write({id:p.id,seq:p.offset/FRAME,data},at);
        p.offset+=FRAME;p.next=at+MS;
        return;
      }
      if(at>p.next+1500)return stop('missing_drain');
      const ack=sink.drain(at);
      if(!ack)return;
      if(ack.id!==p.id||ack.started!==p.start||ack.end!==at||
        at-p.start<p.data.length/8||!p.data.equals(ack.bytes)||
        state().turn?.token!==p.token)return stop('invalid_drain');
      const event={start:p.start,end:at,script:p.script,index:p.index,complete:true,cleared:false};
      emit(p.index===null?'played':'clause',p.token,event);
      if(state().turn?.token!==p.token)return stop('receipt_rejected');
      Object.assign(history.at(-1),{end:at,frames:p.offset/FRAME,verified:true});
      play=null;
      if(p.index!==null)lastClause++;
      answered=p.index===null||lastClause===pricing.length;
      opened=at;
    }catch{return stop('media_fault');}
  }
  function begin(at){
    clock(at);
    const {turn}=state();
    if(failed||!turn||caller)return stop('unexpected_input');
    if(!answered){
      if(turn.field!=='price'||turn.retry)return stop('unsafe_interruption');
      if(play){history.at(-1).cleared=true;sink.clear();play=null;}
      emit('interrupt',turn.token,{start:at});
      if(state().turn?.field!=='price'||!state().turn.retry)return stop('recovery_failed');
    }
    // Capture at actual input onset, not when a delayed transcript arrives.
    caller={token:turn.token,start:at,field:turn.field,early:!answered};
    proposed='';
  }
  function end(at){
    clock(at);
    if(!caller||caller.end!=null||at<=caller.start)return stop('invalid_input');
    caller.end=at;
    quietUntil=at+HOLD;
  }
  function transcript(event,at){
    clock(at);
    if(failed||state().closed||event.type!=='transcript'||event.transcriptType!=='final')return;
    const text=event.transcript;
    if(typeof text!=='string'||!key(text))return;
    if(event.role==='assistant'){
      if(caller&&caller.end==null)return;
      const field=state().turn?.field;
      if(field==='price'&&(!caller||caller.early))return;
      proposed=(proposed+' '+text).trim();
      return;
    }
    if(event.role!=='user')return;
    if(event.id&&consumed.has(event.id))return;
    if(event.id)consumed.add(event.id);
    if(!caller||caller.end==null)return stop('unbound_final');
    if(at-caller.end>6000)return stop('late_final');
    const {token,start,early,field}=caller;
    emit('final',token,{text,start});
    caller=null;
    if(state().closed)return;
    if(!early&&(state().turn?.field===field||state().turn?.retry))return stop('answer_not_accepted');
    if(early)proposed='';
    answered=false;opened=at;
  }
  function result(){
    const {turn,trace,closed}=state();
    return {pending:turn?.field,waiting:answered&&!caller,failed,closed:closed?.reason,trace,
      history:structuredClone(history),quietUntil,dispatchEnabled:false};
  }
  return {tick,begin,end,transcript,result};
}
module.exports={bridge,receiver,pad,FRAME,MS,HOLD};
