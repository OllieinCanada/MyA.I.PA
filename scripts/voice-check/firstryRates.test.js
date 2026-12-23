'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const rates=require('./firstryRates');
const {playback}=require('./firstryPlayback');
const {create}=require('./firstryLive');
const recap=require('./firstryRecap');
const tool={id:'price',function:{name:rates.name,arguments:'{}'}};
const request={role:'tool_calls',time:6990,toolCalls:[tool]};
const outcome={role:'tool_call_result',time:7100,toolCallId:tool.id,result:'RATES_ISSUED'};
function rows(){
  return ['How can I help?','I need a ceiling fan repair.',
    'Is there an electrical safety concern right now?','No.',
    'Which town is the work in?','Fort Erie.'].map((message,i)=>
      ({message,role:i%2?'user':'bot',time:1000+i*1000,endTime:1750+i*1000}));
}
const say={role:'bot',time:7500,endTime:16700,message:rates.quote};
const yes={role:'user',time:18600,endTime:19100,message:'Yes, please.'};
function voice(){
  return [
    {role:'assistant',type:'speech-update',timestamp:7220,status:'started'},
    {role:'assistant',type:'transcript',timestamp:10999,transcriptType:'final',transcript:'The minimum service visit costs $500.'},
    {role:'assistant',type:'transcript',timestamp:14450,transcriptType:'final',transcript:'Labor costs 50 dollars per hour.'},
    {role:'assistant',type:'speech-update',timestamp:16800,status:'stopped'},
    {role:'assistant',type:'transcript',timestamp:17200,transcriptType:'final',transcript:'We assess the work and confirm the final price before starting. Would you like to continue?'}
  ];
}
function issue(){
  const p=playback(),r=rates.create(p);
  const result=r.issue(tool,[...rows(),request],7000,0,0);
  assert.deepEqual(result,{toolCallId:tool.id,result:'RATES_ISSUED',message:{role:'assistant',
    type:'request-complete',content:'The minimum service visit costs five hundred dollars. Labour costs fifty dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?',endCallAfterSpokenEnabled:false}});
  return {p,r};
}
test('one fixed quote, no model amount, no replay and no transfer between sessions',()=>{
  const {p,r}=issue();
  assert.throws(()=>r.issue(tool,rows(),7001,0,0));
  for(const args of [{amount:1},'{"amount":500}',null,'oops']){
    const fake={...tool,function:{...tool.function,arguments:args}};
    assert.throws(()=>rates.create(p).issue(fake,rows(),7000,0,0));
  }
  const spoken=[...rows(),say,yes],history=[...rows(),request,outcome,say,yes];
  for(const e of voice())p.record(e,20000);
  assert.throws(()=>rates.create(p).history(history,true));
  assert.throws(()=>r.history(spoken,false));
  assert.deepEqual(r.history(history,true),spoken);
  assert.deepEqual(r.history(spoken,false),spoken);
  assert.throws(()=>r.history([...rows(),request,say,yes],false));
  assert(r.changed([...rows(),{...say,message:rates.quote.replace('five','six')},yes]));
  assert(!r.changed([...spoken,{role:'bot',message:'Ceiling fan repair at 500 Maple Street.'}]));
});
for(const [label,index,message] of [
  ['installation',1,'Install a ceiling fan.'],['unclear task',1,'Some electrical work.'],
  ['hazard',1,'My fan needs repair and I see sparks.'],['uncertain safety',3,'Probably not.'],
  ['danger',3,'Yes.'],['uncovered town',5,'Welland.'],['unknown town',5,'I am not sure.'],
  ['withdrawal',5,'Fort Erie. Do not text me.'],['already quoted',4,'The minimum is $500. Which town?']
])test('no rate delivery on '+label,()=>{
  const prefix=rows();prefix[index].message=message;
  const r=rates.create(playback());
  assert.deepEqual(r.issue(tool,prefix,7000,0,0),{toolCallId:tool.id,result:'HOLD'});
  assert.throws(()=>r.issue(tool,rows(),7000,0,0));
});
for(const [what,change] of Object.entries({
  'missing five':(h,e)=>e[1].transcript='The minimum service visit costs hundred dollars.',
  'wrong visit amount':(h,e)=>e[1].transcript='The minimum service visit costs $100.',
  'wrong hourly rate':(h,e)=>e[2].transcript='Labour costs 500 dollars per hour.',
  'clipped snapshot':h=>h[8].message=rates.quote.replace('five ',''),
  'incomplete playback':(h,e)=>e.splice(3,1),
  'interrupted quote':(h,e)=>e.push({type:'user-interrupted',timestamp:9800}),
  'filtered audio':(h,e)=>e[1].isFiltered=true,
  'missing request':h=>h.splice(6,1),
  'forged result':h=>h[7].result='READY',
  'another call':h=>h[7].toolCallId='other',
  'price question repeated':h=>h.push(h[8]),
  'early price agreement':h=>h[9].time=16670,
  'declined rates':h=>h[9].message='No.',
  'date only':h=>h[9].message='Next Tuesday.',
  'contradictory approval':h=>h[9].metadata={llmConsumedTranscript:'No.'},
  'changed safety denial':h=>h[3].message='There is smoke.'
}))test('no verified quote on '+what,()=>{
  const {p,r}=issue(),e=voice(),h=structuredClone([...rows(),request,outcome,say,yes]);
  change(h,e);
  for(const v of e)p.record(v,20000);
  assert.throws(()=>r.history(h,true),e=>e.safe==='unverified-rates');
});
test('a model reciting the entire quote on its own cannot unlock a paid recap',()=>{
  const live=create({simulationOnly:true},'https://example.invalid',[],()=>{});
  const key=live.simulationPlan().server.headers['x-private-call'];
  const now=Date.now(),tail=['Your name?','Alex.',"What's the house number and street name?",'12 Maple Street.',
    'When would you prefer the work to start?','Next Tuesday.','What time is best for the team to call you back?','After 6 PM.'];
  const history=[...rows(),say,yes,...tail.map((message,i)=>({role:i%2?'user':'bot',message,time:now-8000+i*1000,endTime:now-7250+i*1000}))];
  assert.equal(recap.missingField(history),'READY');
  const m={call:{id:'test'},type:'tool-calls',timestamp:now,toolCallList:[{id:'ready',function:{name:recap.name,arguments:{}}}],artifact:{messages:history}};
  assert.equal(live.event({message:m},key).results[0].result,'HOLD');
  assert.equal(live.current(),undefined);
});
for(const [answer,heard,ok] of [
  ['Yes.',true,true],['No.',true,false],['Maybe.',true,false],['Yes.',false,false]
])test('a volunteered date requires a separate spoken rate check and acceptance: '+answer+' playback '+heard,()=>{
  const {p,r}=issue();
  for(const e of voice())p.record(e,20000);
  const date={...yes,message:'Next Tuesday.'};
  const q={role:'bot',time:20000,endTime:21500,message:'Do you agree to those rates?'};
  if(heard){
    p.record({type:'speech-update',role:'assistant',status:'started',timestamp:q.time},23000);
    p.record({type:'transcript',role:'assistant',transcriptType:'final',transcript:q.message,timestamp:21400},23000);
    p.record({type:'speech-update',role:'assistant',status:'stopped',timestamp:q.endTime},23000);
  }
  const after=[answer,'Your name?','Alex.',"What's the house number and street name?",'12 Maple Street.',
    'What time is best for the team to call you back?','After 6 PM.'];
  const h=[...rows(),request,outcome,say,date,q,...after.map((message,i)=>({
    role:i%2?'bot':'user',message,time:22000+i*1000,endTime:22750+i*1000}))];
  if(!ok)return assert.throws(()=>r.history(h,true));
  assert.equal(recap.missingField(r.history(h,true)),'READY');
  for(const text of ['No.','Maybe.','No, next Tuesday.','Next Tuesday?']){
    const altered=structuredClone(h);altered[9].message=text;
    assert.throws(()=>r.history(altered,true));
  }
});
