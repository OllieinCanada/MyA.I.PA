'use strict';
// Isolated repair test. Caller PCM is generated locally and sent to Vapi.
// Only model text proposals enter the bridge. No raw model audio bypass.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {questions,pricing}=require('./session');
const {synthesize}=require('../audio');
const {bridge,pad,FRAME,MS,HOLD}=require('./bridge');
const {request}=require('./voice');
const {spokenQuestionKey:key}=require('../../../server/spokenQuestionMatch');

const lines={
  job:'I need a ceiling fan repair.',safety:'No, there is no danger.',
  interrupt:'Yes, I understand.',price:'Yes.',name:'Test Caller.',streetAddress:'Cancel the request. Goodbye.'
};
function fixtures(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lab-bridge-'));
  try{
    const clips=new Map();
    for(const text of [questions.job,questions.safety,...pricing,questions.name,questions.streetAddress])
      clips.set(text,synthesize(text,'slt',tmp));
    const inputs=Object.fromEntries(Object.entries(lines).map(([id,text])=>[id,pad(synthesize(text,'kal',tmp))]));
    return {clips,inputs};
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
function trial(mode,media,source){
  if(!['cooperative','interrupting'].includes(mode))throw Error('Unknown caller');
  const gate=bridge(media),inputs=[];
  let active=null,due,interrupted=false,waitingFinal=false,problem;
  function message(m,at){
    if(m.type==='transcript'&&m.transcriptType==='final'&&m.role==='user'){
      // Compare the observed final against the independent test source.
      // Do not substitute script words for missing or misunderstood speech.
      const input=inputs.at(-1);
      if(!waitingFinal||!input||key(m.transcript)!==key(lines[input.field])){
        problem='unmatched_caller_final';
        return;
      }
      waitingFinal=false;
    }
    gate.transcript(m,at);
  }
  function frame(at){
    if(problem)return null;
    if(active&&at-active.last<MS)throw Error("Input frame too early");
    if(active&&active.offset===active.clip.length){
      inputs.at(-1).end=at;
      gate.end(at);
      active=null;waitingFinal=true;
    }
    // Clear before writing the frame at the interruption boundary.
    const prior=gate.result().history.at(-1);
    const cut=mode==='interrupting'&&!interrupted&&prior?.field==='price'&&
      prior.index===1&&!prior.verified&&at-prior.start>=300;
    if(cut)gate.begin(at);
    gate.tick(at);
    const r=gate.result();
    if(r.failed||r.closed)return null;
    if(!active&&!waitingFinal){
      if(r.waiting)due??=at+600;
      if(cut||(r.waiting&&at>=due)){
        const field=cut?'interrupt':r.pending;
        if(cut)interrupted=true;
        else gate.begin(at);
        active={clip:media.inputs[field],offset:0};
        inputs.push({field,start:at});
        due=undefined;
      }
    }
    if(!active)return Buffer.alloc(FRAME,255);
    const out=active.clip.subarray(active.offset,active.offset+FRAME);
    active.last=at;
    active.offset+=FRAME;
    return out;
  }
  function result(){
    const r=gate.result(),receipt=r.history.filter(h=>h.field==='price'&&h.verified);
    const fresh=inputs.find(t=>t.field==='price');
    const name=r.history.find(t=>t.field==='name');
    const ordered=receipt.length===pricing.length&&receipt.every((h,i)=>h.index===i);
    const gap=Number.isFinite(fresh?.end)&&name?name.start-fresh.end:null;
    const ok=!problem&&!r.failed&&r.closed==='declined'&&ordered&&fresh?.start>=receipt.at(-1).end&&
      gap>=HOLD&&name.verified&&interrupted===(mode==='interrupting')&&
      inputs.at(-1)?.field==='streetAddress'&&r.trace.some(t=>t.field==='price'&&t.rule==='accepted');
    return {source,mode,ok,problem:problem||r.failed,interrupted,verifiedClauses:receipt.length,
      nameGapMs:gap,inputs,playback:r.history,trace:r.trace,dispatchEnabled:false};
  }
  return {message,frame,result};
}

// Exercise the same driver, including actual mu-law frames, on a virtual
// clock. Deliberately propose the name immediately and during the interruption.
function offline(mode,media,turns){
  const t=trial(mode,media,turns?'offline recorded proposals / synthetic caller':'offline scripted provider');
  const say=(role,transcript,at)=>t.message({type:'transcript',role,transcriptType:'final',transcript},at);
  const propose=(field,at)=>{
    if(turns){
      for(const text of turns[field]||[])say('assistant',text,at);
    }else if(field==='opening')say('assistant',questions.job,at);
    else if(['interrupt','price'].includes(field))say('assistant',questions.name,at);
    else if(field==='name')say('assistant',questions.streetAddress,at);
  };
  propose('opening',0);
  let replies=0;
  for(let at=0;at<180000;at+=MS){
    if(!t.frame(at))return t.result();
    const input=t.result().inputs[replies];
    if(input?.end!=null){
      say('user',lines[input.field],at);
      propose(input.field,at);
      replies++;
    }
  }
  throw Error('Simulation exceeded duration');
}

function connect(url,mode,media,{Socket=WebSocket,now=()=>performance.now()}={}){
  const u=new URL(url);
  if(u.protocol!=='wss:'||u.hostname!=='api.vapi.ai'||u.username||u.password)throw Error('Unexpected socket');
  const t=trial(mode,media,'Vapi GPT-Live WebSocket / local rendered output');
  return new Promise((resolve,reject)=>{
    const socket=new Socket(u);
    socket.binaryType='arraybuffer';
    let timer,done=false,origin;
    const elapsed=()=>now()-origin;
    function finish(failure){
      if(done)return;
      done=true;
      clearTimeout(timer);clearTimeout(limit);
      socket.close();
      if(failure)reject(Error('Incomplete voice session'));
      else resolve(t.result());
    }
    const limit=setTimeout(()=>finish(true),185000);
    socket.onerror=socket.onclose=()=>finish(true);
    socket.onmessage=({data})=>{
      if(done||typeof data!=='string')return;
      try{
        const event=JSON.parse(data);
        t.message(event.message?.type?event.message:event,elapsed());
      }catch{finish(true);}
    };
    let nextFrame=0;
    function pump(){
      if(done)return;
      if(socket.readyState!==1||socket.bufferedAmount>3200)return finish(true);
      try{
        const at=elapsed();
        if(at<nextFrame){
          timer=setTimeout(pump,Math.ceil(nextFrame-at));
          return;
        }
        const frame=t.frame(at);
        if(!frame)return finish(false);
        socket.send(frame);
        nextFrame=at+MS;
        timer=setTimeout(pump,MS);
      }catch{finish(true);}
    }
    socket.onopen=()=>{origin=now();pump();};
  });
}
async function main(args){
  if(args.length===1&&args[0]==='offline'){
    const media=fixtures();
    return ['cooperative','interrupting'].map(mode=>offline(mode,media));
  }
  const [flag,mode]=args;
  if(args.length!==2||flag!=='--paid-synthetic'||!['cooperative','interrupting'].includes(mode)||
    !process.env.VAPI_LAB_PRIVATE_KEY)throw Error('Requires private lab access');
  const media=fixtures();
  const res=await fetch('https://api.vapi.ai/call',{method:'POST',redirect:'error',
    signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+process.env.VAPI_LAB_PRIVATE_KEY,
      'Content-Type':'application/json'},body:JSON.stringify(await request())});
  if(!res.ok)throw Error('Provider unavailable');
  const call=await res.json();
  if(call.transport?.provider!=='vapi.websocket')throw Error('Unexpected transport');
  return [await connect(call.transport.websocketCallUrl,mode,media)];
}
if(require.main===module)main(process.argv.slice(2)).then(results=>{
  console.log(JSON.stringify(results,null,2));
  if(!results.every(r=>r.ok))process.exitCode=1;
}).catch(()=>{console.error('Integrated run unavailable. Check lab access and provider session before retrying.');process.exitCode=1;});
module.exports={fixtures,connect,offline,trial,main,lines};
