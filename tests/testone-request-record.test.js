'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const r=require('../server/testoneRequestRecord'),{TARGET,MODE,QUESTIONS}=require('../server/testoneTextConsent');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
function fixture(){const gate=createDispatchStub(),prisma=gate.db;let queue=Promise.resolve();const tx=prisma.$transaction.bind(prisma);prisma.$transaction=fn=>{const next=queue.then(()=>tx(fn));queue=next.catch(()=>{});return next;};
 const call={id:'testone-synthetic-record',...TARGET,customer:{number:'+19055550102'}},context={...TARGET,businessName:'Fixture Electric',from:'+19055550100',owner:'+19055550101',eligible:true,textPermissionMode:MODE,requestRecordMode:true};
 const message={call,timestamp:Date.now(),toolCallList:[{}],artifact:{messages:[{role:'bot',message:'Can the team call you back on this number?',time:1,endTime:2},{role:'user',message:'Yes.',time:3,endTime:4},{role:'user',message:'Yes.',time:3.1,endTime:4.1}]}};
 const env={SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[57]',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'};let id=0;
 const options={prisma,authenticated:true,message,readContext:async()=>structuredClone(context),env};
 return{gate,context,message,options,run:(action,rev,fields={},toolId)=>r.execute({...options,toolCall:{name:r.TOOL,id:toolId||'op'+(++id),parameters:{action,expectedRevision:rev,fields}}})};}
const fields={name:'Fixture Caller',requestType:'new installation',jobDetails:'Garage wiring',streetAddress:'1 Test Street',city:'Fixture City',pricingDiscussed:false,safetyConcern:'none'};
function approvals(f){f.message.artifact.messages.push({role:'bot',message:'Your garage wiring request has no preferred callback time. Is that right?'},{role:'user',message:'Yes.'},{role:'bot',message:QUESTIONS[0]},{role:'user',message:'Yes.'});}
test('overlapping duplicates collapse, distinct yes replies and interrupted answers remain distinct',()=>{const f=fixture();assert.equal(r.history(f.message).length,2);assert.equal(r.numberConfirmed(f.message),true);f.message.artifact.messages.push({role:'user',message:'Yes.',time:5,endTime:6});assert.equal(r.history(f.message).length,3);f.message.artifact.messages[1].message='Yes, but';f.message.artifact.messages.splice(2);assert.equal(r.numberConfirmed(f.message),false);});
test('incremental record retains answers and updates corrections; stale writes cannot overwrite newer state',async()=>{const f=fixture();let x=await f.run('update',0,{name:'First'});assert.equal(x.nextField,'requestType');x=await f.run('update',1,{name:'Corrected'});assert.equal(x.fields.name,'Corrected');x=await f.run('update',1,{name:'Old'});assert.equal(x.errorCode,'notification_record_revision_changed');assert.equal(x.fields.name,'Corrected');});
test('prepare shares capture validator and explicitly represents missing optional timing without inventing preferences',async()=>{const f=fixture();assert.equal((await f.run('prepare',0)).errorCode,'notification_record_intake_required');await f.run('update',0,fields);const x=await f.run('prepare',1);assert.equal(x.prepared,true);assert.equal(x.submissionArguments.bestCallbackTime,'Not provided');assert.equal(x.submissionArguments.preferredStartDate,'Not provided');approvals(f);const p=await r.preparedArguments({...f.options,context:f.context,provided:{name:fields.name,requestType:fields.requestType,pricingDiscussed:false}});assert.equal(p.args.bestCallbackTime,'Not provided');});
test('ASAP work-start cannot supply callback preference; a separately asked callback preference can',async()=>{const f=fixture();f.message.artifact.messages.push({role:'bot',message:'When should the work start?'},{role:'user',message:'As soon as possible.'});assert.equal((await f.run('update',0,{bestCallbackTime:'As soon as possible'})).errorCode,'notification_record_callback_preference_unproven');assert.equal((await f.run('update',0,{preferredStartDate:'As soon as possible'})).ok,true);f.message.artifact.messages.push({role:'bot',message:'When would you prefer a callback?'},{role:'user',message:'After lunch.'});assert.equal((await f.run('update',1,{bestCallbackTime:'After lunch'})).ok,true);});
test('no, incomplete yes, side conversation and corrected details invalidate preparation without sends',async()=>{for(const answer of ['No.','Yes, but change the city.','Yes, I have','Wait.','After lunch.']){const f=fixture();await f.run('update',0,fields);await f.run('prepare',1);approvals(f);f.message.artifact.messages.push({role:'user',message:answer});await assert.rejects(r.preparedArguments({...f.options,context:f.context,provided:{}}),/prepare_required/);}});
test('a correction invalidates the prepared snapshot and requires a new recap; number yes alone is not sending permission',async()=>{const f=fixture();await f.run('update',0,fields);await f.run('prepare',1);await assert.rejects(r.preparedArguments({...f.options,context:f.context,provided:{}}),/recap_required/);await f.run('update',2,{city:'Correct City'});approvals(f);await assert.rejects(r.preparedArguments({...f.options,context:f.context,provided:{}}),/prepare_required/);await f.run('prepare',3);approvals(f);await assert.rejects(r.preparedArguments({...f.options,context:f.context,provided:{city:'Old City'}}),/fields_changed/);});
test('duplicate tool IDs are idempotent, conflicting reuse refuses, simultaneous revisions cannot silently lose an update',async()=>{const f=fixture();await f.run('update',0,{name:'First'},'same');assert.equal((await f.run('update',0,{name:'First'},'same')).revision,1);assert.equal((await f.run('update',1,{name:'Other'},'same')).errorCode,'notification_record_operation_conflict');const results=await Promise.all([f.run('update',1,{city:'A'}),f.run('update',1,{city:'B'})]);assert.equal(results.filter(x=>x.ok).length,1);});
test('wrong business, unverified webhook, stale history and unknown fields refuse before state changes',async()=>{for(const kind of ['business','auth','stale','field']){const f=fixture();if(kind==='business')f.context.businessId=99;if(kind==='auth')f.options.authenticated=false;if(kind==='stale')f.message.timestamp-=61000;const x=await f.run('update',0,kind==='field'?{owner:'evil'}:{name:'Test'});assert.equal(x.ok,false);assert.equal(f.gate.rows.size,0);}});
test('automatic sender uses prepared canonical optional fields, and still requires fresh explicit text permission',async()=>{const f=fixture();await f.run('update',0,fields);await f.run('prepare',1);let posts=0,captured;
 const options={...f.options,toolCall:{id:'send1',name:'send_call_summaries_auto_0100_deadbeef_v2',parameters:fields},suppressionChecker:async()=>false,captureRequest:async({args,assertFresh})=>{await assertFresh();captured=args;return{state:'linked',requestSaved:true,leadSaved:true};},fetchImpl:async()=>{posts++;return{ok:true,status:201,json:async()=>({sid:'SM'+String(posts).padStart(32,'0'),status:'queued'})};}};
 const send=require('../server/automaticCallNotifications').executeAutomaticCallNotifications;assert.equal((await send(options)).complete,false);assert.equal(posts,0);approvals(f);assert.equal((await send(options)).complete,true);assert.equal(captured.bestCallbackTime,'Not provided');assert.equal(posts,2);assert.equal((await send({...options,toolCall:{...options.toolCall,id:'send2'}})).complete,true);assert.equal(posts,2);
});
test('interrupted permission and approval followed by a correction cannot dispatch',async()=>{for(const kind of ['interrupted','correction']){const f=fixture();await f.run('update',0,fields);await f.run('prepare',1);approvals(f);if(kind==='interrupted')f.message.artifact.messages.at(-2).message='May I text the business these details and send you a';else f.message.artifact.messages.push({role:'user',message:'Change the street.'});let sends=0;const result=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'send',name:'send_call_summaries_auto_0100_deadbeef_v2',parameters:fields},suppressionChecker:async()=>false,captureRequest:async()=>{throw Error('must not capture');},fetchImpl:async()=>{sends++;}});assert.equal(result.complete,false);assert.equal(sends,0);}});
test('expired records, changed routes and edited prepared history refuse submission',async()=>{for(const kind of ['expired','route','history']){const f=fixture();await f.run('update',0,fields);await f.run('prepare',1);approvals(f);if(kind==='route')f.context.owner='+19055550999';if(kind==='history')f.message.artifact.messages[0].message='Different history';if(kind==='expired'){const row=f.gate.rows.get(r.keyFor(f.message.call));row.data.expiresAt=0;}await assert.rejects(r.preparedArguments({...f.options,context:f.context,provided:{}}));}});
test('recovery identifies missing job data before consent and state is isolated by exact call',async()=>{const f=fixture();await f.run('update',0,{...fields,city:''});const result=await f.run('prepare',1);assert.deepEqual(result.missingFields,['city']);assert.equal(result.prepared,false);assert.equal(result.actionAttempted,false);await f.run('update',1,{city:'Corrected'});assert.equal((await f.run('prepare',2)).prepared,true);f.message.call.id='other-call';await assert.rejects(r.preparedArguments({...f.options,context:f.context,provided:{}}),/prepare_required/);});

const timingFixture=()=>{const f=fixture();f.context.timingQuestionsMode=true;return f;};
const answer=(f,key,text)=>f.message.artifact.messages.push({role:'bot',message:r.TIMING_QUESTIONS[key]},{role:'user',message:text});
test('v5 refuses unasked timing and returns each question once; no silent Not provided defaults',async()=>{
 const f=timingFixture();let x=await f.run('update',0,fields);assert.deepEqual(x.missingFields,['preferredStartDate','bestCallbackTime']);assert.equal(x.nextQuestion,r.TIMING_QUESTIONS.preferredStartDate);assert.equal(x.fields.bestCallbackTime,undefined);
 assert.equal((await f.run('prepare',1)).errorCode,'notification_record_intake_required');
 answer(f,'preferredStartDate','Next week.');x=await f.run('update',1,{preferredStartDate:'Next week'});assert.equal(x.timing.preferredStartDate,'answered');assert.equal(x.nextQuestion,r.TIMING_QUESTIONS.bestCallbackTime);
 answer(f,'bestCallbackTime','Around six PM.');x=await f.run('update',2,{bestCallbackTime:'Around six PM'});assert.equal(x.ready,true);assert.equal(x.nextQuestion,null);assert.equal((await f.run('prepare',3)).prepared,true);
 x=await f.run('inspect',4);assert.equal(x.timing.bestCallbackTime,'answered');assert.equal(x.nextQuestion,null);
});
test('v5 treats an explicit decline as complete but cannot invent a decline or copy work timing to callback',async()=>{
 const f=timingFixture();await f.run('update',0,fields);
 assert.equal((await f.run('update',1,{preferredStartDate:'Not provided'})).errorCode,'notification_record_timing_answer_unproven');
 answer(f,'preferredStartDate','As soon as possible.');assert.equal((await f.run('update',1,{bestCallbackTime:'As soon as possible'})).ok,false);
 await f.run('update',1,{preferredStartDate:'ASAP'});answer(f,'bestCallbackTime','No preference.');const x=await f.run('update',2,{});assert.equal(x.timing.bestCallbackTime,'declined');assert.equal(x.fields.bestCallbackTime,'Not provided');assert.equal((await f.run('prepare',3)).prepared,true);
});
test('v5 interrupted timing question remains asked without advancing or repeating the question',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Wait.');let x=await f.run('update',1,{});assert.equal(x.timing.preferredStartDate,'asked');assert.equal(x.nextQuestion,null);assert.match(x.instruction,/already asked/);assert.equal((await f.run('prepare',2)).prepared,false);
 assert.equal((await f.run('update',2,{preferredStartDate:'Next week'})).errorCode,'notification_record_timing_answer_unproven');
 f.message.artifact.messages.push({role:'user',message:'Next week.'});x=await f.run('update',2,{preferredStartDate:'Next week'});assert.equal(x.nextQuestion,r.TIMING_QUESTIONS.bestCallbackTime);
});
test('v5 reuses early preferences, accepts explicit no preference, and retains the other answer on correction',async()=>{
 const f=timingFixture();f.message.artifact.messages.push({role:'user',message:'I want the work to start next week, and call me around six PM.'});let x=await f.run('update',0,{...fields,preferredStartDate:'Next week',bestCallbackTime:'Around six PM'});assert.equal(x.ready,true);assert.equal(x.nextQuestion,null);
 f.message.artifact.messages.push({role:'user',message:'Actually, call me after lunch.'});x=await f.run('update',1,{bestCallbackTime:'After lunch'});assert.equal(x.fields.preferredStartDate,'Next week');assert.equal(x.timing.preferredStartDate,'answered');assert.equal(x.fields.bestCallbackTime,'After lunch');assert.equal(x.nextQuestion,null);
});
test('v5 general messages require callback preference but never ask a work date',async()=>{
 const f=timingFixture();let x=await f.run('update',0,{name:'Fixture',requestType:'message',message:'Please call me',pricingDiscussed:false});assert.deepEqual(x.missingFields,['bestCallbackTime']);assert.equal(x.timing.preferredStartDate,'not_applicable');answer(f,'bestCallbackTime',"I don't know.");x=await f.run('update',1,{});assert.equal(x.ready,true);assert.equal((await f.run('prepare',2)).prepared,true);
});
test('v5 cannot mark empty or model-defaulted timing as answered and keeps defaults distinct from caller declines',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');
 for(const value of ['', '   ', 'Not provided','not provided'])assert.equal((await f.run('update',1,{preferredStartDate:value})).errorCode,'notification_record_timing_answer_unproven');
 assert.equal((await f.run('prepare',1)).prepared,false);assert.equal((await f.run('update',1,{preferredStartDate:'Next week'})).ok,true);
});

for(const text of ['Course.','Of course.','Use this number.','You can use this number.'])test('ordinary callback suitability accepts '+text+' without granting text permission',async()=>{
 const f=timingFixture();f.message.artifact.messages[1].message=text;f.message.artifact.messages.splice(2);
 let x=await f.run('update',0,{...fields,pricingDiscussed:false});assert.equal(x.callbackNumberConfirmed,true);assert.equal(x.nextField,'preferredStartDate');
 answer(f,'preferredStartDate','Next week.');x=await f.run('update',1,{preferredStartDate:'Next week'});
 answer(f,'bestCallbackTime','Sometime around five thirty.');x=await f.run('update',2,{bestCallbackTime:'Around five thirty'});assert.equal(x.ready,true);
 assert.equal((await f.run('prepare',3)).prepared,true);
 const result=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'no-permission',name:'send_call_summaries_auto_0100_deadbeef_v2',parameters:{}},suppressionChecker:async()=>false,fetchImpl:async()=>{throw Error('must not send');}});
 assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);
});
for(const text of ['Of course, but use another number.','Not this number.','Use this number?','Course, but do not call.'])test('callback suitability does not erase a correction or uncertainty: '+text,()=>{
 const f=fixture();f.message.artifact.messages.splice(2);f.message.artifact.messages[1].message=text;assert.equal(r.numberConfirmed(f.message),false);
});
test('actual unsupported callback field names get schema recovery without asking for another number',async()=>{
 const f=fixture();for(const field of ['callbackNumber','rawPhoneNumber']){const x=await f.run('update',0,{[field]:'+19055550102'});assert.equal(x.errorCode,'notification_record_arguments_invalid');assert.match(x.instruction,/fields \{\}/);assert.match(x.instruction,/do not ask the caller for another number/);assert.equal(f.gate.rows.size,0);}
 assert.equal((await f.run('update',0,{})).callbackNumberConfirmed,true);
});
test('a number-error preamble before a work question never marks callback timing asked',async()=>{
 const f=timingFixture();await f.run('update',0,fields);
 f.message.artifact.messages.push({role:'bot',message:"There was an issue confirming the callback number. When would you prefer the work to start?"},{role:'user',message:'Next week.'});
 const x=await f.run('update',1,{preferredStartDate:'Next week'});assert.equal(x.timing.bestCallbackTime,'not_asked');assert.equal(x.nextQuestion,r.TIMING_QUESTIONS.bestCallbackTime);
});
test('unproven timing preserves earlier facts and returns specific bounded recovery',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'});
 const x=await f.run('update',2,{bestCallbackTime:'Around five thirty'});assert.equal(x.errorCode,'notification_record_timing_answer_unproven');assert.match(x.instruction,/Do not repeat a question with a completed answer/);assert.match(x.instruction,/pause rather than loop/);
 const row=await f.run('inspect',2);assert.equal(row.fields.preferredStartDate,'Next week');assert.equal(row.fields.bestCallbackTime,undefined);
});
test('pricing readiness is an assistant bookkeeping instruction, never a caller field question',async()=>{
 const f=fixture();const {pricingDiscussed,...without}=fields;const x=await f.run('update',0,without);assert.equal(x.nextField,'pricingDiscussed');assert.match(x.instruction,/not a caller question/);
});
test('callback prompt replaces the old ordinary-number paragraph with an explicit tool contract',()=>{
 const source=`You are a synthetic electrician.\n## Business context\n- Signup repair visit fee: 100 dollars\n- Signup repair hourly rate: 10 dollars\n## Voice and flow\nold\n## Safety and priority gate before pricing\nPreserve safety.\n## Pricing: owner's individual choices\nMYAIPA_PRICING_CHOICES: {"includeVisitFee":true,"includeHourlyRate":true,"includeAssessment":true,"includePartsExtra":true,"installationFreeEstimate":true}\nTESTONE OBJECTIVE INTAKE PILOT v1`;
 const v5=['v2','v3','v4','v5'].reduce((p,v)=>require('../scripts/testone-conversation-'+v).buildPrompt(p),source);
 const p=require('../server/testoneIntakeRecovery').buildPrompt(v5);assert.match(p,/TESTONE CALLBACK RECORD CONTRACT V7/);assert.doesNotMatch(p,/The server returns callbackNumberConfirmed, missingFields and nextField/);assert.match(p,/callbackNumber and rawPhoneNumber are not schema fields/);
});
test('real intake execution saves a late finalized callback answer once, outside the database lock',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'});
 const now=Date.now();const q={role:'bot',message:r.TIMING_QUESTIONS.bestCallbackTime,time:now-2000,endTime:now-1500};f.message.timestamp=now;f.message.artifact.messages.push(q);
 const pending=f.run('update',2,{bestCallbackTime:'Around five thirty'});await new Promise(resolve=>setImmediate(resolve));
 const rows=[...f.message.artifact.messages,{role:'user',message:'Sometime around five thirty.',time:now-1000,endTime:now-500}];const h=require('../server/testoneTimingHistory').timingHistory;
 h.observe({authenticated:true,message:{type:'conversation-update',timestamp:now+1,call:f.message.call,artifact:{messages:rows}}});
 h.observe({authenticated:true,message:{type:'transcript',role:'user',transcriptType:'final',transcript:'Sometime around five thirty.',timestamp:now+2,call:f.message.call}});
 const x=await pending;assert.equal(x.ok,true);assert.equal(x.fields.bestCallbackTime,'Around five thirty');assert.equal(x.fields.preferredStartDate,'Next week');assert.equal(x.timing.bestCallbackTime,'answered');assert.equal(x.actionAttempted,false);
});

test('callback readiness returns a valid empty update instead of turning its status name into a writable field',async()=>{
 const f=timingFixture();f.message.artifact.messages=[{role:'user',message:'Please install garage wiring.'}];
 let x=await f.run('update',0,fields);assert.equal(x.nextField,'callbackNumber');
 assert.equal(x.nextUpdate,undefined,'Ask the missing question before proposing an answer update');assert.equal(x.nextQuestion,'Can the team call you back on this number?');
 assert.equal(Object.hasOwn(r.toolDefinition().function.parameters.properties.fields.properties,x.nextField),false);
 f.message.artifact.messages.push({role:'bot',message:x.nextQuestion});
 x=await f.run('inspect',1);assert.equal(x.nextQuestion,null);assert.deepEqual(x.nextUpdate,{action:'update',expectedRevision:1,fields:{}});assert.match(x.instruction,/do not repeat the number question/);
 f.message.artifact.messages.push({role:'user',message:'Of course.'});
 const a=x.nextUpdate;x=await f.run(a.action,a.expectedRevision,a.fields);
 assert.equal(x.ok,true);assert.equal(x.callbackNumberConfirmed,true);assert.equal(x.nextField,'preferredStartDate');assert.equal(x.nextUpdate,undefined);
});
test('a late ordinary callback answer saves once without asking the number question again or granting SMS permission',async()=>{
 const f=timingFixture();f.message.artifact.messages=[{role:'user',message:'Please install garage wiring.'}];await f.run('update',0,fields);
 const now=Date.now(),question={role:'bot',message:'Can the team call you back on this number?',time:now-2000,endTime:now-1500};f.message.timestamp=now;f.message.artifact.messages.push(question);
 const pending=f.run('update',1,{},'late-number-answer');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.gate.rows.get(r.keyFor(f.message.call)).data.revision,1,'No database write while the answer is pending');
 const rows=[...f.message.artifact.messages,{role:'user',message:'Of course.',time:now-1000,endTime:now-500}],h=require('../server/testoneTimingHistory').timingHistory;
 h.observe({authenticated:true,message:{type:'conversation-update',timestamp:now+1,call:f.message.call,artifact:{messages:rows}}});
 h.observe({authenticated:true,message:{type:'transcript',role:'user',transcriptType:'final',transcript:'Of course.',timestamp:now+2,call:f.message.call}});
 const result=await pending;assert.equal(result.ok,true);assert.equal(result.callbackNumberConfirmed,true);assert.equal(result.revision,2);assert.ok(!result.missingFields.includes('callbackNumber'));assert.equal(result.actionAttempted,false);
 f.message.artifact.messages=rows;
 const replay=await f.run('update',1,{},'late-number-answer');assert.equal(replay.revision,2);assert.equal(replay.callbackNumberConfirmed,true);assert.equal(rows.filter(row=>row.message===question.message).length,1);
 assert.equal((await f.run('inspect',2)).fields.jobDetails,fields.jobDetails);
 const send=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'no-text-permission',name:'send_call_summaries_auto_0100_deadbeef_v2',parameters:{}},suppressionChecker:async()=>false,fetchImpl:async()=>{throw Error('must not send');}});
 assert.equal(send.actionAttempted,false);assert.equal(send.complete,false);
});

test('inspect returns an exact caller-worded timing update and saves it without repeating the callback question',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'});
 answer(f,'bestCallbackTime','Sometime around 5 30.');let result=await f.run('inspect',2);
 assert.equal(result.nextField,'bestCallbackTime');assert.equal(result.nextQuestion,null);
 assert.deepEqual(result.nextUpdate,{action:'update',expectedRevision:2,fields:{bestCallbackTime:'Sometime around 5 30.'}});
 const a=result.nextUpdate;result=await f.run(a.action,a.expectedRevision,a.fields);
 assert.equal(result.ok,true);assert.equal(result.fields.bestCallbackTime,'Sometime around 5 30.');assert.equal(result.fields.preferredStartDate,'Next week');assert.equal(result.timing.bestCallbackTime,'answered');assert.equal(result.nextQuestion,null);assert.equal(result.nextUpdate,undefined);assert.equal(result.ready,true);
 assert.equal(f.message.artifact.messages.filter(row=>row.message===r.TIMING_QUESTIONS.bestCallbackTime).length,1);assert.equal(result.actionAttempted,false);
});
test('typed timing recovery cannot invent a preference from an unrelated answer or unfinished turn',async()=>{
 for(const utterance of ['Yes.','Wait.']){const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'});answer(f,'bestCallbackTime',utterance);assert.equal((await f.run('inspect',2)).nextUpdate,undefined);}
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'});f.message.artifact.messages.push({role:'bot',message:'Is there anything else to add?'},{role:'user',message:'Sometime around 5 30.'});assert.equal((await f.run('inspect',2)).nextUpdate,undefined);
});


test('a stale or replayed update cannot mint a new write proposal from its old history',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'},'saved-start');answer(f,'bestCallbackTime','Sometime around 5 30.');
 const stale=await f.run('update',1,{bestCallbackTime:'Old wording'});assert.equal(stale.errorCode,'notification_record_revision_changed');assert.equal(stale.nextUpdate,undefined);assert.equal(stale.revision,2);
 const replay=await f.run('update',1,{preferredStartDate:'Next week'},'saved-start');assert.equal(replay.revision,2);assert.equal(replay.nextUpdate,undefined);
 const refreshed=await f.run('inspect',1);assert.deepEqual(refreshed.nextUpdate,{action:'update',expectedRevision:2,fields:{bestCallbackTime:'Sometime around 5 30.'}});
});


test('an already volunteered callback preference returns a save action instead of a redundant timing question',async()=>{
 const f=timingFixture();await f.run('update',0,fields);answer(f,'preferredStartDate','Next week.');await f.run('update',1,{preferredStartDate:'Next week'});
 f.message.artifact.messages.push({role:'user',message:'Call me after lunch.'});
 const result=await f.run('inspect',2);assert.equal(result.nextQuestion,null);assert.deepEqual(result.nextUpdate,{action:'update',expectedRevision:2,fields:{bestCallbackTime:'Call me after lunch.'}});assert.match(result.instruction,/Do not ask its timing question again/);
 const a=result.nextUpdate,saved=await f.run(a.action,a.expectedRevision,a.fields);assert.equal(saved.fields.bestCallbackTime,'Call me after lunch.');assert.equal(saved.ready,true);
});
