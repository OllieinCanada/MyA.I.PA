'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {speechTimingEvidence}=require('../scripts/call-speech-timing-evidence');
test('speech timing projects provider values without disclosing text, media URL or secrets',()=>{
 const r=speechTimingEvidence({assistant:{modelOutputInMessagesEnabled:true,startSpeakingPlan:{waitSeconds:.4,smartEndpointingPlan:{provider:'livekit'}},stopSpeakingPlan:{numWords:0,voiceSeconds:.2,backoffSeconds:1},server:{secret:'HIDDEN'}},artifact:{recordingUrl:'https://private.invalid/secret',messages:[{role:'bot',message:'private words',time:1000,endTime:2000,secondsFromStart:1,duration:1},{role:'user',message:'private name',time:1500,secondsFromStart:1.5},{role:'tool',message:'private tool result'}]}});
 assert.equal(r.audioReviewed,false);assert.equal(r.recordingAvailable,true);assert.equal(r.generatedTextHistoryEnabled,true);assert.equal(r.turns.length,2);assert.deepEqual(r.turns[0],{sourceIndex:0,role:'bot',time:1000,endTime:2000,secondsFromStart:1,duration:1});assert.equal(r.turns[1].endTime,null);assert.doesNotMatch(JSON.stringify(r),/HIDDEN|private words|private name|private.invalid|secret/);
});
test('unavailable metadata stays unknown instead of proving an interruption',()=>{
 const r=speechTimingEvidence({artifact:{messages:[{role:'bot',time:'123',endTime:NaN,duration:-1,secondsFromStart:Infinity}]}});assert.equal(r.assistantConfigAvailable,false);assert.equal(r.generatedTextHistoryEnabled,null);for(const k of ['time','endTime','duration','secondsFromStart'])assert.equal(r.turns[0][k],null);assert.equal(r.audioReviewed,false);
});
test('oversized histories are bounded and arbitrary fields are excluded',()=>{
 const r=speechTimingEvidence({artifact:{messages:Array.from({length:1002},()=>({role:'user',secondsFromStart:1,headers:{secret:'HIDDEN'}}))}});assert.equal(r.turns.length,1000);assert.equal(r.messageLimitExceeded,true);assert.doesNotMatch(JSON.stringify(r),/HIDDEN/);
});
