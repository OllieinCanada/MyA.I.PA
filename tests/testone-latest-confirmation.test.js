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

async function prepared(){const f=fixture();await f.run('update',fields);f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.preferredStartDate),u('Next week.'));await f.run('update',{preferredStartDate:'Next week'});f.message.artifact.messages.push(a(r.TIMING_QUESTIONS.bestCallbackTime),u('Around six PM.'));await f.run('update',{bestCallbackTime:'Around six PM'});assert.equal((await f.run('prepare')).prepared,true);return f;}
for(const double of [false,true])test(`actual call-D recap phrase with ${double?'two':'one'} explicit send approvals succeeds exactly once`,async()=>{
 const f=await prepared();f.message.artifact.messages.push(a('The work date and callback are preferences. Is that right?'),u('Yeah. That works.'),a(QUESTIONS[0]),u('Yes.'));if(double)f.message.artifact.messages.push(u('Yes.'));
 let posts=0,captures=0;const options={...f.options,toolCall:{id:'actual-case',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false,captureRequest:async()=>{captures++;return{state:'saved',requestSaved:true,leadSaved:true}},fetchImpl:async()=>({ok:true,status:201,json:async()=>({sid:'SM'+String(++posts).padStart(32,'0'),status:'queued'})})};const send=require('../server/automaticCallNotifications').executeAutomaticCallNotifications;
 assert.equal((await send(options)).complete,true);assert.equal(posts,2);assert.equal((await send({...options,toolCall:{...options.toolCall,id:'repeat'}})).complete,true);assert.equal(posts,2);
});
for(const bad of ['Yeah. That works, but change the address.','Yeah. That works tomorrow.','No.','Maybe.','Yeah. That works?','Go ahead.'])test(`recap control blocks ${bad}`,async()=>{const f=await prepared();f.message.artifact.messages.push(a('Your request is ready. Is that right?'),u(bad),a(QUESTIONS[0]),u('Yes.'));let effects=0;const x=await require('../server/automaticCallNotifications').executeAutomaticCallNotifications({...f.options,toolCall:{id:'bad-recap',name:'send_call_summaries_auto_6636_1f3e13e8_v1',parameters:{}},suppressionChecker:async()=>false,captureRequest:async()=>{effects++;throw Error('unexpected capture')},fetchImpl:async()=>{effects++;throw Error('unexpected send')}});assert.equal(x.complete,false);assert.equal(x.actionAttempted,false);assert.equal(x.needsRecapConfirmation,true);assert.equal(x.nextAction,'reconfirm_prepared_recap_then_text_permission');assert.equal(x.needsIntakeDetails,undefined);assert.match(x.message,/Asking text permission alone does not resolve/);assert.equal(effects,0);});
for(const turns of [[u('Yes.'),u('No.')],[u('No.'),u('Yes.')],[u('Yes.'),u('Yes, but call after seven.')],[u('Yes.'),u('Maybe.')],[u('Yes.'),u('Which number?')],[u('Yes.'),a('One moment.'),u('Yes.')],[u('Yes.'),u('No.'),u('Yes.')],[u('Yes.'),u('Yes.'),u('Yes.')]])test(`send control blocks ${turns.map(x=>x.message).join('/')}`,()=>assert.equal(proof([a(QUESTIONS[0]),...turns]).allowed,false));
for(const question of ['Is that right?','May I text the business these and send you a confirmation?','Should I send this request to the team now?'])test(`two yeses cannot supply missing explicit text permission: ${question}`,()=>assert.equal(proof([a(question),u('Yes.'),u('Yes.')]).allowed,false));
test('recap approval alone cannot authorize sending',()=>assert.equal(proof([a(QUESTIONS[0]),u('Yeah. That works.')]).allowed,false));
test('same-length projection preserves input and diagnostic indexes',()=>{const raw=[a(QUESTIONS[0]),u('Yes.'),u('Yes.')],rows=raw.map(v=>({role:v.role==='bot'?'assistant':v.role,content:v.message})),before=JSON.stringify(rows);const n=normalizeTextConsent(rows,'+19055550102',raw);assert.equal(n.length,3);assert.equal(n[1].role,'tool');assert.equal(n[2].role,'user');assert.equal(JSON.stringify(rows),before);assert.equal(assessConfirmationHistory(rows).allowed,false);});
test('invalid caller identity refuses double yes',()=>{const rows=[{role:'assistant',content:QUESTIONS[0]},{role:'user',content:'Yes.'},{role:'user',content:'Yes.'}];assert.equal(assessConfirmationHistory(normalizeTextConsent(rows,'invalid')).allowed,false)});

test('two genuine separated Yes replies with valid intervals approve; source disagreement or malformed intervals refuse',()=>{
 const raw=[a(QUESTIONS[0]),{...u('Yes.'),time:10,endTime:20},{...u('Yes.'),time:30,endTime:40}];assert.equal(proof(raw).allowed,true);
 for(const altered of [raw.map((v,i)=>i===2?{...v,endTime:29}:v),raw.map((v,i)=>i===2?{...v,message:'No.'}:v)])assert.equal(proof(altered).allowed,false);
});

test('actual recovery wording recognizes two Yes answers without losing source indexes',()=>{
 const raw=[a('It seems there was an issue submitting the details. Let me quickly review and confirm everything again. May I text the business these details and send you a confirmation?'),u('Yes.'),u('Yes.')];assert.equal(proof(raw).allowed,true);
});
