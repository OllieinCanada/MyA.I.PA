'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const audit=require('../server/callConversationAudit');
const question='May I text the team and send your confirmation to 9 0 5 5 5 5 0 1 0 2?';
function evaluate(rows,{captured=true}={}){
 const call={id:'synthetic-audit-call',assistantId:'synthetic-assistant',phoneNumberId:'synthetic-phone',customer:{number:'+19055550102'},artifact:{messages:rows}};
 const journal=captured?{version:1,businessId:7,binding:audit.binding(call),expiresAt:Date.now()+60000,frames:[],
  captures:[{id:'synthetic-capture',toolCallId:'send',name:'send_call_summaries_synthetic',arguments:{},result:{ok:true},inputHistory:[]}]}:null;
 return audit.buildAudit(call,{businessId:7,journal});
}
const send={role:'tool_calls',toolCalls:[{id:'send',type:'function',function:{name:'send_call_summaries_synthetic',arguments:'{}'}}]};
const end={role:'tool_calls',toolCalls:[{id:'end',type:'function',function:{name:'endCall',arguments:'{}'}}]};
const ended={role:'tool_call_result',toolCallId:'end',name:'endCall',result:'Success.'};
test('native endCall is retained as provider evidence without pretending a backend exchange is missing',()=>{
 const a=evaluate([{role:'user',message:'Yes, please.'},send,end,ended]);
 assert.ok(a.providerEvents.some(e=>e.kind==='tool_request'&&e.name==='endCall'));
 assert.ok(!a.findings.some(f=>f.code==='BACKEND_INPUT_NOT_CAPTURED'));
 const file=audit.exportAudit({id:12,businessId:7,toolCallSummary:{intakeReport:{version:1,audit:a}},caller:null});
 assert.equal(file.wordTestCases.find(e=>e.tool==='endCall').executionSource,'provider_native');
});
test('missing application requests remain unknown and name the actual evidence even beside a native call ending',()=>{
 const a=evaluate([send,end,ended],{captured:false});
 const f=a.findings.find(f=>f.code==='BACKEND_INPUT_NOT_CAPTURED');assert.ok(f);
 assert.equal(f.evidence.length,1);assert.equal(a.providerEvents.find(e=>e.id===f.evidence[0]).name,'send_call_summaries_synthetic');
 assert.ok(a.findings.some(f=>f.code==='ORIGINAL_BACKEND_EVIDENCE_UNAVAILABLE'));
});
test('a malformed or unconfirmed endCall is not silently excluded from missing evidence',()=>{
 for(const rows of [[end],...['{"unexpected":true}','{','[]','null'].map(argumentsText=>[{...end,toolCalls:[{...end.toolCalls[0],function:{name:'endCall',arguments:argumentsText}}]},ended])])
  assert.ok(evaluate(rows).findings.some(f=>f.code==='BACKEND_INPUT_NOT_CAPTURED'));
});
test('repeated permission after recap and assent is found despite number formatting and terminal punctuation',()=>{
 const a=evaluate([{role:'bot',message:'A ceiling fan repair in Sampletown. '+question},{role:'user',message:'Yes, please.'},
  {role:'bot',message:'May I text the team and send your confirmation to plus 1 9 0 5 5 5 5 0 1 0 2.'},send]);
 const f=a.findings.find(f=>f.code==='REPEATED_QUESTION_AFTER_REPLY');assert.equal(f.status,'review');
 assert.ok(f.evidence.some(id=>a.providerEvents.find(e=>e.id===id)?.role==='user'));
});
test('different question targets and questions without an intervening reply are not treated as the same answered question',()=>{
 for(const rows of [[{role:'bot',message:question},{role:'user',message:'Use another number.'},{role:'bot',message:question.replace('0 1 0 2','0 1 0 3')}],
  [{role:'bot',message:question},{role:'bot',message:question}]])
  assert.ok(!evaluate(rows).findings.some(f=>f.code==='REPEATED_QUESTION_AFTER_REPLY'));
});
test('waiting narration on managed sending calls is flagged separately from request rejection or delivery',()=>{
 const rows=[{role:'user',message:'Yes.'},{role:'bot',message:'1 moment.'},send];
 const f=evaluate(rows).findings.find(f=>f.code==='WAITING_NARRATION');assert.equal(f.status,'review');
 assert.ok(!evaluate(rows.filter(r=>r!==send)).findings.some(f=>f.code==='WAITING_NARRATION'));
});
test('a city mismatch and an availability question submitted as ASAP are reviewable with exact speech evidence',()=>{
 const rows=[{role:'user',message:'Sampletown.'},{role:'bot',message:'When would you ideally like the work to begin?'},
  {role:'user',message:'When can you get someone out?'},{role:'bot',message:'To recap, a repair in Differenttown. '+question},
  {...send,toolCalls:[{...send.toolCalls[0],function:{name:'send_call_summaries_synthetic',arguments:JSON.stringify({city:'Sampletown',preferredStartDate:'As soon as possible'})}}]}];
 const a=evaluate(rows);for(const code of ['RECAP_CITY_NOT_MATCHED','START_PREFERENCE_INFERRED']){
  const f=a.findings.find(f=>f.code===code);assert.equal(f.status,'review');assert.ok(f.evidence.some(id=>a.providerEvents.find(e=>e.id===id)?.role==='user'));
 }
 rows[2].message='As soon as possible. When can you get someone out?';rows[3].message='To recap, a repair in Sampletown. '+question;
 const b=evaluate(rows);assert.ok(!b.findings.some(f=>['RECAP_CITY_NOT_MATCHED','START_PREFERENCE_INFERRED'].includes(f.code)));
 assert.ok(b.findings.some(f=>f.code==='RECAP_CITY_MATCHED'&&f.status==='pass'));
});
