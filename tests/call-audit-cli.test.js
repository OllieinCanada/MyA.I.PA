'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {evaluate,run}=require('../scripts/evaluate-call-audit'),audit=require('../server/callConversationAudit');
test('offline evaluation derives flags from exported inputs without trusting old finding labels',()=>{
 const file={...audit.buildAudit({artifact:{messages:[{role:'bot',message:'Which city? What time?'}]}},{businessId:7}),wordTestCases:[]};file.findings=[];
 const out=evaluate(file);assert.ok(out.findings.some(f=>f.code==='MULTIPLE_QUESTIONS'));assert.equal(out.mode,'offline_saved_evidence_only');assert.match(out.limitation,/No calls/);
});
test('CLI produces private assessment and word-case files without overwriting the source',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-audit-cli-'));try{
  const input=path.join(dir,'input.json'),output=path.join(dir,'assessment.json'),cases=path.join(dir,'cases.json');
  fs.writeFileSync(input,JSON.stringify({...audit.buildAudit({transcript:'Synthetic transcript'},{businessId:7}),wordTestCases:[{evidence:'case-one',callerInput:'Synthetic phrase'}]}));const before=fs.readFileSync(input,'utf8');
  const pdf=path.join(dir,'brief.pdf');assert.equal(run(['--input',input,'--output',output,'--cases-output',cases,'--pdf-output',pdf]).externalRequests,0);assert.equal(fs.readFileSync(input,'utf8'),before);
  assert.match(fs.readFileSync(pdf).toString(),/^%PDF-1.4/);assert.equal(fs.statSync(pdf).mode&0o777,0o600);assert.throws(()=>run(['--input',input,'--output',output,'--pdf-output',input]),/distinct/);
  assert.equal(JSON.parse(fs.readFileSync(cases)).wordTestCases[0].callerInput,'Synthetic phrase');assert.throws(()=>run(['--input',input,'--output',input]),/distinct/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('unknown versions, malformed structures and oversized event lists cannot receive a misleading assessment',()=>{
 for(const value of [{},{version:2}, {...audit.buildAudit({},{businessId:7}),providerEvents:Array(1201).fill({})}])assert.throws(()=>evaluate(value),/supported/);
});
