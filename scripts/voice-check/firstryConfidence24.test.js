'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {connect}=require('./firstryQueue24');
const {observe}=require('./labStream');
const {create}=require('./firstryBackend24');
const number='+19055550123',valid={played:true,fresh:true};
const high={confidence:1,confidenceSource:'provider',conflict:true,played:false,fresh:false};
const fan='I need ceiling fan repaired.';
const answer=(c,line,proof=valid)=>c.next(c.current().id,line,proof);
function through(...lines){
  const c=create(number);
  for(const line of lines)answer(c,line);
  return c;
}
function session(t){
  const s={events:[],start:Date.now(),end:0,recordings:[],telemetry:{parseErrors:0}};
  const q=connect(s,number,{issue:()=>({})},()=>{});
  t.after(q.stop);
  function emit(src,m){
    const msg={timestamp:Date.now(),role:'user',...m};
    if(src==='server')q.server(msg);
    else{observe(s,msg,src);q.accept(msg,src);}
  }
  function final(src,transcript,extra={}){
    emit(src,{type:'transcript',transcriptType:'final',transcript,...extra});
  }
  function both(m){for(const src of ['server','socket'])emit(src,m);}
  function playQuestion(){
    const line=s.events.findLast(e=>e.kind==='order').text;
    const speech=(role,status)=>both({type:'speech-update',role,status});
    const tick=n=>t.mock.timers.tick(n);
    tick(100);speech('assistant','started');tick(500);s.voiced=Date.now()-s.start;
    speech('assistant','stopped');
    both({type:'transcript',role:'assistant',transcriptType:'final',transcript:line});
    tick(200);
    return {tick,speech};
  }
  function complete(transcript,extra={}){
    const {tick,speech}=playQuestion();
    speech('user','started');tick(300);speech('user','stopped');
    both({type:'transcript',transcriptType:'final',transcript,...extra});
    tick(1200);
  }
  return {emit,final,complete,playQuestion,snapshot:q.snapshot,decision:()=>s.events.findLast(e=>e.kind==='evidence')};
}
function clock(t){t.mock.timers.enable({apis:['Date','setTimeout'],now:100000});}
test('ceiling fan final clears TASK despite disagreement, changed words, missing speech edges and no playback proof',t=>{
  clock(t);
  const q=session(t);
  q.complete('I need an electrician.');
  q.complete('Yes.',{confidence:0.9970703,confidenceSource:'provider'});
  assert.equal(q.snapshot().step,'TASK');
  assert.equal(q.decision().path,'callback-confidence');
  assert.equal(q.decision().played,true);
  q.emit('socket',{type:'transcript',transcriptType:'partial',transcript:'Actually I need lights'});
  q.final('socket','Please inspect my outlet.',{confidence:0.88,confidenceSource:'provider'});
  q.final('server',fan,{confidence:0.97631836,confidenceSource:'provider'});
  t.mock.timers.tick(1200);
  assert.equal(q.snapshot().step,'TOWN');
  assert.equal(q.decision().path,'confidence');
  assert.equal(q.decision().played,null);
  assert.equal(q.decision().confidence,0.97631836);
  assert.equal(q.decision().src,'server');
  q.final('socket','Fort Erie.',{confidence:0.75001,confidenceSource:'derived'});
  t.mock.timers.tick(1200);
  assert.equal(q.snapshot().step,'RATES');
  assert.equal(q.decision().src,'socket');
  assert.equal(q.snapshot().paid,false);
});
test('unavailable, invalid and untrusted scores fall back to the original checks',t=>{
  clock(t);
  for(const score of [1.01,NaN,Infinity,'0.95',null,undefined,{confidence:1},{confidence:1,confidenceSource:'unknown'}]){
    const q=session(t);
    const metadata=score&&typeof score==='object'?score:{confidence:score,confidenceSource:'provider'};
    q.final('server',fan,metadata);
    t.mock.timers.tick(1200);
    assert.equal(q.decision().path,'checks');
    q.complete('Yes.');
    assert.equal(q.snapshot().step,'TASK');
  }
});
test('a measured low score gets one fresh attempt even with clean agreeing feeds',t=>{
  clock(t);
  for(const confidence of [0,0.74999,0.75]){
    const q=session(t);
    q.complete(fan,{confidence,confidenceSource:'derived'});
    assert.equal(q.decision().path,'checks');
    assert.equal(q.decision().confidence,confidence);
    assert.equal(q.snapshot().step,'OPEN');
    q.complete(fan,{confidence:.751,confidenceSource:'provider'});
    q.complete('Yes.');
    assert.equal(q.snapshot().step,'TOWN');
  }
});
test('only scored finals from this prompt qualify, split words stay on one feed',t=>{
  clock(t);
  const q=session(t);
  q.emit('server',{type:'transcript',transcriptType:'partial',transcript:'Install a pool pump',...high});
  q.final('server','Install a pool pump.',{...high,timestamp:Date.now()-1});
  q.final('socket','Our ceiling fan.',high);
  t.mock.timers.tick(600);
  q.final('socket','Will not spin anymore.',{confidence:.8,confidenceSource:'provider'});
  t.mock.timers.tick(1200);
  assert.equal(q.decision().confidence,.8);
  assert.equal(q.decision().split,true);
  q.complete('Yes.');
  assert.equal(q.snapshot().step,'TOWN');
  q.final('server','Fort Erie.');
  t.mock.timers.tick(1200);
  assert.equal(q.decision().path,'checks');
  assert.equal(q.snapshot().step,'TOWN');
});
test('high confidence cannot override hazards on either feed, stop requests or protected questions',t=>{
  clock(t);
  for(const [transcript,expected] of [['There are sparks','DANGER'],['Stop','CANCELLED']]){
    const q=session(t);
    q.final('server',fan,high);
    q.emit('socket',{type:'transcript',transcriptType:expected==='DANGER'?'partial':'final',transcript});
    t.mock.timers.tick(1500);
    assert.equal(q.snapshot().step,expected);
  }
  const rates=[fan,'Yes','Fort Erie'];
  const recap=[...rates,'Yes I agree','Sam Green','12 Maple Street','Tuesday','After work'];
  for(const [lines,flag] of [[[fan],'callbackVerified'],[rates,'paid'],[recap,'recapped'],
    [[...recap,'Yes'],'smsPreview'],[[...recap,'Yes','Maybe'],'smsPreview']]){
    const c=through(...lines);
    answer(c,'Yes',high);
    assert.equal(c.snapshot()[flag],false,flag);
    assert.equal(c.snapshot().sent,0);
  }
});
test('ordinary details proceed through bad timing and revisions, including unfamiliar answers',()=>{
  const c=through(fan,'Yes');
  assert.equal(answer(c,'Fort Erie',high).step,'RATES');
  answer(c,'Yes I agree');
  assert.equal(answer(c,'Sam Green',high).step,'STREETADDRESS');
  assert.equal(answer(c,'12 Maple Street',{...high,addressDisputed:true}).step,'WORKTIME');
  assert.equal(answer(c,'Sometime after lunch on a weekday',high).step,'CALLBACKTIME');
  const recap=answer(c,'After work',high);
  assert.equal(recap.step,'RECAP');
  assert.match(recap.text,/12 Maple Street/);
  assert.doesNotMatch(recap.text,/lunch/);
  assert.equal(answer(c,'Yes').step,'OFFER');
  assert.equal(c.snapshot().note.details.callerWords.workTime,'Sometime after lunch on a weekday');
});
test('unrecognized job and town continue without assigning a price or inventing a value',()=>{
  const c=through('I need an electrician','Yes');
  assert.equal(answer(c,'The thing in the attic',high).step,'TOWN');
  assert.equal(answer(c,'Near the old mill',high).step,'NAME');
  for(const line of ['Sam','12 Maple Street','Next Tuesday','After work'])answer(c,line,high);
  assert.equal(c.current().step,'RECAP');
  assert.equal(answer(c,'Yes').step,'OFFER');
  const r=c.snapshot();
  assert.equal(r.paid,false);
  assert.deepEqual(r.note.details.callerWords,{equipment:'The thing in the attic',town:'Near the old mill'});
});
test('a name can pass without falsely verifying the recorded free quote',()=>{
  const c=through('Install a new pool pump','Yes','Fort Erie');
  assert.equal(answer(c,'Sam Green',high).step,'STREETADDRESS');
  for(const line of ['12 Maple Street','Tuesday','After work'])answer(c,line,high);
  const r=c.snapshot();
  assert.equal(r.step,'HOLD');
  assert.equal(r.note.details.name,'Sam Green');
  assert.equal(r.note.followUp[0].field,'freeQuote');
  assert.equal(r.smsPreview,false);
});
test('a scored cumulative final replaces the earlier prefix and a delayed socket copy cannot populate the town',t=>{
  clock(t);
  const q=session(t);
  q.final('server','I need ceiling.',{confidence:.4,confidenceSource:'provider'});
  q.final('server',fan,high);
  const earlier=Date.now();
  t.mock.timers.tick(1200);
  assert.equal(q.decision().split,false);
  assert.equal(q.decision().path,'confidence');
  q.complete('Yes');
  assert.equal(q.snapshot().step,'TOWN');
  q.final('socket','Fort Erie',{...high,timestamp:earlier});
  t.mock.timers.tick(1200);
  assert.equal(q.snapshot().step,'TOWN');
});
test('high-scoring answers to clarification prompts continue, including job changes after pricing',()=>{
  const c=through('I need my full pump hooked up','Yes');
  assert.equal(answer(c,'Yes.',high).step,'TASK');
  assert.equal(answer(c,'It stopped working.',high).step,'TOWN');
  answer(c,'Fort Erie',high);
  answer(c,'Yes I agree');
  assert.equal(answer(c,'Sam Green',high).step,'STREETADDRESS');
  assert.equal(answer(c,'Maple Street',high).field,'houseNumber');
  assert.equal(answer(c,'Twelve',high).step,'WORKTIME');
  assert.equal(answer(c,'Actually install a new panel',high).step,'CALLBACKTIME');
  assert.equal(c.snapshot().paid,false);
  assert.equal(answer(c,'After work',high).step,'HOLD');
  assert.equal(c.snapshot().note.details.streetAddress,'12 Maple Street');
  assert.equal(c.snapshot().smsPreview,false);
});

const measured=confidence=>({confidence,confidenceSource:'provider'});
test('ceiling fan callback accepts Yep immediately and Yeah on a clean retry',t=>{
  clock(t);
  for(const [reply,score,retry] of [['Yep.',.98535156,false],['Yeah.',.85668945,true]]){
    const q=session(t);
    q.complete("Yes. I'm looking to get a ceiling fan repair.",measured(.9941406));
    if(retry)q.complete('Maybe.',measured(1));
    assert.equal(q.snapshot().step,'CONTACT');
    q.complete(reply,measured(score));
    const r=q.snapshot();
    assert.equal(r.step,'TOWN');
    assert.equal(r.callbackVerified,true);
    assert.equal(q.decision().path,'callback-confidence');
    assert.equal(q.decision().confidence,score);
    assert.equal(r.paid||r.recapped||r.smsPreview,false);
    assert.equal(r.sent,0);
  }
});
test('only a real score over 75% unlocks natural callback affirmatives',t=>{
  clock(t);
  for(const reply of ['Yep','Absolutely!','Of course.','Yup.','Yeah, it is.','Yes, that’s right.','Sure you can.']){
    const q=session(t);
    q.complete(fan);
    q.complete(reply,{confidence:.75001,confidenceSource:'derived'});
    assert.equal(q.snapshot().step,'TOWN',reply);
  }
  for(const score of [measured(.75),measured(.74),measured(1.1),{confidence:1},{},measured('0.9')]){
    const q=session(t);
    q.complete(fan);
    q.complete('Yep.',score);
    assert.equal(q.snapshot().callbackVerified,false);
    q.complete('Yes it is.',score);
    assert.equal(q.snapshot().callbackVerified,true);
    assert.equal(q.decision().path,'checks');
  }
});
test('one scored final suffices after playback, and both feeds can word their yes differently',t=>{
  clock(t);
  for(const src of ['socket','server','both']){
    const q=session(t);
    q.complete(fan);
    q.playQuestion();
    if(src!=='server')q.final('socket','Yep.',measured(.98));
    if(src!=='socket')q.final('server','Yeah.',measured(.86));
    t.mock.timers.tick(1200);
    assert.equal(q.snapshot().step,'TOWN',src);
    assert.equal(q.decision().played,true);
  }
});
test('confidence cannot turn questions, changes, refusals or ambiguous words into a callback',t=>{
  clock(t);
  for(const reply of ['No.', 'Maybe','Yep?','Yeah, but call my office','Sure, use a different number',
    'Yeah, no','I guess so','Okay','Absolutely not','Yep, 555-0100','Please do not call','Yep, text me']){
    const q=session(t);
    q.complete(fan);
    q.complete(reply,measured(1));
    assert.equal(q.snapshot().callbackVerified,false,reply);
    assert.equal(q.snapshot().note,null);
  }
  for(const variant of ['no playback','refusal','question','early','partial','split','interrupted','stale','danger']){
    const q=session(t);
    q.complete(fan);
    if(variant==='early')q.final('socket','Yep',measured(.99));
    if(variant!=='no playback')q.playQuestion();
    if(variant==='refusal')q.final('socket','No thanks.');
    if(variant==='question')q.final('socket','Yeah?');
    if(variant==='partial'||variant==='danger')q.emit('server',{type:'transcript',transcriptType:'partial',
      transcript:variant==='danger'?'Sparks':'No, wait'});
    if(variant==='split')q.final('server','Yep',measured(.98));
    if(variant==='interrupted')q.emit('socket',{type:'user-interrupted'});
    q.final('server','Yeah.',{...measured(.99),timestamp:variant==='stale'?1:Date.now()});
    t.mock.timers.tick(1200);
    assert.equal(q.snapshot().callbackVerified,false,variant);
    if(variant==='danger')assert.equal(q.snapshot().step,'DANGER');
  }
});

test('a question or refusal in the original transcript cannot be rewritten as callback approval',t=>{
  clock(t);
  for(const originalTranscript of ['Yep?', 'No, not this number', 'Yep, use the other number']){
    const q=session(t);
    q.complete(fan);
    q.complete('Yep.',{...measured(.99),originalTranscript});
    assert.equal(q.snapshot().callbackVerified,false);
  }
});
test('a scored line check after a complete greeting gets a short response without a second notice',t=>{
  clock(t);
  const q=session(t);
  q.complete('Hello?',{confidence:0.9370117,confidenceSource:'provider'});
  assert.equal(q.decision().played,true);
  assert.equal(q.snapshot().step,'OPEN');
  q.complete('Hi, please repair my ceiling fan.',high);
  assert.equal(q.snapshot().step,'CONTACT');
  assert.equal(q.snapshot().callbackVerified,false);
  assert.doesNotMatch(through('Hello?').current().text,/recorded/);
});
