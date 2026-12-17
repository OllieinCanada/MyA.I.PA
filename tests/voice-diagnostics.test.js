'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../server/controlledCallRuntime');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const audit = require('../server/callConversationAudit');
const {fixture, installation} = require('./helpers/controlled-call-fixture');

const latest = f => f.stub.rows.get(runtime.keyFor(f.call.id))?.data;
const decision = f => latest(f).audit.at(-1).decision;
const run = (f, body) => runtime.run({prisma:f.stub.db, authenticated:true, body,
  readContext:f.readContext, env:f.env, send:f.sender, waitMs:0});
async function rejected(f, body, code) {
  const before = structuredClone(latest(f));
  let evidence;
  await assert.rejects(run(f, body), error => {
    evidence = runtime.rejectionEvidence(error)?.rejection;
    return evidence?.code === code;
  });
  assert.deepEqual(latest(f), before);
  assert.deepEqual(f.posts, []);
  return evidence.diagnostics;
}
function safeShape(data) {
  assert.deepEqual(Object.keys(data).sort(), ['version','expectedField','questionSource','reason','playback',
    'speechAt','stopAt','pendingAt','finalAt','historyAt'].sort());
  assert.equal(data.version,1);
  assert.deepEqual(audit.scrub(data), data);
  assert.doesNotMatch(JSON.stringify(data), /synthetic-|Welland|Thorold|fan installation|Is there|5550102/i);
}

test('diagnostic snapshots survive the authenticated route and use handler entry time on both outcomes', async () => {
  const f = fixture();
  let handler, firstRead, receivedAt;
  registerControlledVoice({app:{post:(_path,_auth,fn)=>{handler=fn;}}, prisma:f.stub.db,
    readContext:async call=>{firstRead ??= Date.now(); return f.readContext(call);}, env:f.env,
    logFailure:()=>{}, send:f.sender, captureExchange:async input=>{
      receivedAt = input.receivedAt;
      return audit.captureExchange(input);
    }});
  async function reply(body) {
    firstRead = receivedAt = null;
    const start = Date.now();
    const res = {setHeader(){}, type(){}, status(){return this;}, send(value){return value;}};
    const response = await handler({body, vapiWebhookAuthenticated:true}, res);
    assert.doesNotMatch(response,/diagnostics|questionSource/);
    assert.ok(receivedAt >= start && receivedAt <= firstRead);
    const capture = f.stub.rows.get(audit.keyFor(f.call.id)).data.captures.at(-1);
    assert.equal(Date.parse(capture.receivedAt), receivedAt);
    return capture;
  }
  const first = await reply(await f.prepare(installation[0]));
  const initial = first.database.decision.diagnostics;
  safeShape(initial);
  assert.equal(initial.expectedField,'requestType');
  assert.equal(initial.playback,'unknown');
  const clipped = await f.prepare('No.', {questionTransform:()=> 'Is there an electrical', after:Date.now()+100});
  clipped.diagnostics = {playback:'words_complete', reason:'permission_verified'};
  const second = await reply(clipped);
  assert.equal(second.rejection.rulesVersion,first.database.decision.rulesVersion);
  const d = second.rejection.diagnostics;
  safeShape(d);
  assert.equal(d.expectedField,'safetyConcern');
  assert.equal(d.questionSource,'mismatch');
  assert.equal(d.reason,'question_mismatch');
  assert.equal(d.playback,'segment');
  assert.equal(d.speechAt, clipped.messages.at(-2).time);
  assert.equal(d.stopAt, clipped.messages.at(-2).endTime);
  assert.equal(d.finalAt, clipped.messages.at(-1).endTime);
  assert.equal(d.historyAt, d.finalAt);
  assert.equal(d.pendingAt, latest(f).pending.at);
  assert.equal(second.database.revision, first.database.revision);
  const third = await reply(await f.prepare('No.', {after:d.finalAt+100}));
  assert.equal(third.database.decision.diagnostics.questionSource, 'history');
  assert.equal(third.database.fields.safetyConcern, 'none');
  assert.equal(f.posts.length, 0);
});

test('unconfirmed caller words, contact checks and expired evidence do not inherit a completed question', async () => {
  const f = fixture();
  await f.input(installation[0]);
  for (const [text, reason] of [['No.', 'final_pending'],['Hello?', 'connection_check']]) {
    const d = await rejected(f, await f.prepare(text,{observed:false,after:Date.now()+100}), 'controlled_final_transcript_pending');
    safeShape(d);
    assert.equal(d.reason, reason);
    assert.equal(d.questionSource, 'unchecked');
    assert.equal(d.finalAt, null);
    assert.equal(d.historyAt, null);
  }
  const body = await f.prepare('No.');
  f.stub.rows.get(runtime.eventKey(f.call.id)).data.expiresAt = Date.now()-1;
  await assert.rejects(run(f,body), e => e.code === 'controlled_event_scope_changed' && !runtime.rejectionEvidence(e));
});

test('a matching final word and stop differ from a segment, interruption or missing speech', async () => {
  for (const [variant, playback] of [['full','words_complete'],['partial','segment'],['none','unknown'],
    ['interrupted','interrupted'],['failure','provider_failed'],['otherTurn','ambiguous']]) {
    const f = fixture();
    await f.input(installation[0]);
    const pending = latest(f).pending, at = Date.now()+200;
    const messages = [...f.rows,{role:'assistant',content:'Got it, a ceiling fan installation.',time:at,endTime:at+100},
      {role:'user',content:'No.',time:at+200,endTime:at+300}];
    await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'No.',timestamp:at+300});
    await f.observe({type:'conversation-update',messages,timestamp:at+310});
    if (variant !== 'none') {
      await f.observe({type:'speech-update',role:'assistant',status:'stopped',turn:variant==='otherTurn'?3:2,timestamp:at+150});
      await f.observe({type:'assistant.speechStarted',source:'model',text:pending.text,turn:2,timestamp:at+80,
        timing:{type:'word-progress',wordsSpoken:variant==='partial'?4:12,totalWords:12}});
    }
    if (variant==='failure') await f.observe({type:'provider.failed',timestamp:at+90});
    if (variant==='interrupted') await f.observe({type:'user-interrupted',timestamp:at+90});
    const body = {call:f.call,messages};
    if (variant==='full') {
      await run(f,body);
      const d = decision(f).diagnostics;
      safeShape(d);
      assert.equal(d.questionSource,'speech_progress');
      assert.equal(d.playback,playback);
      assert.equal(d.stopAt,at+150);
      assert.equal(latest(f).fields.safetyConcern,'none');
    } else {
      const d = await rejected(f,body,'controlled_answer_question_mismatch');
      safeShape(d);
      assert.equal(d.questionSource,'mismatch');
      assert.equal(d.playback,playback,variant);
      assert.match(d.reason,/^(event_conflict|speech_incomplete)$/);
    }
  }
});

test('permission evidence distinguishes a correction, ambiguous words, missing playback and conflict', async () => {
  for (const [variant, reason] of [['unclear','permission_answer_unclear'],['missing','permission_speech_missing'],
    ['noStop','permission_stop_missing'],['interrupted','permission_interrupted'],['untimed','missing_timing'],
    ['correction','question_matched'],['clear','permission_verified']]) {
    const f = fixture();
    for (const text of installation) await f.input(text);
    const before = latest(f).pending;
    const answer = variant==='unclear' ? 'Maybe.' : variant==='correction' ? 'Actually, city is Thorold.' : 'Yes.';
    const body = await f.prepare(answer,{interrupted:variant==='interrupted',after:Date.now()+200});
    const data = f.stub.rows.get(runtime.eventKey(f.call.id)).data;
    if (variant==='missing') data.events = data.events.filter(e=>e.type!=='assistant.speechStarted');
    if (variant==='noStop') data.events = data.events.filter(e=>e.type!=='speech-update');
    if (variant==='untimed') data.history.at(-1).endTime = null;
    await run(f,body);
    const d = decision(f).diagnostics;
    safeShape(d);
    assert.equal(d.reason,reason,variant);
    assert.equal(d.expectedField,'permission');
    assert.equal(d.pendingAt,before.at);
    if (variant==='correction') assert.equal(decision(f).rule,'caller_correction_saved');
    if (variant==='clear') assert.equal(decision(f).rule,'fresh_permission');
    assert.equal(f.posts.length,variant==='clear'?2:0);
  }
});

for (const variant of ['late stop','interruption','refusal','never arrives','overlap']) {
  test('337 corrected consent with ' + variant, async () => {
    const f = fixture();
    for (const text of [...installation,'Actually, city is Thorold.']) await f.input(text);
    const body = await f.prepare('Yes. You may.');
    const data = f.stub.rows.get(runtime.eventKey(f.call.id)).data;
    const index = data.events.findLastIndex(e => e.type === 'speech-update');
    const [stop] = data.events.splice(index,1);
    const revision = latest(f).revision;
    const attempt = runtime.run({prisma:f.stub.db, authenticated:true, body, readContext:f.readContext,
      env:f.env, send:f.sender, waitMs:350});
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(latest(f).revision,revision);
    assert.equal(f.posts.length,0);
    if (variant==='interruption') await f.observe({type:'user-interrupted',timestamp:stop.timestamp-1});
    if (variant==='refusal') await f.observe({type:'transcript',role:'user',transcriptType:'final',
      transcript:'No.',timestamp:stop.timestamp+4});
    if (variant!=='never arrives') await f.observe({...stop,timestamp:stop.timestamp+(variant==='overlap'?2:0)});
    const result = await attempt.catch(e=>{
      if (variant!=='refusal') throw e;
      assert.match(e.code,/controlled_/);
      return {};
    });
    assert.equal(f.posts.length,variant==='late stop'?2:0);
    if (variant==='late stop') {
      assert.equal(result.reason,'fresh_permission');
      assert.equal(latest(f).fields.city,'Thorold');
      await run(f,body);
      assert.equal(f.posts.length,2);
    } else if (variant!=='refusal') {
      assert.equal(decision(f).diagnostics.reason, {'never arrives':'permission_stop_missing',
        interruption:'permission_interrupted',overlap:'permission_late_stop'}[variant]);
    }
  });
}
