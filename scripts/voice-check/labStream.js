'use strict';
function ok(t,code){if(!t)throw Object.assign(Error('stream'),{safe:code});}
const trace=(s,kind,detail={})=>{
  if(s.events.length<480)s.events.push({ms:Date.now()-s.start,kind,...detail});
};
function finished(s,why){
  if(s.done)return;
  s.done=why;clearInterval(s.timer);clearTimeout(s.timeout);
  s.window.finish();trace(s,'closed',{why});
  if(s.socket&&s.socket.readyState<2)s.socket.close();
  s.handset?.end();
}
function observe(s,m,src){
  if(!m)return;
  // A new caller turn after consent cancels pending sends on either channel.
  if(s.approval&&(m.type==='user-interrupted'||m.type==='tool-calls'||
     m.role==='user'&&(m.type==='transcript'||m.type==='speech-update'&&m.status==='started')))s.revoked=true;
  s.retry?.accept(m,src);
  if(s.opening&&m.type==='voice-input'){
    const input=typeof m.input==='string'?m.input:'';
    const stale=s.telemetry&&m.timestamp!==undefined&&(!Number.isFinite(m.timestamp)||
      m.timestamp>Date.now()+2000||s.prompt?.digest&&m.timestamp<s.prompt.issuedAt-1000);
    const disputed=!!(!input.trim()||input.length>1000||stale||m.interrupted||m.isFiltered||m.detectedThreats?.length);
    const stats=s.telemetry?.[src];
    if(stats){
      stats.received++;
      if(disputed)stats.invalid++;
      if(!Number.isFinite(m.timestamp))stats.untimed++;
    }
    trace(s,'voice-input',{src,words:input.slice(0,1000),at:m.timestamp,disputed});
  }
  else if(m.type==='transcript' && m.transcriptType!=='partial'){
    const recap=s.prompt?.recap24===true&&m.role==='assistant';
    const versions=[m.originalTranscript,m.metadata?.llmConsumedTranscript];
    const rateAudio=s.prompt?.rateAudio25===true;
    const conflict=s.telemetry&&m.role==='assistant'&&versions.some(v=>v!=null&&
      (recap||rateAudio?typeof v!=='string'||v.length>500:!require('./firstryPlayback').same(v,m.transcript)));
    trace(s,'transcript',{src,role:m.role,words:String(m.transcript||'').slice(0,500),at:m.timestamp,
      ...(recap&&!conflict?{original:versions[0],consumed:versions[1]}:{}),
      final:m.transcriptType==='final',disputed:!!(conflict||m.isFiltered||m.detectedThreats?.length||
        m.interrupted||m.transcript?.length>500)});
  }
  else if(src==='server' && m.type==='transcript' && m.role==='user')
    trace(s,'interim',{src,at:m.timestamp,chars:String(m.transcript||'').length});
  else if(m.type==='speech-update')trace(s,'speech',{src,role:m.role,status:m.status,at:m.timestamp,
    ...(s.telemetry&&(m.interrupted||m.isFiltered||m.detectedThreats?.length)?{disputed:true}:{})});
  else if(m.type==='status-update')trace(s,'status',{src,status:m.status});
  else if(m.type==='user-interrupted'){trace(s,'interrupt',{src});if(src==='socket')s.handset?.interrupt();}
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
      let chunk=s.handset?s.handset.take():silence;
      if(buf?.length){
        chunk=buf.subarray(0,640);s.play=buf.subarray(chunk.length);
        if(!s.play.length)trace(s,'spoken');
      }
      socket.send(chunk);
    },20);
  };
  socket.onmessage=e=>{
    if(typeof e.data==='string'){
      try{
        const msg=JSON.parse(e.data);
        const event=typeof msg.message==='object'&&msg.message?msg.message:msg;
        observe(s,event,'socket');
        s.manager?.accept(event,'socket');
      }catch{if(s.telemetry)s.telemetry.parseErrors++;}
      return;
    }
    const data=Buffer.from(e.data);
    if(!data.length || data.length%2)return;
    const elapsed=Date.now()-s.start;
    const at=Math.max(32*elapsed,s.end);
    if(at+data.length>s.audio.length)return finished(s,'time-bound');
    if(s.prompt?.frames)require('./firstryPackets22').capture(s.prompt,at,elapsed,data.length);
    s.handset?.send(data);
    data.copy(s.audio,at);s.end=at+data.length;
    for(let i=0;i<data.length;i+=12)if(Math.abs(data.readInt16LE(i))>300){
      s.voiced=Math.ceil(s.end/32);break;
    }
  };
  socket.onclose=e=>finished(s,'socket-'+e.code);
  socket.onerror=()=>finished(s,'socket-error');
  s.timeout=setTimeout(()=>finished(s,'timeout'),s.timeoutMs||165000);
}
module.exports={trace,finished,observe,stream};
