'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { executeAutomaticCallNotifications: execute, automaticSummaryToolDefinition, SUMMARY_TOOL } = require('../server/automaticCallNotifications');
const { createAutomaticNotificationContextReader } = require('../server/automaticNotificationContext');
const { createDispatchStub } = require('../scripts/stub-notification-dispatch');
const args = { businessName: 'Untrusted replacement', requestType: 'message', name: 'Fictitious Caller',
  pricingDiscussed: false, message: 'A fictitious request', rawPhoneNumber: '+19055550999' };
const call = { id: 'synthetic-auto-call', assistantId: 'fixture-assistant', phoneNumberId: 'fixture-phone', customer: { number: '+19055550102' } };
const context = { businessId: 7, businessName: 'Synthetic Electric', assistantId: call.assistantId,
  phoneNumberId: call.phoneNumberId, from: '+19055550100', owner: '+19055550101', eligible: true, pricingOptions: null };
const history = answer => [{ role: 'bot', message: 'Should I send this request to the team now?' }, { role: 'user', message: answer }];
function fixture() {
  const gate = createDispatchStub();
  const env = { SMS_NOTIFICATION_DISPATCH_ENABLED: 'true', SMS_AUTOMATIC_NOTIFICATION_ENABLED: 'true', SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS: '[7]', TWILIO_ACCOUNT_SID: 'AC'+'0'.repeat(32), TWILIO_AUTH_TOKEN: 'INERT' };
  const posts = [];
  const options = { prisma: gate.db, authenticated: true, env, message: { timestamp: Date.now(), call: structuredClone(call),
    toolCallList: [{}], artifact: { messages: history('Perfect. Yes.') } },
    toolCall: { id: 'fixture-tool-1', name: 'send_call_summaries_auto_0100_deadbeef_v2', parameters: { ...args } },
    readContext: async () => structuredClone(context), suppressionChecker: async () => false,
    fetchImpl: async (url, request) => {
      assert.equal(url, 'https://api.twilio.com/2010-04-01/Accounts/AC'+'0'.repeat(32)+'/Messages.json');
      posts.push(Object.fromEntries(new URLSearchParams(request.body)));
      return { ok: true, status: 201, json: async () => ({ sid: 'SM'+String(posts.length).padStart(32,'0'), status: 'queued' }) };
    } };
  return { gate, env, posts, options, run: () => execute(options) };
}
function testoneFixture(){
 const f=fixture(),{TARGET,MODE,QUESTIONS}=require('../server/testoneTextConsent');
 Object.assign(f.options.message.call,{assistantId:TARGET.assistantId,phoneNumberId:TARGET.phoneNumberId});
 const scoped={...context,businessId:TARGET.businessId,assistantId:TARGET.assistantId,phoneNumberId:TARGET.phoneNumberId,textPermissionMode:MODE};
 f.env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS='[57]';f.options.readContext=async()=>structuredClone(scoped);
 f.options.message.artifact.messages=[{role:'bot',message:QUESTIONS[0]},{role:'user',message:'Yes.'}];
 return {...f,scoped};
}
test('Testone v2 sends once after ONE explicit approved two-text question and preserves duplicate fencing',async()=>{
 const f=testoneFixture();assert.equal((await f.run()).complete,true);assert.equal(f.posts.length,2);
 f.options.toolCall.id='new-tool-id-same-approved-job';assert.equal((await f.run()).complete,true);assert.equal(f.posts.length,2);
});
test('Testone v2 rejects legacy generic send permission before capture or dispatch',async()=>{
 const f=testoneFixture();f.options.message.artifact.messages=history('Yes.');const r=await f.run();assert.equal(r.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});
test('Testone v2 rejects yes-as-callback and missing job data before writes',async()=>{
 const f=testoneFixture();Object.assign(f.options.toolCall.parameters,{requestType:'repair',bestCallbackTime:'Yes.'});const r=await f.run();assert.equal(r.needsIntakeDetails,true);assert.deepEqual(r.missingFields,['jobDetails','streetAddress','city','bestCallbackTime']);assert.equal(r.actionAttempted,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});
test('non-Testone businesses cannot opt into new permission through model or call fields',async()=>{
 const f=fixture(),{MODE,QUESTIONS}=require('../server/testoneTextConsent');f.options.message.call.textPermissionMode=MODE;f.options.message.artifact.messages=[{role:'bot',message:QUESTIONS[0]},{role:'user',message:'Yes.'}];assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);
 f.options.message.artifact.messages=history('Yes.');assert.equal((await f.run()).complete,true);assert.equal(f.posts.length,2);
});
test('Testone v1 remains compatible before the verified v2 snapshot is published',async()=>{
 const f=testoneFixture();delete f.scoped.textPermissionMode;f.options.message.artifact.messages=history('Yes.');assert.equal((await f.run()).complete,true);assert.equal(f.posts.length,2);
});
test('pilot-mode drift during final authority lookup blocks provider execution',async()=>{
 const f=testoneFixture();let reads=0;f.options.readContext=async()=>({...f.scoped,...(++reads>=2?{textPermissionMode:'changed'}:{})});assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);
});
test('receiver diagnostics log exact guard-stage evidence while preserving the original denial reply and zero effects',async()=>{
 const f=fixture(), events=[];
 f.options.message.artifact.messages=[...history('Yes.'),{role:'bot',message:'1 moment.'}];
 f.options.onConfirmationCheck=event=>events.push(event);
 const r=await f.run();
 assert.deepEqual(r,{ok:false,complete:false,actionAttempted:false,needsClarification:true,errorCode:'FRESH_SEND_CONFIRMATION_REQUIRED'});
 assert.equal(events.length,1);assert.equal(events[0].event,'call_confirmation_check');
 assert.equal(events[0].confirmationCheck.detail,'assistant_after_approval');
 assert.equal(events[0].confirmationCheck.lastAssistantKind,'numeric_one_moment');
 assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
 assert.equal(JSON.stringify(events).includes(call.customer.number),false);
 assert.equal(JSON.stringify(events).includes('synthetic-auto-call'),false);
});
test('receiver admission failures distinguish absent artifact from an evaluated consent rejection',async()=>{
 const f=fixture(), events=[];delete f.options.message.artifact;
 f.options.onConfirmationCheck=e=>events.push(e);
 const r=await f.run();assert.equal(r.errorCode,'notification_conversation_required');
 assert.equal(events[0].confirmationCheck.phase,'received');assert.equal(events[0].confirmationCheck.artifactState,'missing');
 assert.equal(events[0].confirmationCheck.reason,'not_evaluated');assert.equal(f.posts.length,0);
});
test('mutating diagnostic observations or returning fabricated success cannot authorize a denied request',async()=>{
 const f=fixture();f.options.message.artifact.messages=history('No.');
 f.options.message.confirmationCheck={guardAllowed:true};
 f.options.onConfirmationCheck=e=>{e.confirmationCheck.guardAllowed=true;return {ok:true,complete:true};};
 const r=await f.run();assert.equal(r.errorCode,'REFUSAL_CORRECTION_OR_UNCERTAINTY');
 assert.equal(r.complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});
for(const mode of ['throw','reject','pending']) test('diagnostic observer '+mode+' cannot block or alter an accepted send',{timeout:1000},async()=>{
 const f=fixture();
 f.options.onConfirmationCheck=()=>{if(mode==='throw')throw Error('PRIVATE_LOGGER_ERROR');
  return mode==='reject'?Promise.reject(Error('PRIVATE_LOGGER_ERROR')):new Promise(()=>{});};
 const r=await f.run();assert.equal(r.complete,true);assert.equal(f.posts.length,2);
 assert.equal('confirmationCheck' in r,false);await new Promise(resolve=>setImmediate(resolve));
});
test('unauthenticated requests produce no diagnostic callback and cannot inject diagnostic authority',async()=>{
 const f=fixture();f.options.authenticated=false;
 f.options.message.confirmationCheck={guardAllowed:true};
 f.options.onConfirmationCheck=()=>{throw Error('Must not observe unauthenticated input');};
 const r=await f.run();assert.equal(r.errorCode,'notification_webhook_unauthorized');assert.equal(f.posts.length,0);
});
test('clear approval automatically admits both roles without manual approval and binds recipients/business', async () => {
  const f=fixture(), r=await f.run(); assert.equal(r.complete,true); assert.equal(r.deliveryProven,false);
  assert.deepEqual(f.posts.map(x=>x.To),[context.owner,call.customer.number]);
  assert.ok(f.posts.every(x=>x.From===context.from));
  assert.match(f.posts[1].Body,/Synthetic Electric/); assert.doesNotMatch(f.posts[1].Body,/Untrusted replacement/);
  const rows=[...f.gate.rows.values()].filter(r=>r.key.startsWith('call-notification-dispatch:')); assert.equal(rows.length,2);
  assert.equal([...f.gate.rows.values()].filter(r=>r.key.startsWith('confirmed-call-request:')).length,1);
  assert.ok(rows.every(x=>x.data.authorization?.source==='authenticated_vapi_conversation'));
  assert.doesNotMatch(JSON.stringify(rows),/Fictitious Caller|Perfect|A fictitious request/);
});
for(const answer of ['No.','Yes, but wait.','Stop','Maybe','What?']) test('refusal/correction/uncertainty refuses: '+answer,async()=>{
  const f=fixture(); f.options.message.artifact.messages=history(answer); const r=await f.run();
  assert.equal(r.complete,false); assert.equal(f.posts.length,0); assert.equal(f.gate.rows.size,0);
});
test('a later refusal consumes prior approval',async()=>{ const f=fixture(); f.options.message.artifact.messages.push({role:'user',message:'Do not send it.'}); assert.equal((await f.run()).complete,false); assert.equal(f.posts.length,0); });

test('truncated question has zero writes; fresh standalone permission recovers once without duplicate dispatch',async()=>{
 const f=fixture();
 f.options.message.artifact.messages=[{role:'bot',message:'Your callback preference is anytime'}, {role:'user',message:'Yes, please.'}];
 const blocked=await f.run();
 assert.equal(blocked.actionAttempted,false);assert.equal(blocked.needsClarification,true);
 assert.equal(blocked.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');
 assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
 f.options.message.artifact.messages.push(...history('Yes, please.'));
 f.options.toolCall.id='synthetic-clarified-attempt';
 const recovered=await f.run();assert.equal(recovered.complete,true);assert.equal(recovered.deliveryProven,false);
 await f.run();f.options.toolCall.id='synthetic-duplicate-attempt';await f.run();
 assert.equal(f.posts.length,2);
 assert.deepEqual(f.posts.map(p=>p.To),[context.owner,call.customer.number]);
});

test('a recap yes does not authorize dispatch before standalone permission and a new yes',async()=>{
 const f=fixture();f.options.message.artifact.messages=[{role:'bot',message:'A fictitious request. Is that right?'},{role:'user',message:'Yes.'}];
 assert.equal((await f.run()).complete,false);assert.equal(f.gate.rows.size,0);assert.equal(f.posts.length,0);
 f.options.message.artifact.messages.push(history('Yes.')[0]);
 assert.equal((await f.run()).complete,false);assert.equal(f.gate.rows.size,0);assert.equal(f.posts.length,0);
 f.options.message.artifact.messages.push(history('Yes.')[1]);
 assert.equal((await f.run()).complete,true);assert.equal(f.posts.length,2);
});

for(const reply of ['No.','Wait.','Yes, but change the city.','Yes?'])test('standalone re-ask cannot override refusal/correction/uncertainty: '+reply,async()=>{
 const f=fixture();f.options.message.artifact.messages=[{role:'bot',message:'Truncated recap'},
  {role:'user',message:'Yes, please.'},...history(reply)];
 assert.equal((await f.run()).complete,false);assert.equal(f.gate.rows.size,0);assert.equal(f.posts.length,0);
});

test('fresh permission after unknown transport outcome cannot reset claims or resend',async()=>{
 const f=fixture(),provider=f.options.fetchImpl;
 f.options.fetchImpl=async(...input)=>{await provider(...input);throw Error('synthetic lost acknowledgement');};
 assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,2);
 f.options.message.artifact.messages.push(...history('Yes, please.'));
 f.options.toolCall.id='synthetic-reapproval-after-unknown';
 assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,2);
});
test('review: stale authenticated conversation cannot authorize a first send',async()=>{const f=fixture();f.options.message.timestamp=Date.now()-120000;assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);});
test('review: disabling during final authority lookup prevents the provider POST',async()=>{
 const f=fixture();let reads=0;f.options.readContext=async()=>{if(++reads===4)f.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED='false';return structuredClone(context);};
 assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);
});
test('review: automatic route cannot intercept an existing legacy summary function',()=>{assert.equal(SUMMARY_TOOL.test('send_call_summaries_0100_deadbeef_v2'),false);});
for(const timestamp of [null,'2026-01-01',1.5,0,Date.now()+60000])test('review: absent/invalid/future timestamp refuses '+timestamp,async()=>{const f=fixture();f.options.message.timestamp=timestamp;assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);});
test('review: expiry during final authority lookup prevents sending',async t=>{
 const f=fixture();let reads=0,clock=Date.now();t.mock.method(Date,'now',()=>clock);
 f.options.readContext=async()=>{if(++reads===4)clock+=61000;return structuredClone(context);};
 assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);
});
test('a yes to draft review cannot authorize automatic sending',async()=>{const f=fixture();f.options.message.artifact.messages[0].message='Should I save this request for review?';assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);});
for(const ids of ['', 'null', '[]', '[8]', '["7"]', 'broken'])test('business opt-in must be exact and server-owned: '+ids,async()=>{const f=fixture();f.env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS=ids;assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);});
for(const kind of ['auth','flag','artifact','forged-arguments','ambiguous-text','missing-caller','multi-tool','route','eligibility']) test('missing/untrusted authority refuses: '+kind,async()=>{
  const f=fixture();
  if(kind==='auth')f.options.authenticated=false;
  if(kind==='flag')delete f.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED;
  if(kind==='artifact')delete f.options.message.artifact;
  if(kind==='forged-arguments'){f.options.message.artifact.messages=history('No');f.options.toolCall.parameters.approved=true;f.options.toolCall.parameters.messages=history('Yes');}
  if(kind==='ambiguous-text')f.options.message.artifact.messages[1].content='No';
  if(kind==='missing-caller')delete f.options.message.call.customer.number;
  if(kind==='multi-tool')f.options.message.toolCallList.push({});
  if(kind==='route')f.options.readContext=async()=>({...context,assistantId:'other'});
  if(kind==='eligibility')f.options.readContext=async()=>({...context,eligible:false});
  assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});
test('duplicates including new tool IDs, fresh executor and concurrency never resubmit a recipient',async()=>{
  const f=fixture();await Promise.all(Array.from({length:20},()=>f.run()));
  f.options.toolCall.id='different-tool-id'; assert.equal((await execute({...f.options})).complete,true);
  assert.equal(f.posts.length,2);
});
test('changed body remains a conflict, not a second send',async()=>{const f=fixture();await f.run();f.options.toolCall.parameters.message='Different';assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,2);});
test('lost provider acknowledgement stays unknown and never resends',async()=>{
  const f=fixture(), original=f.options.fetchImpl;f.options.fetchImpl=async(...a)=>{await original(...a);throw Error('synthetic lost acknowledgement');};
  assert.equal((await f.run()).complete,false);assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,2);
});
test('completion failure retains claims and never falsely reports success',async()=>{
  const f=fixture(), update=f.gate.db.runtimeStore.update;
  f.gate.db.runtimeStore.update=async input=>{if(input.data.data.state==='completed')throw Error('synthetic failure');return update(input);};
  assert.equal((await f.run()).complete,false);assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,2);
});
test('suppression and suppression-read failure send nothing',async()=>{for(const check of [async()=>true,async()=>{throw Error('private detail');}]){const f=fixture();f.options.suppressionChecker=check;assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);}});
test('flag revoked while claim lock is pending refuses admission',async()=>{
  const f=fixture(), transaction=f.gate.db.$transaction;let entered, release;
  const pending=new Promise(r=>entered=r), wait=new Promise(r=>release=r);
  f.gate.db.$transaction=async fn=>{entered();await wait;return transaction(fn);};
  const result=f.run();await pending;f.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED='false';release();
  assert.equal((await result).complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});
test('changed ownership after initial read refuses admission',async()=>{const f=fixture();let reads=0;f.options.readContext=async()=>({...context,owner:++reads===1?context.owner:'+19055550999'});assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);});
test('missing pricing proof refuses priced request without a send',async()=>{const f=fixture();f.options.toolCall.parameters.pricingDiscussed=true;assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);});
for(const change of [{name:{}},{requestType:'unknown'},{pricingDiscussed:'true'},{message:''},{unexpectedRecipient:'+19055550999'},{requestType:undefined}])test('domain-invalid model arguments refuse before claims: '+JSON.stringify(change),async()=>{
 const f=fixture();Object.assign(f.options.toolCall.parameters,change);assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});
test('existing dispatch kill switch is preserved',async()=>{const f=fixture();f.env.SMS_NOTIFICATION_DISPATCH_ENABLED='false';assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);});
test('uncertain claim commit acknowledgement permits no provider attempt or retry',async()=>{
 const f=fixture(),transaction=f.gate.db.$transaction;
 // Keep this existing injection at the dispatch-claim boundary rather than
 // moving it to the newly earlier database-only capture transaction.
 f.options.captureRequest=async()=>({requestSaved:true,state:'pending_call',leadSaved:false});
 f.gate.db.$transaction=async fn=>{await transaction(fn);throw Error('synthetic committed but acknowledgement lost');};
 assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);
 f.gate.db.$transaction=transaction;assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);
});
test('migration definition requires a distinct opt-in function name and schema, no credential-bearing code or manual review',()=>{
 const definition=automaticSummaryToolDefinition('send_call_summaries_auto_0100_deadbeef_v2');
 assert.equal(definition.type,'function');assert.equal(definition.function.parameters.type,'object');
 assert.equal(definition.code,undefined);assert.equal(definition.environmentVariables,undefined);
 assert.doesNotMatch(JSON.stringify(definition),/manual review|requiresApproval|TWILIO_AUTH_TOKEN/);
 assert.throws(()=>automaticSummaryToolDefinition('unmanaged'),/tool_name_invalid/);
 assert.throws(()=>automaticSummaryToolDefinition('send_call_summaries_0100_deadbeef_v2'),/tool_name_invalid/);
});

function readerFixture(){
 const gate={status:'active',businessId:7,assistantId:call.assistantId,phoneNumberId:call.phoneNumberId,phoneNumber:context.from,subscriptionId:'fixture-sub'};
 const signup={status:'setup_ready',businessId:7,vapiAssistantId:call.assistantId,vapiPhoneNumberId:call.phoneNumberId,
   twilioPhoneNumber:context.from,ownerPhone:context.owner,subscriptionId:'fixture-sub',subscriptionStatus:'active'};
 const business={id:7,name:context.businessName,settings:{ownerPhone:context.owner}};
 const inputs={prisma:{business:{findUnique:async()=>business}},readGate:async()=>gate,listSignups:()=>[signup],resolveBusinessId:async()=>7};
 return{gate,signup,business,inputs,read:()=>createAutomaticNotificationContextReader(inputs)(call)};
}
test('real context reader admits exact paid signup without writes or billing calls',async()=>{const f=readerFixture();assert.equal((await f.read()).eligible,true);});
test('real context reader derives Testone v2 from its verified snapshot, not caller text',async()=>{
 const f=readerFixture(),{TARGET,MARKER,MODE}=require('../server/testoneTextConsent');
 Object.assign(f.gate,TARGET);Object.assign(f.signup,{businessId:57,vapiAssistantId:TARGET.assistantId,vapiPhoneNumberId:TARGET.phoneNumberId});f.business.id=57;f.inputs.resolveBusinessId=async()=>57;
 f.gate.assistantSnapshot={model:{messages:[{role:'system',content:MARKER}]}};
 const c={...call,assistantId:TARGET.assistantId,phoneNumberId:TARGET.phoneNumberId};
 const read=()=>createAutomaticNotificationContextReader(f.inputs)(c);
 assert.equal((await read()).textPermissionMode,MODE);
 f.gate.assistantSnapshot.model.messages[0].role='user';c.textPermissionMode=MODE;assert.equal((await read()).textPermissionMode,undefined);
});
for(const kind of ['expired','archived','wrong-owner','wrong-business','wrong-assistant','ambiguous-signup','unknown-trial-end'])test('real reader refuses '+kind,async()=>{
 const f=readerFixture();
 if(kind==='expired')f.signup.subscriptionStatus='paused';
 if(kind==='archived')f.signup.archivedAt='2026-01-01';
 if(kind==='wrong-owner')f.business.settings.ownerPhone='+19055550999';
 if(kind==='wrong-business')f.gate.businessId=8;
 if(kind==='wrong-assistant')f.gate.assistantId='other';
 if(kind==='ambiguous-signup')f.inputs.listSignups=()=>[f.signup,{...f.signup}];
 if(kind==='unknown-trial-end')f.signup.subscriptionStatus='trialing';
 await assert.rejects(f.read(),/eligibility_unproven/);
});

const combined = number => 'Repair at 10 Example Road tomorrow. Is that right, and may I text the team and send your confirmation to '+number+'?';
for (const number of ['+1 (905) 555-0102', '905 555 0102', 'one nine zero five five five five zero one zero two']) test('combined recap permits both texts with the authenticated caller number: '+number,async()=>{
 const f=fixture();f.options.message.artifact.messages=[{role:'bot',message:combined(number)},{role:'user',message:'Yes please.'}];
 const result=await f.run();assert.equal(result.complete,true);assert.equal(result.deliveryProven,false);
 assert.deepEqual(f.posts.map(p=>p.To),[context.owner,call.customer.number]);
 await f.run();assert.equal(f.posts.length,2);
});
for (const [label,question,reply,tail] of [
 ['owner number',combined(context.owner),'Yes.',[]],
 ['missing number',combined(''),'Yes.',[]],
 ['pricing only','The visit fee is one hundred dollars. Would you like to continue?','Yes.',[]],
 ['recap only','Repair at 10 Example Road. Is that right?','Yes.',[]],
 ['refusal',combined(call.customer.number),'No.',[]],
 ['correction',combined(call.customer.number),'Yes, but change the street.',[]],
 ['uncertainty',combined(call.customer.number),'Maybe.',[]],
 ['later withdrawal',combined(call.customer.number),'Yes.',[{role:'user',message:'Wait.'}]],
 ['unfinished second chunk',combined(call.customer.number),'Yes.',[{role:'user',message:"Yes. I've got"}]],
 ['intervening question',combined(call.customer.number),'Yes.',[{role:'bot',message:'Anything else?'}]],
]) test('combined consent blocks '+label+' with zero writes or sends',async()=>{
 const f=fixture();f.options.message.artifact.messages=[{role:'bot',message:question},{role:'user',message:reply},...tail];
 assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
});

test('complete naturally punctuated text permission and affirmative speech chunks send exactly once',async()=>{
 const f=fixture();
 f.options.message.artifact.messages=[
  {role:'bot',message:'A fictitious request. Is that right? And may I text the team and send your confirmation to 905 555 0102.'},
  {role:'user',message:'Yes.'},{role:'user',message:"Yes. And that's correct."},
 ];
 assert.equal((await f.run()).complete,true);await f.run();assert.equal(f.posts.length,2);
});

test('a corrected immediate callback requires matching arguments and corrected read-back before any writes',async()=>{
 const f=fixture();
 Object.assign(f.options.toolCall.parameters,{requestType:'repair',jobDetails:'Repair a light',
  streetAddress:'10 Example Road',city:'Exampletown',preferredStartDate:'Next week',workDetailsConfirmed:true});
 f.options.toolCall.parameters.bestCallbackTime='Business hours between 9 and 5';
 f.options.message.artifact.messages=[
  {role:'bot',message:combined(call.customer.number)},
  {role:'user',message:"I'd like them to call me back right away. We need this job completed."},
  {role:'bot',message:"I'll note that you'd like the team to call you back immediately. May I text the team and send your confirmation to the number you're calling from, 905 555 0102."},
  {role:'user',message:'Yes. That would be great.'},
 ];
 const blocked=await f.run();assert.equal(blocked.clarification,'CALLBACK_CORRECTION_NOT_CONFIRMED');
 assert.equal(blocked.actionAttempted,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
 f.options.toolCall.parameters.bestCallbackTime='Call me back immediately';
 const approved=await f.run();assert.equal(approved.complete,true);assert.equal(f.posts.length,2);
 assert.ok(f.posts.every(p=>/immediately/i.test(p.Body)));assert.ok(f.posts.every(p=>!p.Body.includes('9 and 5')));
});

test('changed arguments cannot override an old callback recap or an interrupted permission question',async()=>{
 for(const lastQuestion of [
  'Callback during business hours between 9 and 5. '+combined(call.customer.number),
  'Callback immediately. Is that right? And may I text the',
 ]){
  const f=fixture();f.options.toolCall.parameters.bestCallbackTime='Immediately';
  f.options.message.artifact.messages=[{role:'user',message:'Call me back right away.'},
   {role:'bot',message:lastQuestion},{role:'user',message:'Yes.'}];
  assert.equal((await f.run()).complete,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
 }
});

test('verified Testone denial emits encrypted history without changing rejection or producing dispatch',async()=>{
 const f=testoneFixture(),events=[];f.options.message.call.id='capture-integration';
 f.options.message.artifact.messages=[{role:'bot',message:'May I text the business these and send you a confirmation?'},{role:'user',message:'Sure. Yeah.'}];
 f.options.onConfirmationCheck=e=>events.push(e);const r=await f.run();
 assert.equal(r.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');assert.equal(r.actionAttempted,false);assert.equal(f.posts.length,0);assert.equal(f.gate.rows.size,0);
 assert.equal(Boolean(events[0].encryptedHistory),Date.now()<Date.parse(require('../server/confirmationDecisionDiagnostics').historyCaptureExpiresAt));assert.equal(JSON.stringify(events).includes('Sure. Yeah.'),false);
 const other=fixture(),otherEvents=[];other.options.message.artifact.messages=f.options.message.artifact.messages;
 other.options.onConfirmationCheck=e=>otherEvents.push(e);await other.run();assert.equal(otherEvents[0].encryptedHistory,undefined);
});

test('verified Testone route captures mode drift too; the model cannot enable capture on another route',async()=>{
 const f=testoneFixture(),events=[];f.options.message.call.id='capture-mode-drift';delete f.scoped.textPermissionMode;
 f.options.message.artifact.messages=[{role:'bot',message:require('../server/testoneTextConsent').QUESTIONS[0]},{role:'user',message:'Yes.'}];
 f.options.onConfirmationCheck=e=>events.push(e);assert.equal((await f.run()).errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');
 assert.equal(Boolean(events[0].encryptedHistory),Date.now()<Date.parse(require('../server/confirmationDecisionDiagnostics').historyCaptureExpiresAt));assert.equal(f.posts.length,0);
});
