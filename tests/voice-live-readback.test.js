'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture, installation} = require('./helpers/controlled-call-fixture');
const state = f => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
const run = (f,messages) => runtime.run({prisma:f.stub.db,authenticated:true,
  body:{call:f.call,messages},readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
async function ready(count=9) {
  const f=fixture();
  f.context.turnPolicy=2;
  const values=[...installation];
  values[2]='Test caller.';
  values[3]='1 23 Test Street.';
  for (const text of values.slice(0,count)) await f.input(text);
  return f;
}

// Time-compressed version of the two independent histories from call 340.
// The model has no timestamps. The broker has one exact speech event twice,
// one stop, a parallel transcript and one caller final. No audio is assumed.
async function readback(f, mode) {
  const {text,at} = state(f).pending;
  const t=at+30;
  const recorded=text.replace('Test caller','test collar').replace('Test Street','test treat');
  const question={role:'bot',message:recorded,time:t+12,endTime:t+120};
  const reply={role:'user',message:"Yes. That's right.",time:t+128,endTime:t+142};
  const live=[...f.rows,question];
  if (mode==='overlap' || mode==='separate' || mode==='refusal') live.push({role:'user',
    message:mode==='refusal'?'No.':'Yes.',time:t+124,endTime:t+(mode==='separate'?127:132)});
  live.push(reply);
  const model=[...f.rows,{...question,message:mode==='clipped'?recorded.replace(' Is that correct?',''):recorded},
    {...reply,message:mode==='overlap'?"Yes. Yes. That's right.":reply.message}].map(({role,message})=>({role,message}));
  const speech = async (status,ms)=>f.observe({type:'speech-update',role:'assistant',status,turn:13,timestamp:t+ms});
  await speech('started',0);
  for (const ms of [1,3]) await f.observe({type:'assistant.speechStarted',turn:13,timestamp:t+ms,
    text:mode==='changed'?text.replace('Welland','Toronto'):text});
  if (mode==='interruption') await f.observe({type:'user-interrupted',timestamp:t+80});
  if (mode==='other turn') await f.observe({type:'speech-update',role:'assistant',status:'started',turn:14,timestamp:t+70});
  if (mode!=='no stop') await speech('stopped',mode==='late stop'?130:115);
  if (mode==='no history') question.time=null;
  await f.observe({type:'conversation-update',timestamp:t+134,artifact:{messages:live}});
  await f.observe({type:'transcript',transcriptType:'final',role:'user',transcript:reply.message,timestamp:t+135});
  f.rows.push(...live.slice(f.rows.length));
  return run(f,model);
}

for (const mode of ['overlap','clipped','single']) for (const allow of [true,false])
  test('340 timed readback / '+mode+' / text approval '+allow,async()=>{
    const f=await ready();
    const result=await readback(f,mode);
    assert.equal(result.row.pending.field,'permission');
    assert.equal(result.row.audit.at(-1).decision.rule,'details_confirmed');
    assert.equal(result.row.audit.at(-1).decision.questionEvidence,'speech_turn');
    assert.equal(f.posts.length,0);
    await f.input(allow?'Yes, you may.':'No, do not text me.');
    assert.deepEqual(f.posts.map(p=>p.To).sort(),allow?[f.call.customer.number,f.context.owner].sort():[]);
  });

for (const mode of ['refusal','separate','changed','no stop','interruption','other turn','late stop','no history'])
  test('340 refuses incomplete or contradictory proof / '+mode,async()=>{
    const f=await ready();
    await assert.rejects(readback(f,mode),e=>['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(e.code));
    assert.equal(state(f).pending.field,'recap');
    assert.equal(state(f).confirmedDetails,undefined);
    assert.equal(f.posts.length,0);
  });

test('340 never use recap evidence to bypass a missing text question', async()=>{
  const f=await ready();
  await readback(f,'single');
  await assert.rejects(f.input('Yes.',{questionTransform:()=> 'Is that correct?'}),{code:'controlled_answer_question_mismatch'});
  assert.equal(f.posts.length,0);
});

test('340 independent timed name history survives differing speech and transcript clocks',async()=>{
  const f=await ready(2);
  const t=state(f).pending.at+10;
  const text=state(f).pending.text;
  await f.observe({type:'speech-update',role:'assistant',status:'started',turn:4,timestamp:t});
  await f.observe({type:'assistant.speechStarted',text,turn:4,timestamp:t+2});
  await f.observe({type:'speech-update',role:'assistant',status:'stopped',turn:4,timestamp:t+40});
  const messages=[...f.rows,{role:'bot',message:text,time:t+11,endTime:t+50},
    {role:'user',message:'Test caller.',time:t+60,endTime:t+71}];
  await f.observe({type:'conversation-update',timestamp:t+63,artifact:{messages}});
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'Test caller.',timestamp:t+65});
  const short=messages.map(({role,message})=>({role,message}));
  short.at(-2).message='The team offers a free installation quote.';
  const r=await run(f,short);
  assert.equal(r.row.fields.name,'Test caller');
  assert.equal(r.row.pending.field,'streetAddress');
});

for (const interrupted of [false,true]) test('340 split work after pause / interruption '+interrupted,async()=>{
  const f=await ready(0);
  await f.input('Not dispatch anyone.');
  const t=state(f).pending.at+10;
  await f.observe({type:'speech-update',role:'assistant',status:'stopped',turn:1,timestamp:t});
  const pieces=['For a test only with no dispatch,','I need a ceiling fan installed.'];
  for(const [i,transcript] of pieces.entries()){
    const start=t+1+i*10;
    for (const [offset,status] of [[0,'started'],[5,'stopped']])
      await f.observe({type:'speech-update',role:'user',turn:i+1,status,timestamp:start+offset});
    await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript,timestamp:start+6});
  }
  if(interrupted)await f.observe({type:'user-interrupted',timestamp:t+8});
  const messages=[...f.rows,{role:'bot',message:state(f).pending.text},{role:'user',message:pieces.join(' ')}];
  if(interrupted) await assert.rejects(run(f,messages),{code:'controlled_final_transcript_pending'});
  else assert.equal((await run(f,messages)).row.pending.field,'safetyConcern');
  assert.equal(f.posts.length,0);
});

test('340 timing phrase with a question mark is different from a request for help',async()=>{
  const f=await ready(7);
  const prompt=await f.input('Can you call after lunch?');
  assert.equal(prompt.row.pending.field,'bestCallbackTime');
  const done=await f.input('After lunch?');
  assert.equal(done.row.fields.bestCallbackTime,'After lunch');
  assert.equal(done.row.pending.field,'additions');
});
