'use strict';
// A separate, signed WebSocket-only lab. The custom model emits no speech
// or tool calls, even if a stale request is replayed. Only the manager can say.
const crypto=require('node:crypto');
const {trace,stream,finished}=require('./labStream');
const {connect,playback}=require('./firstryQueue24');
const {greeting,greeting25}=require('./firstryBackend24');
const {capture,corroborated}=require('./firstryRecap24');
const cases=['danger','clarify','install','repair','service','decline','noCallback','unknown','unclear','interrupt'];
const check=(v,safe='invalid-lab')=>{if(!v)throw Object.assign(Error(safe),{safe});};
function plan(host,key,v25=false,v26=false){
  const {assistant,transport}=require('./firstryBenchmark23').plan('terms',host);
  const {voice,transcriber:base}=assistant;
  const transcriber=v25&&v26?require('./firstryHearing26').transcriber(base):base;
  const events=['speech-update','transcript','status-update','voice-input'];
  return {transport,assistant:{name:v25&&v26?'Firstry V2.6 isolated voice QA':v25?'Firstry V2.5 isolated voice QA':'Firstry V2.4 isolated voice QA',voice,transcriber,
    firstMessage:v25&&v26?require('./daveIntake26').greeting:v25?greeting25:greeting,firstMessageMode:'assistant-speaks-first',
    // A brief noise on the phone must not cut off the recorded-call notice.
    // Explicit hazard stops are still sent by the manager on partial speech.
    firstMessageInterruptionsEnabled:false,
    stopSpeakingPlan:{numWords:0,voiceSeconds:0.15,backoffSeconds:1},
    backgroundSound:'off',maxDurationSeconds:185,silenceTimeoutSeconds:32,hooks:[],endCallPhrases:[],
    clientMessages:events,serverMessages:[...events,'user-interrupted'],
    server:{url:host+'/private-live',headers:{'x-private-call':key}},
    model:{provider:'custom-llm',model:'firstry-24',url:host+'/silent24',
      ...(v25&&v26?{temperature:0}:{}),headers:{'x-lab-session':key},metadataSendMode:'off'}}};
}
function create(c,host,vapi,visitor,options){
  const inbound=visitor&&options?.grimsbyTest===true?options:undefined;
  check(host===c.host&&/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host)&&c.firstryHybrid===true&&
    c.backend24===true&&require('./firstryManager23').valid(c.number)&&
    Object.keys(c).every(k=>['host','backend24','firstryHybrid','number','clips'].includes(k)));
  const v25=!!inbound?.niagara;
  const daveIntake=v25&&inbound?.v26===true;
  // This intake uses only the reviewed single-test-text recording. The
  // lab has no office inbox to which it can promise to forward a message.
  const prompts=require('./firstryFixed22').fixedLibrary(host,inbound?.testText===true,!!inbound,v25&&!daveIntake);
  const sessions=new Map(),attempts=new Set(),clips=new Map();
  let closed=false,pending=0;
  async function simulate(scenario){
    check(cases.includes(scenario)&&!attempts.has(scenario)&&
      pending+[...sessions.values()].filter(s=>!s.done).length<3,'scenario');
    check(clips.size>0&&clips.size===Object.keys(c.clips).length);
    attempts.add(scenario);
    return start();
  }
  async function start(media){
    check(!closed&&(!visitor||(!pending&&!sessions.size&&media)));
    const key=crypto.randomUUID();
    let r;
    pending++;
    try{r=await vapi('call','POST',plan(host,key,v25,inbound?.v26===true));}finally{pending--;}
    check(!closed&&r.id&&!sessions.has(r.id)&&r.type==='vapi.websocketCall'&&r.transport?.provider==='vapi.websocket'&&
      !r.assistantId&&!r.customer?.number&&!r.phoneNumberId,'transport');
    const s={id:r.id,key,v25,start:Date.now(),events:[],recordings:[],audio:Buffer.alloc(190*32000),
      voiced:0,end:0,timeoutMs:180000,telemetry:{parseErrors:0}};
    s.manager=connect(s,c.number,prompts,draft=>{
      check(!closed&&!s.done&&s.socket?.readyState===1,'socket');
      s.socket.send(JSON.stringify(draft));
    },daveIntake?{...inbound,daveIntake}:inbound);
    s.window={finish(){s.manager.stop();}};
    sessions.set(s.id,s);
    if(media){
      s.handset=media;
      media.attach(s,()=>finished(s,'handset-ended'));
      if(s.done)return;
    }
    stream(s,r.transport.websocketCallUrl);
    return {id:s.id};
  }
  function live(event,key){
    const m=event?.message,call=m?.call,s=sessions.get(call?.id);
    check(!closed&&s&&!s.done&&key===s.key&&call.type==='vapi.websocketCall'&&!call.phoneNumberId&&
      !call.customer?.number&&!call.assistantId,'binding');
    check(['transcript','speech-update','user-interrupted','voice-input','status-update'].includes(m.type));
    s.manager.server(m);
    return {};
  }
  function silent(key){
    const s=[...sessions.values()].find(s=>s.key===key);
    if(!s||s.done||closed)return;
    trace(s,'silent');
    const frame=(delta,finish_reason)=>'data: '+JSON.stringify({id:'chatcmpl-'+s.id,model:'firstry-24',
      object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),choices:[{index:0,delta,finish_reason}]})+'\n\n';
    return frame({role:'assistant',content:''},null)+frame({},'stop')+'data: [DONE]\n\n';
  }
  async function run(p){
    check(!closed);
    if(p.action==='preflight')return {backend24:true,limit:cases.length,phone:false,sms:false};
    if(p.action==='sample'){
      const b=Buffer.from(p.pcm,'base64');
      check(!attempts.size&&b.length>0&&b.length<=270000&&Object.hasOwn(c.clips,p.name)&&
        crypto.createHash('sha256').update(b).digest('hex')===c.clips[p.name]);
      clips.set(p.name,b);return {size:b.length};
    }
    if(p.action==='simulate')return simulate(p.scenario);
    const s=sessions.get(p.id);check(s);
    if(p.action==='observe')return {events:s.events.slice(p.offset||0),done:s.done,playing:!!s.play?.length,
      ms:Date.now()-s.start,voiced:s.voiced,...(s.done?{result:s.manager.snapshot()}:{})};
    if(p.action==='recapAudio'){
      const last=s.events.findLast(e=>e.kind==='order');
      const turn=s.events.slice(s.prompt.index);
      check(!s.done&&last.id===p.turn&&last.step==='RECAP'&&s.played!==p.turn&&
        !turn.some(e=>e.role==='user'||e.kind==='interim'),'stale');
      const clip=capture(s,last,turn);
      check(clip&&Date.now()-s.start>=clip.pcm.length/32+s.prompt.offset/32,'unverified-question');
      s.prompt.reviewDigest=clip.digest;
      return {pcm:clip.pcm.toString('base64'),digest:clip.digest};
    }
    if(p.action==='play'){
      const last=s.events.findLast(e=>e.kind==='order');
      check(!s.done&&!last.terminal&&last.id===p.turn&&!s.play?.length&&clips.has(p.name)&&s.played!==p.turn,'stale');
      if(p.review){
        const turn=s.events.slice(s.prompt.index);
        check(p.name==='confirm'&&last.step==='RECAP'&&!turn.some(e=>e.role==='user'||e.kind==='interim')&&
          s.prompt.reviewDigest===p.review.digest&&corroborated(s,last,turn,p.review),'unverified-question');
        s.prompt.review={digest:p.review.digest,text:p.review.text};
      }
      if(['approve','price','confirm','contact'].includes(p.name)){
        check(({approve:['OFFER','CLARIFY_SMS'],price:['RATES'],confirm:['RECAP'],contact:['CONTACT']})[p.name].includes(last.step)&&
          playback(s,{...last,recorded:!!s.prompt.digest},s.events.slice(s.prompt.index)),'unverified-question');
      }
      s.played=p.turn;s.play=clips.get(p.name);trace(s,'caller',{name:p.name});
      return {played:true};
    }
    if(p.action==='stop'){finished(s,'stopped');return {stopped:true};}
    check(s.done);
    if(p.action==='assistantAudio')return {pcm:s.audio.subarray(0,s.end).toString('base64')};
    if(p.action==='promptDiagnostics')return {recordings:s.recordings,inputs:s.telemetry};
    check(false);
  }
  if(visitor){
    const entry=visitor(start);
    return Object.assign(entry,{live,silent,prompts,intake:()=>check(false),
      close(){closed=true;entry.shutdown();for(const s of sessions.values())finished(s,'closed');}});
  }
  return Object.assign(run,{live,silent,prompts,intake:()=>check(false),
    close(){closed=true;for(const s of sessions.values())finished(s,'closed');}});
}
module.exports={plan,create,cases};
