'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDispatchStub } = require('../scripts/stub-notification-dispatch');
const { executeAutomaticCallNotifications: execute, automaticSummaryToolDefinition } = require('../server/automaticCallNotifications');
const { ROUTE, SAFETY, PERMISSION, MARKER, NO_RATE, prepareSundayModel, enabledSnapshot } = require('../server/sundayReceptionist');

const name = 'send_call_summaries_auto_2159_7d7c4574_v1';
const pricing = {includeVisitFee:false,includeHourlyRate:false,includeAssessment:false,includePartsExtra:false,installationFreeEstimate:true};
function candidate(choices=pricing) {
  const gate = {...ROUTE,assistantSnapshot:{model:{
    provider:'openai',model:'gpt-4o',tools:[automaticSummaryToolDefinition(name)],
    messages:[{role:'system',content:['## Business context','- Business name: Sunday electrical services',
      '- Business type: Electrical','- Service area: Niagara Falls','- Services: Panel upgrades',
      '- Property types served: Residential','- Offers service calls or repairs: yes',
      "## Pricing: owner's individual choices", 'MYAIPA_PRICING_CHOICES: '+JSON.stringify(choices),
      require('../src/features/signup/pricingPolicy').individualPricingPolicy(choices).pricingScript,
      '## Old override','Recite the digits.'].join('\n')}],
  }}};
  const model = prepareSundayModel(gate,choices);
  return {gate,model};
}

test('Sunday only, opt-in snapshot, no edits to an existing model or inherited digit instructions',()=>{
  const {gate,model}=candidate();
  assert.equal(enabledSnapshot(gate),false);
  assert.equal(enabledSnapshot({...gate,assistantSnapshot:{model}}),true);
  for(const change of [{businessId:57},{phoneNumberId:'other'},{assistantId:'other'}]){
    assert.throws(()=>prepareSundayModel({...gate,...change},pricing));
    assert.equal(enabledSnapshot({...gate,...change,assistantSnapshot:{model}}),false);
  }
  assert.throws(()=>prepareSundayModel(gate,{...pricing,includeHourlyRate:true}));
  assert.throws(()=>candidate({...pricing,includeHourlyRate:true,repairHourlyRate:'0'}));
  const prompt=model.messages[0].content;
  for(const literal of [MARKER,SAFETY,PERMISSION,NO_RATE,'steel and fan','without asking again','first missing detail','offer a free quote']){
    assert.ok(prompt.includes(literal),literal);
  }
  assert.doesNotMatch(prompt,/Recite the digits|\d+ dollars|full caller number/);
  assert.equal(model.tools[0].messages[0].content,'');
  assert.equal(model.tools[0].function.parameters.properties.rawPhoneNumber,undefined);
  assert.ok(gate.assistantSnapshot.model.tools[0].function.parameters.properties.rawPhoneNumber);
});
test('only verified repair rates can be spoken',()=>{
  const paid={...pricing,includeVisitFee:true,repairVisitFee:'85',repairHourlyRate:'999'};
  const {gate,model}=candidate(paid);
  assert.throws(()=>prepareSundayModel(gate,{...paid,repairVisitFee:'555'}));
  const text=model.messages[0].content;
  assert.match(text,/Minimum service visit: 85 dollars/);
  assert.ok(!text.includes(NO_RATE)&&!text.includes('999'));
});

const summary='Ceiling fan repair on Birch Street in Hamilton next week, callback after five. ';
const callback='Is this the best callback number?';
function fixture(reply='Yes.',question=PERMISSION) {
  const gate=createDispatchStub(),posts=[];
  const context={...ROUTE,businessName:'Sunday Electrical Services',eligible:true,from:'+19055550100',owner:'+19055550101',
    automaticSignupEnrolled:true,automaticSignupToolName:name,sundayCallerId:true,pricingOptions:{includeAssessment:false,includePartsExtra:false}};
  const now=Date.now();
  const turns=[
    'How can we help?', 'Steel and fan repair.', 'Did you mean a ceiling fan?', 'Yes.',
    SAFETY,'No.',NO_RATE+' May I have your name?', 'Alex.',callback,'Yes. It is.',
    'What is the address?', '12 Birch Street in Hamilton. Next week. Call back after five.',
    summary+PERMISSION,"What's the pricing?", NO_RATE+' '+question, reply,
  ];
  const rows=turns.map((message,i)=>({message,role:i%2?'user':'bot',time:now-20000+i*1000,endTime:now-19500+i*1000}));
  const options={
    authenticated:true,prisma:gate.db,readContext:async()=>structuredClone(context),suppressionChecker:async()=>false,
    env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[]',
      TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'},
    message:{timestamp:now,toolCallList:[{}],call:{id:'offline-sunday-406',type:'inboundPhoneCall',assistantId:ROUTE.assistantId,
      phoneNumberId:ROUTE.phoneNumberId,customer:{number:'+19055550102'}},artifact:{messages:rows}},
    toolCall:{id:'tool1',name,parameters:{businessName:'ignored',requestType:'repair',jobDetails:'Ceiling fan repair',
      name:'Alex',streetAddress:'12 Birch Street',city:'Hamilton',preferredStartDate:'Next week',bestCallbackTime:'After five',
      workDetailsConfirmed:true,safetyConcern:'none',pricingDiscussed:false,rawPhoneNumber:'+19055550199'}},
    fetchImpl:async(url,request)=>{
      posts.push(Object.fromEntries(new URLSearchParams(request.body)));
      return {ok:true,status:201,json:async()=>({sid:'SM'+String(posts.length).padStart(32,'0'),status:'queued'})};
    }
  };
  return {options,context,rows,posts,gate,run:()=>execute(options)};
}
for(const reply of ['Yes.','Yeah, please.','You sure can.','Yes, that would be great!','Sure.','Go ahead.','Yep.','Absolutely.']){
  test('406 fresh two-text permission after price follow-up / '+reply,async()=>{
    const f=fixture(reply);
    const result=await f.run();
    assert.equal(result.complete,true,JSON.stringify(result));
    assert.equal(result.deliveryProven,false);
    f.options.toolCall.id='tool2';
    await f.run();
    assert.deepEqual(f.posts.map(p=>p.To),[f.context.owner,f.options.message.call.customer.number]);
    assert.ok(f.posts.every(p=>!p.Body.includes('50199')));
  });
}
async function denied(f){
  const result=await f.run();
  assert.equal(result.complete,false);
  assert.equal(result.actionAttempted,false);
  assert.equal(f.gate.rows.size,0);
  assert.equal(f.posts.length,0);
}
for(const reply of ['No.','Yes?','Yes, but wait','Yes, only me','Maybe','Stop','Yes, actually change the address','Yes, I have','That is correct.','No texts','Yes, it is.','Yes. There are sparks.']){
  test('no submission on '+reply,()=>denied(fixture(reply)));
}
for(const question of ['Would you like to continue?',callback,'Is that correct?', 'Should I send this request to the team now?',
  'May I text the team?', 'May I text you?',PERMISSION.slice(0,-8),PERMISSION+' Ready?', 'Is that right? '+PERMISSION,
  'May I text the team and send your confirmation to 9 0 5 5 5 0 1 0 2?']){
  test('not permission / '+question,()=>denied(fixture('Yes.',question)));
}
for(const [label,mutate] of Object.entries({
  'safety mixed':f=>f.rows[5].message='Yes, no danger.',
  'safety unclear':f=>f.rows[5].message='I guess so',
  'danger overrides denial':f=>f.rows[5].message='No, there are sparks.',
  'new danger':f=>f.rows[11].message='Water around the breaker.',
  'unanswered safety':f=>f.rows.splice(4,2),
  'no caller ID':f=>delete f.options.message.call.customer,
  'wrong transport':f=>f.options.message.call.type='outboundPhoneCall',
  'unconfirmed callback':f=>f.rows[9].message='No, call a different number.',
  'callback is not a time':f=>f.options.toolCall.parameters.bestCallbackTime='Yes. It is.',
  'ambiguous work':f=>f.options.toolCall.parameters.jobDetails='Steel and fan repair',
  'line changed':f=>f.options.message.call.phoneNumberId='other',
  'unmarked snapshot':f=>delete f.context.sundayCallerId,
  'wrong business':f=>f.context.businessId=7,
  'early yes':f=>f.rows.at(-1).time=f.rows.at(-2).endTime-1,
  'missing timing':f=>delete f.rows.at(-2).endTime,
  'later correction':f=>f.rows.push({role:'user',message:'Actually, Birch Road.'}),
  'earlier refusal':f=>f.rows[13].message='No, please do not text.',
  'refusal during recap':f=>f.rows[13].message='Stop. No.',
  'stale conversation':f=>f.options.message.timestamp-=80000,
  'price answer alone':f=>f.rows.splice(-2),
  'untrusted webhook':f=>f.options.authenticated=false,
  'tool name drift':f=>f.options.toolCall.name='send_call_summaries_auto_0100_deadbeef_v2',
})){
  test('fail closed / '+label,async()=>{const f=fixture();mutate(f);await denied(f);});
}
test('simultaneous duplicate invocations never queue a second customer or owner message',async()=>{
  const f=fixture();
  await Promise.all([f.run(),execute({...f.options,toolCall:{...f.options.toolCall,id:'tool2'}})]);
  assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.options.message.call.customer.number].sort());
});

test('offline assistant patch preserves Sunday endCall, rejects additional stored tools and disables draft output',()=>{
  const {gate}=candidate();
  const {prepareSundayPatch,END_CALL_ID}=require('../server/sundayReceptionist');
  const source=gate.assistantSnapshot.model;
  source.toolIds=[END_CALL_ID];
  const patch=prepareSundayPatch(gate,pricing);
  assert.equal(patch.modelOutputInMessagesEnabled,false);
  assert.deepEqual(patch.model.toolIds,[END_CALL_ID]);
  assert.equal(patch.model.tools.length,1);
  source.toolIds=[END_CALL_ID,'other'];
  assert.throws(()=>prepareSundayPatch(gate,pricing));
});
test('406 original timeline never authorizes texts; revised synthetic example reaches only the fake sender',async()=>{
  const {example,replay406,candidate}=require('../scripts/replay-sunday');
  assert.equal(replay406().original.length,2);
  assert.equal(enabledSnapshot({...ROUTE,assistantSnapshot:{model:candidate()}}),true);
  const f=fixture();
  const start=f.options.message.timestamp-42000;
  f.options.message.artifact.messages=example().map(t=>({...t,time:start+t.time,endTime:start+t.endTime}));
  assert.equal((await f.run()).complete,true);
  assert.deepEqual(f.posts.map(p=>p.To),[f.context.owner,f.options.message.call.customer.number]);
});
for (const answer of ['Yes, you may.', 'Yes please do!', 'Yes, send them.', 'Yep. You can.']) {
  test('natural explicit approval / '+answer,async()=>{
    const f=fixture(answer);
    f.rows[5].message="No, there isn't.";
    assert.equal((await f.run()).complete,true);
  });
}
for (const [label,mutate] of Object.entries({
  'earlier opt out':f=>f.rows[11].message="I don't want any texts.",
  'out of order callback':f=>f.rows[9].endTime=f.options.message.timestamp,
  'old yes in new webhook':f=>f.rows.forEach(r=>{r.time-=70000;r.endTime-=70000;}),
  'unfinished yes':f=>f.rows.at(-1).endTime=f.options.message.timestamp+1,
  'future question':f=>f.rows.at(-2).time=f.options.message.timestamp+1,
  'negative clock':f=>f.rows[4].time=-1,
  'refusal during partial question':f=>{f.rows[12].message='May I text the team';f.rows[13].message='No.';},
  'partial permission then re-ask':f=>f.rows[13].message='Only the team.',
  'immediate danger':f=>f.rows[11].message='I am in danger.',
  'withdrawal after approval':f=>f.rows.push({role:'user',message:'Wait. Don’t text me.'}),
  'approval followed by a price question':f=>f.rows.push({role:'user',message:'How much is this?'}),
  'safety answer interrupted':f=>f.rows[5].time=f.rows[4].endTime-5,
  'declared hazard in tool fields':f=>f.options.toolCall.parameters.safetyConcern='reported_hazard',
  'missing name':f=>delete f.options.toolCall.parameters.name,
})){
  test('Sunday strict evidence / '+label,async()=>{const f=fixture();mutate(f);await denied(f);});
}
test('suppression remains binding with fresh speech approval',async()=>{
  const f=fixture();
  f.options.suppressionChecker=async()=>true;
  assert.equal((await f.run()).complete,false);
  assert.equal(f.posts.length,0);
});

for(const mode of ['complete','changed recap','overlap','wrong call','withdrawn','unverified','missing completion']){
  test('404 late final clause on Sunday / '+mode,async()=>{
    const f=fixture();
    const history=require('../server/testonePermissionHistory').createPermissionHistory({combined:true,waitMs:10});
    f.options.signupHistory=history;
    const update=structuredClone(f.options.message);
    update.type='conversation-update';
    update.timestamp++;
    f.rows.at(-2).message=NO_RATE+' '+PERMISSION.split(' to this number')[0];
    f.rows.at(-2).endTime-=200;
    assert.equal(history.canWait({authenticated:true,message:f.options.message}),true);
    if(mode==='changed recap')update.artifact.messages.at(-2).message='Different work. '+PERMISSION;
    if(mode==='overlap')update.artifact.messages.at(-2).endTime=update.artifact.messages.at(-1).time+1;
    if(mode==='wrong call')update.call.id='other-call';
    if(mode!=='missing completion')history.observe({authenticated:mode!=='unverified',message:update});
    if(mode==='withdrawn')history.observe({authenticated:true,message:{...update,timestamp:update.timestamp+1,
      type:'transcript',artifact:undefined,role:'user',transcriptType:'final',transcript:'Wait, no texts.'}});
    if(mode!=='complete')return denied(f);
    assert.equal((await f.run()).complete,true);
    assert.equal(f.posts.length,2);
  });
}

function observedSplit(){
  const f=fixture();
  f.options.signupHistory=require('../server/testonePermissionHistory').createPermissionHistory({combined:true,waitMs:10});
  const transcript=require('../scripts/replay-sunday-office').messages(f.options.message.timestamp);
  f.rows.splice(0,f.rows.length,...transcript);
  Object.assign(f.options.toolCall.parameters,{streetAddress:'12 Birch Avenue',bestCallbackTime:'6 PM'});
  f.observe=(edit=()=>{},authenticated=true)=>{
    const update=structuredClone(f.options.message);
    update.type='conversation-update';
    update.timestamp++;
    edit(update);
    return f.options.signupHistory.observe({authenticated,message:update});
  };
  return f;
}

test('split question, matching evidence and a new yes admit only one mock pair',async()=>{
  const f=observedSplit();
  const original=structuredClone(f.rows);
  f.observe();
  const result=await f.run();
  assert.equal(result.complete,true,JSON.stringify(result));
  assert.deepEqual(f.rows,original);
  f.options.toolCall.id='retry2';
  await f.run();
  assert.deepEqual(f.posts.map(p=>p.To),[f.context.owner,f.options.message.call.customer.number]);
});
for(const [label,edit] of Object.entries({
  'only early assent':r=>r.splice(-2),
  'no final response':r=>r.pop(),
  'mid-sentence no':r=>r[21].message='No.',
  'question about pricing':r=>r[21].message='How much?',
  'partial approval':r=>r[21].message='Only me.',
  'withdrawal':r=>r[23].message='No, no texts.',
  'mixed answer':r=>r[23].message='Yes, but wait.',
  'correction':r=>r[23].message='It is Birch Road.',
  'lost words':r=>r[20].message=r[20].message.replace('these details',''),
  'multiple questions in last clause':r=>r[22].message=r[22].message.replace('text to','text? to'),
  'changed target':r=>r[22].message=r[22].message.replace('calling from','giving me'),
  'danger':r=>r[21].message='I see sparks.',
  'overlapping final yes':r=>r[23].time=r[22].endTime-1,
  'no end time':r=>delete r[20].endTime,
  'out of order':r=>r[22].time=r[21].endTime-1,
  'long pause':r=>{r[20].endTime-=4000;r[21].time-=4000;r[21].endTime-=4000;},
  'extra intervening user':r=>r.splice(22,0,{...r[21],message:'Wait!'}),
  'extra intervening tool':r=>r.splice(22,0,{role:'tool',message:''}),
  'missing safety answer':r=>r.splice(3,1),
  'unconfirmed number':r=>{r[7].message='Maybe.';r[9].message='Not sure.';},
  'later change':r=>r.push({...r[23],message:'Cancel.'}),
  'model draft':r=>r[22].role='assistant'
})){
  test('split request refuses '+label,async()=>{
    const f=observedSplit();edit(f.rows);f.observe();await denied(f);
  });
}
for(const [label,edit] of Object.entries({
  'missing second event':()=>{},
  'unauthenticated event':f=>f.observe(undefined,false),
  'wrong call':f=>f.observe(u=>u.call.id='other'),
  'wrong line':f=>f.observe(u=>u.call.phoneNumberId='other'),
  'wrong customer':f=>f.observe(u=>u.call.customer.number='+19055550191'),
  'older event':f=>f.observe(u=>u.timestamp-=100),
  'earlier refusal overwritten by an acknowledgement':f=>{
    f.observe(u=>{u.timestamp--;u.artifact.messages[21].message='No.';});
    f.observe();
  },
  'changed recap':f=>f.observe(u=>u.artifact.messages[20].message='Other job. May I text the team these details'),
  'changed final time':f=>f.observe(u=>u.artifact.messages[23].time+=1),
  'terminal event':f=>{f.observe();f.observe(u=>{u.timestamp++;u.type='hang';});},
  'late refusal':f=>{f.observe();f.observe(u=>{u.timestamp++;u.artifact.messages.push({role:'user',message:'Cancel.'});});},
  'outbound':f=>{f.options.message.call.type='outboundPhoneCall';f.observe();},
  'not enrolled':f=>{delete f.context.sundayCallerId;f.observe();}
})){
  test('split evidence refuses '+label,async()=>{
    const f=observedSplit();edit(f);await denied(f);
  });
}

test('R4 single form order for every subset of details already volunteered',()=>{
  const {pendingQuestions}=require('../server/conversationV14');
  const fields=['name','callbackNumber','jobDetails','streetAddress','city','bestCallbackTime','preferredStartDate'];
  for(let mask=0;mask<128;mask++){
    const known=Object.fromEntries(fields.map((k,i)=>[k,Boolean(mask & (1<<i))]));
    assert.deepEqual(pendingQuestions(known).map(([k])=>k),fields.filter(k=>!known[k]));
  }
  assert.deepEqual(pendingQuestions({name:true},true).map(([k])=>k),['callbackNumber','message']);
  assert.equal(pendingQuestions({name:true,callbackNumber:'unknown'})[0][0],'callbackNumber');
  const prompt=candidate().model.messages[0].content;
  const positions=pendingQuestions().map(([,question])=>prompt.indexOf(question));
  assert.ok(positions.every((n,i)=>n>=0&&(!i||n>positions[i-1])));
});

test('Sunday candidate replaces stale instructions and keeps the trusted server events',()=>{
  const {prepareSundayPatch}=require('../server/sundayReceptionist');
  const {gate}=candidate();
  gate.assistantSnapshot.model.messages[0].content=require('./fixtures/sunday406.json').businessSections;
  gate.assistantSnapshot.serverMessages=['tool-calls','end-of-call-report'];
  const saved=structuredClone(gate);
  const patch=prepareSundayPatch(gate,pricing);
  assert.deepEqual(gate,saved);
  assert.deepEqual(patch.serverMessages,['tool-calls','end-of-call-report','conversation-update','transcript']);
  assert.equal(patch.modelOutputInMessagesEnabled,false);
  assert.equal(patch.model.model,'gpt-4o');
  const prompt=patch.model.messages[0].content;
  assert.equal(prompt.match(/^# [1-6]\./gm).length,6);
  assert.equal(PERMISSION,'May I text the team and send a confirmation text to this number?');
  assert.equal(prompt.split('# 6.')[0].split(PERMISSION).length,2);
  assert.doesNotMatch(prompt,/customer\.number|full caller number|private rehearsal|this was a test|is that right\?/i);
  assert.match(prompt,/Only if complete is true/);
  assert.equal(patch.model.tools[0].function.parameters.properties.callbackNumber,undefined);
  assert.equal(patch.model.tools[0].function.parameters.properties.rawPhoneNumber,undefined);
  assert.deepEqual(require('../src/features/signup/pricingPolicy').pricingSummaryOptionsFromAssistant(patch),
    {includeAssessment:false,includePartsExtra:false});
});

for(const reply of ['Yep. You can.','Yup!','Sure thing.','Yes, of course.','Certainly!','Of course.','Go ahead.']){
  test('R4 complete ordered intake routes just one mock pair for '+reply,async()=>{
    const f=fixture();
    const {render,fromSnapshot}=require('../server/conversationV14');
    const {timed}=require('../scripts/check-v14');
    const profile=fromSnapshot(require('./fixtures/sunday406.json').businessSections);
    const generated=render(profile,{submissionTool:name});
    const turns=generated.examples[0].slice(0,-2);
    assert.equal(turns.at(-1)[0],'Caller');
    turns.at(-1)[1]=reply;
    const start=f.options.message.timestamp-50000;
    f.options.message.artifact.messages=timed(turns).map(r=>({...r,time:r.time+start,endTime:r.endTime+start}));
    Object.assign(f.options.toolCall.parameters,{callbackNumber:'+19055550198',city:'Riverbend',
      preferredStartDate:'Sometime next week',bestCallbackTime:'Six PM'});
    const result=await f.run();
    assert.equal(result.complete,true);
    assert.equal(result.deliveryProven,false);
    f.options.toolCall.id='duplicate';
    await f.run();
    assert.deepEqual(f.posts.map(x=>x.To),[f.context.owner,f.options.message.call.customer.number]);
    assert.ok(f.posts.every(p=>!p.Body.includes('50199')&&!p.Body.includes('50198')));
  });
}

for(const [label,edit] of Object.entries({
  'partial permission': f=>f.rows[13].message='Please only text the team.',
  'polite refusal': f=>f.rows[13].message='I would rather not.',
  'refusal in earlier transcript': f=>f.rows[13].metadata={llmConsumedTranscript:'No, thank you.'},
  'alternate number': f=>f.rows[11].message='Use a different mobile number.',
  'missing work start': f=>delete f.options.toolCall.parameters.preferredStartDate,
  'missing callback time': f=>delete f.options.toolCall.parameters.bestCallbackTime,
  'incomplete recap': f=>f.options.toolCall.parameters.workDetailsConfirmed=false,
  'blocked caller ID': f=>f.options.message.call.customer.number='anonymous',
  'uncertain request': f=>f.rows.at(-1).message='Sure thing?',
  'changed text recipient': f=>f.rows.at(-2).message=PERMISSION.replace('this number','another number'),
  'permission only for business': f=>f.rows.at(-2).message='May I text the team?',
  'second question': f=>f.rows.at(-2).message='Is that right? '+PERMISSION
})){
  test('R4 no dispatch on '+label,async()=>{const f=fixture('Sure thing.');edit(f);await denied(f);});
}

for(const kind of ['transcript','conversation-update','hang']){
  test('a newer authenticated '+kind+' cancels a previously complete pair before dispatch',async()=>{
    const f=fixture('Yep. You can.');
    const history=require('../server/testonePermissionHistory').createPermissionHistory({combined:true});
    f.options.signupHistory=history;
    const event=structuredClone(f.options.message);
    event.type=kind;
    event.timestamp++;
    if(kind==='transcript'){
      delete event.artifact;
      Object.assign(event,{role:'user',transcriptType:'final',transcript:'No texts.'});
    }else if(kind==='conversation-update'){
      event.artifact.messages.push({role:'user',message:'No texts.',time:event.timestamp,endTime:event.timestamp+1});
    }
    let reads=0;
    f.options.readContext=async()=>{
      if(++reads===2)assert.equal(history.observe({authenticated:true,message:event}),true);
      return structuredClone(f.context);
    };
    await denied(f);
    assert.ok(reads>=2);
  });
}

// Redacted #411 turn order. Synthetic caller, address, time base and transport.
function monday411({question=PERMISSION, reply='Yes.', timing='After five.', callbackTime=timing, original=false}={}) {
  const {MONDAY, CALLBACK_TIME}=require('../server/automaticCallbackConfirmation');
  const f=fixture();
  const tool='send_call_summaries_auto_0594_113a7343_v1';
  Object.assign(f.context, MONDAY, {sundayCallerId:false,businessName:'Monday Electrical',automaticSignupToolName:tool});
  Object.assign(f.options.message.call, {id:'offline-monday-411',assistantId:MONDAY.assistantId,phoneNumberId:MONDAY.phoneNumberId});
  f.options.toolCall.name=tool;
  Object.assign(f.options.toolCall.parameters,{jobDetails:'Fan repair',preferredStartDate:'Sometime next week',bestCallbackTime:callbackTime || 'Sometime next week'});
  const turns=[
    'How can we help?', 'Yeah. I need to do a fan repair.',
    original?'Got it. Before we proceed, is there an electrical safety concern right now?':SAFETY,'No.',
    'The visit fee is $85. Would you like to continue?','Sure.',
    'May I have your name?', 'Alex.',original?"Is the number you're calling from the best callback number?":callback,'Yes. It is.',
    'What is the address?', '12 Birch Street.', 'Which city?', 'Hamilton.',
    'When would you ideally like the work to begin?', 'Sometime next week.',
    ...(timing?[CALLBACK_TIME,timing]:[]),
    (original?'I have collected all the information we need. ':`Fan repair in Hamilton next week. Callback ${timing || 'next week'}. `)+'Is there anything else you’d like to add?', 'No.',
    question,reply,
  ];
  const start=f.options.message.timestamp-30000;
  f.rows.splice(0,f.rows.length,...turns.map((message,i)=>({message,role:i%2?'user':'bot',time:start+i*1000,endTime:start+500+i*1000})));
  return f;
}
test('Monday #411 incomplete live question cannot authorize either SMS, even with a clear yes',async()=>{
  const f=monday411({original:true,timing:null,question:'To recap, fan repair in Hamilton sometime next week. May I text the team and send your'});
  // Relative to the #411 tool request, with the shorter live permission
  // frame, not the later complete post-call transcription.
  const offsets=[[-108567,-99257],[-98467,-96707],[-93457,-89937],[-88897,-88577],[-85877,-71227],[-70307,-69907],[-67497,-65497],[-64147,-63667],[-61467,-57717],[-56937,-56137],[-53867,-50707],[-49747,-47827],[-45627,-43067],[-41597,-40077],[-36097,-32827],[-31967,-30927],[-29077,-22237],[-21097,-20457],[-17757,-6217],[-1637,-1237]];
  f.rows.forEach((row,i)=>{
    row.time=f.options.message.timestamp+offsets[i][0];
    row.endTime=f.options.message.timestamp+offsets[i][1];
  });
  const result=await f.run();
  assert.equal(result.actionAttempted,false);
  assert.equal(result.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');
  assert.ok(result.receptionistGuidance.includes(PERMISSION));
  assert.equal(f.posts.length,0);
});
test('Monday #411 separate callback answer and fresh permission use only trusted destinations once',async()=>{
  for (const timing of ['After five.', 'Anytime.', 'Sometime next week.', 'No preference.']) {
    const f=monday411({timing,reply:'Yep.'});
    const result=await f.run();
    assert.equal(f.posts.length,2,JSON.stringify(result));
    assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.options.message.call.customer.number].sort());
    await f.run();
    assert.equal(f.posts.length,2);
  }
});
test('Monday #411 missing or invented callback times need clarification before dispatch',async()=>{
  for(const params of [{timing:null},{timing:'After five.',callbackTime:'Sometime next week'},{timing:'Sure.'}]) {
    const f=monday411(params), result=await f.run();
    assert.deepEqual(result.missingFields,['bestCallbackTime']);
    assert.equal(f.posts.length,0);
  }
});
test('Monday #411 authorization remains bound to the route, safety and completed speech',async()=>{
  for(const mutate of [
    f=>f.rows.at(-1).message='No.',
    f=>f.rows.at(-1).message='Yes, but only me.',
    f=>f.rows.at(-2).message='May I text the team and send a confirmation',
    f=>f.rows.at(-1).time=f.rows.at(-2).endTime-1,
    f=>f.rows.at(-1).metadata={llmConsumedTranscript:'No.'},
    f=>f.rows[17].time=f.rows[16].endTime-1,
    f=>f.rows[17].message='Do not call me.',
    f=>f.options.toolCall.name=name,
    f=>f.rows[3].message='The panel is smoking.',
    f=>f.rows[9].message='No.',
    f=>f.context.businessId++,
    f=>f.context.automaticSignupEnrolled=false,
    f=>f.options.message.call.phoneNumberId=f.context.phoneNumberId='unrelated',
    f=>f.options.message.call.customer.number='withheld',
  ]) {
    const f=monday411();mutate(f);await f.run();assert.equal(f.posts.length,0,String(mutate));
  }
});
test('Monday #411 original safety and number wording supports one fresh, complete clarification',async()=>{
  for (const reply of ['Yes.', 'No texts.']) {
    const f=monday411({original:true,question:'May I text the team and send your',reply});
    const before=await f.run();
    assert.equal(before.actionAttempted,false);
    assert.equal(f.posts.length,0);
    const at=f.options.message.timestamp;
    f.rows.push({role:'bot',message:PERMISSION,time:at-1800,endTime:at-900},
      {role:'user',message:'Yes.',time:at-700,endTime:at-300});
    f.options.toolCall.id='tool2';
    await f.run();
    assert.equal(f.posts.length,reply==='Yes.'?2:0);
  }
});
test('Monday #411 a volunteered callback preference supersedes an earlier answer',async()=>{
  for (const value of ['After five', 'Tomorrow morning']) {
    const f=monday411({callbackTime:value});
    f.rows.at(-3).message='Actually, call me back tomorrow morning.';
    await f.run();
    assert.equal(f.posts.length,value==='Tomorrow morning'?2:0);
  }
});

// Redacted speech, with millisecond offsets relative to the #412 invocation.
// No real caller, address, webhook, provider or customer records.
function monday412() {
  const f=monday411();
  const now=f.options.message.timestamp;
  f.options.message.call.id='offline-monday-412';
  const turns=[
    ["bot",-132128,-122838,"Thanks for calling Monday Electrical. This call will be recorded for service quality and accurate follow-up. We handle residential electrical work. How can we help you today?"],
    ["user",-122188,-120428,"Yeah. I need a ceiling fan repair."],
    ["bot",-118178,-115698,"Is there an electrical safety concern right now?"],
    ["user",-115018,-114618,"No."],
    ["bot",-111628,-106178,"Thank you for letting me know about the ceiling fan repair. Is there an electrical safety concern right now?"],
    ["user",-105378,-104978,"No."],
    ["bot",-101958,-89318,"The minimum service visit is 100 dollars and labor is 75 dollars per hour. The technician will assess the work and confirm the final price before starting. Parts are extra, Would you like to continue?"],
    ["user",-88238,-87918,"Sir,"],
    ["bot",-82258,-79058,"Would you like to continue with the ceiling fan repair request?"],
    ["user",-77848,-77368,"Yes."],
    ["bot",-76038,-73958,"Great. May I have your name, please?"],
    ["user",-72748,-72268,"Alex."],
    ["bot",-69888,-66848,"Thank you, Alex. Is this the best callback number for you?"],
    ["user",-66168,-65768,"Yep."],
    ["bot",-62588,-59578,"Thank you, Alex. Is this the best callback number for you?"],
    ["user",-58928,-58448,"Yes."],
    ["bot",-56658,-53018,"Could you please provide the street as where the ceiling fan repair is needed?"],
    ["user",-51938,-50018,"12 Birch Street."],
    ["bot",-47968,-44768,"Thank you. Could you also provide the city for the repair location?"],
    ["user",-42588,-41868,"Grimsby."],
    ["bot",-39908,-36468,"When would you ideally like the ceiling fan repair work to begin?"],
    ["user",-34638,-33598,"Next week."],
    ["bot",-31138,-28178,"Thank you. When is the best time for our team to call you back?"],
    ["user",-26068,-25348,"6 PM."],
    ["bot",-23638,-12388,"To recap, you need a ceiling fan repair at 12 Birch Street Grimsby. Starting next week, the best time for our team to call you back is at 6 PM. Is there anything else you'd like to add?"],
    ["user",-10698,-10058,"Uh, Nope.","Uh, no."],
    ["bot",-6238,-3308,"May I text the team and send a confirmation text to this number?"],
    ["user",-2418,-1458,"Boy, sure. Yeah."],
  ];
  f.rows.splice(0,f.rows.length,...turns.map(([role,start,end,message,consumed])=>({
    role,message,time:now+start,endTime:now+end,
    ...(consumed?{metadata:{llmConsumedTranscript:consumed}}:{}),
  })));
  Object.assign(f.options.toolCall.parameters,{jobDetails:'Ceiling fan repair',city:'Grimsby',
    preferredStartDate:'Next week',bestCallbackTime:'6 PM',pricingDiscussed:true});
  return f;
}

test('Monday #412 original speech and first answers alone both authorize one mock pair',async()=>{
  for(const omitRepeats of [false,true]){
    const f=monday412();
    if(omitRepeats){ f.rows.splice(14,2); f.rows.splice(4,2); }
    const original=structuredClone(f.rows);
    const result=await f.run();
    assert.equal(f.posts.length,2,JSON.stringify(result));
    assert.deepEqual(f.rows,original);
    assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.options.message.call.customer.number].sort());
    const owner=f.posts.find(p=>p.To===f.context.owner);
    assert.match(owner.Body,/6 PM/i);
    assert.match(owner.Body,/Next week/i);
    await f.run();
    assert.equal(f.posts.length,2);
  }
});

test('Monday ordinary variations preserve the two recipients and separate timing',async()=>{
  for(const [number,answer,time,permission,reply] of [
    ['Is this a good number to reach you?', 'That works.', '6 p.m.', 'Can I text our team and send you a confirmation text at this number?', 'Sure, yeah.'],
    ['Can our team call you back on this number?', 'It is.', '6:00 PM', PERMISSION, 'Yes, absolutely.'],
    ['Is this still the best callback number?', 'Yep, it is.', '6PM', 'May I send the team a text and text you a confirmation to this number?', 'Of course, go ahead.'],
  ]) {
    const f=monday412();
    f.rows.splice(14,2);
    f.rows[12].message=number;
    f.rows[13].message=answer;
    f.rows.at(-5).message=time;
    f.rows.at(-2).message=permission;
    f.rows.at(-1).message=reply;
    const result=await f.run();
    assert.equal(f.posts.length,2,JSON.stringify({number,result}));
  }
});

test('Monday #412 incomplete, qualified, stale or conflicting assent never authorizes SMS',async()=>{
  for(const reply of ['Boy.', 'Boy, sure?', 'Sure, yeah, but wait.', 'Sure, not the team.', 'No thanks.',
    'Maybe.', 'Uh, nope.', 'Yep, tomorrow.', 'Sure, if it is free.', 'Only me.', 'Yes, I...', 'Sure, yeah?','']) {
    const f=monday412();
    f.rows.at(-1).message=reply;
    const result=await f.run();
    assert.equal(result.actionAttempted,false,reply);
    assert.equal(f.posts.length,0,reply);
  }
  for(const question of ['Can I text you?', 'May I text the team?', 'May I text the team and send your',
    'May I text the team and send a confirmation text to another number?', 'Is this right? '+PERMISSION,
    'Do you agree to marketing messages? '+PERMISSION, 'Should I submit this now?', 'Is this the best callback number for you?']) {
    const f=monday412();
    f.rows.at(-2).message=question;
    await f.run();
    assert.equal(f.posts.length,0,question);
  }
  for(const mutate of [
    f=>f.rows.at(-1).metadata={llmConsumedTranscript:'No, thank you.'},
    f=>f.rows.at(-1).time=f.rows.at(-2).endTime-10,
    f=>f.rows.at(-1).endTime=f.options.message.timestamp+1,
    f=>f.rows[3].message='No, but the switch is sparking.',
    f=>f.rows[13].message='No, different number.',
    f=>f.rows[13].message='No texts.',
    f=>f.rows[23].message='No preference, except after 7.',
    f=>f.options.toolCall.parameters.bestCallbackTime='Next week',
    f=>f.options.toolCall.parameters.bestCallbackTime='6 AM',
    f=>f.options.toolCall.parameters.workDetailsConfirmed=false,
    f=>f.options.authenticated=false,
  ]){
    const f=monday412();mutate(f);await f.run();assert.equal(f.posts.length,0,String(mutate));
  }
});

test('Monday #412 incomplete callback evidence prompts only for that field, never reuses assent',async()=>{
  const f=monday412();
  f.rows.splice(12,4);
  const result=await f.run();
  assert.equal(f.posts.length,0);
  assert.match(result.receptionistGuidance,/best callback number/i);
  assert.doesNotMatch(result.receptionistGuidance,/May I text/i);
});

test('Monday never treats earlier redacted intake and unrelated approvals as permission for both texts',()=>{
  const {confirmationMessages}=require('../server/automaticCallNotifications');
  const {sundayDecision}=require('../server/sundayReceptionist');
  const cases=Object.entries(require('./fixtures/sunday-archive.json')).map(([id,rows])=>
    [id,rows.map(([role,start,end,message])=>({role,message,time:1000*start,endTime:end==null?undefined:1000*end}))]);
  for(const [id,turns] of [['406',require('./fixtures/sunday406.json').turns],['v12',require('./fixtures/sunday-v12-call.json')]]){
    cases.push([id,turns.map(([role,time,endTime,message])=>({role,time,endTime,message}))]);
  }
  cases.push(['408',require('./fixtures/sunday408.json')]);
  let count=0;
  for(const [id,rows] of cases) for(const [i,row] of rows.entries()){
    if(row.role!=='user') continue;
    const message={call:{type:'inboundPhoneCall',customer:{number:'+19055550102'}},
      timestamp:row.endTime,artifact:{messages:rows.slice(0,i+1)}};
    const result=sundayDecision(confirmationMessages(message),message,{monday:true});
    assert.equal(result.proof.allowed,false,id+' turn '+i);
    count++;
  }
  assert.ok(count>=327);
});

test('Monday #412 allows one clarification after ambiguity and never retries refusal',async()=>{
  for(const [answers,expected] of [
    [['Pardon?','Sure, yeah.'],2],
    [['No thanks.','Yes.'],0],
    [['Could you repeat that?', 'Maybe.', 'Yes.'],0],
  ]){
    const f=monday412();
    f.rows.splice(-2);
    for(const [i,answer] of answers.entries()){
      const at=f.options.message.timestamp-9600+3100*i;
      f.rows.push({role:'bot',message:PERMISSION,time:at,endTime:at+1800},
        {role:'user',message:answer,time:at+2050,endTime:at+2700});
      f.options.toolCall.id='retry-'+i;
      const result=await f.run();
      if(i===0){
        assert.equal(f.posts.length,0);
        assert.equal(result.needsClarification,answer!=='No thanks.');
      }
      if(i===1 && answer==='Maybe.') assert.equal(result.needsClarification,false);
    }
    assert.equal(f.posts.length,expected,answers.join(' '));
  }
});
