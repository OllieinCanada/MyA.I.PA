'use strict';
// One signed, destination-bound test. Only the isolated Vapi WebSocket
// gets media. No change to saved assistants, line routing or SMS delivery.
const crypto=require('node:crypto');
const {WebSocketServer}=require('./vendor/ws');
const ensure=(ok,safe='phone-binding')=>{if(!ok)throw Object.assign(Error(safe),{safe});};
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const uuid=/^[a-f0-9-]{36}$/;
const number=/^\+1[2-9]\d{2}[2-9]\d{6}$/;
const path='/voice22';
function decode(octet){
  const u=255-octet;
  const v=(((u&15)*8+132)<<((u>>4)&7))-132;
  return u&128?-v:v;
}
function encode(sample){
  const x=Math.min(32635,Math.abs(sample))+132;
  const exp=24-Math.clz32(x);
  return (sample<0?127:255)^(exp<<4)^((x>>(exp+3))&15);
}
function up(buf){
  const out=Buffer.alloc(buf.length*4);
  for(let i=0;i<buf.length;i++){
    const x=decode(buf[i]),y=decode(buf[i+1]??buf[i]);
    out.writeInt16LE(x,4*i);out.writeInt16LE((x+y)>>1,4*i+2);
  }
  return out;
}
function down(buf){
  const out=Buffer.alloc(Math.floor(buf.length/4));
  for(let i=0;i<out.length;i++)out[i]=encode((buf.readInt16LE(4*i)+buf.readInt16LE(4*i+2))>>1);
  return out;
}
function create(c,host,{sid,twilio,vapi},token,until,start){
  ensure(c&&uuid.test(c.prior)&&uuid.test(c.line)&&/^[a-f0-9]{64}$/.test(c.binding)&&token);
  const wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false});
  const nonce=crypto.randomBytes(32).toString('hex');
  let route,attempted=false,id,ws,media,call,closed=false,problem,expires=0;
  let received=0,sent=0,acks=0,queue=Buffer.alloc(0),connected=false;
  async function preflight(){
    ensure(!closed&&!attempted);
    const [prior,line]=await Promise.all([vapi('call/'+c.prior),vapi('phone-number/'+c.line)]);
    const from=line.number,to=prior.customer?.number;
    ensure(prior.id===c.prior&&prior.type==='outboundPhoneCall'&&prior.status==='ended'&&prior.phoneNumberId===c.line&&
      number.test(from)&&number.test(to)&&from!==to&&hash(from+'|'+to)===c.binding,'destination');
    ensure(line.id===c.line&&line.status==='active'&&line.provider==='twilio'&&
      !line.assistantId&&!line.squadId&&!line.workflowId,'line-changed');
    const list=await twilio('IncomingPhoneNumbers',{PhoneNumber:from,PageSize:2});
    const n=list.incoming_phone_numbers?.[0];
    ensure(list.incoming_phone_numbers?.length===1&&n.account_sid===sid&&n.phone_number===from&&n.capabilities?.voice===true,'line-unavailable');
    route={From:from,To:to};
    return {bound:true,limit:1,sms:false,ordered:true,memory22:true,recordedPrompts:true};
  }
  async function dial(){
    ensure(route&&!closed&&!attempted&&Date.now()+270000<until,'not-armed');
    attempted=true;
    expires=Date.now()+60000;
    const Twiml='<Response><Connect><Stream url="'+host.replace('https:','wss:')+path+'"><Parameter name="session" value="'+nonce+'"/></Stream></Connect><Hangup/></Response>';
    const row=await twilio('Calls',{...route,Twiml,Timeout:30,TimeLimit:210,Record:false},true);
    ensure(/^CA[0-9a-f]{32}$/i.test(row.sid)&&row.account_sid===sid&&row.to===route.To&&row.from===route.From,'unknown-phone-outcome');
    id=row.sid;
    return {attempted:true,status:row.status};
  }
  function close(){
    if(closed)return;
    closed=true;
    if(ws?.readyState===1)ws.close();
    call?.hangup();
  }
  const bridge={
    attach(s,hangup){
      call={s,hangup};
      if(closed)hangup();
    },
    take(){
      const frame=Buffer.alloc(640);
      queue.copy(frame,0,0,640);queue=queue.subarray(640);
      return frame;
    },
    send(buf){
      if(closed||ws?.readyState!==1)return;
      if(ws.bufferedAmount>128000)return close();
      ws.send(JSON.stringify({event:'media',streamSid:media,media:{payload:down(buf).toString('base64')}}));
      ws.send(JSON.stringify({event:'mark',streamSid:media,mark:{name:String(++sent)}}));
    },
    interrupt(){
      if(!closed&&ws?.readyState===1)ws.send(JSON.stringify({event:'clear',streamSid:media}));
    },
    end(){
      // Give the handset a chance to drain the last spoken packet.
      if(acks===sent)return close();
      setTimeout(close,2200).unref();
    }
  };
  function accept(socket){
    let started=false;
    socket.on('error',()=>socket.terminate());
    socket.once('close',()=>{if(started)close();});
    const timer=setTimeout(()=>socket.terminate(),5000).unref();
    socket.on('message',(raw,binary)=>{
      try{
        ensure(!binary&&!closed);
        const m=JSON.parse(raw);
        if(m.event==='connected'&&!started)return;
        if(m.event==='start'){
          ensure(!started&&!ws&&id&&Date.now()<expires&&m.start.callSid===id&&m.start.accountSid===sid&&
            m.start.customParameters?.session===nonce&&/^MZ[a-f0-9]{32}$/i.test(m.streamSid)&&
            m.start.mediaFormat.encoding==='audio/x-mulaw'&&m.start.mediaFormat.sampleRate===8000&&m.start.mediaFormat.channels===1);
          clearTimeout(timer);started=connected=true;ws=socket;media=m.streamSid;
          start(bridge).catch(e=>{problem=e.safe||'voice-start';close();});
          return;
        }
        ensure(started&&m.streamSid===media);
        if(m.event==='stop')return close();
        if(m.event==='mark'){
          const seq=Number(m.mark.name);
          if(seq>acks&&seq<=sent)acks=seq;
          if(call?.s.done&&acks===sent)close();
        }
        if(m.event==='media'){
          ensure(m.media.track==='inbound');
          received++;
          if(call?.s.socket?.readyState!==1)return;
          const pcm=up(Buffer.from(m.media.payload,'base64'));
          queue=Buffer.concat([queue,pcm]);
          if(queue.length>32000)queue=queue.subarray(-16000);
        }
      }catch{socket.terminate();}
    });
  }
  function upgrade(req,socket,head){
    if(closed||!attempted||Date.now()>=expires||ws||req.url!==path)return socket.destroy();
    const actual=Buffer.from(req.headers['x-twilio-signature']||'','base64');
    const valid=[host,host.replace('https:','wss:')].some(base=>['','/'].some(end=>{
      const mac=crypto.createHmac('sha1',token).update(base+path+end).digest();
      return mac.length===actual.length&&crypto.timingSafeEqual(mac,actual);
    }));
    if(!valid)return socket.destroy();
    wss.handleUpgrade(req,socket,head,accept);
  }
  async function status(){
    ensure(id);
    const row=await twilio('Calls/'+id);
    ensure(row.sid===id&&row.account_sid===sid&&row.to===route.To&&row.from===route.From);
    return {status:row.status,duration:row.duration,connected,received,sent,acks,problem,closed,
      id:call?.s.id,done:call?.s.done,events:call?.s.events.filter(e=>['order','verdict','closed','recorded-closing','ordinary-reminder','reminder-failed'].includes(e.kind))};
  }
  return {preflight,dial,upgrade,status,close};
}
module.exports={create,up,down};
