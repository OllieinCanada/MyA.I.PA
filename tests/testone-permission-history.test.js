'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPermissionHistory,configureAssistant,WAIT_MS}=require('../server/testonePermissionHistory');
const {TARGET,MODE,MARKER,QUESTIONS}=require('../server/testoneTextConsent');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(options={}){
 const now=Date.now(),call={id:'synthetic-permission-race',...TARGET,customer:{number:'+15555550123'}};
 const rows=[{role:'bot',message:'The fixture request is ready. Is that right?',time:now-6000,endTime:now-5000},
 {role:'user',message:'Yep.',time:now-4800,endTime:now-4500},
 {role:'bot',message:'May I text the business these details and send',time:now-4000,endTime:now-2500},
 {role:'user',message:'Yes.',time:now-2000,endTime:now-1500}];
 const message={type:'tool-calls',timestamp:now,call,artifact:{messages:rows},toolCallList:[{}]};
 const update={type:'conversation-update',timestamp:now+155,call:structuredClone(call),artifact:{messages:structuredClone(rows)}};
 update.artifact.messages[2].message=QUESTIONS[0];update.artifact.messages[2].endTime=now-2200;
 const context={businessId:57,textPermissionMode:MODE},history=createPermissionHistory({waitMs:500,...options});
 return {now,call,rows,message,update,context,history,wait:extra=>history.wait({authenticated:true,message,context,...extra}),observe:extra=>history.observe({authenticated:true,message:update,...extra})};
}
test('captured call-E boundary waits for the final clause; preserves original Yes and incoming payload',async()=>{
 const f=fixture(),before=JSON.stringify(f.message);let settled=false;const pending=f.wait().then(x=>{settled=true;return x});
 await tick();assert.equal(settled,false);
 f.history.observe({authenticated:true,message:{...f.message,type:'conversation-update',timestamp:f.now+100}});
 await tick();assert.equal(settled,false);assert.equal(f.observe(),true);
 const x=await pending;assert.equal(x.reconciled,true);assert.equal(x.message.artifact.messages[2].message,QUESTIONS[0]);
 assert.deepEqual(x.message.artifact.messages[3],f.rows[3]);assert.equal(JSON.stringify(f.message),before);x.assertCurrent();
});
test('missing final clause times out without inventing permission',async()=>{const f=fixture({waitMs:5});const x=await f.wait();assert.equal(x.reconciled,false);assert.equal(x.message,f.message);assert.equal(WAIT_MS,1500)});
for(const [name,mutate] of [
 ['unauthenticated',x=>({authenticated:false,message:x})],
 ['another call',x=>({message:{...x,call:{...x.call,id:'another-call'}}})],
 ['another caller',x=>({message:{...x,call:{...x.call,customer:{number:'+15555550124'}}}})],
 ['another assistant',x=>({message:{...x,call:{...x.call,assistantId:'other'}}})],
 ['another phone',x=>({message:{...x,call:{...x.call,phoneNumberId:'other'}}})],
 ['generated model output',x=>({message:{...x,type:'model-output'}})],
 ['partial transcript',x=>({message:{...x,type:'transcript',role:'assistant',transcriptType:'partial'}})],
 ['stale event',x=>({message:{...x,timestamp:x.timestamp-61000}})],
 ['future event',x=>({message:{...x,timestamp:x.timestamp+6000}})],
])test(`${name} cannot repair the permission question`,async()=>{const f=fixture({waitMs:5}),pending=f.wait();f.observe(mutate(f.update));assert.equal((await pending).reconciled,false)});
for(const [name,change] of [
 ['refusal',r=>r[3].message='No.'],['conditional Yes',r=>r[3].message='Yes, but change the address.'],
 ['later withdrawal',r=>r.push({role:'user',message:'No.'})],['later assistant speech',r=>r.push({role:'bot',message:'Anything else?'})],
 ['changed recap',r=>r[0].message='A different request. Is that right?'],
 ['question after Yes starts',r=>r[2].endTime=r[3].time+1],['new question time',r=>r[2].time++],
 ['changed Yes timing',r=>r[3].endTime++],['quoted question',r=>r[2].message='You said '+QUESTIONS[0]],
 ['mismatched fields',r=>r[2].content='different'],
])test(`${name} blocks instead of repairing history`,async()=>{const f=fixture(),pending=f.wait();change(f.update.artifact.messages);f.observe();assert.equal((await pending).reconciled,false)});
test('top-level spoken messages and final-transcript artifacts are supported; ambiguous histories refuse',async()=>{
 for(const variant of ['top','final','ambiguous']){
  const f=fixture(),pending=f.wait();
  if(variant==='top'){f.update.messages=f.update.artifact.messages;delete f.update.artifact;}
  if(variant==='final')Object.assign(f.update,{type:'transcript',role:'assistant',transcriptType:'final',transcript:'you a confirmation?'});
  if(variant==='ambiguous')f.update.messages=f.rows;
  f.observe();assert.equal((await pending).reconciled,variant!=='ambiguous');
 }
});
test('a final fragment without an updated spoken artifact cannot supply the missing question',async()=>{
 const f=fixture({waitMs:5}),pending=f.wait();f.observe({message:{type:'transcript',timestamp:f.now+155,call:f.call,role:'assistant',transcriptType:'final',transcript:'you a confirmation?'}});assert.equal((await pending).reconciled,false);
});
test('current completed snapshot can arrive before its held tool invocation',async()=>{const f=fixture();f.observe();assert.equal((await f.wait()).reconciled,true)});
test('slow dispatch retains the existing 60-second conversation budget after the short transcript wait',async()=>{
 let clock=Date.now();const f=fixture({now:()=>clock}),pending=f.wait();f.observe();const x=await pending;
 clock=f.now+20000;assert.doesNotThrow(x.assertCurrent);
 clock=f.now+61000;assert.throws(x.assertCurrent,/changed/);
});
test('a newer withdrawal invalidates completed permission and an old replay cannot restore it',async()=>{
 const f=fixture(),pending=f.wait();f.observe();const x=await pending;
 const withdrawal=structuredClone(f.update);withdrawal.timestamp++;withdrawal.artifact.messages.push({role:'user',message:'No.'});
 f.observe({message:withdrawal});assert.throws(x.assertCurrent,/changed/);assert.equal(f.observe(),false);assert.throws(x.assertCurrent,/changed/);
 const newerReplay=structuredClone(f.update);newerReplay.timestamp+=2;f.observe({message:newerReplay});assert.throws(x.assertCurrent,/changed/);assert.equal((await f.wait()).reconciled,false);
});
test('same timestamp with conflicting history refuses',async()=>{const f=fixture();f.observe();const c=structuredClone(f.update);c.artifact.messages[3].message='No.';f.observe({message:c});assert.equal((await f.wait()).reconciled,false)});
test('withdrawal between promise resolution and continuation cannot be hidden by a newer complete replay',async()=>{
 for(const beforeWait of [false,true]){
  const f=fixture(),pending=beforeWait?null:f.wait();f.observe();const no=structuredClone(f.update);no.timestamp++;no.artifact.messages.push({role:'user',message:'No.'});f.observe({message:no});const replay=structuredClone(f.update);replay.timestamp+=2;f.observe({message:replay});assert.equal((await(pending||f.wait())).reconciled,false);
 }
});
test('a withdrawal observed before any complete snapshot cannot be erased by later history',async()=>{
 const f=fixture(),no=structuredClone(f.update);no.timestamp--;no.artifact.messages.push({role:'user',message:'No.'});f.observe({message:no});f.observe();assert.equal((await f.wait()).reconciled,false);
});
test('a reordered withdrawal still invalidates a held completed snapshot',async()=>{
 const f=fixture(),pending=f.wait();f.observe();const x=await pending;const no=structuredClone(f.update);no.timestamp--;no.artifact.messages.push({role:'user',message:'No.'});assert.equal(f.observe({message:no}),false);assert.throws(x.assertCurrent,/changed/);
});
test('cancellation closes the wait and later completion cannot authorize anything',async()=>{const f=fixture(),c=new AbortController(),pending=f.wait({signal:c.signal});c.abort();assert.equal((await pending).reconciled,false);f.observe()});
test('a terminal call event cancels the wait without waiting for a text retry',async()=>{const f=fixture(),pending=f.wait();f.observe({message:{type:'status-update',status:'ended',timestamp:f.now+100,call:f.call}});assert.equal((await pending).reconciled,false)});
test('a completed call cannot be revived by later conversation updates',async()=>{const f=fixture(),pending=f.wait();f.observe();const x=await pending;f.observe({message:{type:'hang',timestamp:f.now+200,call:f.call}});const late=structuredClone(f.update);late.timestamp+=300;assert.equal(f.observe({message:late}),false);assert.throws(x.assertCurrent,/changed/);});
test('the cache and simultaneous waits are bounded without evicting an active call',async()=>{
 const f=fixture({maxCalls:1}),one=f.wait(),two=f.wait();assert.equal((await f.wait()).reconciled,false);
 const other=structuredClone(f.update);other.call.id='other-call';assert.equal(f.observe({message:other}),false);f.observe();assert.equal((await one).reconciled,true);assert.equal((await two).reconciled,true);
});
test('a complete original question requires no reconciliation, and missing timing never becomes proof',async()=>{
 for(const kind of ['complete','untimed','short','overlap']){const f=fixture();if(kind==='complete')f.message.artifact.messages[2].message=QUESTIONS[0];if(kind==='untimed')delete f.rows[2].time;if(kind==='short')f.rows[2].message='May I text the business';if(kind==='overlap')f.rows[3].time=f.rows[2].endTime-1;assert.equal((await f.wait()).reconciled,false);}
});
test('other businesses and unverified contexts do not wait',async()=>{
 for(const extra of [{authenticated:false},{context:{businessId:58,textPermissionMode:MODE}},{context:{businessId:57}}]){const f=fixture();assert.equal((await f.wait(extra)).reconciled,false)};
});
test('only the verified Testone route subscribes to spoken-history events; generated text stays disabled',()=>{
 const assistant={serverMessages:['tool-calls'],modelOutputInMessagesEnabled:true,voice:{provider:'existing'}},gate={...TARGET,assistantSnapshot:{model:{messages:[{role:'system',content:MARKER}]}}};
 const out=configureAssistant(assistant,gate);assert.deepEqual(out.serverMessages,['tool-calls','conversation-update','transcript']);assert.equal(out.modelOutputInMessagesEnabled,false);assert.deepEqual(out.voice,assistant.voice);assert.equal(assistant.modelOutputInMessagesEnabled,true);
 assert.equal(configureAssistant(assistant,{...gate,businessId:58}),assistant);assert.equal(configureAssistant(assistant,{...gate,assistantSnapshot:{}}),assistant);
});

test('late final permission clause preserves a comma-joined recap byte for byte',async()=>{
 const f=fixture();const lead='The callback preference is after six, ';f.rows[2].message=lead+f.rows[2].message;f.update.artifact.messages[2].message=lead+QUESTIONS[0];
 const pending=f.wait();await tick();f.observe();const x=await pending;assert.equal(x.reconciled,true);assert.equal(x.message.artifact.messages[2].message,lead+QUESTIONS[0]);x.assertCurrent();
});
test('comma punctuation cannot admit a changed recap during final-clause recovery',async()=>{
 const f=fixture({waitMs:5});f.rows[2].message='The callback preference is after six, '+f.rows[2].message;f.update.artifact.messages[2].message='The callback preference is after seven, '+QUESTIONS[0];
 const pending=f.wait();await tick();f.observe();assert.equal((await pending).reconciled,false);
});
