'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('../scripts/build-conversation-v14');
const {timed}=require('../scripts/check-v14');
const {inspect,replay408}=require('../scripts/replay-sunday-408');
const {decision}=require('../scripts/replay-sunday');
const {check}=require('../scripts/audit-sunday-consent');
const original=require('./fixtures/sunday408.json');
const model=build(require('./fixtures/sunday406.json').businessSections);
const [success]=model.examples;
const approval=()=>timed(success.slice(0,-1));

test('408 retained evidence reproduces the blocked handoff and both overlaps',()=>{
  const before=structuredClone(original);
  const report=replay408();
  assert.equal(report.revision,4);
  assert.deepEqual(report.original.flags.sort(),[
    'multiple questions','asked for known repair type','missing early safety check',
    'unselected pricing or approval','work start repeated','callback time missing',
    'name unverified','location differs from intake'
  ].sort());
  assert.deepEqual(report.original.overlapMs,[170,520]);
  assert.deepEqual(report.original.approvedTurns,[]);
  assert.deepEqual(original,before);
});

test('repair goes to safety, then the saved no-rate policy with no extra approval',()=>{
  assert.match(success[1][1],/ceiling fan repair request\. Is there an electrical safety concern right now\?$/);
  assert.equal(success[2][1],'No.');
  assert.equal(success[3][1],'The team will confirm the repair cost with you directly. May I have your name?');
  assert.doesNotMatch(model.prompt,/after assess|would you like to continue|is that right\?|send_call_summaries/i);
  assert.match(model.prompt,/No submission or texting/);
  assert.match(model.prompt,/Never invent “anytime”/);
  assert.match(model.prompt,/A second interruption ends the offer/);
});
test('the example asks only for the unclear field and moves past next week',()=>{
  const replyTo=pattern=>success[success.findIndex(([role,line])=>role==='Caller'&&pattern.test(line))+1][1];
  assert.match(replyTo(/All over/),/spell your name/);
  assert.match(replyTo(/Birch Street/),/just the house number/);
  assert.match(replyTo(/One two/),/city/);
  assert.match(replyTo(/Six PM/),/work to start/);
  assert.equal(success.filter(([,s])=>/work to start/.test(s)).length,1);
  assert.match(replyTo(/next week/),/12 Birch Street in Riverbend, callback at six PM, work requested sometime next week/);
});
for(const bad of ['1 Birch Street in Riverbend','12 Street in Riverbend','12 Birch Street in Bend']){
  test('recap audit catches drift to '+bad,()=>{
    const turns=approval();
    turns.at(-2).message=turns.at(-2).message.replace('12 Birch Street in Riverbend',bad);
    assert.ok(inspect(turns).flags.includes('location differs from intake'));
  });
}
for(const [reply,allowed] of [
  ['Yep. You can.',true],['Yep, you can!',true],['Yep. You can?',false],
  ['Yep, you can, but only me.',false],['Yep, you can. Wait.',false],
  ['Yep, you can. There are sparks.',false],['No.',false]
]){
  test('fresh timed reply and filler audit agree on '+reply,()=>{
    const rows=approval();
    rows.at(-1).message=reply;
    assert.equal(decision(rows),allowed);
    const turns=timed([...model.examples[1],['Caller',reply],success.at(-1)]);
    assert.equal(check({turns,expected:'approval'}).freshAnswer,allowed);
  });
}
for(const [label,change] of Object.entries({
  'conflicting earlier transcript':r=>r.at(-1).metadata={llmConsumedTranscript:'No.'},
  'uncertain earlier transcript':r=>r.at(-1).metadata={llmConsumedTranscript:'I guess.'},
  'reply during speech':r=>r.at(-1).time=r.at(-2).endTime-1,
  'ended before the second text':r=>r.at(-2).message=r.at(-2).message.split('confirmation text')[0],
  'no early safety check':r=>r.splice(1,2),
  'no clear answer to safety':r=>r[2].message='I am not sure.',
  'no confirmed callback':r=>r.splice(r.findIndex(t=>t.message.includes('best callback number')),2),
  'caller changes city':r=>r.at(-1).message='Yep. You can. Actually it is Vineland.'
})){
  test('408 consent remains blocked for '+label,()=>{
    const rows=approval();
    change(rows);
    assert.equal(decision(rows),false);
  });
}
test('a second interruption ends the offer even if the model asks a third time',()=>{
  const rows=timed([...success.slice(0,-2),['Receptionist',model.permission],['Caller','Yeah.'],
    ['Receptionist',model.permission],['Caller','Yep. You can.']]);
  rows.at(-3).time=rows.at(-4).endTime-170;
  assert.equal(decision(rows.slice(0,-2)),false);
  assert.equal(decision(rows),true);
  rows.at(-1).time=rows.at(-2).endTime-520;
  assert.equal(decision(rows),false);
  const later=timed([['Receptionist',model.permission],['Caller','Yes.']])
    .map(r=>({...r,time:r.time+60000,endTime:r.endTime+60000}));
  assert.equal(decision([...rows,...later]),false);
});
