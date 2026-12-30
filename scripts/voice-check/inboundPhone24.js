'use strict';
// One incoming test only. The caller's number and DTMF never enter Vapi.
// The only provider write is the voice URL on a checked diagnostic line.
const crypto=require('node:crypto');
const {WebSocketServer}=require('./vendor/ws');
const {up,down}=require('./humanPhone22');
const ensure=(ok,safe='inbound-binding')=>{if(!ok)throw Object.assign(Error(safe),{safe});};
const nonce=()=>crypto.randomBytes(16).toString('hex');
const lifetime=12*60000;
function verify(url,body,token,signature){
  let data=url;
  for(const k of Object.keys(body).sort())data+=k+body[k];
  const mac=crypto.createHmac('sha1',token).update(data).digest();
  const actual=Buffer.from(signature||'','base64');
  return mac.length===actual.length&&crypto.timingSafeEqual(mac,actual);
}
function create(c,host,{sid,twilio},token,until,start){
  ensure(/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host)&&token&&(start?/^\d{4}$/.test(c.suffix):/^[a-f0-9]{64}$/.test(c.lineDigest))&&
    /^[a-f0-9]{32}$/.test(c.tag)&&Number.isFinite(until));
  const path='/incoming24/'+c.tag,url=host+path;
  const mediaPath=path+'/audio',wsUrl=host.replace('https:','wss:')+mediaPath;
  const wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
  let line,attempted=false,closed=false,active=false,expires=0,pin,tries=0,session,stream,call,restoreTimer,restoring;
  const prompts=new Map();
  // A signed operator may select the single unanswered PIN challenge.
  // Keep only a process-local comparison value, never the caller ID itself.
  const salt=nonce();
  const fingerprint=number=>crypto.createHmac('sha256',salt).update(number).digest('hex');
  let retry,phase='idle';
  // A signed follow-up lab test must prove both legs of the earlier
  // PIN timeout and recovery. No unrelated use of this line is allowed.
  async function bindRetry(row,x,streams){
    const prior=c.retest;
    const priorUrl=prior?host+'/incoming24/'+prior.tag:url;
    // A new signed invitation can replace an unused window for the exact
    // signed call history only. The PIN-only recovery still expires in one hour.
    const age=Date.now()-c.retryAt;
    const renewed=prior?.renewedAt!==undefined;
    // After the original invitation expires, history can restrict the caller
    // but can no longer authorize a stream. Require a new keypad challenge.
    const challengeAgain=prior?.freshPin===true;
    if(challengeAgain)ensure(renewed&&age>=7200000&&age<86400000&&
      Date.now()-Date.parse(streams.at(-1)?.date_created)<3600000,'expired-history');
    if(renewed){
      ensure(Number.isSafeInteger(prior.renewedAt)&&prior.renewedAt>prior.at&&
        prior.renewedAt<=Date.now()&&Date.now()-prior.renewedAt<lifetime&&
        Date.parse(streams[0]?.date_created)===prior.at,'expired-invitation');
    }
    ensure(row?.account_sid===sid&&row.to===x.phone_number&&row.direction==='inbound'&&
      /^CA[a-f0-9]{32}$/i.test(row.sid)&&row.status==='completed'&&
      Date.parse(row.date_created)===c.retryAt&&age>=0&&(challengeAgain||age<(renewed?2:1)*3600000)&&
      /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(row.from)&&row.from!==row.to,'retry-binding');
    const data=await twilio('Calls/'+row.sid+'/Events',{PageSize:12});
    const e=data.events?.[0];
    ensure(data.events?.length===1&&!data.next_page_uri&&e.request?.url===priorUrl&&
      Number(e.response?.response_code)===200&&e.response.response_body?.includes('<Gather')&&
      !e.response.response_body.includes('<Stream'),'not-pin-only');
    const ids=new Set([row.sid]),tags=new Set([c.tag]);
    let previousAt=c.retryAt;
    for(const [i,completed] of streams.entries()){
      const entry=i===0?prior:prior.history[i-1];
      const at=Date.parse(completed.date_created);
      ensure(/^[a-f0-9]{32}$/.test(entry.tag)&&!tags.has(entry.tag)&&Number.isSafeInteger(entry.at)&&
        completed.account_sid===sid&&completed.to===x.phone_number&&completed.direction==='inbound'&&
        completed.from===row.from&&completed.status==='completed'&&!ids.has(completed.sid)&&
        /^CA[a-f0-9]{32}$/i.test(completed.sid)&&at>previousAt&&at<=Date.now()&&
        (renewed?at===entry.at&&at<prior.renewedAt:Math.abs(at-entry.at)<=15000),'retest-binding');
      const route=host+'/incoming24/'+entry.tag;
      const log=await twilio('Calls/'+completed.sid+'/Events',{PageSize:12});
      const leg=log.events?.[0];
      const media=route.replace('https:','wss:')+'/audio';
      ensure(log.events?.length===1&&!log.next_page_uri&&leg.request?.url===route&&
        Number(leg.response?.response_code)===200&&
        leg.response.response_body?.includes('<Connect><Stream url="'+media+'"'),'not-lab-stream');
      ids.add(completed.sid);tags.add(entry.tag);previousAt=at;
    }
    const caller=fingerprint(row.from);
    ensure(!retry||retry.caller===caller&&retry.ids.size===ids.size&&
      [...ids].every(id=>retry.ids.has(id)),'changed-caller');
    retry={ids,caller,challengeAgain};
  }
  const allowed=x=>diagnosticLine(x,sid,n=>start?n.endsWith(c.suffix):
    crypto.createHash('sha256').update(c.tag+n.slice(-4)).digest('hex')===c.lineDigest);
  const resource=()=> 'IncomingPhoneNumbers/'+line.sid;
  async function select(){
    const page=await twilio('IncomingPhoneNumbers',{PageSize:1000});
    const rows=page.incoming_phone_numbers.filter(allowed);
    ensure(!page.next_page_uri&&rows.length===1,'line-unavailable');
    const x=rows[0];
    ensure(!line||line.sid===x.sid&&line.phone_number===x.phone_number,'line-changed');
    line=x;
    return x;
  }
  async function inspect(){
    const x=await select();
    ensure(!x.voice_url,'route-in-use');
    ensure(!c.retest||Number.isFinite(c.retryAt),'retest-binding');
    await Promise.all(['Messages','Calls'].flatMap(r=>['From','To'].map(async key=>{
      const a=await twilio(r,{[key]:x.phone_number,PageSize:12});
      if(c.retryAt!==undefined&&r==='Calls'&&key==='To'){
        const history=c.retest?.history??[];
        ensure(Array.isArray(history)&&(!history.length||Number.isSafeInteger(c.retest.renewedAt))&&
          a.calls?.length===(c.retest?2+history.length:1)&&!a.next_page_uri,'unexpected-history');
        const [challenge,...streams]=[...a.calls].reverse();
        await bindRetry(challenge,x,streams);
      }else ensure(a[r.toLowerCase()]?.length===0&&!a.next_page_uri,'nonempty-history');
    })));
    return {number:x.phone_number,limit:1,backend24:true,inboundOnly:true,sms:false,callerBound:!!retry};
  }
  async function current(){
    const x=await twilio(resource());
    ensure(allowed(x)&&x.sid===line.sid&&x.phone_number===line.phone_number,'line-changed');
    return x.voice_url;
  }
  function restore(){
    active=false;
    clearTimeout(restoreTimer);
    if(!attempted)return Promise.resolve();
    if(restoring)return restoring;
    restoring=(async()=>{
      const before=await current();
      if(!before)return;
      ensure(before===url,'route-changed');
      await twilio(resource(),{VoiceUrl:''},true);
      ensure(!(await current()),'verify-restore');
    })().catch(e=>{
      console.warn('inbound24 route restoration needs review');
      if(Date.now()<until)restoreTimer=setTimeout(()=>restore().catch(()=>{}),15000).unref();
      throw e;
    }).finally(()=>{restoring=null;});
    return restoring;
  }
  // Restricted to this operator's signed diagnostic target. Never return
  // caller identity, DTMF, raw webhook parameters or notification text.
  async function diagnostics(){
    const x=await select();
    ensure(!x.voice_url||x.voice_url===url,'route-changed');
    const page=await twilio('Calls',{To:x.phone_number,PageSize:12});
    const attempts=[];
    for(const row of page.calls.slice(0,5)){
      ensure(row.account_sid===sid&&row.to===x.phone_number&&row.direction==='inbound'&&
        /^CA[0-9a-f]{32}$/i.test(row.sid),'history-binding');
      const a={status:row.status,at:row.date_created,seconds:Number(row.duration)};
      const base='Calls/'+row.sid;
      try{
        const notices=await twilio(base+'/Notifications',{PageSize:10});
        a.errors=notices.notifications.map(n=>{
          ensure(n.account_sid===sid&&n.call_sid===row.sid,'notice');
          return {code:Number(n.error_code),http:Number(n.message_text?.match(/\b(?:40[0-9]|50[0-9]|52[0-9])\b/)?.[0])||null,
            phase:n.request_url===url?'start':n.request_url===url+'/pin'?'pin':'other'};
        });
      }catch{a.errors=null;}
      try{
        const events=await twilio(base+'/Events',{PageSize:12});
        a.steps=events.events.map(e=>{
          const request=e.request||{},response=e.response||{};
          const xml=String(response.response_body||'');
          return {stage:request.url===url?'start':request.url===url+'/pin'?'pin':'other',
            code:Number(response.response_code),gather:xml.includes('<Gather'),stream:xml.includes('<Stream')};
        });
      }catch{a.steps=null;}
      attempts.push(a);
    }
    return {attempts,more:page.calls.length>5||!!page.next_page_uri};
  }
  async function run(p){
    if(p.action==='diagnose')return diagnostics();
    if(p.action==='preflight'&&!attempted)return inspect();
    if(p.action==='status'&&line)return {routed:(await current())===url,active,expires,
      phase,tries,accepted:!!session,connected:!!stream,done:call?.done,step:call?.manager.snapshot().step};
    if(p.action==='release'){await restore();return {released:true};}
    ensure(p.action==='arm'&&line&&!attempted&&!closed&&Date.now()+lifetime+240000<until,'not-armed');
    await inspect();
    ensure(!(await current()),'route-in-use');
    attempted=true;
    try{
      await twilio(resource(),{VoiceUrl:url},true);
      ensure(await current()===url,'verify-route');
      expires=Date.now()+lifetime;
      pin=retry&&!retry.challengeAgain?undefined:String(crypto.randomInt(100000,1000000));phase='armed';
      active=true;
      restoreTimer=setTimeout(()=>restore().catch(()=>{}),lifetime).unref();
      return {number:line.phone_number,callerBound:!!retry,pin,expires};
    }catch(e){await restore();throw e;}
  }
  const available=()=>active&&!session&&!closed&&Date.now()<expires&&tries<4;
  async function inbound(req,res){
    const reply=(xml,status=200)=>{
      res.writeHead(status,{'Content-Type':'text/xml; charset=utf-8','Cache-Control':'no-store'});
      res.end('<Response>'+xml+'</Response>');
    };
    try{
      ensure(available()&&req.method==='POST'&&(req.url===path||req.url===path+'/pin'));
      let size=0;const chunks=[];
      for await(const b of req){size+=b.length;ensure(size<16384);chunks.push(b);}
      const form=new URLSearchParams(Buffer.concat(chunks).toString());
      const body=Object.fromEntries(form);
      ensure(form.size===Object.keys(body).length&&verify(host+req.url,body,token,req.headers['x-twilio-signature']));
      const id=body.CallSid;
      ensure(available()&&body.AccountSid===sid&&body.To===line.phone_number&&
        body.Direction==='inbound'&&/^CA[a-f0-9]{32}$/i.test(id));
      if(retry){
        ensure(!retry.ids.has(id)&&typeof body.From==='string'&&fingerprint(body.From)===retry.caller&&
          !/fail/i.test(body.StirVerstat||'')&&!body.ForwardedFrom);
        if(!retry.challengeAgain){
          ensure(req.url===path);
          return connect(id);
        }
      }
      const gather='<Gather numDigits="6" timeout="35" actionOnEmptyResult="true" method="POST" action="'+url+'/pin"><Say>First Try test line. Enter your six digit code.</Say></Gather><Hangup/>';
      if(req.url===path){
        ensure(prompts.size<12);
        phase='challenge';prompts.set(id,Date.now()+180000);
        return reply(gather);
      }
      ensure(prompts.get(id)>Date.now());
      if(body.Digits!==pin){
        if(++tries>=4){void restore().catch(()=>{});return reply('<Hangup/>');}
        return reply(gather);
      }
      return connect(id);
    }catch{reply('<Hangup/>',403);}
    function connect(id){
      phase='accepted';
      session={id,key:nonce(),until:Date.now()+30000};
      void restore().catch(()=>{});
      return reply('<Connect><Stream url="'+wsUrl+'"><Parameter name="session" value="'+session.key+'"/></Stream></Connect><Hangup/>');
    }
  }
  function upgrade(req,socket,head){
    const sig=req.headers['x-twilio-signature'];
    if(closed||!session||stream||session.until<Date.now()||req.url!==mediaPath||
      ![host+mediaPath,wsUrl].some(u=>[u,u+'/'].some(x=>verify(x,{},token,sig))))return socket.destroy();
    phase='upgrade';
    wss.handleUpgrade(req,socket,head,accept);
  }
  function accept(ws){
    attachMedia(ws,session,sid,async bridge=>{
      try{await start(bridge);phase='voice';}
      catch(e){phase='voice-failed';throw e;}
    },()=>!closed&&(!stream||stream===ws),socket=>{stream=socket;phase='stream';},s=>{call=s;});
  }
  // A Render restart loses the temporary PIN and timer. Only remove this
  // build's exact URL, never adopt or rearm a route from another process.
  async function recover(){
    const x=await select();
    if(x.voice_url!==url)return;
    attempted=true;
    await restore();
  }
  return Object.assign(run,{inbound,upgrade,recover,shutdown(){
    closed=true;stream?.close();void restore().catch(()=>{});
  }});
}
function diagnosticLine(x,sid,matches){
  return x.account_sid===sid&&/^PN[0-9a-f]{32}$/i.test(x.sid)&&
    /^myaipa-diagnostic-blams-/.test(x.friendly_name)&&
    typeof x.phone_number==='string'&&matches(x.phone_number)&&
    /^\+1289\d{7}$/.test(x.phone_number)&&x.capabilities?.voice===true&&x.status==='in-use'&&
    !x.voice_application_sid&&!x.trunk_sid&&!x.voice_fallback_url&&!x.status_callback&&
    !x.sms_application_sid&&!x.sms_fallback_url&&!x.sms_url&&!x.messaging_service_sid&&x.voice_method==='POST';
}
function attachMedia(ws,session,sid,start,valid,onStream,onCall){
  let media,hangup,call,queue=Buffer.alloc(0),finished=false;
  const timer=setTimeout(()=>ws.terminate(),5000).unref();
  const send=event=>{if(ws.readyState===1)ws.send(JSON.stringify({...event,streamSid:media}));};
  const bridge={
    attach(s,stop){call=s;onCall(s);hangup=stop;if(ws.readyState!==1)stop();},
    take(){
      const frame=Buffer.alloc(640);queue.copy(frame,0,0,640);
      queue=queue.subarray(640);return frame;
    },
    send(b){
      if(ws.bufferedAmount>128000)return ws.terminate();
      send({event:'media',media:{payload:down(b).toString('base64')}});
    },
    interrupt(){send({event:'clear'});},
    end(){
      if(ws.readyState!==1)return;
      finished=true;send({event:'mark',mark:{name:'end'}});
      setTimeout(()=>ws.close(),3500).unref();
    }
  };
  ws.on('error',()=>ws.terminate());
  ws.once('close',()=>{clearTimeout(timer);hangup?.();});
  ws.on('message',(raw,binary)=>{
    try{
      ensure(valid()&&!binary);
      const m=JSON.parse(raw);
      if(m.event==='connected'&&!media)return;
      if(m.event==='start'){
        const f=m.start.mediaFormat;
        ensure(!media&&session.until>Date.now()&&m.start.callSid===session.id&&m.start.accountSid===sid&&
          m.start.customParameters?.session===session.key&&/^MZ[a-f0-9]{32}$/i.test(m.streamSid)&&
          f.encoding==='audio/x-mulaw'&&f.sampleRate===8000&&f.channels===1);
        clearTimeout(timer);onStream(ws);media=m.streamSid;
        start(bridge).catch(()=>ws.close());return;
      }
      ensure(media&&m.streamSid===media);
      if(m.event==='stop'||finished&&m.event==='mark'&&m.mark?.name==='end')return ws.close();
      if(m.event==='media'&&call?.socket?.readyState===1&&!finished){
        ensure(m.media.track==='inbound');
        queue=Buffer.concat([queue,up(Buffer.from(m.media.payload,'base64'))]);
        if(queue.length>32000)queue=queue.subarray(-16000);
      }
    }catch{ws.terminate();}
  });
}
module.exports={create,verify,diagnosticLine,attachMedia};
