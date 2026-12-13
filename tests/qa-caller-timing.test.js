const test=require('node:test'),assert=require('node:assert/strict'),{PATCH,assess}=require('../scripts/qa-caller-timing');
test('private QA caller waits for the other party and has a longer speech-start delay',()=>{
 assert.equal(PATCH.firstMessageMode,'assistant-waits-for-user');assert.equal(PATCH.startSpeakingPlan.waitSeconds,2);
 assert.deepEqual(Object.keys(PATCH).sort(),['firstMessageMode','startSpeakingPlan']);
 const rule=PATCH.startSpeakingPlan.customEndpointingRules[0],regex=new RegExp(rule.regex,'i');
 assert.equal(rule.timeoutSeconds,3);assert.equal(rule.type,'customer');
 assert.ok(regex.test('Thanks for calling. This call will be recorded.'));
 assert.equal(regex.test('Thanks for calling. How can I help you today?'),false);
 assert.equal(regex.test('What is your name?'),false);
});
test('a clean test requires a complete greeting, no overlap and the full fixture request heard inbound',()=>{
 const data={inboundMessages:[{role:'bot',message:'How can I help you today?',time:100,endTime:1000},{role:'user',message:'I need a ceiling fan installed.',time:1100,endTime:2000}],callerMessages:[{role:'bot',message:'I need a ceiling fan installed.',time:1050,endTime:2000}]};
 assert.equal(assess(data).cleanTest,true);
 for(const mutate of [x=>x.callerMessages[0].time=800,x=>x.inboundMessages[0].message='This call is recorded.',x=>x.inboundMessages[1].message='Installed.',x=>delete x.inboundMessages[0].endTime]){
  const d=structuredClone(data);mutate(d);assert.equal(assess(d).cleanTest,false);
 }
 assert.equal(assess({}).cleanTest,false);
});
