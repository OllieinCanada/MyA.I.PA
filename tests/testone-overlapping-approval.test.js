'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeTextConsent,QUESTIONS,TARGET,MODE}=require('../server/testoneTextConsent');
const {assessConfirmationHistory}=require('../server/callConfirmation');
const record=require('../server/testoneRequestRecord');
const {executeAutomaticCallNotifications:send}=require('../server/automaticCallNotifications');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
const a=message=>({role:'bot',message}),u=message=>({role:'user',message});
const rows=raw=>raw.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message??r.content??''}));
function sample(joiner='. '){return[{...a('The ceiling fan installation is in Fixture City'+joiner+QUESTIONS[0]),time:10,endTime:20},{...u('Yeah.'),time:30,endTime:32},{...u('Yes, please.'),time:31,endTime:35}];}
const proof=raw=>assessConfirmationHistory(normalizeTextConsent(rows(raw),'+15555550123',raw));
for(const [first,last]of [['Yeah.','Yes, please.'],['Yes.','Yes, you may.'],['Sure.','Please do.']])test(`overlapping affirmative refinement ${first} / ${last} preserves the latest single answer`,()=>{
 const raw=sample();raw[1].message=first;raw[2].message=last;const original=JSON.stringify(raw),input=rows(raw),before=JSON.stringify(input);
 const normalized=normalizeTextConsent(input,'+15555550123',raw);
 assert.equal(assessConfirmationHistory(normalized).allowed,true);assert.equal(normalized.length,input.length);assert.equal(normalized[1].role,'tool');assert.equal(normalized[2].content,last);
 assert.equal(JSON.stringify(raw),original);assert.equal(JSON.stringify(input),before);
});
const refused={
 'first refusal':r=>r[1].message='No.',
 'last refusal':r=>r[2].message='No.',
 'conditional approval':r=>r[2].message='Yes, but change the city.',
 'new detail':r=>r[2].message='The street is different.',
 'separate answers':r=>{r[2].time=33;r[2].endTime=35;},
 'touching non-overlapping answers':r=>r[2].time=32,
 'reversed answer order':r=>r[2].time=29,
 'answer before question completion':r=>r[0].endTime=31,
 'missing question time':r=>delete r[0].time,
 'missing question end':r=>delete r[0].endTime,
 'missing first end':r=>delete r[1].endTime,
 'invalid final interval':r=>r[2].endTime=r[2].time,
 'three affirmative versions':r=>r.push({...u('Absolutely.'),time:32,endTime:34}),
 'later withdrawal':r=>r.push({...u('Wait, no.'),time:40,endTime:45}),
 'unfinished permission question':r=>r[0].message='May I text the business these details and send',
 'subsequent assistant question':r=>r.splice(2,0,{...a('Should I change the city?'),time:30,endTime:31}),
};
for(const [name,change]of Object.entries(refused))test(`${name} cannot authorize a send`,()=>{const raw=sample();change(raw);assert.equal(proof(raw).allowed,false);});
test('parallel source disagreement and missing caller identity cannot authorize the refinement',()=>{
 for(const index of [0,1,2]){const raw=sample(),input=rows(raw);raw[index].message='Different words.';assert.equal(assessConfirmationHistory(normalizeTextConsent(input,'+15555550123',raw)).allowed,false);}
 const raw=sample();assert.equal(assessConfirmationHistory(normalizeTextConsent(rows(raw),'invalid',raw)).allowed,false);
});
async function prepared(joiner='. '){
 const db=createDispatchStub(),call={id:'synthetic-overlapping-approval',...TARGET,customer:{number:'+15555550123'}};
 const context={...TARGET,businessName:'Fixture Electric',from:'+15555550100',owner:'+15555550101',eligible:true,textPermissionMode:MODE,requestRecordMode:true,timingQuestionsMode:true,intakeRecoveryMode:true,pricingOptions:{includePartsExtra:true,includeAssessment:true}};
 const message={type:'tool-calls',timestamp:Date.now(),call,toolCallList:[{}],artifact:{messages:[a('How can we help?'),u('I need a ceiling fan installed.'),a('Can the team call you back on this number?'),u('Yes, you may.')]}};
 const options={prisma:db.db,authenticated:true,message,readContext:async()=>structuredClone(context),env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:'[57]',TWILIO_ACCOUNT_SID:'AC'+'0'.repeat(32),TWILIO_AUTH_TOKEN:'INERT'}};let revision=0;
 async function run(action,fields={}){const value=await record.execute({...options,toolCall:{id:'setup-'+revision,name:record.TOOL,parameters:{action,expectedRevision:revision,fields}}});assert.equal(value.ok,true,JSON.stringify(value));revision=value.revision;return value;}
 await run('update',{name:'Synthetic Caller',requestType:'installation',jobDetails:'Install a ceiling fan fixture',streetAddress:'1 Test Street',city:'Fixture City',pricingDiscussed:false});
 message.artifact.messages.push(a(record.TIMING_QUESTIONS.preferredStartDate),u('Next week.'));await run('update',{preferredStartDate:'Next week'});
 message.artifact.messages.push(a(record.TIMING_QUESTIONS.bestCallbackTime),u('After six in the evening.'));await run('update',{bestCallbackTime:'After six in the evening'});await run('prepare');
 const t=Date.now();message.timestamp=t;const permission=sample(joiner).map(r=>({...r,time:r.time+t-50,endTime:r.endTime+t-50}));message.artifact.messages.push(...permission);
 let posts=0,captures=0;
 return{db,message,permission,options:{...options,permissionHistory:{wait:async()=>({reconciled:false})},toolCall:{id:'send-overlap',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false,captureRequest:async({assertFresh})=>{await assertFresh();captures++;return{state:'saved',requestSaved:true,leadSaved:true}},fetchImpl:async()=>({ok:true,status:201,json:async()=>({sid:'SM'+String(++posts).padStart(32,'0'),status:'queued'})})},effects:()=>({posts,captures})};
}
test('the prepared one-question intake sends exactly one text per role after an overlapping refinement',async()=>{
 const f=await prepared();const result=await send(f.options);assert.equal(result.complete,true,JSON.stringify(result));assert.deepEqual(f.effects(),{posts:2,captures:1});
 assert.equal((await send({...f.options,toolCall:{...f.options.toolCall,id:'duplicate-send'}})).complete,true);assert.equal(f.effects().posts,2);
});
for(const kind of ['first refusal','last refusal','separate answers','answer before question completion'])test(`sender performs no request save or provider call for ${kind}`,async()=>{
 const f=await prepared();refused[kind](f.permission);const before=JSON.stringify([...f.db.rows]);const result=await send(f.options);
 assert.equal(result.complete,false);assert.equal(result.actionAttempted,false);assert.deepEqual(f.effects(),{posts:0,captures:0});assert.equal(JSON.stringify([...f.db.rows]),before);
});

test('a spoken recap joined by an ASR comma keeps its complete permission question',()=>{const raw=sample(', ');raw.splice(1,1);raw[1].message='Yes.';assert.equal(proof(raw).allowed,true);});
for(const ending of ['.',''])test(`complete words with terminal ${ending||'no punctuation'} still recognize one overlapping approval`,()=>{const raw=sample(', ');raw[0].message=raw[0].message.slice(0,-1)+ending;assert.equal(proof(raw).allowed,true);});
test('the comma-joined recap and overlapping affirmative refinement also submit exactly two texts',async()=>{const f=await prepared(', ');const x=await send(f.options);assert.equal(x.complete,true,JSON.stringify(x));assert.deepEqual(f.effects(),{posts:2,captures:1});});

test('a missing revision during inspection receives revision-specific recovery without changing data',async()=>{const f=await prepared();const before=JSON.stringify([...f.db.rows]);const x=await record.execute({...f.options,toolCall:{id:'inspect-without-revision',name:record.TOOL,parameters:{action:'inspect'}}});assert.equal(x.ok,false);assert.equal(x.errorCode,'notification_record_arguments_invalid');assert.match(x.instruction,/including inspect.*expectedRevision/);assert.equal(JSON.stringify([...f.db.rows]),before);assert.deepEqual(f.effects(),{posts:0,captures:0});});
