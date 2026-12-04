'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {callbackCorrectionConflict:conflict}=require('../server/automaticCallbackConfirmation');
const user=content=>({role:'user',content}),bot=content=>({role:'assistant',content});
test('work urgency alone cannot become an immediate callback preference',()=>{
 assert.equal(conflict([user('We need the work done immediately.')],{bestCallbackTime:'Business hours'}),false);
});
test('latest explicit callback instruction supersedes earlier immediate preference',()=>{
 assert.equal(conflict([user('Call me back right away.'),user('Call me back tomorrow morning.'),
  bot('Callback tomorrow morning.')],{bestCallbackTime:'Tomorrow morning'}),false);
});
test('an immediate payload requires the callback clause itself to be read back correctly',()=>{
 for(const recap of ['The work starts immediately. Callback tomorrow.',
  'Callback immediately after business hours.','Work starts immediately. Callback next Tuesday.']){
  assert.equal(conflict([user('Call me back right away.'),bot(recap)],{bestCallbackTime:'Immediately'}),true,recap);
 }
 assert.equal(conflict([user('Call me back right away.'),bot('The team should call you back immediately.')],
  {bestCallbackTime:'As soon as possible'}),false);
 assert.equal(conflict([user('Call me back right away.'),bot('Work next week, callback immediately, at 10 Example Road. Is that right?')],
  {bestCallbackTime:'Immediately'}),false);
});
