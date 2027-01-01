'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {once}=require('node:events');
const {createHmac}=require('node:crypto');
const {tracker,ref}=require('./firstryDelivery25');
const {makeServer}=require('./service');
const host='https://fixture.onrender.com',sid='AC'+'0'.repeat(32),token='local-fixture';
const route={From:'+12895550100',To:'+14165550101'},id='SM'+'2'.repeat(32);
const submitted={account_sid:sid,sid:id,status:'queued',from:route.From,to:route.To,body:'private'};
const body={AccountSid:sid,From:route.From,To:route.To,MessageSid:id,SmsSid:id,MessageStatus:'delivered'};
function fixture(twilio=()=>a.fail('unexpected carrier request')){
  const events=[];
  const delivery=tracker({host,sid,token,twilio,matches:n=>n===route.From,write:e=>events.push(e)});
  return {events,delivery};
}
async function serve(t,delivery){
  const persistent=Object.assign(async()=>a.fail('no control dispatch'),{delivery25:delivery.callback});
  const server=makeServer({firstryHybrid:true,until:0},undefined,persistent);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  return async (url,form=body,{key=token,duplicate=false,path=new URL(url).pathname}={})=>{
    const data=url+Object.keys(form).sort().map(k=>k+form[k]).join('');
    const signature=createHmac('sha1',key).update(data).digest('base64');
    const params=new URLSearchParams(form);
    if(duplicate)params.append('From',form.From);
    const r=await fetch('http://127.0.0.1:'+server.address().port+path,
      {method:'POST',headers:{'x-twilio-signature':signature},body:params});
    return r.status;
  };
}
test('a signed delivery survives a fresh process with expired control, without exposing caller data',async t=>{
  const {url}=fixture().delivery.prepare('synthetic-call',route);
  const {events,delivery}=fixture();
  const post=await serve(t,delivery);
  for(const [form,opts] of [[body,{key:'invalid'}],[body,{duplicate:true}],
    [body,{path:'/delivery25/'+ref('other-call')}],[{...body,AccountSid:'other'}],
    [{...body,From:route.To}],[{...body,MessageStatus:'success'}],
    [{...body,SmsStatus:'failed'}],[{...body,MessageSid:'bad'}]])
    a.equal(await post(url,form,opts),403);
  a.equal(await post(url,body,{path:'/control'}),404);
  a.equal(events.length,0);
  a.equal(await post(url),204);
  a.equal(await post(url),204);
  a.equal(await post(url,{...body,MessageStatus:'sent'}),204);
  a.deepEqual(events,[{event:'firstry25.delivery',source:'callback',call:ref('synthetic-call'),
    message:ref(id),status:'delivered'}]);
  a.equal(await post(url,{...body,MessageStatus:'undelivered',MessageSid:'SM'+'3'.repeat(32),
    SmsSid:'SM'+'3'.repeat(32),ErrorCode:'30003'}),204);
  a.equal(events.at(-1).status,'undelivered');a.equal(events.at(-1).errorCode,30003);
});
test('late callback recovery reads only the bound message and stops at a terminal result',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const reads=[];
  const {events,delivery}=fixture(async(...args)=>{
    reads.push(args);
    return {...submitted,direction:'outbound-api',status:reads.length===1?'sent':'delivered'};
  });
  const attempt=delivery.prepare('call-a',route);
  attempt.submitted(submitted);
  a.deepEqual(events.map(e=>e.status),['queued']);
  for(const ms of [10000,20000,60000]){
    t.mock.timers.tick(ms);
    await new Promise(resolve=>setImmediate(resolve));
  }
  a.deepEqual(reads,[['Messages/'+id],['Messages/'+id]]);
  a.deepEqual(events.map(e=>e.status),['queued','sent','delivered']);
  a.doesNotMatch(JSON.stringify(events),/55501|private|SM222|call-a/);
});
test('mismatched message, lookup failure or exhaustion cannot turn sent into delivered',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let n=0;
  const {events,delivery}=fixture(async()=>{
    if(++n===1)throw Error('timeout');
    return {...submitted,direction:'outbound-api',status:'delivered',...(n===2?{to:'unrelated'}:{sid:'SM'+'3'.repeat(32)})};
  });
  const attempt=delivery.prepare('call-b',route);
  attempt.submitted({...submitted,status:'sent'});
  for(const ms of [10000,20000,60000,120000]){
    t.mock.timers.tick(ms);await new Promise(resolve=>setImmediate(resolve));
  }
  a.equal(n,3);a.deepEqual(events.map(e=>e.status),['sent']);
});
test('review contains only known field labels, the call reference and delivery decision',()=>{
  const {events,delivery}=fixture();
  const note={details:{name:'Sam',streetAddress:'12 Pine Street'},addressCheck:'unlisted',
    unverified:{addressCheck:'Unverified',untrusted:'private'},followUp:[{field:'streetAddress'},{field:'12 Pine Street'}]};
  delivery.completed({call:{id:'test-call',manager:{snapshot:()=>({note})}}},'no-submission');
  a.deepEqual(events,[{event:'firstry25.review',call:ref('test-call'),check:['addressCheck','streetAddress'],
    directory:'unlisted',submission:'no-submission'}]);
});

test('reviewing a call across restarts isolates other calls and never infers delivery from sent',()=>{
  const {report}=require('./firstryDelivery25');
  const row={event:'firstry25.delivery',call:ref('call'),message:ref(id),status:'sent'};
  const data=[{...row,call:ref('other'),status:'delivered'},row,
    {event:'firstry25.review',call:row.call,check:['name','private number'],submission:'queued'}];
  a.deepEqual(report('call',data),{call:row.call,status:'sent',check:['name']});
  a.equal(report('unknown',data).status,'unknown');
  data.unshift({...row,status:'delivered'});
  a.equal(report('call',data).status,'delivered');
  a.equal(report('call',[...data,{...row,status:'undelivered'}]).status,'inconsistent');
  a.equal(report('call',[...data,{...row,message:ref('another')}]).status,'inconsistent');
});

test('two-copy test calls need two independent deliveries, older calls still expect one',()=>{
  const {report}=require('./firstryDelivery25');
  const {events,delivery}=fixture();
  delivery.completed({call:{id:'pair',manager:{snapshot:()=>({daveIntake:true,testConsent:{offer:7}})}}},'queued');
  const one={event:'firstry25.delivery',call:ref('pair'),message:ref(id),status:'delivered'};
  const two={...one,message:ref('second')};
  a.equal(report('pair',[one,...events]).status,'partial');
  a.equal(report('pair',[one,one,...events]).status,'partial');
  a.equal(report('pair',[one,...events,{...two,status:'sent'}]).status,'sent');
  a.equal(report('pair',[...events,one,{...two,status:'failed'}]).status,'failed');
  a.equal(report('pair',[one,two,...events]).status,'delivered');
  a.equal(report('pair',[one,two,...events,{...one,message:ref('third')}]).status,'inconsistent');
});
