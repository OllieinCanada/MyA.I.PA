'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {renderPdf} = require('../server/callAuditPdf');
const {renderedPageCount} = require('../server/callAuditVerification');

let sample;
test.before(() => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-report-pages-'));
  try {
    const run = spawnSync(process.execPath, ['scripts/replay-controlled-voice.js', '--scenario=call-334', '--out=' + out], {
      cwd: path.resolve(__dirname, '..'), env: {PATH: process.env.PATH, NODE_ENV: 'test'}, encoding: 'utf8', timeout: 20000
    });
    assert.equal(run.status, 0, run.stderr);
    const metadata = JSON.parse(run.stdout);
    assert.equal(metadata.actualSmsSent, 0);
    sample = JSON.parse(fs.readFileSync(metadata.fullRecord)).audit;
  } finally {
    fs.rmSync(out, {recursive: true, force: true});
  }
});
const safetyBlock = file => file.captures.find(c => c.rejection?.expectedField === 'safetyConcern');

test('the printed decision includes the clipped words, retry, matching save and separate consent', () => {
  const body = renderPdf(sample).toString('latin1');
  for (const label of [
    'Blocked checks by step', 'Blocked reply / Safety', 'Expected', safetyBlock(sample).rejection.expectedQuestion,
    'Received', '(Is there an electrical)', 'Why blocked', 'Question did not match', 'Kept save 1',
    'Playback', 'The ending is unconfirmed', 'Welland', 'Thorold', 'Confirm new details',
    'Yes. You may.', 'Confirmed permission for both texts', 'Simulated texts only', 'No real text was sent'
  ]) assert.ok(body.includes(label), label);
  assert.doesNotMatch(body, /Accepted by messaging provider|Carrier confirmed delivery/);
});

test('speech events are clues, and missing timing or saved state stays uncertain', () => {
  const file = structuredClone(sample);
  const block = safetyBlock(file);
  const info = block.rejection.diagnostics;
  info.reason = 'missing_timing';
  info.playback = 'interrupted';
  block.database.fields.jobDetails = 'a changed value';
  const body = renderPdf(file).toString('latin1');
  assert.match(body, /Vapi logged an interruption/);
  assert.match(body, /timing did not link/);
  assert.match(body, /Earlier save unverified/);
  assert.doesNotMatch(body, /Kept save 1/);
  info.playback = 'words_complete';
  info.stopAt = null;
  assert.match(renderPdf(file).toString(), /speech reports were unclear/);
  delete block.rejection.diagnostics;
  assert.match(renderPdf(file).toString(), /Unknown. Check the recording/);
});

test('QA-12 keeps the decision panel and last consent readable across full and overflowing pages', () => {
  for (const count of [3, 12, 13, 14, 15, 16, 32, 37, 38, 61, 74]) {
    const file = structuredClone(sample);
    const checks = file.captures.filter(c => c.name === 'manage_controlled_request');
    file.captures = [...checks.slice(0, Math.min(count - 1, checks.length - 1)), checks.at(-1)];
    file.providerEvents = Array.from({length:count - file.captures.length}, (_, i) => ({
      id:'extra-' + i, kind:'speech', role:'user', text: 'Repeated reply +19055550123'
    }));
    const pdf = renderPdf(file);
    const body = pdf.toString('latin1');
    assert.equal(renderedPageCount(pdf), count <= 15 ? 1 : count <= 37 ? 2 : 3);
    assert.ok(body.includes('Shown: ' + Math.min(count, 61) + ' of ' + count));
    if (count > 61) assert.ok(body.includes((count - 61) + ' rows left out'));
    assert.equal((body.match(/Blocked reply \/ Safety/g) || []).length, 1);
    assert.match(body, /Confirmed permission for both texts/);
    assert.doesNotMatch(body, /19055550123/);
    for (const [,size,x,y] of body.matchAll(/F[12] ([.\d]+) Tf 1 0 0 1 (\d+) (\d+) Tm/g)) {
      assert.ok(+size >= 10 && +x >= 36 && +x < 576 && +y >= 43 && +y <= 765);
    }
  }
});

test('caller exits distinguish an unfinished call from missing evidence without hiding failures', () => {
  const file = structuredClone(sample);
  file.captures = file.captures.slice(0, 3);
  file.providerEvents = [];
  file.findings = [{code:'CALLER_EXIT_DURING_INTAKE',status:'review'}];
  assert.match(renderPdf(file).toString(), /caller hung up before intake finished/);
  file.findings = [{code:'CALLER_EXIT_EVIDENCE_INCOMPLETE',status:'unknown'}];
  assert.match(renderPdf(file).toString(), /call ended with missing steps/);
  file.findings.push({code:'CONTROLLED_REPLY_FAILED',status:'fail'});
  assert.match(renderPdf(file).toString(), /AI stopped after your answer/);
});

test('a name recovered from context shows the expected words, received fragment, checked value and next step', () => {
  const file = structuredClone(sample);
  const name = file.captures.find(c => c.database?.decision?.stepBefore === 'name');
  file.captures = file.captures.slice(0, file.captures.indexOf(name) + 1);
  file.providerEvents = [];
  const previous = file.captures.at(-2);
  const prompt = file.frames.find(e => e.id === name.inputHistory.at(-2));
  prompt.text = 'The team offers a free installation quote.';
  name.database.decision.rule = 'name_from_context';
  const body = renderPdf(file).toString('latin1');
  for (const message of ['Recovered reply / Name', previous.result.nextQuestion, '(' + prompt.text + ')',
    'Why saved', 'The reply fit the open name question.', 'Name: Synthetic Caller', 'Next step - Get work address',
    'The ending is unconfirmed']) assert.ok(body.includes(message), message);

  // An unmatched earlier save cannot supply the expected wording.
  previous.database.decision.fieldsSha256 = '0'.repeat(64);
  const absent = renderPdf(file).toString('latin1');
  assert.match(absent, /Question missing/);
  assert.ok(!absent.includes(previous.result.nextQuestion));
  name.database.fields.name = 'Changed name';
  const changed = renderPdf(file).toString('latin1');
  assert.doesNotMatch(changed, /Recovered reply|fit the open name|Changed name/);
  assert.match(changed, /Missing decision. Save unknown/);
});

test('the PDF distinguishes a connection check from a rejected answer', () => {
  const file = structuredClone(sample);
  const c = safetyBlock(file);
  c.rejection.code = c.handlerFailure.code = 'controlled_final_transcript_pending';
  c.rejection.recoveryKind = 'connection_check';
  c.rejection.recoveryText = 'I am here.';
  const body = renderPdf(file).toString('latin1');
  assert.match(body, /The caller checked the connection/);
  assert.doesNotMatch(body, /Blocked reply|Blocked checks by step/);
});

test('339 HTTP replay links a merged reply, corrected recap, independent consent and two stub legs on one page', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(),'voice339-'));
  try {
    const run = spawnSync(process.execPath,['scripts/replay-controlled-voice.js','--scenario=call-339','--out='+out],
      {cwd:path.resolve(__dirname,'..'),env:{PATH:process.env.PATH,NODE_ENV:'test'},encoding:'utf8',timeout:20000});
    assert.equal(run.status,0,run.stderr);
    const meta = JSON.parse(run.stdout);
    const {audit} = JSON.parse(fs.readFileSync(meta.fullRecord));
    assert.equal(meta.actualSmsSent,0);
    assert.equal(audit.decisionTracker.coverageComplete,true);
    assert.equal(audit.memory.fields.find(f=>f.key==='city').state,'confirmed');
    assert.equal(audit.eventTimeline.turns.find(t=>t.decision.rule==='details_confirmed').receipt.repeat.why,'correction');
    const pdf = fs.readFileSync(meta.pdf);
    assert.equal(renderedPageCount(pdf),1);
    for(const label of ['Counted once','Details #2','Texts still need consent','1 after edit','Confirmed permission for both texts'])
      assert.ok(pdf.includes(label),label);
  } finally { fs.rmSync(out,{recursive:true,force:true}); }
});

test('a blocked turn with no earlier prompt still prints a PDF without inventing a question', () => {
  const file = structuredClone(sample);
  const block = safetyBlock(file);
  block.rejection.code = block.handlerFailure.code = 'controlled_final_transcript_pending';
  delete block.rejection.expectedQuestion;
  delete block.rejection.expectedField;
  delete block.database;
  const body = renderPdf(file).toString('latin1');
  assert.match(body, /Question missing/);
  assert.match(body, /Waiting for final words/);
});

test('350 HTTP replay labels the spelling follow-up and separate refusal on one page', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(),'voice350-'));
  try {
    const run = spawnSync(process.execPath,['scripts/replay-controlled-voice.js','--scenario=call-350','--out='+out],
      {cwd:path.resolve(__dirname,'..'),env:{PATH:process.env.PATH,NODE_ENV:'test'},encoding:'utf8',timeout:20000});
    assert.equal(run.status,0,run.stderr);
    const meta = JSON.parse(run.stdout);
    const {audit} = JSON.parse(fs.readFileSync(meta.fullRecord));
    assert.equal(meta.actualSmsSent,0);
    assert.equal(audit.decisionTracker.coverageComplete,true);
    assert.equal(audit.eventTimeline.turns.find(t=>t.decision.rule==='details_confirmed').receipt.repeat.why,'spelling');
    const pdf = fs.readFileSync(meta.pdf);
    assert.equal(renderedPageCount(pdf),1);
    for(const label of ['City spelling matched','1 after spelling','Texts still need consent','Caller declined both texts'])
      assert.ok(pdf.includes(label),label);
  } finally { fs.rmSync(out,{recursive:true,force:true}); }
});
