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
