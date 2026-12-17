'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {caller} = require('./helpers/voice-qa-caller');
const runtime = require('../server/controlledCallRuntime');

const {beforeTurn,exchange} = require('./helpers/voice-turn-exchange');

const scenarios=[
  ['clear consent',true],['recorded timing offset',true],['offset plus growing text',true],
  ['offset plus progressive word counts',true],['incomplete last segment',false],
  ['untimed refusal',false],['timed refusal',false],['untimed correction',false],
  ['new caller speech',false],['caller overlaps question',false],['wrong assistant turn',false],
  ['provider reports interruption',false],['no caller timing',false],
  ['no assistant stop',false],['earlier conflicting final',false]
];
for(const [name,allow] of scenarios) test(name,async t=>{
  const f=caller(t);
  await f.interview(0,8);
  await beforeTurn(f,'No.');
  const {body}=await exchange(f,{timed:name!=='no caller timing',mutate(events,at){
    if(name==='offset plus growing text')events[1].text=events[1].text.split(' ').slice(0,5).join(' ');
    if(name==='offset plus progressive word counts'){
      const n=events[1].text.split(/\s+/).length;
      events[1].timing={type:'word-progress',wordsSpoken:5,totalWords:n};
      events[2].timing={type:'word-progress',wordsSpoken:n,totalWords:n};
    }
    if(name==='incomplete last segment')events[2].timing={type:'word-progress',wordsSpoken:5,totalWords:37};
    if(name==='provider reports interruption')events.push({type:'user-interrupted',timestamp:at+12000});
    if(name==='new caller speech')events.push({type:'speech-update',role:'user',status:'started',turn:25,timestamp:at+18900});
    if(name==='caller overlaps question')events.push({type:'speech-update',role:'user',status:'started',turn:22,timestamp:at+12000},{type:'speech-update',role:'user',status:'stopped',turn:22,timestamp:at+17700});
    if(name==='wrong assistant turn')events[0].turn=15;
    if(name==='no assistant stop')events.splice(3,1);
    if(name==='earlier conflicting final')events.push({type:'transcript',role:'user',transcriptType:'final',transcript:'No.',timestamp:at+15500});
    events.sort((a,b)=>a.timestamp-b.timestamp);
  }});
  if (!name.includes('offset') && name!=='no caller timing')body.messages.at(-2).time=f.saved().pending.at+459;
  f.pause(1600);
  if(name.includes('refusal')||name.includes('correction')){
    const latest={role:'user',message:name.includes('correction')?'Actually, change the city.':'No. Do not text me.'};
    if(name==='timed refusal'){latest.time=Date.now()-100;latest.endTime=Date.now();}
    await f.observe({type:'conversation-update',messages:[...body.messages,latest]});
  }
  const result=await f.run(body);
  if (name.includes('refusal')) {
    assert.equal(result.reason, 'text_permission_declined');
    assert.equal(result.endCall, true);
  }
  if(allow)f.assertSubmitted('Welland');
  else assert.equal(f.posts.length,0);
});

test('a clean caller turn after an interrupted safety question gets a fresh chance',async t=>{
  const f=caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const first=await exchange(f,{safety:true,mutate:(e,at)=>e.push({type:'user-interrupted',timestamp:at+11900})});
  const retry=await f.blocked(first.body,'controlled_answer_question_mismatch');
  const start=Date.now()+100;
  const events=[
    {type:'speech-update',role:'assistant',status:'started',turn:19,timestamp:start},
    {type:'assistant.speechStarted',turn:19,text:retry,timestamp:start+50},
    {type:'speech-update',role:'assistant',status:'stopped',turn:19,timestamp:start+3400},
    {type:'speech-update',role:'user',status:'started',turn:20,timestamp:start+4000},
    {type:'speech-update',role:'user',status:'stopped',turn:20,timestamp:start+4700},
    {type:'transcript',role:'user',transcriptType:'final',transcript:'No.',timestamp:start+4800}
  ];
  f.pause(5000);
  for(const e of events)await f.observe(e);
  const messages=[...first.body.messages,{role:'bot',message:retry.split(' ').slice(0,4).join(' ')},{role:'user',message:'No.'}];
  await f.run({call:f.call,messages});
  assert.equal(f.saved().pending.field,'name');
  assert.equal(f.saved().fields.safetyConcern,'none');
});

test('repeated missing finals lead to a bounded recovery or an exit',async t=>{
  const f=caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const retry = await f.blocked(await f.prepare('No.', {observed:false}), 'controlled_final_transcript_pending');
  const result = await f.reply('No.', {observed:false, questionTransform:()=>retry, speechTransform:()=>retry});
  assert.equal(result.row.pending.field, 'recoveryChoice');
  assert.equal(result.row.fields.safetyConcern, undefined);
  assert.equal(f.posts.length, 0);
});

for (const delay of [60,420]) test('live timing arrives after '+delay+'ms during a 1.2 second budget',async t=>{
  const f=caller(t);
  await f.interview(0,8);
  await beforeTurn(f,'No.');
  const {body,withTimes}=await exchange(f);
  const arrival=new Promise(resolve=>setTimeout(resolve,delay)).then(()=>f.observe({type:'conversation-update',messages:withTimes}));
  await runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,env:f.env,send:f.sender,waitMs:1200});
  await arrival;
  f.assertSubmitted('Welland');
});

test('conflicting safety finals cannot silently become a no-danger answer',async t=>{
  const f=caller(t);
  await beforeTurn(f,'I need a ceiling fan installed.');
  const {body}=await exchange(f,{safety:true,mutate(events,at){
    events.at(-2).timestamp=at+20100;events.at(-1).timestamp=at+20200;
    events.splice(-1,0,{type:'transcript',role:'user',transcriptType:'final',transcript:'I see smoke.',timestamp:at+17700});
  }});
  body.messages.at(-2).message=f.saved().pending.text;
  const result=await f.run(body);
  assert.equal(result.reason,'safety_stop');
  assert.equal(result.endCall,true);
  assert.equal(f.saved().fields.safetyConcern,'reported_hazard');
  assert.equal(f.posts.length,0);
});
