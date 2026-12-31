'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const crypto=require('node:crypto'),{once}=require('node:events');
const WS=require('./vendor/ws');
const {makeServer}=require('./service');
const {create}=require('./repeatPhone24');
const sid='AC'+'1'.repeat(32),host='https://example.onrender.com',token='fixture';
const to='+12895550101',from='+14165550123',tag='c'.repeat(32);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const profile={tag,lineDigest:hash(tag+to),hostDigest:hash(host)};
const id=k=>'CA'+k.repeat(32);
function sign(url,form={}){
  const raw=url+Object.keys(form).sort().map(k=>k+form[k]).join('');
  return crypto.createHmac('sha1',token).update(raw).digest('base64');
}
function fixture(checkInbound,region){
  const line={account_sid:sid,sid:'PN'+'a'.repeat(32),phone_number:to,
    friendly_name:'myaipa-diagnostic-blams-fixture',capabilities:{voice:true},status:'in-use',voice_method:'POST',voice_url:''};
  const now=Math.floor(Date.now()/1000)*1000;
  const config={host,calls:[{tag:'a'.repeat(32),at:now-600000},{tag:'b'.repeat(32),at:now-200000}]};
  const live={account_sid:sid,to,from,direction:'inbound',status:'in-progress',date_created:new Date(now).toUTCString()};
  const history=config.calls.map(e=>({...live,sid:'CA'+e.tag,status:'completed',date_created:new Date(e.at).toUTCString()}));
  const updates=[],hooks=[];
  async function twilio(resource,params,post){
    if(resource==='IncomingPhoneNumbers')return {incoming_phone_numbers:[line]};
    if(resource==='IncomingPhoneNumbers/'+line.sid){
      if(post){a.deepEqual(Object.keys(params),['VoiceUrl']);line.voice_url=params.VoiceUrl;updates.push(line.voice_url);}
      return {...line};
    }
    a.ok(!post);
    if(resource==='Calls')return {calls:history};
    const [,call,events]=resource.split('/');
    if(events==='Events'){
      const url=host+'/incoming24/'+call.slice(2);
      return {events:[{request:{url},response:{response_code:200,
        response_body:'<Connect><Stream url="'+url.replace('https:','wss:')+'/audio"/></Connect>'}}]};
    }
    return {...live,sid:call};
  }
  async function vapi(path,method,body){
    a.equal(path,'call');a.equal(method,'POST');a.equal(body.transport.provider,'vapi.websocket');
    a.equal(body.customer,undefined);a.equal(body.phoneNumberId,undefined);
    a.ok(!JSON.stringify(body).includes(from));
    if(region){
      a.match(body.assistant.name,/V2\.6/);
      for(const term of ['maintenance','installation','repair','ceiling fan','Smithville','next week'])
        a.ok(body.assistant.transcriber.keyterm.includes(term));
    }
    hooks.push(body.assistant.server.headers['x-private-call']);
    return {type:'vapi.websocketCall',id:'lab-'+hooks.length,transport:{provider:'vapi.websocket',websocketCallUrl:'wss://fixture.vapi.ai/test'}};
  }
  const boot=()=>create({...profile,grimsbyTest:!!checkInbound},host,{sid,twilio,vapi,checkInbound,region},token);
  const op=boot();
  const bind=()=>op({action:'preflight',config});
  return {op,boot,line,live,history,updates,hooks,bind};
}
async function listen(t,op,line){
  const server=makeServer({firstryHybrid:true,until:Date.now()-1},a.fail,op);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{op.close();server.close();});
  const local='http://127.0.0.1:'+server.address().port;
  async function incoming(key,extra={},bad=false){
    const form={To:to,From:from,Direction:'inbound',AccountSid:sid,CallSid:id(key),...extra};
    const response=await fetch(local+line.voice_url.slice(host.length),{method:'POST',
      body:new URLSearchParams(form),headers:{'x-twilio-signature':bad?'unsigned':sign(line.voice_url,form)}});
    return {status:response.status,text:await response.text()};
  }
  async function phone(key){
    const r=await incoming(key);a.equal(r.status,200);a.doesNotMatch(r.text,/Gather|Digits|5550123/);
    const path='/incoming24/'+tag+'/audio';
    const ws=new WS(local.replace('http:','ws:')+path,{headers:{'x-twilio-signature':sign(host+path)}});
    await once(ws,'open');
    ws.send(JSON.stringify({event:'start',streamSid:'MZ'+'f'.repeat(32),
      start:{callSid:id(key),accountSid:sid,customParameters:{session:r.text.match(/value="([a-f0-9]+)"/)[1]},
      mediaFormat:{encoding:'audio/x-mulaw',sampleRate:8000,channels:1}}}));
    const pong=once(ws,'pong');ws.ping('test');await pong;
    return async()=>{const done=once(ws,'close');ws.close();await done;};
  }
  return {incoming,phone,local};
}
test('registration fails closed for conflicting history or a different route',async()=>{
  for(const change of [f=>f.history[1].from='+14165550124',f=>f.history.pop(),
    f=>f.history[0].status='failed',f=>f.line.voice_url='https://unrelated.example',
    f=>f.line.sms_url='https://unrelated.example',f=>f.history[0].sid=id('9')]){
    const f=fixture();change(f);await a.rejects(f.bind());a.equal(f.updates.length,0);
  }
  const f=fixture();await f.bind();f.line.voice_url='https://other.example';
  await a.rejects(f.op({action:'arm'}));await a.rejects(f.op({action:'release'}));a.equal(f.updates.length,0);
});
test('repeated calls need the registered caller, real-time carrier evidence and a fresh signed request',async t=>{
  const f=fixture();await f.bind();await f.op({action:'arm'});
  const {incoming}=await listen(t,f.op,f.line);
  for(const extra of [{From:'+14165550124'},{ForwardedFrom:from},{StirVerstat:'TN-Validation-Failed'},
    {AccountSid:'other'},{To:from},{Direction:'outbound-api'}])a.equal((await incoming('d',extra)).status,403);
  a.equal((await incoming('d',{},true)).status,403);
  f.live.status='completed';a.equal((await incoming('d')).status,403);
  f.live.status='in-progress';f.live.date_created=new Date(Date.now()-180000).toUTCString();
  a.equal((await incoming('d')).status,403);
  a.deepEqual(f.hooks,[]);a.equal(f.updates.length,1);
});
test('back-to-back calls use separate sessions after control expiry and after a restart',async t=>{
  const saved=global.WebSocket;
  global.WebSocket=class {constructor(){this.readyState=1;}send(){}close(){this.readyState=3;}};
  t.after(()=>{global.WebSocket=saved;});
  const f=fixture();
  a.equal((await f.bind()).routed,false);await f.op({action:'arm'});
  a.ok(!f.line.voice_url.includes(from));
  const {phone,local,incoming}=await listen(t,f.op,f.line);
  a.equal((await fetch(local+'/control',{method:'POST'})).status,404);
  a.equal((await fetch(local+'/wake')).status,200);
  const hangup=await phone('d');
  a.equal((await incoming('e')).status,403);
  a.ok(f.op.silent(f.hooks[0]));
  await hangup();
  a.equal((await incoming('d')).status,403);
  const hangup2=await phone('e');
  a.equal(f.op.silent(f.hooks[0]),undefined);
  a.ok(f.op.silent(f.hooks[1]));a.notEqual(f.hooks[0],f.hooks[1]);
  await hangup2();
  a.equal((await f.op({action:'status'})).last.step,'OPEN');
  f.op.close();
  const after=await listen(t,f.boot(),f.line);
  const hangup3=await after.phone('f');await hangup3();
  a.equal(f.hooks.length,3);a.equal(f.updates.length,1);
});
test('real receipt needs the active caller binding, SMS capability and clean inbound history',async()=>{
  let stop=false;
  const checked=[];
  const f=fixture(async route=>{checked.push(route);if(stop)throw Error('opted out');});
  f.line.capabilities.sms=true;
  a.equal((await f.bind()).sms,false);
  await f.op({action:'arm'});
  a.equal((await f.bind()).sms,true);
  a.deepEqual(checked,[{from:to,to:from}]);
  stop=true;
  a.equal((await f.bind()).sms,false);
  f.line.capabilities.sms=false;stop=false;
  a.equal((await f.bind()).sms,false);
  a.equal(checked.length,2);
});
test('V2.6 binds the directory only to the isolated repeat lab and health reveals only totals',async t=>{
  const saved=global.WebSocket;
  global.WebSocket=class {constructor(){this.readyState=1;}send(){}close(){this.readyState=3;}};
  t.after(()=>{global.WebSocket=saved;});
  const f=fixture(async()=>{},()=>({status:'ready',count:12345,privateData:'must stay private',lookup:()=>[]}));
  await f.bind();await f.op({action:'arm'});
  const {local,phone}=await listen(t,f.op,f.line);
  const {boot,now,...publicStatus}=await (await fetch(local+'/health')).json();
  a.deepEqual(publicStatus,{version:'2.6',directory:'ready',records:12345});
  const hangup=await phone('d');
  a.equal(f.hooks.length,1);
  await hangup();
});
