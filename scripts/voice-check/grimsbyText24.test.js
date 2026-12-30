'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {clip}=require('./firstryCaller24');
const {sender}=require('./grimsbyText24');
const offer=require('./firstryText24.json');
const number='+19055550101',host='https://fixture.onrender.com';
const options={grimsbyTest:true,testText:true};
const script={OPEN:'I need my ceiling fan repaired.',CONTACT:clip.contact,TOWN:'Grimsby.',
  RATES:clip.price,NAME:clip.name,STREETADDRESS:clip.address,WORKTIME:clip.work,
  CALLBACKTIME:clip.again,RECAP:clip.confirm,OFFER:clip.approve};
const proof={fresh:true,played:true,confidenceSource:'provider',confidence:0.95};
function run(settings,answers={},changes={}){
  const manager=create(number,settings),orders=[];
  for(let i=0;i<22;i++){
    const p=manager.current();
    orders.push(p);
    if(p.end)break;
    manager.next(p.id,answers[p.step]??script[p.step]??'Unsure',{...proof,...changes[p.step]});
  }
  return {orders,...manager.snapshot()};
}
test('coverage is local to Grimsby repeat calls and the simulated path stays simulated',()=>{
  a.equal(run().step,'CALLBACK_ONLY');
  a.equal(run(options,{TOWN:'Welland.'}).step,'CALLBACK_ONLY');
  a.equal(run(options,{TOWN:'Fort Erie.'}).step,'PREVIEW_ONLY');
  a.equal(run({...options,testText:false}).step,'NO_TEXTS');
  const paid=run(options);
  a.equal(paid.step,'SMS_PENDING');
  a.deepEqual(paid.orders.map(p=>p.step),[...Object.keys(script),'SMS_PENDING']);
  a.equal(paid.orders.at(-2).text,offer.text);
  a.match(paid.orders.at(-3).text,/Grimsby/);
  a.equal(paid.paid,true);
  a.equal(paid.smsPreview,false);
  const quote=run(options,{OPEN:'I need a new pool pump installation.'});
  a.equal(quote.testConsent.free,true);
  a.equal(quote.paid,false);
});
test('no inferred permission, no change to the safety, pricing or recap gates',()=>{
  for(const [step,value] of [['CONTACT','No'],['RATES','No'],['RECAP','No'],['OFFER','No'],
    ['OFFER','Yes?'],['OFFER','Maybe'],['OFFER','text a different number'],['OFFER','I see sparks'],
    ['STREETADDRESS','Unknown']])a.equal(run(options,{[step]:value}).testConsent,undefined);
  for(const step of ['RATES','RECAP','OFFER'])for(const lost of [{played:false},{fresh:false},{conflict:true}])
    a.equal(run(options,{},{[step]:lost}).testConsent,undefined);
  const repeat=run(options,{OFFER:'Maybe'});
  a.deepEqual(repeat.orders.slice(-3,-1).map(p=>p.text),[offer.text,offer.text]);
});
// Exercise both channels, the actual PCM checks and the provider handoff offline.
test('one private receipt only after a clean final call and a new carrier check',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000000});
  const tick=n=>t.mock.timers.tick(n);
  const original=global.WebSocket,call={type:'vapi.websocketCall',id:'local'};
  let ws,start,s,key;
  global.WebSocket=class {
    constructor(){ws=this;this.readyState=1;}
    send(m){if(typeof m==='string')this.content=JSON.parse(m).content;}
    close(){this.readyState=3;}
  };
  const lab=require('./firstryLab24').create({host,number,firstryHybrid:true,backend24:true},host,
    async(path,method,{assistant})=>{
      key=assistant.server.headers['x-private-call'];
      return {...call,transport:{provider:'vapi.websocket',websocketCallUrl:'wss://test.vapi.ai/local'}};
    },begin=>{start=begin;return {shutdown(){}};},options);
  t.after(()=>{lab.close();global.WebSocket=original;});
  await start({attach(x){s=x;},take:()=>Buffer.alloc(640),send(){},end(){}});
  ws.onopen();
  const emit=(role,props)=>{
    const message={role,...props,timestamp:Date.now()};
    ws.onmessage({data:JSON.stringify(message)});lab.live({message:{...message,call}},key);
  };
  const speech=(role,status)=>emit(role,{type:'speech-update',status});
  const say=(role,transcript)=>emit(role,{type:'transcript',transcriptType:'final',
    transcript,confidence:0.95,confidenceSource:'provider'});
  const messages=[];
  for(const [step,answer] of Object.entries(script)){
    const q=s.events.findLast(e=>e.kind==='order');
    a.equal(q.step,step);
    tick(100);speech('assistant','started');
    let pcm=Buffer.alloc(32000,17);
    if(ws.content?.startsWith('https://')){
      a.ok(lab.prompts.serve(new URL(ws.content).pathname,{writeHead(){},end(wav){pcm=wav.subarray(44);}},false));
    }
    for(let j=0;j<pcm.length;j+=640){ws.onmessage({data:pcm.subarray(j,j+640)});tick(20);}
    speech('assistant','stopped');say('assistant',q.text);
    messages.push({role:'bot',message:q.text,endTime:Date.now()});
    tick(340);speech('user','started');
    messages.push({role:'user',message:answer,time:Date.now()});
    tick(520);speech('user','stopped');tick(30);say('user',answer);tick(1220);
  }
  a.equal(s.manager.snapshot().step,'SMS_PENDING');
  ws.onclose({code:1005});
  const sid='AC'+'1'.repeat(32),route={From:'+12895550100',To:number},posts=[];
  let final={...call,status:'ended',endedReason:'assistant-ended-call-after-message-spoken',artifact:{messages}};
  let optOut=false;
  const deliver=sender({sid,vapi:async path=>{a.equal(path,'call/local');return final;},
    async twilio(path,p,post){
      a.equal(path,'Messages');a.equal(post,true);posts.push(p);
      return {from:p.From,to:p.To,account_sid:sid,sid:'SM'+'a'.repeat(32),status:'queued'};
    }},async()=>optOut?undefined:route);
  const session={call:s};
  optOut=true;a.equal(await deliver({call:s}),'held');optOut=false;
  const answer=messages.at(-1),question=messages.at(-2);
  for(const [row,change] of [[answer,{originalTranscript:'No'}],[answer,{time:1}],
    [answer,{message:'Maybe'}],[question,{interrupted:true}],[question,{message:'Can I send you two text messages?'}],
    [final,{id:'unrelated'}],[final,{endedReason:'customer-ended-call'}],[s,{done:'handset-ended'}]]){
    const backup={...row};Object.assign(row,change);
    a.equal(await deliver({call:s}),'held');delete row[Object.keys(change)[0]];Object.assign(row,backup);
  }
  messages.push({role:'user',message:'Stop.'});a.equal(await deliver({call:s}),'held');messages.pop();
  a.equal(posts.length,0);
  a.deepEqual(await Promise.all([deliver(session),deliver(session)]),['queued','duplicate']);
  a.deepEqual(posts,[{...route,Body:require('./firstryLive').bodies[1]}]);
});
