'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sms,review,preview,waitForPreview}=require('./firstry');
const cfg=require('./firstry.json');
const fixture=()=>['How can I help?', 'I need new lights installed.', 'Is there an electrical safety concern right now?', "I don't think so.", 'Is there any immediate danger, yes or no?', 'No.', 'Which town?', 'Fort Erie', 'We offer a free quote. May I have your name?', 'Alex','Street address?', '12 Maple Street','When should the work start?', 'Next Tuesday', 'What time is best for the team to call you back?', 'After six PM','New lights at 12 Maple Street in Fort Erie. Preferred start next Tuesday. Requested callback after six PM. Is that correct?', 'Yep.',sms,'Yes, you may.'].map((message,i)=>({role:i%2?'user':'bot',message,time:1000*i+10,endTime:1000*i+910}));
const event=rows=>({kind:'snapshot',at:20010,session:'one',final:true,rows});
const run=(r,seq=[event(r)],ctx={})=>preview(r,seq,{session:'one',verified:true,now:20520,...ctx});
test('isolated prompt, approved cities and no dispatch',()=>{
 assert.equal(cfg.instructions.split(sms).length,2);
 assert(!/https?:|phoneNumberId|twilio|send_call_summaries/i.test(JSON.stringify(cfg)));
 assert.deepEqual(cfg.llm.tools.map(z=>z.function?.name||z.type),['preview_pair','endCall']);
 assert(!cfg.llm.tools[0].server);
});
test('only simulate after complete final evidence',()=>{
 const r=fixture();assert.deepEqual(review(r),[]);assert.equal(run(r).copies,2);
 const early=structuredClone(r);early[18].message='May I text the team';early[19].message='Yes.';
 assert.equal(run(early).copies,0);assert.equal(run(early,[event(r)]).copies,2);
 assert.equal(run(early,[]).copies,0);
});
for(const [i,message] of [[5,'Probably not'],[5,'I see smoke'],[5,'No?'],[7,'St. Catharines'],[7,'Fonthill'],[7,'Well...'],[1,'Need wiring'],[1,'Crane'],[9,''],[11,'13 Maple Street'],[12,'How are you?'],[14,'When should the work start?'],[15,'Next Tuesday'],[17,'Maybe'],[18,'Anything else? '+sms],[18,'May I text the team?'],[19,'No.'],[19,'Yes but wait'],[19,'Yes?'],[19,'Sure, actually no'],[19,'Change the address'],[19,''],[19,'No texts please']]){
 test('hold '+i+' '+message,()=>{const r=fixture();r[i].message=message;assert.equal(run(r).copies,0);});
}
for(const text of ['Yep','Sure','Yeah','Yes, you may.']){
 test('explicit '+text,()=>{const r=fixture();r[19].message=text;assert.equal(run(r).copies,2);});
}
test('reject uncertain, split or stale evidence',()=>{
 const r=fixture();
 for(const ctx of [{now:20090},{now:28000},{verified:false},{session:'two'}])assert.equal(run(r,[event(r)],ctx).copies,0);
 for(const e of [{kind:'interrupt'},{kind:'withdrawal'},{final:false},{session:'other'}])assert.equal(run(r,[{...event(r),...e}]).copies,0);
 for(const [i,field,value] of [[19,'message','No'],[18,'time',123],[11,'message','21 Main Street'],[18,'endTime',19030]]){
  const v=fixture();v[i][field]=value;assert.equal(run(r,[event(v)]).copies,0);
 }
 for(const m of ['Yes but','No','No thanks','Wait']){
  const v=fixture();v[19].metadata={llmConsumedTranscript:m};assert.equal(run(v).copies,0);
 }
 assert.equal(run(r,[event(r),{kind:'interrupt'}]).copies,0);
});
test('never reuse recap, consent or withdrawal',()=>{
 const r=fixture();
 for(const extra of [[{role:'user',message:'Stop'}],r.slice(-2),r.slice(-4)]){
  assert(review([...r,...extra]).length);
 }
 const later=fixture();later.splice(18,0,{role:'user',message:'Actually change that.'});
 assert(review(later).length);
});
test('delayed final is checked once, fail closed on timeout, interruption or changes',async()=>{
 const r=fixture(),early=fixture();early[18].message='May I text';
 for(const [events,expected] of [[[event(r)],2],[[],0],[[event(r),{kind:'interrupt',at:20350}],0]]){
  let now=19950;
  const out=await waitForPreview(early,{session:'one',verified:true,clock:()=>now,sleep:async ms=>{now+=ms},read:()=>events.filter(e=>e.at<=now)});
  assert.equal(out.copies,expected);assert(now>=20510||!expected);assert(now<=22350);
 }
});
test('same preference can be separately provided twice',()=>{
 const r=fixture();r[15].message='Next Tuesday';
 r[16].message=r[16].message.replace('after six PM','next Tuesday');
 assert.equal(run(r).copies,2);
});
test('the first yes cannot be a replacement for the final SMS answer',()=>{
 const r=fixture();
 for(const response of ['No','Maybe','What texts?','Yes, but wait','Yes?']){
  const early=fixture();early[19].message=response;
  assert.equal(run(early,[event(r)]).copies,0);
  const split=fixture();split[19].message=response;
  assert.equal(run(r,[{...event(split),final:false},event(r)]).copies,0);
 }
});
test('one spoken repetition only on explicit clarification',()=>{
 const r=fixture();
 r.splice(19,0,{role:'user',message:'What texts?'},{...r[18]});
 assert.equal(run(r).copies,2);
 r[19].message='No';
 assert.equal(run(r).copies,0);
});
test('confirmed repair needs both price and continue approval',()=>{
 const r=fixture();
 r[1].message='I need a breaker repaired in Fort Erie';
 r[6].message='The minimum service visit is five hundred dollars. Labour is fifty dollars per hour. The technician assesses the work and confirms the final price before starting. Would you like to continue?';
 r[7].message='Yes';r[8].message='May I have your name?';
 r[16].message=r[16].message.replace('New lights','Breaker repair');
 assert.equal(run(r).copies,2);
 r[7].message='No';assert.equal(run(r).copies,0);
 r[7].message='Yes';r[6].message='Would you like to continue?';assert.equal(run(r).copies,0);
});
test('a clipped house number question still needs the exact street and number in the recap',()=>{
 const r=fixture();r[10].message='What is the house number and street name?';
 assert.equal(run(r).copies,2);
 r[11].message='21 Maple Street';assert.equal(run(r).copies,0);
});
test('a non-affirmative interim can never be erased',()=>{
 const r=fixture(),partial=fixture();
 partial[18].message='May I text the team a summary and do something else?';
 assert.equal(run(r,[{...event(partial),final:false},event(r)]).copies,0);
 partial[18].message=sms;
 partial[19].metadata={llmConsumedTranscript:'No'};
 assert.equal(run(partial,[event(r)]).copies,0);
});
test('alternate line, mixed danger or withdrawn permission always block',()=>{
 for(const extra of ['Use a different number.','Actually stop.','There are sparks.','No texts please.']){
  const r=fixture();r.splice(14,0,{role:'user',message:extra});
  assert.equal(run(r).copies,0);
 }
});
test('preferred work start and repeated recap assent never supply SMS consent',()=>{
 const r=fixture();r[12].message="What's your preferred work start?";
 r[17].metadata={llmConsumedTranscript:'Yep.'};r[17].message='Yep. Yep.';
 assert.equal(run(r).copies,2);
 const missing=r.slice(0,-2);assert.equal(run(missing).copies,0);
 const mixed=structuredClone(r);mixed[17].message='Yep. Wait.';assert.equal(run(mixed).copies,0);
 const conflict=structuredClone(r);conflict[17].metadata.llmConsumedTranscript='No';assert.equal(run(conflict).copies,0);
 r[19].message='Yep. Yep.';assert.equal(run(r).copies,0);
});
test('clipped town needs both the full final and independently confirmed matching recap',()=>{
 const r=fixture();r[7].metadata={llmConsumedTranscript:'4'};assert.equal(run(r).copies,2);
 for(const [index,msg] of [[7,'4'],[7,'Fort'],[7,'Fort Erie?'],[16,r[16].message.replace('Fort Erie','Port Colborne')],[17,'No']]){
  const v=structuredClone(r);v[index].message=msg;assert.equal(run(v).copies,0);
 }
 r[7].metadata.llmConsumedTranscript='Fonthill';assert.equal(run(r).copies,0);
});
