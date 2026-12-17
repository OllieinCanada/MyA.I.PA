'use strict';
// Read-only evidence projection. Never authorizes intake writes or SMS replay.
const {enqueueTelegramMessageDb}=require('./telegramOutboxRepository');
const audit=require('./callConversationAudit');
const repair=require('./callRepairReview');
const pdf=require('./callAuditPdf');
const pdfTelegram=require('./callAuditTelegram');
const FIELDS=Object.freeze({name:'Name',requestType:'Request type',jobDetails:'Job description',streetAddress:'Street address',city:'City',message:'Message',preferredStartDate:'Preferred work start',bestCallbackTime:'Callback time',pricingDiscussed:'Pricing discussed',safetyConcern:'Safety concern',callbackNumber:'Callback number'});
const LIMIT=160;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
function json(v){if(typeof v!=='string')return object(v);if(v.length>100000)return {};try{return object(JSON.parse(v));}catch{return {};}}
function values(v){return Object.fromEntries(Object.entries(object(v)).filter(([k,x])=>Object.hasOwn(FIELDS,k)&&(typeof x==='string'||typeof x==='boolean')).map(([k,x])=>[k,typeof x==='string'?x.slice(0,1600):x]));}
function stamp(row,start){
 const seconds=typeof row.secondsFromStart==='number'&&row.secondsFromStart>=0&&row.secondsFromStart<86400?row.secondsFromStart:null;
 // Vapi time is Unix milliseconds. Never interpret an ambiguous small number as seconds.
 const epoch=typeof row.time==='number'&&row.time>1e12&&row.time<1e13?row.time:null;
 const base=Date.parse(start),ms=epoch??(seconds!==null&&Number.isFinite(base)?base+seconds*1000:null);
 return {at:ms===null?null:new Date(ms).toISOString(),secondsFromStart:seconds};
}
function buildIntakeReport(call,{expiresAt=null,now=Date.now()}={}){
 const rows=[call.artifact?.messages,call.messages].find(rows=>Array.isArray(rows)&&rows.length)||[];
 const requests=new Map(),responses=new Map();let truncated=rows.length>1000;
 for(const row of rows.slice(0,1000)){
  if(!row||typeof row!=='object'||Array.isArray(row))continue;
  if(Array.isArray(row.toolCalls)&&row.toolCalls.length>LIMIT)truncated=true;
  for(const tool of (Array.isArray(row.toolCalls)?row.toolCalls:[]).slice(0,LIMIT)){
   if(!tool||typeof tool!=='object')continue;
   const f=object(tool.function),name=f.name||tool.name,id=tool.id;
   if(!['manage_testone_request','manage_controlled_request'].includes(name)||typeof id!=='string'||id.length>200)continue;
   if(requests.size>=LIMIT&&!requests.has(id)){truncated=true;continue;}
   requests.set(id,{args:json(f.arguments??tool.parameters),...stamp(row,call.startedAt)});
  }
  if(row.role==='tool_call_result'&&typeof row.toolCallId==='string'&&row.toolCallId.length<=200){
   if(responses.size>=LIMIT&&!responses.has(row.toolCallId)){truncated=true;continue;}
   const result=json(row.result??row.message??row.content);
   // Prefer a concrete response over an empty partial duplicate.
   if(!responses.has(row.toolCallId)||typeof result.ok==='boolean')responses.set(row.toolCallId,{result,...stamp(row,call.startedAt)});
  }
 }
 const events=[];
 for(const [id,req]of requests){const res=responses.get(id),r=res?.result||{},a=req.args;
  const revision=Number.isSafeInteger(r.revision)&&r.revision>=0?r.revision:null;
  const confirmed=r.ok===true&&revision!==null&&Object.keys(values(r.fields)).length>0;
  const written=confirmed&&a.action==='update'&&Number.isSafeInteger(a.expectedRevision)&&revision===a.expectedRevision+1;
  events.push({id,action:['update','inspect','prepare'].includes(a.action)?a.action:'unknown',revision,
   state:r.ok===false?'rejected':written?'write_confirmed':confirmed?'record_observed':'unconfirmed',
   requestedKeys:Object.keys(values(a.fields)),confirmedKeys:confirmed?Object.keys(values(r.fields)):[],
   requested:values(a.fields),confirmed:confirmed?values(r.fields):{},
   errorCode:/^[a-z0-9_-]{1,80}$/i.test(r.errorCode||r.code||'')?r.errorCode||r.code:'',
   requestedAt:req.at,at:res?res.at:req.at,secondsFromStart:res?res.secondsFromStart:req.secondsFromStart,
   missingFields:Array.isArray(r.missingFields)?r.missingFields.filter(k=>Object.hasOwn(FIELDS,k)):[],
   callbackNumberConfirmed:typeof r.callbackNumberConfirmed==='boolean'?r.callbackNumberConfirmed:null});
 }
 const report={version:1,generatedAt:new Date(now).toISOString(),expiresAt,containsValues:events.some(e=>Object.keys(e.requested).length||Object.keys(e.confirmed).length),truncated,events};
 return expiresAt&&Date.parse(expiresAt)<=now?stripValues(report):report;
}
async function buildReport(call,options={}){
 let journal=null;
 try{journal=(await options.prisma?.runtimeStore?.findUnique({where:{key:audit.keyFor(call.id)}}))?.data||null;}catch{/* The file will explicitly flag unavailable original input evidence. */}
 const report=buildIntakeReport(call,options);let record;
 try{record=audit.buildAudit(call,{...options,journal});}catch{
  record=audit.buildAudit({},options);record.findings.push({code:'AUDIT_GENERATION_UNAVAILABLE',objective:'evidence_coverage',status:'unknown',why:'Audit evidence could not be projected safely. The original call save was preserved; no tool was retried.',evidence:[]});
 }
 return{...report,containsValues:report.containsValues||record.containsValues,audit:record};
}
async function sendAuditDownload(req,res,call,adminDb){
 const format=String(req.query.format||'json');if(!['json','markdown','pdf'].includes(format))return res.status(400).json({error:'Choose JSON, Markdown or PDF.'});
 const audience=String(req.originalUrl||req.path||'').startsWith('/api/customer/dashboard/calls/')?'customer':'admin';
 const record=audit.exportAudit(call,{audience});if(!record)return res.status(404).json({error:'The call audit is not available yet.'});
 let appendix='';
 if(adminDb&&audience==='admin'&&format!=='pdf'&&!record.valuesExpired){
  const reviews=await repair.read(adminDb,call);
  if(reviews.length){
   record.repairReviews=reviews;
   for(const review of reviews){
    appendix+=repair.readable(review.proposals);
    if(review.aiDraft)appendix+='\n### AI draft for investigation only\n'+Object.entries(review.aiDraft).map(([key,value])=>'    '+key+' — '+value).join('\n')+'\n';
   }
  }
 }
 res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Content-Disposition',`attachment; filename="call-${Number(call.id)}-audit.${format==='json'?'json':format==='pdf'?'pdf':'md'}"`);
 res.type(format==='json'?'application/json':format==='pdf'?'application/pdf':'text/markdown');return res.send(format==='json'?JSON.stringify(record,null,2):format==='pdf'?pdf.renderPdf(record,{audience}):audit.markdown(record)+appendix);
}
function stripValues(report){return {...report,containsValues:false,valuesExpired:true,events:(report.events||[]).map(({requested,confirmed,...e})=>e),...(report.audit?{audit:audit.stripAudit(report.audit)}:{})};}
function mergeIntakeReports(old,next,now=Date.now()){
 if(!old)return next;if(!next)return old;
 const events=new Map();const rank=e=>Object.keys(e.confirmed||{}).length*10+Number(e.state==='write_confirmed')*100+Number(e.state==='rejected')*2;
 for(const e of [...old.events,...next.events]){if(!events.has(e.id)||rank(e)>=rank(events.get(e.id)))events.set(e.id,e);}
 const expiry=[old.expiresAt,next.expiresAt].filter(Boolean).sort()[0]||null;
 const result={...old,...next,generatedAt:old.generatedAt,updatedAt:next.generatedAt,expiresAt:expiry,
  truncated:old.truncated||next.truncated||events.size>LIMIT,events:[...events.values()].slice(-LIMIT),telegram:old.telegram||next.telegram};
 // Prisma JSON cannot contain undefined.
 if(!result.telegram)delete result.telegram;
 if(old.audit||next.audit)result.audit=audit.mergeAudits(old.audit,next.audit);
 result.containsValues=result.events.some(e=>Object.keys(e.requested||{}).length||Object.keys(e.confirmed||{}).length)||Boolean(result.audit?.containsValues);
 return old.valuesExpired||expiry&&Date.parse(expiry)<=now?stripValues(result):result;
}
function deliveryOnly(telegram){
 if(!telegram)return {state:'not_queued'};
 const {repairReview,pdfReceipts,...delivery}=telegram;
 if(pdfReceipts)delivery.pdfReceipts=Object.fromEntries(Object.entries(pdfReceipts).map(([hash,m])=>{
  const {repairReview,...receipt}=m||{};
  return [hash,receipt];
 }));
 return delivery;
}
function projectIntakeReport(report,{now=Date.now(),showValues=true,notifications,adminCall}={}){
 if(report?.version!==1)return null;
 const expired=report.valuesExpired||Boolean(report.expiresAt&&Date.parse(report.expiresAt)<=now);
 const safe=expired||!showValues?stripValues(report):report;
 const fields=Object.entries(FIELDS).map(([key,label])=>{
  const observed=safe.events.filter(e=>(e.confirmedKeys||Object.keys(e.confirmed||{})).includes(key)).sort((a,b)=>b.revision-a.revision)[0];
  const database=(safe.audit?.captures||[]).map(e=>e.database).filter(d=>d&&Object.hasOwn(d.fields||{},key)).sort((a,b)=>b.revision-a.revision)[0];
  const attempts=safe.events.filter(e=>(e.requestedKeys||Object.keys(e.requested||{})).includes(key));
  const latest=attempts.at(-1),write=observed&&safe.events.findLast(e=>e.state==='write_confirmed'&&e.revision===observed.revision&&(e.requestedKeys||Object.keys(e.requested||{})).includes(key));
  if(database&&(!observed||database.revision>=observed.revision))return{key,label,state:'database_observed',value:database.fields[key],revision:database.revision,at:database.observedAt,where:database.source,timeKind:'Database observed'};
  return {key,label,state:observed?'confirmed':latest?'save_unconfirmed':'unknown',
   ...(observed?{...(Object.hasOwn(observed.confirmed||{},key)?{value:observed.confirmed[key]}:{}),revision:observed.revision,at:(write||observed).at,where:'Intake record — backend response',timeKind:write?'Write acknowledged':'Record observed'}:
    latest?{...(Object.hasOwn(latest.requested||{},key)?{value:latest.requested[key]}:{}),at:latest.requestedAt,where:'Tool request only',timeKind:'Tool attempted'}:{at:null,where:'No field-level evidence'}),
   ...(latest?.state==='rejected'?{errorCode:latest.errorCode}:{} )};
 });
 let assessment;
 if(safe.audit){
  const admin=Boolean(adminCall && showValues && !expired && !safe.audit.valuesExpired
    && ![safe.audit.expiresAt,adminCall.transcriptExpiresAt].some(x=>x&&Date.parse(x)<=now));
  const reviewed=admin||notifications&&!expired ? audit.reviewAudit({...safe.audit,notifications,
   ...(admin?{call:{endedAt:adminCall.endedAt,status:adminCall.status}}:{})},{admin,toolSummary:adminCall?.toolCallSummary}) : null;
  assessment=reviewed?.assessment||audit.summary(safe.audit);
  if(reviewed?.guardrails){
   const {results,counts}=reviewed.guardrails;
   const top=results.find(r=>r.status==='fail')||results.find(r=>r.status==='review');
   assessment.guardrails={counts,top:top&&{id:top.id,title:top.title,reason:top.reason,expected:top.expected},
    disposition:reviewed.memory?.disposition, pending:reviewed.memory?.pending, needsReview:reviewed.memory?.needsReview};
  }
 }
 return {version:1,generatedAt:report.generatedAt,updatedAt:report.updatedAt||report.generatedAt,
  valuesExpired:expired,valuesProtected:!showValues,truncated:report.truncated,fields,
  events:safe.events.map(e=>({id:e.id,action:e.action,state:e.state,at:e.at,secondsFromStart:e.secondsFromStart,revision:e.revision,errorCode:e.errorCode})),
  telegram:deliveryOnly(report.telegram),
  ...(assessment?{audit:assessment}:{}),
  coverage:fields.some(f=>f.state==='database_observed')?'Includes separate scoped intake database observations. Response acknowledgements alone do not prove a write.':safe.events.length?'Intake tool responses only. Save acknowledgements are not an independent database audit.':'No matched intake tool evidence. Saved fields cannot be verified from this report.',
  timing:fields.some(f=>f.state==='database_observed')?'Times are provider events or labelled database observations, not database commit timestamps.':'Times come from provider tool events, not database commit timestamps.'};
}
function telegramNotice(call,adminUrl){
 const report=projectIntakeReport(call.toolCallSummary?.intakeReport,{showValues:true});
 const confirmed=report?.fields.filter(f=>['confirmed','database_observed'].includes(f.state)).length||0;
 const rejected=report?.events.filter(e=>e.state==='rejected').length||0;
 const assessment=report?.audit,flags=(assessment?.findings||[]).filter(f=>f.status!=='pass');
 return {dedupeKey:`postcall-intake-report:v1:${call.businessId}:${call.id}`,
  text:`CALL REPORT READY\nBusiness ID: ${call.businessId}\nCall: #${call.id}\nFields confirmed by intake: ${confirmed}\nRejected intake steps: ${rejected}\nAudit: ${assessment?.status||'unavailable'}\nFlags: ${[...new Set(flags.map(f=>f.code))].slice(0,6).join(', ')||'none observed'}\nCoverage: ${report?.events.length?'tool evidence available':'field evidence unavailable'}\nTexts: check call details for current carrier receipts\nNext: Open Calls and select #${call.id}; download the JSON or readable audit file.`,
  adminUrl,buttonText:'Open call reports'};
}
// The outbox enqueue and permanent per-call marker commit together. Replayed
// terminal webhooks cannot resend even after old outbox receipts are pruned.
async function queueReportAlert({prisma,callId,businessId,adminUrl,configured,failureReceipt}){
 if(!configured)return {state:'not_configured'};
 let review;
 const alert=await prisma.$transaction(async tx=>{
  const call=await tx.call.findFirst({where:{id:callId,businessId,externalProvider:'vapi'},include:{caller:{select:{phone:true}}}});
  if(!call?.toolCallSummary?.intakeReport)return {state:'unavailable'};
  const marker=call.toolCallSummary.intakeReport.telegram||{},pendingIds=[];
  const receiptHash=failureReceipt?pdfTelegram.receiptHash(failureReceipt.MessageSid):'';
  if(receiptHash&&(!['failed','undelivered'].includes(failureReceipt.MessageStatus)||
   !(call.toolCallSummary.results||[]).some(r=>/^send_call_summaries_/i.test(r.name||'')&&['owner','customer'].some(leg=>r[leg]?.messageId===failureReceipt.MessageSid))))return {state:'scope_refused'};
  if(marker.state&&(!receiptHash||marker.pdfReceipts?.[receiptHash]||Object.keys(marker.pdfReceipts||{}).length>=2))return marker;
  const enriched=(await require('./callNotificationEvidence').enrichNotificationEvidence(tx,[call]))[0];
  const record=audit.exportAudit(enriched),needsPdf=Boolean(record&&(receiptHash||record.captures?.some(c=>c.source==='controlled_runtime')||record.findings.some(f=>['fail','review','unknown'].includes(f.status))));
  if(receiptHash&&!needsPdf)return marker;
  // Review the same structured evidence that drives PDF selection. A greeting
  // without a caller turn may never produce a PDF and still needs investigation.
  try{review=repair.inspect(record,{receipt:Boolean(receiptHash),callerNumber:call.caller?.phone});}catch{review=null;}
  const notice=telegramNotice(call,adminUrl);
  if(review)notice.text+='\nAutomatic review available in the admin audit download.';
  if(!marker.state){const queued=await enqueueTelegramMessageDb(tx,notice);
   if(!queued.queued&&!queued.duplicate)throw Object.assign(Error('Post-call Telegram report could not be queued.'),{code:'POSTCALL_REPORT_QUEUE_FULL'});
   if(queued.queued)pendingIds.push(queued.id);
  }
  const telegram={...marker,state:'queued'};
  if(needsPdf&&(receiptHash||!marker.pdf)){
   const queued=await enqueueTelegramMessageDb(tx,{dedupeKey:pdfTelegram.dedupeKey(businessId,callId,receiptHash),
    text:`${pdfTelegram.HEADER}\nBusiness ID: ${businessId}\nCall: #${callId}\n${receiptHash?'Receipt key: '+receiptHash+'\n':''}See what the caller said, what the agent saved and which texts went out.\nRead with call-${callId}-record.txt or sign in to open the full record from the PDF.`,adminUrl,buttonText:'Open call evidence'});
   if(!queued.queued&&!queued.duplicate)throw Object.assign(Error('Post-call PDF could not be queued.'),{code:'POSTCALL_REPORT_QUEUE_FULL'});
   const pdfMarker={format:pdfTelegram.FORMAT,outboxId:queued.id,businessId,deliveryState:'pending'};
   if(receiptHash)telegram.pdfReceipts={...marker.pdfReceipts,[receiptHash]:pdfMarker};else telegram.pdf=pdfMarker;
   if(queued.queued)pendingIds.push(queued.id);
   // Only a newly queued PDF gets a companion. Old markers/replayed webhooks
   // never backfill historical transcripts or retry an uncertain attachment.
   if(queued.queued){
    const companion=await enqueueTelegramMessageDb(tx,{dedupeKey:pdfTelegram.recordDedupeKey(businessId,callId,receiptHash),
     text:`${pdfTelegram.RECORD_HEADER}\nBusiness ID: ${businessId}\nCall: #${callId}\n${receiptHash?'Receipt key: '+receiptHash+'\n':''}This file includes the full transcript, the requests the agent made and the saved answers.\nRead it alongside the call PDF.`,adminUrl,buttonText:'Open full call evidence'});
    if(!companion.queued&&!companion.duplicate)throw Object.assign(Error('Full call record could not be queued.'),{code:'POSTCALL_REPORT_QUEUE_FULL'});
    const recordMarker={format:pdfTelegram.RECORD_FORMAT,outboxId:companion.id,businessId,deliveryState:'pending'};
    if(receiptHash)telegram.recordReceipts={...marker.recordReceipts,[receiptHash]:recordMarker};else telegram.record=recordMarker;
    if(companion.queued)pendingIds.push(companion.id);
   }
  }
  if(review){
   await repair.queueLocal(tx,businessId,review);
   if(receiptHash)telegram.pdfReceipts[receiptHash].repairReview=review;
   else telegram.repairReview=review;
  }
  const summary={...call.toolCallSummary,intakeReport:{...call.toolCallSummary.intakeReport,telegram}};
  const changed=await tx.call.updateMany({where:{id:callId,businessId,toolCallSummary:{equals:call.toolCallSummary}},data:{toolCallSummary:summary}});
  if(changed.count!==1)throw Object.assign(Error('Post-call report changed before alert could be queued.'),{code:'POSTCALL_REPORT_CONFLICT'});
  return {state:'queued',pendingIds};
 },{maxWait:1000,timeout:5000});
 if(review)void repair.start(prisma,businessId,review).catch(()=>{});
 return alert;
}
async function queueReceiptFailureReports({prisma,receipt,configured,adminUrl}){
 if(!configured||!['failed','undelivered'].includes(String(receipt?.MessageStatus||'').toLowerCase())||!/^(?:SM|MM)[a-f0-9]{32}$/i.test(receipt?.MessageSid||''))return[];
 const rows=await prisma.call.findMany({where:{externalProvider:'vapi',endedAt:{not:null},OR:['owner','customer'].map(leg=>({toolCallSummary:{path:['results'],array_contains:[{[leg]:{messageId:receipt.MessageSid}}]}}))},take:10});
 const alerts=[];for(const call of rows)if(call.toolCallSummary?.intakeReport?.telegram)
  alerts.push(await queueReportAlert({prisma,callId:call.id,businessId:call.businessId,configured,adminUrl,failureReceipt:receipt}));
 return alerts;
}
async function deliverQueuedReports({prisma,alert,token,chatId,fetchImpl}){
 if(!alert?.pendingIds?.length)return {skipped:true};
 return require('./telegramOutboxRepository').processTelegramOutboxDb(prisma,{token,chatId,fetchImpl,itemIds:alert.pendingIds,maxBatch:alert.pendingIds.length});
}
async function redactExpiredReports({prisma,now=Date.now()}){
 await audit.cleanupJournals({prisma,now});
 await repair.cleanup(prisma,now).catch(()=>{});
 const rows=await prisma.call.findMany({where:{toolCallSummary:{path:['intakeReport','containsValues'],equals:true},
  AND:{toolCallSummary:{path:['intakeReport','expiresAt'],gt:'',lte:new Date(now).toISOString()}}},select:{id:true,toolCallSummary:true},take:100});
 let count=0;
 for(const row of rows){const report=row.toolCallSummary.intakeReport;if(!report.expiresAt||Date.parse(report.expiresAt)>now)continue;
  const updated=await prisma.call.updateMany({where:{id:row.id,toolCallSummary:{equals:row.toolCallSummary}},data:{toolCallSummary:{...row.toolCallSummary,intakeReport:stripValues(report)}}});count+=updated.count;}
 return count;
}
module.exports={FIELDS,buildIntakeReport,buildReport,mergeIntakeReports,projectIntakeReport,queueReportAlert,queueReceiptFailureReports,deliverQueuedReports,redactExpiredReports,stripValues,telegramNotice,sendAuditDownload,
 captureExchange:audit.captureExchange,exportAudit:audit.exportAudit,renderAuditMarkdown:audit.markdown};
