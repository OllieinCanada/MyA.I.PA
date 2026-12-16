'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const tracker=require('../server/callDecisionTracker'),audit=require('../server/callConversationAudit'),pdf=require('../server/callAuditPdf');
let folder,file,bytes;
test.before(()=>{
 folder=fs.mkdtempSync(path.join(os.tmpdir(),'decision-tracker-test-'));
 const r=spawnSync(process.execPath,['scripts/replay-controlled-voice.js','--scenario=decision-tracker','--out='+folder],{
  cwd:path.resolve(__dirname,'..'),env:{PATH:process.env.PATH,NODE_ENV:'test',TZ:'UTC'},encoding:'utf8',timeout:15000});
 assert.equal(r.status,0,r.stderr);const result=JSON.parse(r.stdout);assert.equal(result.actualSmsSent,0);assert.equal(result.synthetic,true);
 file=JSON.parse(fs.readFileSync(result.fullRecord)).audit;bytes=fs.readFileSync(result.pdf);
});
test.after(()=>{if(folder)fs.rmSync(folder,{recursive:true,force:true});});
test('real loopback controller decisions explain a stay, an advance and callback assent using matching saved revisions',()=>{
 const t=tracker.project(file);assert.equal(t.status,'recorded');assert.equal(t.coverageComplete,true);assert.equal(t.steps.length,11);
 const stayed=t.steps.find(s=>s.input==='Hi');assert.equal(stayed.from,'Get work city');assert.equal(stayed.to,'Get work city');
 assert.equal(stayed.outcome,'stayed');assert.match(stayed.why,/simpler words/);assert.equal(stayed.saved.length,0);
 const city=t.steps.find(s=>s.input==='Welland');assert.equal(city.outcome,'advanced');assert.equal(city.to,'Confirm callback number');
 assert.equal(city.saved[0].value,'Welland');assert.equal(city.saveState,'matching_database_revision_observed');
 const callback=t.steps.find(s=>s.stepBefore==='callbackNumber');assert.equal(callback.input,'Yes, you may.');
 assert.equal(callback.rule,'callback_assent_accepted');assert.equal(callback.saved[0].value,true);assert.match(callback.why,/agreed to use this number/);
 assert.deepEqual(t.versions.agentPlaybooks,['synthetic-tracker-demo-v1']);assert.match(t.versions.policyHashes[0],/^[a-f0-9]{64}$/);
 assert.deepEqual(tracker.highlights(t).map(s=>s.input),['Hi','Welland']);
});
test('a missing decision, mismatched input, stale revision or changed database value cannot become a verified step',()=>{
 for(const change of [c=>{delete c.database.decision;},c=>{c.database.decision.inputHash='0'.repeat(64);},
  c=>{c.result.revision++;},c=>{c.database.fields.city='Wrong town';},c=>{c.database.controlState.callbackNumberConfirmed=false;},
  c=>{c.database.source='Unverified acknowledgement';},c=>{c.database.decision.stepBefore='constructor';},c=>{c.database.decision.changedFields=['__proto__'];},c=>{c.database.decision.outcome='stayed';}]){
  const f=structuredClone(file),c=f.captures.find(c=>c.database?.decision?.rule==='callback_assent_accepted');change(c);f.captures=[c];
  const t=tracker.project(f);assert.equal(t.steps.length,0);assert.equal(t.unavailableExchanges,1);
  assert.ok(audit.reviewAudit(f).findings.some(f=>f.code==='DECISION_TRACKING_UNVERIFIED'&&f.status==='unknown'));
 }
});
test('legacy transcripts and an unknown rule never receive a reconstructed explanation',()=>{
 const old=structuredClone(file);for(const c of old.captures)if(c.database)delete c.database.decision;
 assert.equal(tracker.project(old).status,'not_recorded');assert.equal(tracker.project(old).steps.length,0);
 assert.match(pdf.renderPdf(old).toString('latin1'),/Missing decision. Save unknown/);
 const f=structuredClone(file);f.captures[0].database.decision.rule='invented_reason';
 assert.equal(tracker.project(f).steps[0].why,'The reason was not recorded.');
 assert.ok(audit.reviewAudit(f).findings.some(f=>f.code==='DECISION_TRACKING_UNVERIFIED'));
});
test('the sample is one readable page with excerpts and a companion record containing every retained step',()=>{
 const b=bytes.toString('latin1');assert.equal((b.match(/\/Type \/Page\b/g)||[]).length,1);
 for(const s of ['EXAMPLE ONLY','Live checks: 11','Asked for the same detail','Saved City: Welland', 'Last question in the live record','Yes, you may.', 'Confirmed permission for both texts', 'What My AI PA knew', 'Audio was not reviewed'])assert.ok(b.includes(s),s);
 assert.doesNotMatch(b,/callbackNumber|preferredStartDate|nextField/);
 const record=fs.readFileSync(path.join(folder,'full-record.txt'),'utf8');assert.match(record,/Step-by-step decision tracker/);
 assert.match(record,/callback_assent_accepted/);assert.match(record,/Yes, you may/);
 assert.equal(pdf.brief(file).trackerHighlights.length,2);
});
test('expiry removes recorded inputs and cached trackers instead of showing old values again',()=>{
 const f=structuredClone(file);f.decisionTracker={steps:[{input:'PRIVATE_CACHED_WORDS'}]};
 const stripped=audit.stripAudit(f);assert.equal(Object.hasOwn(stripped,'decisionTracker'),false);
 const t=tracker.project({...f,valuesExpired:true});assert.equal(t.status,'expired');assert.deepEqual(t.steps,[]);
 assert.ok(!JSON.stringify(t).includes('PRIVATE_CACHED_WORDS'));assert.ok(!pdf.renderPdf({...f,valuesExpired:true}).toString().includes('Welland'));
});
test('a limited record reports partial coverage rather than claiming the full decision sequence',()=>{
 const f=structuredClone(file);f.truncated=true;assert.equal(tracker.project(f).coverageComplete,false);
 assert.equal(tracker.project(f).status,'partial');
 f.truncated=false;f.captures=f.captures.filter(c=>c.database?.decision?.revision!==2);
 assert.equal(tracker.project(f).status,'partial');
  assert.ok(audit.reviewAudit(f).findings.some(f=>f.code==='DECISION_TRACKING_UNVERIFIED'));
});
