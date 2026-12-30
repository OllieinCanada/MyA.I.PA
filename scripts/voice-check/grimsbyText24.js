'use strict';
// One fixed test receipt. Only repeatPhone24 has the carrier route.
// No recipient, address, transcript or other intake data goes into the copy.
const {setTimeout:wait}=require('node:timers/promises');
const {norm}=require('./copyPolicy');
const {confirmationYes,highConfidence,hazard}=require('./firstryBackend24');
const {eligible}=require('./firstryTown24');
const {blocked,disputed}=require('./firstryConsent');
const {independent}=require('./firstryFixed22');
const offer=require('./firstryText24.json');
const fan=require('./firstryFanRates24.json');
const {bodies}=require('./firstryLive');
const accepted=new Set(['queued','accepted','sending','sent','delivered']);
const versions=r=>[r.message,r.originalTranscript,r.metadata?.llmConsumedTranscript].filter(v=>v!=null);
const clean=r=>!r.interrupted&&!r.isFiltered&&!r.detectedThreats?.length&&typeof r.message==='string';

function approved(s){
  if(!/^socket-10(?:00|05)$/.test(s.done)||s.telemetry?.parseErrors!==0||s.events.length>=470)return;
  const state=s.manager.snapshot(),c=state.testConsent;
  if(!c||state.step!=='SMS_PENDING'||!state.callbackVerified||
     !['partial intake','confirmed intake'].includes(state.note?.status))return;
  const note=state.note,covered=note.city==='Grimsby'||eligible(note.city);
  if(note.followUp.some(x=>['workChange','freeQuote'].includes(x.field)))return;
  if(c.unpriced){
    // Only a generic test receipt. Never bypass an attempted price decision.
    if(state.paid||c.free||note.status!=='partial intake'||(note.work&&covered)||
       s.recordings.some(r=>r.step==='NAME'))return;
    if(!c.fanApproval&&(s.events.some(e=>e.kind==='order'&&e.step==='RATES')||
       s.recordings.some(r=>r.step==='RATES')))return;
  }else if(!note.work||!covered||state.paid===c.free)return;
  const last=s.events.findLast(e=>e.kind==='order');
  const evidence=step=>s.events.findLast(e=>e.kind==='evidence'&&e.step===step);
  const price=evidence(c.free?'NAME':'RATES'),recap=evidence('RECAP'),sms=evidence('OFFER');
  const verified=e=>e?.played&&e.fresh&&!e.split&&!e.conflict&&!e.refusal&&!e.questioned&&!e.timeout;
  if(!recap||!verified(sms))return;
  if(state.recapped){
    if(!verified(recap))return;
  }else{
    // An unresolved recap is eligible only for the generic receipt, after
    // two consecutive recap turns and a new, separately verified SMS yes.
    const previous=s.events.find(e=>e.kind==='evidence'&&e.id===recap.id-1);
    if(state.deferredRecapId!==recap.id||note.status!=='partial intake'||
       note.unverified?.recap!=='Unverified'||previous?.step!=='RECAP'||
       !previous.recapMismatch||previous.played)return;
  }
  if(c.scored&&(sms.path!=='confirmation-confidence'||!highConfidence(sms)))return;
  // Even when the later town check fails, require the exact conditional
  // disclosure and its own affirmative before allowing a generic receipt.
  if(c.fanApproval){
    if(c.free||!/^ceiling fans? repair$/.test(note.work)||!verified(price)||price.id!==c.fanApproval||
       !s.recordings.some(r=>r.id===price.id&&r.digest===fan.sha256))return;
  }
  if((!c.unpriced||c.fanApproval)&&!(price?.played&&(c.free||verified(price))&&price.id<recap.id))return;
  if(!(recap.id<sms.id&&sms.id===c.offer&&last?.step==='SMS_PENDING'&&
       last.id===sms.id+1&&last.terminal))return;
  if(!s.recordings.some(r=>r.id===sms.id&&r.digest===offer.sha256))return;
  return c;
}

function finalConsent(s,call,c){
  if(call?.id!==s.id||call.type!=='vapi.websocketCall'||call.status!=='ended'||
     call.endedReason!=='assistant-ended-call-after-message-spoken'||!Array.isArray(call.artifact?.messages))return false;
  const rows=call.artifact.messages.filter(r=>['user','bot','assistant'].includes(r.role));
  const i=rows.findLastIndex(r=>r.role==='user'),q=rows[i-1],a=rows[i];
  return i>0&&q.role!=='user'&&clean(q)&&clean(a)&&(c.scored||!disputed([q,a]))&&
    Number.isFinite(a.time)&&Number.isFinite(q.endTime)&&a.time>=q.endTime&&
    versions(q).every(v=>independent('OFFER',v)===offer.text)&&
    versions(a).every(v=>confirmationYes('OFFER',v,c.scored===true)&&(c.scored||norm(v)===c.answer))&&
    rows.filter(r=>r.role==='user').every(r=>clean(r)&&versions(r).every(v=>!blocked(v)&&!hazard(v)));
}

function sender({sid,vapi,twilio},verifyRoute){
  const claimed=new WeakSet();
  return async function deliver(session){
    if(claimed.has(session))return 'duplicate';
    claimed.add(session);
    const until=Date.now()+45000,s=session.call,c=approved(s);
    if(!c)return 'held';
    // The final transcript may appear several seconds after the socket closes.
    // Poll reads only. Never repeat a submission, even on a timeout.
    let call;
    for(let i=0;i<9;i++){
      if(Date.now()>=until)return 'held';
      call=await vapi('call/'+s.id);
      if(call?.status==='ended'&&call.artifact?.messages?.length)break;
      await wait(2000);
    }
    if(!finalConsent(s,call,c))return 'held';
    const route=await verifyRoute(session);
    if(!route||!approved(s)||Date.now()>=until)return 'held';
    const {From,To}=route;
    const r=await twilio('Messages',{From,To,Body:bodies[1]},true);
    if(r.account_sid!==sid||r.from!==From||r.to!==To||!/^SM[a-f0-9]{32}$/i.test(r.sid))return 'unknown';
    return !r.error_code&&accepted.has(r.status)?r.status:'failed';
  };
}
module.exports={sender};
