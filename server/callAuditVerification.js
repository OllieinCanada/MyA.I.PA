'use strict';
// Anonymous evidence only. No caller words, recipients, provider IDs or credentials.
const {enrichNotificationEvidence}=require('./callNotificationEvidence');
const validPageCount = count => Number.isInteger(count) && count >= 1 && count <= 3;

// The local writer emits a flat page tree. Match object lines only, since a
// caller's quoted words can also contain PDF keywords inside a text command.
function renderedPageCount(buffer) {
 const pdf = buffer.toString('latin1');
 const count = Number(/^<< \/Type \/Pages\b[^\r\n]*?\/Count (\d+)(?=\s|>)/m.exec(pdf)?.[1]);
 const leaves = pdf.match(/^<< \/Type \/Page\b/gm)?.length;
 return validPageCount(count) && leaves === count ? count : null;
}
const enums={intakeState:['ready','incomplete','unknown'],callbackAnswer:['confirmed','unconfirmed','unknown'],
 ownerText:['delivered','failed','accepted','not_submitted','unconfirmed','disabled','needs_number','unknown'],
 callerText:['delivered','failed','accepted','not_submitted','unconfirmed','disabled','needs_number','unknown'],
 pdfState:['accepted','pending','attempting','unconfirmed','not_requested','unknown']};
const booleans=['reportSaved','originalInputsCaptured','pdfFileAcknowledged','pdfOnePage'];
const counts={databaseSnapshots:320,saveRejections:320,unsupportedFieldFlags:2400,saveMismatchFlags:2400,verifiedSaveSnapshots:2400,repeatedQuestionFlags:2400,multipleQuestionFlags:2400,pdfByteCount:262144};
function safeProjection(value){
 if(!value||value.version!==1||Object.keys(value).length!==1+booleans.length+Object.keys(counts).length+Object.keys(enums).length)throw Error('Unknown audit verification');
 for(const k of booleans)if(typeof value[k]!=='boolean')throw Error('Unknown audit verification');
 for(const [k,max]of Object.entries(counts))if(!Number.isSafeInteger(value[k])||value[k]<0||value[k]>max)throw Error('Unknown audit verification');
 for(const [k,allowed]of Object.entries(enums))if(!allowed.includes(value[k]))throw Error('Unknown audit verification');
 if(value.pdfFileAcknowledged&&value.pdfState!=='accepted'||value.pdfOnePage&&!(value.pdfByteCount>0))throw Error('Inconsistent PDF evidence');
 return Object.fromEntries(['version',...booleans,...Object.keys(counts),...Object.keys(enums)].map(k=>[k,value[k]]));
}
function project(call){
 const report=call?.toolCallSummary?.intakeReport,audit=report?.audit,steps=(audit?.captures||[]).slice(-320),last=steps.findLast(c=>c.name==='manage_testone_request');
 const pdfs=[report?.telegram?.pdf,...Object.values(report?.telegram?.pdfReceipts||{})].filter(Boolean),pdf=pdfs.findLast(p=>p.deliveryState==='accepted')||pdfs.at(-1);
 const flags=audit?.findings||[],count=code=>Math.min(2400,flags.filter(f=>f.code===code).length),leg=role=>enums.ownerText.includes(call?.notificationEvidence?.[role]?.state)?call.notificationEvidence[role].state:'unknown';
 return safeProjection({version:1,reportSaved:audit?.version===1,originalInputsCaptured:steps.length>0,
  databaseSnapshots:steps.filter(c=>c.database&&Number.isSafeInteger(c.database.revision)).length,
  saveRejections:steps.filter(c=>c.result?.ok===false).length,unsupportedFieldFlags:count('UNSUPPORTED_INTAKE_FIELD'),saveMismatchFlags:count('ACK_DATABASE_MISMATCH'),verifiedSaveSnapshots:count('SAVE_DATABASE_VERIFIED'),repeatedQuestionFlags:count('REPEATED_QUESTION_AFTER_REPLY'),multipleQuestionFlags:count('MULTIPLE_QUESTIONS'),
  intakeState:last?.result?.ok===true?(last.result.ready===true?'ready':last.result.ready===false?'incomplete':'unknown'):'unknown',callbackAnswer:last?.result?.ok===true?(last.result.callbackNumberConfirmed===true?'confirmed':last.result.callbackNumberConfirmed===false?'unconfirmed':'unknown'):'unknown',
  ownerText:leg('owner'),callerText:leg('customer'),pdfState:!pdf?'not_requested':enums.pdfState.includes(pdf.deliveryState)?pdf.deliveryState:'unknown',
  pdfFileAcknowledged:pdf?.deliveryState==='accepted'&&pdf.documentAcknowledged===true&&Number.isSafeInteger(pdf.providerMessageId)&&pdf.providerMessageId>0,
  pdfOnePage:pdf?.pageCount===1&&/^[a-f0-9]{64}$/.test(pdf.contentSha256||''),pdfByteCount:Number.isSafeInteger(pdf?.byteCount)&&pdf.byteCount>=0&&pdf.byteCount<=262144?pdf.byteCount:0});
}
async function inspect(tx,row){
 const call=await tx.call.findFirst({where:{id:row.id,businessId:row.businessId,externalProvider:'vapi',externalId:row.externalId},select:{id:true,businessId:true,toolCallSummary:true}});
 if(!call)return project(null);
 return project((await enrichNotificationEvidence(tx,[call]))[0]);
}
module.exports={safeProjection,project,inspect,validPageCount,renderedPageCount};
