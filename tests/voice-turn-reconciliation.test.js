'use strict';
// Synthetic calls only. The real controller, dispatch guards and two stub
// recipients run here. No network connection, live number or provider key.
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture,installation} = require('./helpers/controlled-call-fixture');
const runtime = require('../server/controlledCallRuntime');
const answers = [...installation,'Yes.','Yes. You may.'];
const state = f => f.stub.rows.get(runtime.keyFor(f.call.id)).data;
async function ready(count, city='Welland', recovery=false) {
  const f = fixture();
  f.context.pricingRecovery=recovery;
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

async function price373(recovery=false){
  const f=fixture();
  f.context.pricingRecovery=recovery;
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

// Milliseconds from the saved pricing prompt. From retained controller
// captures, not the later provider transcript. Speech marks are simulated
// for 372 and 374. The separate 373 replay above uses its event offsets.
const priceCases = {
  372: {job:'Yes. I was looking to get my ceiling fan repaired.',q:1469,end:11839,a:14469,finish:14789,final:14580,history:14578},
  373: {job:'Yes. I need help with a ceiling fan repair.',q:1360.998,end:12971.002,a:14001,finish:14401.003,final:14273,history:14269},
  374: {job:"Yes. I'm looking to get my ceiling fan fixed.",q:446,end:12516,a:14876,finish:15276,final:14853,history:14851}
};
async function recordedPricing(id,{full=id===373,progress=false,recovery=true}={}){
  const t=priceCases[id], f=fixture();
  f.context.turnPolicy=2;
  f.context.pricingRecovery=recovery;
  Object.assign(f.context.controlledPolicy.pricing,{repairVisitFee:'1000',repairHourlyRate:'900'});
  await f.input(t.job);
  assert.equal(state(f).pending.field,'safetyConcern');
  await f.input('No.');
  const prompt=state(f).pending;
  assert.equal(prompt.field,'pricingApproval');
  const body=untimed(await f.prepare('Yes.',{questionTransform:q=>
    full?digits(q):digits(q).split(' Would you like')[0]}));
  const s=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  const start=Date.now()-18000;
  prompt.at=start;
  for(const r of s.history.slice(0,-2)){r.time-=24000;r.endTime-=24000;}
  Object.assign(s.history.at(-2),{time:start+t.q,endTime:start+(id===374&&full?13986:t.end)});
  Object.assign(s.history.at(-1),{time:start+t.a,endTime:start+t.finish});
  const spoken={type:'assistant.speechStarted',turn:3,text:prompt.text,source:'model',timestamp:start+250};
  if(progress)Object.assign(spoken,{wordsSpoken:prompt.text.split(/\s+/).length,completeWords:true});
  s.events=[
    {type:'speech-update',role:'assistant',status:'started',turn:3,timestamp:start+150},spoken,
    {type:'speech-update',role:'assistant',status:'stopped',turn:3,timestamp:start+t.a-600},
    {type:'transcript',text:'Yes.',timestamp:start+t.final}];
  s.final={text:'Yes.',timestamp:start+t.final};
  s.historyAt=start+t.history;
  return {f,s,body};
}
for(const id of [372,373,374])test(id+' replay: one disclosure, fresh approval before name',async()=>{
  const {f,body}=await recordedPricing(id);
  let result=await run(f,body);
  if(id!==373){
    assert.equal(result.reason,'pricing_question_needed');
    assert.equal(result.text,'Would you like to continue with those prices?');
    assert.equal(result.row.fields.pricingDiscussed,undefined);
    assert.ok((await run(f,body)).duplicate);
    result=await f.input('Yes.');
  }
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.audit.at(-1).decision.rule,'pricing_accepted');
  assert.equal(f.posts.length,0);
});
for(const [label,opts] of [['word completion',{progress:true}],['complete history',{full:true}]])
  test('374 single verified yes with 23ms offset / '+label,async()=>{
    const {f,body}=await recordedPricing(374,opts);
    assert.equal((await run(f,body)).row.pending.field,'name');
    assert.equal(f.posts.length,0);
  });
test('374 caller can decline the short confirmation',async()=>{
  const {f,body}=await recordedPricing(374);
  await run(f,body);
  const r=await f.input('No.');
  assert.equal(r.reason,'pricing_declined');
  assert.equal(f.posts.length,0);
});
for(const [label,change] of [
  ['late history bound',s=>s.historyAt=s.history.at(-1).time-51],
  ['early final bound',s=>s.events.at(-1).timestamp=s.final.timestamp=s.history.at(-1).time-51],
  ['partial words',s=>s.events[1].completeWords=false],
  ['interruption',s=>s.events.push({type:'user-interrupted',timestamp:s.historyAt})],
  ['no stop',s=>s.events.splice(2,1)],
  ['overlap',s=>s.events[2].timestamp=s.history.at(-1).time+1],
  ['conflicting amount',s=>s.history.at(-2).content=s.history.at(-2).content.replace('900','90')],
  ['changed model price',(_,b)=>b.messages.at(-2).message=b.messages.at(-2).message.replace('900','90')],
  ['conflicting final',s=>s.events.push({type:'transcript',text:'No.',timestamp:s.historyAt})],
  ['stale answer',s=>s.history.at(-1).time=s.history.at(-2).endTime-1],
  ['untrusted speech',s=>s.events[1].source='tool'],
  ['missing final',s=>delete s.final]
])test('374 reject unsafe recovery / '+label,async()=>{
  const {f,s,body}=await recordedPricing(374,{progress:true});
  change(s,body);
  await assert.rejects(run(f,body),e=>[pending.code,mismatch.code].includes(e.code));
  assert.equal(state(f).pending.field,'pricingApproval');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});
test('374 merged recovery yes cannot approve prices or loop on the same question',async()=>{
  const f=await price373(true);
  await assert.rejects(run(f,await priceBody(f,()=> 'Labor is 900 dollars per hour.')),mismatch);
  const help=await run(f,await priceBody(f,()=> 'Parts are extra.'));
  assert.equal(help.row.pending.field,'recoveryChoice');
  const merged=untimed(await f.prepare('Yes. Yes.',{observed:false}));
  merged.messages.splice(-2,1);
  const choice=await run(f,merged);
  assert.equal(choice.text,'Please say try again or stop.');
  assert.equal(choice.row.fields.pricingDiscussed,undefined);
  assert.ok((await run(f,merged)).duplicate);
  const retry=await f.input('Try again.');
  assert.equal(retry.row.pending.field,'pricingApproval');
  assert.equal(retry.row.fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('374 delayed speech stop can validate the price before the wait expires',async()=>{
  const {f,s,body}=await recordedPricing(374,{progress:true});
  const [stop]=s.events.splice(2,1);
  const result=run(f,body,450);
  await new Promise(resolve=>setTimeout(resolve,20));
  await f.observe(stop);
  assert.equal((await result).row.pending.field,'name');
  assert.equal(f.posts.length,0);
});
test('374 history and final at the 50ms boundary still need completed speech',async()=>{
  const {f,s,body}=await recordedPricing(374,{progress:true});
  s.historyAt=s.final.timestamp=s.events.at(-1).timestamp=s.history.at(-1).time-50;
  assert.equal((await run(f,body)).row.pending.field,'name');
  assert.equal(f.posts.length,0);
});
test('374 an interruption during short confirmation cannot grant approval',async()=>{
  const {f,body}=await recordedPricing(374);
  await run(f,body);
  await assert.rejects(f.input('Yes.',{interrupted:true}),pending);
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});
for(const [step,field,reply] of [[1,'safetyConcern','No.'],[10,'permission','Yes.']])
  test('374 pricing tolerance is unavailable for '+field,async()=>{
    const f=await ready(step,'Welland',true);
    const body=await f.prepare(reply);
    const s=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
    const a=body.messages.at(-1);
    // Move only the word interval so playback still precedes the final.
    a.time=s.final.timestamp+23;
    a.endTime=a.time+400;
    Object.assign(s.history.at(-1),{time:a.time,endTime:a.endTime});
    await assert.rejects(run(f,body),pending);
    assert.equal(state(f).pending.field,field);
    if(step===1)assert.equal(state(f).fields.safetyConcern,undefined);
    assert.equal(f.posts.length,0);
  });

test('372 safety transcript ahead of the word clock requires a fresh no',async()=>{
  const f=fixture();
  f.context.turnPolicy=2;
  f.context.pricingRecovery=true;
  await f.input(priceCases[372].job);
  const body=await f.prepare('No.',{questionTransform:()=> 'Got it. Ceiling fan repair. Is there an electrical safety concern right now?'});
  const s=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  const at=Date.now()-9000;
  state(f).pending.at=at;
  for(const m of s.history.slice(0,-2)){m.time-=12000;m.endTime-=12000;}
  Object.assign(s.history.at(-2),{time:at+1465.999,endTime:at+5545.999});
  Object.assign(s.history.at(-1),{time:at+6525.998,endTime:at+6926});
  s.historyAt=at+6513;
  s.final.timestamp=at+6516;
  s.events=[{type:'transcript',timestamp:s.final.timestamp,text:'No.'}];
  await assert.rejects(run(f,untimed(body)),mismatch);
  assert.equal(state(f).fields.safetyConcern,undefined);
  assert.equal((await f.input('No.')).row.pending.field,'pricingApproval');
  assert.equal(f.posts.length,0);
});
test('373 missing opening final cannot save the job until the fresh reply',async()=>{
  const f=fixture();
  f.context.turnPolicy=2;
  f.context.pricingRecovery=true;
  const body=await f.prepare(priceCases[373].job,{observed:false});
  await assert.rejects(run(f,untimed(body)),pending);
  assert.equal(f.stub.rows.has(runtime.keyFor(f.call.id)),false);
  f.rows.push({role:'bot',message:'Sorry. I missed part of that. What work would you like done?',time:Date.now()+30,endTime:Date.now()+35});
  assert.equal((await f.input('Ceiling fan repair.')).row.pending.field,'safetyConcern');
  assert.equal(f.posts.length,0);
});

test('374 a complete planned question cannot override a changed live price',async()=>{
  const {f,s,body}=await recordedPricing(373);
  body.messages.at(-2).message=state(f).pending.text;
  s.history.at(-2).content=s.history.at(-2).content.replace('900','90');
  await assert.rejects(run(f,body),pending);
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('374 unrelated routes retain the original pricing checks even with a caller override',async()=>{
  const {f,body}=await recordedPricing(374,{recovery:false,progress:true});
  body.call.pricingRecovery=true;
  await assert.rejects(run(f,body),mismatch);
  assert.equal(state(f).pending.field,'pricingApproval');
  assert.equal(state(f).pricingRecovery,undefined);
  assert.equal(f.posts.length,0);
});

// Call 376. Relative offsets from the stored events before the retry.
// The model request cut off inside the assessment, timed history did not.
async function pricing376(){
  const f=await price373(true);
  const body=untimed(await f.prepare('Yes, please.',{questionTransform:digits}));
  body.messages.at(-2).message=body.messages.at(-2).message.split(' price before')[0];
  const s=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  const start=Date.now()-18000, prompt=state(f).pending;
  prompt.at=start;
  for(const r of s.history.slice(0,-2)){r.time-=24000;r.endTime-=24000;}
  Object.assign(s.history.at(-2),{time:start+1169,endTime:start+14419});
  Object.assign(s.history.at(-1),{time:start+15439,endTime:start+16159});
  const speech={type:'assistant.speechStarted',turn:3,text:prompt.text,source:'unknown'};
  s.final={text:'Yes, please.',timestamp:start+15900};
  s.historyAt=start+16025;
  s.events=[
    {type:'speech-update',role:'assistant',status:'started',turn:3,timestamp:start+320},
    {...speech,timestamp:start+365},{...speech,timestamp:start+367},
    {type:'speech-update',role:'assistant',status:'stopped',turn:3,timestamp:start+13753},
    {type:'speech-update',role:'user',status:'started',turn:2,timestamp:start+14880},
    {type:'speech-update',role:'user',status:'stopped',turn:2,timestamp:start+15760},
    {type:'transcript',...s.final}];
  return {f,s,body};
}
test('376 full live disclosure and clipped model assessment accept Yes, please once',async()=>{
  const {f,body}=await pricing376();
  const result=await run(f,body);
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.audit.at(-1).decision.rule,'pricing_accepted');
  assert.ok((await run(f,body)).duplicate);
  assert.equal(f.posts.length,0);
});
for(const [label,change] of [
  ['missing live question',s=>s.history.at(-2).content=s.history.at(-2).content.split(' Would')[0]],
  ['changed price',(_,b)=>b.messages.at(-2).message=b.messages.at(-2).message.replace('900','90')],
  ['missing terms',(_,b)=>b.messages.at(-2).message=b.messages.at(-2).message.split(' Parts')[0]],
  ['different condition',(_,b)=>b.messages.at(-2).message+=' discount'],
  ['interrupted',s=>s.events.push({type:'user-interrupted',timestamp:s.historyAt-2000})],
  ['no stop',s=>s.events.splice(3,1)]
])test('376 decline incomplete proof / '+label,async()=>{
  const {f,s,body}=await pricing376();
  change(s,body);
  await assert.rejects(run(f,body),e=>[pending.code,mismatch.code].includes(e.code));
  assert.equal(state(f).pending.field,'pricingApproval');
  assert.equal(f.posts.length,0);
});

// Calls before the controller retained transcripts only. Play the caller's
// words against the current single safety question with synthetic events.
for (const [call,job] of [[441,'Yes. I need a ceiling fan repaired.'],[442,'Yes. I need a ceiling fan repair.']]) {
  test(call+' transcript reaches pricing after one safety answer',async()=>{
    const f=fixture(77);
    f.context.turnPolicy=2;
    f.context.controlledPolicy.directSafety=true;
    const safety=await f.input(job);
    assert.equal(safety.text,'Is there an electrical safety concern right now?');
    const result=await f.input('No.');
    assert.equal(result.row.fields.safetyConcern,'none');
    assert.equal(result.row.pending.field,'pricingApproval');
    assert.equal(result.row.fields.pricingDiscussed,undefined);
    assert.equal(f.posts.length,0);
  });
}

// The inbound controller already has the exact pricing line. Its two live
// transcripts stopped at the final term, despite two matching speech starts.
const inboundTerms = 'The minimum service visit is 800 dollars. Labor is 80 dollars per hour. Parts are extra. '
  + 'The technician will assess the work and confirm the final price before starting.';
async function inboundPricing() {
  const f=fixture(77);
  f.context.turnPolicy=2;
  f.context.controlledPolicy.directSafety=true;
  Object.assign(f.context.controlledPolicy.pricing,{repairVisitFee:'800',repairHourlyRate:'80'});
  await f.input('Yes. I need a a a ceiling fan repaired.');
  assert.equal(state(f).pending.field,'safetyConcern');
  await f.input('No.');
  assert.equal(state(f).pending.field,'pricingApproval');
  return f;
}

test('443 inbound pricing replay asks only for missing approval and requires a fresh answer',async t=>{
  const f=await inboundPricing(), prompt=state(f).pending;
  // Retained offsets relative to the saved prompt. No word-completion signal.
  const at=offset=>prompt.at+offset;
  t.mock.method(Date,'now',()=>at(14432));
  await f.observe({type:'speech-update',role:'assistant',status:'started',turn:2,timestamp:at(294)});
  for (const offset of [295,297]) {
    await f.observe({type:'assistant.speechStarted',source:'model',text:prompt.text,turn:2,timestamp:at(offset)});
  }
  for (const [offset,role,status] of [[12201,'assistant','stopped'],
    [13305,'user','started'],[13946,'user','stopped']]) {
    await f.observe({type:'speech-update',role,status,turn:2,timestamp:at(offset)});
  }
  f.rows.push({role:'bot',message:inboundTerms,time:at(1095),endTime:at(12995)},
    {role:'user',message:'Yes.',time:at(13925),endTime:at(14325)});
  await f.observe({type:'conversation-update',artifact:{messages:f.rows},timestamp:at(14208)});
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'Yes.',timestamp:at(14210)});
  const body=untimed({call:f.call,messages:f.rows});
  const short=await run(f,body);
  assert.equal(short.text,'Would you like to continue with those prices?');
  assert.equal(short.reason,'pricing_question_needed');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal((await run(f,body)).text,'');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  const accepted=await f.input('Yes.');
  assert.equal(accepted.row.pending.field,'name');
  assert.equal(accepted.row.fields.pricingDiscussed,true);
  assert.equal(f.posts.length,0);
});

async function inboundPriceBody(f,line,options={}) {
  const body=await f.prepare('Yes.',{questionTransform:q=>line??q,...options});
  await f.observe({type:'speech-update',role:'assistant',status:'started',
    turn:f.rows.length-1,timestamp:f.rows.at(-2).time});
  return untimed(body);
}

test('inbound pricing recognizes the start of the fixed question without treating it as approval',async()=>{
  const f=await inboundPricing();
  const result=await run(f,await inboundPriceBody(f,inboundTerms+' Would you like to cont'));
  assert.equal(result.reason,'pricing_question_needed');
  assert.equal(result.row.fields.pricingDiscussed,undefined);
  assert.equal((await f.input('No.')).reason,'pricing_declined');
  assert.equal(f.posts.length,0);
});

test('inbound pricing advances once when timed history has the whole question',async()=>{
  const f=await inboundPricing();
  const body=await inboundPriceBody(f,inboundTerms+' Would you like to continue?');
  body.messages.at(-2).message=inboundTerms;
  assert.equal((await run(f,body)).row.pending.field,'name');
  assert.ok((await run(f,body)).duplicate);
  assert.equal(f.posts.length,0);
});

test('inbound pricing accepts one yes when playback independently proves the whole question',async()=>{
  const f=await inboundPricing(), prompt=state(f).pending;
  const body=await inboundPriceBody(f,inboundTerms);
  const totalWords=prompt.text.split(/\s+/).length;
  await f.observe({type:'assistant.speechStarted',source:'model',text:prompt.text,turn:f.rows.length-1,
    timestamp:f.rows.at(-2).time+1,timing:{type:'word-progress',wordsSpoken:totalWords,totalWords}});
  assert.equal((await run(f,body)).row.pending.field,'name');
  assert.equal(f.posts.length,0);
});

for(const [label,line,options] of [
  ['changed hourly rate',inboundTerms.replace('80 dollars per hour','90 dollars per hour')],
  ['omitted condition',inboundTerms.replace('Parts are extra. ','')],
  ['different question',inboundTerms+' Would you like a text?'],
  ['interruption',inboundTerms,{interrupted:true}],
  ['changed speech',inboundTerms,{speechTransform:q=>q.replace('eight hundred','eight')}],
])test('inbound pricing refuses script association on '+label,async()=>{
  const f=await inboundPricing();
  const body=await inboundPriceBody(f,line,options);
  await assert.rejects(run(f,body),e=>[pending.code,mismatch.code].includes(e.code));
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('inbound pricing never fills a word inside a charge from live history',async()=>{
  const f=await inboundPricing(), body=await inboundPriceBody(f);
  body.messages.at(-2).message=body.messages.at(-2).message.replace('eight hundred','eight');
  await assert.rejects(run(f,body),mismatch);
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

// Relative word times from the inbound retest. The final "Yes." contained a
// second, partial "Yes." and the provider's model history joined the two.
// Webhook times are synthetic. Keep them independent of the word intervals.
async function inboundPriceCopies(t,{clipped=false,form='merged',copy='Yes.',offset=20,omitCopy=false}={}) {
  const f=await inboundPricing(), prompt=state(f).pending;
  const at=ms=>prompt.at+ms;
  t.mock.method(Date,'now',()=>at(14500));
  for (const [ms,event] of [
    [300,{type:'speech-update',role:'assistant',status:'started'}],
    [310,{type:'assistant.speechStarted',text:prompt.text,source:'model'}],
    [11100,{type:'speech-update',role:'assistant',status:'stopped'}],
    [11800,{type:'speech-update',role:'user',status:'started'}],
    [12500,{type:'speech-update',role:'user',status:'stopped'}],
  ]) await f.observe({...event,turn:3,timestamp:at(ms)});
  const line=inboundTerms+(clipped?'':' Would you like to continue?');
  const answer={role:'user',message:'Yes.',time:at(12220.002),endTime:at(12700)};
  f.rows.push({role:'bot',message:line,time:at(500),endTime:at(11380)},answer,
    {role:'user',message:copy,time:at(12220.002+offset),endTime:at(12640+offset-20),
      metadata:{transcriptType:'partial'}});
  const messages=omitCopy?f.rows.slice(0,-1):f.rows;
  await f.observe({type:'conversation-update',artifact:{messages},timestamp:at(12900)});
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'Yes.',timestamp:at(12902)});
  const split=untimed({call:f.call,messages:f.rows});
  const single=structuredClone(split);
  single.messages.pop();
  const merged=structuredClone(single);
  merged.messages.at(-1).message+=' '+copy;
  return {f,body:{merged,single,split}[form],copies:[merged,single,split]};
}

for (const form of ['merged','split','single']) test('inbound nested pricing yes advances once / '+form,async t=>{
  const {f,body,copies}=await inboundPriceCopies(t,{form});
  const result=await run(f,body);
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.audit.at(-1).decision.rule,'pricing_accepted');
  for (const repeat of copies) assert.equal((await run(f,repeat)).duplicate,true);
  assert.equal(state(f).revision,result.row.revision);
  assert.equal(f.posts.length,0);
});

test('nested yes cannot supply a missing approval question',async t=>{
  const {f,body,copies}=await inboundPriceCopies(t,{clipped:true});
  assert.equal((await run(f,body)).text,'Would you like to continue with those prices?');
  for (const repeat of copies) assert.equal((await run(f,repeat)).text,'');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal((await f.input('No.')).reason,'pricing_declined');
  assert.equal(f.posts.length,0);
});

for (const [label,options] of [
  ['conflicting answer',{copy:'No.'}],['separate speech',{offset:550}],
  ['only partial overlap',{offset:150}],['different wording',{copy:'Okay.'}],
  ['missing final',{}],['changed hourly rate',{}],['second final',{}],['interruption',{}]
]) test('inbound pricing rejects uncertain copies / '+label,async t=>{
  const {f,body}=await inboundPriceCopies(t,options);
  const events=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
  if (label==='missing final') delete events.final;
  if (label==='changed hourly rate') body.messages.at(-2).message=inboundTerms.replace('80 dollars per hour','90 dollars per hour');
  if (label==='second final') await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'Yes.'});
  if (label==='interruption') await f.observe({type:'user-interrupted'});
  await assert.rejects(run(f,body),e=>[pending.code,mismatch.code].includes(e.code));
  assert.equal(state(f).pending.field,'pricingApproval');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('a doubled model answer without a timed copy only asks for fresh approval',async t=>{
  const {f,body}=await inboundPriceCopies(t,{omitCopy:true});
  const result=await run(f,body);
  assert.equal(result.text,'Would you like to continue with those prices?');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal((await f.input('Yes.')).row.pending.field,'name');
  assert.equal(f.posts.length,0);
});

test('a caller warning overrides nested pricing copies',async t=>{
  const {f,body}=await inboundPriceCopies(t);
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'I see smoke.'});
  const result=await run(f,body);
  assert.equal(result.reason,'safety_stop');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

// The first live request appended the safety answer to the job. Replay the
// separate provider events and word times relative to a synthetic call start.
async function inboundSafetyReply(t,answer='No.') {
  const f=fixture(77);
  f.context.turnPolicy=2;
  f.context.controlledPolicy.directSafety=true;
  Object.assign(f.context.controlledPolicy.pricing,{repairVisitFee:'800',repairHourlyRate:'80'});
  const start=Date.now()-42000;
  let now=13557;
  t.mock.method(Date,'now',()=>start+now);
  const say=(role,message,from,to)=>f.rows.push({role,message,time:start+from,endTime:start+to});
  const observe=(ms,event)=>f.observe({...event,timestamp:start+ms});
  const history=ms=>observe(ms,{type:'conversation-update',artifact:{messages:structuredClone(f.rows)}});
  const final=(ms,transcript)=>observe(ms,{type:'transcript',role:'user',transcriptType:'final',transcript});
  say('bot','How can we help you today?',1520,10920);
  say('user','Yes. I need a ceiling fan repair.',11700.001,13540.001);
  await history(13079);
  await final(13082,f.rows.at(-1).message);
  const question=(await run(f,untimed({call:f.call,messages:f.rows}))).text;
  assert.equal(question,'Is there an electrical safety concern right now?');
  now=20140;
  await observe(13928,{type:'speech-update',role:'assistant',status:'started',turn:1});
  await observe(13978,{type:'assistant.speechStarted',source:'unknown',text:question,turn:1});
  await observe(16578,{type:'speech-update',role:'assistant',status:'stopped',turn:1});
  await final(18152,answer);
  say('bot',question,15110,17350);
  say('user',answer,18150.002,18470.001);
  await history(18893);
  const full={call:f.call,messages:structuredClone(f.rows)};
  return {f,full,body:foldLast(full),observe,history,final,say,setTime:ms=>{now=ms;}};
}

test('444 inbound folded safety no uses the single recorded answer and both redeliveries stay silent',async t=>{
  const {f,body,full}=await inboundSafetyReply(t);
  const result=await run(f,body);
  assert.equal(result.row.fields.safetyConcern,'none');
  assert.equal(result.row.pending.field,'pricingApproval');
  assert.equal(result.message.messages.at(-1).content,'Yes. I need a ceiling fan repair. No.');
  assert.equal(result.message.artifact.messages.at(-1).content,'No.');
  for (const repeat of [body,full]) assert.equal((await run(f,repeat)).duplicate,true);
  assert.equal(state(f).revision,2);
  assert.equal(f.posts.length,0);
});

for(const answer of ['Yes.','No, there are sparks.']) test('inbound folded safety stop / '+answer,async t=>{
  const {f,body}=await inboundSafetyReply(t,answer);
  const result=await run(f,body);
  assert.equal(result.reason,'safety_stop');
  assert.equal(result.row.fields.safetyConcern,'reported_hazard');
  assert.equal(f.posts.length,0);
});

for (const [label,alter] of [
  ['different job',(_,b)=>b.messages.at(-1).message='I need new lights. No.'],
  ['different answer',(_,b)=>b.messages.at(-1).message='Yes. I need a ceiling fan repair. Yes.'],
  ['wrong question',s=>s.history.at(-2).content='Are you ready?'],
  ['missing playback',s=>s.events=s.events.filter(e=>e.type!=='assistant.speechStarted')],
  ['interruption',s=>s.events.push({type:'user-interrupted',timestamp:s.final.timestamp-1})],
  ['second final',s=>s.events.push({type:'transcript',timestamp:s.final.timestamp-1,text:'Yes.'})],
  ['missing final',s=>delete s.final],
  ['late stop',s=>s.events.find(e=>e.status==='stopped').timestamp=s.final.timestamp],
  ['early final',s=>s.events.find(e=>e.type==='transcript').timestamp=s.final.timestamp=Math.floor(s.history.at(-1).time)-1],
  ['no prior operation',(_,__,row)=>row.operations=[]],
  ['different route',(_,__,row)=>delete row.pending.directSafety],
  ['stale answer',s=>s.historyAt=Math.floor(s.history.at(-1).time)-1],
  ['overlap',s=>s.history.at(-2).endTime=s.history.at(-1).time+1],
]) test('inbound folded safety stays unconfirmed / '+label,async t=>{
  const {f,body}=await inboundSafetyReply(t);
  alter(f.stub.rows.get(runtime.eventKey(f.call.id)).data,body,state(f));
  await assert.rejects(run(f,body),pending);
  assert.equal(state(f).fields.safetyConcern,undefined);
  assert.equal(state(f).pending.field,'safetyConcern');
  assert.equal(f.posts.length,0);
});

// #447. The caller stopped 66 ms before the first word timestamp.
async function safety447(t) {
  const f=fixture(77);
  f.context.turnPolicy=2;
  f.context.controlledPolicy.directSafety=true;
  const start=Date.now()-22000;
  let now=14377;
  t.mock.method(Date,'now',()=>start+now);
  const observe=(ms,event)=>f.observe({...event,timestamp:start+ms});
  const history=ms=>observe(ms,{type:'conversation-update',artifact:{messages:structuredClone(f.rows)}});
  const final=(ms,transcript)=>observe(ms,{type:'transcript',role:'user',transcriptType:'final',transcript});
  f.rows.push({role:'bot',message:'How can we help you today?',time:start+1831,endTime:start+11251},
    {role:'user',message:'I need a ceiling fan repair.',time:start+12011.001,endTime:start+13611.001});
  await history(13083);
  await final(13086,f.rows.at(-1).message);
  const question=(await run(f,untimed({call:f.call,messages:f.rows}))).text;
  now=21279;
  await observe(14721,{type:'speech-update',role:'assistant',status:'started',turn:1});
  await observe(14723,{type:'assistant.speechStarted',source:'unknown',text:question,turn:1});
  await observe(17223,{type:'speech-update',role:'assistant',status:'stopped',turn:1});
  await observe(18564,{type:'speech-update',role:'user',status:'started',turn:1});
  await observe(19125,{type:'speech-update',role:'user',status:'stopped',turn:1});
  f.rows.push({role:'bot',message:question,time:start+15901,endTime:start+18221},
    {role:'user',message:'No.',time:start+19190.999,endTime:start+19590.999});
  await history(19229);
  await final(19232,'No.');
  await history(19848);
  const full={call:f.call,messages:structuredClone(f.rows)};
  return {f,full,body:foldLast(full),stream:f.stub.rows.get(runtime.eventKey(f.call.id)).data};
}

test('447 one folded safety no after playback advances once despite separate clocks',async t=>{
  const {f,body,full}=await safety447(t);
  const result=await run(f,body);
  assert.equal(result.row.fields.safetyConcern,'none');
  assert.equal(result.row.pending.field,'pricingApproval');
  for(const copy of [body,full]) assert.equal((await run(f,copy)).duplicate,true);
  assert.equal(f.posts.length,0);
});

for(const [label,alter] of [
  ['overlap',s=>s.events.find(e=>e.role==='user'&&e.status==='started').timestamp=s.history.at(-2).endTime-1],
  ['missing caller start',s=>s.events=s.events.filter(e=>e.role!=='user'||e.status!=='started')],
  ['late final',s=>s.events.find(e=>e.timestamp===s.final.timestamp).timestamp=s.final.timestamp=Math.ceil(s.history.at(-1).endTime)+1],
  ['second final',s=>s.events.push({type:'transcript',timestamp:s.final.timestamp-1,text:'No.'})],
  ['interrupted',s=>s.events.push({type:'user-interrupted',timestamp:s.final.timestamp-1})],
]) test('447 folded safety still needs one unambiguous turn / '+label,async t=>{
  const {f,body,stream}=await safety447(t);
  alter(stream);
  await assert.rejects(run(f,body),pending);
  assert.equal(state(f).fields.safetyConcern,undefined);
  assert.equal(f.posts.length,0);
});

// The pricing request itself had one yes, without the tail of the question.
// The caller stop led the first word timestamp by 49.002 ms. Test both timed
// transcript lengths since the final call record also held a nested partial.
async function inboundPriceClock(t,{stop=40371,partial=false,clipped=false}={}) {
  const {f,body,observe,history,final,say,setTime}=await inboundSafetyReply(t);
  const price=await run(f,body);
  setTime(40537);
  for(const [ms,event] of [
    [27515,{type:'speech-update',role:'assistant',turn:3,status:'started'}],
    [27564,{type:'assistant.speechStarted',source:'unknown',turn:3,text:price.text}],
    [27565,{type:'assistant.speechStarted',source:'unknown',turn:3,text:price.text}],
    [38614,{type:'speech-update',role:'assistant',turn:3,status:'stopped'}],
    [39691,{type:'speech-update',role:'user',turn:1,status:'started'}],
    [stop,{type:'speech-update',role:'user',turn:1,status:'stopped'}],
  ]) await observe(ms,event);
  say('bot',clipped?inboundTerms:inboundTerms+' Would you like to continue?',28699.999,39580);
  say('user','Yes.',40420.002,40900);
  const request=untimed({call:f.call,messages:f.rows});
  request.messages.at(-2).message=inboundTerms;
  if(partial) say('user','Yes.',40440.002,40840);
  await history(40527);
  await final(40529,'Yes.');
  return {f,request};
}

for(const partial of [false,true]) test('inbound pricing clock advances once / partial '+partial,async t=>{
  const {f,request}=await inboundPriceClock(t,{partial});
  const result=await run(f,request);
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.fields.pricingDiscussed,true);
  assert.equal((await run(f,request)).duplicate,true);
  assert.equal(f.posts.length,0);
});

test('inbound pricing clock cannot substitute for missing question playback',async t=>{
  const {f,request}=await inboundPriceClock(t,{clipped:true});
  assert.equal((await run(f,request)).text,'Would you like to continue with those prices?');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('inbound pricing clock just over 50 ms may only request confirmation',async t=>{
  const {f,request}=await inboundPriceClock(t,{stop:40370});
  const result=await run(f,request);
  assert.equal(result.reason,'pricing_question_needed');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

// Synthetic callers and relative provider times from the two pricing turns.
// Use the question available at decision time, never the later call report.
async function priceReplay(t,call,{gap,complete=call!==446}={}) {
  const f=await inboundPricing(), prompt=state(f).pending;
  const at=ms=>prompt.at+ms;
  t.mock.method(Date,'now',()=>at(15500));
  const [start,first,second,stop,begin,end,qStart,qEnd,aStart,aEnd,update,final] = {
    445:[347,349,350,13042,14008,14888,1561,13871,14791,15431,14988,14990],
    446:[441,443,490,13236,14148,14828,1682,12632,14892,15292,15005,15007],
    447:[353,355,356,12693,13960,14640,1535.999,13776,14906,15306,15063,15066]
  }[call];
  const answer=call===445?'Yes, please.':'Yes.';
  const terms=call===446?inboundTerms.replace('dollars. Labor','dollars Labor'):inboundTerms;
  const line=terms+(complete?' Would you like to continue?':'');
  await f.observe({type:'speech-update',role:'assistant',status:'started',turn:2,timestamp:at(start)});
  for(const ms of [first,second]) await f.observe({type:'assistant.speechStarted',
    source:'unknown',text:prompt.text,turn:2,timestamp:at(ms)});
  await f.observe({type:'speech-update',role:'assistant',status:'stopped',turn:2,timestamp:at(stop)});
  await f.observe({type:'speech-update',role:'user',status:'started',turn:1,timestamp:at(begin)});
  await f.observe({type:'speech-update',role:'user',status:'stopped',turn:1,
    timestamp:at(gap==null?end:aStart-gap)});
  f.rows.push({role:'bot',message:line,time:at(qStart),endTime:at(qEnd)},
    {role:'user',message:answer,time:at(aStart),endTime:at(aEnd)});
  const body={call:f.call,messages:structuredClone(f.rows)};
  await f.observe({type:'conversation-update',artifact:{messages:body.messages},timestamp:at(update)});
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:answer,timestamp:at(final)});
  return {f,body,stream:f.stub.rows.get(runtime.eventKey(f.call.id)).data};
}

test('445 complete pricing accepts once without another question',async t=>{
  const {f,body}=await priceReplay(t,445);
  const result=await run(f,body);
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.fields.pricingDiscussed,true);
  assert.equal((await run(f,body)).duplicate,true);
  assert.equal(f.posts.length,0);
});

for(const reply of ['Yes.','No.']) test('446 clipped pricing and 64 ms gap require fresh assent / '+reply,async t=>{
  const {f,body}=await priceReplay(t,446);
  const result=await run(f,body);
  assert.equal(result.text,'Would you like to continue with those prices?');
  assert.equal(result.row.pending.field,'pricingApproval');
  assert.equal(result.row.fields.pricingDiscussed,undefined);
  assert.equal((await run(f,body)).duplicate,true);
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  const next=await f.input(reply);
  if(reply==='Yes.') {
    assert.equal(next.row.pending.field,'name');
    assert.equal(next.row.fields.pricingDiscussed,true);
  } else {
    assert.equal(next.reason,'pricing_declined');
    assert.equal(next.row.fields.pricingDiscussed,undefined);
  }
  assert.equal(f.posts.length,0);
});

for(const reply of ['Yes.','No.']) test('447 early stop gets a short question and requires a new decision / '+reply,async t=>{
  const {f,body}=await priceReplay(t,447);
  const request=untimed(body);
  request.messages.at(-2).message=inboundTerms;
  const id=state(f).pending.id;
  const result=await run(f,request);
  assert.equal(result.text,'Would you like to continue with those prices?');
  assert.ok(result.row.pending.id!==id);
  assert.equal((await run(f,request)).duplicate,true);
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  const next=await f.input(reply);
  if(reply==='Yes.') assert.equal(next.row.pending.field,'name');
  else assert.equal(next.reason,'pricing_declined');
  assert.equal(next.row.fields.pricingDiscussed,reply==='Yes.'?true:undefined);
  assert.equal(f.posts.length,0);
});

for(const gap of [50,51,250,251,266,500]) test('446 complete question enforces the pricing approval boundary / '+gap,async t=>{
  const {f,body}=await priceReplay(t,446,{gap,complete:true});
  const result=await run(f,body);
  assert.equal(result.row.pending.field,gap===50?'name':'pricingApproval');
  assert.equal(result.row.fields.pricingDiscussed,gap===50?true:undefined);
  if(gap>50) assert.equal(result.reason,'pricing_question_needed');
  assert.equal(f.posts.length,0);
});

for(const mode of ['changed price','missing term','interrupted','missing final','provider failure'])
  test('446 refuses pricing recovery / '+mode,async t=>{
    const {f,body,stream}=await priceReplay(t,446,{gap:266});
    if(mode==='changed price') body.messages.at(-2).message=body.messages.at(-2).message.replace('800','80');
    if(mode==='missing term') stream.history.at(-2).content=stream.history.at(-2).content.replace('Parts are extra. ','');
    if(mode==='interrupted'||mode==='provider failure') stream.events.push({
      type:mode==='interrupted'?'user-interrupted':'provider.failed',timestamp:stream.final.timestamp-500});
    if(mode==='missing final') delete stream.final;
    await assert.rejects(run(f,body),e=>[pending.code,mismatch.code].includes(e.code));
    assert.equal(state(f).fields.pricingDiscussed,undefined);
    assert.equal(f.posts.length,0);
  });

test('446 a verbatim price still requires a fresh yes on clock disagreement',async t=>{
  const {f,body,stream}=await priceReplay(t,446,{gap:251,complete:true});
  body.messages.at(-2).message=stream.history.at(-2).content=state(f).pending.text;
  assert.equal((await run(f,body)).reason,'pricing_question_needed');
  assert.equal(state(f).fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('446 a new hazard takes priority over pricing recovery',async t=>{
  const {f,body}=await priceReplay(t,446);
  await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'There are sparks.'});
  const result=await run(f,body);
  assert.equal(result.reason,'safety_stop');
  assert.equal(result.row.fields.pricingDiscussed,undefined);
  assert.equal(f.posts.length,0);
});

test('inbound pricing waits past 1.2 seconds for delayed playback evidence by default',async t=>{
  const {f,body,stream}=await priceReplay(t,445);
  const index=stream.events.findIndex(e=>e.type==='speech-update' && e.role==='assistant'
    && e.status==='stopped' && e.timestamp===state(f).pending.at+13042);
  assert.ok(index>=0);
  const [stop]=stream.events.splice(index,1);
  const delayed=new Promise(resolve=>setTimeout(resolve,1350)).then(()=>f.observe(stop));
  const [result]=await Promise.all([runtime.run({prisma:f.stub.db,body,authenticated:true,
    readContext:f.readContext,env:f.env,send:f.sender}),delayed]);
  assert.equal(result.row.pending.field,'name');
  assert.equal(result.row.fields.pricingDiscussed,true);
  assert.equal(f.posts.length,0);
});

// #445: the untimed request joined the callback answer to the caller's
// name, then joined a second yes to the first. Replay both provider clocks
// with synthetic details and independently recorded speech and finals.
async function inboundCallback() {
  const f=await inboundPricing();
  await f.input('Yes, please.');
  await f.input('Sam.');
  assert.equal(state(f).pending.field,'callbackNumber');
  return f;
}

async function callbackReplay(t,{retry=false,first='Yes. They can.',conflict=false,interrupted=false}={}) {
  const f=await inboundCallback(), prompt=state(f).pending;
  const base=prompt.at-42109;
  let now=base+48598;
  t.mock.method(Date,'now',()=>now);
  const event=(type,at,fields)=>f.observe({type,timestamp:base+at,...fields});
  const history=(at,messages)=>event('conversation-update',at,{artifact:{messages:structuredClone(messages)}});
  async function attempt(turn,answer,[start,speech,stop,q0,q1,a0,a1,final,update]) {
    await event('speech-update',start,{role:'assistant',status:'started',turn});
    await event('assistant.speechStarted',speech,{source:'unknown',turn,text:prompt.text});
    if (interrupted) await event('user-interrupted',speech+10,{});
    await event('speech-update',stop,{role:'assistant',status:'stopped',turn});
    await history(final-2,f.rows);
    await event('transcript',final,{role:'user',transcriptType:'final',transcript:answer});
    f.rows.push({role:'bot',message:prompt.text,time:base+q0,endTime:base+q1},
      {role:'user',message:answer,time:base+a0,endTime:base+a1});
    if (conflict) await history(final+1,[...f.rows.slice(0,-1),{...f.rows.at(-1),message:'No.'}]);
    if (update) await history(update,f.rows);
    return foldLast({call:f.call,messages:f.rows});
  }
  const body=await attempt(4,first,[42706,42755,45016,43986,45986,46886,47686,47316,retry?0:47355]);
  if (!retry) return {f,body};
  // Hold back the first complete history to force the real retry path.
  await assert.rejects(run(f,body),pending);
  now=base+54073;
  return {f,body:await attempt(5,'Yes.',[49031,49032,50781,50266,51946,52815.998,53216,52874,53595])};
}

for (const mode of ['folded','retry','complete first']) test('445 callback advances once / '+mode,async t=>{
  const {f,body}=await callbackReplay(t,{retry:mode==='retry'});
  const full={call:f.call,messages:f.rows};
  const result=await run(f,mode==='complete first'?full:body);
  assert.equal(result.row.callbackConfirmed,true);
  assert.equal(result.row.pending.field,'streetAddress');
  assert.equal(result.row.audit.at(-1).decision.rule,'callback_assent_accepted');
  assert.equal((await run(f,body)).duplicate,true);
  assert.equal((await run(f,full)).duplicate,true);
  for (const reply of ['123 Main Street','Grimsby','Next week','After lunch','No.','Yes.']) {
    await f.input(reply);
  }
  assert.equal(state(f).pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});

for (const mode of ['conflict','complete conflict','interrupted','missing words','wrong number','conditional','negative','question','retry refusal'])
  test('445 callback rejects / '+mode,async t=>{
    const first=({'wrong number':'Yes, they can call me back on 555 0100.',conditional:'Yes, they can if I approve.',
      negative:"Yes. They can't.",question:'Yes, they can?', 'retry refusal':'No.'})[mode];
    const retry=mode==='retry refusal';
    const {f,body}=await callbackReplay(t,{first,retry,conflict:mode.endsWith('conflict'),interrupted:mode==='interrupted'});
    if (mode==='complete conflict') body.messages=f.rows;
    if (mode==='missing words') body.messages.at(-1).message='Sam. Yes.';
    if (retry) assert.equal((await run(f,body)).reason,'clarification_limit');
    else await assert.rejects(run(f,body),pending);
    assert.notEqual(state(f).callbackConfirmed,true);
    assert.equal(f.posts.length,0);
  });

test('445 callback wording cannot approve prices or texts',async()=>{
  const pricing=await inboundPricing();
  await pricing.input('Yes. They can.');
  assert.notEqual(state(pricing).pricingDone,true);
  const f=await inboundCallback();
  for (const reply of ['Yes, they can call me back.','123 Main Street','Grimsby','Next week','After lunch','No.','Yes.'])
    await f.input(reply);
  assert.equal(state(f).pending.field,'permission');
  await f.input('Yes. They can.');
  assert.equal(state(f).pending.field,'permission');
  assert.equal(f.posts.length,0);
});

test('445 an explicit callback refusal still stops the request',async()=>{
  const f=await inboundCallback();
  assert.equal((await f.input('No.')).reason,'callback_declined');
  assert.notEqual(state(f).callbackConfirmed,true);
  assert.equal(f.posts.length,0);
});

test('445 a missing callback final never authorizes the incoming number',async()=>{
  const f=await inboundCallback();
  const body=await f.prepare('Yes. They can.',{final:false});
  await assert.rejects(run(f,foldLast(body)),pending);
  assert.notEqual(state(f).callbackConfirmed,true);
  assert.equal(f.posts.length,0);
});

// Synthetic follow-through after the inbound callback question.
async function atLocation() {
  const f=await inboundCallback();
  await f.input('Yes. They can.');
  assert.equal(state(f).pending.field,'streetAddress');
  return f;
}

for (const number of ['280','2 80','28 0','2 8 0','280.','two eighty','two-eighty','two eight zero',
  'two hundred and eighty','two hundred eighty']) test('inbound house number / '+number,async()=>{
  const f=await atLocation();
  const result=await f.input(number+' Maple Street Grimsby.');
  assert.equal(result.row.fields.streetAddress,'280 Maple Street');
  assert.equal(result.row.fields.city,'Grimsby');
  assert.equal(result.row.pending.field,'preferredStartDate');
  assert.equal(f.posts.length,0);
});

for (const [first,second,missing] of [
  ['280.','Maple Street.',/street name/i],
  ['Maple Street.','Two eighty.',/house number/i],
  ['280 Street.','Maple.',/street name/i],
  ['280 Street.','Maple Street.',/street name/i]
]) test('inbound address pieces / '+first+' / '+second,async()=>{
  const f=await atLocation();
  const partial=await f.input(first);
  assert.match(partial.text,missing);
  assert.equal(partial.row.fields.streetAddress,undefined);
  assert.equal(partial.row.pending.field,'streetAddress');
  const result=await f.input(second);
  assert.equal(result.row.fields.streetAddress,'280 Maple Street');
  assert.equal(result.row.pending.field,'city');
  assert.equal(result.row.locationParts,undefined);
  assert.equal(f.posts.length,0);
});

test('inbound address keeps an explicit town and unit when the name is missing',async()=>{
  const f=await atLocation();
  const first=await f.input('280 Street, unit 2 in Grimsby.');
  assert.match(first.text,/street name/i);
  const result=await f.input('Maple Street.');
  assert.equal(result.row.fields.streetAddress,'280 Maple Street, unit 2');
  assert.equal(result.row.fields.city,'Grimsby');
  assert.equal(result.row.pending.field,'preferredStartDate');
});

test('inbound repeated address misses retain only verified parts, even after a provider retry',async()=>{
  const f=await atLocation();
  await f.input('280.');
  for (const reply of ['Pardon?','Uh.','What do you mean?']) {
    const attempt=await f.input(reply);
    assert.equal(attempt.endCall,false);
    assert.equal(attempt.row.pending.field,'streetAddress');
    assert.equal(attempt.row.fields.streetAddress,undefined);
    assert.match(attempt.text,/street name/i);
  }
  for (const reply of ['Oak Street.','King Street.']) {
    const bad=await f.prepare(reply,{observed:false});
    const result=await run(f,foldLast(bad));
    assert.equal(result.endCall,false);
    assert.equal(result.row.fields.streetAddress,undefined);
  }
  const final=await f.input('Maple Street.');
  assert.equal(final.row.fields.streetAddress,'280 Maple Street');
  assert.equal(final.row.pending.field,'city');
  assert.equal(f.posts.length,0);
});

test('inbound folded address, date, time and no additions reach one full readback',async()=>{
  const f=await atLocation();
  for (const [answer,field] of [['280.','streetAddress'],['Maple Street Grimsby.','preferredStartDate'],
    ['Monday?','bestCallbackTime'],['After three?','additions'],["No, that's all.",'recap']]) {
    const full=await f.prepare(answer), short=foldLast(full);
    const result=await run(f,short);
    assert.equal(result.row.pending.field,field);
    assert.equal((await run(f,full)).duplicate,true);
    assert.equal((await run(f,short)).duplicate,true);
  }
  assert.match(state(f).pending.text,/280 Maple Street in Grimsby\. Your preferred start is Monday\. Callback, After three\. Is that correct\?/);
  assert.equal(state(f).fields.message,undefined);
  assert.equal(f.posts.length,0);
});

test('inbound split preferences require a verified recap and separate consent, once only',async()=>{
  const f=await atLocation();
  for (const [answer,field] of [['280 Maple Street, Grimsby, Ontario.','preferredStartDate'],
    ['Next.','preferredStartDate'],['Week.','bestCallbackTime'],['After.','bestCallbackTime'],
    ['Lunch.','additions'],['Nothing else.','recap'],["Yes, that's right.",'permission']]) {
    const result=await f.input(answer);
    assert.equal(result.row.pending.field,field);
    assert.equal(f.posts.length,0);
  }
  const consent=await f.prepare('Yes. You may.');
  await run(f,consent);
  sent(f);
  for (const post of f.posts) {
    assert.match(post.Body,/Location: 280 Maple Street, Grimsby/);
    assert.match(post.Body,/Preferred start date: Next Week/i);
    assert.match(post.Body,/Preferred callback: After Lunch/i);
    assert.doesNotMatch(post.Body,/nothing else/i);
  }
  assert.equal((await run(f,consent)).duplicate,true);
  sent(f);
});

test('inbound corrections during text permission require a fresh full readback',async()=>{
  const f=await atLocation();
  for (const reply of ['280 Maple Street in Grimsby.','Tomorrow.','Anytime.','Yes.',
    'Please use the side door.','Yes.']) await f.input(reply);
  assert.equal(state(f).pending.field,'permission');
  await f.input('Actually, the address is 275 Street in Welland.');
  assert.equal(state(f).pending.field,'streetAddress');
  assert.equal(state(f).confirmedDetails,undefined);
  const edit=await f.input('Oak.');
  assert.equal(edit.row.pending.field,'recap');
  assert.match(edit.text,/275 Oak Street in Welland/);
  assert.match(edit.text,/side door/);
  assert.doesNotMatch(edit.text,/Maple|Grimsby|May I text/);
  await f.input('Yes.');
  assert.equal(state(f).pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});

test('inbound ambiguous locations re-ask and spelling can supply the city',async()=>{
  const f=await atLocation();
  for (const reply of ['280 Maple Street or 275 Oak Street.','280 or 275.','Maybe.']) {
    const result=await f.input(reply);
    assert.equal(result.row.pending.field,'streetAddress');
    assert.equal(result.endCall,false);
  }
  await f.input('280 Maple Street in Grinsby.');
  assert.equal(state(f).pending.field,'city');
  await f.input('Grinsby.');
  assert.equal(state(f).pending.field,'city');
  const result=await f.input('G R I M S B Y.');
  assert.equal(result.row.fields.city,'Grimsby');
  assert.equal(result.row.pending.field,'preferredStartDate');
});

for (const [answer,reason] of [['There are sparks.','safety_stop'],['Stop.','caller_cancelled'],
  ["I don't want to share my address.",'detail_declined'],['Do not text me.','text_permission_declined']])
  test('inbound partial address respects / '+reason,async()=>{
    const f=await atLocation();
    await f.input('Two eighty.');
    const result=await f.input(answer);
    assert.equal(result.endCall,true);
    assert.equal(result.reason,reason);
    assert.equal(result.row.fields.streetAddress,undefined);
    assert.equal(f.posts.length,0);
  });

test('inbound joined approvals never confirm the readback or grant text permission',async()=>{
  const f=await atLocation();
  for (const answer of ['280 Maple Street, Grimsby.','Monday.','After lunch.','No.']) await f.input(answer);
  const recap=state(f).pending.text;
  await assert.rejects(run(f,foldLast(await f.prepare('Yes.'))),pending);
  const repeated=await run(f,foldLast(await f.prepare('Yes.')));
  assert.equal(repeated.text,recap);
  assert.equal(repeated.row.confirmedDetails,undefined);
  await f.input('Yes.');
  assert.equal(state(f).pending.field,'permission');
  await assert.rejects(run(f,foldLast(await f.prepare('Yes.'))),pending);
  assert.equal(state(f).pending.field,'permission');
  assert.equal((await f.input('No.')).reason,'text_permission_declined');
  assert.equal(f.posts.length,0);
});

test('inbound caller can change their mind about adding a note',async()=>{
  const f=await atLocation();
  for (const answer of ['280 Maple Street.','Grimsby?','Monday morning?','After 3?','Yes.']) await f.input(answer);
  assert.equal(state(f).pending.field,'additionText');
  const result=await f.input("No, that's it.");
  assert.equal(result.row.pending.field,'recap');
  assert.equal(result.row.fields.message,undefined);
  assert.match(result.text,/Monday morning\. Callback, After 3\./);
  assert.equal(f.posts.length,0);
});

test('inbound a mismatched folded street cannot replace a verified number',async()=>{
  const f=await atLocation();
  await f.input('280.');
  const body=foldLast(await f.prepare('Maple Street.'));
  body.messages.at(-1).message='280. Oak Street.';
  await assert.rejects(run(f,body),pending);
  assert.equal(state(f).fields.streetAddress,undefined);
  const result=await f.input('Maple Street.');
  assert.equal(result.row.fields.streetAddress,'280 Maple Street');
  assert.equal(f.posts.length,0);
});

test('inbound ambiguous number across turns asks before joining any digits',async()=>{
  const f=await atLocation();
  await f.input('2.');
  const check=await f.input('80 Maple Street in Grimsby.');
  assert.equal(check.row.fields.streetAddress,undefined);
  assert.match(check.text,/house number/i);
  const result=await f.input('280.');
  assert.equal(result.row.fields.streetAddress,'280 Maple Street');
  assert.equal(result.row.fields.city,'Grimsby');
  assert.equal(f.posts.length,0);
});

test('inbound split answer cannot silently replace a disputed address with a guessed town',async()=>{
  const f=await atLocation();
  for (const reply of ['280 Maple Street in Grimsby.','Next week.','After lunch.','No.','Yes.'])
    await f.input(reply);
  await f.input('Actually, the address is 275 Street in Grinsby.');
  const edit=await f.input('Oak Street.');
  assert.equal(edit.row.pending.field,'city');
  assert.equal(edit.row.fields.city,undefined);
  const readback=await f.input('Welland.');
  assert.equal(readback.row.pending.field,'recap');
  assert.match(readback.text,/275 Oak Street in Welland/);
  assert.equal(f.posts.length,0);
});

async function atInboundRecap() {
  const f=await atLocation();
  for (const reply of ['Two eighty Maple Street Grimsby.','Next week.','After lunch.','No.']) await f.input(reply);
  assert.equal(state(f).pending.field,'recap');
  return f;
}

for (const answer of ['Yes. It is.',"Yes, everything's correct.","That's all correct."])
  test('inbound explicit details answer only advances to text permission / '+answer, async()=>{
    const f=await atInboundRecap();
    const result=await f.input(answer);
    assert.equal(result.row.pending.field,'permission');
    assert.equal(result.row.audit.at(-1).decision.rule,'details_confirmed');
    assert.equal(f.posts.length,0);
    const retry=await f.input(answer);
    assert.equal(retry.row.pending.field,'permission');
    assert.match(retry.text,/Please say yes or no\. May I text the business these details and send you a confirmation\?/);
    assert.equal(f.posts.length,0);
    assert.equal((await f.input('No.')).reason,'text_permission_declined');
    assert.equal(f.posts.length,0);
  });

for (const mode of ['wrong playback','missing stop','interruption','objection','conditional','rising'])
  test('inbound unverified details cannot advance / '+mode,async()=>{
    const f=await atInboundRecap();
    const answer=mode==='conditional'?'Yes, it is but the city is wrong.':mode==='rising'?'Yes, it is?':'Yes, it is.';
    const body=await f.prepare(answer,{speechTransform:q=>mode==='wrong playback'?q.replace('280','290'):q});
    const stream=f.stub.rows.get(runtime.eventKey(f.call.id)).data;
    const at=body.messages.at(-1).time;
    if (mode==='missing stop') stream.events=stream.events.filter(e=>e.timestamp<state(f).pending.at || e.status!=='stopped');
    if (mode==='interruption') await f.observe({type:'user-interrupted',timestamp:at-1});
    if (mode==='objection') {
      const conflict=structuredClone(body.messages);
      conflict.at(-1).message='No.';
      await f.observe({type:'conversation-update',timestamp:at,artifact:{messages:conflict}});
    }
    const result=await run(f,body);
    assert.equal(result.row.pending.field,'recap');
    assert.equal(result.row.confirmedDetails,undefined);
    assert.equal(f.posts.length,0);
  });

for (const gap of [0,266]) test('447 price timing recovery never applies to SMS consent / '+gap,async()=>{
  const f=await atInboundRecap();
  await f.input('Yes, it is.');
  assert.equal(state(f).pending.field,'permission');
  const body=await f.prepare('Yes.',{observed:false});
  const question=body.messages.at(-2), answer=body.messages.at(-1);
  answer.time=question.endTime+800;
  answer.endTime=answer.time+400;
  await f.observe({type:'speech-update',role:'assistant',status:'started',
    turn:body.messages.length-1,timestamp:question.time});
  await f.observe({type:'speech-update',role:'user',status:'started',turn:1,timestamp:question.endTime+100});
  await f.observe({type:'speech-update',role:'user',status:'stopped',turn:1,timestamp:answer.time-gap});
  await deliver(f,body,true);
  const result=await run(f,body);
  if(!gap) sent(f);
  else {
    assert.equal(result.row.pending.field,'permission');
    assert.equal(f.posts.length,0);
  }
});

test('inbound ambiguous SMS reply gets one clear full question and requires new consent',async()=>{
  const f=await atInboundRecap();
  await f.input('Yes, it is.');
  const retry=await f.input('Yes, you can.');
  assert.equal(retry.row.pending.field,'permission');
  assert.match(retry.text,/Please say yes or no\. May I text the business these details and send you a confirmation\?/);
  assert.equal(f.posts.length,0);
  const body=await f.prepare('Yes, please.');
  await run(f,body);
  sent(f);
  assert.equal((await run(f,body)).duplicate,true);
  sent(f);
});
