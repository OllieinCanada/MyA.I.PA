'use strict';
const {assessConfirmationHistory}=require('./callConfirmation');
const {matchesCombinedQuestion}=require('./combinedCallConfirmation');
const MARKER='TESTONE CONVERSATION V2';
const MODE='testone_explicit_texts_v2';
const TARGET={businessId:57,assistantId:'9ff7159f-3b58-4ba7-99c4-8a9d263d4b96',phoneNumberId:'d958504c-0d34-46e7-ab1a-e39287cad7b2'};
const QUESTIONS=Object.freeze(['May I text the business these details and send you a confirmation?',
  'Can I text the business these details and send you a confirmation?',
  'Would you like me to text the business these details and send you a confirmation?']);
const isTargetCall=call=>call?.assistantId===TARGET.assistantId&&call?.phoneNumberId===TARGET.phoneNumberId;
function snapshotMode(gate){
  return gate?.businessId===TARGET.businessId&&isTargetCall(gate)
    &&gate.assistantSnapshot?.model?.messages?.some(m=>m.role==='system'&&typeof m.content==='string'&&m.content.split('\n').includes(MARKER))?MODE:null;
}
function normalizeTextConsent(rows,caller){
  if(!/^\+[1-9]\d{7,14}$/.test(caller||''))return rows.map(r=>r.role==='assistant'?{...r,content:r.content+' [Caller identity unavailable.]'}:r);
  return rows.map(row=>{
    if(row.role!=='assistant')return row;
    const text=row.content.trim().toLowerCase().replace(/[?.]$/,'');
    // Entire terminal question required; no partial, suffix speech or tool/user quotations.
    if(QUESTIONS.some(q=>{const complete=q.toLowerCase().slice(0,-1);return text===complete||text.endsWith('. '+complete)||text.endsWith('? '+complete);}))
      return{...row,content:'Should I send this request to the team now?'};
    if(matchesCombinedQuestion(row.content,caller)||assessConfirmationHistory([row,{role:'user',content:'Yes.'}]).allowed)
      return{...row,content:row.content+' [Explicit business and caller text permission required.]'};
    return row;
  });
}
function missingIntake(args){
 const present=v=>typeof v==='string'&&v.trim().length>0;
 const missing=[];
 if(!present(args.name)||/^(?:unknown|not provided|yes|no|okay|ok|caller)$/i.test(args.name.trim()))missing.push('name');
 if(args.requestType==='message'){if(!present(args.message))missing.push('message');}
 else for(const k of ['jobDetails','streetAddress','city'])if(!present(args[k]))missing.push(k);
 if(typeof args.bestCallbackTime==='string'&&/^(?:yes|no|yeah|yep|okay|ok|sure|correct)[.!\s]*$/i.test(args.bestCallbackTime.trim()))missing.push('bestCallbackTime');
 return missing;
}
module.exports={MARKER,MODE,TARGET,QUESTIONS,isTargetCall,snapshotMode,normalizeTextConsent,missingIntake};
