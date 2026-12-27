const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'myaipa-voice-route-api-'));
Object.assign(process.env, { NODE_ENV:'test', DISABLE_LOCAL_ENV_FILES:'1', DATABASE_URL:'', DATA_DIR:directory,
  SECURITY_STATE_FORCE_DATABASE:'false', VAPI_WEBHOOK_SECRET:'synthetic-voice-route-secret', VAPI_API_KEY:'',
  TELEGRAM_BOT_TOKEN:'', TELEGRAM_CHAT_ID:'', STRIPE_SECRET_KEY:'', TWILIO_ACCOUNT_SID:'', TWILIO_AUTH_TOKEN:'',
  SMTP_HOST:'', MAKE_SIGNUP_WEBHOOK_URL:'', TRIAL_REMINDER_DISABLE:'true', VAPI_AUTO_SYNC_ENABLED:'false',
  MISSED_CALL_ALERT_ENABLED:'false', DAILY_DIGEST_ENABLED:'false', SIGNUP_SETUP_WORKER_PAUSED:'true', TRIAL_USAGE_LIMIT_ENABLED:'true' });
Object.assign(process.env,{ADMIN_PASSWORD:'synthetic-admin-route-secret',ADMIN_TOTP_SECRET:''});
const rows = new Map(); let usedSeconds=0, transactions=0, delayGate=false, releaseGate, failWriteKey;
const clone = value => structuredClone(value);
const db = {
  runtimeStore: {
    findMany: async ({where}) => {
      if (delayGate) await new Promise(resolve => { releaseGate=resolve; });
      return (where.key?.in || []).filter(key=>rows.has(key)).map(key=>({key,data:clone(rows.get(key))}));
    },
    findUnique: async ({where}) => rows.has(where.key)?{key:where.key,data:clone(rows.get(where.key))}:null,
    upsert: async ({where,create,update}) => {
      if (where.key === failWriteKey) throw Error('Synthetic alias write failure');
      const data=rows.has(where.key)?(update.data ?? rows.get(where.key)):create.data;
      rows.set(where.key,clone(data));return{key:where.key,data:clone(data)};
    },
  },
  call: { aggregate:async()=>({_sum:{durationSec:usedSeconds},_count:{_all:0}}) },
  $queryRaw:async(strings,...values)=>strings.join('?').includes('AS "usedSeconds"')
    ?[{data:rows.get(values[0])?clone(rows.get(values[0])):null,usedSeconds:String(usedSeconds)}]:[],
  $executeRaw:async(strings,...values)=>{for(let i=0;i<values.length;i+=2){
    if(!strings.join('?').includes('DO NOTHING')||!rows.has(values[i]))rows.set(values[i],JSON.parse(values[i+1]));
  }return values.length/2;},
  $transaction:async(fn)=>{
    transactions++;const before=clone([...rows]);
    try { return await fn(db); }
    catch(error){ rows.clear();for(const [key,value] of before)rows.set(key,value);throw error; }
  },
};
global.__myAiPaPrisma=new Proxy(db,{get(target,key){
  if(key in target)return target[key];
  if(typeof key!=='string'||key==='then')return undefined;
  const forbidden=async()=>{throw Error(`Unexpected synthetic database access: ${key}`);};
  return key.startsWith('$')?forbidden:new Proxy({},{get:(_model,method)=>method==='then'?undefined:forbidden});
}});
const {app,__test}=require('../server/index');
const signup={signupAttemptId:'voice-route-attempt',businessId:37,businessName:'Synthetic Electric',ownerEmail:'voice@example.invalid',
  ownerPhone:'+15555550100',businessPhone:'+15555550100',twilioPhoneNumber:'+15555550101',vapiPhoneNumberId:'voice-phone',
  vapiAssistantId:'voice-assistant',subscriptionId:'voice-subscription',subscriptionStatus:'trialing',status:'setup_ready',
  trialStartAt:Date.now()-60000,trialEndAt:Date.now()+86400000};
const gate={status:'active',businessId:37,assistantId:'voice-assistant',phoneNumberId:'voice-phone',phoneNumber:'+15555550101',
  subscriptionId:'voice-subscription',signupAttemptId:signup.signupAttemptId,assistantMaxSeconds:300,fallbackPhone:signup.ownerPhone};
const keys=['trial-voice-gate:phone-id:voice-phone','trial-voice-gate:number:+15555550101'];
let server, base;
before(async()=>{server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}`;});
beforeEach(()=>{
  rows.clear();usedSeconds=0;transactions=0;delayGate=false;releaseGate=null;failWriteKey=null;
  for(const key of keys)rows.set(key,clone(gate));
  __test.upsertSignupDashboardRecord({...signup});
});
after(async()=>{
  releaseGate?.();await new Promise(resolve=>setImmediate(resolve));server.closeAllConnections?.();
  await new Promise(resolve=>server.close(resolve));
  assert.equal(path.dirname(directory),os.tmpdir());assert.ok(path.basename(directory).startsWith('myaipa-voice-route-api-'));
  fs.rmSync(directory,{recursive:true,force:true});
});
async function call(id='synthetic-call'){
  return fetch(`${base}/api/webhooks/voice`,{method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-voice-route-secret'},
    body:JSON.stringify({message:{type:'assistant-request',call:{id,phoneNumberId:'voice-phone',customer:{number:'+15555550102'},transport:{forwardedFrom:signup.ownerPhone}}}})});
}
for(const loggerFails of [false,true])test('real HTTP receiver emits private guard diagnostics and preserves its refusal even when logger fails: '+loggerFails,async t=>{
 const previous=process.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED,logs=[];
 process.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED='true';
 t.mock.method(console,'info',(...args)=>{
  if(args[0]==='[voice:confirmation-check]'){
   logs.push(JSON.parse(args[1]));if(loggerFails)throw Error('Synthetic diagnostic logger failure');
  }
 });
 try{
  const response=await fetch(`${base}/api/webhooks/voice`,{method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-voice-route-secret'},
   body:JSON.stringify({message:{type:'tool-calls',timestamp:Date.now(),
    call:{id:'synthetic-auto-denied',assistantId:'voice-assistant',phoneNumberId:'voice-phone',customer:{number:'+15555550102'}},
    toolCallList:[{id:'private-tool-id',function:{name:'send_call_summaries_auto_0100_deadbeef_v2',arguments:'{}'}}],
    artifact:{messages:[{role:'bot',message:'Should I send this request to the team now?'},
     {role:'user',message:'Yes.'},{role:'bot',message:'1 moment.'}]}}})});
  assert.equal(response.status,200);const body=await response.json(),result=JSON.parse(body.results[0].result);
  assert.equal(result.errorCode,'FRESH_SEND_CONFIRMATION_REQUIRED');assert.equal(result.actionAttempted,false);
  assert.equal('confirmationCheck' in result,false);assert.equal(transactions,0);
  assert.equal(logs.length,1);assert.equal(logs[0].resultCategory,'confirmation_required');
  assert.equal(logs[0].confirmationCheck.detail,'assistant_after_approval');
  assert.equal(logs[0].confirmationCheck.lastAssistantKind,'numeric_one_moment');
  assert.equal(JSON.stringify(logs).includes('+15555550102'),false);
  assert.equal(JSON.stringify(logs).includes('private-tool-id'),false);
 }finally{if(previous==null)delete process.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED;else process.env.SMS_AUTOMATIC_NOTIFICATION_ENABLED=previous;}
});
test('real HTTP assistant-request authorizes the exact saved assistant and reserves allowance once',async()=>{
  const response=await call();assert.equal(response.status,200);assert.deepEqual(await response.json(),{assistantId:'voice-assistant'});
  const replay=await call();assert.deepEqual(await replay.json(),{assistantId:'voice-assistant'});
  const reservations=[...rows.values()].find(row=>row.reservations);
  assert.equal(Object.keys(reservations.reservations).length,1);assert.equal(transactions,2);
});

test('repeated artifact representations count two unique invocations and retain the rejected notification',()=>{
  const messages=[{role:'tool_calls',toolCalls:[{id:'notify',function:{name:'send_call_summaries_test',arguments:'{}'}}]},
    {role:'tool_call_result',toolCallId:'notify',result:'Tool call rejected based on configured rejection plan'},
    {role:'tool_calls',toolCalls:[{id:'end',function:{name:'endCall',arguments:'{}'}}]},
    {role:'tool_call_result',toolCallId:'end',result:'Success.'}];
  const call={messages,artifact:{messages:clone(messages),messagesOpenAIFormatted:clone(messages)}};
  const calls=__test.summarizeVapiToolCalls(call),results=__test.summarizeVapiToolResults(call);
  assert.equal(calls.count,2);assert.equal(calls.countIsExact,true);assert.equal(results.length,2);
  assert.equal(results.find(r=>r.name==='send_call_summaries_test').errorCode,'SMS_CONFIRMATION_REJECTED');
  assert.equal(__test.summarizeCompositeNotificationHealth({toolResults:results}).code,'SMS_CONFIRMATION_REJECTED');
});

test('snapshot publication requires admin authentication and same-origin JSON editor protections before any provider access',async()=>{
  const send = headers => fetch(`${base}/api/admin/vapi/refresh-trial-snapshot`,{method:'POST',headers:{'content-type':'application/json',...headers},body:'{}'});
  assert.equal((await send({})).status,401);
  assert.equal((await send({'x-admin-password':'synthetic-admin-route-secret'})).status,403);
  assert.equal((await send({'x-admin-password':'synthetic-admin-route-secret',origin:'https://evil.example','x-myaipa-editor':'1'})).status,403);
  assert.equal((await send({'x-admin-password':'synthetic-admin-route-secret',origin:'https://www.myaipa.ca','x-myaipa-editor':'1'})).status,400);
  assert.equal(transactions,0);
});
test('two conflicting route aliases fail closed before any allowance or provider action',async()=>{
  rows.set(keys[1],{...gate,assistantId:'other-business-assistant'});
  const response=await call();assert.ok((await response.json()).error);assert.equal(transactions,0);
  assert.equal([...rows.keys()].filter(k=>k.startsWith('application-bug-history:')).length,0,'Call-setup reporting never starts journal writes');
});

test('one paused route alias cannot be bypassed using the active phone-ID alias',async()=>{
  rows.set(keys[1],{...gate,status:'paused'});
  const response=await call();assert.ok((await response.json()).error);assert.equal(transactions,0);
});

test('a failed second alias write rolls back the entire route publication',async()=>{
  failWriteKey=keys[1];
  await assert.rejects(__test.writeTrialGateConfiguration({...gate,assistantId:'next-assistant'}), /Synthetic alias write failure/);
  assert.deepEqual(rows.get(keys[0]),gate);assert.deepEqual(rows.get(keys[1]),gate);
  assert.equal(transactions,1);
});
test('a trial-limit hold never transfers back to the forwarding owner and keeps its policy explanation',async()=>{
  usedSeconds=3300;const response=await call('blocked-call');const body=await response.json();
  assert.ok(body.error);assert.equal(body.destination,undefined);
  assert.equal(rows.get('voice-call-policy:blocked-call').decision,'block');
});
test('a stalled gate lookup returns safely inside Vapi deadline without late authorization',async()=>{
  delayGate=true;const started=Date.now();const response=await call('late-call');const body=await response.json();
  assert.ok(body.error);assert.ok(Date.now()-started<7000);assert.equal(transactions,0);
  releaseGate();await new Promise(resolve=>setImmediate(resolve));assert.equal(transactions,0);
});

for(const withTools of [false,true])for(const paid of [false,true])test('verified Testone saved route receives callback repair with unchanged duration and lifecycle: paid='+paid+', tools='+withTools,async()=>{
 const {TARGET}=require('../server/testoneTextConsent');
 const original=`You are a synthetic electrician.\n## Business context\n- Signup repair visit fee: 100 dollars\n- Signup repair hourly rate: 10 dollars\n## Voice and flow\nold\n## Safety and priority gate before pricing\nPreserve safety.\n## Pricing: owner's individual choices\nMYAIPA_PRICING_CHOICES: {"includeVisitFee":true,"includeHourlyRate":true,"includeAssessment":true,"includePartsExtra":true,"installationFreeEstimate":true}\nTESTONE OBJECTIVE INTAKE PILOT v1`;
 const content=['v2','v3','v4','v5'].reduce((p,v)=>require('../scripts/testone-conversation-'+v).buildPrompt(p),original);
 const record={...signup,...{businessId:TARGET.businessId,vapiAssistantId:TARGET.assistantId,vapiPhoneNumberId:TARGET.phoneNumberId},signupAttemptId:'synthetic-testone-route',subscriptionStatus:paid?'active':'trialing'};
 __test.upsertSignupDashboardRecord(record);
 const send=structuredClone(require('../server/compositeCallNotifications').getVapiCompositeToolDefinition());send.function.name='send_call_summaries_auto_6636_1f3e13e8_v1';
 const snapshot={maxDurationSeconds:300,voice:{provider:'vapi',voiceId:'existing-fixture'},model:{provider:'openai',model:'gpt-4o',messages:[{role:'system',content}],toolIds:['synthetic-shared-legacy-end-call'],toolRefs:[{toolId:'synthetic-shared-legacy-end-call',version:1}],tools:withTools?[send,require('../server/testoneRequestRecord').quietToolDefinition()]:[]}};
 const targetGate={...gate,...TARGET,signupAttemptId:record.signupAttemptId,assistantSnapshot:snapshot};
 rows.clear();rows.set('trial-voice-gate:phone-id:'+TARGET.phoneNumberId,clone(targetGate));rows.set(keys[1],clone(targetGate));
 const response=await fetch(`${base}/api/webhooks/voice`,{method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-voice-route-secret'},body:JSON.stringify({message:{type:'assistant-request',call:{id:'synthetic-testone-saved-'+paid,phoneNumberId:TARGET.phoneNumberId,customer:{number:'+15555550102'}}}})});
 assert.equal(response.status,200);const body=await response.json();assert.equal(body.assistantId,TARGET.assistantId);const overrides=body.assistantOverrides;assert.ok(overrides,JSON.stringify(body));assert.match(overrides.model.messages[0].content,/TESTONE CALLBACK RECORD CONTRACT V7/);assert.equal(overrides.voice,undefined);assert.equal(overrides.maxDurationSeconds,undefined);assert.equal(overrides.server,undefined);
 if(withTools){assert.deepEqual(overrides.model.tools[0].function.parameters,{type:'object',properties:{},additionalProperties:false});assert.deepEqual(overrides.model.tools[1],snapshot.model.tools[1]);}else assert.equal(overrides.model.tools,undefined);
 assert.match(overrides.model.messages[0].content,/Ask this one question, then stop and wait/);assert.doesNotMatch(overrides.model.messages[0].content,/After the prepared recap is confirmed/);
 if(withTools){
  assert.equal(overrides.model.provider,'custom-llm');assert.equal(overrides.model.model,'myaipa-controlled-v1');
  assert.match(overrides.model.url,/\/api\/integrations\/vapi\/controlled\/v1$/);
  assert.equal(overrides.modelOutputInMessagesEnabled,true);assert.equal(Object.hasOwn(overrides,'endCallFunctionEnabled'),false);
  require('./helpers/controlled-response-contract').assertControlledResponse(body);
  assert.deepEqual(overrides.endCallPhrases,[]);assert.equal(overrides.model.tools.at(-1).messages[0].blocking,true);
 }else{assert.deepEqual(Object.keys(overrides).sort(),['model','modelOutputInMessagesEnabled','serverMessages']);assert.equal(overrides.modelOutputInMessagesEnabled,false);}
 assert.equal(transactions,paid?0:1);
});

test('scheduled reconciliation leaves an unexpected assignment and both working aliases intact', async () => {
  const phone={id:gate.phoneNumberId,number:gate.phoneNumber,assistantId:'replacement'};
  await assert.rejects(__test.configureTrialGateForSignup(signup,[phone]), {code:'TRIAL_GATE_ROUTE_CONFLICT'});
  for(const key of keys) assert.deepEqual(rows.get(key),gate);
  assert.equal((await (await call()).json()).assistantId,gate.assistantId);
});

test('first signup cannot install a gate for another assistant', async () => {
  rows.clear();
  const phone={id:gate.phoneNumberId,number:gate.phoneNumber,assistantId:'unassigned'};
  await assert.rejects(__test.configureTrialGateForSignup(signup,[phone]), {code:'TRIAL_GATE_ROUTE_CONFLICT'});
  assert.equal(rows.size,0);
});

test('repeated sweeps leave the dedicated direct line in place without changing the signup assistant', async () => {
  const id='4a7c867a-be33-42e3-b176-48d58ffe914a';
  const assistantId='9d000b9f-fd6e-45e9-8629-54946daaf991';
  const saved={...gate,businessId:72,phoneNumberId:id,assistantId};
  const account={...signup,businessId:72,vapiPhoneNumberId:id};
  rows.clear();
  rows.set('trial-voice-gate:phone-id:'+id,saved);
  rows.set(keys[1],saved);
  __test.upsertSignupDashboardRecord(account);
  for(let i=0;i<3;i++){
    const result=await __test.configureTrialGateForSignup(account,[{id,number:gate.phoneNumber,assistantId}]);
    assert.equal(result.reason,'dedicated-native-qa');
    assert.deepEqual(rows.get(keys[1]),saved);
  }
});

test('Monday activation cannot switch regular callers onto an exhausted trial',async()=>{
  const id='4a7c867a-be33-42e3-b176-48d58ffe914a';
  const number='+13658327242';
  const assistantId='9d000b9f-fd6e-45e9-8629-54946daaf991';
  const saved={...gate,businessId:72,phoneNumberId:id,phoneNumber:number,assistantId};
  const account={...signup,businessId:72,vapiPhoneNumberId:id,twilioPhoneNumber:number,
    vapiAssistantId:'4a6af5b2-9f8a-4a9f-8809-660135442f6e'};
  rows.clear();
  rows.set('trial-voice-gate:phone-id:'+id,saved);
  rows.set('trial-voice-gate:number:'+number,saved);
  __test.upsertSignupDashboardRecord(account);
  usedSeconds=4122;
  const result=await __test.configureTrialGateForSignup(account,[{id,number,assistantId}]);
  assert.equal(result.reason,'live-capacity-unavailable');
  assert.deepEqual(rows.get('trial-voice-gate:phone-id:'+id),saved);
  const {mondayPaidCandidate}=require('../server/privateQaAllowance');
  assert.equal(mondayPaidCandidate(account),false);
  assert.equal(mondayPaidCandidate({...account,subscriptionStatus:'active'}),true);
  assert.equal(mondayPaidCandidate({...account,subscriptionStatus:'active',businessId:73}),false);
  assert.equal(mondayPaidCandidate({...account,subscriptionStatus:'active',archivedAt:'2026-01-01'}),false);
});

for (const mode of ['paid', 'trial', 'limited', 'exhausted', 'changed', 'disabled', 'withheld']) {
  test('Sunday R4 preserves the existing gate and call allowance — '+mode, async t => {
    const { ROUTE, END_CALL_ID, PERMISSION, overridesFor } = require('../server/sundayReceptionist');
    const record = {...signup, businessId:ROUTE.businessId, vapiAssistantId:ROUTE.assistantId,
      vapiPhoneNumberId:ROUTE.phoneNumberId, signupAttemptId:'synthetic-sunday-route',
      subscriptionStatus:mode === 'paid' ? 'active' : 'trialing'};
    __test.upsertSignupDashboardRecord(record);
    const content = require('./fixtures/sunday406.json').businessSections;
    // Substitute only the reviewed source fingerprint, not a production system prompt.
    const crypto = require('node:crypto');
    const hash = crypto.hash;
    t.mock.method(crypto, 'hash', (algorithm, input, ...args) =>
      algorithm === 'sha256' && input === content ? 'fa8b1c227def105d5f1102238c3f5aa7e5c885c7671c6edb6d61092d1dd2da37'
        : hash(algorithm,input,...args));
    const tool = require('../server/automaticCallNotifications').automaticSummaryToolDefinition('send_call_summaries_auto_2159_7d7c4574_v1');
    const snapshot = {maxDurationSeconds:mode === 'limited' ? 600 : 300, voice:{provider:'vapi',voiceId:'existing-fixture'},
      serverMessages:['tool-calls','end-of-call-report'], model:{provider:'openai',model:'gpt-4o',
        messages:[{role:'system',content:mode === 'changed' ? content+' changed' : content}],
        toolIds:[END_CALL_ID], tools:[{type:tool.type, function:tool.function}]}};
    const target = {...gate,...ROUTE,assistantMaxSeconds:mode === 'limited' ? 600 : 300,signupAttemptId:record.signupAttemptId,assistantSnapshot:snapshot};
    const old = process.env.SUNDAY_R4_ENABLED;
    t.after(() => { if (old === undefined) delete process.env.SUNDAY_R4_ENABLED; else process.env.SUNDAY_R4_ENABLED = old; });
    process.env.SUNDAY_R4_ENABLED = mode === 'disabled' ? 'false' : 'true';
    usedSeconds = mode === 'limited' ? 3250 : mode === 'exhausted' ? 3300 : 0;
    rows.clear();
    rows.set('trial-voice-gate:phone-id:'+ROUTE.phoneNumberId,clone(target));
    rows.set(keys[1],clone(target));
    const response = await fetch(base+'/api/webhooks/voice',{method:'POST',
      headers:{'content-type':'application/json','x-vapi-secret':'synthetic-voice-route-secret'},
      body:JSON.stringify({message:{type:'assistant-request',call:{
        id:'synthetic-sunday-'+mode,phoneNumberId:ROUTE.phoneNumberId, customer:{number:mode === 'withheld' ? 'anonymous' : '+15555550102'}}}})});
    assert.equal(response.status,200);
    const body = await response.json();
    if (mode === 'exhausted') {
      assert.ok(body.destination || body.error);
      assert.equal(body.assistantOverrides,undefined);
      return;
    }
    assert.equal(body.assistantId,ROUTE.assistantId);
    if (['changed','disabled'].includes(mode)) {
      assert.equal(body.assistantOverrides,undefined);
      assert.equal(overridesFor(target),null);
      return;
    }
    const patch = body.assistantOverrides;
    if (mode === 'withheld') {
      assert.deepEqual(patch.model.tools, []);
      assert.match(patch.model.messages[0].content,/Caller ID is unavailable/);
      assert.match(patch.model.messages[0].content,/911/);
      assert.ok(!patch.model.messages[0].content.includes(PERMISSION));
      return;
    }
    assert.ok(patch?.model.messages[0].content.includes(PERMISSION));
    assert.deepEqual(patch.model.toolIds,[END_CALL_ID]);
    assert.equal(patch.model.model,'gpt-4o');
    assert.equal(patch.model.tools[0].function.parameters.properties.callbackNumber,undefined);
    assert.equal(patch.server,undefined);
    assert.equal(patch.voice,undefined);
    assert.equal(patch.maxDurationSeconds,mode === 'limited' ? 350 : undefined);
    assert.equal(transactions,mode === 'paid' ? 0 : 1);
    assert.equal(overridesFor({...target,businessId:57}),null);
    assert.equal(overridesFor({...target,phoneNumberId:'different'}),null);
    assert.equal(overridesFor({...target,assistantId:'different'}),null);
    assert.equal(overridesFor({...target,status:'disabled'}),null);
    snapshot.model.tools[0].server = {url:'https://example.invalid'};
    assert.equal(overridesFor(target),null);
  });
}

test('442 authenticated assistant request selects the controller for the exact direct line',async()=>{
  const {SAFETY_ROUTE}=require('../server/controlledConversationPolicy');
  const {assistantId,phoneNumberId,businessId}=SAFETY_ROUTE;
  const record={...signup,businessId,businessType:'Electrical',serviceArea:'Niagara',serviceSummary:'Residential electrical work',
    vapiAssistantId:assistantId,vapiPhoneNumberId:phoneNumberId,signupAttemptId:'signup_'+'7'.repeat(32),
    pricing:{includeVisitFee:true,repairVisitFee:'800',includeHourlyRate:true,repairHourlyRate:'80',
      includePartsExtra:true,includeAssessment:true,installationFreeEstimate:true}};
  __test.upsertSignupDashboardRecord(record);
  const assistant={...require('../server/signupAssistantVerification').buildExpectedSignupAssistantConfig(
    record,{resourceName:'fixture-agent'}),id:assistantId};
  const patch=require('../server/newSignupAutomaticNotifications').newSignupAutomaticPatch({
    assistant,aiNumber:gate.phoneNumber,direct:true,webhookUrl:'https://fixture.invalid/api/webhooks/voice',
    webhookSecret:'synthetic-voice-route-secret'});
  const selected={...gate,...SAFETY_ROUTE,signupAttemptId:record.signupAttemptId,assistantSnapshot:{...assistant,...patch}};
  rows.clear();
  rows.set('trial-voice-gate:phone-id:'+phoneNumberId,clone(selected));
  rows.set(keys[1],clone(selected));
  const response=await fetch(base+'/api/webhooks/voice',{method:'POST',headers:{
    'content-type':'application/json','x-vapi-secret':'synthetic-voice-route-secret'},
    body:JSON.stringify({message:{type:'assistant-request',call:{id:'synthetic-442',type:'inboundPhoneCall',
      phoneNumberId,customer:{number:'+19055550102'}}}})});
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.assistantId,assistantId);
  require('./helpers/controlled-response-contract').assertControlledResponse(body);
  assert.equal(body.assistantOverrides.model.model,'myaipa-controlled-v1');
});
