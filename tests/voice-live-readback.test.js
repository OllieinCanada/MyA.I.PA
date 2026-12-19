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
  const recorded=text.replace('Test caller','test collar').replace('Test Street','test treat')
    .replace('Callback,', mode==='clock offset' ? 'Call back' : 'Callback,');
  const question={role:'bot',message:recorded,time:t+12,endTime:t+120};
  const reply={role:'user',message:"Yes. That's right.",time:t+128,endTime:t+142};
  if (mode==='clock offset' || mode==='outside window') {
    reply.time=t+135+(mode==='clock offset'?39:251);
    reply.endTime=reply.time+240;
  }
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

for (const mode of ['overlap','clipped','single','clock offset']) for (const allow of [true,false])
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

for (const mode of ['outside window','refusal','separate','changed','no stop','interruption','other turn','late stop','no history'])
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

// In calls 341 and 342 the model lost the question between the street and
// city. The timed history still contained both turns. Caller speech stopped
// just after the final transcript was published.
for (const mode of ['city','retry','later stop','different answer','changed prefix','interrupted','missing stop','foreign turn','too late']) {
  test('341 merged address and city / '+mode,async()=>{
    const f=await ready(4);
    if(mode==='retry'){
      const first=await f.prepare('Welland.');
      first.messages.at(-1).message='Unclear.';
      await assert.rejects(run(f,first.messages),{code:'controlled_final_transcript_pending'});
    }
    const t=Math.max(state(f).pending.at,f.rows.at(-1).endTime,Date.now())+20;
    async function boundary(role,status,turn,ms){
      await f.observe({type:'speech-update',role,status,turn,timestamp:t+ms});
    }
    const q=state(f).pending.text;
    const city=mode==='city'?'The city is Welland.':'Welland.';
    const live=[...f.rows,{role:'bot',message:q,time:t+90,endTime:t+280},
      {role:'user',message:city,time:t+440,endTime:t+660}];
    const short=f.rows.map(({role,message})=>({role,message}));
    if(mode==='changed prefix')short[0].message='Unrelated call';
    short.at(-1).message+=' '+(mode==='different answer'?'Toronto.':city);
    await boundary('assistant','started',6,0);
    await f.observe({type:'assistant.speechStarted',text:q,turn:6,timestamp:t+1});
    if(mode!=='missing stop')await boundary('assistant','stopped',mode==='foreign turn'?2:6,220);
    await boundary('user','started',4,330);
    if(mode==='interrupted')await f.observe({type:'user-interrupted',timestamp:t+335});
    await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:city,timestamp:t+500});
    await boundary('user','stopped',4,mode==='too late'?751:mode==='later stop'?582:499);
    await f.observe({type:'conversation-update',timestamp:t+610,artifact:{messages:live}});
    if (['city','retry','later stop'].includes(mode)) {
      const result=await run(f,short);
      assert.equal(result.row.fields.city,'Welland');
      assert.equal(result.row.pending.field,'callbackNumber');
      assert.equal((await run(f,live)).duplicate,true);
    } else {
      await assert.rejects(run(f,short),{code:'controlled_final_transcript_pending'});
      assert.equal(state(f).fields.city,undefined);
    }
    assert.equal(f.posts.length,0);
  });
}

test('342 timing allowance for the recap cannot approve an early final for SMS',async()=>{
  const f=await ready(9);
  await readback(f,'clock offset');
  const body=await f.prepare('Yes.',{observed:false});
  const reply=body.messages.at(-1);
  reply.time+=40;reply.endTime+=40;
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'Yes.',timestamp:reply.time-39});
  await f.observe({type:'conversation-update',timestamp:reply.time,artifact:{messages:body.messages}});
  await assert.rejects(run(f,body.messages),{code:'controlled_final_transcript_pending'});
  assert.equal(f.posts.length,0);
});

for(const city of ['The city is Welland?', 'My town is Thorold?', 'Is that Welland?', 'The city is Welland or Toronto?', 'The city is maybe Welland?'])
  test('343 city punctuation / '+city, async()=>{
    const f=await ready(4);
    const answer=await f.input(city);
    const expected=({'The city is Welland?':'Welland','My town is Thorold?':'Thorold'})[city];
    assert.equal(answer.row.fields.city,expected);
    assert.equal(answer.row.pending.field,expected?'callbackNumber':'city');
    assert.equal(f.posts.length,0);
  });

test('343 city label folded into the earlier address still needs a separate readback', async()=>{
  const f=await ready(4);
  const body=await f.prepare('The city is Welland?');
  const short=body.messages.slice(0,-2).map(({role,message})=>({role,message}));
  short.at(-1).message+=' The city is Welland?';
  const result=await run(f,short);
  assert.equal(result.row.fields.city,'Welland');
  assert.equal(result.row.pending.field,'callbackNumber');
  for (const text of installation.slice(5))await f.input(text);
  assert.equal(state(f).pending.field,'recap');
  assert.match(state(f).pending.text,/in Welland/);
  assert.equal(f.posts.length,0);
});

async function permission(){
  const f=await ready();
  await f.input('Yes.');
  assert.equal(state(f).pending.field,'permission');
  return f;
}
for(const words of ['No.','No thanks.','Do not text me.','Nope.'])test('344 refusal after a clipped question / '+words,async()=>{
  const f=await permission();
  const body=await f.prepare(words,{questionTransform:()=> 'May I text the business these'});
  const result=await run(f,body.messages);
  assert.equal(result.reason,'text_permission_declined');
  assert.equal(result.endCall,true);
  assert.equal((await f.input('Yes.')).duplicate,true);
  assert.equal(f.posts.length,0);
});

for(const mode of ['complete','interrupted','wrong prefix','different question','different answer','veto','missing speech','wrong clock'])
  test('344 independent text question / '+mode,async()=>{
    const f=await permission();
    const body=await f.prepare('Yes, you may.',{interrupted:mode==='interrupted',
      questionTransform:q=>mode==='different question'?'May I text the business?':q,
      speechTransform:q=>mode==='missing speech'?'May I text':q});
    const short=structuredClone(body.messages);
    short.at(-2).message=mode==='wrong prefix'?'Can the team call you?':'May I text the business these';
    if(mode==='different answer')short.at(-1).message='Yes.';
    if(mode==='wrong clock')short.at(-2).time-=1000;
    if(mode==='veto')await f.observe({type:'transcript',transcriptType:'final',role:'user',transcript:'No.',
      timestamp:body.messages.at(-1).endTime+1});
    if(mode==='complete'){
      const result=await run(f,short);
      assert.equal(result.reason,'fresh_permission');
      assert.equal((await run(f,body.messages)).duplicate,true);
      assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.call.customer.number].sort());
    }else{
      if(mode==='veto')assert.equal((await run(f,short)).reason,'text_permission_declined');
      else await assert.rejects(run(f,short),e=>['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(e.code));
      assert.equal(f.posts.length,0);
    }
  });

// The recap transcript can mishear the city even when the speech event
// contains the saved spelling. A spelling is not a yes to either question.
async function cityRecap() {
  const f = await ready();
  await f.input('Actually, the city is Thorold.');
  assert.equal(state(f).pending.field,'recap');
  return f;
}
async function spellingTurn(f, reply='The spelling is t h o r o l d.', mode='reported') {
  const body=await f.prepare(reply,{
    interrupted:mode==='interrupted',
    questionTransform:q=>mode==='exact'?q:q.replace('Thorold','Thirold').replace('Callback,','Call back'),
    speechTransform:q=>mode==='changed'?q.replace('Thorold','Toronto'):q
  });
  const q=body.messages.at(-2);
  if (!['exact','missing start'].includes(mode))
    await f.observe({type:'speech-update',role:'assistant',status:'started',turn:f.rows.length-1,timestamp:q.time-1});
  if (mode==='other answer') await f.observe({type:'transcript',role:'user',transcriptType:'final',
    transcript:'No.',timestamp:q.endTime});
  const model=body.messages.map(({role,message})=>({role,message}));
  if (mode==='stale') model[0].message='Other work.';
  return model;
}

for (const allow of [true,false]) test('350 spelling shortens the recap, separate text approval '+allow,async()=>{
  const f=await cityRecap();
  const before=structuredClone(state(f).fields);
  const model=await spellingTurn(f);
  const result=await run(f,model);
  assert.equal(result.text,'Thanks, the city spelling matches. Are all the details correct?');
  assert.equal(result.row.pending.field,'recap');
  assert.deepEqual(result.row.fields,before);
  assert.equal(result.row.confirmedDetails,undefined);
  assert.equal(result.row.audit.at(-1).decision.rule,'city_spelling_matched');
  assert.equal((await run(f,model)).duplicate,true);
  assert.equal((await f.input('Yes.')).row.pending.field,'permission');
  assert.equal(f.posts.length,0);
  const end=await f.input(allow?'Yes, you may.':'No.');
  if (!allow) assert.equal(end.reason,'text_permission_declined');
  assert.deepEqual(f.posts.map(p=>p.To).sort(),allow?[f.call.customer.number,f.context.owner].sort():[]);
});

test('350 exact recap without a start marker still allows a correction',async()=>{
  const f=await cityRecap();
  await run(f,await spellingTurn(f,'T-H-O-R-O-L-D.','exact'));
  assert.equal(state(f).audit.at(-1).decision.rule,'city_spelling_matched');
  assert.equal((await f.input('No.')).row.pending.edit,true);
  const edit=await f.input('Actually, the city is Welland.');
  assert.match(edit.text,/^For .*Welland.*Is that correct\?$/);
  assert.equal(edit.row.confirmedDetails,undefined);
  assert.equal(f.posts.length,0);
});

test('350 changed facts invalidate the short question',async()=>{
  const f=await cityRecap();
  await run(f,await spellingTurn(f,"It's spelled T H O R O L D."));
  assert.equal(state(f).audit.at(-1).decision.rule,'city_spelling_matched');
  state(f).fields.bestCallbackTime='Monday';
  const result=await f.input('Yes.');
  assert.match(result.text,/^For .*Monday.*Is that correct\?$/);
  assert.equal(result.row.confirmedDetails,undefined);
  assert.equal(f.posts.length,0);
});

for (const [mode,reply] of [
  ['different spelling','The spelling is T H O R A L D.'],['partial','T H O R.'],
  ['mixed','T H O R O L D. Yes.'],['interrupted'],['missing start'],['changed'],['stale'],['other answer']
]) test('350 no shortcut / '+mode,async()=>{
  const f=await cityRecap();
  const model=await spellingTurn(f,reply,mode);
  await assert.rejects(run(f,model),e=>['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(e.code));
  assert.equal(state(f).fields.city,'Thorold');
  assert.match(state(f).pending.text,/^For /);
  assert.equal(state(f).confirmedDetails,undefined);
  assert.equal(f.posts.length,0);
});

test('350 spelling also matches a city saved on the first try, never grants text consent',async()=>{
  const f=await ready();
  const result=await f.input('The city is spelled w e l l a n d.');
  assert.equal(result.row.audit.at(-1).decision.rule,'city_spelling_matched');
  assert.equal(result.row.fields.city,'Welland');
  assert.equal((await f.input('Yes.')).row.pending.field,'permission');
  const repeated=await f.input('The spelling is W-E-L-L-A-N-D.');
  assert.notEqual(repeated.row.audit.at(-1).decision.rule,'city_spelling_matched');
  assert.equal(repeated.shouldSend,false);
  assert.equal(f.posts.length,0);
});

test('350 a direct refusal after spelling still stops immediately',async()=>{
  const f=await cityRecap();
  await run(f,await spellingTurn(f));
  const end=await f.input('No, do not text me.');
  assert.equal(end.reason,'text_permission_declined');
  assert.equal(end.row.confirmedDetails,undefined);
  assert.equal(f.posts.length,0);
});

// Call 353: two distinct speech turns, one untimed model answer. The first
// final arrived during the next turn and the second led its stop by 533 ms.
async function splitOpening(f, {lead=533, first='Hello. This is a private phone test.',
  second='For the owner with no dispatch requested, and I need a ceiling fan installed.',
  change=()=>{}, model}={}) {
  const t=Date.now()-9200;
  const speech=(role,status,turn,ms)=>({type:'speech-update',role,status,turn,timestamp:t+ms});
  const final=(transcript,ms)=>({type:'transcript',role:'user',transcriptType:'final',transcript,timestamp:t+ms});
  const events=[speech('assistant','stopped',0,0),speech('user','started',0,2009),
    speech('user','stopped',0,3850),speech('user','started',1,4090),
    final(first,4276),final(second,9177-lead),speech('user','stopped',1,9177)];
  change(events,t);
  for(const event of events) await f.observe(event);
  f.rows.push({role:'bot',message:'How can we help you today?',time:t-1000,endTime:t},
    {role:'user',message:model ?? first+' '+second,time:t+2797,endTime:t+9537});
  await f.observe({type:'conversation-update',timestamp:t+8641,artifact:{messages:f.rows}});
  return f.rows.map(({role,message})=>({role,message}));
}

test('353 split opening advances directly to safety, then spelling and text refusal stay separate',async()=>{
  const f=await ready(0);
  const input=await splitOpening(f);
  const start=await run(f,input);
  assert.equal(start.row.pending.field,'safetyConcern');
  assert.equal(start.row.fields.requestType,'installation');
  assert.equal(start.row.fields.jobDetails,input[1].message);
  assert.equal(start.row.fields.safetyConcern,undefined);
  assert.equal(start.row.audit[0].decision.rule,'work_intent_identified');
  assert.doesNotMatch(start.text,/missed part|what work/i);
  assert.equal((await run(f,input)).duplicate,true);
  for(const answer of installation.slice(1)) await f.input(answer);
  assert.equal(state(f).fields.safetyConcern,'none');
  await f.input('Actually, the city is Thorold.');
  const short=await run(f,await spellingTurn(f));
  assert.match(short.text,/city spelling matches/);
  assert.equal((await f.input('Yes.')).row.pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});

for(const lead of [-200,0,600]) test('353 opening final before stop in ms: '+lead,async()=>{
  const f=await ready(0);
  const reply=await run(f,await splitOpening(f,{lead,first:'Hi there.',second:'I need a broken outlet fixed.'}));
  assert.equal(reply.row.fields.requestType,'repair');
  assert.equal(reply.row.pending.field,'safetyConcern');
});

for (const [mode,options] of [
  ['too early',{lead:601}], ['too late',{lead:-1201}],
  ['final before speech',{change:(e,t)=>{e[3].timestamp=t+9000;}}],
  ['missing stop',{change:e=>e.pop()}],
  ['missing final',{change:e=>e.splice(4,1)}],
  ['assistant intervenes',{change:(e,t)=>e.push({type:'speech-update',role:'assistant',status:'started',turn:1,timestamp:t+4000})}],
  ['wrong turn',{change:e=>{e.at(-1).turn=4;}}],
  ['interruption',{change:(e,t)=>e.push({type:'user-interrupted',timestamp:t+4000})}],
  ['different words',{model:'Hello. I need a ceiling fan installed.'}],
  ['changed intent',{first:'I need a repair.'}],
  ['correction',{second:'Actually, I need a ceiling fan installed.'}],
  ['prior answer',{}], ['legacy policy',{}]
]) test('353 do not join / '+mode,async()=>{
  const f=mode==='legacy policy'?fixture():await ready(0);
  const input=await splitOpening(f,options);
  if(mode==='prior answer') input.unshift({role:'user',message:'Yes.'});
  await assert.rejects(run(f,input),{code:'controlled_final_transcript_pending'});
  assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);
  assert.equal(f.posts.length,0);
});

test('353 a hazard in the first fragment overrides the job request', async()=>{
  const f=await ready(0);
  const result=await run(f,await splitOpening(f,{first:'There are sparks.'}));
  assert.equal(result.reason,'safety_stop');
  assert.equal(f.posts.length,0);
});

// #356 had "Banks" only in the transcript. The speech events still
// identified the complete planned short question and its stop.
async function shortConfirmation(f, mode) {
  const body=await f.prepare('Yes.',{
    interrupted:mode==='interrupt',
    questionTransform:q=>q.replace('Thanks','Banks')
      .replace('all the details',mode==='different'?'the texts':'all the details'),
    speechTransform:q=>mode==='wrong speech'?q.replace('Thanks','Banks'):q
  });
  const q=body.messages.at(-2);
  if(mode!=='missing start') await f.observe({type:'speech-update',role:'assistant',
    status:'started',turn:f.rows.length-1,timestamp:q.time-1});
  const model=body.messages.map(({role,message})=>({role,message}));
  if(mode==='prefix')model.at(-2).message='Banks, the city spelling matches,';
  return run(f,model);
}
for(const mode of ['prefix','complete','interrupt','different','wrong speech','missing start']) {
  test('356 verify short confirmation independently / '+mode, async()=>{
    const f=await cityRecap();
    await run(f,await spellingTurn(f));
    if(['prefix','complete'].includes(mode)) {
      const result=await shortConfirmation(f,mode);
      assert.equal(result.row.pending.field,'permission');
      assert.equal(result.row.audit.at(-1).decision.rule,'details_confirmed');
      assert.equal(f.posts.length,0);
      assert.equal((await f.input('No.')).reason,'text_permission_declined');
    } else {
      await assert.rejects(shortConfirmation(f,mode),{code:'controlled_answer_question_mismatch'});
      assert.equal(state(f).confirmedDetails,undefined);
    }
    assert.equal(f.posts.length,0);
  });
}
