'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildPrompt:buildV2}=require('../scripts/testone-conversation-v2');
const {buildPrompt,patchFor,run}=require('../scripts/testone-conversation-v3');
const {TARGET}=require('../scripts/testone-conversation-pilot');
const source=`You are a synthetic electrician.\n## Business context\n- Signup repair visit fee: 100 dollars\n- Signup repair hourly rate: 10 dollars\n## Voice and flow\nold\n## Safety and priority gate before pricing\nPreserve safety.\n## Pricing: owner's individual choices\nMYAIPA_PRICING_CHOICES: {"includeVisitFee":true,"includeHourlyRate":true,"includeAssessment":true,"includePartsExtra":true,"installationFreeEstimate":true}\nTESTONE OBJECTIVE INTAKE PILOT v1`;
test('revision preserves consent, pricing, safety and business facts byte for byte',()=>{
 const old=buildV2(source),next=buildPrompt(old);
 assert.equal(next.slice(next.indexOf('## MYAIPA AUTOMATIC CONFIRMATION'),next.indexOf('Examples:')),old.slice(old.indexOf('## MYAIPA AUTOMATIC CONFIRMATION'),old.indexOf('Examples:')));
 assert.equal(next.slice(next.indexOf('## Selected pricing'),next.indexOf('## Collect the request')),old.slice(old.indexOf('## Selected pricing'),old.indexOf('## Collect the request')));
 assert.ok(next.startsWith(old.slice(0,old.indexOf('## Conversation'))));assert.ok(next.includes('Preserve safety.'));
 assert.ok(next.includes('A clear yes completes number suitability'));assert.ok(next.includes('never submit a guessed address'));assert.ok(next.includes('The team must confirm availability and timing'));
 assert.ok(!next.includes('Of course—an immediate callback.'));
});
test('changed source and repeated publication fail closed',()=>{
 const old=buildV2(source);assert.throws(()=>buildPrompt(old.replace('Confirm whether the incoming number is suitable.','Changed instructions.')),/SOURCE_CHANGED/);assert.throws(()=>buildPrompt(buildPrompt(old)),/SOURCE_CHANGED/);
 assert.throws(()=>patchFor({id:TARGET.assistantId,model:{messages:[{role:'system',content:old}]}}),/SOURCE_CHANGED/);
 assert.throws(()=>patchFor({id:'other'}),/SOURCE_CHANGED/);
});
test('wrong deployed source refuses before operator access',async()=>{
 let touched=false;await assert.rejects(run({release:'a'.repeat(40),sourceRelease:'b'.repeat(40),io:{admin:()=>{touched=true;}}}),/DEPLOYED_SOURCE_REQUIRED/);assert.equal(touched,false);
});
