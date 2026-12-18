'use strict';
// Synthetic reconstruction of call 354. The model combines adjacent speech
// from one speaker. The independent event history retains the original rows.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {fixture,installation} = require('./helpers/controlled-call-fixture');
const state = f => f.stub.rows.get(runtime.keyFor(f.call.id))?.data;
const run = (f,messages) => runtime.run({prisma:f.stub.db,authenticated:true,
  body:{call:f.call,messages},readContext:f.readContext,env:f.env,send:f.sender,waitMs:0});
function model(rows) {
  const messages=[];
  for (const {role,message} of rows) {
    if (messages.at(-1)?.role===role) messages.at(-1).message+=' '+message;
    else messages.push({role,message});
  }
  return messages;
}
async function ready(count=0) {
  const f=fixture();
  f.context.turnPolicy=2;
  for (const text of installation.slice(0,count)) await f.input(text);
  return f;
}
const speech=(role,status,turn,timestamp)=>({type:'speech-update',role,status,turn,timestamp});
const final=(transcript,timestamp)=>({type:'transcript',role:'user',transcriptType:'final',transcript,timestamp});
const update=(f,timestamp)=>f.observe({type:'conversation-update',artifact:{messages:structuredClone(f.rows)},timestamp});

async function opening(f,mode) {
  const t=Date.now()-21114;
  const first='Hello. This is a private phone test for the owner with no dispatch.';
  const second='Requested, and I need a ceiling fan installed.';
  const part=mode==='objection'?'Do not send texts.':'Hello?';
  f.rows.push({role:'bot',message:'How can we help you?',time:t+1292,endTime:t+11632},
    {role:'user',message:part,time:t+12352,endTime:t+12672},
    {role:'user',message:first+' '+second,time:t+12412,endTime:t+20422});
  const input=model(f.rows);
  if (mode==='changed') input[1].message+=' And a panel.';
  if (mode==='missing greeting') f.rows.splice(1,1);
  if (mode==='late aside' || mode==='nested aside') f.rows.push({role:'bot',message:'Unrelated audio?',
    time:t+18292,endTime:t+(mode==='late aside'?20500:19412)});
  const events=[speech('assistant','stopped',0,t+10858),speech('user','started',0,t+11735),
    speech('user','stopped',0,t+13174),speech('user','started',1,t+13855),
    speech('user','stopped',1,t+15895),final(first,t+15751),speech('user','started',2,t+16295),
    speech('user','stopped',2,t+20015),final(second,t+20109)];
  if (mode==='interruption') events.push({type:'user-interrupted',timestamp:t+17000});
  if (mode==='extra final') events.push(final('No.',t+12672));
  if (mode==='missing stop') events.splice(2,1);
  if (mode==='actual speech') events.push(speech('assistant','started',1,t+18292));
  for (const e of events) await f.observe(e);
  if(mode!=='no history') await update(f,t+20106);
  return run(f,input);
}

async function exchange(f,answer,mode='',prefix='') {
  const text=state(f).pending.text;
  const t=Math.max(state(f).pending.at,f.rows.at(-1)?.endTime||0,Date.now())+10;
  const q={role:'bot',message:prefix+text,time:t+20,endTime:t+120};
  const a={role:'user',message:answer,time:t+180,endTime:t+230};
  const events=[speech('assistant','started',12,t+10),
    {type:'assistant.speechStarted',turn:12,text:mode==='wrong prompt'?'Can we call back?':text,timestamp:t+12},
    speech('assistant','stopped',12,t+110),speech('user','started',9,t+150),
    speech('user','stopped',9,t+165),final(answer,t+(prefix?173:231))];
  if(mode==='missing stop') events.splice(2,1);
  if(mode==='missing caller') events.splice(3,2);
  if(mode==='early final') events.at(-1).timestamp=t+164;
  if(mode==='old question') q.time=state(f).pending.at-101;
  if(mode==='partial') events[1].timing={type:'word-progress',wordsSpoken:1,totalWords:7};
  if(mode==='overlap') events[3].timestamp=t+80;
  if(mode==='interrupted') events.push({type:'user-interrupted',timestamp:t+60});
  if(mode==='conflict') events.push(final('Yes.',t+160));
  if(mode==='misheard name') q.message=text.replace('Synthetic Caller','Synthetic Collar');
  for(const e of events) await f.observe(e);
  f.rows.push(q,a);
  await update(f,t+(prefix?174:232));
  const rows=model(f.rows);
  if(mode==='combined') {
    rows.splice(-2);
    rows.at(-1).message+=' '+answer;
  }
  if(mode==='changed prefix') rows[0].message='Different request.';
  if(mode==='wrong answer') rows.at(-1).message='Yes.';
  if(mode==='different speaker') rows[0].role='bot';
  if(mode==='timestamp') rows[0].time=0;
  return run(f,rows);
}

const thanks='Okay. Thank you. Thank you. ';
test('354 grouped turns through job, safety, address and city, correction, spelling and refusal',async()=>{
  const f=await ready();
  const job=await opening(f);
  assert.equal(job.row.pending.field,'safetyConcern');
  assert.equal(job.row.fields.requestType,'installation');
  assert.doesNotMatch(job.text,/what work|missed part/i);
  const safe=await exchange(f,'No.','',thanks);
  assert.equal(safe.row.fields.safetyConcern,'none');
  assert.equal(safe.row.audit.at(-1).decision.questionEvidence,'speech_turn');
  for (const value of installation.slice(2,4)) await f.input(value);
  const city=await exchange(f,'The city is Welland.','combined');
  assert.equal(city.row.fields.city,'Welland');
  assert.equal(city.row.pending.field,'callbackNumber');
  for (const value of installation.slice(5)) await f.input(value);
  await f.input('Actually, city is Thorold.');
  const short=await exchange(f,'The spelling is t h o r o l d.','misheard name');
  assert.equal(short.row.fields.city,'Thorold');
  assert.equal(short.row.audit.at(-1).decision.rule,'city_spelling_matched');
  assert.doesNotMatch(short.text,/installation|street/i);
  assert.equal((await exchange(f,'Yes.')).row.pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});

test('354 connection check has no duplicate job question',async()=>{
  const f=await ready();
  await assert.rejects(f.input('Hello?',{observed:false}),e=>
    runtime.rejectionEvidence(e).rejection.recoveryText==="I'm here. Go ahead.");
  assert.equal(state(f),undefined);
});
test('354 opening tolerates a transcript-only aside inside the same caller speech',async()=>{
  const f=await ready();
  assert.equal((await opening(f,'nested aside')).row.pending.field,'safetyConcern');
});
for (const mode of ['changed','missing greeting','no history','missing stop','extra final','interruption',
  'actual speech','late aside','objection']) test('354 opening protected / '+mode,async()=>{
  const f=await ready();
  await assert.rejects(opening(f,mode),{code:'controlled_final_transcript_pending'});
  assert.equal(state(f),undefined);
  assert.equal(f.posts.length,0);
});

for (const mode of ['missing stop','missing caller','early final','old question','partial','wrong prompt','interrupted','conflict','overlap',
  'changed prefix','wrong answer','different speaker','timestamp','different question']) test('354 safety protected / '+mode,async()=>{
  const f=await ready(1);
  await assert.rejects(exchange(f,'No.',mode,mode==='different question'?'Can we call you? ':thanks),
    e=>['controlled_final_transcript_pending','controlled_answer_question_mismatch'].includes(e.code));
  assert.equal(state(f).fields.safetyConcern,undefined);
  assert.equal(f.posts.length,0);
});
test('354 hazard preempts acknowledgement recovery',async()=>{
  const f=await ready(1);
  assert.equal((await exchange(f,'No, but there are sparks.','',thanks)).reason,'safety_stop');
  assert.equal(f.posts.length,0);
});
for (const count of [5,10]) test('354 courtesy prefix cannot confirm a callback or approve texts / '+count,async()=>{
  const f=await ready(Math.min(count,9));
  if(count===10) await f.input('Yes.');
  await assert.rejects(exchange(f,'Yes.','',thanks),{code:'controlled_answer_question_mismatch'});
  assert.equal(f.posts.length,0);
});

for (const [count,field] of [[2,'name'],[3,'streetAddress'],[4,'city'],[6,'preferredStartDate'],[7,'bestCallbackTime']]) {
  test('354 independently verified prompt after courtesy words / '+field,async()=>{
    const f=await ready(count);
    const result=await exchange(f,installation[count],'',thanks);
    assert.ok(result.row.fields[field]);
    assert.notEqual(result.row.pending.field,field);
    assert.equal(result.row.audit.at(-1).decision.questionEvidence,'speech_turn');
    assert.equal(f.posts.length,0);
  });
}

test('354 separate text permission still requires complete playback after grouped history',async()=>{
  const f=await ready();
  await opening(f);
  for (const input of installation.slice(1)) await f.input(input);
  await exchange(f,'Yes.');
  assert.equal(state(f).pending.field,'permission');
  const result=await exchange(f,'Yes.','missing stop');
  assert.notEqual(result.row.audit.at(-1).decision.rule,'fresh_permission');
  assert.equal(f.posts.length,0);
});

// Call 355 had two final transcripts and two timed caller rows, but only
// the first speech interval. A partial request arrived before the second final.
async function splitJob(f, mode='') {
  const t=Date.now()-16000;
  const first=mode==='other job'?'I need a repair.':mode==='cancel'?'Cancel.':
    mode==='objection'?'No texts.':mode==='danger'?'There are sparks.':'No dispatch.';
  const second=mode==='negated'?"I don't need a ceiling fan installed.":mode==='ambiguous'?'Maybe install a ceiling fan.':'Requested, and I need a ceiling fan installed.';
  f.rows.push({role:'bot',message:'How can we help you today?',time:t+1348,endTime:t+11398},
    {role:'user',message:first,time:t+11608,endTime:t+12328});
  for (const e of [speech('assistant','started',0,t),speech('assistant','stopped',0,t+10416),
    speech('user','started',0,t+10736),speech('user','stopped',0,t+11615),final(first,t+12500)]) await f.observe(e);
  await update(f,t+12499);
  if(mode==='partial') {
    await assert.rejects(run(f,[f.rows[0],{role:'user',message:'No dispatch. Requested.'}]),
      {code:'controlled_final_transcript_pending'});
    assert.equal(state(f),undefined);
  }
  f.rows.push({role:'user',message:second,time:t+12678,endTime:t+16358});
  const input=model(f.rows);
  if(mode==='changed') f.rows[2].message='Different job.';
  if(mode==='timing') input[1].time=t;
  if(mode==='overlap') f.rows[2].time=t+12100;
  if(mode==='late') f.rows[2].endTime=t+14600;
  if(mode==='gap') f.rows[2].time=t+14500;
  if(mode==='no timing') delete f.rows[2].time;
  if(mode==='prompt') f.rows[0].message='Can we send a text?';
  if(mode==='interrupted') await f.observe({type:'user-interrupted',timestamp:t+13000});
  if(mode==='speech') await f.observe(speech('assistant','started',1,t+13000));
  if(mode==='extra final') await f.observe(final('No.',t+13000));
  if(mode!=='missing history') await update(f,t+15887);
  await f.observe(final(second,t+15890));
  return run(f,input);
}

for(const mode of ['partial','complete']) test('355 verifies split job / '+mode,async()=>{
  const f=await ready();
  const result=await splitJob(f,mode);
  assert.equal(result.row.pending.field,'safetyConcern');
  assert.equal(result.row.fields.requestType,'installation');
  assert.equal(result.row.fields.safetyConcern,undefined);
  assert.equal(result.row.fields.jobDetails,'No dispatch. Requested, and I need a ceiling fan installed.');
  assert.doesNotMatch(result.text,/what work|missed part/i);
  assert.equal((await f.input('No.')).row.fields.safetyConcern,'none');
  for(const text of installation.slice(2)) await f.input(text);
  assert.equal((await f.input('Yes.')).row.pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});
for(const mode of ['other job','ambiguous','negated','cancel','objection','changed','timing','overlap','late','gap',
  'no timing','prompt','interrupted','speech','extra final','missing history']) test('355 rejects split job / '+mode,async()=>{
  const f=await ready();
  await assert.rejects(splitJob(f,mode),{code:'controlled_final_transcript_pending'});
  assert.equal(state(f),undefined);
  assert.equal(f.posts.length,0);
});
test('355 split job cannot overrule a danger report',async()=>{
  const f=await ready();
  assert.equal((await splitJob(f,'danger')).reason,'safety_stop');
  assert.equal(f.posts.length,0);
});
