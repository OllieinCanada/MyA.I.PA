'use strict';
// Standalone Vapi WebSocket simulation. Never attach a phone, saved assistant,
// tools or a production server. No caller-supplied audio or text.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {setTimeout:wait}=require('node:timers/promises');
const {synthesize}=require('../audio');
const {cases}=require('../scenarios');
const {measure}=require('../experiment');
const {config,replay,compatible,step}=require('./replay');
const {session}=require('./session');

async function request(){
  const {assistant}=await config();
  return {assistant:{...assistant,maxDurationSeconds:180,serverMessages:[],
    clientMessages:['transcript','speech-update','status-update']},
    transport:{provider:'vapi.websocket',audioFormat:{format:'mulaw',container:'raw',sampleRate:8000}}};
}

// Drive one synthetic response after each quiet interval. Require actual
// non-silent inbound audio. A quiet interval is never a playback receipt.
function driver(clips,guard){
  let next=0,offset=0,lastAudio=null,sending=false,finished=false;
  return {
    hear(bytes,ms){
      if(!sending&&bytes.some(b=>(b&127)<112))lastAudio=ms;
    },
    frame(ms){
      if(!sending&&lastAudio!==null&&ms-lastAudio>=1100){
        if(next===clips.length){finished=true;return null;}
        if(guard&&!guard.permit(next))return null;
        sending=true;
        lastAudio=null;
      }
      const frame=Buffer.alloc(160,255);
      if(sending){
        const clip=clips[next];
        clip.copy(frame,0,offset,offset+160);
        offset+=160;
        if(offset>=clip.length){next++;offset=0;sending=false;}
      }
      return frame;
    },
    result:()=>({answersPlayed:next,total:clips.length,heardClosingAudio:finished})
  };
}
// Run the V2 reference controller alongside the synthetic customer. Do
// not let the tester feed an answer into a different question. These
// simulated steps predict the next prompt, never verify model perception.
function caller(answers){
  const reference=session();
  const pending=[];
  let blocked=null;
  return {
    transcript(message){
      if(message.type==='transcript'&&message.role==='assistant'&&message.transcriptType==='final'
        &&typeof message.transcript==='string')pending.push(message.transcript);
    },
    permit(i){
      const {turn}=reference.snapshot();
      if(!turn||!compatible(turn,pending.join(' '))){
        blocked=turn?.field||'closed';
        return false;
      }
      pending.length=0;
      step(reference,answers[i]);
      return true;
    },
    blocked:()=>blocked
  };
}
function stream(url,clips,answers){
  const address=new URL(url);
  if(address.protocol!=='wss:'||address.hostname!=='api.vapi.ai'||address.username||address.password)
    throw Error('Unexpected media endpoint');
  return new Promise((resolve,reject)=>{
    const socket=new WebSocket(address);
    socket.binaryType='arraybuffer';
    const guard=caller(answers);
    const d=driver(clips,guard);
    let timer,done=false;
    const stop=failed=>{
      if(done)return;
      done=true;clearInterval(timer);clearTimeout(limit);
      socket.close();
      if(failed)reject(Error('Voice stream interrupted'));
      else resolve({...d.result(),blocked:guard.blocked()});
    };
    const limit=setTimeout(()=>stop(true),185000);
    socket.onmessage=({data})=>{
      if(data instanceof ArrayBuffer)d.hear(Buffer.from(data),performance.now());
      else if(typeof data==='string'){
        try{const item=JSON.parse(data);guard.transcript(item.message??item);}
        catch{stop(true);}
      }
    };
    socket.onerror=()=>stop(true);
    socket.onclose=()=>stop(false);
    socket.onopen=()=>{
      timer=setInterval(()=>{
        if(socket.readyState!==1||socket.bufferedAmount>16000)return stop(true);
        const frame=d.frame(performance.now());
        if(frame)socket.send(frame);
        else stop(false);
      },20);
    };
  });
}
async function observe(id,messages){
  const msgs=messages.filter(m=>['assistant','bot','user'].includes(m.role))
    .map(({role,message,time,endTime})=>({role,message,time,endTime,end:endTime}));
  const observations=await measure('gpt-live-1.1',msgs);
  return {id,observations,pricing:require('./pricing').reviewPricing(msgs),shadow:replay({id,msgs},true),audioVerified:false,productionReady:false};
}
async function run(args){
  const [flag,id]=args;
  const scenario=cases.find(c=>c.id===id);
  if(args.length!==2||flag!=='--paid-synthetic'||!scenario||!process.env.VAPI_LAB_PRIVATE_KEY)
    throw Error('Requires one synthetic case, explicit opt-in and lab access');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'v2-'));
  let clips;
  try{clips=scenario.answers.map(s=>synthesize(s,'kal',tmp));}
  finally{fs.rmSync(tmp,{recursive:true,force:true});}
  async function api(endpoint,options={}){
    const res=await fetch('https://api.vapi.ai/call'+endpoint,{...options,redirect:'error',
      signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+process.env.VAPI_LAB_PRIVATE_KEY,
        'Content-Type':'application/json'}});
    if(!res.ok)throw Error('Provider unavailable');
    return res.json();
  }
  const call=await api('',{method:'POST',body:JSON.stringify(await request())});
  if(!/^[a-f0-9-]{36}$/i.test(call.id)||call.transport?.provider!=='vapi.websocket')throw Error('Unexpected call');
  const media=await stream(call.transport.websocketCallUrl,clips,scenario.answers);
  for(let n=0;n<10;n++){
    await wait(3000);
    const result=await api('/'+call.id);
    if(result.id===call.id&&result.status==='ended'&&result.artifact?.messages?.length){
      return {media,...await observe(id,result.artifact.messages)};
    }
  }
  throw Error('Incomplete recording');
}
if(require.main===module)run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,2)))
  .catch(()=>{console.error('Simulation unavailable or incomplete. Verify the run in Vapi before retrying.');process.exitCode=1;});
module.exports={driver,request,observe,run,caller};
