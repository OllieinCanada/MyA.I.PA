'use strict';
// Synthetic replay of call 361. No real numbers, credentials or network.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const runtime=require('../server/controlledCallRuntime');
const {fixture,installation}=require('./helpers/controlled-call-fixture');
const state=f=>f.stub.rows.get(runtime.keyFor(f.call.id)).data;
const run=(f,body)=>runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,
  env:f.env,send:f.sender,waitMs:0});
const pending={code:'controlled_final_transcript_pending'};
const untimed=body=>({call:body.call,messages:body.messages.map(({role,message})=>({role,message}))});
function fold(body) {
  const result=untimed(body);
  const answer=result.messages.pop();
  result.messages.pop();
  result.messages.at(-1).message+=' '+answer.message;
  return result;
}
async function ready(count) {
  const f=fixture();
  f.context.turnPolicy=2;
  for (const answer of installation.slice(0,count)) await f.input(answer);
  return f;
}
async function prepare(f,answer,options={}) {
  const body=await f.prepare(answer,options);
  if (!options.missingStart) await f.observe({type:'speech-update',role:'assistant',
    status:'started',timestamp:body.messages.at(-2).time-1,turn:f.rows.length-1});
  return body;
}
const clip=q=>q.replace(/^Is /,'');
const misheard=q=>q.replace('Synthetic Caller','Synthetic Collar');

for (const consent of [true,false]) test('361 combined timing, additions, corrected spelling and separate consent / '+consent,async()=>{
  const f=await ready(6);
  await f.input('Next week?');
  const time=await prepare(f,'After lunch?');
  const saved=await run(f,fold(time));
  assert.equal(saved.row.fields.preferredStartDate,'Next week');
  assert.equal(saved.row.fields.bestCallbackTime,'After lunch');
  assert.equal(saved.row.audit.at(-1).input,'After lunch?');
  assert.equal(saved.row.pending.field,'additions');
  assert.equal((await run(f,time)).duplicate,true);
  const extra=await prepare(f,'No.',{questionTransform:clip});
  const recap=await run(f,fold(extra));
  assert.equal(recap.row.audit.at(-1).decision.rule,'no_additions');
  assert.match(recap.text,/Callback, After lunch\./);
  assert.equal((await run(f,extra)).duplicate,true);
  await f.input('Actually, the city is Thorold.');
  const spelling=await prepare(f,'The spelling is t h o r o l d.',{questionTransform:misheard});
  const short=await run(f,untimed(spelling));
  assert.equal(short.text,'Thanks, the city spelling matches. Are all the details correct?');
  assert.equal(short.row.fields.city,'Thorold');
  assert.equal((await f.input('Yes.')).row.pending.field,'permission');
  assert.equal(f.posts.length,0);
  const result=await f.input(consent?'Yes, you may.':'No.');
  assert.deepEqual(f.posts.map(p=>p.To).sort(),consent?[f.call.customer.number,f.context.owner].sort():[]);
  assert.equal(result.row.audit.at(-1).decision.rule,consent?'fresh_permission':'text_permission_declined');
});

for (const value of ['After lunch?','Tomorrow?','This afternoon?','Before lunch?']) {
  test('361 timed scheduling answer survives a folded retry / '+value,async()=>{
    const f=await ready(7);
    const first=untimed(await prepare(f,value));
    first.messages.at(-1).message='Unclear.';
    await assert.rejects(run(f,first),pending);
    const retry=await prepare(f,value.replace('?','.'));
    const result=await run(f,fold(retry));
    assert.equal(result.row.pending.field,'additions');
    assert.equal(result.row.fields.bestCallbackTime,value.replace('?','.'));
    assert.equal(f.posts.length,0);
  });
}
for (const value of ['Can you call after lunch?','Before lunch or after lunch?','Maybe after lunch?','After lunch? No.']) {
  test('361 no inference from uncertain timing / '+value,async()=>{
    const f=await ready(7);
    await assert.rejects(run(f,fold(await prepare(f,value))),pending);
    assert.equal(state(f).fields.bestCallbackTime,undefined);
  });
}
test('361 conflicting preferences remain unresolved',async()=>{
  const f=await ready(7);
  const first=untimed(await prepare(f,'After lunch?'));
  first.messages.at(-1).message='Unclear.';
  await assert.rejects(run(f,first),pending);
  const retry=await prepare(f,'Before lunch.');
  assert.equal((await run(f,fold(retry))).reason,'preference_unavailable');
  assert.equal(state(f).fields.bestCallbackTime,'Not provided');
});
for (const mode of ['interrupted','missing start','wrong speech','missing final','different question','contradiction']) {
  test('361 clipped additions require independent playback / '+mode,async()=>{
    const f=await ready(8);
    const body=await prepare(f,'No.',{questionTransform:mode==='different question'?()=> 'Are we done?':clip,
      speechTransform:mode==='wrong speech'?clip:undefined,interrupted:mode==='interrupted',
      missingStart:mode==='missing start',final:mode!=='missing final'});
    const short=fold(body);
    if(mode==='contradiction') short.messages.at(-1).message='After lunch. Yes.';
    await assert.rejects(run(f,short),pending);
    assert.equal(state(f).pending.field,'additions');
    assert.equal(f.posts.length,0);
  });
}
test('361 clipped additions in both transcripts still need exact speech',async()=>{
  const f=await ready(8);
  const q=await prepare(f,'No.',{questionTransform:clip});
  assert.equal((await run(f,q)).row.pending.field,'recap');
});

async function omitted(start,callback) {
  const f=await ready(6);
  await f.input(start?'Skip.':'Next week.');
  await f.input(callback?'Skip.':'After lunch.');
  await f.input('No.');
  await f.input('Actually, the city is Thorold.');
  return f;
}
for (const [start,callback] of [[false,true],[true,false],[true,true]]) {
  for (const spelling of [true,false]) test('361 planned omissions do not veto a verified recap / '+[start,callback,spelling],async()=>{
    const f=await omitted(start,callback);
    const body=await prepare(f,spelling?'The spelling is t h o r o l d.':'Yes.',
      {questionTransform:q=>misheard(q).replace('Callback,','Call back')});
    const result=await run(f,untimed(body));
    assert.equal(result.row.audit.at(-1).decision.rule,spelling?'city_spelling_matched':'details_confirmed');
    if(spelling) assert.equal((await f.input('Yes.')).row.pending.field,'permission');
    assert.equal(f.posts.length,0);
    assert.equal((await f.input('No.')).reason,'text_permission_declined');
    assert.equal(f.posts.length,0);
  });
}
for (const mode of ['wrong city','unexpected placeholder','extra negative','negated question','changed speech','interruption']) {
  test('361 never discard a real conflict / '+mode,async()=>{
    const f=await omitted(false,mode!=='unexpected placeholder');
    const q=await prepare(f,'Yes.',{
      questionTransform:text=>{
        const line=misheard(text);
        if(mode==='wrong city')return line.replace('Thorold','not Thorold');
        if(mode==='unexpected placeholder')return line.replace('After lunch','Not provided');
        if(mode==='extra negative')return line.replace('Next week','not Next week');
        if(mode==='negated question')return line.replace('Is that correct?','Is that incorrect?');
        return line;
      },
      speechTransform:text=>mode==='changed speech'?text.replace('Thorold','Toronto'):text,
      interrupted:mode==='interruption'
    });
    await assert.rejects(run(f,untimed(q)),{code:'controlled_answer_question_mismatch'});
    assert.equal(state(f).confirmedDetails,undefined);
    assert.equal(f.posts.length,0);
  });
}
