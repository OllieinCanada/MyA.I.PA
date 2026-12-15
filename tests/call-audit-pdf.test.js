'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const audit=require('../server/callConversationAudit'),pdf=require('../server/callAuditPdf'),reports=require('../server/postCallIntakeReport');
const {processTelegramOutboxDb}=require('../server/telegramOutboxRepository');
const {receiptKey}=require('../server/twilioStatusInbox');
function fixture({clean=false}={}){
 const now=Date.now(),provider={id:'synthetic-pdf-call',assistantId:'synthetic-assistant',phoneNumberId:'synthetic-phone',customer:{number:'+19055550102'},startedAt:new Date(now-60000).toISOString(),
  artifact:{messages:[{role:'user',message:'My ceiling fan is not working.'}]}};
 const journal={version:1,businessId:7,binding:audit.binding(provider),expiresAt:now+3600000,frames:audit.eventsFrom(provider.artifact.messages),captures:[{
  id:'synthetic-save',name:clean?'synthetic_read':'manage_testone_request',toolCallId:'synthetic-tool',arguments:{action:'update',fields:clean?{}:{rawPhoneNumber:'not a valid intake field'}},
  intakeSchema:require('../server/testoneRequestRecord').toolDefinition().function.parameters,result:clean?{ok:true}:{ok:false,errorCode:'notification_record_arguments_invalid'},inputHistory:[],database:null}]};
 let call={id:11,businessId:7,externalProvider:'vapi',externalId:provider.id,endedAt:new Date(now).toISOString(),
  toolCallSummary:{intakeReport:{version:1,events:[],containsValues:true,audit:audit.buildAudit(provider,{businessId:7,journal})}}};
 const rows=new Map(),receipts=new Map();let conflict=false;
 const clone=structuredClone;
 const match=(row,where)=>row.id===where.id&&(!where.businessId||row.businessId===where.businessId)&&(!where.status||typeof where.status!=='string'||row.status===where.status)&&(!where.claimToken||row.claimToken===where.claimToken)
  &&(!where.OR||where.OR.some(w=>w.status?.in?w.status.in.includes(row.status)&&row.nextAttemptAt<=w.nextAttemptAt.lte:row.status==='PROCESSING'&&row.leaseExpiresAt<=w.leaseExpiresAt.lte));
 const db={call:{findFirst:async({where})=>call.id===where.id&&call.businessId===where.businessId?clone(call):null,findMany:async()=>[clone(call)],
  updateMany:async({where,data})=>{if(conflict||call.id!==where.id||call.businessId!==where.businessId||JSON.stringify(call.toolCallSummary)!==JSON.stringify(where.toolCallSummary.equals))return{count:0};call={...call,...clone(data)};return{count:1};}},
  runtimeStore:{findMany:async({where})=>[...receipts.values()].filter(r=>where.key.in.includes(r.key))},
  telegramOutboxMessage:{findUnique:async({where})=>clone([...rows.values()].find(r=>where.id?r.id===where.id:r.dedupeHash===where.dedupeHash)||null),
   count:async({where})=>[...rows.values()].filter(r=>where.status.in.includes(r.status)).length,
   create:async({data})=>{const row={attempts:0,status:'PENDING',createdAt:new Date(now),...clone(data)};rows.set(row.id,row);return clone(row);},
   findMany:async({where={},skip=0,take=100}={})=>[...rows.values()].filter(r=>(!where.id?.in||where.id.in.includes(r.id))&&(!where.OR||match(r,{id:r.id,OR:where.OR}))&&(!where.status||r.status===where.status)).slice(skip,skip+take).map(row=>clone(row)),
   updateMany:async({where,data})=>{const row=rows.get(where.id);if(!row||!match(row,where))return{count:0};rows.set(row.id,{...row,...clone(data)});return{count:1};},
   deleteMany:async({where})=>{let count=0;for(const id of where.id.in)if(rows.delete(id))count++;return{count};}},
  $transaction:async fn=>{const before=clone(call),saved=clone(rows);try{return await fn(db);}catch(e){call=before;rows.clear();for(const [k,v]of saved)rows.set(k,v);throw e;}}};
 return{db,now,rows,receipts,get call(){return call;},conflict:()=>{conflict=true;},args:()=>({prisma:db,callId:11,businessId:7,configured:true,adminUrl:'https://example.test/#/admin?tab=calls'})};
}
const accepted=async(_url,request)=>({ok:true,status:200,json:async()=>({ok:true,result:{message_id:92,chat:{id:'synthetic-chat'},...(request.body.has('document')?{document:{file_id:'synthetic-file'}}:{})}})});
const isPdf=request=>request.body.has('document')&&request.body.get('document').name.endsWith('.pdf');
const options=f=>({token:'synthetic-token',chatId:'synthetic-chat',now:f.now+1000});
function connectedDemo(scenario){
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'telegram-connected-'));
 try{
  const run=require('node:child_process').spawnSync(process.execPath,['scripts/replay-controlled-voice.js','--scenario='+scenario,'--out='+dir],{cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:15000});
  assert.equal(run.status,0,run.stderr);return JSON.parse(fs.readFileSync(path.join(dir,'full-record.json'))).audit;
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('connected rejection PDF and full transcript record are separately attached once through the real outbox serializer',async()=>{
 const f=fixture(),a=connectedDemo('timeline-rejection');
 f.call.externalId=a.call.providerCallId;f.call.endedReason=a.call.endedReason;f.call.status='FAILED';f.call.toolCallSummary.intakeReport.audit=a;
 const queued=await reports.queueReportAlert(f.args());assert.equal(queued.pendingIds.length,3);
 const sent=[];
 await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:async(url,request)=>{
  if(url.endsWith('/sendDocument')){
   const document=request.body.get('document'),body=Buffer.from(await document.arrayBuffer()).toString();sent.push(document.name);
   if(isPdf(request)){assert.match(body,/CONNECTED TIMELINE/);assert.match(body,/Expected:/);assert.match(body,/Not attempted/);assert.match(body,/\/Subtype \/Link/);}
   else{assert.match(body,/Connected event timeline/);assert.match(body,/controlled_answer_question_mismatch/);assert.match(body,/"text": "No\."/);assert.match(body,/"requestType": "installation"/);assert.match(body,/Original input histories/);}
  }return accepted(url,request);
 }});
 assert.deepEqual(sent.sort(),['call-11-issue.pdf','call-11-record.txt']);
 const timeline=require('../server/callEventTimeline').project(audit.exportAudit(f.call));
 assert.equal(timeline.delivery.telegram.pdf.documentAcknowledged,true);assert.equal(timeline.delivery.telegram.record.documentAcknowledged,true);
 await reports.queueReportAlert(f.args());assert.equal(f.rows.size,3);
});
test('a clean future controlled call also queues the connected PDF and its full record, without backfilling old markers',async()=>{
 const f=fixture({clean:true}),a=connectedDemo('timeline-success');
 f.call.externalId=a.call.providerCallId;f.call.status='COMPLETED';f.call.endedReason='customer-ended-call';f.call.toolCallSummary.intakeReport.audit=a;
 assert.equal(audit.exportAudit(f.call).findings.filter(f=>f.status!=='pass').length,0);
 await reports.queueReportAlert(f.args());assert.equal(f.rows.size,3);
 f.rows.clear();delete f.call.toolCallSummary.intakeReport.telegram.record;
 await reports.queueReportAlert(f.args());assert.equal(f.rows.size,0);
});
test('a problem queues metadata, one PDF and a full record; replay cannot duplicate them',async()=>{
 const f=fixture(),first=await reports.queueReportAlert(f.args());assert.equal(f.rows.size,3);assert.equal(first.pendingIds.length,3);assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'pending');
 f.rows.clear();await reports.queueReportAlert(f.args());assert.equal(f.rows.size,0);
 const clean=fixture({clean:true});await reports.queueReportAlert(clean.args());assert.equal(clean.rows.size,1);assert.equal(clean.call.toolCallSummary.intakeReport.telegram.pdf,undefined);
});
test('a failed custom reply queues the PDF and full record even when no intake tool was rejected',async()=>{
 const f=fixture({clean:true});f.call.status='FAILED';f.call.endedReason='call.in-progress.error-providerfault-custom-llm-llm-failed';
 assert.equal(audit.exportAudit(f.call).assessment.status,'needs_attention');
 await reports.queueReportAlert(f.args());assert.equal(f.rows.size,3);
 assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'pending');
 assert.equal(f.call.toolCallSummary.intakeReport.telegram.record.deliveryState,'pending');
 f.rows.clear();await reports.queueReportAlert(f.args());assert.equal(f.rows.size,0);
});
test('outbox claims serialize concurrent sends; the attachment is an actual PDF accepted for the configured chat',async()=>{
 const f=fixture();await reports.queueReportAlert(f.args());const sends=[];
 const fetchImpl=async(url,request)=>{sends.push(url);if(url.endsWith('/sendDocument')){
  const blob=request.body.get('document');if(isPdf(request)){assert.equal(blob.type,'application/pdf');assert.equal(blob.name,'call-11-issue.pdf');assert.match(Buffer.from(await blob.arrayBuffer()).toString(),/^%PDF-1.4/);}
  else{assert.equal(blob.type,'text/plain');assert.equal(blob.name,'call-11-record.txt');assert.match(await blob.text(),/Spoken exchange/);assert.match(await blob.text(),/ceiling fan/);}
  assert.equal(request.body.get('chat_id'),'synthetic-chat');assert.ok(request.signal);assert.equal(request.headers,undefined);
 }return accepted(url,request);};
 await Promise.all([processTelegramOutboxDb(f.db,{...options(f),fetchImpl}),processTelegramOutboxDb(f.db,{...options(f),fetchImpl})]);
 assert.equal(sends.filter(s=>s.endsWith('/sendDocument')).length,2);assert.equal(sends.length,3);
 const marker=f.call.toolCallSummary.intakeReport.telegram.pdf;assert.equal(marker.deliveryState,'accepted');assert.equal(marker.providerMessageId,92);
});
test('lost replies and reclaimed interrupted document attempts never resend a possibly accepted PDF',async()=>{
 for(const interrupted of [false,true]){
  const f=fixture();await reports.queueReportAlert(f.args());const marker=f.call.toolCallSummary.intakeReport.telegram.pdf;
  if(interrupted){marker.deliveryState='attempting';const row=f.rows.get(marker.outboxId);row.status='PROCESSING';row.leaseExpiresAt=new Date(f.now-1);}
  let sends=0;const fetchImpl=async(url,request)=>{if(url.endsWith('/sendDocument')&&isPdf(request)){sends++;throw Object.assign(Error('synthetic timeout'),{name:'TimeoutError'});}return accepted(url,request);};
  await processTelegramOutboxDb(f.db,{...options(f),fetchImpl});await processTelegramOutboxDb(f.db,{...options(f),now:f.now+3600000,fetchImpl});
  await reports.queueReportAlert(f.args());assert.equal(sends,interrupted?0:1);assert.equal(f.rows.get(marker.outboxId).status,'FAILED');
 }
});
test('a definite rate-limit refusal can retry, but a missing document or mismatched chat reply is unconfirmed',async()=>{
 const f=fixture();await reports.queueReportAlert(f.args());let rejected=true,documents=0;
 const fetchImpl=async(url,request)=>{if(url.endsWith('/sendDocument')&&isPdf(request)){documents++;if(rejected)return{ok:false,status:429,json:async()=>({ok:false,parameters:{retry_after:120}})};}return accepted(url,request);};
 await processTelegramOutboxDb(f.db,{...options(f),fetchImpl});assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'pending');rejected=false;
 await processTelegramOutboxDb(f.db,{...options(f),now:f.now+122000,fetchImpl});assert.equal(documents,2);assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'accepted');
 for(const result of [{message_id:2,chat:{id:'another-chat'},document:{file_id:'other'}},{message_id:2,chat:{id:'synthetic-chat'}}]){
  const a=fixture();await reports.queueReportAlert(a.args());await processTelegramOutboxDb(a.db,{...options(a),fetchImpl:async(url,request)=>url.endsWith('/sendDocument')?{ok:true,status:200,json:async()=>({ok:true,result})}:accepted(url,request)});
  assert.equal(a.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'unconfirmed');
 }
});
test('wrong scope and a failed queue transaction cannot expose a PDF or leave a queued marker',async()=>{
 const f=fixture();f.conflict();await assert.rejects(reports.queueReportAlert(f.args()));assert.equal(f.rows.size,0);assert.equal(f.call.toolCallSummary.intakeReport.telegram,undefined);
 const a=fixture();await reports.queueReportAlert(a.args());a.call.toolCallSummary.intakeReport.telegram.pdf.businessId=8;let docs=0;
 await processTelegramOutboxDb(a.db,{...options(a),fetchImpl:async(url,request)=>{if(url.endsWith('/sendDocument')&&isPdf(request))docs++;return accepted(url,request);}});assert.equal(docs,0);
});
test('a later failed carrier receipt attaches one PDF to a live report that was previously clear',async()=>{
 const f=fixture({clean:true});await reports.queueReportAlert(f.args());const sid='SM'+'a'.repeat(32),receipt={MessageSid:sid,MessageStatus:'failed',ErrorCode:'30003'};
 f.call.toolCallSummary.results=[{name:'send_call_summaries_synthetic',ok:true,owner:{sent:true,attempted:true,messageIdSet:true,messageId:sid}}];
 const key=receiptKey(receipt);f.receipts.set(key,{key,data:{receipt,receivedAt:f.now}});
 const alerts=await reports.queueReceiptFailureReports({...f.args(),receipt});assert.equal(alerts.length,1);const markers=f.call.toolCallSummary.intakeReport.telegram.pdfReceipts;assert.equal(Object.keys(markers).length,1);assert.equal(f.rows.size,3);
 let sent=0;await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:async(url,request)=>{if(url.endsWith('/sendDocument')&&isPdf(request)){sent++;assert.match(Buffer.from(await request.body.get('document').arrayBuffer()).toString(),/error 30003/);}return accepted(url,request);}});assert.equal(sent,1);assert.equal(Object.values(f.call.toolCallSummary.intakeReport.telegram.pdfReceipts)[0].deliveryState,'accepted');
 await reports.queueReceiptFailureReports({...f.args(),receipt});assert.equal(f.rows.size,3);
 const historical=fixture({clean:true});assert.deepEqual(await reports.queueReceiptFailureReports({...historical.args(),receipt}),[]);
});
test('a failed receipt can produce an updated one-page file even when the initial issue PDF was already sent',async()=>{
 const f=fixture();await reports.queueReportAlert(f.args());await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:accepted});
 const sid='SM'+'b'.repeat(32),receipt={MessageSid:sid,MessageStatus:'undelivered',ErrorCode:'30005'},key=receiptKey(receipt);
 f.call.toolCallSummary.results=[{name:'send_call_summaries_synthetic',ok:true,customer:{sent:true,messageIdSet:true,messageId:sid}}];f.receipts.set(key,{key,data:{receipt,receivedAt:f.now}});
 const [alert]=await reports.queueReceiptFailureReports({...f.args(),receipt});assert.equal(alert.pendingIds.length,2);assert.equal(f.rows.size,5);
 const enriched=(await require('../server/callNotificationEvidence').enrichNotificationEvidence(f.db,[f.call]))[0],record=audit.exportAudit(enriched);
 assert.equal(pdf.brief(record).issues[0].code,'TEXT_DELIVERY_FAILED');assert.match(pdf.brief(record).issues[0].evidence,/Caller text: failed; error 30005/);
 await reports.queueReceiptFailureReports({...f.args(),receipt});assert.equal(f.rows.size,5);
});
test('the short brief keeps strongest findings, useful input/state evidence, privacy and explicit uncertainty',()=>{
 const f=fixture(),record=audit.exportAudit(f.call),b=pdf.brief(record);assert.equal(b.title,'CALL PROBLEM');assert.equal(b.issues[0].code,'UNSUPPORTED_INTAKE_FIELD');assert.match(b.issues[0].evidence,/rawPhoneNumber/);
 const file={...record,findings:[{code:'UNSUPPORTED_INTAKE_FIELD',status:'fail',evidence:[],why:'strong'},{code:'UNSUPPORTED_INTAKE_FIELD',status:'review',evidence:[],why:'weaker'}]};assert.equal(pdf.brief(file).issues[0].status,'fail');
 file.findings=[{code:'UNKNOWN_RULE',status:'unknown',why:'Evidence is missing',evidence:['x']}];file.wordTestCases=[{evidence:'x',callerInput:'Private caller secret sk-'+'x'.repeat(30)+' user@example.test +19055550102'}];
 const body=pdf.renderPdf(file).toString();assert.ok(!body.includes('sk-'+'x'.repeat(30)));assert.ok(!body.includes('user@example.test'));assert.ok(!body.includes('+19055550102'));assert.match(body,/Owner text: unknown/);
 file.valuesExpired=true;assert.ok(!pdf.renderPdf(file).toString().includes('Private caller secret'));
});
test('full record delivery has its own scope, receipt and uncertainty fence',async()=>{
 const f=fixture();await reports.queueReportAlert(f.args());let records=0;
 const fetchImpl=async(url,request)=>{if(url.endsWith('/sendDocument')&&!isPdf(request)){records++;throw Error('synthetic lost record acknowledgement');}return accepted(url,request);};
 await processTelegramOutboxDb(f.db,{...options(f),fetchImpl});await processTelegramOutboxDb(f.db,{...options(f),now:f.now+3600000,fetchImpl});
 await reports.queueReportAlert(f.args());assert.equal(records,1);
 assert.equal(f.call.toolCallSummary.intakeReport.telegram.record.deliveryState,'unconfirmed');
 assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'accepted');
 const a=fixture();await reports.queueReportAlert(a.args());a.call.toolCallSummary.intakeReport.telegram.record.businessId=99;let exposed=0;
 await processTelegramOutboxDb(a.db,{...options(a),fetchImpl:async(url,request)=>{if(url.endsWith('/sendDocument')&&!isPdf(request))exposed++;return accepted(url,request);}});
 assert.equal(exposed,0);
});
test('a competing attachment cannot lose an accepted receipt or cause another provider request',async()=>{
 const f=fixture();await reports.queueReportAlert(f.args());const update=f.db.call.updateMany;let lost=false,sends=0;
 f.db.call.updateMany=async args=>{
  if(!lost&&args.data.toolCallSummary?.intakeReport?.telegram?.pdf?.deliveryState==='accepted'){lost=true;return{count:0};}
  return update(args);
 };
 await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:async(url,request)=>{if(url.endsWith('/sendDocument'))sends++;return accepted(url,request);}});
 assert.equal(lost,true);assert.equal(sends,2);assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'accepted');
 assert.equal(f.call.toolCallSummary.intakeReport.telegram.record.deliveryState,'accepted');
});
test('the readable companion honors retention and excludes system prompts and credentials',async()=>{
 for(const expired of [false,true]){
  const f=fixture();const a=f.call.toolCallSummary.intakeReport.audit;
  a.providerEvents=audit.eventsFrom([{role:'system',message:'Excluded synthetic system prompt'},
   {role:'user',message:'SyntheticPrivateCity Bearer '+ 'x'.repeat(30)}]);
  if(expired)f.call.toolCallSummary.intakeReport.valuesExpired=true;
  await reports.queueReportAlert(f.args());let record;
  await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:async(url,request)=>{if(url.endsWith('/sendDocument')&&!isPdf(request))record=await request.body.get('document').text();return accepted(url,request);}});
  assert.ok(record);assert.ok(!record.includes('Excluded synthetic system prompt'));assert.ok(!record.includes('x'.repeat(30)));
  assert.equal(record.includes('SyntheticPrivateCity'),!expired);
 }
});
test('existing PDF markers cannot backfill a historical full transcript on replay',async()=>{
 const f=fixture();await reports.queueReportAlert(f.args());delete f.call.toolCallSummary.intakeReport.telegram.record;f.rows.clear();
 await reports.queueReportAlert(f.args());assert.equal(f.rows.size,0);
});
test('the companion includes current call-linked saved records and excludes a different business lead',async()=>{
 for(const foreign of [false,true]){
  const f=fixture();f.call.caller={name:'Synthetic canonical caller'};f.call.lead={businessId:foreign?99:7,summary:'Synthetic canonical lead'};
  await reports.queueReportAlert(f.args());let record;
  await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:async(url,request)=>{if(url.endsWith('/sendDocument')&&!isPdf(request))record=await request.body.get('document').text();return accepted(url,request);}});
  assert.match(record,/Synthetic canonical caller/);assert.equal(record.includes('Synthetic canonical lead'),!foreign);
 }
});
test('the one-page brief quotes the caller and both permission questions with timestamps',()=>{
 const f=fixture(),a=f.call.toolCallSummary.intakeReport.audit;
 a.providerEvents=audit.eventsFrom([{role:'bot',message:'Repair in Sampletown. May I text the team and send your confirmation to 9 0 5 5 5 5 0 1 0 2?',secondsFromStart:10},
  {role:'user',message:'Yes, please.',secondsFromStart:20},{role:'bot',message:'May I text the team and send your confirmation to 9 0 5 5 5 5 0 1 0 2?',secondsFromStart:22}]);
 const file=audit.exportAudit(f.call),brief=pdf.brief(file),issue=brief.issues.find(i=>i.code==='REPEATED_QUESTION_AFTER_REPLY');
 assert.equal(issue.transcript.length,3);assert.match(issue.transcript[1],/0:20 Caller: "Yes, please\."/);
 const body=pdf.renderPdf(file).toString();assert.match(body,/0:20 Caller/);assert.match(body,/TRANSCRIPT CHECK/);assert.equal((body.match(/\/Type \/Page\b/g)||[]).length,1);
});
test('all permitted input sizes stay on a single valid page with a bounded body and no executable PDF content',()=>{
 const f=fixture(),file=audit.exportAudit(f.call);file.findings=Array.from({length:320},(_,i)=>({code:'FLAG_'+i,status:i%2?'review':'fail',why:'a '.repeat(10000),evidence:[]}));
 const buffer=pdf.renderPdf(file),s=buffer.toString();assert.ok(buffer.length<20000);assert.equal((s.match(/\/Type \/Page\b/g)||[]).length,1);assert.match(s,/\/Count 1/);assert.ok(!/\/JavaScript|\/OpenAction|\/Launch/.test(s));
 assert.match(s,/\/URI \(https:\/\/api\.myaipa\.ca\/api\/admin\/calls\/11\/audit\?format=markdown\)/);
 const offset=Number(s.match(/startxref\n(\d+)/)[1]);assert.equal(buffer.subarray(offset,offset+4).toString(),'xref');
});
test('uncertainty distinguishes recorded counters from speech confidence and a reviewed rule breach',()=>{
 const file={findings:[{code:'MULTIPLE_QUESTIONS',status:'review',evidence:[]}],captures:[{database:{revision:2,controlState:{intakeRecoveryMode:true,intakeRecovery:{city:{attempts:1,paused:false}}}}},{database:{revision:3,controlState:{intakeRecoveryMode:true,intakeRecovery:{city:{attempts:2,paused:true}}}}}],speechConfidence:0.99};
 const b=pdf.brief(file);assert.match(b.uncertainty[0],/not recorded/);assert.match(b.uncertainty[2],/2 recorded.*pause recorded/);assert.match(b.uncertainty[3],/needs review/);assert.ok(!b.uncertainty.join(' ').includes('0.99'));
 assert.match(b.uncertainty[4],/configured clarification limit/);
});
test('missing or malformed clarification evidence stays unknown rather than inventing zero attempts or a pass',()=>{
 for(const recovery of [undefined,null,[],{city:{attempts:'2',paused:true}},{city:{attempts:2}}]){
  const b=pdf.brief({captures:[{database:{revision:1,controlState:{intakeRecoveryMode:true,intakeRecovery:recovery}}}]});
  assert.match(b.uncertainty[2],/not recorded/);assert.match(b.uncertainty[3],/unknown/);assert.ok(!b.uncertainty.join(' ').includes('0 recorded'));
 }
 const b=pdf.brief({captures:[{database:{revision:1,controlState:{intakeRecoveryMode:true,intakeRecovery:{}}}}]});assert.match(b.uncertainty[2],/0 recorded/);assert.match(b.uncertainty[3],/unknown/);
});
test('expiry hides uncertainty counters and does not reveal caller values',()=>{
 const b=pdf.brief({valuesExpired:true,captures:[{database:{revision:1,fields:{city:'PrivateCity'},controlState:{intakeRecoveryMode:true,intakeRecovery:{city:{attempts:2,paused:true}}}}}]});
 assert.match(b.uncertainty[2],/unavailable after expiry/);assert.ok(!JSON.stringify(b).includes('PrivateCity'));assert.ok(!b.uncertainty.join(' ').includes('2 recorded'));
});
test('the one-page PDF reserves uncertainty space without covering the two strongest issues or saved values',()=>{
 const file={findings:[{code:'TEXT_DELIVERY_FAILED',status:'fail',evidence:[]},{code:'MULTIPLE_QUESTIONS',status:'review',evidence:[]},{code:'OTHER',status:'unknown',why:'Missing evidence',evidence:[]}],captures:[],notifications:{owner:{state:'failed'}}};
 const b=pdf.brief(file),body=pdf.renderPdf(file).toString();assert.equal(b.issues.length,2);assert.equal(b.issues[0].code,'TEXT_DELIVERY_FAILED');assert.equal(b.remaining,1);
 assert.match(body,/EVIDENCE AND UNCERTAINTY/);assert.match(body,/Speech confidence: not recorded/);assert.equal((body.match(/\/Type \/Page\b/g)||[]).length,1);
});
test('review starts after alert commit once and remains separate from Telegram delivery and customer projections',async t=>{
 const repair=require('../server/callRepairReview'),f=fixture(),requests=[];
 t.mock.method(repair,'start',async(db,businessId,review)=>{
  requests.push({businessId,review,committed:f.call.toolCallSummary.intakeReport.telegram?.state});
  throw Error('synthetic review outage');
 });
 await reports.queueReportAlert(f.args());await reports.queueReportAlert(f.args());
 assert.equal(requests.length,1);assert.equal(requests[0].committed,'queued');assert.equal(requests[0].businessId,7);
 assert.ok(requests[0].review.signals.includes('unsupported_field'));
 assert.doesNotMatch(JSON.stringify(reports.projectIntakeReport(f.call.toolCallSummary.intakeReport)),/repairReview/);
 let companion;
 await processTelegramOutboxDb(f.db,{...options(f),fetchImpl:async(url,request)=>{
  if(url.endsWith('/sendDocument')&&!isPdf(request))companion=await request.body.get('document').text();
  return accepted(url,request);
 }});
 assert.match(companion,/Automatic engineering review/);assert.match(companion,/supported schema/);
 assert.equal(f.call.toolCallSummary.intakeReport.telegram.pdf.deliveryState,'accepted');
 const conflict=fixture();conflict.conflict();await assert.rejects(reports.queueReportAlert(conflict.args()));
 const clean=fixture({clean:true});await reports.queueReportAlert(clean.args());
 assert.equal(requests.length,1);
});
test('greeting-only review begins at the report event without a new Telegram attachment',async t=>{
 const f=fixture({clean:true}),requests=[];
 t.mock.method(require('../server/callRepairReview'),'start',async(_db,_businessId,review)=>requests.push(review));
 const provider={id:'synthetic-pdf-call',artifact:{messages:[{role:'assistant',message:'Hello, how can I help?'}]}};
 f.call.toolCallSummary.intakeReport.audit=audit.buildAudit(provider,{businessId:7});
 await reports.queueReportAlert(f.args());
 assert.ok(requests[0].signals.includes('greeting_only'));
 assert.equal(f.rows.size,1);assert.match([...f.rows.values()][0].text,/Automatic review/);
});
