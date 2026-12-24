'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {plan,create,canReply,cases}=require('./firstryIndependent');
const {ask}=require('./firstryPlayback');
const {clarifyAsk}=require('./firstry');
const host='https://myaipa-voice-audit-omdo.onrender.com';
const bytes=Buffer.from('AA==','base64');
const c={host,independentPilot:true,firstryHybrid:true,clips:{Aclear:crypto.createHash('sha256').update(bytes).digest('hex')}};
test('transient QA has no controller, backend, phone or message tool',()=>{
  const p=plan(host+'/thanks.wav'),a=p.assistant;
  assert.deepEqual(Object.keys(p).sort(),['assistant','transport']);
  assert.equal(p.transport.provider,'vapi.websocket');
  assert.deepEqual(a.serverMessages,[]);
  assert.deepEqual(a.hooks,[]);
  assert.deepEqual(a.model.tools,[{type:'endCall',messages:[{type:'request-start',content:host+'/thanks.wav',blocking:true}]}]);
  assert.doesNotMatch(JSON.stringify(p),/"(?:server|serverUrl|toolIds|phoneNumberId|customer|assistantId)"|\/intake|\/private-live|\/events/);
  const text=a.model.messages[0].content;
  for(const phrase of [ask,clarifyAsk,require('./firstryRates').quote,require('./firstryPrompts').free,
    require('./firstryV4').warning])assert.ok(text.includes(phrase));
  assert.ok(a.endCallPhrases.includes('Dial nine, one, one.'));
});
test('signed caller cannot play a positive clip without a full separate exchange',()=>{
  const s={scenario:cases[0],used:new Set(['confirm']),events:[]};
  function add(role,words){s.events.push({kind:'transcript',role,words,final:true});}
  add('assistant','Is that correct?');add('user','Yep.');
  assert.equal(canReply(s,'approve'),false);
  add('assistant',ask);
  assert.equal(canReply(s,'approve'),true);
  assert.equal(canReply(s,'natural'),false);
  s.scenario=cases[3];
  assert.equal(canReply(s,'approve'),false);
  s.used.add('unclear');add('user','Maybe.');add('assistant',clarifyAsk);
  assert.equal(canReply(s,'approve'),true);
  for(const words of ['No.','Stop.','Do not text me.','Sparks.','Yes.']){
    s.events.at(-2).words=words;
    assert.equal(canReply(s,'approve'),false);
  }
  s.events.at(-2).words='Maybe.';s.events[1].disputed=true;
  assert.equal(canReply(s,'approve'),false);
});
test('five one-shot WebSocket sessions only, outage precedes emergency',async()=>{
  let count=0;
  const run=create(c,host,async(resource,method,p)=>{
    count++;assert.equal(resource,'call');assert.equal(method,'POST');
    assert.equal(p.transport.provider,'vapi.websocket');
    return {type:'vapi.websocketCall',transport:{provider:'vapi.websocket'},id:crypto.randomUUID()};
  },()=>{});
  const sim=scenario=>run({action:'simulate',scenario});
  await assert.rejects(sim(cases[0]));
  await assert.rejects(run({action:'sample',name:'Aclear',pcm:'AQ=='}));
  await run({action:'sample',name:'Aclear',pcm:'AA=='});
  await assert.rejects(sim('other'));await assert.rejects(sim(cases.at(-1)));
  for(const label of cases.slice(0,4)){
    const {id}=await sim(label);
    await assert.rejects(run({action:'outage'}));
    await assert.rejects(sim(label));
    await assert.rejects(run({action:'play',id,name:'approve'}));
    if(label[2]!=='A')await assert.rejects(run({action:'play',id,name:'clear'}));
    await run({action:'stop',id});
  }
  assert.equal(run.unavailable(run.thanks.path),false);
  await run({action:'outage'});
  for(const path of [run.thanks.path,'/events','/intake','/private-live'])assert.equal(run.unavailable(path),true);
  assert.equal(run.unavailable('/control'),false);
  assert.ok((await sim(cases.at(-1))).offline);
  await assert.rejects(sim(cases.at(-1)));
  assert.equal(count,5);run.close();await assert.rejects(run({action:'preflight'}));
});
test('failed provider call consumes its attempt and rejects telephone results',async()=>{
  assert.throws(()=>create(c,'https://other.onrender.com'));
  let calls=0;
  const run=create(c,host,async()=>{calls++;return {type:'outboundPhoneCall'};});
  await run({action:'sample',name:'Aclear',pcm:'AA=='});
  await assert.rejects(run({action:'simulate',scenario:cases[0]}),/binding/);
  await assert.rejects(run({action:'simulate',scenario:cases[0]}));
  assert.equal(calls,1);
});
