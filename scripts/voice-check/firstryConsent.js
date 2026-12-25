'use strict';
// Firstry's two fixed QA copies contain no intake data. A completed intake
// stays in this call's ledger. Do not reconstruct it from a later transcript.
const {isDeepStrictEqual}=require('node:util');
const {norm}=require('./copyPolicy');
const {ask,same}=require('./firstryPlayback');
const {permission,clarifyAsk,denied,danger,safety,recapApproval}=require('./firstry');
const bot=r=>r?.role==='bot'||r?.role==='assistant';
const said=r=>r.message??r.content;
const heard=r=>r.metadata?.llmConsumedTranscript;
const check=(ok,safe)=>{if(!ok)throw Object.assign(Error('Unverified SMS exchange'),{safe});};
const blocked=text=>{
  const s=norm(text);
  return danger.test(s)||denied.test(s)||
    /\b(?:call|text) me (?:back )?at\b.*(?:\d[ ]*){7}|\b(?:no|dont|do not|never) (?:send|text|message)\b/.test(s);
};
const interval=r=>Number.isFinite(r.time)&&Number.isFinite(r.endTime)&&r.endTime>r.time;
const validText=r=>typeof said(r)==='string'&&(r.message==null||r.content==null||r.message===r.content);
const recap=s=>/\b(?:call ?back|call you back)\b/.test(s)&&
  /\b(?:(?:is )?that (?:correct|right)|does that sound right)$/.test(s);
const decision=q=>safety.test(q)?'safety':/would you like to continue|agree to those rates/.test(q)?'price':null;

// Inspect original speech before the public transcript projection removes
// provider metadata. An ordinary ASR spelling correction isn't a veto.
function disputed(rows,{allowRecapRevision=false,recapEdit}={}){
  let protectedTurn=false;
  for(const r of rows){
    if(bot(r)){
      const text=norm(said(r));
      protectedTurn=decision(text)||(recap(text)?'recap':false)||/\b(?:texts?|sms|permission)\b/.test(text);
    }
    if(r.role!=='user')continue;
    if(r.interrupted||r.isFiltered||r.detectedThreats?.length||blocked(r.originalTranscript))return true;
    if(allowRecapRevision&&protectedTurn==='recap'&&r.originalTranscript!=null&&
       ((recapApproval(r.originalTranscript)&&recapApproval(said(r)))||recapEdit?.(r)))continue;
    if(protectedTurn&&r.originalTranscript!=null&&
      (norm(r.originalTranscript)!==norm(said(r))||r.originalTranscript.includes('?')))return true;
  }
  return false;
}

// Keep the authenticated safety and pricing decisions. Names, street
// spelling, callback wording and row offsets are not part of this comparison.
function protectedTurns(rows){
  const turns=[];
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(!bot(row))continue;
    const q=norm(said(row));
    const kind=decision(q);
    if(!kind)continue;
    const reply=rows[i+1];
    check(reply?.role==='user'&&!said(reply).includes('?')&&
      (heard(reply)==null||(!heard(reply).includes('?')&&
       (norm(heard(reply))===norm(said(reply))||kind==='price'&&permission(heard(reply))&&permission(said(reply))))),
      'disputed-protected-answer');
    for(let j=i+2;rows[j]?.role==='user';j++){
      const echo=rows[j];
      check(norm(said(echo))===norm(said(reply))&&!said(echo).includes('?')&&
        (heard(echo)==null||norm(heard(echo))===norm(said(reply)))&&
        echo.time<reply.endTime,'disputed-protected-answer');
    }
    turns.push([kind,norm(said(reply))]);
  }
  return turns;
}

// Retain only the protected decisions and the boundary for the next recap.
// A corrected house number cannot be reversed, even if spelling changes.
function checkpoint(previous,resolved){
  const decisions=protectedTurns(previous);
  check(decisions.some(([kind])=>kind==='safety'),'missing-safety');
  let house;
  for(const [i,value] of resolved){
    if(/house number|street address/.test(norm(said(previous[i-1])))&&/^\d+ /.test(value))
      house=value.split(' ')[0];
  }
  return {end:previous.at(-1).endTime,decisions,house};
}

// A late, full update can revoke the pair. A partial update containing
// only the permission exchange supplies no new intake evidence.
function changedDecisions(rows,{decisions},ratesChanged){
  if(!rows.some(r=>bot(r)&&safety.test(norm(said(r))))||
     !rows.some(r=>bot(r)&&same(said(r),ask)))return false;
  try{
    const speech=rows.filter(r=>bot(r)||r.role==='user');
    return disputed(speech)||ratesChanged?.(speech)||!isDeepStrictEqual(protectedTurns(speech),decisions);
  }catch{return true;}
}

// Echoed intake receipts may move or be absent from Vapi's later snapshot.
// If present they must form complete, ordered pairs from this exact ledger.
function intakePrefix(prefix,{decisions,checks,isCheck}){
  const rows=[],ids=[...checks.keys()];
  let position=-1,pending;
  for(const r of prefix){
    if(r.role==='tool_calls'){
      const t=r.toolCalls?.[0],index=ids.indexOf(t?.id);
      check(!pending&&r.toolCalls?.length===1&&isCheck(t)&&index>position,'intake-request-mismatch');
      position=index;pending=t.id;
    }else if(r.role==='tool_call_result'){
      const expected=checks.get(pending)?.result;
      check(pending&&r.toolCallId===pending&&[expected,JSON.stringify(expected)].includes(r.result),
        'intake-result-mismatch');
      pending=null;
    }else{
      check(bot(r)||r.role==='user','unexpected-history');
      if(bot(r))check(!/\b(?:texts?|sms|permission|is that correct|goodbye|911|9 1 1)\b/.test(norm(said(r))),
        'earlier-offer-or-close');
      rows.push(r);
    }
  }
  check(!pending,'intake-result-missing');
  check(isDeepStrictEqual(protectedTurns(rows),decisions),'changed-safety-or-price');
}

function exchange(rows,ledger){
  check(Array.isArray(rows)&&rows.length>0&&rows.length<150,'history');
  for(const r of rows){
    if(bot(r)||r.role==='user')check(validText(r),'ambiguous');
    if(r.role==='user')check(!blocked(said(r))&&!blocked(heard(r)),'safety-or-withdrawal');
  }
  const start=rows.findIndex(r=>bot(r)&&recap(norm(said(r))));
  check(start>0,'missing-recap');
  intakePrefix(rows.slice(0,start),ledger);
  const summary=rows[start],text=norm(said(summary));
  check(interval(summary)&&summary.time>=ledger.end&&
    !/\b(?:texts?|sms|permission|911|9 1 1)\b|(?:\d[ ]*){7}/.test(text),'invalid-recap');
  if(ledger.house)check((' '+text+' ').includes(' at '+ledger.house+' '),'reversed-correction');
  let i=start+1;
  while(rows[i]?.role==='user')i++;
  const answers=rows.slice(start+1,i),offer=rows[i];
  check(bot(offer)&&same(said(offer),ask)&&interval(offer)&&[1,2].includes(answers.length),'missing-offer');
  for(const a of answers){
    check(interval(a)&&summary.endTime<=a.time&&a.endTime<=offer.time&&recapApproval(said(a))&&
      (heard(a)==null||recapApproval(heard(a))),'unconfirmed-recap');
  }
  if(answers.length===2){
    const [a,b]=answers;
    check(norm(said(a))===norm(said(b))&&Math.abs(a.time-b.time)<=250&&
      Math.min(a.endTime,b.endTime)-Math.max(a.time,b.time)>=80,'multiple-recap-answers');
  }
  // Neither the recap nor its confirmation can supply the SMS answer.
  return rows.slice(i);
}

// Return only the standalone offer and response (and, at most, one
// server-issued clarification). Speech events are verified separately.
function verify(rows,clarified,policy=require('./firstry')){
  const {permission,unclear}=policy;
  check(rows.length===(clarified?4:2),'unexpected-consent-turn');
  for(let i=0;i<rows.length;i+=2){
    const q=rows[i],a=rows[i+1];
    const eligible=i===0?s=>permission(s)||unclear(s):permission;
    check(bot(q)&&validText(q)&&same(said(q),i===0?ask:clarifyAsk)&&interval(q)&&
      a.role==='user'&&validText(a)&&interval(a)&&a.time>=q.endTime&&
      eligible(said(a))&&(heard(a)==null||eligible(heard(a))),'incomplete-consent');
  }
  return rows;
}
module.exports={checkpoint,exchange,verify,blocked,disputed,changedDecisions};
