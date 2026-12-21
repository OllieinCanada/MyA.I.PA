'use strict';
// Synthetic backend/transport proof only; no real call or carrier delivery.
const test=require('node:test'),assert=require('node:assert/strict');
const {createPermissionHistory}=require('../server/testonePermissionHistory');
const {executeAutomaticCallNotifications:send,automaticSummaryToolDefinition}=require('../server/automaticCallNotifications');
const {requestFields}=require('../server/confirmedCallRequest');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
const {QUESTION_PREFIX}=require('../server/combinedCallConfirmation');
const {confirmationConversationPolicy}=require('../server/confirmationConversationPolicy');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({waitMs=100,answer='Yes. You may.',fragment=QUESTION_PREFIX.trimEnd()}={}) {
 const now=Date.now(),call={id:'synthetic-signup-one-permission',assistantId:'fixture-assistant',phoneNumberId:'fixture-phone',customer:{number:'+19055550102'}};
 const context={businessId:64,businessName:'Fixture Electric',assistantId:call.assistantId,phoneNumberId:call.phoneNumberId,
  from:'+19055550100',owner:'+19055550101',eligible:true,automaticSignupEnrolled:true,automaticSignupToolName:'send_call_summaries_auto_0100_deadbeef_v1'};
 const args={businessName:'untrusted',name:'Fixture Caller',requestType:'installation',jobDetails:'Panel box installation in garage',streetAddress:'1 Fixture Road',city:'Welland',preferredStartDate:'Next week',bestCallbackTime:'After lunch',pricingDiscussed:false,workDetailsConfirmed:true};
 const rows=[{role:'bot',message:'Panel box installation in garage, 1 Fixture Road, Welland. Next week; callback after lunch.',time:now-8000,endTime:now-7000},
  {role:'bot',message:fragment,time:now-5000,endTime:now-3000},
  {role:'user',message:answer,time:now-2000,endTime:now-1500}];
 const message={type:'tool-calls',timestamp:now,call,toolCallList:[{}],artifact:{messages:rows}};
 const update={...structuredClone(message),type:'conversation-update',timestamp:now+10};
 update.artifact.messages[1].message=QUESTION_PREFIX+call.customer.number+'?';update.artifact.messages[1].endTime=now-2200;
 const history=createPermissionHistory({combined:true,waitMs}),db=createDispatchStub(),posts=[],captured=[];
 const options={prisma:db.db,authenticated:true,message,signupHistory:history,readContext:async()=>structuredClone(context),
  toolCall:{id:'fixture-send',name:context.automaticSignupToolName,parameters:args},
  env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[]',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'},
  suppressionChecker:async()=>false,
  captureRequest:async input=>{await input.assertFresh();const fields=requestFields(input.args,input.context,input.call);captured.push(fields);return{state:'saved',requestSaved:true,leadSaved:true};},
  fetchImpl:async(url,request)=>{assert.equal(url,'https://api.twilio.com/2010-04-01/Accounts/AC'+'0'.repeat(32)+'/Messages.json');posts.push(Object.fromEntries(new URLSearchParams(request.body)));return{ok:true,status:201,json:async()=>({sid:'SM'+String(posts.length).padStart(32,'0'),status:'queued'})};}};
 return{now,call,context,args,message,update,history,db,posts,captured,options,observe:event=>history.observe({authenticated:true,message:event||update})};
}
test('one complete question and Yes, you may admit both recipients once with actual job details',async()=>{
 const f=fixture();f.message.artifact.messages=structuredClone(f.update.artifact.messages);
 const result=await send(f.options);assert.equal(result.complete,true,JSON.stringify(result));assert.equal(result.deliveryProven,false);
 assert.deepEqual(f.posts.map(p=>p.To),[f.context.owner,f.call.customer.number]);
 assert.ok(f.posts.every(p=>p.Body.includes(f.args.jobDetails)));assert.match(f.captured[0].summary,/Panel box installation in garage/);
 await send({...f.options,toolCall:{...f.options.toolCall,id:'another-invocation'}});assert.equal(f.posts.length,2);
});
test('delayed authenticated completed question releases the existing invocation without another question',async()=>{
 const f=fixture(),original=JSON.stringify(f.message);const pending=send(f.options);await tick();
 assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);assert.equal(f.db.rows.size,0);
 f.observe();const result=await pending;assert.equal(result.complete,true,JSON.stringify(result));assert.equal(f.posts.length,2);assert.equal(JSON.stringify(f.message),original);
});
for(const changed of [false,true])test('recap in the same spoken turn stays bound during delayed completion: changed='+changed,async()=>{
 const f=fixture();
 for(const m of [f.message,f.update]){
  m.artifact.messages[1].message=m.artifact.messages[0].message+' '+m.artifact.messages[1].message;
  m.artifact.messages.shift();
 }
 if(changed)f.update.artifact.messages[0].message=f.update.artifact.messages[0].message.replace('garage','kitchen');
 const pending=send(f.options);await tick();f.observe();const result=await pending;
 assert.equal(result.complete,!changed,JSON.stringify(result));assert.equal(f.posts.length,changed?0:2);
});
for(const fragment of ['+1905','nine zero five'])test('a correctly bound partial caller number can finish: '+fragment,async()=>{
 const f=fixture({fragment:QUESTION_PREFIX+fragment}),pending=send(f.options);await tick();f.observe();
 assert.equal((await pending).complete,true);assert.equal(f.posts.length,2);
});
for(const fragment of ['+19055550103','another number'])test('completion cannot replace an inconsistent number fragment: '+fragment,async()=>{
 const f=fixture({fragment:QUESTION_PREFIX+fragment,waitMs:5}),pending=send(f.options);await tick();f.observe();
 assert.equal((await pending).complete,false);assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);
});
for(const [name,change] of [
 ['wrong call',x=>x.call.id='other-call'],['wrong assistant',x=>x.call.assistantId='other-assistant'],
 ['wrong phone',x=>x.call.phoneNumberId='other-phone'],['wrong caller',x=>x.call.customer.number='+19055550103'],
 ['wrong number in question',x=>x.artifact.messages[1].message=QUESTION_PREFIX+'+19055550103?'],
 ['cutoff question',x=>x.artifact.messages[1].message='May I text the t'],
 ['changed job',x=>x.artifact.messages[0].message='A different job.'],
 ['overlapping answer',x=>x.artifact.messages[1].endTime=x.artifact.messages[2].time+1],
 ['changed answer',x=>x.artifact.messages[2].message='No.'],
 ['later refusal',x=>x.artifact.messages.push({role:'user',message:'Do not send it.'})],
 ['partial transcript',x=>{x.type='transcript';x.role='assistant';x.transcriptType='partial';}],
 ['generated text',x=>x.type='model-output'],['stale update',x=>x.timestamp-=61000],
])test(name+' cannot release a held signup send',async()=>{
 const f=fixture({waitMs:5}),pending=send(f.options);await tick();change(f.update);f.observe();const result=await pending;
 assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);assert.equal(f.db.rows.size,0);
});
test('missing final event and unverified signup never invent completion',async()=>{
 for(const enrolled of [true,false]){const f=fixture({waitMs:1});f.context.automaticSignupEnrolled=enrolled;
  const result=await send(f.options);assert.equal(result.complete,false);assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);}
});
test('a later refusal revokes a reconciled permission before save or provider admission',async()=>{
 const f=fixture();let reads=0;f.options.readContext=async()=>{if(++reads===3){const x=structuredClone(f.update);x.timestamp++;x.artifact.messages.push({role:'user',message:'No.'});f.observe(x);}return structuredClone(f.context);};
 const pending=send(f.options);await tick();f.observe();const result=await pending;assert.equal(result.complete,false);assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);
});
test('a final caller withdrawal without a full artifact revokes held permission and cannot be replayed away',async()=>{
 const f=fixture(),pending=send(f.options);await tick();
 f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'No, do not send it.',timestamp:f.now+20,call:f.call});
 f.update.timestamp=f.now+30;f.observe();const result=await pending;
 assert.equal(result.complete,false);assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);
});
test('a bare affirmative transcript supplies no missing permission clause',async()=>{
 const f=fixture({waitMs:5}),pending=send(f.options);await tick();
 f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:'Yes, you may.',timestamp:f.now+20,call:f.call});
 assert.equal((await pending).complete,false);assert.equal(f.posts.length,0);
});
test('missing job description refuses before provider effects and the new tool requires that field',async()=>{
 const f=fixture();f.message.artifact.messages=structuredClone(f.update.artifact.messages);delete f.args.jobDetails;
 const result=await send(f.options);assert.equal(result.complete,false);assert.equal(f.posts.length,0);assert.equal(f.captured.length,0);
 assert.ok(automaticSummaryToolDefinition(f.context.automaticSignupToolName).function.parameters.required.includes('jobDetails'));
});
test('signup policy contains one combined permission and no standalone caller-text question',()=>{
 const text=confirmationConversationPolicy('automatic');assert.ok(text.includes('"May I text the team and send your confirmation to [the full caller number]?"'));
 assert.ok(text.includes('Do not ask a separate recap question or a second question about a text confirmation'));
 assert.ok(text.includes('Pass the actual collected work description in jobDetails'));assert.ok(!text.includes('Would you like a text confirmation at'));
});
test('only exact managed snapshots refresh; business facts, unrelated tools and the source remain intact',()=>{
 const {refreshAutomaticConfirmationSnapshot:refresh}=require('../server/automaticConfirmationPrompt');
 const {getVapiCompositeToolDefinition}=require('../server/compositeCallNotifications');
 const legacy=confirmationConversationPolicy('automatic',{legacyCombined:true});
 const a={modelOutputInMessagesEnabled:true,serverMessages:['tool-calls'],voice:{provider:'fixture'},
  model:{messages:[{role:'system',content:'Fixture business facts.\n## MYAIPA AUTOMATIC CONFIRMATION\n'+legacy+'\n## END MYAIPA AUTOMATIC CONFIRMATION'}],
   tools:[{type:'function',function:{name:'send_call_summaries_auto_0100_deadbeef_v1',parameters:getVapiCompositeToolDefinition().function.parameters}},{type:'endCall'}]}};
 const before=JSON.stringify(a),x=refresh(a);assert.equal(JSON.stringify(a),before);assert.deepEqual(x.voice,a.voice);
 assert.ok(x.model.messages[0].content.startsWith('Fixture business facts.'));assert.ok(x.serverMessages.includes('conversation-update'));
 assert.equal(x.modelOutputInMessagesEnabled,false);assert.ok(x.model.tools[0].function.parameters.required.includes('jobDetails'));
 assert.deepEqual(x.model.tools[1],a.model.tools[1]);assert.deepEqual(refresh(x),x);
 const custom=structuredClone(a);custom.model.tools[0].function.parameters.required.push('customField');assert.equal(refresh(custom),custom);
 const unknown=structuredClone(a);unknown.model.messages[0].content='Unmanaged custom policy.';assert.equal(refresh(unknown),unknown);
});

for(const answer of ['Yes.', 'You sure can.'])test('404 long corrected recap requires the same completed question before '+answer,async()=>{
 const f=fixture({answer,fragment:QUESTION_PREFIX+'9 0 5'});
 for(const m of [f.message,f.update]){
  const [job,q,user]=m.artifact.messages;
  q.message='Thank you for the correction. '+job.message+' '+q.message;
  q.time=f.now-17315;
  q.endTime=f.now-(m===f.message?2800:1675);
  user.time=f.now-845;user.endTime=f.now-285;
  m.artifact.messages=[{role:'bot',message:QUESTION_PREFIX+f.call.customer.number+'?',time:f.now-40000,endTime:f.now-25000},
   {role:'user',message:'Actually it is Fixture Road.',time:f.now-24000,endTime:f.now-19000},q,user];
 }
 const pending=send(f.options);await tick();assert.equal(f.posts.length,0);
 f.observe();const result=await pending;assert.equal(result.complete,true,JSON.stringify(result));
 assert.equal(f.captured.length,1);assert.equal(f.posts.length,2);
 await send({...f.options,toolCall:{...f.options.toolCall,id:'duplicate'}});assert.equal(f.posts.length,2);
});

test('404 never wait for stale speech or extend the whole turn indefinitely',()=>{
 for(const [start,end] of [[31000,3000],[20000,15001]]){
  const f=fixture();Object.assign(f.message.artifact.messages[1],{time:f.now-start,endTime:f.now-end});
  assert.equal(f.history.canWait(f.options),false);
 }
});

test('410: comma-joined recap accepts a timed, complete bound question and Yes. You may. once',async()=>{
 const f=fixture({fragment:'Wiring in Welland as soon as possible, may I text the team and send your confirmation to 9 0 5 5 5 5 0 1 0 2?'});
 assert.equal((await send(f.options)).complete,true);
 assert.equal(f.posts.length,2);
});
for (const fragment of ['May I text', 'May I text the team and send your confirm']) {
 test('407/408: partial audio needs independently completed speech: '+fragment,async()=>{
  const f=fixture({fragment,answer:'Yep. You can.'});
  const pending=send(f.options);await tick();assert.equal(f.posts.length,0);
  f.observe();assert.equal((await pending).complete,true);assert.equal(f.posts.length,2);
  const absent=fixture({fragment,waitMs:4});assert.equal((await send(absent.options)).complete,false);
  assert.equal(absent.posts.length,0);
 });
}
for (const [reason,question,answer] of [
 ['406 missing digit','May I text the team and send your confirmation to 905555010?', 'Yes.'],
 ['409 wrong destination',QUESTION_PREFIX+'9055550103?', 'Yes, please.'],
 ['another question','Are you ready, '+QUESTION_PREFIX+'9055550102?', 'Yes.'],
 ['conditional','If we book, '+QUESTION_PREFIX+'9055550102?', 'Yes.'],
 ['refusal','Wiring, '+QUESTION_PREFIX+'9055550102?', 'No, thanks.'],
 ['correction','Wiring, '+QUESTION_PREFIX+'9055550102?', 'Yep. You can. But a different number.'],
 ['overlap','Wiring, '+QUESTION_PREFIX+'9055550102?', 'Yes.'],
]) test(reason+' never authorizes either text',async()=>{
 const f=fixture({fragment:question,answer,waitMs:3});
 if(reason==='overlap')f.message.artifact.messages[2].time=f.message.artifact.messages[1].endTime-10;
 assert.equal((await send(f.options)).complete,false);
 assert.equal(f.captured.length,0);assert.equal(f.posts.length,0);
});
