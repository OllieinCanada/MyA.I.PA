'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {missingField}=require('./firstryRecap');
const {replay}=require('./firstryGuide');
const {review}=require('./firstry');
const guard=require('./firstryLive');
const lab=require('./firstryLab');
const {servicePolicy,policy}=require('./firstryScope');
const fan='Yes. I’m looking to get a ceiling fan repair.';
const rates='The minimum service visit is 500 dollars. Labour is 50 dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?';
function conversation(job=fan,summary='Ceiling fan repair',install=false){
  return ['How can I help you?',job,'Is there an electrical safety concern right now?','No.',
    'Which town is the work in?','Fort Erie.',
    ...(install?['We offer a free quote. May I have your name?']: [rates,'Yes.','May I have your name?']),
    'Alex.', 'What’s the house number and street name?', '12 Sample Street.',
    'When would you prefer the work to start?', 'Next Tuesday.',
    'What time is best for the team to call you back?', 'After 6 PM.',
    summary+' at 12 Sample Street, Fort Erie. Preferred start next Tuesday. Requested callback after 6 PM. Is that correct?',
    'Yep.',guard.previewAsk,'Sure, go ahead.']
    .map((message,i)=>({role:i%2?'user':'bot',message,time:i*1000,endTime:i*1000+800}));
}
test('only configured exclusions apply to related work',()=>{
  assert.equal(policy.excluded('ceiling fan repair'),false);
  const sample=servicePolicy(['Ceiling fan repair']);
  assert.equal(sample.excluded('please quote a ceiling fan repair'),true);
  assert.equal(sample.excluded('please quote a ceiling fan installation'),false);
  assert.match(sample.instructions,/service exclusions .*ceiling fan repair/);
});
test('both call plans treat electrical work as a request without promising service',()=>{
  const s=guard.create({simulationOnly:true},'https://example.onrender.com',[],()=>{});
  for(const a of [lab.plan(s).assistant,require('./firstryHybrid').configure(s.simulationPlan(),{phone:true})]){
    const text=a.model.messages[0].content;
    assert.doesNotMatch(text,/ONLY panel upgrades|outside the list|ceiling fan alone|covered breaker service visit/i);
    assert.match(text,/examples/i);
    assert.match(text,/ceiling fan repair/i);
    assert.match(text,/never promise (?:a )?service/i);
    assert.match(text,/ONLY Port Colborne and Fort Erie/);
    assert.match(text,/check_firstry_intake/);
    assert.match(text,/first question after safety clearance must be "Which town is the work in\?"/);
  }
});
for(const [job,summary,install] of [
  [fan,'Ceiling fan repair',false],
  ['I need someone to wire up a ceiling fan for me.','Ceiling fan installation',true],
  ['Please install a new ceiling fan.','New ceiling fan',true],
  ['My ceiling fan stopped working.','Ceiling fan repair',false],
  ['I need a service visit to check my bathroom exhaust fan.','Exhaust fan service visit',false],
  ['I need a new outlet installed.','Outlet installation',true],
  ['My dimmer switch needs repair.','Dimmer switch repair',false],
  ['Can you install a dedicated circuit for my workshop?','Dedicated circuit installation',true],
  ['I need new wiring for a kiln.','New wiring for a kiln',true],
  ['My kitchen lights need to be fixed.','Kitchen light repair',false],
  ['I need a whole-house rewire.','Whole house rewiring',true]
])test('related electrical intake and matching recap for '+job,()=>{
  const rows=conversation(job,summary,install);
  assert.deepEqual(replay(rows).map(e=>e.note||e.issue),['town','callback']);
  assert.equal(missingField(rows.slice(0,-4)),'READY');
  assert.ok(guard.previewProof(rows));
  rows.at(-2).message=guard.ask;
  assert.ok(guard.proof(rows));
});
test('a general request followed by a specific job does not require scripted wording',()=>{
  const rows=conversation('I need someone to wire up a ceiling fan for me.','Ceiling fan installation',true);
  rows.splice(1,0,{role:'user',message:'Hi. I need an electrician.',time:810,endTime:850},
    {role:'bot',message:'Could you tell me more about the electrical issue or project you need help with?',time:870,endTime:970});
  assert.ok(guard.previewProof(rows));
  rows[7].message='St. Catharines.';
  assert.ok(review(rows).includes('outside-area'));
  assert.ok(!review(rows).includes('scope'));
  assert.throws(()=>guard.previewProof(rows));
});
test('a specific job can be clarified once without restarting safety',()=>{
  const rows=conversation();
  rows[1].message='I need a ceiling fan looked at.';
  rows.splice(4,0,{role:'bot',message:'What do you need done with the fan?',time:3810,endTime:3900},
    {role:'user',message:'A repair.',time:3910,endTime:3990});
  assert.ok(guard.previewProof(rows));
  rows[4].message='Is this an installation or a repair?';
  rows[5].message='I don’t know.';
  assert.equal(missingField(rows.slice(0,6)),'MISSING job');
  assert.throws(()=>guard.previewProof(rows));
});
test('a disputed electrical job cannot be turned into a name clarification',()=>{
  const rows=conversation().slice(0,-4);
  rows[9].metadata={llmConsumedTranscript:'Ceiling fan.'};
  assert.equal(missingField(rows),'HOLD');
});
test('no invented job from vague or unrelated requests',()=>{
  for(const job of ['I need electrical work.', 'I need wiring.', 'A repair.', 'I need a crane.', 'I need a tap repaired.', 'I need a ceiling fan.']){
    const rows=conversation(job);
    assert.ok(review(rows.slice(0,4)).includes('scope'),job);
    assert.throws(()=>guard.previewProof(rows));
  }
});
test('a fan request never bypasses safety, town, price, timing, recap or text permission',()=>{
  for(const [index,speech] of [[3,'I think so.'],[3,'There are sparks.'],[5,'St. Catharines.'],[7,'No.'],
    [7,'Next Tuesday.'],[11,'Smoke.'],[13,'Do not text me.'],[15,''],
    [-3,'Maybe.'],[-1,'Maybe.'],[-1,'No.'],[-1,'Yes, but wait.'],[-1,'Stop.']]){
    const rows=conversation();
    rows.at(index).message=speech;
    assert.throws(()=>guard.previewProof(rows),speech);
    if([3,5,7,11,13].includes(index))assert.equal(missingField(rows.slice(0,-4)),'HOLD');
  }
  for(const wrong of ['Exhaust fan repair','Ceiling fan installation','Outlet repair']){
    assert.throws(()=>guard.previewProof(conversation(fan,wrong)));
  }
  assert.throws(()=>guard.previewProof(conversation(fan,'Ceiling fan repair',true)));
  assert.throws(()=>guard.previewProof(conversation('Install a ceiling fan.','Ceiling fan installation',false)));
  const prefix=conversation().slice(0,4);
  assert.deepEqual(replay(prefix).map(e=>e.note),['town']);
  assert.equal(missingField(prefix),'MISSING town');
  assert.throws(()=>guard.previewProof(prefix));
});
