'use strict';
// Signed synthetic recognition benchmark. No tools, webhooks or phone delivery.
const {stream,finished,trace}=require('./labStream');
const crypto=require('node:crypto');
const arms=['base','terms','flux'];
const electrical=['pool pump','swimming pool pump','sump pump','heat pump','pool heater',
  'GFCI outlet','junction box','disconnect switch','breaker panel','outdoor receptacle',
  'dedicated circuit','service upgrade','panel inspection','electrical installation'];
function plan(arm,host){
  if(!arms.includes(arm))throw Error('arm');
  const guard=require('./firstryLive').create({simulationOnly:true,ordered:true,balanced:true,
    combined:true,memory22:true,understanding23:true},host,[],()=>{});
  const {assistant:a,transport}=require('./firstryLab').plan(guard,true,false,true,false,false,true,true);
  const t=a.transcriber;
  const keyterm=[...new Set([...t.keyterm,...electrical])];
  const transcriber=arm==='base'?t:arm==='terms'?{...t,keyterm}:
    {provider:'deepgram',model:'flux-general-en',keyterm};
  return {transport,assistant:{name:'Firstry V2.3 audio QA '+arm,voice:a.voice,transcriber,
    firstMessage:'Ready.',backgroundSound:'off',maxDurationSeconds:185,silenceTimeoutSeconds:25,
    serverMessages:[],clientMessages:['transcript','speech-update','status-update'],
    model:{provider:'openai',model:'gpt-4o',temperature:0,messages:[
      {role:'system',content:'Synthetic transcription test only. Reply to each sample with just the word OK. Never take action.'}]}}};
}
function create(c,host,vapi){
  const keys=Object.keys(c.clips);
  const clips=new Map(),runs=new Map();
  let closed=false;
  function check(x){if(!x)throw Object.assign(Error('invalid'),{safe:'invalid-benchmark'});}
  check(c.host===host&&keys.length===23&&!c.handset);
  const run=async p=>{
    check(!closed);
    if(p.action==='preflight')return {phone:false,sms:false,limit:3,clips:keys.length};
    if(p.action==='sample'){
      const b=Buffer.from(p.pcm,'base64');
      check(!runs.size&&b.length>0&&b.length<=120000&&Object.hasOwn(c.clips,p.name)&&
        crypto.createHash('sha256').update(b).digest('hex')===c.clips[p.name]);
      clips.set(p.name,b);return {size:b.length};
    }
    if(p.action==='simulate'){
      check(arms.includes(p.arm)&&!runs.has(p.arm)&&clips.size===keys.length);
      const s={events:[],window:{finish(){clearInterval(s.tick);}},end:0,voiced:0,
        audio:Buffer.alloc(190*32000),timeoutMs:178000};
      runs.set(p.arm,s);
      const r=await vapi('call','POST',plan(p.arm,host));
      check(r.id&&r.transport?.provider==='vapi.websocket'&&!r.phoneNumberId&&!r.customer?.number);
      s.id=r.id;s.start=Date.now();
      stream(s,r.transport.websocketCallUrl);
      let index=0,next;
      s.tick=setInterval(()=>{
        if(s.socket.readyState!==1||s.done)return;
        next??=Date.now()+4500;
        if(Date.now()<next||s.play?.length)return;
        if(index===keys.length)return finished(s,'complete');
        const name=keys[index++];
        trace(s,'fixture',{name});s.play=clips.get(name);next=Date.now()+6600;
      },20);
      return {id:s.id};
    }
    const s=runs.get(p.arm);
    check(p.action==='observe'&&s?.id);
    return {events:s.events,done:s.done};
  };
  run.close=()=>{closed=true;for(const s of runs.values())finished(s,'closed');};
  return run;
}
module.exports={plan,create};
