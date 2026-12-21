'use strict';
// Signed single-session voice lab. The only remote write is a Vapi
// websocket call. No phone transport, customer, phone ID or SMS client.
const {createHash,randomUUID}=require('node:crypto');
const {loadDirectory,checkEvent}=require('./directory');
const {createWindow}=require('./inCall');
const hash=x=>createHash('sha256').update(x).digest('hex');
function ok(test,code){if(!test)throw Object.assign(Error('lab'),{safe:code});}
const fixture='+12025550101';
function voiceLab({config:c,host,directoryBytes},vapi){
  ok(c.voiceLab===true && c.to===fixture && !c.from && !c.prior && c.inCallSms===true &&
    /^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host),'lab-config');
  const book=loadDirectory(c,directoryBytes);
  const clips=new Map();
  let ready=false,assistant,tool,session,count=0;
  async function prepare(){
    ok(typeof WebSocket==='function','lab-websocket');
    const [a,lookup,stage]=await Promise.all([vapi('assistant/'+c.assistant),...c.toolIds.map(id=>vapi('tool/'+id))]);
    ok(a.id===c.assistant && a.name===c.name && a.firstMessage===c.first &&
      a.model?.provider==='openai' && a.model.model==='gpt-4o' && a.model.messages?.length===1 &&
      hash(a.model.messages[0].content)===c.prompt && a.transcriber?.model===c.speech.model &&
      JSON.stringify(a.model.toolIds)===JSON.stringify(c.toolIds) && !a.model.tools?.length &&
      !a.model.toolRefs?.length && a.server?.url===host+'/events' && !a.serverUrl &&
      !a.serverMessages?.length && !a.endCallMessage && a.hooks?.length===2,'lab-target');
    for(const [i,t] of [lookup,stage].entries())ok(t.id===c.toolIds[i] && t.type==='function' &&
      t.function?.name===[c.check,c.stage][i] && !t.async && t.server?.url===host+'/intake' &&
      !t.serverUrl,'lab-tools');
    assistant=a;tool=stage;ready=true;
    return {ready,phone:false,sms:false};
  }
  const trace=(s,kind,detail={})=>{
    if(s.events.length<480)s.events.push({ms:Date.now()-s.start,kind,...detail});
  };
  function finished(s,why){
    if(s.done)return;
    s.done=why;clearInterval(s.timer);clearTimeout(s.timeout);
    s.window.finish();trace(s,'closed',{why});
    if(s.socket?.readyState===1)s.socket.close();
  }
  function observe(s,m,src){
    if(!m)return;
    if(m.type==='transcript' && m.transcriptType!=='partial')
      trace(s,'transcript',{src,role:m.role,words:String(m.transcript||'').slice(0,500),at:m.timestamp,final:m.transcriptType==='final'});
    else if(src==='server' && m.type==='transcript' && m.role==='user')
      trace(s,'interim',{src,at:m.timestamp,chars:String(m.transcript||'').length});
    else if(m.type==='speech-update')trace(s,'speech',{src,role:m.role,status:m.status,at:m.timestamp});
    else if(m.type==='status-update')trace(s,'status',{src,status:m.status});
    else if(m.type==='user-interrupted')trace(s,'interrupt',{src});
    else if(m.type==='tool-calls')trace(s,'tool',{src,name:(m.toolCallList||m.toolCalls)?.[0]?.function?.name});
  }
  function stream(s,url){
    const address=new URL(url);
    ok(address.protocol==='wss:' && /(^|\.)vapi\.ai$/.test(address.hostname) &&
      !address.username && !address.password,'lab-transport');
    const socket=s.socket=new WebSocket(url);
    socket.binaryType='arraybuffer';
    const silence=Buffer.alloc(640);
    socket.onopen=()=>{
      trace(s,'open');
      s.timer=setInterval(()=>{
        if(socket.readyState!==1)return;
        const buf=s.play;
        let chunk=silence;
        if(buf?.length){
          chunk=buf.subarray(0,640);s.play=buf.subarray(chunk.length);
          if(!s.play.length)trace(s,'spoken');
        }
        socket.send(chunk);
      },20);
    };
    socket.onmessage=e=>{
      if(typeof e.data==='string'){
        try{const msg=JSON.parse(e.data);observe(s,msg.message||msg,'socket');}catch{}
        return;
      }
      const data=Buffer.from(e.data);
      if(!data.length || data.length%2)return;
      const at=Math.max(32*(Date.now()-s.start),s.end);
      if(at+data.length>s.audio.length)return finished(s,'time-bound');
      data.copy(s.audio,at);s.end=at+data.length;
      for(let i=0;i<data.length;i+=12)if(Math.abs(data.readInt16LE(i))>300){
        s.voiced=Math.ceil(s.end/32);break;
      }
    };
    socket.onclose=e=>finished(s,'socket-'+e.code);
    socket.onerror=()=>finished(s,'socket-error');
    s.timeout=setTimeout(()=>finished(s,'timeout'),165000);
  }
  async function begin(scenario){
    ok(ready && (!session||session.done) && count<3 && ['agree','refuse'].includes(scenario) &&
      clips.size===Object.keys(c.clips).length,'lab-bound');
    const s=session={scenario,events:[],start:Date.now(),end:0,voiced:0,audio:Buffer.alloc(175000*32)};
    count++;
    s.window=createWindow(c,host,book,[],call=>ok(s.id && call.id===s.id &&
      call.assistantId===c.assistant && call.customer?.number===fixture && call.phoneNumberId===c.phone,'lab-binding'));
    const plan=s.window.plan(assistant,tool);
    plan.clientMessages=['transcript','speech-update','status-update'];
    plan.maxDurationSeconds=160;
    s.header=plan.server.headers['x-private-call'];
    const result=await vapi('call','POST',{assistantId:c.assistant,assistantOverrides:plan,
      transport:{provider:'vapi.websocket',audioFormat:{format:'pcm_s16le',container:'raw',sampleRate:16000}}});
    ok(result.type==='vapi.websocketCall' && result.assistantId===c.assistant && result.id &&
      !result.phoneNumberId && !result.customer?.number && result.transport?.provider==='vapi.websocket','lab-type');
    s.id=result.id;
    stream(s,result.transport.websocketCallUrl);
    return {id:s.id,start:s.start,scenario};
  }
  // Only the offline proof adapter sees the fictional phone identity. It
  // never leaves for Vapi, nor can a lab action reach the signed SMS operator.
  function project(s,event){
    const m=event?.message,b=m?.call;
    ok(s && !s.done && s.id && b?.id===s.id && b.assistantId===c.assistant &&
      b.type==='vapi.websocketCall' && !b.phoneNumberId && !b.customer?.number,'lab-call');
    return {message:{...m,call:{id:b.id,type:'outboundPhoneCall',assistantId:b.assistantId,
      phoneNumberId:c.phone,customer:{number:fixture},endedAt:b.endedAt,endedReason:b.endedReason}}};
  }
  function intake(event){
    const s=session;
    const request=project(s,event);
    const result=checkEvent(request,c,s.id,book);
    trace(s,'lookup',{ready:JSON.parse(result.results[0].result).ready});
    return result;
  }
  async function live(event,key){
    const s=session;
    ok(key && key===s?.header,'lab-key');
    try{
      const request=project(s,event);
      observe(s,request.message,'server');
      const res=await s.window.event(request,key);
      if(res.results)trace(s,'response',{result:res.results[0].result,role:res.results[0].message?.role});
      return res;
    }catch(e){trace(s,'hold',{reason:e.safe||'event-rejected',type:event?.message?.type});throw e;}
  }
  async function run(p){
    if(p.action==='preflight')return prepare();
    if(p.action==='sample'){
      const b=Buffer.from(p.pcm,'base64');
      ok(ready && !session && b.length<=180000 && hash(b)===c.clips[p.name],'lab-sample');
      clips.set(p.name,b);return {size:b.length};
    }
    if(p.action==='simulate')return begin(p.scenario);
    const s=session;
    ok(s && s.id && p.id===s.id,'lab-id');
    if(p.action==='observe')return {events:s.events.slice(p.offset||0),ms:Date.now()-s.start,voiced:s.voiced,
      playing:!!s.play?.length,done:s.done,pending:s.window.current()};
    if(p.action==='play'){
      ok(!s.done && !s.play?.length && clips.has(p.name) && (p.name!=='yes'||s.scenario==='agree'),'lab-clip');
      s.play=clips.get(p.name);trace(s,'caller',{name:p.name});return {played:true};
    }
    if(p.action==='mock'){
      const evidence=s.window.current();
      ok(!s.done && evidence && p.proof===hash(JSON.stringify(evidence)),'lab-expired');
      const pass=p.allowed===true && s.scenario==='agree';
      const receipts=pass?[{status:'sent'},{status:'sent'}]:[];
      trace(s,'simulated',{copies:receipts.length});
      s.window.finish(receipts);return {simulated:receipts.length};
    }
    if(p.action==='stop'){finished(s,'stopped');return {done:s.done};}
    if(p.action==='audio'){
      ok(s.done,'lab-active');
      return {audio:s.audio.subarray(0,s.end).toString('base64'),ms:s.end/32};
    }
    ok(false,'lab-no-action');
  }
  return Object.assign(run,{live,intake,close:()=>{if(session)finished(session,'shutdown');}});
}
module.exports={voiceLab};
