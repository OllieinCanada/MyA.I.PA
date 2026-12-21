'use strict';
// A deterministic transcript audit, not an LLM or audio simulation.
const {build}=require('./build-conversation-v14');
const {decision,replay406,replayArchive}=require('./replay-sunday');
const {detectHazard}=require('../server/voiceHazards');
const office=require('../tests/fixtures/sunday-office.json');
const source=require('../tests/fixtures/sunday406.json').businessSections;
function audit(turns){
  const flags=new Set();
  let clearFan=false,askedSafety=false;
  for(const [role,line] of turns){
    if(role==='user'||role==='Caller'){
      if(/ceiling fan/i.test(line))clearFan=true;
      continue;
    }
    if(clearFan&&/did you mean (?:a )?ceiling fan/i.test(line))flags.add('redundant fixture confirmation');
    if(askedSafety&&/remove|cancel|clarify the electrical/i.test(line))flags.add('lost job after safety');
    if(/rates (?:are )?selected|pricingDiscussed|MYAIPA_PRICING|includeVisitFee/i.test(line))flags.add('internal pricing wording');
    if(/name.*(?:number|location|address)/i.test(line)||(line.match(/\?/g)||[]).length>1)flags.add('multiple questions');
    if(/safety concern/i.test(line))askedSafety=true;
  }
  return [...flags];
}
function timed(turns){
  return turns.map(([role,message],i)=>({role:role==='Caller'?'user':'bot',message,time:1000+2000*i,endTime:2000+2000*i}));
}
function review(){
  const assert=require('node:assert/strict');
  const generated=build(source);
  const [success,correction,emergency,refusal]=generated.examples;
  const original=audit(office);
  assert.equal(original.length,4);
  assert.deepEqual(audit(success),[]);
  assert.equal(detectHazard(emergency[0][1]),'electrical');
  assert.match(emergency[1][1],/911/);
  const pairs=timed(success.slice(0,-1));
  const allowedAt=rows=>rows.flatMap((r,i)=>r.role==='user'&&decision(rows.slice(0,i+1))?[i]:[]);
  assert.deepEqual(allowedAt(pairs),[pairs.length-1]);
  assert.deepEqual(allowedAt(timed([...success.slice(0,-3),...refusal])),[]);
  assert.deepEqual(allowedAt(timed([...success.slice(0,-2),...correction])),[]);
  assert.deepEqual(allowedAt(timed([...success.slice(0,-2),...emergency,...refusal.slice(0,1),['Caller','Yes.']])),[]);
  const archive=replayArchive(require('../tests/fixtures/sunday-archive.json'));
  const sums=Object.fromEntries(Object.keys(archive[0]).slice(1).map(k=>[k,archive.reduce((n,a)=>n+a[k],0)]));
  return {version:generated.version,mode:'offline transcript and scripted examples',officeFailuresDetected:original,
    historical406:replay406(),archiveCount:archive.length,archiveTotals:sums,
    generatedExamples:{approval:'final reply only',correctionAndWait:'blocked',hazard:'blocked',refusal:'blocked'},
    providerCalls:0,realMessages:0};
}
if(require.main===module) console.log(JSON.stringify(review(),null,2));
module.exports={audit,review,timed};
