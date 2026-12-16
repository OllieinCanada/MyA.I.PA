'use strict';
const crypto=require('node:crypto');
const audit=require('./callConversationAudit');
const repair=require('./callRepairReview');
const {renderPdf}=require('./callAuditPdf');
const {renderedPageCount}=require('./callAuditVerification');
const {enrichNotificationEvidence}=require('./callNotificationEvidence');
const HEADER='CALL ISSUE PDF',FORMAT='call-audit-pdf:v1';
const RECORD_HEADER='CALL FULL RECORD',RECORD_FORMAT='call-audit-record:v1';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const dedupeKey=(businessId,callId,receiptHash='')=>`postcall-intake-pdf:v1:${businessId}:${callId}${receiptHash?':receipt:'+receiptHash:''}`;
const recordDedupeKey=(businessId,callId,receiptHash='')=>`postcall-intake-record:v1:${businessId}:${callId}${receiptHash?':receipt:'+receiptHash:''}`;
const withMarker=(summary,marker,receiptHash,kind='pdf')=>({...summary,intakeReport:{...summary.intakeReport,telegram:{...summary.intakeReport.telegram,
 ...(receiptHash?{[kind+'Receipts']:{...summary.intakeReport.telegram[kind+'Receipts'],[receiptHash]:marker}}:{[kind]:marker})}}});
const failure=(code,retry=false)=>({failure:{success:false,retry,code,status:null,retryAfter:0}});
// Only a server-created Call marker and exact outbox binding authorize an attachment.
// The caption's IDs are lookup hints, never sufficient authorization by themselves.
async function prepareDocument(prisma,item,{claimToken,now=Date.now()}={}){
 const kind=String(item.text||'').startsWith(HEADER+'\n')?'pdf':String(item.text||'').startsWith(RECORD_HEADER+'\n')?'record':null;
 if(!kind)return null;
 const businessId=Number(item.text.match(/^Business ID: (\d+)$/m)?.[1]),id=Number(item.text.match(/^Call: #(\d+)$/m)?.[1]);
 if(!Number.isSafeInteger(businessId)||businessId<1||!Number.isSafeInteger(id)||id<1||!claimToken)return failure('call_pdf_scope_refused');
 const receiptHash=item.text.match(/^Receipt key: ([a-f0-9]{64})$/m)?.[1]||'';
 const call=await prisma.call.findFirst({where:{id,businessId,externalProvider:'vapi'},include:{caller:true,lead:true}}),summary=call?.toolCallSummary,
  marker=receiptHash?summary?.intakeReport?.telegram?.[kind+'Receipts']?.[receiptHash]:summary?.intakeReport?.telegram?.[kind];
 if(!call||marker?.format!==(kind==='pdf'?FORMAT:RECORD_FORMAT)||marker.outboxId!==item.id||marker.businessId!==businessId
  ||item.dedupeHash!==hash((kind==='pdf'?dedupeKey:recordDedupeKey)(businessId,id,receiptHash)))return failure('call_pdf_scope_refused');
 if(receiptHash&&!(summary.results||[]).some(r=>/^send_call_summaries_/i.test(r.name||'')&&['owner','customer'].some(leg=>typeof r[leg]?.messageId==='string'&&hash(r[leg].messageId)===receiptHash)))return failure('call_pdf_scope_refused');
 if(marker.deliveryState!=='pending')return failure('call_pdf_outcome_unconfirmed');
 const enriched=(await enrichNotificationEvidence(prisma,[call]))[0],record=audit.exportAudit(enriched,{now});
 if(!record)return failure('call_pdf_record_unavailable');
 const telegram=summary.intakeReport.telegram;
 const review=receiptHash?telegram.pdfReceipts?.[receiptHash]?.repairReview:telegram.repairReview;
 const appendix=kind==='record'&&!record.valuesExpired?repair.appendix(review):'';
 let buffer=kind==='pdf'?renderPdf(record):Buffer.from(audit.markdown(record)+appendix,'utf8');
 if(appendix&&buffer.length>4*1024*1024)buffer=Buffer.from(audit.markdown(record),'utf8');
 if(buffer.length>(kind==='pdf'?256*1024:4*1024*1024))return failure('call_record_size_limit');
 const pageCount=kind==='pdf'?renderedPageCount(buffer):null;
 if(kind==='pdf'&&!pageCount)return failure('call_pdf_invalid_page_count');
 const nextMarker={...marker,deliveryState:'attempting',attemptToken:claimToken,attemptedAt:new Date(now).toISOString(),
  ...(kind==='pdf'?{pageCount}:{}),byteCount:buffer.length,contentSha256:crypto.createHash('sha256').update(buffer).digest('hex')};
 const next=withMarker(summary,nextMarker,receiptHash,kind);
 const changed=await prisma.call.updateMany({where:{id,businessId,toolCallSummary:{equals:summary}},data:{toolCallSummary:next}});
 if(changed.count!==1)return failure('call_pdf_record_changed',true);
 return{document:{buffer,filename:kind==='pdf'?`call-${id}-issue.pdf`:`call-${id}-record.txt`,...(kind==='record'?{mimeType:'text/plain'}:{})},
  async complete(delivery){
   // A lost network/commit acknowledgement must not create another attachment.
   // A definite provider refusal can return to pending under the existing backoff.
   // The other attachment can update this same Call JSON. Retry only receipt
   // persistence after a known lost CAS; never repeat the network request.
   for(let attempt=0;attempt<5;attempt++){
    const current=await prisma.call.findFirst({where:{id,businessId,externalProvider:'vapi'}}),s=current?.toolCallSummary,
     m=receiptHash?s?.intakeReport?.telegram?.[kind+'Receipts']?.[receiptHash]:s?.intakeReport?.telegram?.[kind];
    if(m?.attemptToken!==claimToken||m.outboxId!==item.id)return;
    const finished={...m,deliveryState:delivery.success?'accepted':delivery.retry?'pending':'unconfirmed',
     ...(delivery.success?{providerMessageId:delivery.providerMessageId,documentAcknowledged:delivery.documentAcknowledged===true,acceptedAt:new Date(now).toISOString()}:{lastFailure:delivery.code})};
    delete finished.attemptToken;
    const saved=await prisma.call.updateMany({where:{id,businessId,toolCallSummary:{equals:s}},data:{toolCallSummary:withMarker(s,finished,receiptHash,kind)}});
    if(saved.count===1)return;
   }
  }};
}
module.exports={HEADER,FORMAT,RECORD_HEADER,RECORD_FORMAT,dedupeKey,recordDedupeKey,prepareDocument,receiptHash:hash};
