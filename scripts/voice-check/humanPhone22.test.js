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
