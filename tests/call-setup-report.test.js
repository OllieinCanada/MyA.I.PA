'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const audit = require('../server/callConversationAudit'), pdf = require('../server/callAuditPdf');
const reason = 'call.ending.hook-executed-say';
function build(endedReason, messages = []) {
  return audit.buildAudit({id:'synthetic-setup-call',endedReason,artifact:{messages}}, {businessId:7});
}
function exported(value, endedReason = reason) {
  return audit.exportAudit({id:306,businessId:7,status:'FAILED',externalId:'synthetic-setup-call',endedReason,
    toolCallSummary:{intakeReport:{version:1,audit:value}}});
}
test('a dotted setup reason is retained and reported as a confirmed setup failure, with missing speech still unknown', () => {
  const value = build(reason), file = exported(value);
  assert.equal(file.call.endedReason, reason);
  assert.equal(file.callEnding.setupFailureReason, reason);
  assert.equal(file.findings.find(f=>f.code==='ASSISTANT_SETUP_FAILED').status, 'fail');
  assert.ok(file.findings.some(f=>f.code==='SPOKEN_EXCHANGE_UNAVAILABLE'&&f.status==='unknown'));
  assert.equal(file.plainTranscript, null);assert.deepEqual(file.providerEvents, []);
  const brief = pdf.brief(file);
  assert.equal(brief.title, 'CALL PROBLEM');
  assert.equal(brief.issues[0].code, 'ASSISTANT_SETUP_FAILED');
  assert.match(brief.issues[0].evidence, /call\.ending\.hook-executed-say/);
  assert.doesNotMatch(brief.issues[0].evidence, /no matching original input/);
  const bytes = pdf.renderPdf(file).toString('latin1');
  assert.equal((bytes.match(/\/Type \/Page\b/g)||[]).length, 1);
  assert.match(bytes, /AI receptionist could not connect/);
});
test('a later generic carrier completion does not erase the earlier reported setup failure', () => {
  const value = audit.mergeAudits(build(reason), build('call.in-progress.twilio-completed-call'));
  const file = exported(value, 'call.in-progress.twilio-completed-call');
  assert.equal(file.call.endedReason, 'call.in-progress.twilio-completed-call');
  assert.equal(file.callEnding.reason, 'call.in-progress.twilio-completed-call');
  assert.equal(file.callEnding.setupFailureReason, reason);
  assert.ok(file.findings.some(f=>f.code==='ASSISTANT_SETUP_FAILED'));
  assert.deepEqual(file.providerEvents, []);
});
test('legacy and expired audit exports can label canonical setup metadata without restoring caller words', () => {
  for(const expired of [false,true]) {
    const value = build('');delete value.callEnding;
    if(expired)Object.assign(value,{valuesExpired:true,plainTranscript:null,providerEvents:[],captures:[],frames:[]});
    const file = exported(value);
    assert.equal(file.call.endedReason, reason);
    assert.ok(file.findings.some(f=>f.code==='ASSISTANT_SETUP_FAILED'));
    assert.equal(file.plainTranscript,null);assert.deepEqual(file.frames,[]);
    assert.equal((pdf.renderPdf(file).toString('latin1').match(/\/Type \/Page\b/g)||[]).length,1);
  }
});
test('normal endings, an intentional forward and unknown codes never invent an assistant setup cause', () => {
  for(const code of ['customer-ended-call','assistant-ended-call','call.in-progress.twilio-completed-call','assistant-request-returned-forwarding-phone-number','future.reason']) {
    const file = exported(build(code),code);
    assert.equal(file.call.endedReason,code);
    assert.ok(!file.findings.some(f=>f.code==='ASSISTANT_SETUP_FAILED'));
  }
  assert.equal(exported(build('bad reason/with url'),'bad reason/with url').call.endedReason,'');
});
test('only documented assistant-request failures and their fallback handlers are classified', () => {
  for(const code of [...require('../server/voiceCallReliability').ASSISTANT_REQUEST_FAILURES,'call.ending.hook-executed-transfer']) {
    const file=exported(build(code),code);
    assert.equal(file.findings.find(f=>f.code==='ASSISTANT_SETUP_FAILED').status,'fail');
  }
});
