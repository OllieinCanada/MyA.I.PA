'use strict';
// Only signed control actions can submit the two prewritten QA messages.
// The handset supplies the verified route. No user data goes in either body.
const {bodies,ask,clarifyAsk}=require('./firstryLive');
const {same}=require('./firstryPlayback');
const {permission}=require('./firstryDecision22');
const consent=require('./firstryConsent');
const {norm}=require('./copyPolicy');
const check=(ok,safe)=>{if(!ok)throw Object.assign(Error('SMS held'),{safe});};
const accepted=new Set(['accepted','queued','sending','sent','delivered']);
const speech=r=>['assistant','bot','user'].includes(r.role);
function permissionRecord(s,rows){
  const turns=rows.filter(speech);
  const answer=turns.at(-1),question=turns.at(-2);
  check(!s.approval&&s.validator.reason()==='verified'&&
    answer?.role==='user'&&permission(answer.message)&&question&&question.role!=='user'&&
    (same(question.message,ask)||same(question.message,clarifyAsk))&&
    !consent.disputed([question,answer]),'sms-proof');
  s.approval={at:Date.now(),answer:norm(answer.message),question:question.message,id:s.id};
}
function eligible(s){
  const a=s?.approval;
  return !!a&&!s.revoked&&a.id===s.id&&Date.now()>=a.at&&Date.now()-a.at<120000&&
    s.validator.reason()==='verified'&&s.events.length<480&&
    s.events.findLast(e=>e.kind==='order')?.step==='SMS_PENDING'&&
    s.events.some(e=>e.kind==='verdict'&&e.copies===2&&e.reason==='verified');
}
function finalCheck(s,call){
  check(call?.id===s.id&&call.type==='vapi.websocketCall'&&call.status==='ended'&&
    call.endedReason==='assistant-ended-call-after-message-spoken'&&Array.isArray(call.artifact?.messages),'sms-call');
  const rows=call.artifact.messages.filter(speech);
  const i=rows.findLastIndex(r=>r.role==='user'),q=rows[i-1],a=rows[i];
  check(i>0&&q.role!=='user'&&same(q.message,s.approval.question)&&
    Number.isFinite(a.time)&&Number.isFinite(q.endTime)&&a.time>=q.endTime&&
    [a.message,a.originalTranscript,a.metadata?.llmConsumedTranscript].filter(v=>v!=null)
      .every(v=>permission(v)&&norm(v)===s.approval.answer)&&permission(a.message)&&
    !consent.disputed([q,a])&&!q.interrupted&&!q.isFiltered&&!q.detectedThreats?.length&&
    rows.filter(r=>r.role==='user').every(r=>!consent.blocked(r.message)),'sms-final');
}
function create({sid,twilio,vapi},route,until,session,ready,noStop){
  const claims=[];
  const binding=r=>r.account_sid===sid&&r.from===route.From&&r.to===route.To;
  const summary=r=>({status:r.status,code:r.error_code??null});
  async function send(leg){
    const s=session();
    const allowed=()=>Number.isInteger(leg)&&leg===claims.length&&leg>=0&&leg<2&&
      (!leg||claims[0].accepted)&&Date.now()<until&&ready()&&eligible(s);
    check(allowed(),'sms-not-authorized');
    const [call]=await Promise.all([vapi('call/'+s.id),noStop()]);
    finalCheck(s,call);
    check(allowed(),'sms-stale');
    // Reserve before network I/O. An unknown result is never retried.
    const claim={accepted:false};
    claims.push(claim);
    const r=await twilio('Messages',{...route,Body:bodies[leg]},true);
    check(binding(r)&&/^SM[0-9a-f]{32}$/i.test(r.sid)&&!claims.some(c=>c.id===r.sid),'sms-binding');
    claim.id=r.sid;
    claim.accepted=!r.error_code&&accepted.has(r.status);
    return {...summary(r),accepted:claim.accepted};
  }
  async function receipts(){
    return Promise.all(claims.map(async c=>{
      if(!c.id)return {status:'unknown'};
      const r=await twilio('Messages/'+c.id);
      check(binding(r)&&r.sid===c.id,'sms-binding');
      if(!accepted.has(r.status)||r.error_code)c.accepted=false;
      return summary(r);
    }));
  }
  return {send,receipts};
}
module.exports={permissionRecord,eligible,create};
