'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {once}=require('node:events');
const crypto=require('node:crypto'),http=require('node:http');
const {create,up,down}=require('./humanPhone22');
const host='https://example.onrender.com';
const sid='AC'+'a'.repeat(32),id='CA'+'c'.repeat(32),media='MZ'+'d'.repeat(32);
const from='+14165550101',to='+14165550102',token='fixture';
const pinned={prior:crypto.randomUUID(),line:crypto.randomUUID(),binding:crypto.createHash('sha256').update(from+'|'+to).digest('hex')};
function mock(){
  const posts=[];
  const vapi=async path=>path==='call/'+pinned.prior?
    {id:pinned.prior,type:'outboundPhoneCall',status:'ended',customer:{number:to},phoneNumberId:pinned.line}:
    {id:pinned.line,status:'active',provider:'twilio',number:from};
  const twilio=async(path,params,send)=>{
    if(path==='IncomingPhoneNumbers')return {incoming_phone_numbers:[{phone_number:from,account_sid:sid,capabilities:{voice:true}}]};
    if(send){assert.equal(path,'Calls');posts.push(params);}
    return {sid:id,from,to,account_sid:sid,status:'queued'};
  };
  return {sid,vapi,twilio,posts};
}
const make=(m,start=assert.fail,c=pinned)=>create(c,host,m,token,Date.now()+500000,start);
test('G.711 phone frame keeps silence, duration, polarity and standard extrema',()=>{
  assert.deepEqual(up(Buffer.alloc(160,255)),Buffer.alloc(640));
  const data=Buffer.alloc(640);
  data.writeInt16LE(32124);data.writeInt16LE(32124,2);data.writeInt16LE(-32124,4);data.writeInt16LE(-32124,6);
  assert.deepEqual(down(data).subarray(0,3),Buffer.from([128,0,255]));
  assert.equal(up(down(data)).readInt16LE(4),-32124);
});
test('No dial before preflight, after close, on changed destination or second submission',async()=>{
  const m=mock(),op=make(m);
  await assert.rejects(op.dial());
  await assert.rejects(make(m,assert.fail,{...pinned,binding:'a'.repeat(64)}).preflight());
  await op.preflight();op.close();await assert.rejects(op.dial());assert.equal(m.posts.length,0);
  const one=make(m);await one.preflight();
  const a=await Promise.allSettled([one.dial(),one.dial()]);
  assert.deepEqual(a.map(x=>x.status),['fulfilled','rejected']);
  assert.equal(m.posts.length,1);assert.equal(m.posts[0].To,to);assert.equal(m.posts[0].Record,false);
  assert.match(m.posts[0].Twiml,/^<Response><Connect><Stream/);
  await assert.rejects(one.preflight());
});
test('A provider timeout consumes the one outbound attempt',async()=>{
  const m=mock(),send=m.twilio;
  m.twilio=async(...args)=>{const result=await send(...args);if(args[2])throw new Error('timeout');return result;};
  const op=make(m);await op.preflight();await assert.rejects(op.dial());await assert.rejects(op.dial());assert.equal(m.posts.length,1);
});
test('Signed handset mode rejects fixture playback and creates only a transient ordered V2.2 socket',async()=>{
  let start,request;
  const run=require('./firstryLab').create({firstryHybrid:true,host,handset:pinned,ordered:true,memory22:true,
    recordedPrompts:true,nativeRecovery:true},host,async(path,method,body)=>{
      request=body;throw Error('mock');
    },cb=>{start=cb;return {preflight:()=>({limit:1})};});
  for(const action of ['simulate','say','sample','play','assistantAudio','evidence','send'])await assert.rejects(run({action}));
  assert.equal(request,undefined);
  await assert.rejects(start({}),/mock/);
  assert.equal(request.assistant.name,'Firstry V2.2 isolated voice QA');
  assert.equal(request.transport.provider,'vapi.websocket');
  assert.match(request.assistant.firstMessage,/recorded/i);
  assert.ok(!request.customer&&!request.phoneNumberId&&!request.assistantId);
});
test('Only the authenticated stream for this call can exchange audio and hang up',async t=>{
  const m=mock();
  let bridge,hung=false;
  const op=make(m,async b=>{bridge=b;b.attach({socket:{readyState:1},events:[]},()=>{hung=true;});});
  await op.preflight();await op.dial();
  const server=http.createServer();server.on('upgrade',op.upgrade);server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{op.close();server.close();});
  const Client=require('./vendor/ws');
  const url='ws://127.0.0.1:'+server.address().port+'/voice22';
  const bad=new Client(url);await once(bad,'error');
  const sig=crypto.createHmac('sha1',token).update(host+'/voice22').digest('base64');
  const connect=()=>new Client(url,{headers:{'x-twilio-signature':sig}});
  const session=m.posts[0].Twiml.match(/value="(\w+)"/)[1];
  const hello={event:'start',streamSid:media,start:{callSid:id,accountSid:sid,customParameters:{session},
    mediaFormat:{encoding:'audio/x-mulaw',sampleRate:8000,channels:1}}};
  const wrong=connect();await once(wrong,'open');
  wrong.send(JSON.stringify({...hello,start:{...hello.start,callSid:'other'}}));await once(wrong,'close');
  assert.ok(!bridge);
  const socket=connect();await once(socket,'open');socket.send(JSON.stringify(hello));
  socket.send(JSON.stringify({event:'media',streamSid:media,media:{track:'inbound',payload:Buffer.alloc(160,128).toString('base64')}}));
  for(let i=0;i<100&&!(await op.status()).received;i++)await new Promise(r=>setTimeout(r,5));
  const pcm=bridge.take();assert.equal(pcm.readInt16LE(),32124);
  bridge.send(pcm);
  const [msg]=await once(socket,'message');
  assert.equal(JSON.parse(msg).media.payload,Buffer.alloc(160,128).toString('base64'));
  socket.close();await once(socket,'close');assert.ok(hung);
});
test('text trial fails closed for a voice-only sender and opt-outs',async()=>{
  const m=mock(),c={...pinned,testTexts:true};
  await assert.rejects(make(m,assert.fail,c).preflight(),/sms-unavailable/);
  m.twilio=async()=>({incoming_phone_numbers:[{phone_number:from,account_sid:sid,capabilities:{voice:true,sms:true}}]});
  m.checkInbound=async()=>{throw Error('opt-out');};
  await assert.rejects(make(m,assert.fail,c).preflight(),/opt-out/);
});
for(const mode of ['normal','early','lost','timeout','withdrawn','opt-out','changed','unknown']){
  test('handset teardown and signed test copies: '+mode,async t=>{
    const m=mock(),base=m.vapi,posts=[],submitted=[],events=[];
    const s={id:crypto.randomUUID(),socket:{readyState:1},events,validator:{reason:()=> 'verified'}};
    const rows=[{role:'bot',message:'Can I send you two text messages?',endTime:100},
      {role:'user',message:'Yes, you may.',time:110}];
    require('./handsetTexts22').permissionRecord(s,rows);
    events.push({kind:'verdict',copies:2,reason:'verified'},{kind:'order',step:mode==='early'?'NAME':'SMS_PENDING'});
    m.vapi=async path=>path==='call/'+s.id?{id:s.id,type:'vapi.websocketCall',status:'ended',
      endedReason:'assistant-ended-call-after-message-spoken',artifact:{messages:mode==='changed'?
        [...rows,{role:'user',message:'No!'}]:rows}}:base(path);
    let history=0;
    m.checkInbound=async route=>{
      assert.deepEqual(route,{from,to});
      if(++history>1&&mode==='opt-out')throw Error('opt-out');
    };
    m.twilio=async(path,p,post)=>{
      if(path==='IncomingPhoneNumbers')return {incoming_phone_numbers:[{phone_number:from,account_sid:sid,capabilities:{voice:true,sms:true}}]};
      if(path==='Calls'){m.posts.push(p);return {sid:id,account_sid:sid,from,to,status:'queued'};}
      if(path==='Calls/'+id){
        if(post){posts.push(p);if(mode==='timeout')throw Error('timeout');}
        return {sid:id,account_sid:sid,from,to,status:'completed'};
      }
      if(path==='Calls/'+id+'/Notifications'){
        assert(!post);
        return {notifications:[31921,31920].map(error_code=>({account_sid:sid,call_sid:id,error_code}))};
      }
      if(path==='Messages'&&post){
        submitted.push(p);
        if(mode==='unknown')throw Error('unknown');
        return {sid:'SM'+String(submitted.length).repeat(32),account_sid:sid,from,to,status:'queued'};
      }
      assert.match(path,/^Messages\/SM/);
      return {sid:path.split('/')[1],account_sid:sid,from,to,status:'delivered'};
    };
    let bridge;
    const op=make(m,async b=>{bridge=b;b.attach(s,()=>{});},{...pinned,testTexts:true});
    assert.equal((await op.preflight()).sms,true);
    await op.dial();
    const server=http.createServer();server.on('upgrade',op.upgrade);server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>{op.close();server.close();});
    const sig=crypto.createHmac('sha1',token).update(host+'/voice22').digest('base64');
    const socket=new (require('./vendor/ws'))('ws://127.0.0.1:'+server.address().port+'/voice22',{headers:{'x-twilio-signature':sig}});
    await once(socket,'open');
    const session=m.posts[0].Twiml.match(/value="(\w+)"/)[1];
    socket.send(JSON.stringify({event:'start',streamSid:media,start:{callSid:id,accountSid:sid,customParameters:{session},
      mediaFormat:{encoding:'audio/x-mulaw',sampleRate:8000,channels:1}}}));
    for(let i=0;i<100&&!bridge;i++)await new Promise(r=>setTimeout(r,4));
    bridge.send(Buffer.alloc(640));
    await once(socket,'message');
    const closed=once(socket,'close');
    if(mode==='lost')socket.terminate();
    else{
      s.done='socket-1005';
      bridge.end();
      assert.equal(posts.length,0);
      await assert.rejects(op.send(0));
      socket.send(JSON.stringify({event:'mark',streamSid:media,mark:{name:'1'}}));
      for(let i=0;i<100&&!posts.length;i++)await new Promise(r=>setTimeout(r,4));
      assert.deepEqual(posts,[{Status:'completed'}]);
      if(mode!=='timeout')socket.send(JSON.stringify({event:'stop',streamSid:media}));
    }
    await closed;
    for(let i=0;i<100&&!(await op.status()).closed;i++)await new Promise(r=>setTimeout(r,4));
    if(mode==='withdrawn')s.revoked=true;
    const status=await op.status();
    assert.equal(status.stream,['early','lost','timeout'].includes(mode)?'review':'expected-end');
    assert.deepEqual((await op.notices()).map(n=>n.classification),
      [status.stream==='expected-end'?'close-on-completed-call':'review','review']);
    assert.equal(submitted.length,0);
    if(mode==='normal'){
      await assert.rejects(op.send(1));
      assert.equal((await op.send(0)).status,'queued');
      await assert.rejects(op.send(0));
      assert.equal((await op.send(1)).accepted,true);
      await assert.rejects(op.send(2));
      assert.deepEqual(submitted,require('./firstryLive').bodies.map(Body=>({From:from,To:to,Body})));
      assert.deepEqual((await op.receipts()).map(r=>r.status),['delivered','delivered']);
    }else{
      await assert.rejects(op.send(0));await assert.rejects(op.send(0));await assert.rejects(op.send(1));
      assert.equal(submitted.length,mode==='unknown'?1:0);
    }
  });
}
