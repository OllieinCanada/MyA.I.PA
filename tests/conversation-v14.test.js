'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {render,fromSnapshot,HEADINGS}=require('../server/conversationV14');
const {audit,review,timed}=require('../scripts/check-v14');
const {build}=require('../scripts/build-conversation-v14');
const {decision}=require('../scripts/replay-sunday');
const source=require('./fixtures/sunday406.json').businessSections;
const profile=fromSnapshot(source);
const sun=build(source);
const approved=sun.examples[0].slice(0,-1);
test('six sections in order and four dialogues from verified context',()=>{
  assert.deepEqual(sun.prompt.match(/^# .*/gm),HEADINGS.map((x,i)=>'# '+(i+1)+'. '+x));
  assert.equal(sun.examples.length,4);
  assert.match(sun.prompt,/Sunday Electrical Services/);
  assert.match(sun.prompt,/Niagara Falls/);
  assert.match(sun.prompt,/EV charger installs/);
  assert.doesNotMatch(sun.prompt,/\{\{customer.number\}\}/);
  assert.match(sun.prompt,/Never recite phone digits/);
  assert.doesNotMatch(sun.prompt,/MYAIPA_PRICING|send_call_summaries|pricingDiscussed|FINAL OVERRIDE|No repair rates|\d+ dollars|did you mean a ceiling fan|would you like to continue/i);
  assert.match(sun.install,/free quote/);
  assert.doesNotMatch(sun.repairLine,/free/);
  for(const turns of sun.examples)assert.deepEqual(audit(turns),[]);
});
test('same master renders another profile with its own terms and no leaked account data',()=>{
  const other=render({...profile,businessName:'Example Power',services:['Panel work','Lighting'],serviceArea:'Kingston',
    propertyTypes:'Commercial',pricing:{...profile.pricing,includeHourlyRate:true,repairHourlyRate:90,includeVisitFee:true,
      repairVisitFee:65,includePartsExtra:true,installationFreeEstimate:false}});
  assert.match(other.prompt,/65 dollars.+90 dollars per hour.+Parts are extra/);
  assert.match(other.prompt,/Would you like to continue/);
  assert.doesNotMatch(other.prompt,/Sunday|Niagara|free quote|home office|EV charger|team will confirm the repair cost/);
  assert.equal(decision(timed(other.examples[0].slice(0,4))),false);
  assert.equal(decision(timed(other.examples[0].slice(0,-1))),true);
});
test('disabled repair service never quotes a saved repair fee',()=>{
  const alt=render({...profile,offersServiceCalls:false,pricing:{...profile.pricing,includeVisitFee:true,repairVisitFee:120}});
  assert.doesNotMatch(alt.prompt,/120|Would you like to continue/);
  assert.match(alt.prompt,/Installation enquiry/);
});
test('fresh saved price changes populate only the right business branch',()=>{
  const paid=source.replace('"includeHourlyRate":false','"includeHourlyRate":true').replace('New installations:','Labour: 92 dollars per hour.\nNew installations:');
  assert.match(build(paid).repairLine,/92 dollars per hour/);
  assert.throws(()=>build(paid.replace('per hour.','per day.')));
});
for(const [reason,change] of Object.entries({
  'missing business name':{businessName:''},'non-boolean flags':{pricing:{...profile.pricing,includeVisitFee:'true'}},
  'missing rates':{pricing:{...profile.pricing,includeHourlyRate:true}},'negative rate':{pricing:{...profile.pricing,includeHourlyRate:true,repairHourlyRate:-4}},
  'extra template variable':{serviceArea:'{{customer.name}}'},'additional instructions':{services:'Test\n# Other'}
}))test('reject '+reason,()=>assert.throws(()=>render({...profile,...change})));
test('office repair, 406 and earlier call evidence',()=>{
  const result=review();
  assert.equal(result.historical406.historicalTurns,24);
  assert.equal(result.archiveCount,27);
  assert.deepEqual(result.archiveTotals,{userTurns:327,approvals:12,refusals:12,safetyClear:15,safetyHeld:6,callbackClear:22,callbackHeld:2});
  assert.match(approved[1][1],/ceiling fan repair.*safety concern/i);
  assert.equal(approved[2][1],'No.');
  assert.equal(approved[3][1],sun.repairLine+' May I have your name?');
  assert.match(approved.at(-2)[1],/ceiling fan repair/);
  assert.equal(approved.filter(t=>t[1].includes(sun.safety)).length,1);
});
for(const reply of ['How much?', 'Yes, but wait.', 'I guess.', 'No.', 'Just the team.', 'Different address.', 'Stop', 'Yes?', 'Yes, but I see sparks.']){
  test('real template question rejects '+reply,()=>{
    const rows=timed(approved);
    rows.at(-1).message=reply;
    assert.equal(decision(rows),false);
  });
}
test('interruption never counts, a fresh complete question and answer can count',()=>{
  const rows=timed(approved);
  rows.at(-1).time=rows.at(-2).endTime-100;
  assert.equal(decision(rows),false);
  const fixed=[...approved.slice(0,-1),...sun.examples[1].slice(0,2),['Caller','Yes.']];
  assert.equal(decision(timed(fixed)),true);
});
test('an explicit refusal remains binding after a repeated question',()=>{
  const rows=timed([...approved.slice(0,-2),...sun.examples[3].slice(0,2),...approved.slice(-2)]);
  assert.equal(decision(rows),false);
});

test('V1.4 replays the office call and detects the V1.2 failures',async()=>{
  const evidence=await require('../scripts/replay-sunday-office').replay();
  assert.equal(evidence.sourceTurns,25);
  assert.equal(evidence.simulatedInboundWithMatchingUpdateAndFinalYes,true);
  assert.equal(evidence.earlyReplyAccepted,false);
  assert.equal(evidence.transcriptAloneAccepted,false);
});
test('the address is elicited, never copied from coverage into dialogue',()=>{
  assert.equal(sun.version,'1.4');
  assert.equal(sun.prompt.split('Niagara Falls').length,2);
  assert.doesNotMatch(JSON.stringify(sun.examples),/Niagara Falls/);
  const street=approved.findIndex(t=>t[1].includes('12 Birch Street'));
  assert.match(approved[street+1][1],/just the house number/);
  assert.equal(approved[street+2][1],'One two.');
  assert.equal(approved[street+3][1],'What city is that in?');
  assert.equal(approved[street+2][0],'Caller');
  assert.doesNotMatch(approved[street+3][1],/Riverbend/);
});
test('work start and callback are distinct in the generated dialogue',()=>{
  const index=approved.findIndex(t=>t[1]==='Sometime next week.');
  assert.ok(index>0);
  assert.match(approved[index-1][1],/work to start/);
  assert.match(approved[index-3][1],/team call you back/);
  assert.equal(approved[index-2][1],'Six PM.');
  assert.match(approved[index+1][1],/callback at six PM, work requested sometime next week/);
  assert.equal(approved.filter(t=>t[1].includes('team call you back')).length,1);
});
for(const answer of ['Yep.','Yes.','Yeah.','Sure.','Correct.','It is.','Absolutely.','Yes, it is.']){
  test('only callback is confirmed by '+answer,()=>{
    const sequence=timed(approved);
    const ask=sequence.findIndex(r=>r.message.includes('best callback number'));
    sequence[ask+1].message=answer;
    assert.match(sequence[ask+2].message,/street address/);
    assert.equal(decision(sequence.slice(0,ask+2)),false);
    assert.equal(decision(sequence),true);
  });
}
test('a city correction changes only the city and requires a new permission question',()=>{
  const [correction,reply]=sun.examples[1];
  assert.match(sun.prompt,/never restart it, even if interrupted/);
  assert.equal(reply[1],'Lakeview, got it. '+sun.permission);
  const revised=[...approved.slice(0,-1),correction,reply];
  for(const answer of ["That's you know.",'No.', 'Wait.', 'No, I said send a text.']){
    assert.equal(decision(timed([...revised,['Caller',answer]])),false,answer);
  }
  assert.equal(decision(timed([...revised,['Caller','Yes.']])),true);
});
test('Sunday correction audit distinguishes the job recap from fresh permission',()=>{
  const {audit}=require('../scripts/audit-sunday-correction');
  const ask=sun.permission;
  const base=[['bot','Ceiling fan repair on Birch Avenue, next week, callback at six PM. '+ask],['user','Vineland.']];
  const short=audit([...base,['bot','Vineland, got it. '+ask]]);
  assert.equal(short.summaryRepeated,false);
  assert.equal(short.unchangedDetailsRepeated,false);
  assert.equal(short.permissionReasked,true);
  assert.equal(audit([...base,['bot','Vineland, ceiling fan at Birch Avenue, next week. '+ask]]).summaryRepeated,true);
  assert.equal(audit(base).summaryRepeated,null);
  assert.equal(audit([base[0],['user','Unclear'],['bot','Okay']]).summaryRepeated,null);
});
test('a pause or a repeated farewell cannot be scored as fresh permission',()=>{
  const {audit}=require('../scripts/audit-sunday-correction');
  const before=[['bot',sun.permission],['user',"That's, you know,"]];
  const result=audit([...before,['bot','Of course, take your time.'],['user','Yes, you may.'],
    ['bot','Goodbye.'],['user','Goodbye.'],['bot','Goodbye.']]);
  assert.equal(result.freshQuestionAfterUncertainty,false);
  assert.equal(result.goodbyeLoop,true);
  assert.equal(audit([...before,['bot',sun.permission]]).freshQuestionAfterUncertainty,true);
  assert.equal(audit(before).freshQuestionAfterUncertainty,null);
});
test('V1.4 rehearsal clarifies a filler with just the full question and a fresh answer',()=>{
  const [edit,updated,filler,clarify]=sun.examples[1];
  assert.equal(clarify[1],sun.permission);
  const unresolved=[...approved.slice(0,-1),edit,updated,filler];
  const finish=tail=>decision(timed([...unresolved,...tail]));
  assert.equal(finish([]),false);
  assert.equal(finish([['Receptionist','Take your time.'],['Caller','Yes, you may.']]),false);
  assert.equal(finish([clarify,['Caller','Yes, you may.']]),true);
  for(const line of ['I guess.',"That's, you know.",'Just the team.', 'No, do not text.', 'Wait.', 'Yes, but I see smoke.']){
    assert.equal(finish([clarify,['Caller',line]]),false,line);
  }
  assert.equal(finish([clarify,['Caller','No.'],clarify,['Caller','Yes.']]),false);
});
test('end trigger appears once on each final response and never during intake or clarification',()=>{
  for(const [n,trigger] of sun.endCallPhrases.entries()){
    assert.ok(trigger.split(' ').length>=3);
    for(const [i,turns] of sun.examples.entries()){
      const matches=turns.flatMap(([role,line],j)=>role==='Receptionist'&&line.toLowerCase().includes(trigger)?[j]:[]);
      assert.deepEqual(matches,i===[0,3][n]?[turns.length-1]:[]);
    }
  }
  assert.match(sun.prompt,/endCall silently/);
  assert.match(sun.prompt,/After a pause, ask the full question again/);
});
test('voice audit requires a fresh reply, matching closing and an assistant disconnect',()=>{
  const {check}=require('../scripts/audit-sunday-consent');
  const turns=timed([...sun.examples[1],...sun.examples[0].slice(-2)]);
  const run=(rows=turns,endedReason='assistant-ended-call-with-hangup-task')=>check({turns:rows,expected:'approval',endedReason});
  const a=run();
  for(const key of ['fullQuestion','freshAnswer','matchingClose','oneClosing','assistantEnded'])assert.equal(a[key],true,key);
  const early=structuredClone(turns);
  early.at(-2).time=early.at(-3).endTime-1;
  assert.equal(run(early).freshAnswer,false);
  assert.equal(run(turns,'customer-ended-call').assistantEnded,false);
  assert.equal(run(turns,'exceeded-max-duration').assistantEnded,false);
  assert.equal(run([...turns,{role:'bot',message:'Goodbye.'}]).oneClosing,false);
  const refusal=timed([...sun.examples[1],['Caller','No, please do not text me.'],sun.examples[3].at(-1)]);
  assert.equal(run(refusal).matchingClose,false);
  assert.equal(check({turns:refusal,expected:'refusal'}).freshAnswer,true);
});
test('refusal applies even if clarification dropped the second text, never authorize on that wording',()=>{
  const {check}=require('../scripts/audit-sunday-consent');
  const turns=timed([...sun.examples[1],['Caller','No. Please do not text me.'],sun.examples[3].at(-1)]);
  turns.at(-3).message=sun.permission.replace('confirmation text','confirmation');
  const result=check({turns,expected:'refusal',endedReason:'assistant-said-end-call-phrase'});
  assert.equal(result.assistantEnded,true);
  assert.equal(result.fullQuestion,false);
  assert.equal(result.explicitRefusal,true);
  assert.equal(result.matchingClose,true);
  turns.at(-2).message='Yes, you may.';
  assert.equal(check({turns,expected:'approval'}).freshAnswer,false);
  assert.equal(decision(turns.slice(0,-1)),false);
});
test('an uncertain yes or missing answer timing cannot pass the rehearsal audit',()=>{
  const {check}=require('../scripts/audit-sunday-consent');
  const turns=timed([...sun.examples[1],...sun.examples[0].slice(-2)]);
  const ok=()=>check({turns,expected:'approval'}).freshAnswer;
  turns.at(-2).message='Yes, you may?';
  assert.equal(ok(),false);
  turns.at(-2).message='Yes, you may.';
  delete turns.at(-2).endTime;
  assert.equal(ok(),false);
});
test('flag a missing street name separately from the permission outcome',()=>{
  const {audit}=require('../scripts/audit-sunday-correction');
  const street=['user','12 Birch Avenue in Niagara Falls.'];
  const dropped=['bot','Ceiling fan repair at 12 Avenue, next week.'];
  const complete=['bot','Ceiling fan repair at Twelve Birch Avenue, next week.'];
  assert.equal(audit([street,dropped]).streetPreserved,false);
  assert.equal(audit([street,complete]).streetPreserved,true);
  assert.equal(audit([complete]).streetPreserved,null);
});
