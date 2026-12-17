'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {project,safeProjection,renderedPageCount}=require('../server/callAuditVerification');
const {inspectCallRecord,makeReferences}=require('../server/callRecordVerification');
const {safeReport,publicSummary}=require('../scripts/verify-saved-call-record');
const {receiptKey}=require('../server/twilioStatusInbox');
const id='12345678-1234-7000-8000-123456789abc',query=makeReferences(id,57),sid=leg=>'SM'+leg.repeat(32);
function sample(){return{id:11,businessId:57,externalId:id,toolCallSummary:{results:[{name:'send_call_summaries_synthetic',owner:{sent:true,messageIdSet:true,messageId:sid('a')},customer:{sent:true,messageIdSet:true,messageId:sid('b')}}],intakeReport:{audit:{version:1,frames:[{text:'PRIVATE_CALLER_WORDS'}],captures:[{name:'manage_testone_request',arguments:{fields:{name:'PRIVATE_NAME'}},result:{ok:true,ready:true,callbackNumberConfirmed:true},database:{revision:4,fields:{city:'PRIVATE_CITY'}}}],findings:[{code:'SAVE_DATABASE_VERIFIED',status:'pass'}]},telegram:{state:'queued',pdf:{deliveryState:'accepted',providerMessageId:22,documentAcknowledged:true,pageCount:1,byteCount:4000,contentSha256:'a'.repeat(64)}}}}};}
test('page count checks the generated page tree and ignores PDF terms in caller words',()=>{
 const document=(count,leaves)=>Buffer.from([
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count '+count+' >>',
  ...Array(leaves).fill('<< /Type /Page /Parent 2 0 R >>'),
  'BT (caller said /Type /Page and /Count 99) Tj ET',
 ].join('\n'));
 assert.equal(renderedPageCount(document(2,2)),2);
 assert.equal(renderedPageCount(document(2,1)),null);
 assert.equal(renderedPageCount(document(2.5,2)),null);
 assert.equal(renderedPageCount(document(4,4)),null);
});
test('projection reports stored evidence without any words, values, recipient or provider identifiers',()=>{
 const s=sample();s.notificationEvidence={owner:{state:'delivered'},customer:{state:'accepted'}};const out=project(s);
 assert.equal(out.intakeState,'ready');assert.equal(out.callbackAnswer,'confirmed');assert.equal(out.ownerText,'delivered');assert.equal(out.callerText,'accepted');assert.equal(out.databaseSnapshots,1);assert.equal(out.verifiedSaveSnapshots,1);assert.equal(out.pdfFileAcknowledged,true);assert.equal(out.pdfOnePage,true);assert.equal(out.pdfByteCount,4000);
 assert.doesNotMatch(JSON.stringify(out),/PRIVATE|SMaaaa|providerMessageId|contentSha256|"id"|businessId/);
});
test('accepted sends and incomplete or old PDF acknowledgements remain distinguishable from delivery',()=>{
 const s=sample();s.toolCallSummary.intakeReport.telegram.pdf={deliveryState:'accepted',providerMessageId:22};const out=project(s);
 assert.equal(out.pdfFileAcknowledged,false);assert.equal(out.pdfOnePage,false);assert.equal(out.ownerText,'unknown');assert.equal(out.callerText,'unknown');
 const missing=project(null);assert.equal(missing.reportSaved,false);assert.equal(missing.intakeState,'unknown');assert.equal(missing.pdfState,'not_requested');
});
test('safe projection rejects unknown fields, arbitrary strings, invalid counters and false PDF proof',()=>{
 const p=project(sample());for(const bad of [{...p,secret:'PRIVATE_TOKEN'},{...p,ownerText:'PRIVATE_NUMBER'},{...p,pdfByteCount:1e9},{...p,pdfState:'pending'},{...p,pdfByteCount:0}])assert.throws(()=>safeProjection(bad));
});
test('exact business and canonical call checks precede the audit read; receipt lookup stays in the read-only transaction',async()=>{
 const commands=[],reads=[],now=new Date(),s=sample(),row={id:11,externalId:id,businessId:57,callerId:2,status:'COMPLETED',durationSec:10,startedAt:new Date(now-10000),endedAt:now,endedReason:'customer-ended-call',twilioCallSid:'CA'+'c'.repeat(32)};
 const tx={$executeRawUnsafe:async q=>commands.push(q),call:{findMany:async()=>[row],count:async()=>1,findFirst:async arg=>{reads.push(arg);assert.deepEqual(arg.where,{id:11,businessId:57,externalProvider:'vapi',externalId:id});return s;}},runtimeStore:{findMany:async arg=>{
  assert.ok(arg.where.key.in.length<=20);return['a','b'].map(leg=>{const receipt={MessageSid:sid(leg),MessageStatus:'delivered'};return{key:receiptKey(receipt),data:{receipt,receivedAt:Date.now()}};});}}};
 const prisma={$transaction:async fn=>fn(tx)};
 const out=await inspectCallRecord({prisma,query,now,includeAudit:true});assert.equal(out.savedRecordVerified,true);assert.equal(out.auditVerification.ownerText,'delivered');assert.equal(out.auditVerification.callerText,'delivered');assert.equal(reads.length,1);
 assert.deepEqual(commands,['SET TRANSACTION READ ONLY',"SET LOCAL statement_timeout = '1500ms'"]);
 const publicOut=publicSummary(safeReport(out,query.callRef));assert.equal(publicOut.auditVerification.pdfFileAcknowledged,true);assert.doesNotMatch(JSON.stringify(publicOut),/PRIVATE|12345678|SMaaaa|[a-f0-9]{64}/);
 row.businessId=99;reads.length=0;const denied=await inspectCallRecord({prisma,query,now,includeAudit:true});assert.equal(denied.auditVerification,undefined);assert.equal(reads.length,0);
});
test('the original verification response stays compatible unless audit inspection is requested',async()=>{
 const now=new Date(),row={id:11,externalId:id,businessId:57,callerId:2,status:'COMPLETED',durationSec:10,startedAt:new Date(now-10000),endedAt:now,endedReason:'customer-ended-call',twilioCallSid:'CA'+'c'.repeat(32)};
 const out=await inspectCallRecord({query,now,prisma:{$transaction:async fn=>fn({$executeRawUnsafe:async()=>{},call:{findMany:async()=>[row],count:async()=>1,findFirst:async()=>assert.fail('No optional audit read without request')}})}});
 assert.equal(out.auditVerification,undefined);assert.equal(out.savedRecordVerified,true);
});
