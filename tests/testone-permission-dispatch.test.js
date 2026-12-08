'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPermissionHistory}=require('../server/testonePermissionHistory');
const {executeAutomaticCallNotifications:send}=require('../server/automaticCallNotifications');
const {TARGET,MODE,QUESTIONS}=require('../server/testoneTextConsent');
const record=require('../server/testoneRequestRecord');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(){
 const db=createDispatchStub(),permissionHistory=createPermissionHistory({waitMs:500});let posts=0,captures=0;
 const call={id:'synthetic-final-clause-dispatch',...TARGET,customer:{number:'+15555550123'}},context={...TARGET,businessName:'Fixture Electric',from:'+15555550100',owner:'+15555550101',eligible:true,textPermissionMode:MODE,requestRecordMode:true,timingQuestionsMode:true,pricingOptions:{includePartsExtra:true,includeAssessment:true}};
 const a=message=>({role:'bot',message}),u=message=>({role:'user',message});
 const message={type:'tool-calls',timestamp:Date.now(),call,toolCallList:[{}],artifact:{messages:[a('Can the team call you back on this number?'),u('Yes.')]}};
 const options={prisma:db.db,authenticated:true,message,permissionHistory,readContext:async()=>structuredClone(context),env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[57]',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'},suppressionChecker:async()=>false,
 captureRequest:async({assertFresh})=>{await assertFresh();captures++;return{state:'saved',requestSaved:true,leadSaved:true}},fetchImpl:async()=>({ok:true,status:201,json:async()=>({sid:'SM'+String(++posts).padStart(32,'0'),status:'queued'})})};
 let revision=0;
 async function update(action,fields={}){const x=await record.execute({...options,toolCall:{id:'setup-'+revision,name:record.TOOL,parameters:{action,expectedRevision:revision,fields}}});assert.equal(x.ok,true);revision=x.revision;return x;}
 await update('update',{name:'Synthetic Caller',requestType:'repair',jobDetails:'Ceiling fan repair',streetAddress:'1 Test Street',city:'Fixture City',pricingDiscussed:true});
 message.artifact.messages.push(a(record.TIMING_QUESTIONS.preferredStartDate),u('Next week.'));await update('update',{preferredStartDate:'Next week'});
 message.artifact.messages.push(a(record.TIMING_QUESTIONS.bestCallbackTime),u('Around six PM.'));await update('update',{bestCallbackTime:'Around six PM'});await update('prepare');
 const t=Date.now();message.timestamp=t;
 message.artifact.messages.push(a('The fixture request is ready. Is that right?'),u('Yep.'),
 {...a('May I text the business these details and send'),time:t-4000,endTime:t-2500},{...u('Yes.'),time:t-2000,endTime:t-1500});
 options.toolCall={id:'timing-case',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}};
 const updateEvent={type:'conversation-update',timestamp:t+155,call:structuredClone(call),artifact:structuredClone(message.artifact)};
 updateEvent.artifact.messages.at(-2).message=QUESTIONS[0];updateEvent.artifact.messages.at(-2).endTime=t-2200;
 return{options,message,context,db,permissionHistory,updateEvent,observe:()=>permissionHistory.observe({authenticated:true,message:updateEvent}),effects:()=>({posts,captures})};
}
test('late full question releases one held sender; no save, claim or provider POST occurs before it',async()=>{
 const f=await fixture(),before=JSON.stringify([...f.db.rows]),original=JSON.stringify(f.message);
 const pending=send(f.options);await tick();assert.deepEqual(f.effects(),{posts:0,captures:0});assert.equal(JSON.stringify([...f.db.rows]),before);
 const started=Date.now(),release=setTimeout(()=>f.observe(),155);
 let result;try{result=await pending;}finally{clearTimeout(release);}
 assert.ok(Date.now()-started>=140,'the held sender must wait for the delayed spoken-history event');
 assert.equal(result.complete,true);assert.deepEqual(f.effects(),{posts:2,captures:1});assert.equal(JSON.stringify(f.message),original);
 assert.equal((await send({...f.options,toolCall:{...f.options.toolCall,id:'duplicate-tool-attempt'}})).complete,true);assert.equal(f.effects().posts,2);
});
for(const kind of ['missing','refusal','changed details','later No','overlapping answer','disconnect'])test(`${kind} leaves durable sends and provider effects at zero`,async()=>{
 const f=await fixture(),before=JSON.stringify([...f.db.rows]),cancel=new AbortController();
 if(kind==='missing')f.options.permissionHistory=createPermissionHistory({waitMs:5});
 const pending=send({...f.options,signal:cancel.signal});await tick();
 if(kind==='refusal')f.updateEvent.artifact.messages.at(-1).message='No.';
 if(kind==='changed details')f.updateEvent.artifact.messages[0].message='Different details.';
 if(kind==='later No')f.updateEvent.artifact.messages.push({role:'user',message:'No.'});
 if(kind==='overlapping answer')f.updateEvent.artifact.messages.at(-2).endTime=f.updateEvent.artifact.messages.at(-1).time+1;
 if(kind==='disconnect')cancel.abort();else if(kind!=='missing')f.observe();
 const result=await pending;assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);assert.deepEqual(f.effects(),{posts:0,captures:0});assert.equal(JSON.stringify([...f.db.rows]),before);
});
test('withdrawal arriving during the admission read is rechecked before saving or dispatching',async()=>{
 const f=await fixture();let reads=0;
 f.options.readContext=async()=>{reads++;if(reads===2){const x=structuredClone(f.updateEvent);x.timestamp++;x.artifact.messages.push({role:'user',message:'No.'});f.permissionHistory.observe({authenticated:true,message:x});}return structuredClone(f.context);};
 const pending=send(f.options);await tick();f.observe();const result=await pending;assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);assert.equal(result.errorCode,'notification_permission_history_changed');assert.deepEqual(f.effects(),{posts:0,captures:0});
});
