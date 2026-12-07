'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const corpus=require('./fixtures/testone-call-phrases.json');
const {assessConfirmationHistory}=require('../server/callConfirmation');
const {normalizeTextConsent,QUESTIONS}=require('../server/testoneTextConsent');
const r=require('../server/testoneRequestRecord');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
const {TARGET,MODE}=require('../server/testoneTextConsent');
const a=message=>({role:'bot',message}),u=message=>({role:'user',message});
function proof(raw){const rows=raw.map(v=>({role:v.role==='bot'?'assistant':v.role,content:v.message??''}));return assessConfirmationHistory(normalizeTextConsent(rows,'+19055550102',raw));}
function fixture(){
 const gate=createDispatchStub();const call={id:'synthetic-phrase-call',...TARGET,customer:{number:'+19055550102'}};
 const context={...TARGET,businessName:'Fixture Electric',from:'+19055550100',owner:'+19055550101',eligible:true,textPermissionMode:MODE,requestRecordMode:true,timingQuestionsMode:true,pricingOptions:{includePartsExtra:true,includeAssessment:true}};
 const message={timestamp:Date.now(),call,toolCallList:[{}],artifact:{messages:[a('Can the team call you back on this number?'),u('Yes.')]}};
 const options={prisma:gate.db,authenticated:true,message,readContext:async()=>structuredClone(context),env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[57]',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'}};let rev=0,id=0;
 async function run(action,fields={}){const v=await r.execute({...options,toolCall:{id:'phrase-'+(++id),name:r.TOOL,parameters:{action,expectedRevision:rev,fields}}});if(v.ok)rev=v.revision;return v;}
 return {options,context,message,run,gate};
}
const fields={name:'Synthetic Caller',requestType:'repair',jobDetails:'Ceiling fan not working',streetAddress:'1 Test Street',city:'Fixture City',pricingDiscussed:true};
for(const p of corpus.phrases){
 test(`${p.origin}: ${p.id} only approves a current complete two-text question`,()=>{
  assert.equal(proof([a(QUESTIONS[0]),u(p.text)]).allowed,p.sendApproval);
  assert.equal(proof([a('Is that right?'),u(p.text)]).allowed,false);
  assert.equal(proof([a('May I text the business these and send you a confirmation?'),u(p.text)]).allowed,false);
 });
 test(`${p.origin}: ${p.id} number confirmation does not confuse corrections or job speech with yes`,()=>{
  assert.equal(r.numberConfirmed({artifact:{messages:[a('Can the team call you back on this number?'),u(p.text)]}}),p.intakeApproval);
 });
}
for(const p of [...corpus.phrases.filter(v=>v.sendApproval),{id:'overlapping-duplicate',text:'Yes.',duplicate:true}])test(`${p.id}: prepared Testone end-to-end submission accepts the same clear permission and never duplicates sends`,async()=>{
 const f=fixture();await f.run('update',fields);f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.preferredStartDate),u('Next week.'));await f.run('update',{preferredStartDate:'Next week'});f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.bestCallbackTime),u('Around six PM.'));await f.run('update',{bestCallbackTime:'Around six PM'});assert.equal((await f.run('prepare')).prepared,true);
 f.message.artifact.messages.push(a('Your repair request has a preferred work start next week and callback around six PM. Is that right?'),u("Yes. That's correct."),a(QUESTIONS[0]),u(p.text));
 if(p.duplicate){const [first,second]=corpus.duplicates.intervals;Object.assign(f.message.artifact.messages.at(-1),{time:first[0],endTime:first[1]});f.message.artifact.messages.push({...u('Yes.'),time:second[0],endTime:second[1]});}
 let posts=0;const options={...f.options,toolCall:{id:'synthetic-send',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false,captureRequest:async()=>({state:'saved',requestSaved:true,leadSaved:true}),fetchImpl:async()=>({ok:true,status:201,json:async()=>({sid:'SM'+String(++posts).padStart(32,'0'),status:'queued'})})};
 const send=require('../server/automaticCallNotifications').executeAutomaticCallNotifications;
 const sent=await send(options);assert.equal(sent.complete,true,JSON.stringify(sent));assert.equal(posts,2);assert.equal((await send({...options,toolCall:{...options.toolCall,id:'synthetic-send-2'}})).complete,true);assert.equal(posts,2);
});
test('actual relative duplicate intervals count as one answer; separate or untimed replies cannot be merged',()=>{
 const intervals=corpus.duplicates.intervals;const raw=[a(QUESTIONS[0]),...intervals.map(([time,endTime])=>({...u('Yes.'),time,endTime}))];assert.equal(proof(raw).allowed,true);
 for(const times of [[[0,1],[1,2]],[[0,1],[2,3]],[[0,0],[0,0]],[[2,1],[2,1]],[[null,null],[null,null]]])assert.equal(proof([a(QUESTIONS[0]),...times.map(([time,endTime])=>({...u('Yes.'),time,endTime}))]).allowed,false);
 assert.equal(proof([a(QUESTIONS[0]),{...u('Yes.'),time:0,endTime:2},{...u('No.'),time:1,endTime:3}]).allowed,false);
});
test('actual timing correction updates both preferences, invalidates preparation and cannot become permission',async()=>{
 const f=fixture();await f.run('update',fields);f.message.artifact.messages.push(u(corpus.phrases.find(p=>p.id==='combined-correction').text));const x=await f.run('update',{preferredStartDate:'Next week',bestCallbackTime:'Around 6 PM'});assert.equal(x.ready,true);assert.equal(x.prepared,false);assert.equal(proof(f.message.artifact.messages).allowed,false);
});
for(const id of ['preference-exception','uncertain-with-time'])test(`${id}: a constrained answer must not be discarded as no preference`,async()=>{
 const f=fixture();await f.run('update',fields);f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.bestCallbackTime),u(corpus.phrases.find(p=>p.id===id).text));const x=await f.run('update',{bestCallbackTime:'After six'});assert.equal(x.fields.bestCallbackTime,'After six');assert.equal(x.timing.bestCallbackTime,'answered');
});
for(const id of ['sorry-what','conditional-approval','withdrawal','combined-correction','partial-answer'])test(`${id}: rejected automatic submission has zero capture or provider effects`,async()=>{
 const f=fixture();await f.run('update',fields);f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.preferredStartDate),u('Next week.'));await f.run('update',{preferredStartDate:'Next week'});f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.bestCallbackTime),u('After six.'));await f.run('update',{bestCallbackTime:'After six'});await f.run('prepare');
 f.message.artifact.messages.push(a('Your request is ready. Is that right?'),u('Yes.'),a(QUESTIONS[0]),u(corpus.phrases.find(p=>p.id===id).text));let effects=0;
 const result=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'blocked-send',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false,captureRequest:async()=>{effects++;throw Error('must not capture');},fetchImpl:async()=>{effects++;throw Error('must not send');}});
 assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);assert.equal(effects,0);
});
test('scope and provenance: no duplicate merging without exact provider intervals; ordinary shared guard stays unchanged',()=>{
 const intervals=corpus.duplicates.intervals,raw=[a(QUESTIONS[0]),...intervals.map(([time,endTime])=>({...u('Yes.'),time,endTime}))];const rows=raw.map(v=>({role:v.role==='bot'?'assistant':v.role,content:v.message}));
 assert.equal(assessConfirmationHistory(normalizeTextConsent(rows,'+19055550102')).allowed,false);
 const projected=normalizeTextConsent(rows,'+19055550102',raw);assert.equal(projected.length,raw.length);assert.equal(projected[2].role,'tool');assert.equal(projected[2].content,'');
 const legacy=[{role:'assistant',content:'Should I send this request to the team now?'},{role:'user',content:'Yes.'},{role:'user',content:'Yes.'}];assert.equal(assessConfirmationHistory(legacy).allowed,false);
 assert.equal(assessConfirmationHistory(normalizeTextConsent(rows,'+19055550102',raw.map((v,i)=>i===2?{...v,message:'Different'}:v))).allowed,false);
});
test('intake deduplication does not erase distinct boundary-touching or invalid intervals',()=>{
 for(const times of [[[0,1],[1,2]],[[0,0],[0,0]],[[2,1],[2,1]]]){
  const rows=times.map(([time,endTime])=>({...u('Yes.'),time,endTime}));assert.equal(r.history({artifact:{messages:rows}}).length,2);
 }
});
test('post-approval speech is not silently discarded to manufacture consent',()=>{
 for(const text of ['1 moment.','Hold on a sec.','Which city did you mean?'])assert.equal(proof([a(QUESTIONS[0]),u('Sure. Yeah.'),a(text)]).allowed,false);
});
for(const phrase of ['No preference.',"I don't have a preference.",'Whenever.','Any time.',"I don't know."])test(`synthetic optional decline: ${phrase}`,async()=>{
 const f=fixture();await f.run('update',fields);f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.bestCallbackTime),u(phrase));const x=await f.run('update',{});assert.equal(x.timing.bestCallbackTime,'declined');assert.equal(x.fields.bestCallbackTime,'Not provided');
});
test('non-Testone automatic sender cannot opt into Testone question handling through overlapping timestamps',async()=>{
 const f=fixture();Object.assign(f.message.call,{assistantId:'other-assistant',phoneNumberId:'other-phone'});Object.assign(f.context,{businessId:7,assistantId:'other-assistant',phoneNumberId:'other-phone'});
 f.message.artifact.messages=[a(QUESTIONS[0]),...corpus.duplicates.intervals.map(([time,endTime])=>({...u('Yes.'),time,endTime}))];
 const x=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'other-send',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false});assert.equal(x.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');assert.equal(x.actionAttempted,false);
});
test('overlap chains cannot transitively erase a distinct later reply',()=>{
 const rows=[a(QUESTIONS[0]),...[[0,10],[9,20],[19,30]].map(([time,endTime])=>({...u('Yes.'),time,endTime}))];
 assert.equal(proof(rows).allowed,false);assert.equal(r.history({artifact:{messages:rows}}).filter(v=>v.role==='user').length,2);
});
