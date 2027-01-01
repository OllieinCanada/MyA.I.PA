'use strict';
// Only repeatPhone24 supplies the verified carrier route. On the V2.6
// test line both copies are for that handset. Never use a spoken destination.
const {setTimeout:wait}=require('node:timers/promises');
const {norm}=require('./copyPolicy');
const {singleOffer,confirmationYes,smsConfidence,highConfidence,hazard}=require('./firstryBackend24');
const {eligible}=require('./firstryTown24');
const {blocked,disputed}=require('./firstryConsent');
const {independent}=require('./firstryFixed22');
const offer=require('./firstryText24.json');
const fan=require('./firstryFanRates24.json');
const clips25={
  fan:require('./firstryAudio22/manifest.json').find(a=>a.step==='RATES'),
  ...require('./firstryAudio25.json')
};
const {label}=require('./firstryLive');
const {firstName}=require('./firstryPrompts25');
const {printable}=require('./firstryAnswers25');
const dave=require('./daveSpeech26');
const accepted=new Set(['queued','accepted','sending','sent','delivered']);
const versions=r=>[r.message,r.originalTranscript,r.metadata?.llmConsumedTranscript].filter(v=>v!=null);
const clean=r=>!r.interrupted&&!r.isFiltered&&!r.detectedThreats?.length&&typeof r.message==='string';

// Match the customer layout in server/compositeCallNotifications without
// importing the production sender or making a real scheduling commitment.
function callerReceipt({note,paid,recapped,testConsent,daveIntake},business=false){
  const v25=testConsent.v25===true;
  const missing=v25?'To confirm':'Unverified';
  const field=(key,value)=>{
    if(note.unverified?.[key]||typeof value!=='string')return missing;
    const text=value.trim().replace(/[’‘]/g,"'");
    if(v25)return printable(text)?text:missing;
    if(!/^[a-z0-9 ,.'-]{1,100}$/i.test(text)||/\w\.\w/.test(text)||text.replace(/\D/g,'').length>6)return missing;
    return text;
  };
  const work=field('job',note.work);
  const description=v25&&!note.work?field('job',note.details.jobDescription):missing;
  const kind=/ (repair|installation|service visit)$/i.exec(work)?.[1].toLowerCase();
  const type={repair:'Repair',installation:'New installation','service visit':'Service call'}[kind];
  const category=v25&&!note.unverified?.jobKind&&
    ({repair:'Repair',install:'New installation',service:'Service call'})[note.jobCategory];
  const street=field('address',note.details.streetAddress),town=field('town',note.city);
  const location=street===missing&&town===missing?missing:street+', '+town;
  const name=v25&&!note.unverified?.name&&typeof note.details.name==='string'&&firstName(note.details.name);
  if(daveIntake)return [
    "DAVE'S ELECTRICAL",
    ...(business?['Business copy (test)','Customer: '+field('name',note.details.name),'Callback: This number']:
      [name&&note.salutation===name?'Thanks for calling, '+name+'!':'Thanks for calling!']),
    'Job type: '+(require('./daveIntake26').categories[note.jobCategory]||missing),
    ...(note.details.jobDescription?['Job: '+description]:[]),
    'Location: '+location,
    ...(note.details.technician?['Technician notes: '+field('technician',note.details.technician)]:[]),
    ...(note.details.workTime?['Preferred start date: '+field('workTime',note.details.workTime)]:[]),
    ...(note.details.callbackTime?['Preferred callback: '+field('callbackTime',note.details.callbackTime)]:[]),
    'Reply STOP to opt out.'
  ].join('\n');
  const lines=[
    label.toUpperCase(),
    ...(v25?[name?'Thanks for calling, '+name+'!':'Thanks for calling!']:[]),
    'Job type: '+(type||category||missing),
    'Job: '+(type?work[0].toUpperCase()+work.slice(1):description),
    'Location: '+location,
    'Preferred start date: '+field('workTime',note.details.workTime),
    'Preferred callback: '+field('callbackTime',note.details.callbackTime)
  ];
  if(recapped&&paid&&!testConsent.unpriced&&!testConsent.free){
    // Only print amounts from the known V2.5 rate disclosure. If the
    // recording changes, keep the general pricing reminder until updated.
    if(v25&&clips25.fan.text.startsWith('The minimum service visit costs five hundred dollars. Labour costs fifty dollars per hour.'))
      lines.push('Minimum service visit: $500','Labour: $50/hour');
    lines.push('Pricing: Final price confirmed after assessment, before work starts.');
  }
  if(recapped&&testConsent.free)lines.push('Pricing: Free installation quote.');
  if(!v25)lines.push('Scheduling: No visit or callback was booked.');
  lines.push(v25?'Have a great day!':'Thanks for calling Firstry Electrical. Have a great day!',
    'Reply STOP to opt out.');
  return lines.join('\n');
}

const verified=e=>e?.played&&e.fresh&&!e.split&&!e.conflict&&!e.refusal&&!e.questioned&&!e.timeout;
function intakeReceipt(s,state){
  const c=state.testConsent;
  if(!s.v25||!c.v25||!c.approval||c.approval!==state.rateApproval||
     s.pendingText?.consent!==c||s.pendingText.note!==s.submitted||state.note!==s.submitted)return;
  const orders=s.events.filter(e=>e.kind==='order');
  const price=orders.findLast(e=>e.step==='RATES'),[ask,last]=orders.slice(-2);
  if(!price||price.id!==c.approval||price.id>=c.offer||ask?.step!=='OFFER'||
     last?.step!=='SMS_PENDING'||!last.terminal||ask.id!==c.offer||last.id!==ask.id+1)return;
  const recorded=(o,clip)=>o.text===clip.text&&s.recordings.some(r=>
    r.step===o.step&&r.id===o.id&&r.digest===clip.sha256);
  const proof=order=>s.events.find(e=>e.kind==='evidence'&&e.step===order.step&&e.id===order.id);
  const rate=proof(price),sms=proof(ask);
  if(!recorded(price,dave.pricing(state.note.jobCategory)))return;
  if(rate?.path==='free-quote-confidence'){
    if(!rate.unanimous||!require('./daveIntake26').confidentFreeQuote(state.note.jobCategory,rate))return;
  }else if(!verified(rate)||rate.deferRates||rate.path==='rates-confidence'&&!highConfidence(rate))return;
  // Repeated offers cannot reuse the previous permission or recording.
  const offers=orders.filter(o=>o.step==='OFFER'&&o.id>price.id);
  if(offers.some((o,i)=>!recorded(o,dave.offer)||i&&!s.events.some(e=>
      e.kind==='offer-answer'&&e.id===o.id&&e.text)))return;
  if(c.prelude!==s.events.find(e=>e.kind==='offer-answer'&&e.id===ask.id)?.text)return;
  if(!verified(sms)||c.scored&&(sms.path!=='confirmation-confidence'||!smsConfidence(sms,true)))return;
  return state;
}

function approved(s){
  if(!/^socket-10(?:00|05)$/.test(s.done)||s.telemetry?.parseErrors!==0||s.events.length>=470)return;
  const state=s.manager.snapshot(),c=state.testConsent;
  if(!c||state.step!=='SMS_PENDING'||!state.callbackVerified||
     !['partial intake',state.daveIntake?'collected intake':'confirmed intake'].includes(state.note?.status))return;
  if(state.daveIntake)return intakeReceipt(s,state);
  const note=state.note,covered=!note.coverageDisputed&&(note.city==='Grimsby'||eligible(note.city))&&note.addressCheck!=='conflict';
  if(note.followUp.some(x=>['workChange','freeQuote'].includes(x.field)))return;
  const deferred=!!c.deferredRates;
  if(deferred&&(!s.v25||!c.unpriced||c.approval25||c.fanApproval||note.unverified?.pricing!=='Unverified'||
     !note.followUp.some(x=>x.field==='pricing')))return;
  if(c.unpriced){
    // A deferred decision still needs the full recording and scored
    // reply below. The receipt must omit prices and any free-quote claim.
    if(state.paid||c.free||note.status!=='partial intake'||(note.work&&covered&&!deferred)||
       s.recordings.some(r=>r.step==='NAME'))return;
    if(!deferred&&!c.fanApproval&&!c.approval25&&(s.events.some(e=>e.kind==='order'&&e.step==='RATES')||
       s.recordings.some(r=>r.step==='RATES')))return;
  }else if(!note.work||!covered||state.paid===c.free)return;
  const last=s.events.findLast(e=>e.kind==='order');
  const evidence=step=>s.events.findLast(e=>e.kind==='evidence'&&e.step===step);
  const price=evidence(!s.v25&&c.free?'NAME':'RATES'),recap=evidence('RECAP'),sms=evidence('OFFER');
  if(!recap||!verified(sms))return;
  // V2.5 routes a scored recap directly. Require its actual score and
  // ordered turn. Nothing on this path can substitute for consent or price.
  const directRecap=s.v25&&recap.path==='recap-confidence'&&highConfidence(recap)&&
    recap.id+1===sms.id&&s.events.some(e=>e.kind==='order'&&e.id===recap.id&&e.step==='RECAP');
  if(state.recapped){
    if(!directRecap&&!verified(recap))return;
  }else{
    // A partial receipt still needs separate, verified SMS consent. An
    // unclassified V2.5 reply must be bound to the actual scored recap.
    if(state.deferredRecapId!==recap.id||note.status!=='partial intake'||
       note.unverified?.recap!=='Unverified')return;
    if(!directRecap){
      const previous=s.events.find(e=>e.kind==='evidence'&&e.id===recap.id-1);
      if(previous?.step!=='RECAP'||!previous.recapMismatch||previous.played)return;
    }
  }
  if(c.scored&&(sms.path!=='confirmation-confidence'||!smsConfidence(sms,s.v25)))return;
  // Even when the later town check fails, require the exact conditional
  // disclosure and its own affirmative before allowing a test message.
  const clips=s.v25?clips25:{fan,single:offer};
  if(s.v25){
    const contact=evidence('CONTACT');
    if(!c.v25||!verified(contact)||contact.id>=recap.id)return;
    if(!c.unpriced||c.approval25||deferred){
      const install=/ installation$/.test(note.work);
      const expected=install?clips.installation:clips.fan;
      if(!note.work||!c.unpriced&&c.free!==install||!verified(price)||price.id!==(c.deferredRates||c.approval25)||
         !!price.deferRates!==deferred||deferred&&(price.path!=='rates-confidence'||!highConfidence(price))||
         price.id>=contact.id||!s.recordings.some(r=>r.step==='RATES'&&r.id===price.id&&r.digest===expected.sha256))return;
    }
  }else if(c.fanApproval){
    if(c.free||!/^ceiling fans? repair$/.test(note.work)||!verified(price)||price.id!==c.fanApproval||
       !s.recordings.some(r=>r.id===price.id&&r.digest===clips.fan.sha256))return;
  }
  if((!c.unpriced||c.fanApproval)&&!(price?.played&&(c.free||verified(price))&&price.id<recap.id))return;
  if(!(recap.id<sms.id&&sms.id===c.offer&&last?.step==='SMS_PENDING'&&
       last.id===sms.id+1&&last.terminal))return;
  if(!s.recordings.some(r=>r.id===sms.id&&r.digest===clips.single.sha256))return;
  return state;
}

// The four-sentence lab prompt may arrive as separate assistant rows.
// Check the entire turn in each transcript, never the final question alone.
function recordedOffer(rows,i,v25,pair,prelude){
  const q=rows[i-1];
  if(!v25)return versions(q).every(v=>independent('OFFER',v)===offer.text);
  let start=i-1;
  while(start>0&&rows[start-1].role!=='user')start--;
  const parts=rows.slice(start,i);
  if(parts.length>4||!parts.every(clean))return false;
  const expected=pair?dave.offer.text:singleOffer(true).text;
  return [r=>r.message,r=>r.originalTranscript??r.message,r=>r.metadata?.llmConsumedTranscript??r.message]
    .every(read=>{
      const lines=parts.map(read);
      if(!pair||!prelude)return independent('OFFER',lines.join(' '))===expected;
      // Match the entire approved answer separately. Never search for
      // a permission question as a substring of arbitrary speech.
      return lines.some((_,n)=>n>0&&norm(lines.slice(0,n).join(' '))===norm(prelude)&&
        independent('OFFER',lines.slice(n).join(' '))===expected);
    });
}

function finalConsent(s,call,c){
  if(call?.id!==s.id||call.type!=='vapi.websocketCall'||call.status!=='ended'||
     call.endedReason!=='assistant-ended-call-after-message-spoken'||!Array.isArray(call.artifact?.messages))return false;
  const rows=call.artifact.messages.filter(r=>['user','bot','assistant'].includes(r.role));
  const stopRequested=s.pendingText?.consent===c?require('./daveIntake26').shouldStop:hazard;
  const i=rows.findLastIndex(r=>r.role==='user'),q=rows[i-1],a=rows[i];
  return i>0&&q.role!=='user'&&clean(q)&&clean(a)&&(c.scored||!disputed([q,a]))&&
    Number.isFinite(a.time)&&Number.isFinite(q.endTime)&&a.time>=q.endTime&&
    recordedOffer(rows,i,s.v25,s.pendingText?.consent===c,c.prelude)&&
    versions(a).every(v=>confirmationYes('OFFER',v,c.scored===true,s.v25)&&(c.scored||norm(v)===c.answer))&&
    rows.filter(r=>r.role==='user').every(r=>clean(r)&&versions(r).every(v=>!blocked(v)&&!stopRequested(v)));
}

function sender({sid,vapi,twilio},verifyRoute,tracking){
  const claimed=new WeakSet();
  return async function deliver(session){
    if(claimed.has(session))return 'duplicate';
    claimed.add(session);
    const until=Date.now()+45000,s=session.call,state=approved(s);
    if(!state)return 'held';
    // The final transcript may appear several seconds after the socket closes.
    // Poll reads only. Never repeat a submission, even on a timeout.
    let call;
    for(let i=0;i<9;i++){
      if(Date.now()>=until)return 'held';
      call=await vapi('call/'+s.id);
      if(call?.status==='ended'&&call.artifact?.messages?.length)break;
      await wait(2000);
    }
    if(!finalConsent(s,call,state.testConsent))return 'held';
    let prior,first,firstId;
    for(const business of state.daveIntake?[false,true]:[false]){
      // Recheck the signed route, opt-outs and note before each submission.
      // A failure on either copy never retries an earlier carrier request.
      const route=await verifyRoute(session);
      const latest=approved(s);
      if(!route||!latest||Date.now()>=until||
         first&&(first.From!==route.From||first.To!==route.To))return 'held';
      const Body=callerReceipt(latest,business);
      if(Body!==callerReceipt(state,business))return 'held';
      const {From,To}=route;
      const receipt=s.v25&&tracking?.prepare(s.id,route);
      const r=await twilio('Messages',{From,To,Body,...(receipt?{StatusCallback:receipt.url}:{})},true);
      if(r.account_sid!==sid||r.from!==From||r.to!==To||!/^SM[a-f0-9]{32}$/i.test(r.sid)||r.sid===firstId)return 'unknown';
      if(receipt)receipt.submitted(r);
      if(r.error_code||!accepted.has(r.status))return 'failed';
      first={From,To};firstId=r.sid;
      if(!prior||[...accepted].indexOf(r.status)<[...accepted].indexOf(prior))prior=r.status;
    }
    return prior;
  };
}
module.exports={sender,callerReceipt};
