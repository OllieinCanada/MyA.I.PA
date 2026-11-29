'use strict';
// Actual middleware/routes, receipt algorithm, journal reader and rendered React
// tracker. Synthetic identities, inert providers and memory stores only.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),Module=require('node:module');
const {EventEmitter}=require('node:events');
const {create}=require('./helpers/purchase-transport-fixture');
const {createProvisioningRequestTrace,signupFingerprint}=require('../server/provisioningRequestTrace');
const {readFailureDiagnosis,registerFailureDiagnosisRoutes}=require('../server/signupFailureDiagnosis');
const {assistantErrorEvidence}=require('../server/signupAssistantError');
const {provisioningErrorEvidence}=require('../server/signupProvisioningError');
const {readSetupEvidence}=require('../server/adminSignupSetup');
const {contextStoreKey}=require('../server/signupProvisioningContext');
const journal=require('../server/signupBugHistory');
const source=fs.readFileSync(require.resolve('../server/index'),'utf8').replace(/\r\n/g,'\n');
const egress=require('../scripts/local-staging-egress').install();
test.after(()=>assert.equal(egress.status().unexpectedOutboundAttempts,0));
const React=Module.createRequire(require.resolve('react-dom/package.json'))('react'),{renderToStaticMarkup}=require('react-dom/server');
const loaded=new Map();
function load(file){const full=path.resolve(__dirname,'../src',file);if(loaded.has(full))return loaded.get(full).exports;
 const code=require('@babel/core').transformFileSync(full,{configFile:false,babelrc:false,presets:[require.resolve('@babel/preset-react')],plugins:[require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 const mod=new Module(full,module);loaded.set(full,mod);mod.filename=full;mod.paths=Module._nodeModulePaths(path.dirname(full));const native=mod.require.bind(mod);
 mod.require=name=>name==='react'?React:name.endsWith('.css')?{}:name.startsWith('.')?load(path.resolve(path.dirname(full),name.endsWith('.js')?name:name+'.js')):native(name);
 mod._compile(code,full);return mod.exports;
}
function fixture(stage='assistant',fault='claim'){
 const f=create(),events=[];let time=0,transactions=0,captures=0,dispatches=0;
 const route=({purchase:'/api/integrations/twilio/purchase-number',assistant:'/api/integrations/vapi/create-signup-assistant',import:'/api/integrations/vapi/import-twilio-number'})[stage];
 const trace=createProvisioningRequestTrace({write:e=>events.push(structuredClone(e)),now:()=>time,getRelease:()=> 'd'.repeat(40)});
 f.ctx.provisioningRequestTrace=trace;f.ctx.assistantErrorEvidence=assistantErrorEvidence;
 f.ctx.provisioningErrorEvidence=provisioningErrorEvidence;
 f.ctx.normalizeVapiImportPhone=v=>/^\+1[2-9]\d{9}$/.test(v||'')?v:'';
 f.ctx.readProvisioningStep=async({kind})=>({key:'synthetic-receipt',data:fault==='prerequisite'?{}:{status:'completed',contextHash:f.payload.provisioning.contextHash,
  result:kind==='twilio-number'?{twilioPhoneNumber:'+12895550123'}:{assistantId:'synthetic-assistant'}}});
 f.ctx.verifyCompletedProvisioningResult=async({result})=>result;
 const prerequisitesStart=source.indexOf('async function requireCompletedProvisioningStage(');
 vm.runInContext(source.slice(prerequisitesStart,source.indexOf('\nasync function verifySavedProvisioningResources(',prerequisitesStart)),f.ctx);
 f.ctx.isTrustedSignupProvisioningCanary=()=>true;f.ctx.isValidEmailAddress=()=>true;
 f.ctx.safelyProvisionIsolatedSmsForSignup=async()=>({healthy:true});
 f.ctx.completeSignupProvisioningContext=async()=>{};
 const original=()=>Object.assign(Error('Transaction expired. The timeout for this transaction was 15000 ms, however 15120 ms passed since the start.'),{code:'P2028',statusCode:503});
 const native=f.shared.claim.prisma.$transaction.bind(f.shared.claim.prisma);
 f.shared.claim.prisma.$transaction=(fn,options)=>{const ordinal=++transactions;return native(async tx=>{
  const value=await fn(tx);
  if(fault==='claim'&&ordinal===1||fault==='completion'&&ordinal===3){time+=15120;throw original();}
  return value;
 },options);};
 const run=f.ctx.runProvisioningStep;
 f.ctx.runProvisioningStep=options=>run({...options,trace:(name,detail)=>{time+=2;options.trace?.(name,detail);}});
 const fakeProvider=async()=>{
  dispatches++;
  if(fault==='provider')throw Object.assign(Error('Synthetic rejected request'),{code:'VAPI_REQUEST_FAILED',providerStatus:400,statusCode:400,
   providerDetail:'assistantId is invalid; '+f.payload.owner.email+' OPAQUE_HEADER_SECRET',providerRequestId:'12345678-1234-4234-8234-123456789abc'});
  if(fault==='timeout')throw Object.assign(Error('Synthetic response lost'),{code:'ETIMEDOUT',statusCode:504});
  return {assistantId:'synthetic-assistant',id:'synthetic-phone',number:'+12895550123',twilioPhoneNumber:'+12895550123',twilioSid:'PN'+'a'.repeat(32)};
 };
 f.ctx.createSignupVapiAssistant=async options=>options.reconcileOnly?null:fakeProvider();
 f.ctx.importTwilioPhoneNumberToVapi=fakeProvider;f.ctx.reconcileVapiPhoneNumberImport=async()=>null;
 f.ctx.purchaseTwilioPhoneNumber=fakeProvider;
 const record=f.ctx.safelyRecordSignupBug;
 f.ctx.safelyRecordSignupBug=async options=>{captures++;if(fault==='journal')throw Object.assign(Error('Synthetic journal unavailable'),{code:'P1001'});return record(options);};
 if(fault==='journal')f.ctx.createSignupVapiAssistant=async options=>options.reconcileOnly?null:Promise.reject(Object.assign(Error('Synthetic original provider timeout'),{code:'ETIMEDOUT',statusCode:504}));
 if(stage!=='purchase'){
  const start=source.indexOf('app.post(\n  "'+route+'",');assert.ok(start>0);
  vm.runInContext(source.slice(start,source.indexOf('\napp.post(',start+1)),f.ctx);
 }
 Object.assign(f.target.record,{status:'setup_error',identityVerified:true,makeFailedStage:stage==='assistant'?'VAPI_ASSISTANT_CREATE':stage==='purchase'?'TWILIO_NUMBER_PURCHASE':'VAPI_NUMBER_IMPORT',makeProviderCode:'PROVIDER_REQUEST_FAILED'});
 return {...f,trace,events,get captures(){return captures;},get dispatches(){return dispatches;},
  async run({badSignature=false,missingPhone=false,bodyChanges={}}={}){
   const req=Object.assign(new EventEmitter(),{method:'POST',path:route,route:{path:route},query:{},
    headers:{'x-myaipa-integration-key':'synthetic-connection-key','x-fixture-secret':'OPAQUE_HEADER_SECRET'},
    body:{...f.defaultBody,assignedPhone:missingPhone?'':'+12895550123',twilioPhoneNumber:'+12895550123',assistantId:'synthetic-assistant',...bodyChanges}});
   if(badSignature)req.body.provisioning={...f.payload.provisioning,authorizationToken:'wrong'};
   let status=200,body;const res=Object.assign(new EventEmitter(),{writableFinished:false,statusCode:200,headers:{},
    setHeader(k,v){this.headers[k]=v;},status(n){status=n;this.statusCode=n;return this;},json(value){body=value;return this;}});
   trace.middleware(req,res,()=>{});
   try{for(const handler of f.handlers()){let passed=false;await handler(req,res,()=>{passed=true;});if(!passed)break;}}
   catch(error){error.telegramIncidentHandled=true;f.errorHandler()(error,req,res,()=>{});}
   await f.settle();res.writableFinished=true;res.emit('finish');return {req,res,status,body};
  },
  async setup(){
   const key=f.payload.provisioning.idempotencyKey;
   f.db.rows.set(contextStoreKey(key),{key:contextStoreKey(key),data:{payload:f.payload,signupEventKey:f.target.attemptId,contextHash:f.payload.provisioning.contextHash},createdAt:new Date(0)});
   for(const [k,v]of f.shared.claim.rows)f.db.rows.set(k,structuredClone(v));
   return readSetupEvidence({prisma:f.db.prisma,listSignups:f.db.listSignups,record:f.target.record});
  }};
}
function markup(f,setup){const Component=load('SignupControlRoom.js').default;const row={...require('../server/adminSignupTracker').trackerRow(f.target.record),setup};return renderToStaticMarkup(React.createElement(Component,{row}));}
test('actual assistant claim failure retains the exact first code, operation, timeout and request ID through journal and rendered tracker',async()=>{
 const f=fixture(),r=await f.run(),d=f.trace.diagnosis(r.req);assert.equal(r.status,503);assert.equal(f.dispatches,0);assert.equal(f.captures,1);
 assert.equal(d.code,'P2028');assert.equal(d.failedOperation,'claim');assert.equal(d.lastCheckpoint,'claim_commit_wait');
 assert.equal(d.timeoutMs,15000);assert.equal(d.driverElapsedMs,15120);assert.equal(d.providerOutcome,'no_dispatch_observed');
 const setup=await f.setup();assert.equal(setup.failureDiagnosis.traceId,d.traceId);assert.equal(setup.failureDiagnosis.code,'P2028');
 const html=markup(f,setup);for(const text of ['Recorded failure','P2028','claim commit wait','15000 ms timeout',d.traceId,'No automatic retry'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/OPAQUE_HEADER_SECRET|fixture@example/);
});
test('actual input-validation and prerequisite failures name their exact step without fake provider dispatch',async()=>{
 for(const fault of ['phone','prerequisite']){
  const f=fixture('assistant',fault),r=await f.run({missingPhone:fault==='phone'}),d=f.trace.diagnosis(r.req);
  assert.equal(f.dispatches,0);assert.equal(d.lastCheckpoint,fault==='phone'?'phone_validation_started':'prerequisite_validation_started');
  const setup=await f.setup();assert.equal(setup.failureDiagnosis.code,fault==='phone'?'ASSIGNED_PHONE_REQUIRED':'PROVISIONING_STAGE_DEPENDENCY_MISSING');
  assert.ok(markup(f,setup).includes(setup.failureDiagnosis.code));
 }
});
test('actual Vapi rejection and import timeout preserve provider evidence without turning uncertain failures into retries',async()=>{
 for(const [stage,fault,code]of [['assistant','provider','VAPI_REQUEST_FAILED'],['import','timeout','ETIMEDOUT']]){
  const f=fixture(stage,fault),r=await f.run(),d=f.trace.diagnosis(r.req);assert.equal(f.dispatches,1);assert.equal(f.captures,1);
  assert.equal(d.code,code);assert.equal(d.providerOutcome,'uncertain');const setup=await f.setup();
  assert.equal(setup.failureDiagnosis.traceId,d.traceId);const html=markup(f,setup);assert.ok(html.includes(code));
  assert.doesNotMatch(JSON.stringify(f.events)+JSON.stringify(setup),/OPAQUE_HEADER_SECRET|private.example|fixture@example/);
  if(fault==='provider'){assert.equal(d.httpStatus,400);assert.ok(html.includes('assistantId is invalid'));assert.ok(html.includes(d.providerRequestId));}
 }
});
test('a database failure after a fake provider response is diagnosed as saving the result, not as provider rejection',async()=>{
 const f=fixture('assistant','completion'),r=await f.run(),d=f.trace.diagnosis(r.req);
 assert.equal(f.dispatches,1);assert.equal(d.failedOperation,'complete');assert.equal(d.lastCheckpoint,'complete_commit_wait');
 assert.equal(d.providerOutcome,'response_received');assert.equal(d.code,'P2028');assert.ok(markup(f,await f.setup()).includes('A provider response was observed'));
});
test('journal failure leaves the original exact error in the independent trace and admin-only temporary tracker evidence',async()=>{
 const f=fixture('assistant','journal'),r=await f.run(),d=f.trace.diagnosis(r.req);assert.equal(d.code,'ETIMEDOUT');assert.equal(f.captures,1);
 const independent=f.events.find(e=>e.phase==='failed');assert.equal(independent.failureDiagnosis.traceId,d.traceId);assert.equal(independent.failureDiagnosis.code,'ETIMEDOUT');
 const events=f.trace.recentDiagnosis(f.target.attemptId,require('../server/signupBusinessIdentity').signupBusinessKey(f.target.record));assert.equal(events.length,1);
 assert.match(events[0].redactedDetail,/Synthetic original provider timeout/);assert.equal(independent.failureDiagnosis.redactedDetail,undefined);
 const Detail=load('SignupFailureDiagnosis.js').FailureDiagnosisDetail,html=renderToStaticMarkup(React.createElement(Detail,{diagnosis:events[0],temporary:true}));
 assert.match(html,/ETIMEDOUT|temporary server evidence/);assert.match(html,/disappears on restart/);assert.ok(html.includes(d.traceId));
 assert.match(html,/Synthetic original provider timeout/);
});

test('actual purchase claim failure reaches the exact signup tracker with no fake purchase',async()=>{
 const f=fixture('purchase','claim'),r=await f.run();let reads=0;
 const findMany=f.db.prisma.runtimeStore.findMany;
 f.db.prisma.runtimeStore.findMany=async(...args)=>{reads++;return findMany(...args);};
 const setup=await f.setup();assert.equal(reads,1,'Legacy and source panels share one journal read');
 assert.equal(f.dispatches,0);assert.equal(f.captures,1);assert.equal(setup.failureDiagnosis.stage,'purchase');
 assert.equal(setup.failureDiagnosis.traceId,f.trace.diagnosis(r.req).traceId);
 assert.match(markup(f,setup),/P2028/);assert.match(markup(f,setup),/claim commit wait/);
});

test('actual request inputs survive journal and rendered tracker, with no secrets or invented Make runtime evidence',async()=>{
 const f=fixture('purchase','claim'),r=await f.run({bodyChanges:{region:'QC',voiceUrl:'https://private.example/hook?token=OPAQUE_HEADER_SECRET'}});
 assert.equal(f.dispatches,0);const setup=await f.setup(),d=setup.failureDiagnosis;
 assert.equal(d.inputComparison.rows.find(row=>row.key==='region').comparison,'mismatch');
 assert.equal(d.inputComparison.rows.find(row=>row.key==='connectionKey').comparison,'accepted');
 assert.equal(d.inputComparison.rows.find(row=>row.key==='authorizationToken').comparison,'accepted');
 const html=markup(f,setup);for(const text of ['What information reached each step?','QC','Does not match','Signed signup','Make runtime inputs: not captured'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(JSON.stringify(setup)+html,/OPAQUE_HEADER_SECRET|private\.example|fixture@example|authorizationToken":"[a-f0-9]{64}/);
 assert.equal(d.traceId,f.trace.diagnosis(r.req).traceId);
});

test('actual assistant prerequisite mismatch is saved before failure and never claims another provider operation',async()=>{
 const f=fixture('assistant','claim'),r=await f.run({bodyChanges:{assignedPhone:'+13655550123'}}),setup=await f.setup();
 assert.equal(f.dispatches,0);assert.equal(setup.failureDiagnosis.code,'PROVISIONING_STAGE_RESULT_MISMATCH');
 const row=setup.failureDiagnosis.inputComparison.rows.find(row=>row.key==='assignedPhone');
 assert.equal(row.comparison,'mismatch');assert.equal(row.expectedSource,'purchase_receipt');assert.equal(row.received,'•••• 0123');
 assert.match(markup(f,setup),/Saved purchase receipt/);assert.equal(f.trace.diagnosis(r.req).inputComparison.rows.find(row=>row.key==='assignedPhone').comparison,'mismatch');
});

test('actual import callback identifies a mismatched assistant from the existing receipt without importing or sending',async()=>{
 const f=fixture('import','claim');await f.run({bodyChanges:{assistantId:'different-private-assistant'}});const setup=await f.setup();
 assert.equal(f.dispatches,0);assert.equal(setup.failureDiagnosis.code,'PROVISIONING_STAGE_RESULT_MISMATCH');
 const row=setup.failureDiagnosis.inputComparison.rows.find(row=>row.key==='assistantId');
 assert.equal(row.expectedSource,'assistant_receipt');assert.equal(row.comparison,'mismatch');
 assert.doesNotMatch(markup(f,setup),/different-private-assistant/);assert.match(markup(f,setup),/Number connection callback/);
});

test('rejected-signature input snapshot remains unlinked without publishing the supplied credential',async()=>{
 const f=fixture();const r=await f.run({badSignature:true});assert.equal(f.dispatches,0);const d=f.trace.diagnosis(r.req);
 assert.equal(d.inputComparison.rows.find(row=>row.key==='authorizationToken').comparison,'rejected');
 assert.deepEqual(f.trace.recentInputs(f.target.attemptId,f.payload.provisioning.idempotencyKey),[]);
 const history=await journal.listSignupBugs({prisma:f.db.prisma,listSignups:f.db.listSignups});
 assert.equal(history.events[0].signupAttemptId,null);assert.equal(history.events[0].failureDiagnosis.inputComparison.rows.find(row=>row.key==='authorizationToken').comparison,'rejected');
});

test('a newer temporary source error is not hidden by an older durable diagnosis',()=>{
 const select=load('SignupFailureDiagnosis.js').selectFailureDiagnosis;
 const saved={code:'P2028',capturedAt:'2026-11-28T10:00:00Z'},later={code:'ETIMEDOUT',capturedAt:'2026-11-28T10:01:00Z'};
 assert.deepEqual(select(saved,later),{diagnosis:later,temporary:true});
 assert.deepEqual(select(later,saved),{diagnosis:later,temporary:false});
 assert.deepEqual(select(saved,{...later,capturedAt:null}),{diagnosis:saved,temporary:false});
});

test('temporary evidence is bounded, expires, survives no restart, and cannot be mutated by its reader',()=>{
 let clock=1000;const trace=createProvisioningRequestTrace({write(){},now:()=>clock,wallNow:()=>clock});
 const key='a'.repeat(64),proof={idempotencyKey:key,contextHash:'b'.repeat(64)},attempt='signup_'+'c'.repeat(32);
 for(let i=0;i<105;i++){
  const req=Object.assign(new EventEmitter(),{method:'POST',path:'/api/integrations/vapi/create-signup-assistant',query:{}});
  trace.middleware(req,Object.assign(new EventEmitter(),{setHeader(){}}),()=>{});trace.verifiedProof(req,proof);trace.bindSignup(req,attempt);
  trace.failure(req,{code:i===104?'ETIMEDOUT':'P2028'});clock++;
 }
 const rows=trace.recentDiagnosis(attempt,key);assert.equal(rows.length,100);assert.equal(rows[0].code,'ETIMEDOUT');
 rows[0].code='FORGED';assert.equal(trace.recentDiagnosis(attempt,key)[0].code,'ETIMEDOUT');
 assert.deepEqual(createProvisioningRequestTrace().recentDiagnosis(attempt,key),[]);
 clock+=30*60*1000+1;assert.deepEqual(trace.recentDiagnosis(attempt,key),[]);
});

test('receipt observer failures preserve the original error and cannot dispatch or retry',async()=>{
 const {runProvisioningStep}=require('../server/provisioningState'),{memoryDb}=require('./helpers/twilio-status-memory-db');
 for(const observer of [()=>{throw Error('Synthetic broken observer');},()=>Promise.reject(Error('Synthetic broken observer'))]){
  const db=memoryDb();let dispatches=0;const original=Object.assign(Error('Synthetic provider response lost'),{code:'ETIMEDOUT'});
  const input={prisma:db.prisma,kind:'vapi-assistant',idempotencyKey:'synthetic-observer',contextHash:'synthetic-context',trace:observer,onFailure:observer,
   execute:async()=>{dispatches++;throw original;}};
  await assert.rejects(runProvisioningStep(input),e=>e===original);
  await assert.rejects(runProvisioningStep(input),{code:'PROVISIONING_RECONCILIATION_REQUIRED'});assert.equal(dispatches,1);
 }
});
test('forged signatures and changed business identity cannot obtain another signup’s temporary diagnosis',async()=>{
 const f=fixture(),r=await f.run({badSignature:true});assert.equal(r.status,401);assert.equal(f.dispatches,0);
 const key=require('../server/signupBusinessIdentity').signupBusinessKey(f.target.record);assert.deepEqual(f.trace.recentDiagnosis(f.target.attemptId,key),[]);
 const valid=fixture();await valid.run();assert.deepEqual(valid.trace.recentDiagnosis(valid.target.attemptId,'f'.repeat(64)),[]);
 assert.deepEqual(valid.trace.recentDiagnosis('signup_'+'f'.repeat(32),key),[]);
});
test('first failure survives later generic errors; SQLSTATE and causal codes are fixed-schema and cannot expose raw SQL or credentials',()=>{
 let time=0;const trace=createProvisioningRequestTrace({write(){},now:()=>time}),req=Object.assign(new EventEmitter(),{path:'/api/integrations/twilio/purchase-number',method:'POST',query:{}}),res=Object.assign(new EventEmitter(),{setHeader(){}});
 trace.middleware(req,res,()=>{});trace.databaseCheckpoint(req,'claim_transaction_wait',{timeoutMs:15000});time=7;trace.databaseCheckpoint(req,'claim_transaction_admitted');trace.databaseCheckpoint(req,'claim_lock_wait');time=100;
 trace.failure(req,Object.assign(Error('RAW_SECRET_SQL'),{code:'P2010',meta:{code:'55P03',query:'RAW_SECRET_SQL'}}));const original=trace.diagnosis(req);
 assert.equal(original.sqlState,'55P03');assert.equal(original.poolWaitMs,7);assert.equal(original.failedOperation,'claim');
 trace.failure(req,{code:'MAKE_SIGNUP_FAILED',message:'different'});assert.deepEqual(trace.diagnosis(req),original);
 assert.doesNotMatch(JSON.stringify(original),/RAW_SECRET_SQL/);
 const copy=readFailureDiagnosis({...original,message:'RAW_SECRET_SQL',providerRequestId:'RAW_SECRET_SQL',unknown:'RAW_SECRET_SQL'});assert.doesNotMatch(JSON.stringify(copy),/RAW_SECRET_SQL/);
});
test('temporary fallback route requires admin, exact current identity and no database/provider access',async()=>{
 const f=fixture();await f.run();let handler,reads=0,admin;
 registerFailureDiagnosisRoutes({app:{get:(_path,...all)=>{admin=all[0];handler=all[1];}},requireAdmin:(_req,res,next)=>res.status(401).json({error:'Admin required'}),
  readRecords:()=>{reads++;return f.db.records;},trace:f.trace});
 const req={params:{attemptId:f.target.attemptId}},res={statusCode:200,setHeader(){},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};
 admin(req,res,()=>{throw Error('No anonymous admission');});assert.equal(res.statusCode,401);assert.equal(reads,0);
 res.statusCode=200;handler(req,res);assert.equal(res.body.readOnly,true);assert.equal(res.body.events.length,1);assert.equal(res.body.durable,false);
 f.target.record.businessName='Changed business';handler(req,res);assert.equal(res.body.events.length,0);
});
