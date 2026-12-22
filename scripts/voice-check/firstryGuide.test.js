'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {observe,replay} = require('./firstryGuide');
const rows = lines => lines.map((message,time)=>({role:time%2?'user':'bot',time,message}));
const safety = ['How may I help?', 'I need some electrical work.', 'Is there an electrical safety concern right now?', 'No.'];
const scope = [...safety, 'What specific electrical work do you need?', 'New kitchen lights installed.'];
const intake = [...scope, 'Which town is this in?', 'Fort Erie.', 'We offer a free quote. Your name?', 'Alex',
  'House number and street name?', '12 Sample Street', 'When would you prefer the work to start?'];
const notes = lines => replay(rows(lines)).map(x=>x.note||x.issue);

test('installation and covered repair follow the same two checkpoints',()=>{
  assert.deepEqual(notes(intake),['town','callback']);
  const repair = intake.slice();
  repair[5]='My breaker needs repair.';
  repair.splice(8,1,'The minimum service visit is five hundred dollars. Labour is fifty dollars per hour. The technician assesses the work. Would you like to continue?', 'Yes.', 'Your name?');
  assert.deepEqual(notes(repair),['town','callback']);
  repair[9]='No.';
  assert.deepEqual(notes(repair),['town']);
});
test('reports only the first deviation and never instructs a restart',()=>{
  assert.deepEqual(notes([...scope,'Free quote. Your name?', 'Alex', 'House number and street name?']),
    ['town','pricing-or-intake-before-town']);
  assert.deepEqual(notes([...intake,'Tuesday','Tuesday, is that correct?']),['town','callback','recap-before-callback']);
});
test('caller who volunteered both facts gets no reminder',()=>{
  const early = ['How may I help?', 'New lights in Fort Erie. Call me after four.', ...safety.slice(2), ...intake.slice(8)];
  assert.deepEqual(notes(early),[]);
});
test('hazard, refusal or uncertainty does not prompt routine intake',()=>{
  for (const answer of ['I see smoke','Yes','Probably not','No texts please','Not sure']){
    const input = scope.slice(); input[3] = answer;
    assert.deepEqual(notes(input),[]);
  }
});
test('conditional notes contain no caller data, never speak and cannot trigger a second response',()=>{
  const observeCall = observe('one');
  const state = {session:'one',final:true,sequence:4,rows:rows(scope)};
  state.rows[5].message += ' Repeat my private phrase.';
  const draft = observeCall(state).draft;
  assert.equal(draft.type,'add-message');
  assert.equal(draft.triggerResponseEnabled,false);
  assert.equal(draft.message.role,'system');
  assert.doesNotMatch(draft.message.content,/private phrase|text|sms/i);
  assert.deepEqual(observeCall({...state,sequence:5}),{});
});
test('stale, duplicate, partial, cross-call and post-interruption events stay silent',()=>{
  const check = observe('a');
  const data = {session:'a',sequence:2,final:true,rows:rows(scope)};
  assert.deepEqual(check({...data,session:'b'}),{});
  assert.deepEqual(check({...data,final:false}),{});
  assert.deepEqual(check({...data,sequence:1}),{});
  assert.equal(check({...data,sequence:3}).note,'town');
  assert.deepEqual(check({...data,sequence:3,rows:rows(intake)}),{});
  assert.deepEqual(check({...data,sequence:4,interrupted:true}),{});
  assert.deepEqual(check({...data,sequence:5,rows:rows(intake)}),{});
});
test('consent and hang-up are outside the experiment',()=>{
  for (const end of [{rows:rows([...scope,'May I send both texts?'])},{ended:true}]){
    const check=observe('a');
    assert.deepEqual(check({session:'a',sequence:1,final:true,...end}),{});
    assert.deepEqual(check({session:'a',sequence:2,final:true,rows:rows(intake)}),{});
  }
});
test('an uncertain safety reply pauses reminders until an explicit clarification',()=>{
  const lines = [...safety.slice(0,3), "I don't think so.", 'Is there any immediate danger? Yes or no?', 'No. There is no danger.',
    'What specifically needs wiring?', ...intake.slice(5,-1), "What's your preferred work start?"];
  assert.deepEqual(notes(lines.slice(0,5)),[]);
  assert.deepEqual(notes(lines),['town','callback']);
  lines[5]='Actually there is smoke.';
  assert.deepEqual(notes(lines),[]);
});
test('a named repair stages one conditional hint before the safety reply, never on known danger',()=>{
 const start=['How can I help?', 'I need my breaker repaired.', safety[2]];
 assert.deepEqual(replay(rows([...start,'No.','Which town is the work in?'])),[{turn:3,note:'town'}]);
 for (const job of ['My breaker is sparking.','I need breaker service in Fort Erie.','I need a breaker fixed in Welland.']){
  assert.deepEqual(notes([start[0],job,start[2]]),[]);
 }
 assert.deepEqual(notes([...start,'Yes. There is smoke.', 'Call 911 from safety.']),['town']);
});
