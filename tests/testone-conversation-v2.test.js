'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {MARKER,MODE,TARGET,QUESTIONS,snapshotMode,normalizeTextConsent,missingIntake}=require('../server/testoneTextConsent');
const {assessConfirmationHistory}=require('../server/callConfirmation');
const {buildPrompt,patchFor,run,PRICE}=require('../scripts/testone-conversation-v2');
function source(){return `You are the agent for Synthetic Electric.\n## Business context\n- Signup repair visit fee: 100 dollars\n- Signup repair hourly rate: 10 dollars\n- Services: Fixture lighting\n## Voice and flow\nLegacy instructions\n## Safety and priority gate before pricing\nPreserve fixture safety instructions. Never approach downed wires.\n## Pricing: owner's individual choices\nMYAIPA_PRICING_CHOICES: {"includeVisitFee":true,"includeHourlyRate":true,"includeAssessment":true,"includePartsExtra":true,"installationFreeEstimate":true}\n## FINAL OVERRIDE: old duplicate prices\nTESTONE OBJECTIVE INTAKE PILOT v1\nLegacy permission rules.`;}
const rows=(q=QUESTIONS[0],a='Yes.')=>[{role:'assistant',content:q},{role:'user',content:a}];
const assess=r=>assessConfirmationHistory(normalizeTextConsent(r,'+15555550102'));
test('one consolidated prompt preserves facts and safety and removes old override blocks',()=>{
 const p=buildPrompt(source());assert.ok(p.includes('Fixture lighting'));assert.ok(p.includes('Preserve fixture safety instructions. Never approach downed wires.'));
 assert.equal(p.split(MARKER).length,2);assert.equal(p.split('MYAIPA_PRICING_CHOICES:').length,2);assert.equal(p.split(PRICE).length,2);
 assert.ok(!p.includes('FINAL OVERRIDE'));assert.ok(!p.includes('Legacy permission rules'));assert.ok(!p.includes('TESTONE OBJECTIVE INTAKE PILOT v1'));
});
for(const mutate of [s=>s.replace('100 dollars','101 dollars'),s=>s.replace('10 dollars','100 dollars'),s=>s.replace('"includePartsExtra":true','"includePartsExtra":false'),s=>s.replace('## Voice and flow','different heading'),s=>s+'\nMYAIPA_PRICING_CHOICES: {}'])test('unknown or changed facts require a new review before consolidation',()=>assert.throws(()=>buildPrompt(mutate(source()))));
test('the operator rejects an assistant with an unreviewed original prompt',()=>assert.throws(()=>patchFor({id:TARGET.assistantId,model:{messages:[{role:'system',content:source()}]}}),/SOURCE_CHANGED/));
test('v2 requires the runtime source to be deployed before any preview or provider operation',async()=>{
 let touched=false;await assert.rejects(run({release:'a'.repeat(40),sourceRelease:'b'.repeat(40),io:{admin:async()=>{touched=true;}}}),/DEPLOYED_SOURCE_REQUIRED/);assert.equal(touched,false);
});
for(const q of QUESTIONS)test('explicit two-text question with a fresh yes is accepted: '+q,()=>assert.equal(assess(rows(q)).allowed,true));
test('complete permission survives transcript punctuation variation without accepting truncated or extra speech',()=>{
 for(const punctuation of ['?','.',''])assert.equal(assess(rows(QUESTIONS[0].slice(0,-1)+punctuation)).allowed,true);
 assert.equal(assess(rows(QUESTIONS[0]+' Anything else?')).allowed,false);
 assert.equal(assess(rows(QUESTIONS[0].replace(' and send you a confirmation?','?'))).allowed,false);
});
test('permission comparison tolerates cosmetic spacing and case while retaining words and original evidence',()=>{
 const r=rows('Your request is saved. MAY  I TEXT THE BUSINESS THESE DETAILS AND SEND YOU A CONFIRMATION.');
 const before=structuredClone(r);assert.equal(assess(r).allowed,true);assert.deepEqual(r,before);
 for(const question of ['May I text the business these details and not send you a confirmation?',
  'May I text the business these details and send you a confirmation tomorrow?',
  'May I text the business these details and send you a confirmation? No, do not.',
  'May I text the business these details and send you confirmation?'])assert.equal(assess(rows(question)).allowed,false);
});
for(const q of ['May I send this request to the team now?','Should I send this request to the team now?','Should I save this request for review?', 'May I text the business these details?', 'May I text the business these details and send you a','May I text the business these details and send you a confirmation? Anything else?','Is that right?'])test('recap, legacy send, draft and incomplete permission do not authorise v2: '+q,()=>assert.equal(assess(rows(q)).allowed,false));
for(const answer of ['No.','Yes, but change the city.',"Yes, I've got",'Maybe.','Wait.','Yes?'])test('refusal and unfinished/uncertain approvals still refuse: '+answer,()=>assert.equal(assess(rows(QUESTIONS[0],answer)).allowed,false));
test('no backend-forced duplicate consent; one approved question is enough, interruptions need fresh approval',()=>{
 const r=rows();assert.equal(assess(r).allowed,true);
 const interrupted=rows('May I text the business these details and send you a');assert.equal(assess(interrupted).allowed,false);
 interrupted.push({role:'assistant',content:QUESTIONS[1]});assert.equal(assess(interrupted).allowed,false);
 interrupted.push({role:'user',content:'Yes, please.'});assert.equal(assess(interrupted).allowed,true);
 interrupted.push({role:'user',content:'No, stop.'});assert.equal(assess(interrupted).allowed,false);
});
test('wrong role quotations and later changes cannot supply current consent',()=>{
 for(const role of ['user','system','tool'])assert.equal(assess([{role,content:QUESTIONS[0]},{role:'user',content:'Yes.'}]).allowed,false);
 assert.equal(assess([...rows(),{role:'assistant',content:'I have changed your address.'}]).allowed,false);
 assert.equal(assess([...rows(),{role:'user',content:'Call tomorrow instead.'}]).allowed,false);
});
test('caller identity required and normalization never mutates original history',()=>{
 const r=rows(),copy=structuredClone(r);assert.equal(assessConfirmationHistory(normalizeTextConsent(r,undefined)).allowed,false);assert.deepEqual(r,copy);
});
test('only exact server-owned Testone snapshot identity enables the new mode',()=>{
 const g={...TARGET,assistantSnapshot:{model:{messages:[{role:'system',content:'facts\n'+MARKER+'\npolicy'}]}}};assert.equal(snapshotMode(g),MODE);
 for(const k of ['businessId','assistantId','phoneNumberId'])assert.equal(snapshotMode({...g,[k]:'other'}),null);
 assert.equal(snapshotMode({...g,assistantSnapshot:{model:{messages:[{role:'user',content:MARKER}]}}}),null);
 assert.equal(snapshotMode({...g,assistantSnapshot:{model:{messages:[{role:'system',content:'quoted '+MARKER}]}}}),null);
});
test('invalid missing job facts and yes-as-callback remain incomplete; messages need no invented job address',()=>{
 assert.deepEqual(missingIntake({requestType:'repair',name:'Unknown',bestCallbackTime:'Yes.'}),['name','jobDetails','streetAddress','city','bestCallbackTime']);
 assert.deepEqual(missingIntake({requestType:'message',name:'Fixture Caller',message:'Please call me',bestCallbackTime:'After lunch'}),[]);
 assert.deepEqual(missingIntake({requestType:'repair',name:'Fixture Caller',jobDetails:'Ceiling fan repair',streetAddress:'1 Test Avenue',city:'Fixture',bestCallbackTime:'Not provided'}),[]);
});
test('new operator entry is main-only and reuses the scoped encrypted bridge',()=>{
 const s=fs.readFileSync('.github/workflows/testone-conversation-v2.yml','utf8');assert.ok(s.includes("github.ref == 'refs/heads/main'"));assert.ok(s.includes('PILOT_VERSION: v2'));assert.ok(!/run:.*\$\{\{/.test(s));
});
