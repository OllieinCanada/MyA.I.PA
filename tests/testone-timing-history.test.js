'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createTimingHistory}=require('../server/testoneTimingHistory'),{TARGET}=require('../server/testoneTextConsent');
function fixture(waitMs=30){const now=Date.now(),call={...TARGET,id:'synthetic-held-intake',customer:{number:'+19055550102'}},q={role:'bot',message:'When would you prefer a callback?',time:now-1000,endTime:now-900},a={role:'user',message:'Around five thirty.',time:now-800,endTime:now-700};const message={timestamp:now,call,artifact:{messages:[q]}};const h=createTimingHistory({now:()=>now+10,waitMs});return{now,call,message,h,update:{type:'conversation-update',timestamp:now+1,call,artifact:{messages:[q,a]}},final:{type:'transcript',role:'user',transcriptType:'final',transcript:a.message,timestamp:now+2,call}};}
for(const order of ['history-first','final-first'])test('held intake needs both matching completed history and a final caller event: '+order,async()=>{
 const f=fixture(),p=f.h.wait({authenticated:true,message:f.message});if(order==='history-first'){f.h.observe({authenticated:true,message:f.update});f.h.observe({authenticated:true,message:f.final});}else{f.h.observe({authenticated:true,message:f.final});f.h.observe({authenticated:true,message:f.update});}const x=await p;assert.equal(x.artifact.messages.length,2);
});
for(const bad of ['unauthenticated','partial','other-call','other-number','changed-question','later-speech','overlap','old-event','different-final'])test('held timing rejects '+bad,async()=>{
 const f=fixture(1),p=f.h.wait({authenticated:true,message:f.message});let auth=true;if(bad==='unauthenticated')auth=false;if(bad==='partial')f.final.transcriptType='partial';if(bad==='other-call')f.update.call={...f.call,id:'other-call'};if(bad==='other-number')f.update.call={...f.call,customer:{number:'+19055550103'}};if(bad==='changed-question')f.update.artifact.messages[0]={...f.update.artifact.messages[0],message:'When should work start?'};if(bad==='later-speech')f.update.artifact.messages.push({role:'user',message:'No, cancel.'});if(bad==='overlap')f.update.artifact.messages[1].time=f.update.artifact.messages[0].endTime-1;if(bad==='old-event')f.update.timestamp=f.now-1;if(bad==='different-final')f.final.transcript='No, do not call.';
 f.h.observe({authenticated:auth,message:f.update});f.h.observe({authenticated:auth,message:f.final});assert.equal(await p,f.message);
});
test('no event, idle events and exhausted call slots cannot supply evidence',async()=>{const f=fixture(1);assert.equal(f.h.observe({authenticated:true,message:f.final}),false);assert.equal(await f.h.wait({authenticated:true,message:f.message}),f.message);assert.throws(()=>createTimingHistory({waitMs:5001}));});
test('bounded call slots and per-call waiters refuse excess work and release after timeout',async()=>{
 const f=fixture(3),waiting=[];for(let i=0;i<16;i++)waiting.push(f.h.wait({authenticated:true,message:{...f.message,call:{...f.call,id:'bounded-'+i}}}));
 const extra={...f.message,call:{...f.call,id:'excess'}};assert.equal(await f.h.wait({authenticated:true,message:extra}),extra);await Promise.all(waiting);
 const p1=f.h.wait({authenticated:true,message:f.message}),p2=f.h.wait({authenticated:true,message:f.message});assert.equal(await f.h.wait({authenticated:true,message:f.message}),f.message);await Promise.all([p1,p2]);assert.equal(f.h.observe({authenticated:true,message:f.final}),false);
});
test('later final withdrawal cannot be replaced with an older affirmative event',async()=>{
 const f=fixture(2),p=f.h.wait({authenticated:true,message:f.message});f.h.observe({authenticated:true,message:{...f.final,transcript:'Do not call.',timestamp:f.now+3}});f.h.observe({authenticated:true,message:f.final});f.h.observe({authenticated:true,message:f.update});assert.equal(await p,f.message);
});

test('unchanged history while the final transcript is pending does not prematurely cancel the wait',async()=>{const f=fixture(),p=f.h.wait({authenticated:true,message:f.message});f.h.observe({authenticated:true,message:{...f.update,artifact:f.message.artifact}});f.h.observe({authenticated:true,message:f.update});f.h.observe({authenticated:true,message:f.final});assert.equal((await p).artifact.messages.length,2);});
