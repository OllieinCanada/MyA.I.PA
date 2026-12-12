'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {VapiSpokenTurnEvidence} = require('../server/controlledSpokenTurnVapiEvidence');
const {QUESTIONS} = require('../server/testoneTextConsent');
const at = 1800000000000;
const binding = {businessId: 57, callId: 'synthetic-call', assistantId: 'synthetic-assistant', phoneNumberId: 'synthetic-phone'};
const call = {id: binding.callId, assistantId: binding.assistantId, phoneNumberId: binding.phoneNumberId};
const expected = {outputId: 'synthetic-output', providerTurn: 2, modelTurnId: 'synthetic-model-turn', text: QUESTIONS[0], sentAt: at};
function fixture() {
  const evidence = new VapiSpokenTurnEvidence({binding, expected, now: () => at + 10000});
  const emit = patch => evidence.observe({authenticated: true, message: {call, timestamp: at + 1000, ...patch}});
  const progress = (patch = {}) => emit({type: 'assistant.speechStarted', turn: 2, source: 'model', text: expected.text,
    timing: {type: 'word-progress', wordsSpoken: 15, totalWords: 15}, ...patch});
  const stopped = (patch = {}) => emit({type: 'speech-update', role: 'assistant', turn: 2, status: 'stopped', timestamp: at + 2000, ...patch});
  return {evidence, emit, progress, stopped};
}
test('generated text plus speech stopped does not prove the complete permission question played', () => {
  const f = fixture();
  f.emit({type: 'model-output', turnId: expected.modelTurnId, output: expected.text});
  f.stopped();
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
  assert.equal(f.evidence.snapshot().grantsTextPermission, false);
});
test('text-only full sentence plus stopped is still missing a word-progress completion', () => {
  const f = fixture(); f.progress({timing: undefined}); f.stopped();
  assert.equal(f.evidence.snapshot().matchedText, true);
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
test('full provider progress plus matching stop is explicitly separate from independent audio/consent', () => {
  const f = fixture(); f.progress(); f.stopped();
  const result = f.evidence.snapshot();
  assert.equal(result.providerReportsFullPlayback, true);
  for (const key of ['audioVerified', 'callerHeardVerified', 'grantsTextPermission', 'safeToAdvanceIntake']) assert.equal(result[key], false);
});
test('stopped arriving first can reconcile by event timestamps, never by delivery order alone', () => {
  const f = fixture(); f.stopped(); f.progress();
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, true);
  const staleStop = fixture(); staleStop.progress(); staleStop.stopped({timestamp: at + 500});
  assert.equal(staleStop.evidence.snapshot().providerReportsFullPlayback, false);
});
test('partial progress, zero-total sentinel and force-say never count as completed playback', () => {
  for (const patch of [{timing: {type: 'word-progress', wordsSpoken: 10, totalWords: 15}},
    {timing: {type: 'word-progress', wordsSpoken: 0, totalWords: 0}}, {source: 'force-say'}]) {
    const f = fixture(); f.progress(patch); f.stopped();
    assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
  }
});
test('invalid word progress cannot supply a matched sentence or progress state', () => {
  const f = fixture();
  assert.equal(f.progress({timing: {type: 'word-progress', wordsSpoken: 20, totalWords: 15}}).accepted, false);
  assert.equal(f.evidence.snapshot().matchedText, false);
  assert.equal(f.evidence.snapshot().latestSpeechAt, null);
});
test('word-alignment chunks are retained but not guessed into a completion cursor', () => {
  const f = fixture(); f.progress({timing: {type: 'word-alignment', words: ['May', ' ', 'I']}}); f.stopped();
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
test('a late interruption invalidates an apparent complete provider report', () => {
  const f = fixture(); f.progress(); f.stopped();
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, true);
  f.emit({type: 'user-interrupted', turnId: expected.modelTurnId, timestamp: at + 1500});
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
test('a later incomplete progress update supersedes an earlier full count', () => {
  const f = fixture(); f.progress();
  f.progress({timestamp: at + 1500, timing: {type: 'word-progress', wordsSpoken: 15, totalWords: 20}});
  f.stopped();
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
test('conflicting progress at the same timestamp remains ambiguous', () => {
  const f = fixture(); f.progress({timing: {type: 'word-progress', wordsSpoken: 10, totalWords: 15}});
  f.progress(); f.stopped();
  assert.equal(f.evidence.snapshot().ambiguousProgress, true);
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
test('an interruption without a model-turn ID retains uncertainty', () => {
  const f = fixture(); f.progress(); f.stopped(); f.emit({type: 'user-interrupted'});
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
test('extra spoken text and provider failure invalidate a completion candidate', () => {
  for (const kind of ['extra_text', 'provider_failed']) {
    const f = fixture(); f.progress(); f.stopped();
    if (kind === 'extra_text') f.progress({text: expected.text + ' Is that right?'});
    else f.emit({type: 'provider.failed', component: 'voice'});
    assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
  }
});
test('unauthenticated, stale, different-call, different-role and different-turn events cannot supply evidence', () => {
  const f = fixture();
  const message = {call, type: 'speech-update', status: 'stopped', role: 'assistant', turn: 2, timestamp: at + 2000};
  assert.equal(f.evidence.observe({authenticated: false, message}).accepted, false);
  for (const patch of [{call: {...call, id: 'other-call'}}, {call: {...call, assistantId: 'other-assistant'}},
    {call: {...call, phoneNumberId: 'other-phone'}}, {timestamp: at - 1}, {timestamp: at + 20000}, {turn: 1}, {role: 'user'}])
    assert.equal(f.emit({...message, ...patch}).accepted, false);
  assert.equal(f.evidence.snapshot().events.length, 0);
});
test('duplicate delivery does not add progress and unrelated model turns cannot clear interruption', () => {
  const f = fixture(); f.progress(); f.progress();
  assert.equal(f.evidence.snapshot().events.length, 1);
  assert.equal(f.emit({type: 'user-interrupted', turnId: 'another-model-turn'}).accepted, false);
  f.stopped(); assert.equal(f.evidence.snapshot().providerReportsFullPlayback, true);
});
test('a final yes is recorded with unknown question correlation; partial yes is refused', () => {
  const f = fixture(); f.progress(); f.stopped();
  assert.equal(f.emit({type: 'transcript', role: 'user', transcriptType: 'partial', transcript: 'Yes'}).accepted, false);
  f.emit({type: 'transcript', role: 'user', transcriptType: 'final', transcript: 'Yes, you may.'});
  const result = f.evidence.snapshot();
  assert.equal(result.finalInputs[0].questionCorrelation, 'unknown');
  assert.equal(result.grantsTextPermission, false);
  assert.equal(result.safeToAdvanceIntake, false);
});
test('the documented final-only subscription event is accepted without inventing a question ID', () => {
  const f = fixture();
  assert.equal(f.emit({type: 'transcript[transcriptType="final"]', role: 'user', transcript: 'Welland'}).accepted, true);
  assert.equal(f.evidence.snapshot().finalInputs[0].text, 'Welland');
});
test('capture exhaustion invalidates evidence and discloses omitted events', () => {
  const f = fixture(); f.progress(); f.stopped();
  for (let i = 0; i < 200; i++) f.emit({type: 'model-output', turnId: expected.modelTurnId, output: String(i)});
  assert.ok(f.evidence.snapshot().omittedEvents > 0);
  assert.equal(f.evidence.snapshot().providerReportsFullPlayback, false);
});
