'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createFixture}=require('./helpers/call-sync-workload-fixture');
const report=require('../server/postCallIntakeReport');
const source=fs.readFileSync(require.resolve('../server/index.js'),'utf8');
const cut=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
test('actual terminal ingestion persists report before alert and only full end reports notify',async()=>{
 const f=createFixture(),calls=[];
 Object.assign(f.context,{mergeVapiEndOfCallReport:m=>m.call,postCallIntakeReport:{...report,queueReportAlert:async a=>{assert.ok(f.rows.get('synthetic-history-0').toolCallSummary.intakeReport);calls.push(a);}},
  USE_DATABASE_OPERATIONAL_STATE:true,TELEGRAM_BOT_TOKEN:'synthetic',TELEGRAM_CHAT_ID:'synthetic',FRONTEND_APP_URL:'https://example.test',
  shouldReportCallSetupFailure:()=>false,safelyNotifyRuntimeFailure:()=>assert.fail('No synthetic notification failure expected')});
 const ingest=vm.runInContext('('+cut('async function ingestVapiEndOfCallReport(','async function syncVapiCalls(')+')',f.context);
 await ingest({type:'hang',call:f.calls[0]});assert.equal(calls.length,0);
 await ingest({type:'end-of-call-report',call:f.calls[0]});assert.equal(calls.length,1);assert.equal(calls[0].businessId,7);
 assert.equal(calls[0].adminUrl,'https://example.test/#/admin?tab=calls');assert.equal(f.counts.requestLinks,2,'Only the existing DB reconciliation ran; no SMS tool replay');
});
test('customer and admin serializers expose projected report but no raw report values after expiry',()=>{
 const r=report.buildIntakeReport({artifact:{messages:[{role:'tool_calls',toolCalls:[{id:'x',function:{name:'manage_testone_request',arguments:JSON.stringify({action:'update',expectedRevision:0,fields:{city:'Private example city'}})}}]},{role:'tool_call_result',toolCallId:'x',result:{ok:true,revision:1,fields:{city:'Private example city'}}}]}},{expiresAt:'2000-01-01T00:00:00Z',now:Date.parse('1999-01-01T00:00:00Z')});
 const call={id:1,toolCallSummary:{intakeReport:r},caller:{}};
 const context={postCallIntakeReport:report,notificationEvidence:()=>({available:false}),EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN:false,EXPOSE_RECORDING_URLS_IN_ADMIN:false,
  getCustomerNotificationSummary:()=>({}),sanitizeCustomerStructuredData:x=>x,buildCustomerCallTimeline:()=>[]};
 for(const [from,to]of [['function sanitizeAdminCall(','function sanitizeAdminLead('],['function sanitizeCustomerCall(','function sanitizeCustomerLead(']]){
  const sanitize=vm.runInNewContext('('+cut(from,to)+')',context),out=sanitize(call);
  assert.equal(out.intakeReport.valuesExpired,true);assert.equal(out.intakeReport.fields.find(f=>f.key==='city').state,'confirmed');assert.ok(!JSON.stringify(out).includes('Private example city'));
 }
});

test('authenticated terminal report with declined texts links one review lead without a send or sync backfill',async()=>{
 const f=createFixture(),stub=require('../scripts/stub-notification-dispatch').createDispatchStub();
 const call={...f.calls[0],type:'inboundPhoneCall',status:'in-progress',endedAt:new Date().toISOString()};
 const existingRequire=f.context.require;
 const log=f.context.logCall;
 Object.assign(f.context,{
   prisma:stub.db,require:name=>name==='./confirmedCallRequest'?require('../server/confirmedCallRequest'):existingRequire(name),
   mergeVapiEndOfCallReport:vm.runInContext('('+cut('function mergeVapiEndOfCallReport(', 'async function upsertVapiCall(')+')',f.context),
   mapVapiStatus:require('../server/voiceCallReliability').mapCallStatus,
   readTrialGateConfiguration:async()=>({...call,status:'active'}),
   logCall:async data=>{const row=await log(data);stub.calls.set(row.id,row);return row;},
   postCallIntakeReport:{...report,queueReportAlert:async()=>({}),deliverQueuedReports:async()=>{}},
   USE_DATABASE_OPERATIONAL_STATE:false,TELEGRAM_BOT_TOKEN:'',TELEGRAM_CHAT_ID:'',FRONTEND_APP_URL:'https://example.test',shouldReportCallSetupFailure:()=>false,
 });
 const ingest=vm.runInContext('('+cut('async function ingestVapiEndOfCallReport(','async function syncVapiCalls(')+')',f.context);
 const message={type:'end-of-call-report',endedReason:'customer-ended-call',call,artifact:{messages:[
  {role:'user',message:'I need a fan repair.'},{role:'bot',message:'May I send texts?'},{role:'user',message:'No texts.'}]}};
 await ingest(message,false);assert.equal(stub.leads.size,0);
 await ingest({...message,type:'hang'},true);assert.equal(stub.leads.size,0);
 assert.equal(f.rows.get(call.id).status,'STARTED');
 await ingest({...message,call:{...call,status:'failed'}},true);
 assert.equal(f.rows.get(call.id).status,'FAILED');
 assert.equal(stub.leads.size,0);
 const result=await ingest(message,true);
 assert.equal(f.rows.get(call.id).status,'COMPLETED');
 assert.equal(result.reviewLead?.state,'review_only');
 assert.equal(result.requestCapture.state,'no_confirmed_request');
 await ingest(message,true);
 assert.equal(stub.leads.size,1);assert.equal(stub.rows.size,1);
 assert.equal([...stub.leads.values()][0].callId,result.localCallId);
});
