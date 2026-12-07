'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const v5=require('../scripts/testone-conversation-v5'),v4=require('../scripts/testone-conversation-v4');
const r=require('../server/testoneRequestRecord');const {modelSnapshot,END_CALL_ID,TOOL_NAME}=require('../scripts/testone-conversation-pilot');
const {automaticSummaryToolDefinition}=require('../server/automaticCallNotifications');
const source=v4.buildPrompt('Facts and safety unchanged.\nTESTONE CONVERSATION V2\n## Selected pricing\nOriginal pricing.\n## Collect the request\nOld intake.\n## END MYAIPA AUTOMATIC CONFIRMATION');
test('v5 removes defaulting/conditional timing instructions and preserves identity, prices, consent and availability rules',()=>{
 const p=v5.buildPrompt(source);assert.ok(p.includes(r.TIMING_MARKER));assert.ok(p.startsWith(source.slice(0,source.indexOf(r.MARKER))));assert.ok(!p.includes('if absent and appropriate'));assert.ok(!p.includes('record defaults absent optional'));assert.ok(p.includes(r.TIMING_QUESTIONS.preferredStartDate));assert.ok(p.includes(r.TIMING_QUESTIONS.bestCallbackTime));assert.ok(p.includes('Only the team can confirm availability'));assert.ok(p.includes('May I text the business these details and send you a confirmation?'));assert.throws(()=>v5.buildPrompt(p),/SOURCE_CHANGED/);
});
test('v5 quiet tool definition explicitly suppresses Vapi default filler; publisher rejects drift',()=>{
 const quiet=r.quietToolDefinition();assert.deepEqual(quiet.messages,[{type:'request-start',content:''}]);assert.deepEqual(quiet.function,r.toolDefinition().function);
 const sender=automaticSummaryToolDefinition(TOOL_NAME);sender.messages=[{type:'request-start',content:''}];const a={model:{messages:[{role:'system',content:v5.buildPrompt(source)}],toolIds:[END_CALL_ID],tools:[sender,quiet]}};assert.equal(modelSnapshot(a).tools.length,2);
 a.model.tools[1].messages[0].content='One moment';assert.throws(()=>modelSnapshot(a),/LAYOUT_UNPROVEN/);
});
test('v5 wrong source or undeployed backend refuses before provider access',async()=>{
 assert.throws(()=>v5.patchFor({id:'other'}),/SOURCE_CHANGED/);let accessed=false;await assert.rejects(v5.run({release:'a'.repeat(40),sourceRelease:'b'.repeat(40),io:{admin:()=>{accessed=true;}}}),/DEPLOYED_SOURCE_REQUIRED/);assert.equal(accessed,false);
});
