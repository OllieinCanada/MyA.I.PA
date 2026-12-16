'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const timeline = require('../server/callEventTimeline');
const audit = require('../server/callConversationAudit');

let report, data, folder;
test.before(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-334-'));
  const run = spawnSync(process.execPath, ['scripts/replay-controlled-voice.js','--scenario=call-334','--out='+folder], {
    cwd:path.resolve(__dirname,'..'), env:{PATH:process.env.PATH, NODE_ENV:'test'}, encoding:'utf8',timeout:15000
  });
  assert.equal(run.status,0,run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.actualSmsSent,0);
  data = JSON.parse(fs.readFileSync(result.fullRecord));
  report = data.audit;
});
test.after(() => {if(folder)fs.rmSync(folder,{recursive:true,force:true});});

test('Clipped-name HTTP replay connects the quote and the saved name to fresh permission', () => {
  const run = spawnSync(process.execPath, ['scripts/replay-controlled-voice.js','--scenario=clipped-name','--out='+path.join(folder,'name')], {
    cwd:path.resolve(__dirname,'..'), env:{PATH:process.env.PATH, NODE_ENV:'test'}, encoding:'utf8',timeout:15000
  });
  assert.equal(run.status,0,run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.actualSmsSent,0);
  const record = JSON.parse(fs.readFileSync(result.fullRecord));
  const turns = record.audit.eventTimeline.turns;
  assert.equal(turns.length,10);
  assert.equal(turns[2].question.text,'The team offers a free installation quote.');
  assert.equal(turns[2].receipt.rule,'name_from_context');
  assert.equal(turns[2].receipt.questionSource,'pending_field');
  assert.equal(turns[2].receipt.audioVerified,false);
  assert.equal(turns[2].saved.fields.name,'Michael');
  assert.equal(turns.at(-1).receipt.rule,'fresh_permission');
  assert.equal(record.rehearsal.customerStubPosts,1);
  assert.equal(record.rehearsal.deliveryVerified,false);
  const pdf=fs.readFileSync(result.pdf,'latin1');
  for(const text of ['EXAMPLE ONLY','Michael','Yes, you may.','Confirmed permission'])assert.ok(pdf.includes(text),text);
});

test('QA-02/04 connects replay evidence, revision links, report, authorization and test sender', () => {
  const turns = report.eventTimeline.turns;
  assert.equal(turns.length, data.exchanges.length);
  assert.equal(data.rehearsal.deliveryVerified,false);
  assert.equal(data.rehearsal.customerStubPosts,1);
  assert.equal(data.rehearsal.ownerStubPosts,1);
  const byId = new Map(turns.map(t=>[t.id,t]));
  for(const t of turns) {
    const r=t.receipt;
    assert.equal(r.decisionId,t.id);
    assert.equal(r.rule,t.decision.rule);
    assert.equal(r.rulesVersion,data.state.audit[0].decision.rulesVersion);
    assert.equal(r.audioVerified,false);
    assert.ok(Number.isInteger(r.timing.processingMs) && r.timing.processingMs>=0);
    assert.equal(r.afterRevision,byId.get(r.afterEvidence).saved.revision);
    if (r.beforeRevision!==null) assert.equal(byId.get(r.beforeEvidence).saved.revision,r.beforeRevision);
  }
  const blocked=turns[1];
  assert.equal(blocked.expected.field,'safetyConcern');
  assert.equal(blocked.question.text,'Is there an electrical');
  assert.equal(blocked.receipt.questionSource,'mismatch');
  assert.equal(blocked.receipt.reason,'question_mismatch');
  assert.equal(blocked.receipt.beforeEvidence,blocked.receipt.afterEvidence);
  assert.equal(blocked.receipt.playback,'segment');
  assert.equal(turns[2].decision.rule,'safety_answer_accepted');
  const change=turns.at(-2), consent=turns.at(-1);
  assert.equal(change.receipt.rule,'caller_correction_saved');
  assert.deepEqual(change.receipt.changedFields,['city']);
  assert.equal(byId.get(change.receipt.beforeEvidence).saved.fields.city,'Welland');
  assert.match(change.saved.fields.city,/^Thorold\.?$/);
  assert.equal(consent.receipt.beforeEvidence,change.id);
  assert.equal(consent.receipt.reason,'permission_verified');
  assert.equal(consent.receipt.rule,'fresh_permission');
  assert.equal(report.eventTimeline.delivery.customer.state,'accepted');
  assert.match(audit.markdown(report),/"questionSource": "mismatch"/);
  const pdf=fs.readFileSync(path.join(folder,'call-check.pdf'),'latin1');
  for(const text of ['EXAMPLE ONLY','Thorold','Welland','Yes. You may.','Confirmed permission'])assert.ok(pdf.includes(text),text);
});

test('legacy rejections never borrow earlier playback, omitted revisions, or handler latency', () => {
  const f=structuredClone(report);
  const rejected=f.captures.find(c=>c.rejection);
  delete rejected.rejection.diagnostics;
  delete rejected.requestStartRecorded;
  rejected.database.decision.diagnostics.playback='words_complete';
  const attempt=()=>timeline.project(f).turns.find(t=>t.id===rejected.id);
  assert.equal(attempt().receipt.playback,'unknown');
  assert.equal(attempt().receipt.reason,'unavailable');
  assert.equal(attempt().receipt.timing.processingMs,null);
  f.captures.shift();
  assert.equal(attempt().receipt.beforeRevision,null);
  assert.equal(attempt().receipt.afterRevision,null);
  assert.deepEqual(timeline.project(audit.stripAudit(f)).turns,[]);
});

test('no receipt for a transcript-only entry or an unmatched database read', () => {
  const f=structuredClone(report);
  f.captures[0].database.fields.city='Wrong city';
  f.providerEvents.push({kind:'speech',role:'user',id:'extra',text:'Unknown'});
  const rows=timeline.project(f).turns;
  assert.equal(rows.find(t=>t.id===f.captures[0].id).receipt,undefined);
  assert.equal(rows.find(t=>t.id==='unlinked-extra').receipt,undefined);
  const rejected=f.captures.find(c=>c.rejection);
  Object.assign(rejected.rejection.diagnostics,{playback:'words_complete',stopAt:null,reason:'private'});
  const r=timeline.project(f).turns.find(t=>t.id===rejected.id).receipt;
  assert.equal(r.playback,'ambiguous');
  assert.equal(r.reason,'unavailable');
});
