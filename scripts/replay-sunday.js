'use strict';

// Offline only. Input is the de-identified call or an optional local array
// of transcripts. No SDK, microphone, credentials, sender or provider reads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fixture = require('../tests/fixtures/sunday406.json');
const { ROUTE, PERMISSION, SAFETY, NO_RATE, prepareSundayPatch, END_CALL_ID, sundayDecision } = require('../server/sundayReceptionist');
const { confirmationMessages, automaticSummaryToolDefinition } = require('../server/automaticCallNotifications');
const { normalizeCombinedConfirmation } = require('../server/combinedCallConfirmation');
const { assessConfirmationHistory } = require('../server/callConfirmation');
const number = '+19055550102';

function candidate() {
  // Use retained business and pricing sections, with an inert local tool definition.
  const pricing = JSON.parse(fixture.businessSections.match(/^MYAIPA_PRICING_CHOICES: (.+)$/m)[1]);
  const model = {provider:'openai',model:'gpt-4o',toolIds:[END_CALL_ID],
    tools:[automaticSummaryToolDefinition('send_call_summaries_auto_2159_7d7c4574_v1')],
    messages:[{role:'system',content:fixture.businessSections}]};
  return prepareSundayPatch({...ROUTE,assistantSnapshot:{model}},pricing).model;
}

function decision(messages) {
  const message = {call:{type:'inboundPhoneCall',customer:{number}},
    timestamp:messages.at(-1).endTime,artifact:{messages}};
  const rows = confirmationMessages(message);
  return sundayDecision(rows,message).proof.allowed;
}

function scripted(turns) {
  return turns.map((message,i)=>({role:i%2?'user':'bot',message,time:1000+i*2000,endTime:2000+i*2000}));
}

// Counterfactual. The old call never asked about safety, collected a name
// or obtained a callback time. Never manufacture those answers in its record.
function example() {
  return scripted([
    fixture.turns[0][3],fixture.turns[1][3],
    'Did you mean a ceiling fan?', 'Yes.',
    'Ceiling fan repair, got it. '+SAFETY,'No.',
    NO_RATE+' May I have your name?', 'Alex.',
    'Is this the best callback number?', 'Yes. It is.',
    'What is the address?', '12 Birch Street in Hamilton.',
    'When would you like work to start?', 'Sometime next week.',
    'When should the team call you?', 'After five.',
    'Ceiling fan repair at 12 Birch Street in Hamilton, next week, callback after five. '+PERMISSION,
    "What's the pricing?", NO_RATE+' '+PERMISSION,'Yes.'
  ]);
}

function replay406() {
  const actual = fixture.turns.map(([role,time,endTime,message])=>({role,time,endTime,message}));
  const requests = actual.filter(row=>row.message.includes('send your confirmation to'));
  assert.equal(requests.length,2);
  const original = [];
  for (const [i,row] of actual.entries()) {
    if (row.role !== 'user') continue;
    const prefix = actual.slice(0,i+1);
    assert.equal(decision(prefix),false);
    if (row.time >= 85000) {
      const history=confirmationMessages({artifact:{messages:prefix}});
      const legacy=assessConfirmationHistory(normalizeCombinedConfirmation(history,number));
      assert.equal(legacy.allowed,false);
      original.push({ms:row.time,reason:legacy.reason});
    }
  }
  assert.equal(original.length,2);
  const revised = example();
  assert.deepEqual(revised.flatMap((row,i)=>row.role==='user' && decision(revised.slice(0,i+1))?[i]:[]),[revised.length-1]);
  for(const answer of ['No.',"No, please don't send any texts.",'Only the team.','Actually, change the date.']){
    assert.equal(decision([...revised.slice(0,-1),{...revised.at(-1),message:answer}]),false);
  }
  return {historicalTurns:actual.length, original, scriptedApproval:'final SMS yes only', realMessages:0};
}

function replayArchive(archive) {
  const checks = [];
  for(const [label,turns] of Object.entries(archive)){
    const rows=turns.map(([role,start,end,message])=>({role,time:start*1000,endTime:end==null?undefined:end*1000,message}));
    let userTurns=0, approvals=0, refusals=0, safetyClear=0, safetyHeld=0, callbackClear=0, callbackHeld=0;
    for(const [i,r] of rows.entries()){
      if(r.role!=='user') continue;
      userTurns++;
      // A historical question from another route cannot enable Sunday.
      assert.equal(decision(rows.slice(0,i+1)),false,label+' original turn '+i);
      const prompt=rows[i-1]?.role==='bot' ? rows[i-1].message : '';
      if(/safety concern/i.test(prompt)){
        const variant=example();
        variant[5].message=r.message;
        const allowed=decision(variant);
        assert.equal(allowed,/^no(?:[., ]+there is no danger)?[.]$/i.test(r.message),label+' safety '+i);
        if(allowed)safetyClear++;else safetyHeld++;
      }
      if(/best (?:callback|number|mobile)/i.test(prompt)){
        const variant=example();
        variant[9].message=r.message;
        const allowed=decision(variant);
        assert.equal(allowed,/^(yes|yeah)[.]$/i.test(r.message),label+' callback '+i);
        if(allowed)callbackClear++;else callbackHeld++;
      }
      if(!/may i text|can i text/i.test(prompt)) continue;
      // Test recorded response wording separately against scripted complete
      // Sunday prerequisites. This does not claim original audio consent.
      const variant=example();
      variant.at(-1).message=r.message;
      const allowed=decision(variant);
      if(/^no\b/i.test(r.message)) refusals++;
      if(allowed) approvals++;
      assert.equal(allowed,/^(yes, please|yes|yeah|yep|you sure can)\.$/i.test(r.message),label+' response '+i);
    }
    checks.push({label,userTurns,approvals,refusals,safetyClear,safetyHeld,callbackClear,callbackHeld});
  }
  return checks;
}

if(require.main === module){
  const model=candidate();
  const result={call406:replay406()};
  if(process.argv[2]) result.archived=replayArchive(JSON.parse(fs.readFileSync(process.argv[2],'utf8')));
  if(process.argv[3]) fs.writeFileSync(process.argv[3],model.messages[0].content+'\n',{flag:'wx'});
  console.log(JSON.stringify(result,null,2));
}
module.exports={candidate,replay406,replayArchive,example,decision};
