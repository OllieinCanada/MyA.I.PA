'use strict';
// Synthetic calls only. The real controller, dispatch guards and two stub
// recipients run here. No network connection, live number or provider key.
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture,installation} = require('./helpers/controlled-call-fixture');
const runtime = require('../server/controlledCallRuntime');
const answers = [...installation,'Yes.','Yes. You may.'];
const state = f => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
async function ready(count, city='Welland') {
  const f = fixture();
  f.context.turnPolicy = 2;
  for (const [index,value] of answers.slice(0,count).entries())
    await f.input(index === 4 ? city : value);
  assert.equal(f.posts.length,0);
  return f;
}
const run = (f,body,waitMs=0) => runtime.run({prisma:f.stub.db,body,authenticated:true,
  readContext:f.readContext,env:f.env,send:f.sender,waitMs});
function untimed(body) {
  const copy = structuredClone(body);
  for (const turn of copy.messages) {delete turn.time; delete turn.endTime;}
  return copy;
}
async function deliver(f,body,order) {
  const reply=body.messages.at(-1);
  const final=()=>f.observe({type:'transcript',role:'user',transcriptType:'final',
    transcript:reply.message,timestamp:reply.endTime});
  const history=()=>f.observe({type:'conversation-update',artifact:{messages:body.messages},timestamp:reply.endTime});
  if (order) {await history();await final();} else {await final();await history();}
}
function sent(f) {
  assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.call.customer.number].sort());
  assert.equal(state(f).audit.filter(a=>a.decision.rule==='fresh_permission').length,1);
}
const pending = {code:'controlled_final_transcript_pending'};
const mismatch = {code:'controlled_answer_question_mismatch'};
const cities = ['Welland','London','Hamilton','Toronto','Burlington'];

// 30 delayed finals. Cover both arrival orders and missing model timestamps.
for (const step of [1,2,4,5,6,10]) for (const mode of ['partial','history first','final first','untimed','missing']) {
  test('delayed at step '+step+' / '+mode,async()=>{
    const f=await ready(step);
    const body=await f.prepare(answers[step],{observed:false});
    if (mode==='partial') await f.observe({type:'transcript',role:'user',transcriptType:'partial',
      transcript:answers[step].slice(0,2),timestamp:body.messages.at(-1).time});
    if (mode==='missing') {
      await assert.rejects(run(f,body),pending);
      assert.equal(state(f).revision,step);
      assert.equal(f.posts.length,0);
      return;
    }
    const result=run(f,mode==='untimed'?untimed(body):body,450);
    await new Promise(resolve=>setTimeout(resolve,12));
    assert.equal(state(f).revision,step);
    await deliver(f,body,mode==='history first');
    await result;
    assert.equal(state(f).revision,step+1);
    if (step===10) sent(f);
    else assert.equal(f.posts.length,0);
  });
}

// 30 partial and full histories. Reproduce both lock orderings in call 339.
for (const city of cities) for (const mode of ['merged','short','full first','concurrent','date','unproven']) {
  test('overlap / '+city+' / '+mode,async()=>{
    const date=mode==='date', step=date?6:5;
    const f=await ready(step,city);
    const full=await f.prepare(date?'Next week.':'Yes. You may.',{observed:mode!=='concurrent',
      interrupted:mode==='unproven'});
    const short=untimed(full);
    if (['merged','date','full first'].includes(mode)) {
      short.messages.splice(-2);
      short.messages.at(-1).message=date?'Yes, you may. Next week.':city+'. Yes.';
    } else short.messages.at(-1).message='Yes.';
    if (mode==='unproven') {
      await assert.rejects(run(f,short),pending);
      assert.equal(state(f).callbackConfirmed,undefined);
      return;
    }
    if (mode==='concurrent') {
      const early=run(f,short,450);
      await new Promise(resolve=>setTimeout(resolve,8));
      await deliver(f,full,true);
      await run(f,full);
      assert.equal((await early).duplicate,true);
    } else {
      const [first,second]=mode==='full first'?[full,short]:[short,full];
      await run(f,first);
      assert.equal((await run(f,second)).duplicate,true);
    }
    assert.equal(state(f).revision,step+1);
    assert.equal(state(f).fields.city,city);
    assert.equal(state(f).callbackConfirmed,true);
    assert.equal(state(f).pending.field,date?'bestCallbackTime':'preferredStartDate');
    if (date) assert.equal(state(f).fields.preferredStartDate,'Next week.');
    assert.equal(f.posts.length,0);
  });
}

// 25 identical replies across different attempts. The stale final exists
// before polling starts and must never end the wait for the new answer.
for (const date of ['Next week.','Monday.','Tomorrow.','In June.','This Friday.'])
  for (const lag of [0,10,40,65,null]) test('same reply / '+date+' / delay '+lag,async()=>{
    const f=await ready(6);
    const prior=await f.prepare(date);
    const incomplete=untimed(prior);
    incomplete.messages.at(-1).message='Other words.';
    await assert.rejects(run(f,incomplete),pending);
    const retry=await f.prepare(date,{observed:false,after:Date.now()});
    if (lag===null) {
      const response=await run(f,untimed(retry));
      assert.equal(response.reason,'preference_unavailable');
      assert.equal(state(f).fields.preferredStartDate,'Not provided');
    } else {
      const attempt=run(f,untimed(retry),500);
      await new Promise(resolve=>setTimeout(resolve,lag));
      assert.equal(state(f).revision,6);
      await deliver(f,retry,true);
      await attempt;
      assert.equal(state(f).fields.preferredStartDate,date);
    }
    assert.equal(state(f).pending.field,'bestCallbackTime');
    assert.equal(f.posts.length,0);
  });

// 25 clipped or altered questions, including loss of the consent clause.
for (const [step,clip] of [[1,'Is there an electrical'],[5,'Can the team call you back'],
  [8,'I have collected all the information we need.'],[9,'For Synthetic Caller.'],[10,'May I text the business?']])
  for (const city of cities) test('clipped / '+step+' / '+city,async()=>{
    const f=await ready(step,city);
    const body=await f.prepare(answers[step],{questionTransform:()=>clip,speechTransform:()=>clip});
    await assert.rejects(run(f,body),mismatch);
    assert.equal(state(f).revision,step);
    assert.equal(f.posts.length,0);
    const retry=await f.input(answers[step],{after:Date.now()});
    assert.equal(retry.row.revision,step+1);
    if (step===10) sent(f);
    else assert.equal(f.posts.length,0);
  });

// 20 interrupted prompts, each followed by a separate, complete exchange.
for (const step of [1,5,9,10]) for (const city of cities) test('interrupted / '+step+' / '+city,async()=>{
  const f=await ready(step,city);
  const body=await f.prepare(answers[step],{interrupted:true});
  if (step<9) await assert.rejects(run(f,body),pending);
  else assert.equal((await run(f,body)).row.pending.field,step===9?'recap':'permission');
  assert.equal(f.posts.length,0);
  await f.input(answers[step],{after:Date.now()});
  if (step===10) sent(f);
  else assert.equal(state(f).pending.field,({1:'name',5:'preferredStartDate',9:'permission'})[step]);
});

// 20 corrections invalidate the old readback, including at the text step.
for (const city of ['Thorold','Ottawa','Hamilton','Toronto','Kingston'])
  for (const mode of ['readback','text step','disputed','wrong words']) test('edit / '+city+' / '+mode,async()=>{
    const f=await ready(mode==='text step'?10:9);
    if (mode==='disputed') {
      const edit=await f.input('No.');
      assert.match(edit.text,/change/);
    }
    const update=await f.input('Actually, city is '+city+'.');
    assert.equal(update.row.pending.field,'recap');
    assert.equal(update.row.fields.city,city);
    assert.ok(update.text.includes(city));
    assert.doesNotMatch(update.text,/May I text/i);
    if (mode==='wrong words') {
      const clip=q=>q.replace(city,'Old');
      await assert.rejects(f.input('Yes.',{questionTransform:clip,speechTransform:clip}),mismatch);
    }
    const confirm=await f.input('Yes.',{after:Date.now()});
    assert.equal(confirm.row.pending.field,'permission');
    assert.equal(confirm.text,'May I text the business these details and send you a confirmation?');
    assert.equal(f.posts.length,0);
    await f.input('Yes. You may.');
    sent(f);
  });

// 20 hazards preempt every type of pending question.
for (const step of [1,5,6,9,10]) for (const warning of ['There is smoke.','I see sparks.','I smell burning.','There are exposed wires.'])
  test('safety / '+step+' / '+warning,async()=>{
    const f=await ready(step);
    const r=await f.input(warning);
    assert.equal(r.reason,'safety_stop');
    assert.equal(r.endCall,true);
    assert.equal(f.posts.length,0);
  });

// 20 permission refusals, ambiguities, explicit approvals and retries.
for (const answer of ['No.','No thanks.','Do not text me.','Stop.','Maybe.','Could you repeat the whole question?',
  'Yes.','Yes, please.','Yes. You may.','Sure.']) for (const timed of [true,false]) {
  test('permission / '+answer+' / timed '+timed,async()=>{
    const f=await ready(10);
    const body=await f.prepare(answer);
    const r=await run(f,timed?body:untimed(body));
    if (/^(Yes|Sure)/.test(answer)) sent(f);
    else {
      assert.equal(f.posts.length,0);
      if (/^(Maybe|Could)/.test(answer)) assert.equal(r.row.pending.field,'permission');
      else assert.equal(r.endCall,true);
    }
  });
}

// 10 redeliveries before or after a separate approval, one send per leg.
for (const city of cities) for (const step of [9,10]) test('redelivery / '+step+' / '+city,async()=>{
  const f=await ready(step,city);
  const body=await f.prepare('Yes.');
  await run(f,body);
  assert.equal((await run(f,body)).duplicate,true);
  if (step===9) {
    assert.equal(f.posts.length,0);
    await f.input('Yes.');
  }
  assert.equal((await run(f,untimed(body))).duplicate,true);
  sent(f);
});

// Call 347: the model dropped a callback question between two replies.
// Replay the speech and transcript clocks independently. The first answer
// ends 7 ms before its first word timestamp. The retry has two distinct yeses.
async function foldedCallback(mode) {
  const f = await ready(5,'The city is Welland?');
  const row = state(f), stream = f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  const base = Date.now() - 15000;
  row.pending.at = base;
  const question = row.pending.text;
  const retry = mode.startsWith('retry');
  for (const m of f.rows) { m.time -= 18000; m.endTime -= 18000; }
  const live = f.rows;
  const event = (type,ms,extra) => ({type,timestamp:base+ms,...extra});
  const speech = (ms,role,status,turn) => event('speech-update',ms,{role,status,turn});
  const bot = (ms,turn) => event('assistant.speechStarted',ms,{source:'unknown',turn,text:question});
  const reply = (ms,text='Yes.') => event('transcript',ms,{text});
  live.push({role:'bot',message:question,time:base+1604,endTime:base+3604},
    {role:'user',message:'Yes.',time:base+5084,endTime:base+5484});
  stream.events = [speech(349,'assistant','started',6),bot(399,6),speech(2566,'assistant','stopped',6),
    speech(4399,'user','started',7),speech(5084-(mode==='large gap'?51:7),'user','stopped',7),
    reply(mode==='early final'?5083:5228)];
  if (retry) {
    stream.retry = {at:base+6679,promptId:row.pending.id,operations:['first']};
    if (mode==='retry missing first') stream.events.pop();
    if (mode==='retry wrong prompt') live.at(-2).message='May I text the business?';
    if (mode==='retry conflict') stream.events.push(reply(5300,'No.'));
    live.push({role:'bot',message:question,time:base+8334,endTime:base+10414},
      {role:'user',message:'Yes.',time:base+11854,endTime:base+12414});
    stream.events.push(speech(7047,'assistant','started',7),bot(7097,7),speech(9458,'assistant','stopped',7),
      reply(12062));
  }
  stream.final = stream.events.at(-1);
  stream.historyAt = stream.final.timestamp + 2;
  stream.history = runtime.history(live);
  if (mode==='interrupted') stream.events.push(event('user-interrupted',1500));
  if (mode==='objection') stream.events.push(event('conversation-update',5020,{objectionAt:base+5000}));
  if (mode==='retry stale final') stream.final = stream.events[5];
  const body = untimed({call:f.call,messages:live});
  body.messages.splice(-2);
  body.messages.at(-1).message += ' Yes.';
  if (mode==='wrong city') body.messages.at(-1).message = 'Another city. Yes.';
  return {f,body};
}
for (const mode of ['city','retry','large gap','early final','interrupted','objection','wrong city',
  'retry missing first','retry wrong prompt','retry conflict','retry stale final']) {
  test('347 folded callback / '+mode, async()=>{
    const {f,body} = await foldedCallback(mode);
    if (mode==='city' || mode==='retry') {
      const result = await run(f,body);
      assert.equal(result.row.callbackConfirmed,true);
      assert.equal(result.row.pending.field,'preferredStartDate');
      assert.equal(result.row.audit.at(-1).decision.diagnostics.reason,'exchange_reconciled');
      assert.equal((await run(f,body)).duplicate,true);
      assert.equal((await run(f,{call:f.call,messages:f.rows})).duplicate,true);
      for (const value of [...installation.slice(6),'Yes.']) await f.input(value);
      assert.equal(state(f).pending.field,'permission');
      assert.equal((await f.input('No.')).reason,'text_permission_declined');
    } else {
      if (mode.startsWith('retry')) assert.equal((await run(f,body)).reason,'clarification_limit');
      else await assert.rejects(run(f,body),pending);
      assert.notEqual(state(f).callbackConfirmed,true);
    }
    assert.equal(f.posts.length,0);
  });
}

// The short request drops the question and appends the new answer to the
// previous one. Only the independent timed exchange may supply an answer.
function foldLast(full) {
  const body = untimed(full);
  const answer = body.messages.at(-1).message;
  body.messages.splice(-2);
  body.messages.at(-1).message += ' ' + answer;
  return body;
}

for (const mode of ['first','full first','retry','conflicting retry']) {
  test('348 folded additions / '+mode, async()=>{
    const f = await ready(8);
    if (mode.includes('retry')) {
      const incomplete = untimed(await f.prepare(mode==='retry'?'No.':'Yes.'));
      incomplete.messages.at(-1).message = 'Unclear.';
      await assert.rejects(run(f,incomplete),pending);
    }
    const full = await f.prepare('No.');
    const short = foldLast(full);
    if (mode==='conflicting retry') {
      assert.equal((await run(f,short)).reason,'clarification_limit');
      assert.notEqual(state(f).additionsDone,true);
      assert.equal(f.posts.length,0);
      return;
    }
    const result = await run(f,mode==='full first'?full:short);
    assert.equal(result.row.pending.field,'recap');
    assert.equal(result.row.audit.at(-1).input,'No.');
    assert.equal(result.row.audit.at(-1).decision.rule,'no_additions');
    assert.equal((await run(f,short)).duplicate,true);
    assert.equal((await run(f,full)).duplicate,true);
    assert.equal(state(f).revision,9);
    assert.equal((await f.input('Yes.')).row.pending.field,'permission');
    assert.equal((await f.input('No.')).reason,'text_permission_declined');
    assert.equal(f.posts.length,0);
  });
}

for (const [field,inputs,answer,next] of [
  ['requestType',['Ceiling fan.'],'I need it installed.','safetyConcern'],
  ['jobDetails',['I need an installation.'],'A garage outlet.','safetyConcern'],
  ['message',['I want to leave a message.','Synthetic Caller'],'Please ask Alex to return my call.','callbackNumber'],
  ['additions',installation.slice(0,8),'Yes.','additionText'],
  ['additions',installation.slice(0,8),'Use the side door.','recap'],
  ['additionText',[...installation.slice(0,8),'Yes.'],'Use the side door.','recap']
]) test('folded ordinary reply / '+field+' to '+next, async()=>{
  const f = await ready(0);
  for (const t of inputs) await f.input(t);
  assert.equal(state(f).pending.field,field);
  const full = await f.prepare(answer);
  const result = await run(f,foldLast(full));
  assert.equal(result.row.pending.field,next);
  assert.equal(result.row.audit.at(-1).input,answer);
  assert.equal(result.row.audit.at(-1).decision.diagnostics.reason,'exchange_reconciled');
  if (field==='message' || next==='recap') assert.equal(result.row.fields.message,answer);
  assert.equal((await run(f,full)).duplicate,true);
  assert.equal(f.posts.length,0);
});

for (const mode of ['partial','interrupted','wrong prompt','wrong prefix','short note','no boundary','no playback']) {
  test('folded additions reject / '+mode, async()=>{
    const f = await ready(8);
    const full = await f.prepare(mode==='short note'?'Use the side door.':'No.',{
      final:mode!=='partial', interrupted:mode==='interrupted',
      questionTransform:q=>mode==='wrong prompt'?'What time?':q,
      speechTransform:q=>mode==='no playback'?'Is there':q
    });
    const body = foldLast(full);
    if (mode==='wrong prefix') body.messages.at(-1).message='Next week. No.';
    if (mode==='short note') body.messages.at(-1).message='After lunch. Use the side';
    if (mode==='no boundary') body.messages.at(-1).message='After lunchNo.';
    await assert.rejects(run(f,body),pending);
    assert.equal(state(f).revision,8);
    assert.equal(state(f).pending.field,'additions');
    assert.equal(f.posts.length,0);
  });
}

for (const [field,inputs,value] of [
  ['safetyConcern',installation.slice(0,1),'No.'],
  ['pricingApproval',['I need a repair.','Kitchen sockets are broken.','No.'],'Yes.'],
  ['recap',installation,'Yes.'],
  ['permission',answers.slice(0,10),'Yes.']
]) test('folded answers cannot approve / '+field, async()=>{
  const f = await ready(0);
  for (const t of inputs) await f.input(t);
  assert.equal(state(f).pending.field,field);
  const body = foldLast(await f.prepare(value));
  await assert.rejects(run(f,body),pending);
  assert.equal(state(f).revision,inputs.length);
  assert.equal(f.posts.length,0);
});

// In 348 the speech stop arrived 42 ms after the independent final.
// Exercise both speech clocks and the edge of the ordinary-field allowance.
for (const lag of [42,250,251]) test('348 caller stop after final / '+lag+' ms',async()=>{
  const f = await ready(8);
  const row = state(f), stream = f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  const base = Date.now()-7000;
  row.pending.at = base;
  for (const m of f.rows) {m.time -= 9000; m.endTime -= 9000;}
  const question = row.pending.text;
  f.rows.push({role:'bot',message:question,time:base+1657,endTime:base+3497},
    {role:'user',message:'No.',time:base+5827,endTime:base+6227});
  const bound = (ms,role,status,turn) => ({type:'speech-update',timestamp:base+ms,role,status,turn});
  stream.final = {type:'transcript',text:'No.',timestamp:base+6004};
  stream.events = [bound(331,'assistant','started',9),
    {type:'assistant.speechStarted',source:'model',turn:9,text:question,timestamp:base+380},
    bound(2586,'assistant','stopped',9),bound(5351,'user','started',7),
    stream.final,bound(6004+lag,'user','stopped',7)];
  stream.historyAt = base+6003;
  stream.history = runtime.history(f.rows);
  const short = foldLast({call:f.call,messages:f.rows});
  if (lag>250) {
    await assert.rejects(run(f,short),pending);
    assert.equal(state(f).pending.field,'additions');
  } else {
    assert.equal((await run(f,short)).row.pending.field,'recap');
    assert.equal(state(f).audit.at(-1).decision.diagnostics.reason,'exchange_reconciled');
  }
  assert.equal(f.posts.length,0);
});

// Call 349. The model omitted the retry and folded its answer into a
// previous reply. The independent final clock led the word clock by 71 ms.
async function safetyRetry(mode) {
  const f = await ready(1);
  const row = state(f), stream = f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  const base = Date.now()-18000;
  const first = row.pending.text, question = row.pending.retryText;
  const answer = mode==='positive'?'Yes.':mode==='uncertain'?'Maybe.':'No.';
  const prior = mode==='simple'?'No.':mode==='prior yes'?'Yes.':'Yeah. No.';
  for (const m of f.rows) {m.time -= 20000; m.endTime -= 20000;}
  row.pending.at = base;
  stream.retry = {promptId:row.pending.id,at:base+10000,operations:['first']};
  const event = (ms,type,data={})=>({timestamp:base+ms,type,...data});
  const bound = (ms,status,turn)=>event(ms,'speech-update',{role:'assistant',status,turn});
  const speech = (ms,turn,text)=>event(ms,'assistant.speechStarted',{turn,text,source:'model'});
  const transcript = (ms,text)=>event(ms,'transcript',{text});
  f.rows.push({role:'bot',message:first,time:base+1201,endTime:base+5631},
    {role:'user',message:prior,time:base+(prior==='Yeah. No.'?4631:6900),endTime:base+7671},
    {role:'bot',message:question.slice(3),time:base+11751,endTime:base+13911},
    {role:'user',message:answer,time:base+15141,endTime:base+15541});
  const final = transcript(15070,answer), stop = bound(12894,'stopped',2);
  const playback = speech(10329,2,question);
  stream.events = [bound(32,'started',1),speech(34,1,first),bound(4655,'stopped',1),
    ...(prior==='Yeah. No.'?[transcript(mode==='late yeah'?6650:4492,'Yeah.')]:[]),
    transcript(7771,prior==='Yes.'?'Yes.':'No.'),
    bound(10327,'started',2),playback,stop,final];
  stream.historyAt = base+15067;
  stream.final = {...final};
  const full = {call:f.call,messages:f.rows};
  const body = foldLast(full);
  if (mode==='early') stream.final.timestamp = final.timestamp = base+13800;
  if (mode==='excess skew') stream.final.timestamp = final.timestamp = base+14890;
  if (mode==='missing final') stream.events.pop();
  if (mode==='stale') stream.historyAt = base-61000;
  if (mode==='wrong retry') stream.retry.promptId = 'previous';
  if (mode==='wrong turn') stop.turn = 3;
  if (mode==='reused turn') for (const event of stream.events) if (event.turn===2) event.turn=1;
  if (mode==='no stop') stream.events.splice(-2,1);
  if (mode==='interrupted') stream.events.push(event(12000,'user-interrupted'));
  if (mode==='provider error') stream.events.push(event(12000,'provider.failed'));
  if (mode==='extra final') stream.events.push(transcript(14800,'Yes.'));
  if (mode==='hazard') stream.events.push(transcript(8010,'There are sparks.'));
  if (mode==='late hazard') stream.events.push(transcript(15100,'I smell gas.'));
  if (mode==='partial speech') playback.completeWords = false;
  if (mode==='wrong speech') playback.text = 'Can we call you back?';
  if (mode==='wrong question') f.rows.at(-2).message = 'Can we call you back?';
  if (mode==='overlap') f.rows.at(-1).time = base+12500;
  if (mode==='no timing') delete f.rows.at(-1).endTime;
  if (mode==='wrong prefix') body.messages[0].message = 'Different work.';
  if (mode==='wrong suffix') body.messages.at(-1).message = prior+' Yes.';
  if (mode==='clipped buffer') stream.clipped = true;
  stream.history = runtime.history(f.rows);
  return {f,full,body};
}

for (const mode of ['overlapping yeah','simple','full first','positive','hazard','late hazard',
  'prior yes','late yeah','early','excess skew','missing final','stale','wrong retry','wrong turn','reused turn',
  'no stop','interrupted','provider error','extra final','uncertain','partial speech','wrong speech',
  'wrong question','overlap','no timing','wrong prefix','wrong suffix','clipped buffer']) {
  test('349 safety retry / '+mode,async()=>{
    const {f,full,body} = await safetyRetry(mode);
    if (['overlapping yeah','simple','full first'].includes(mode)) {
      const {row} = await run(f,mode==='full first'?full:body);
      assert.equal(row.pending.field,'name');
      assert.equal(row.fields.safetyConcern,'none');
      assert.equal(row.audit.at(-1).input,'No.');
      assert.equal(row.audit.at(-1).decision.rule,'safety_answer_accepted');
      if (mode!=='full first') {
        assert.equal(row.audit.at(-1).decision.questionEvidence,'speech_turn');
        assert.equal(row.audit.at(-1).decision.diagnostics.reason,'exchange_reconciled');
      }
      assert.equal((await run(f,body)).duplicate,true);
      assert.equal((await run(f,full)).duplicate,true);
      assert.equal(state(f).revision,2);
      for (const value of [...installation.slice(2),'Yes.']) await f.input(value);
      assert.equal(state(f).pending.field,'permission');
      assert.equal((await f.input('No.')).reason,'text_permission_declined');
    } else if (['positive','hazard','late hazard'].includes(mode)) {
      assert.equal((await run(f,body)).reason,'safety_stop');
      assert.equal(state(f).fields.safetyConcern,'reported_hazard');
    } else {
      if (mode==='wrong retry') await assert.rejects(run(f,body),pending);
      else assert.equal((await run(f,body)).reason,'clarification_limit');
      assert.equal(state(f).fields.safetyConcern,undefined);
      assert.notEqual(state(f).pending.field,'name');
    }
    assert.equal(f.posts.length,0);
  });
}

// Exercise the actual retry marker and event collector, including an update
// that arrives after the short request has started waiting.
test('349 recover a late safety retry once after a rejected model request',async()=>{
  const f = await ready(1);
  const {text:first,retryText:question,at} = state(f).pending;
  const base = Math.max(Date.now(),at)+10;
  const speak = async (offset,turn,text)=>{
    await f.observe({type:'speech-update',role:'assistant',status:'started',turn,timestamp:base+offset});
    await f.observe({type:'assistant.speechStarted',turn,text,timestamp:base+offset+1});
    await f.observe({type:'speech-update',role:'assistant',status:'stopped',turn,timestamp:base+offset+300});
  };
  const final = (offset,transcript)=>f.observe({type:'transcript',role:'user',transcriptType:'final',
    transcript,timestamp:base+offset});
  const history = offset=>f.observe({type:'conversation-update',artifact:{messages:structuredClone(f.rows)},timestamp:base+offset});
  await speak(0,1,first);
  await final(270,'Yeah.');
  await final(600,'No.');
  f.rows.push({role:'bot',message:first,time:base+50,endTime:base+350},
    {role:'user',message:'Yeah. No.',time:base+280,endTime:base+590});
  await history(599);
  const initial = untimed({call:f.call,messages:f.rows});
  initial.messages.at(-2).message = 'Got it. A ceiling fan installation.';
  await assert.rejects(run(f,initial),pending);
  assert.equal(state(f).fields.safetyConcern,undefined);
  await speak(800,2,question);
  f.rows.push({role:'bot',message:question.slice(3),time:base+900,endTime:base+1200},
    {role:'user',message:'No.',time:base+1500,endTime:base+1650});
  const full = {call:f.call,messages:f.rows};
  const short = foldLast(full);
  const waiting = run(f,short,500);
  await new Promise(resolve=>setTimeout(resolve,10));
  await final(1429,'No.');
  await history(1426);
  const result = await waiting;
  assert.equal(result.row.fields.safetyConcern,'none');
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.message.messages.at(-1).content,'Yeah. No. No.');
  assert.equal(result.message.artifact.messages.at(-1).content,'No.');
  assert.equal((await run(f,full)).duplicate,true);
  assert.equal(state(f).revision,2);
  assert.equal(f.posts.length,0);
});

// #360 submitted two views of one reply before the retry timer expired.
// The model appended "Yeah" to the saved city. Only the independent "Yes"
// following the callback question may be consumed. Exercise both lock orders.
for (const first of ['folded','complete']) test('360 callback consumes one timed answer / '+first, async()=>{
  const {f,body}=await foldedCallback('city');
  body.messages.at(-1).message=body.messages.at(-1).message.replace(/Yes\.$/,'Yeah.');
  const full={call:f.call,messages:f.rows};
  const result=await run(f,first==='folded'?body:full);
  assert.equal(result.row.callbackConfirmed,true);
  assert.equal(result.row.pending.field,'preferredStartDate');
  assert.equal(result.row.audit.at(-1).input,'Yes.');
  assert.equal((await run(f,first==='folded'?full:body)).duplicate,true);
  assert.equal(state(f).revision,6);
  assert.equal(f.posts.length,0);
  for(const answer of [...installation.slice(6),'Yes.']) await f.input(answer);
  assert.equal(state(f).pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});
for (const mode of ['No.','Yeah?','Yeah, but not this number.','not folded','wrong city','no start',
  'large gap','early final','interrupted','objection']) test('360 callback preserves rejection / '+mode,async()=>{
  const {f,body}=await foldedCallback(mode);
  const stream=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  if (mode==='no start') stream.events.shift();
  if (mode==='not folded') {
    body.messages=untimed({messages:f.rows}).messages;
    body.messages.at(-1).message='Yeah.';
  } else {
    body.messages.at(-1).message=body.messages.at(-1).message.replace(/Yes\.$/,
      ['No.','Yeah?','Yeah, but not this number.'].includes(mode)?mode:'Yeah.');
  }
  await assert.rejects(run(f,body),pending);
  assert.notEqual(state(f).callbackConfirmed,true);
  assert.equal(f.posts.length,0);
});

async function price373(){
  const f=fixture();
  f.context.turnPolicy=2;
  Object.assign(f.context.controlledPolicy.pricing,{repairVisitFee:'1000',repairHourlyRate:'900'});
  await f.input('Ceiling fan repair.');
  await f.input('No.');
  assert.equal(state(f).pending.field,'pricingApproval');
  return f;
}
const digits=q=>q.replace('one thousand','1000').replace('nine hundred','900').replace('Labour','Labor');
async function priceBody(f,transform=digits,options={}){
  const body=await f.prepare('Yes.',{questionTransform:transform,...options});
  const q=body.messages.at(-2);
  await f.observe({type:'speech-update',role:'assistant',status:'started',turn:f.rows.length-1,timestamp:q.time-1});
  return body;
}
test('373 first pricing reply survives digits and Labor with one verified spoken turn',async()=>{
  const f=await price373();
  const body=await priceBody(f);
  const q=body.messages.at(-2), a=body.messages.at(-1);
  assert.match(q.message,/1000 dollars. Labor is 900 dollars/);
  const start=Date.now()-18000;
  state(f).pending.at=start;
  const stream=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  for(const r of stream.history.slice(0,-2)){r.time-=20000;r.endTime-=20000;}
  const speech=state(f).pending.text;
  // Relative event times from the first complete pricing exchange.
  Object.assign(stream.history.at(-2),{time:start+1360.998,endTime:start+12971.002});
  Object.assign(stream.history.at(-1),{time:start+14001,endTime:start+14401.003});
  stream.events=[
    {type:'speech-update',role:'assistant',status:'started',turn:3,timestamp:start+328},
    ...[377,378].map(offset=>({type:'assistant.speechStarted',turn:3,text:speech,source:'unknown',timestamp:start+offset})),
    {type:'speech-update',role:'assistant',status:'stopped',turn:3,timestamp:start+12242},
    {type:'transcript',text:a.message,timestamp:start+14273}];
  stream.final={text:a.message,timestamp:start+14273};
  stream.historyAt=start+14269;
  const result=await run(f,untimed(body));
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.audit.at(-1).decision.rule,'pricing_accepted');
  assert.equal(f.posts.length,0);
});
test('373 adjacent pricing fragments with one playback and no intervening caller',async()=>{
  const f=await price373(), body=await priceBody(f);
  const h=f.stub.rows.get(runtime.eventKey(f.call.id)).data.history;
  const q=h.at(-2), [first,rest]=q.content.split('Parts are extra.');
  h.splice(-2,1,{...q,content:first.trim(),endTime:q.time+1},
    {...q,content:'Parts are extra.'+rest,time:q.time+1});
  assert.equal((await run(f,untimed(body))).row.pending.field,'name');
});
for(const [label,transform,options] of [
  ['wrong hourly',q=>digits(q).replace('900','90')],
  ['changed visit',q=>digits(q).replace('1000','100')],
  ['negative',q=>digits(q).replace('900','-900')],
  ['decimal',q=>digits(q).replace('900','9.00')],
  ['missing terms',q=>digits(q).replace('Parts are extra.','')],
  ['interrupted',digits,{interrupted:true}],
  ['different spoken price',digits,{speechTransform:q=>q.replace('nine hundred','ninety')}],
  ['partial reply',digits,{final:false}],
]){
  test('373 never grant pricing on '+label,async()=>{
    const f=await price373(),body=await priceBody(f,transform,options);
    await assert.rejects(run(f,body),e=>['controlled_answer_question_mismatch','controlled_final_transcript_pending'].includes(e.code));
    assert.equal(state(f).pending.field,'pricingApproval');
    assert.equal(state(f).fields.pricingDiscussed,undefined);
    assert.equal(f.posts.length,0);
  });
}
test('373 a broken retry offers another attempt without taking retry consent as pricing consent',async()=>{
  const f=await price373();
  await assert.rejects(run(f,await priceBody(f,()=> 'Labor is 900 dollars per hour.')),{code:'controlled_answer_question_mismatch'});
  const r=await run(f,await priceBody(f,()=> 'Parts are extra. The technician will assess the work and confirm the final price'));
  assert.equal(r.row.pending.field,'recoveryChoice');
  assert.equal(r.endCall,false);
  const retry=await f.input('Try again.');
  assert.equal(retry.row.pending.field,'pricingApproval');
  assert.match(retry.text,/one thousand dollars.*nine hundred dollars/);
  assert.equal(retry.row.fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});
