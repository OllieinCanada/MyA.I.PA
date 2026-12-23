'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const guard=require('./firstryLive'), lab=require('./firstryLab');
const {controlUrl,guide}=require('./firstryHybrid');
const id='01234567-89ab-4def-babc-0123456789ab',host='https://example.onrender.com';
const fixture=()=>['How can I help?', 'I need wiring.', 'Is there an electrical safety concern right now?', 'No.', 'What specific work do you need?', 'New kitchen lights installed.', 'Which town?', 'Fort Erie', 'We offer a free quote. May I have your name?', 'Alex','What is the house number and street name?', '12 Maple Street','When should the work start?', 'Next Tuesday', 'What time is best for the team to call you back?', 'Between 3 and 4 PM','Kitchen lights at 12 Maple Street in Fort Erie. Preferred start next Tuesday. Requested callback between 3 and 4 PM. Is that correct?', 'Yep.',guard.previewAsk,'Sure, go ahead.'];
const tick=()=>new Promise(r=>setImmediate(r));
test('V2 uses only a transient voice test, silent intake check, simulation validator and native endCall',()=>{
 const s=guard.create({simulationOnly:true},host,[],()=>{});
 const p=lab.plan(s),a=p.assistant;
 assert.deepEqual(Object.keys(p),['assistant','transport']);
 assert.equal(p.transport.provider,'vapi.websocket');
 assert.equal(a.model.model,'gpt-4o');
 assert(a.transcriber.endpointing>=10&&a.transcriber.endpointing<=500);
 assert(a.transcriber.keyterm.includes('lighting installation'));
 assert(!a.transcriber.keyterm.some(t=>/\b(?:alex|jamie|yes|no|sure|tuesday|pm)\b/i.test(t)));
 assert.deepEqual(a.model.tools.map(t=>t.function?.name||t.type),[guard.stage,'check_firstry_intake','speak_firstry_rates','endCall']);
 assert.equal(a.model.tools[2].server,a.server);
 assert.equal(a.model.tools[2].async,false);
 assert.deepEqual(a.model.tools[2].function.parameters.properties,{});
 assert.equal(a.model.toolIds,undefined);
 assert.equal(a.server.url,host+'/private-live');
 assert.equal(a.model.tools[0].server,a.server);
 const text=a.model.messages[0].content;
 assert.match(text,/call speak_firstry_rates alone and silently once/);
 assert.doesNotMatch(text,/hundred dollars|fifty dollars|per hour|one for the team/);
 assert(new RegExp(a.startSpeakingPlan.customEndpointingRules[0].regex,'i').test(guard.ask));
 assert.deepEqual(a.hooks,[]);
 assert.match(text,/call emergency services now from a safe place/);
 assert.match(text,/Dial nine, one, one/);
 assert.equal(text.match(/Move away immediately\. Keep others away\. Keep your hands off all equipment and wires\./g)?.length,2);
 assert.doesNotMatch(text,/touch anything|touch nothing/i);
 assert.match(text,/Next Tuesday\." → "Do you agree to those rates/);
 assert.equal(guard.previewAsk,guard.ask);
 assert(text.includes(guard.ask)&&text.includes('No real texts')&&!text.includes('two real test texts'));
 assert.match(text,/Only immediately after that farewell.*sound-alike.*courtesy followed by a question.*Stay on the line/);
 assert.throws(()=>s.event({message:{call:{id}}},'invalid'));
});
test('control restricted to exact provider session and host',()=>{
 const base='https://qa.vapi.ai/'+id+'/control';
 assert.equal(controlUrl(base,id),base);
 for(const raw of [base+'?x=1',base.replace('qa.vapi.ai','qa.vapi.ai.test'),base.replace(id,'other'),
  base.replace('https','http'),base.replace('qa.', 'user@qa.'),base.replace('qa.','other')])assert.equal(controlUrl(raw,id),undefined);
});
async function exercise(lines,interruptAt){
 const drafts=[],log=[];
 const g=guide(id,d=>{drafts.push(d);return 'accepted';},(kind,e)=>log.push({kind,...e}));
 let i=0;
 for(const line of lines){
  const e={type:'transcript',call:{id},role:i%2?'user':'assistant',transcript:line,transcriptType:'final',timestamp:Date.now()-1200+i};
  if(i===interruptAt)g.accept({...e,type:'user-interrupted'});
  g.accept({...e,call:{id:'other'}});g.accept({...e,transcriptType:'partial'});g.accept({...e,timestamp:Date.now()-8000});
  g.accept(e);g.accept(e);i++;await tick();
 }
 return {drafts,log};
}
test('two non-speaking reminders without exposing any private caller words',async()=>{
 const {drafts,log}=await exercise(fixture());
 assert.deepEqual(log.filter(x=>x.kind==='hint').map(x=>x.note),['town','callback']);
 assert.equal(drafts.length,2);
 for(const d of drafts){assert.equal(d.triggerResponseEnabled,false);assert.equal(d.message.role,'system');assert.doesNotMatch(d.message.content,/Maple|Alex|Fort Erie|permission to send/i);}
});
test('danger, refusal, conflicting speech and interrupted conversations never get routine prompts',async()=>{
 for(const t of ['Yes, fire','There are sparks','no texts please','Probably not']){
  const lines=fixture();lines[3]=t;assert.equal((await exercise(lines)).drafts.length,0);
 }
 assert.equal((await exercise(fixture(),3)).drafts.length,0);
});
test('volunteered town and callback do not trigger stale reminders',async()=>{
 const rows=fixture(); rows[1]='I need new lights in Fort Erie. Call me after six PM.';
 rows.splice(4,4);assert.equal((await exercise(rows)).drafts.length,0);
});
test('no arbitrary tools or dial targets through control or events',async()=>{
 const run=lab.create({firstryHybrid:true,host,clips:{}},host,()=>assert.fail());
 for(const action of ['dial','pair','send','simulate'])await assert.rejects(run({action}));
 await assert.rejects(run.live({message:{call:{id}}},'fake'));
 assert.deepEqual(await run({action:'preflight'}),{hybrid:true,phone:false,sms:false});
 run.close();
});

test('one complete question in both offline checks, never a partial or the old wording',()=>{
 const rows=fixture().map((message,i)=>({role:i%2?'user':'bot',message,time:i*1000,endTime:i*1000+800}));
 assert.ok(guard.previewProof(rows));
 assert.ok(guard.proof(rows));
 for (const question of ['May I send the team summary and your confirmation as two texts to this number?',
   'May I text this number twice, once for the team summary, once for your confirmation?',
   'Can I send two texts to this number, one for the team and one for you?',
   'Can I send two texts to this number, one for the teen and one for you?',
   'Can I send you a text message?', 'Can I send you text messages?', 'Is that correct?']){
  const r=structuredClone(rows);r.at(-2).message=question;assert.throws(()=>guard.previewProof(r));assert.throws(()=>guard.proof(r));
 }
 for(const reply of ['','Maybe','No','Yes, but wait','Yes?','No texts','Yes, actually no']){
  const r=structuredClone(rows);r.at(-1).message=reply;assert.throws(()=>guard.previewProof(r));
 }
 assert.throws(()=>guard.previewProof(rows.slice(0,-1)));
});
