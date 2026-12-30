'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto');
const {once}=require('node:events'),{Readable}=require('node:stream'),http=require('node:http');
const WS=require('./vendor/ws');
const {create}=require('./inboundPhone24');
const sid='AC'+'1'.repeat(32),host='https://example.onrender.com',token='fixture',
  id='CA'+'a'.repeat(32),streamSid='MZ'+'b'.repeat(32),c={suffix:'0101',tag:'c'.repeat(32)};
function fixture(start=a.fail,history=[],retryAt,xml,retest,stream){
  const n={account_sid:sid,sid:'PN'+'a'.repeat(32),phone_number:'+12895550101',
    friendly_name:'myaipa-diagnostic-blams-fixture',capabilities:{voice:true},status:'in-use',voice_method:'POST',voice_url:''};
  const updates=[];
  const twilio=async(r,p,post)=>{
    if(r==='IncomingPhoneNumbers')return {incoming_phone_numbers:[n]};
    if(r==='Calls'&&history.length&&p.To)return {calls:history.slice(0,p.PageSize),next_page_uri:history.length>=p.PageSize?'next':null};
    if(r==='Calls/'+id+'/Notifications')return {notifications:[{call_sid:id,account_sid:sid,error_code:'11200',message_text:'HTTP 403',request_url:host+path}]};
    if(r==='Calls/'+id+'/Events')return {events:[{request:{url:host+path,parameters:{Digits:'private'}},response:{response_code:xml?200:403,response_body:xml}}]};
    if(typeof stream==='function'&&r.endsWith('/Events'))return stream(r.split('/')[1]);
    if(r==='Calls/'+history[0]?.sid+'/Events'&&retest)return {events:[{request:{url:host+path},
      response:{response_code:200,response_body:stream}}]};
    if(r==='Calls'||r==='Messages'){a.ok(!post);return {[r.toLowerCase()]:[]};}
    a.equal(r,'IncomingPhoneNumbers/'+n.sid);
    if(post){a.deepEqual(Object.keys(p),['VoiceUrl']);updates.push(p.VoiceUrl);n.voice_url=p.VoiceUrl;}
    return {...n};
  };
  const op=create({...c,retryAt,retest,...(retest?{tag:'d'.repeat(32)}:{})},host,{sid,twilio},token,Date.now()+3600000,start);
  function sign(url,form={}){
    const raw=url+Object.keys(form).sort().map(k=>k+form[k]).join('');
    return crypto.createHmac('sha1',token).update(raw).digest('base64');
  }
  const path='/incoming24/'+c.tag;
  const activePath=retest?'/incoming24/'+'d'.repeat(32):path;
  async function request(suffix='',more={},invalid=false){
    const form={AccountSid:sid,To:n.phone_number,CallSid:id,Direction:'inbound',...more};
    const req=Readable.from([Buffer.from(new URLSearchParams(form).toString())]);
    req.method='POST';req.url=activePath+suffix;
    req.headers={'x-twilio-signature':invalid?'invalid':sign(host+req.url,form)};
    let status,text;
    await op.inbound(req,{writeHead(x){status=x;},end(x){text=x;}});
    return {status,text};
  }
  return {n,op,updates,path,sign,request};
}
test('inbound lab rejects unrelated numbers, new routes and unsigned requests',async()=>{
  for(const changes of [{voice_url:'https://prod.example'},{friendly_name:'reserve'},{sms_url:'x'},{voice_application_sid:'AP'}]){
    const {op,n,updates}=fixture();
    Object.assign(n,changes);
    await a.rejects(op({action:'preflight'}));a.equal(updates.length,0);
  }
  const {op,request,updates}=fixture();
  await a.rejects(op({action:'arm'}));
  await op({action:'preflight'});a.equal(updates.length,0);
  const {pin}=await op({action:'arm'});
  await a.rejects(op({action:'arm'}));
  a.equal((await request('',{},true)).status,403);
  a.equal((await request('',{To:'+12895550102'})).status,403);
  a.equal((await request('/pin',{Digits:pin})).status,403);
  a.match((await request()).text,/Gather/);
  a.doesNotMatch((await request('/pin',{Digits:'000000'})).text,/Stream/);
  a.equal((await request('/pin',{CallSid:'CA'+'d'.repeat(32),Digits:pin})).status,403);
  await op({action:'release'});a.equal(updates.at(-1),'');
});
test('expiry restores the original empty route and never overwrites another owner',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});
  for(const changed of [true,false]){
    const {n,op,request}=fixture();await op({action:'preflight'});await op({action:'arm'});
    if(changed)n.voice_url='other';
    t.mock.timers.tick(720001);
    if(changed)await a.rejects(op({action:'release'}));else await op({action:'release'});
    a.equal(n.voice_url,changed?'other':'');
    a.equal((await request()).status,403);
  }
});
test('valid DTMF binds a single stream, restores route and carries audio both ways',async t=>{
  let bridge,stops=0;
  const {op,request,path,sign,n}=fixture(async b=>{
    bridge=b;b.attach({socket:{readyState:1}},()=>stops++);
  });
  await op({action:'preflight'});const {pin}=await op({action:'arm'});
  await request();
  const xml=(await request('/pin',{Digits:pin})).text;
  const session=xml.match(/name="session" value="([a-f0-9]+)"/)[1];
  a.equal((await request('/pin',{Digits:pin})).status,403);
  const server=http.createServer();server.on('upgrade',op.upgrade);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{op.shutdown();server.close();});
  const pathAudio=path+'/audio';
  const ws=new WS('ws://127.0.0.1:'+server.address().port+pathAudio,{headers:{'X-Twilio-Signature':sign(host+pathAudio)}});
  await once(ws,'open');a.equal(n.voice_url,'');
  const send=o=>ws.send(JSON.stringify({streamSid,...o}));
  send({event:'start',start:{accountSid:sid,callSid:id,customParameters:{session},
    mediaFormat:{encoding:'audio/x-mulaw',sampleRate:8000,channels:1}}});
  send({event:'media',media:{track:'inbound',payload:Buffer.alloc(160,128).toString('base64')}});
  await new Promise(resolve=>ws.ping('test',resolve));
  for(let i=0;!bridge&&i<40;i++)await new Promise(resolve=>setTimeout(resolve,10));
  a.equal(bridge.take().readInt16LE(0),32124);
  const recv=once(ws,'message');bridge.send(Buffer.alloc(640));
  a.equal(Buffer.from(JSON.parse((await recv)[0]).media.payload,'base64').length,160);
  const closed=once(ws,'close');bridge.end();send({event:'mark',mark:{name:'end'}});await closed;
  await new Promise(resolve=>setImmediate(resolve));a.equal(stops,1);
});
test('handset uses the original V2.4 WebSocket manager and cannot run scripted calls',async t=>{
  let start,ws,call,hook;
  const orig=global.WebSocket;
  global.WebSocket=class {constructor(){ws=this;this.readyState=1;}send(){}close(){}};
  const run=require('./firstryLab24').create({host,firstryHybrid:true,backend24:true,number:'+19055550101'},host,
    async(path,method,body)=>{
      a.equal(path,'call');a.equal(method,'POST');a.equal(body.transport.provider,'vapi.websocket');
      a.equal(body.assistant.firstMessage,require('./firstryBackend24').greeting);
      a.equal(body.phoneNumberId,undefined);a.equal(body.customer,undefined);
      hook=body.assistant.server.headers['x-private-call'];
      return {type:'vapi.websocketCall',id:'isolated',transport:{provider:'vapi.websocket',websocketCallUrl:'wss://fixture.vapi.ai/test'}};
    },fn=>{start=fn;return Object.assign(async()=>{throw Error('no scripts');},{shutdown(){}});});
  t.after(()=>{run.close();global.WebSocket=orig;});
  await a.rejects(run({action:'simulate',scenario:'install'}));
  const audio=[];
  await start({attach(s){call=s;},send(b){audio.push(b);},end(){},take(){return Buffer.alloc(640);}});
  a.equal(call.manager.snapshot().step,'OPEN');
  ws.onmessage({data:Buffer.alloc(640)});
  a.equal(audio.length,1);
  run.live({message:{call:{id:'isolated',type:'vapi.websocketCall'},type:'transcript',role:'user',
    transcriptType:'partial',transcript:'There are sparks coming from the outlet',timestamp:Date.now()}},hook);
  a.equal(call.manager.snapshot().step,'DANGER');
  a.equal(call.manager.snapshot().sent,0);
});
test('recovery after restart only resets an exact matching route',async()=>{
  const {op,n,path,updates}=fixture();
  n.voice_url='https://other.example'+path;
  await op.recover();a.equal(updates.length,0);
  n.voice_url=host+path;
  await op.recover();a.deepEqual(updates,['']);
  await a.rejects(op({action:'arm'}));
});
test('read-only history is scoped to the lab line and excludes PII and PIN data',async()=>{
  const row={account_sid:sid,sid:id,direction:'inbound',to:'+12895550101',from:'private',status:'failed'};
  const {op,updates}=fixture(a.fail,[row]);
  const d=await op({action:'diagnose'});
  a.equal(d.attempts[0].errors[0].http,403);
  a.equal(d.attempts[0].steps[0].stage,'start');
  a.doesNotMatch(JSON.stringify(d),/private|Digits|50101/);
  row.to='+12895550102';await a.rejects(op({action:'diagnose'}));
  a.deepEqual(updates,[]);
});
test('PIN timeout recovery accepts the same incoming caller exactly once without a keypad step',async()=>{
  const from='+14165550123',date_created=new Date().toUTCString();
  const history=[{sid:id,account_sid:sid,to:'+12895550101',direction:'inbound',from,status:'completed',date_created}];
  const when=Date.parse(date_created);
  const {op,request,updates}=fixture(a.fail,history,when,'<Response><Gather/></Response>');
  a.equal((await op({action:'preflight'})).callerBound,true);
  const armed=await op({action:'arm'});a.equal(armed.pin,undefined);a.ok(armed.callerBound);
  const attempt={From:from,CallSid:'CA'+'1'.repeat(32)};
  for(const bad of [{From:'+14165550124'},{CallSid:id},{StirVerstat:'TN-Validation-Failed'},{ForwardedFrom:from},{From:''}]){
    a.equal((await request('',{...attempt,...bad})).status,403);
  }
  a.equal((await request('',attempt,true)).status,403);
  a.equal((await request('/pin',attempt)).status,403);
  const result=await request('',attempt);
  a.equal(result.status,200);a.match(result.text,/<Connect><Stream/);a.doesNotMatch(result.text,/Gather|5550123/);
  a.equal((await request('',attempt)).status,403);
  await op({action:'release'});a.equal(updates.at(-1),'');
  await a.rejects(fixture(a.fail,history,when,'<Stream/>').op({action:'preflight'}));
  await a.rejects(fixture(a.fail,history,when-1000,'<Gather/>').op({action:'preflight'}));
  await a.rejects(fixture(a.fail,[...history,...history],when,'<Gather/>').op({action:'preflight'}));
});

test('a signed follow-up requires exactly the known lab challenge and matching media call',async()=>{
  const at=Math.floor(Date.now()/1000)*1000-60000,retest={tag:c.tag,at};
  const from='+14165550123',when=at-120000;
  const first={sid:id,account_sid:sid,to:'+12895550101',direction:'inbound',from,status:'completed',
    date_created:new Date(when).toUTCString()};
  const second={...first,sid:'CA'+'b'.repeat(32),date_created:new Date(at).toUTCString()};
  const challenge='<Response><Gather/></Response>';
  const stream='<Response><Connect><Stream url="wss://example.onrender.com/incoming24/'+c.tag+'/audio"/></Connect></Response>';
  const make=(rows=[second,first],media=stream,prior=retest)=>fixture(a.fail,rows,when,challenge,prior,media);
  for(const f of [make([first]),make([second,second,first]),make([first,second]),make(undefined,'<Stream/>'),
    make(undefined,stream,{...retest,at:at-40000}),make([{...second,from:'+14165550124'},first]),
    make([{...second,status:'failed'},first]),make([{...second,direction:'outbound-api'},first]),
    make(undefined,stream.replace(c.tag,'a'.repeat(32)))]){
    await a.rejects(f.op({action:'preflight'}));
    a.equal(f.updates.length,0);
  }
  const rows=[second,first],changed=make(rows);
  await changed.op({action:'preflight'});
  rows.unshift(second);
  await a.rejects(changed.op({action:'arm'}));a.equal(changed.updates.length,0);
  const {op,request,updates}=make();
  a.equal((await op({action:'preflight'})).callerBound,true);
  a.equal((await op({action:'arm'})).callerBound,true);
  const caller={From:from,CallSid:'CA'+'f'.repeat(32)};
  for(const bad of [{From:'+14165550124'},{CallSid:id},{CallSid:second.sid},{ForwardedFrom:from},{StirVerstat:'failed'}])
    a.equal((await request('',{...caller,...bad})).status,403);
  a.equal((await request('',caller,true)).status,403);
  a.equal((await request('',caller)).status,200);
  a.equal((await request('',caller)).status,403);
  await op({action:'release'});a.equal(updates.at(-1),'');
});

test('renewing an unused slot requires a fresh invitation and both exact call times',async t=>{
  const now=Date.UTC(2026,5,15,10);
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  const when=now-70*60000,at=when+400000;
  const first={sid:id,account_sid:sid,to:'+12895550101',direction:'inbound',from:'+14165550123',
    status:'completed',date_created:new Date(when).toUTCString()};
  const second={...first,sid:'CA'+'b'.repeat(32),date_created:new Date(at).toUTCString()};
  const prior={tag:c.tag,at,renewedAt:now};
  const stream='<Response><Connect><Stream url="wss://example.onrender.com/incoming24/'+c.tag+'/audio"/></Connect></Response>';
  const make=(change={},start=when)=>fixture(a.fail,[second,{...first,date_created:new Date(start).toUTCString()}],
    start,'<Response><Gather/></Response>',{...prior,...change},stream);
  for(const f of [make({renewedAt:undefined}),make({renewedAt:now+1}),make({at:at+1000}),
    make({renewedAt:now-720000}),make({},now-7200000),fixture(a.fail,[first],when,'<Gather/>')]){
    await a.rejects(f.op({action:'preflight'}));a.equal(f.updates.length,0);
  }
  const f=make(),g=make();
  a.equal((await f.op({action:'preflight'})).callerBound,true);
  a.equal((await f.op({action:'arm'})).callerBound,true);
  await f.op({action:'release'});
  await g.op({action:'preflight'});
  t.mock.timers.tick(720000);
  await a.rejects(g.op({action:'arm'}));a.equal(g.updates.length,0);
});

test('one new call requires exact proof of every earlier lab stream and the same caller',async()=>{
  const now=Date.now(),firstAt=Math.floor(now/1000)*1000-1800000;
  const prior={tag:c.tag,at:firstAt+60000,renewedAt:now,history:[{tag:'e'.repeat(32),at:firstAt+600000}]};
  const first={sid:id,account_sid:sid,to:'+12895550101',direction:'inbound',from:'+14165550123',
    status:'completed',date_created:new Date(firstAt).toUTCString()};
  const second={...first,sid:'CA'+'b'.repeat(32),date_created:new Date(prior.at).toUTCString()};
  const third={...first,sid:'CA'+'c'.repeat(32),date_created:new Date(prior.history[0].at).toUTCString()};
  function make(changes={},tag=prior.history[0].tag,profile=prior){
    return fixture(a.fail,[{...third,...changes},second,first],firstAt,'<Gather/>',profile,callId=>{
      const url=host+'/incoming24/'+(callId===second.sid?c.tag:tag);
      return {events:[{request:{url},response:{response_code:200,
        response_body:'<Connect><Stream url="'+url.replace('https:','wss:')+'/audio"/></Connect>'}}]};
    });
  }
  for(const f of [make({from:'+14165550124'}),make({date_created:second.date_created}),make({sid:second.sid}),
    make({},c.tag),make({},undefined,{...prior,renewedAt:undefined}),make({},undefined,{...prior,history:[]})]){
    await a.rejects(f.op({action:'preflight'}));a.equal(f.updates.length,0);
  }
  const {op,request,updates}=make();
  a.ok((await op({action:'preflight'})).callerBound);
  a.ok((await op({action:'arm'})).callerBound);
  for(const old of [first,second,third])a.equal((await request('',{From:first.from,CallSid:old.sid})).status,403);
  const next={From:first.from,CallSid:'CA'+'f'.repeat(32)};
  a.equal((await request('',{...next,From:'+14165550124'})).status,403);
  a.equal((await request('',next)).status,200);
  a.equal((await request('',next)).status,403);
  await op({action:'release'});a.equal(updates.at(-1),'');
});

test('expired caller binding requires a fresh signed challenge and correct PIN on the same call',async t=>{
  const now=Date.UTC(2026,11,30);
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  const from='+14165550123';
  function make({age=7500000,recent=120000,freshPin=true,renewedAt=now}={}){
    const first={sid:id,account_sid:sid,to:'+12895550101',direction:'inbound',from,
      status:'completed',date_created:new Date(now-age).toUTCString()};
    const at=now-recent;
    const second={...first,sid:'CA'+'b'.repeat(32),date_created:new Date(at).toUTCString()};
    const stream='<Connect><Stream url="wss://example.onrender.com/incoming24/'+c.tag+'/audio"/></Connect>';
    return fixture(a.fail,[second,first],now-age,'<Gather/>',{tag:c.tag,at,renewedAt,freshPin},stream);
  }
  for(const f of [make({freshPin:false}),make({age:86400000}),make({recent:3600000}),make({renewedAt:now-720000})]){
    await a.rejects(f.op({action:'preflight'}));
    a.equal(f.updates.length,0);
  }
  const {op,request,updates}=make();
  a.ok((await op({action:'preflight'})).callerBound);
  const {pin}=await op({action:'arm'});
  a.match(pin,/^\d{6}$/);
  const call={From:from,CallSid:'CA'+'f'.repeat(32)};
  a.equal((await request('',{...call,From:'+14165550124'})).status,403);
  a.equal((await request('/pin',{...call,Digits:pin})).status,403);
  a.match((await request('',call)).text,/<Gather/);
  a.equal((await request('/pin',{...call,From:'+14165550124',Digits:pin})).status,403);
  a.equal((await request('/pin',{...call,CallSid:id,Digits:pin})).status,403);
  a.match((await request('/pin',{...call,Digits:'000000'})).text,/<Gather/);
  a.match((await request('/pin',{...call,Digits:pin})).text,/<Connect><Stream/);
  a.equal((await request('/pin',{...call,Digits:pin})).status,403);
  await op({action:'release'});a.equal(updates.at(-1),'');
});
