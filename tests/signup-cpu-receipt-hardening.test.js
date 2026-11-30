'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const identity=require('../server/signupDashboardIdentity');
const {dashboard}=require('../server/adminSignupTracker');
const {runProvisioningStep,provisioningStateKey}=require('../server/provisioningState');
const {receiptFailureEnvelope,preservePurchaseResult}=require('../server/provisioningResultEvidence');
const {buildIncidentTelegramAlert}=require('../server/incidentAlerts');
const {safeObject}=require('../scripts/inspect-make-scenario');
const {classifyOperationalError}=require('../server/operationalErrorClassifier');
const {preparePurchaseReconciliation}=require('../server/signupPurchaseReconciliationPlan');
const row=i=>({signupAttemptId:'signup_'+i.toString(16).padStart(32,'0'),businessName:'Synthetic '+i,ownerEmail:'owner'+i+'@example.test',ownerPhone:'+12895550101',subscriptionId:'sub_'+i,status:'setup_started'});
function legacyClean(store){const result={...store};for(const [key,candidate]of Object.entries(store)){const owners=Object.entries(store).filter(([,c])=>identity.isBillingAlias(candidate,c));if(owners.length!==1)continue;const [k]=owners[0],c={...result[k]};for(const field of ['subscriptionStatus','paymentMethodReady','trialStartAt','trialEndAt','periodStartAt','periodEndAt','trialUsageGateStatus','trialUsageGateActivatedAt','trialUsageLimitMinutes','trialUsageWarningMinutes','trialUsageCompletionReserveMinutes'])if(c[field]==null&&candidate[field]!=null)c[field]=candidate[field];if(Number.isFinite(Date.parse(candidate.agentRouteBindingVerifiedAt))&&Date.parse(candidate.agentRouteBindingVerifiedAt)>(Date.parse(c.agentRouteBindingVerifiedAt)||0))for(const f of ['agentRouteBindingStatus','agentRouteBindingMode','agentRouteBindingFingerprint','agentRouteBindingVerifiedAt'])if(candidate[f]!=null)c[f]=candidate[f];result[k]=c;delete result[key];}return result;}
test('indexed identity projection matches prior ownership/ambiguity rules and never mutates source',()=>{
 for(let n=1;n<=20;n++){const store=Object.fromEntries(Array.from({length:n},(_,i)=>['r'+i,row(i)]));store.alias={...row(0),signupAttemptId:'',subscriptionStatus:'trialing',agentRouteBindingVerifiedAt:'2026-11-30T00:00:00Z'};if(n%2)store.duplicate={...row(0),signupAttemptId:'signup_'+'f'.repeat(32)};if(n%3===0)store.alias.twilioPhoneNumber='+12895550123';if(n%4===0)store.alias.ownerEmail='different@example.test';const before=JSON.stringify(store),expected=legacyClean(store),lookup=identity.createSignupReminderLookup(store);assert.deepEqual(lookup.store,expected);for(let i=0;i<n;i++){const matches=Object.entries(expected).filter(([,r])=>r.subscriptionId==='sub_'+i);assert.equal(lookup.findKey({subscriptionId:'sub_'+i}),matches.length===1?matches[0][0]:null);}assert.equal(JSON.stringify(store),before);}
});
test('600 simulated customers reuse one lookup; compact projection excludes collapsed evidence',()=>{
 const records=Array.from({length:600},(_,i)=>row(i)),lookup=identity.createSignupReminderLookup(Object.fromEntries(records.map((r,i)=>['r'+i,r])));
 for(let i=0;i<600;i++)assert.equal(lookup.findKey({subscriptionId:'sub_'+i}),'r'+i);
 const compact=dashboard(records,Date.now(),{compact:true}),full=dashboard(records);
 assert.ok(compact.rows.every(r=>!Object.hasOwn(r,'setup')&&!Object.hasOwn(r,'info')));
 assert.ok(JSON.stringify(compact).length<JSON.stringify(full).length/2);
 const ready=dashboard([{...row(1),status:'setup_ready',twilioPhoneNumber:'+12895550123'}],Date.now(),{compact:true}).rows[0];
 assert.equal(ready.stationSummary[0].state,'pending','A saved assignment/ready label is not a verified purchase receipt');
});
function fake(){const rows=new Map();let ordinal=0;const base={findUnique:async({where})=>rows.has(where.key)?{data:structuredClone(rows.get(where.key))}:null,upsert:async({where,create,update})=>{const data=rows.has(where.key)?{...rows.get(where.key),...update.data}:create.data;rows.set(where.key,structuredClone(data));return {data};}};return {rows,prisma:{runtimeStore:base,$transaction:async(fn,options)=>{ordinal++;if(ordinal===3){assert.equal(options.timeout,15000);throw Object.assign(Error('Synthetic completion expired'),{code:'P2028'});}return fn({runtimeStore:base,$queryRaw:async()=>[]});}}};}
test('successful purchase plus failed completion preserves evidence and never purchases twice',async()=>{
 const {rows,prisma}=fake(),key=crypto.randomBytes(32).toString('hex');let buys=0;
 const args={prisma,kind:'twilio-number',idempotencyKey:key,contextHash:'a'.repeat(64),verifyCompleted:async()=>true,execute:async()=>{buys++;return {sid:'PN'+'b'.repeat(32),twilioPhoneNumber:'+12895550123'};}};
 let error;try{await runProvisioningStep(args);}catch(e){error=e;}
 assert.equal(error.code,'P2028');assert.equal(error.resultEvidenceSaved,true);
 assert.equal(receiptFailureEnvelope(error).code,'PROVISIONING_RECEIPT_SAVE_FAILED');assert.equal(classifyOperationalError(error).retryable,false);
 const evidence=[...rows.values()].find(r=>r.providerOutcome==='success_observed');assert.equal(evidence.result.sid,'PN'+'b'.repeat(32));assert.equal(evidence.retryAllowed,false);
 assert.notEqual(rows.get(provisioningStateKey(args.kind,key)).status,'completed');
 await assert.rejects(runProvisioningStep(args),{code:'PROVISIONING_RECONCILIATION_REQUIRED'});assert.equal(buys,1);
});
test('inspector hides connection, signed and observation secrets, including integration-key',()=>{
 const secret='a'.repeat(64),redacted=JSON.stringify(safeObject({headers:['x-myaipa-integration-key','x-provisioning-token','x-myaipa-observation-token'].map(name=>({name,value:secret}))}));assert.ok(!redacted.includes(secret));assert.match(redacted,/redacted/);
 assert.equal(receiptFailureEnvelope(Object.assign(Error('synthetic'),{code:'P2028'})),null);
});

test('failed or late forensic evidence never turns into permission to purchase again',async()=>{
 for(const mode of ['rejected','late']){
  const {prisma}=fake(),base=prisma.runtimeStore.upsert;let release,buys=0;
  prisma.runtimeStore.upsert=args=>args.where.key.includes(':result:')
   ?mode==='rejected'?Promise.reject(Error('Synthetic unavailable evidence store')):new Promise(resolve=>{release=()=>resolve({data:args.create.data});})
   :base(args);
  const args={prisma,kind:'twilio-number',idempotencyKey:crypto.randomBytes(32).toString('hex'),contextHash:'a'.repeat(64),execute:async()=>{buys++;return {sid:'PN'+'b'.repeat(32),twilioPhoneNumber:'+12895550123'};}};
  try{
   await assert.rejects(runProvisioningStep(args),e=>e.code==='P2028'&&e.resultEvidenceSaved===false);
   await assert.rejects(runProvisioningStep(args),{code:'PROVISIONING_RECONCILIATION_REQUIRED'});
   assert.equal(buys,1);
  }finally{release?.();}
 }
 let writes=0;assert.equal(await preservePurchaseResult({prisma:{runtimeStore:{upsert:()=>{writes++;}}},key:'invalid'}),false);assert.equal(writes,0);
});

test('receipt-save diagnosis is explicit in the tracker and constructed Telegram text, with no send',()=>{
 const record={...row(1),status:'setup_error',makeFailedStage:'TWILIO_NUMBER_PURCHASE',makeProviderCode:'PROVISIONING_RECEIPT_SAVE_FAILED'};
 const compact=dashboard([record],Date.now(),{compact:true}).rows[0];
 assert.match(compact.currentStep,/Number purchased · completion receipt save failed/);
 assert.match(compact.nextAction,/Do not buy another number/);
 assert.deepEqual(compact.stationSummary.map(s=>s.id),['number','assistant','texts','activation']);
 assert.equal(compact.stationSummary[0].state,'blocked');
 const classification=classifyOperationalError({providerCode:record.makeProviderCode});
 const text=buildIncidentTelegramAlert({...classification,reasonCode:classification.reasonCode,incidentId:'synthetic-receipt-save',affectedCustomer:'Synthetic Electrical'});
 assert.match(text,/provider succeeded; saving its completion receipt failed/);
 assert.match(text,/do not repeat it/);assert.doesNotMatch(text,/Cause not confirmed|Twilio failed/);
});
test('actual HTTP error handling reports receipt failure without leaking database details',async()=>{
 const f=require('./helpers/provisioning-error-route-fixture').fixture();
 f.ctx.runProvisioningStep=async options=>{await options.execute();throw Object.assign(Error('database detail synthetic-secret'),{code:'P2028',provisioningReceiptSaveFailed:true,resultEvidenceSaved:true});};
 const result=await f.run();assert.equal(result.status,500);assert.equal(result.response.code,'PROVISIONING_RECEIPT_SAVE_FAILED');assert.equal(result.response.databaseCode,'P2028');assert.equal(result.response.retryable,false);assert.equal(result.response.providerOutcome,'success_observed');assert.doesNotMatch(JSON.stringify(result.response),/synthetic-secret/);
 const classification=classifyOperationalError({providerCode:result.response.code});assert.equal(classification.reasonCode,'PROVISIONING_RECEIPT_SAVE_FAILED');assert.equal(classification.retryable,false);
});
test('existing-number preparation is fresh, exact, conflict-free and never authorizes application',()=>{
 const now=Date.now(),scope={attemptId:'signup_'+'a'.repeat(32),numberEnding:'8527',now},e={attempt:scope.attemptId,numberEnding:'8527',checkedAt:new Date(now).toISOString(),sidFingerprint:'b'.repeat(16),purchaseStatus:'processing',exactFriendlyNameMatches:1,exactDashboardRows:1};
 const yes=['readOnly','identityMatches','contextBindingMatches','contextHashMatches','signatureValid','contextLocked','purchaseDispatchRecorded','purchaseContextMatches','inventoryComplete','accountMatches','voiceCapable','smsCapable','sidValid','purchaseLeaseExpired'];for(const k of yes)e[k]=true;
 const no=['contextCompleted','signupClosed','numberAssignmentPresent','assistantReceiptPresent','importReceiptPresent','applied'];for(const k of no)e[k]=false;
 const zero=['otherAttemptNumberReferences','otherDashboardNumberReferences','numberMappingReferences','businessPhoneReferences','purchases','messages'];for(const k of zero)e[k]=0;
 const result=preparePurchaseReconciliation(e,scope);assert.equal(result.prepared,true);assert.equal(result.applyAllowed,false);assert.equal(result.writes,0);
 for(const k of [...yes,...no,...zero])assert.equal(preparePurchaseReconciliation({...e,[k]:undefined},scope).prepared,false,k);
 assert.equal(preparePurchaseReconciliation({...e,checkedAt:new Date(now-6*60000).toISOString()},scope).prepared,false);
 assert.equal(preparePurchaseReconciliation({...e,numberMappingReferences:1},scope).prepared,false);
});
