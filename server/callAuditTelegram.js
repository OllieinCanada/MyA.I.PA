'use strict';
const crypto=require('node:crypto');
const audit=require('./callConversationAudit');
const {renderPdf}=require('./callAuditPdf');
const {enrichNotificationEvidence}=require('./callNotificationEvidence');
const HEADER='CALL ISSUE PDF',FORMAT='call-audit-pdf:v1';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const dedupeKey=(businessId,callId,receiptHash='')=>`postcall-intake-pdf:v1:${businessId}:${callId}${receiptHash?':receipt:'+receiptHash:''}`;
const withMarker=(summary,marker,receiptHash)=>({...summary,intakeReport:{...summary.intakeReport,telegram:{...summary.intakeReport.telegram,
 ...(receiptHash?{pdfReceipts:{...summary.intakeReport.telegram.pdfReceipts,[receiptHash]:marker}}:{pdf:marker})}}});
const failure=(code,retry=false)=>({failure:{success:false,retry,code,status:null,retryAfter:0}});
// Only a server-created Call marker and exact outbox binding can authorize a PDF.
// The caption's IDs are lookup hints, never sufficient authorization by themselves.
async function prepareDocument(prisma,item,{claimToken,now=Date.now()}={}){
 if(!String(item.text||'').startsWith(HEADER+'\n'))return null;
 const businessId=Number(item.text.match(/^Business ID: (\d+)$/m)?.[1]),id=Number(item.text.match(/^Call: #(\d+)$/m)?.[1]);
 if(!Number.isSafeInteger(businessId)||businessId<1||!Number.isSafeInteger(id)||id<1||!claimToken)return failure('call_pdf_scope_refused');
 const receiptHash=item.text.match(/^Receipt key: ([a-f0-9]{64})$/m)?.[1]||'';
 const call=await prisma.call.findFirst({where:{id,businessId,externalProvider:'vapi'}}),summary=call?.toolCallSummary,
  marker=receiptHash?summary?.intakeReport?.telegram?.pdfReceipts?.[receiptHash]:summary?.intakeReport?.telegram?.pdf;
 if(!call||marker?.format!==FORMAT||marker.outboxId!==item.id||marker.businessId!==businessId||item.dedupeHash!==hash(dedupeKey(businessId,id,receiptHash)))return failure('call_pdf_scope_refused');
 if(receiptHash&&!(summary.results||[]).some(r=>/^send_call_summaries_/i.test(r.name||'')&&['owner','customer'].some(leg=>typeof r[leg]?.messageId==='string'&&hash(r[leg].messageId)===receiptHash)))return failure('call_pdf_scope_refused');
 if(marker.deliveryState!=='pending')return failure('call_pdf_outcome_unconfirmed');
 const enriched=(await enrichNotificationEvidence(prisma,[call]))[0],record=audit.exportAudit(enriched,{now});
 if(!record)return failure('call_pdf_record_unavailable');
 const buffer=renderPdf(record),nextMarker={...marker,deliveryState:'attempting',attemptToken:claimToken,attemptedAt:new Date(now).toISOString(),
  pageCount:1,byteCount:buffer.length,contentSha256:crypto.createHash('sha256').update(buffer).digest('hex')};
 const next=withMarker(summary,nextMarker,receiptHash);
 const changed=await prisma.call.updateMany({where:{id,businessId,toolCallSummary:{equals:summary}},data:{toolCallSummary:next}});
 if(changed.count!==1)return failure('call_pdf_record_changed',true);
 return{document:{buffer,filename:`call-${id}-issue.pdf`},
  async complete(delivery){
   // A lost network/commit acknowledgement must not create another attachment.
   // A definite provider refusal can return to pending under the existing backoff.
   const current=await prisma.call.findFirst({where:{id,businessId,externalProvider:'vapi'}}),s=current?.toolCallSummary,
    m=receiptHash?s?.intakeReport?.telegram?.pdfReceipts?.[receiptHash]:s?.intakeReport?.telegram?.pdf;
   if(m?.attemptToken!==claimToken||m.outboxId!==item.id)return;
   const finished={...m,deliveryState:delivery.success?'accepted':delivery.retry?'pending':'unconfirmed',
    ...(delivery.success?{providerMessageId:delivery.providerMessageId,documentAcknowledged:delivery.documentAcknowledged===true,acceptedAt:new Date(now).toISOString()}:{lastFailure:delivery.code})};
   delete finished.attemptToken;
   await prisma.call.updateMany({where:{id,businessId,toolCallSummary:{equals:s}},data:{toolCallSummary:withMarker(s,finished,receiptHash)}});
  }};
}
module.exports={HEADER,FORMAT,dedupeKey,prepareDocument,receiptHash:hash};
