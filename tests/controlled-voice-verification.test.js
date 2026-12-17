const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { assess, run } = require('../scripts/verify-controlled-voice-call');
const fixture = () => ({ health: { ok: true, releaseCommit: 'new-head' }, expectedRelease: 'new-head',
  after: '2026-10-26T16:00:00Z', phoneId: 'phone-id', signup: { businessId:37,vapiPhoneNumberId:'phone-id',vapiAssistantId:'assistant-id' },
  call: { id:'call-id',type:'inboundPhoneCall',phoneNumberId:'phone-id',assistantId:'assistant-id',createdAt:'2026-10-26T16:01:00Z',startedAt:'2026-10-26T16:01:01Z',endedAt:'2026-10-26T16:01:05Z',endedReason:'customer-ended-call' },
  savedCalls:[{externalProvider:'vapi',externalId:'call-id',businessId:37,status:'COMPLETED',endedReason:'customer-ended-call',durationSec:4}] });

test('read-only evidence can prove one post-deployment inbound call and its canonical record',()=>{
  const result=assess(fixture());assert.equal(result.verified,true);assert.equal(result.callsSubmitted,0);
});
test('server-selected calls need the exact phone and unique persisted business binding',()=>{
  const input=fixture();delete input.call.assistantId;
  const result=assess(input);assert.equal(result.verified,true);
  assert.equal(result.assistantIdentityBasis,'exact_phone_and_persisted_call');
  for(const mutate of [
    x=>{x.phoneId='another-phone';},
    x=>{x.savedCalls=[];},
    x=>{x.savedCalls.push({...x.savedCalls[0]});},
    x=>{x.savedCalls[0].businessId=99;},
    x=>{delete x.signup.vapiAssistantId;},
    x=>{x.call.assistantId='';},
    x=>{x.savedCalls[0].externalId='other-call';},
  ]){
    const changed=structuredClone(input);mutate(changed);assert.equal(assess(changed).verified,false);
  }
});
test('a successful old call or outbound assistant shortcut cannot prove the repaired inbound route',()=>{
  for(const change of [{createdAt:'2026-10-26T15:00:00Z'},{type:'outboundPhoneCall'}]){
    const input=fixture();Object.assign(input.call,change);assert.equal(assess(input).verified,false);
  }
  const input=fixture();input.health.releaseCommit='old-head';assert.equal(assess(input).verified,false);
});
test('carrier completion, fallback speech and generic COMPLETED rows cannot prove AI answering',()=>{
  const input=fixture();input.call.endedReason='assistant-request-returned-error';delete input.call.assistantId;delete input.call.startedAt;
  assert.equal(assess(input).verified,false);
  input.call.endedReason='call.ending.hook-executed-say';assert.equal(assess(input).verified,false);
});
test('duplicate records and wrong business or assistant bindings fail verification',()=>{
  const a=fixture();a.savedCalls.push({...a.savedCalls[0]});assert.equal(assess(a).verified,false);
  const b=fixture();b.savedCalls[0].businessId=99;assert.equal(assess(b).verified,false);
  const c=fixture();c.call.assistantId='other';assert.equal(assess(c).verified,false);
});
test('helper rejects any apply flag before network access and has no call-creation operation',async()=>{
  await assert.rejects(run({argv:['--apply'],env:{},fetchImpl:()=>{throw Error('network forbidden');}}),/read-only/);
  const source=fs.readFileSync(require.resolve('../scripts/verify-controlled-voice-call'),'utf8');
  assert.doesNotMatch(source,/api\.twilio\.com|Calls\.json|Twiml|method:\s*['"]PATCH/);
});

test('notification verification cannot pass on queued SMS, wrong recipients or duplicate provider IDs',()=>{
  const input=fixture();input.requireNotifications=true;
  Object.assign(input.signup,{ownerPhone:'+15555550100',twilioPhoneNumber:'+15555550101'});input.call.customer={number:'+15555550102'};
  const result={name:'send_call_summaries_test',owner:{messageId:'SM'+'1'.repeat(32),toLast4:'0100',fromLast4:'0101'},customer:{messageId:'SM'+'2'.repeat(32),toLast4:'0102',fromLast4:'0101'}};
  Object.assign(input.savedCalls[0],{notificationEvidence:{available:true,owner:{accepted:true,delivered:false},customer:{accepted:true,delivered:false}},toolCallSummary:{results:[result]}});
  assert.equal(assess(input).verified,false);
  input.savedCalls[0].notificationEvidence.owner.delivered=true;input.savedCalls[0].notificationEvidence.customer.delivered=true;
  assert.equal(assess(input).verified,true);
  result.customer.toLast4='9999';assert.equal(assess(input).verified,false);result.customer.toLast4='0102';
  input.savedCalls[0].toolCallSummary.results.push({...result,customer:{...result.customer,messageId:'SM'+'3'.repeat(32)}});
  assert.equal(assess(input).verified,false);
});

test('one provider receipt cannot prove both recipients or hide conflicting delivery evidence',()=>{
  const input=fixture();
  input.requireNotifications=true;
  Object.assign(input.signup,{ownerPhone:'+15555550100',twilioPhoneNumber:'+15555550101'});
  input.call.customer={number:'+15555550102'};
  const evidence={accepted:true,delivered:true,receiptStatus:'delivered'};
  const message={name:'send_call_summaries_test',
    owner:{messageId:'SM'+'a'.repeat(32),toLast4:'0100',fromLast4:'0101'},
    customer:{messageId:'SM'+'b'.repeat(32),toLast4:'0102',fromLast4:'0101'}};
  Object.assign(input.savedCalls[0],{notificationEvidence:{available:true,owner:{...evidence},customer:{...evidence}},
    toolCallSummary:{results:[message, structuredClone(message)]}});
  const valid=assess(input);
  assert.equal(valid.verified,true,'repeated observations of the same two IDs are allowed');
  for(const [name,change] of [
    ['shared ID',rows=>rows.forEach(r=>{r.customer.messageId=r.owner.messageId.toUpperCase();})],
    ['unrecognized earlier ID',rows=>{rows[0].owner.messageId='bad-id';}],
    ['unidentified attempted send',rows=>rows.push({name:message.name,owner:{attempted:true}})],
    ['conflicting earlier recipient',rows=>{rows[0].customer.toLast4='9999';}],
    ['conflicting earlier sender',rows=>{rows[0].owner.fromLast4='9999';}],
    ['unresolved submission',rows=>{rows[0].owner.requiresReconciliation=true;}],
    ['incomplete phone suffix',(rows,x)=>{x.signup.ownerPhone='100';rows.forEach(r=>{r.owner.toLast4='100';});}],
    ['contradictory receipt',(rows,x)=>{x.savedCalls[0].notificationEvidence.customer.receiptStatus='failed';}],
  ]){
    const changed=structuredClone(input);
    change(changed.savedCalls[0].toolCallSummary.results,changed);
    assert.equal(assess(changed).verified,false,name);
  }
  assert.match(valid.scope,/last four digits/);
  assert.doesNotMatch(JSON.stringify(valid),/SMaaaa|SMbbbb|1555555/);
});

test('a provider response for another call fails before the authenticated dashboard read',async()=>{
  let count=0;
  const id='11111111-1111-1111-1111-111111111111';
  await assert.rejects(run({
    argv:['--call-id='+id,'--phone-id='+id,'--business-id=37','--after=2026-10-26T16:00:00Z','--release='+'a'.repeat(40)],
    env:{VAPI_API_KEY:'inert',ADMIN_PASSWORD:'inert'},
    fetchImpl:async()=>{count++;return {ok:true,json:async()=>({id:'different-call'})};}
  }),/call ID/);
  assert.equal(count,2);
});

test('PDF verification needs separate call-bound acknowledgements, one to three pages and a full record',()=>{
  const input=fixture();input.requireReport=true;
  const marker=(format,id)=>({format,businessId:37,deliveryState:'accepted',documentAcknowledged:true,
    providerMessageId:id,byteCount:4100,contentSha256:'a'.repeat(64)});
  input.savedCalls[0].intakeReport={telegram:{pdf:{...marker('call-audit-pdf:v1',2027),pageCount:1},record:marker('call-audit-record:v1',2028)}};
  for (const count of [1,2,3]) {
    input.savedCalls[0].intakeReport.telegram.pdf.pageCount=count;
    assert.equal(assess(input).verified,true);
  }
  for (const count of [0,4,1.5,'1',null,undefined]) {
    const changed=structuredClone(input);
    changed.savedCalls[0].intakeReport.telegram.pdf.pageCount=count;
    assert.equal(assess(changed).verified,false);
  }
  assert.match(assess(input).reportScope,/Human download or reading is not proven/);
  for(const mutate of [
    x=>{delete x.savedCalls[0].intakeReport;},
    x=>{x.savedCalls[0].intakeReport.telegram.pdf.deliveryState='pending';},
    x=>{x.savedCalls[0].intakeReport.telegram.pdf.documentAcknowledged=false;},
    x=>{x.savedCalls[0].intakeReport.telegram.pdf.businessId=99;},
    x=>{x.savedCalls[0].intakeReport.telegram.pdf.contentSha256='';},
    x=>{delete x.savedCalls[0].intakeReport.telegram.record;},
    x=>{x.savedCalls[0].intakeReport.telegram.record.providerMessageId=2027;},
    x=>{x.savedCalls[0].intakeReport.telegram.record.documentAcknowledged=false;},
    x=>{x.savedCalls[0].intakeReport.telegram.record.byteCount=0;},
  ]){
    const changed=structuredClone(input);mutate(changed);assert.equal(assess(changed).verified,false);
  }
});
test('report flag validation happens before any authentication or network access',async()=>{
  await assert.rejects(run({argv:['--require-report=maybe'],env:{},fetchImpl:()=>{throw Error('network forbidden');}}),/require-report/);
});
