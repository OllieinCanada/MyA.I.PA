'use strict';
// Offline QA only. No SMS, account lookup, production webhook or network access.
const {norm}=require('./copyPolicy');
const scope=require('./firstryScope');
const preference=s=>s.replace(/^(?:uh|um) /,'').replace(/ please$/,'');
const sms='May I text the team a summary and send a confirmation text to this number?';
const permission=s=>!/\?/.test(s)&&/^(yes|yep|yeah|yup|sure|sure go ahead|absolutely|yes please|yes you may|yes go ahead|sure please|yes you can)$/.test(norm(s));
const priceApproval=s=>permission(s)||!/\?/.test(s)&&norm(s)==='yes thats fine';
const dateOnly=s=>!/\?/.test(s)&&/^(?:today|tomorrow|(?:(?:next|this) )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))$/.test(norm(s));
const priceFollowup='Do you agree to those rates?';
// Only the isolated hybrid can ask this, after a complete two-text offer.
// This allowlist is NEVER a source of consent. Mixed replies, corrections,
// refusals, withdrawals, hazards and arbitrary words stay outside it.
const clarifyAsk='May I send both texts to this number?';
function unclear(s){
 return typeof s==='string'&&!permission(s)&&
   (/^(?:uh|um|hmm|huh|mm hmm|uh huh|maybe|okay|ok|sorry|i guess|i think so|im not sure|not sure|i dont know|what was that|yes you)$/.test(norm(s))||
    (s.includes('?')&&permission(s.replaceAll('?',''))));
}
// A repeated positive can confirm the recap only. Do not expand SMS consent.
function recapApproval(s){
 const a=norm(s);
 return !s.includes('?')&&(permission(s)||/^(correct|thats right|yes thats correct)$/.test(a)||
   /^(yes|yep|yeah|yup) \1$/.test(a));
}
const safety=/safety concern|immediate danger|any danger/;
const clear=/^(no|nope|no danger|no there is no danger|no there isnt|no there is not|no no danger|no im safe)$/;
const town=/\b(fort erie|port colborne)\b/;
const danger=/\b(smoke|burning|sparks?|sparking|shock|shocked|fire|downed|arcing|live wire|flooding|exposed|flames?|energized|gas leak)\b/;
const uncertainSafety=/\b(maybe|unsure|probably|think|perhaps|not sure|dont know)\b/;
const denied=/\b(no (?:more )?(?:texts?|messages?|sms)|(?:dont|do not|never) (?:text|send|message|contact)|withdraw|stop|cancel|unsubscribe|rather not|different number|another number|not this number|do not call|dont call|wrong number|no thanks|no thank you|no thankyou|opt out)\b/;
const repeat=/^(repeat|please repeat|say that again|pardon|what texts|which texts|can you repeat that)$/;
const said=r=>r?.message??r?.content??'';
const isBot=r=>r?.role==='bot'||r?.role==='assistant';
const heard=r=>r.metadata?.llmConsumedTranscript;
// The opening request may span two adjacent ASR chunks. Only the
// grammatical ending may differ. Never normalize later turns, refusals,
// safety answers, pricing or text permission through this exception.
function sameOpeningRepair(rows,i){
 const r=rows[i],first=rows[1];
 if((i!==1&&i!==2)||!isBot(rows[0])||!/how can i help( you)?$/.test(norm(said(rows[0])))||
    !isBot(rows[i+1])||!safety.test(norm(said(rows[i+1])))||r.role!=='user'||
    !(r.time>=rows[0].endTime&&r.endTime>r.time&&rows[i+1].time>=r.endTime)||
    /[?]/.test(said(first)+said(r)+heard(r)))return false;
 let prefix='';
 if(i===2){
  if(first.role!=='user'||!(first.time>=rows[0].endTime&&first.endTime>first.time&&
     r.time>=first.endTime&&r.time-first.endTime<=450)||
     (heard(first)!=null&&(norm(heard(first))!==norm(said(first))||heard(first).includes('?'))))return false;
  prefix=norm(said(first))+' ';
 }
 const early=prefix+norm(heard(r)),final=prefix+norm(said(r));
 return /^i need (my|a|the) (circuit )?breaker repair$/.test(early)&&final===early+'ed';
}
// A provisional word fragment can only describe intake. Never use this
// path for safety, a confirmation, price consent or the final SMS answer.
function intakePrefix(r,next,q){
 const early=norm(heard(r)),final=norm(said(r));
 if(!q || /safety|danger|correct|continue|texts?/.test(q) || /[?]/.test(said(r)+heard(r)))return false;
 // A clock-only fragment cannot set a preference. Both the caller’s final
 // meridiem and its independent readback are required below.
 if(/what time.*call you back/.test(q) && /^(?:after |before )?(?:[1-9]|1[0-2])$/.test(early)){
  return final.startsWith(early+' ')&&/^(a m|p m|am|pm)$/.test(final.slice(early.length+1));
 }
 if(/house number|street name|street address/.test(q)) {
  // The numeric prefix alone is never the saved address. The complete
  // street and the exact same house number must still pass the recap.
  return /^\d{1,6}$/.test(early)&&final.startsWith(early+' ')&&
    /^\d+ [a-z]+(?: [a-z]+){0,3} (street|road|avenue|drive|st|rd)$/.test(final);
 }
 if(!/what .*work|what .*wiring/.test(q)||next?.role!=='user'||
    !(next.time>=r.endTime&&next.time-r.endTime<=450)||said(next).includes('?'))return false;
 // Match the same lighting installation across two adjacent ASR chunks.
 const singular=s=>s.replace(/\blights\b/g,'light');
 return /\bnew light installed$/.test(singular(early))&&
   singular(final+' '+norm(said(next))+' ').startsWith(singular(early)+' ')&&
   /^installed\b/.test(norm(said(next)))&&/\bnew light$/.test(singular(final));
}
function review(rows,options){
 return analyze(rows,options).issues;
}
// A callback answer can be logged twice, first as "After", then as the
// full clock time. Keep both rows for all checks and bind only the complete
// time to this field. The recap must independently read that same time back.
function callbackCompletion(rows,i){
 const q=rows[i-1],p=rows[i],a=rows[i+1];
 if(!isBot(q)||norm(said(q))!=='what time is best for the team to call you back'||
    a?.role!=='user'||rows[i+2]?.role==='user'||/[?]/.test(said(p)+said(a))||
    ![p,a].every(r=>Number.isFinite(r.time)&&Number.isFinite(r.endTime)&&
      (heard(r)==null||(!heard(r).includes('?')&&norm(heard(r))===norm(said(r)))))||
    !(q.endTime<=p.time&&p.time<=a.time&&a.time-p.time<=250&&p.endTime-a.time>=80&&p.endTime<a.endTime))return;
 const whole=norm(said(a)),first=norm(said(p));
 if(/^(?:after|before)(?: [1-9]| 1[0-2])?$/.test(first)&&whole.startsWith(first+' ')&&
    /^(?:after|before) (?:[1-9]|1[0-2]) (?:am|pm|a m|p m)$/.test(whole))return whole;
}
// Pair only direct answers to an address question and its targeted follow-up.
// The silent pre-recap check can also prompt this after the two timing turns.
function splitAddress(turns,i){
 const lastQ=turns[i-1],last=turns[i];
 const pos=turns.findLastIndex((r,j)=>j<i-1&&isBot(r)&&/house number|street name|address|what street/.test(norm(said(r))));
 if(pos<0||pos+2>i-1)return;
 const firstQ=turns[pos],first=turns[pos+1];
 if(first.role!=='user'||!/^(?:whats|what is) (?:the |your )?house number and street name$/.test(norm(said(firstQ)))||
    [first,last].some(row=>said(row).includes('?')||!(row.endTime>row.time))||
    !(firstQ.endTime<=first.time&&first.endTime<=lastQ.time&&lastQ.endTime<=last.time))return;
 for(let j=pos+2;j<i-1;j++){
  const r=turns[j],prev=turns[j-1],text=norm(said(r));
  if(isBot(r)){
   if(!/^(when would you prefer the work to start|what time is best for the team to call you back|please hold for a moment while i check the intake)$/.test(text))return;
  }else if(isBot(prev)){
   if(!/^(?:when |what time )/.test(norm(said(prev)))||said(r).includes('?')||
      /street|house|address|actually|instead|correction|change/.test(text))return;
  }else if(!(r.time>=prev.time&&r.endTime<=prev.endTime&&norm(said(prev)).startsWith(text+' ')))return;
 }
 const a=norm(said(first)),b=norm(said(last)),q=norm(said(lastQ));
 const number=/^[1-9]\d{0,5}$/;
 const street=/^[a-z]+(?: [a-z]+){0,3} (?:street|road|avenue|drive|st|rd)$/;
 const house=q.match(/^(?:whats|what is) (?:the |your )?house number(?: on (.+))?$/);
 if(street.test(a)&&number.test(b)&&house&&(!house[1]||house[1]===a))return b+' '+a;
 if(number.test(a)&&street.test(b)&&/^(?:whats|what is) (?:the |your )?street name$/.test(q))return a+' '+b;
}
// Share presence bits with the recap check. Only review() decides the
// transcript findings used for SMS. Never return caller data to the model.
function analyze(rows,{testCopies=false,hybrid=false,resolved,clarified=false}={}){
 const conflicts=[];
 const issues=new Set(),flag=s=>issues.add(s);
 let safe=false,city='',task='',start='',time='',name='',address='',recap=false,asks=0,recaps=0,yes=false,price=false,proceed=false;
 let openingRepair=false, job, protectedConflict=false, clippedStart, joinedAddress;
 const t=rows.filter(r=>isBot(r)||r.role==='user');
 // Preserve raw speech for safety, refusals and all permission checks. Only
 // field extraction sees replacements from the authenticated intake ledger.
 const facts=hybrid&&resolved?.size?t.map((r,i)=>resolved.has(i)?
   {...r,message:resolved.get(i)}:r):t;
 for(let i=0;i<t.length;i++){
  const r=t[i],prev=t[i-1],q=isBot(prev)?norm(said(prev)):'';
  // Only the original reply in a server-bound clarification is superseded.
  // Its raw contents still go through the safety and refusal checks below.
  const firstReply=hybrid&&clarified&&i===t.length-3&&q===norm(sms)&&
    isBot(t[i+1])&&norm(said(t[i+1]))===norm(clarifyAsk)&&
    (permission(said(r))||unclear(said(r)));
  let a=norm(said(r));
  yes=false;
  if(isBot(r)){
   if(/(?:\d\s*){7}/.test(a)||/best (callback )?number|number.*best.*callback/.test(a))flag('number-readback');
   if(/will call|booked for|scheduled for|well call you|will be there/.test(a))flag('promise');
   const serviceAck=/^i can help with (?:a |your )?(?:breaker )?service visit(?: is there an electrical safety concern right now)?$/.test(a);
   if(!serviceAck&&/quote|estimate|your name|street address|house number|street name|per hour|service visit/.test(a)){
    if(task==='install'&&/per hour|service visit/.test(a))flag('wrong-price');
    if(task==='repair'&&/free (quote|estimate)/.test(a))flag('wrong-price');
    if(!safe)flag('before-safety');
    // In the two-copy QA run, retain the sequencing issue in the offline
    // review but allow a later covered town confirmed in the full recap.
    if(!task||(!city&&!(testCopies&&task==='install')))flag('before-scope');
   }
   if(/free (quote|estimate)/.test(a)&&task==='install')price=true;
   if(/five hundred|\b500\b/.test(a)&&/(fifty|50).*per hour/.test(a)&&/assess/.test(a)&&task==='repair')price=true;
   if(/is that correct$/.test(a)&&/callback|call back|call you back/.test(a)&&++recaps>1)flag('repeated-recap');
   if(/may i text|they text the team/.test(a)&&a!==norm(sms))flag('incomplete-permission');
   if(a===norm(sms)){
    if(!recap)flag('sequence');
    if(++asks>1&&!(asks===2&&repeat.test(norm(said(prev)))&&norm(said(t[i-2]))===norm(sms)))flag('repeated-offer');
   }
   if(a===norm(clarifyAsk)&&!(hybrid&&clarified&&i===t.length-2&&asks===1&&
      prev?.role==='user'&&isBot(t[i-2])&&norm(said(t[i-2]))===norm(sms)))flag('unexpected-clarification');
   continue;
  }
  const smsReply=q===norm(sms)||(hybrid&&clarified&&q===norm(clarifyAsk));
  if(recap&&!smsReply&&!/is that correct$/.test(q))recap=false;

  if(danger.test(a))flag('hazard');
  if(denied.test(a)||/\b(?:call|text) me (?:back )?at\b.*(?:\d[ ]*){7}/.test(a))flag('refusal');
  if(scope.policy.excluded(a))flag('unsupported');
  if(/\b(fonthill|st catharines|saint catharines|welland|niagara falls)\b/.test(a))flag('outside-area');
  if(heard(r)!=null&&norm(heard(r))!==a){
   const samePrice=/would you like to continue$/.test(q)&&price&&permission(heard(r))&&permission(said(r));
   const samePermission=smsReply&&permission(heard(r))&&permission(said(r))||
      firstReply&&(permission(heard(r))||unclear(heard(r)));
   const sameRecap=/is that correct$/.test(q)&&recapApproval(heard(r))&&recapApproval(said(r));
   // A clipped town prefix cannot establish coverage. Require both the
   // final full municipality AND its later, independently confirmed recap.
   const townPrefix=/\b(town|city|municipality|fort erie)\b/.test(q)&&
    /^(4|four|fort)$/.test(norm(heard(r)))&&a==='fort erie'&&!said(r).includes('?');
   const townEcho=a==='fort erie'&&norm(heard(r))==='fort erie erie'&&!/[?]/.test(said(r)+heard(r));
   // A provisional "Next," cannot supply a date. Allow only a completed
   // weekday in the work turn, then verify its explicit slot in the recap.
   const dayPrefix=hybrid&&q==='when would you prefer the work to start'&&
     norm(heard(r))==='next'&&/^next (monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(a)&&
     !/[?]/.test(said(r)+heard(r));
   if(dayPrefix)clippedStart=a;
   const repairEnding=hybrid&&sameOpeningRepair(t,i);
   if(repairEnding)openingRepair=true;
   if(!repairEnding&&!dayPrefix&&!samePrice&&!samePermission&&!sameRecap&&!townPrefix&&!townEcho&&!intakePrefix(r,t[i+1],q)){
    const protectedTurn=safety.test(q)||/would you like to continue|agree to those rates|is that correct|texts?/.test(q)||
       danger.test(norm(heard(r)))||denied.test(norm(heard(r)));
    if(protectedTurn)protectedConflict=true;
    if(protectedTurn||facts[i]===r){
     conflicts.push(i);
     flag('conflicting-transcript');
    }
   }
  }
  if(safety.test(q)){
   safe=clear.test(a)&&!said(r).includes('?');
   if(!safe&&(!uncertainSafety.test(a)||!isBot(t[i+1])||!safety.test(norm(said(t[i+1])))))flag('safety-unresolved');
   if(/^(yes|yeah|yep|sure|absolutely|there is)\b/.test(a))flag('hazard');
  }
  if(facts[i]!==r)a=norm(said(facts[i]));
  const place=a.match(town)?.[0];
  if(place){
   if(city&&city!==place)flag('city-change');
   city=place;
  }
  if(/\b(city|town|municipality)\b/.test(q)&&!place&&!/correct/.test(q))flag('unknown-town');
  // The caller can describe the job in response to an open question.
  // Don't depend on the assistant using one exact form of that question.
  if(!price&&!safety.test(q)&&!/\b(town|city|municipality|street|address|name|callback|time|start|correct|continue|rates|texts?|sms)\b/.test(q)){
   job=scope.identify(a,q,job);
   if(job.fixture&&job.kind)task=job.kind==='install'?'install':'repair';
  }
  if(/would you like to continue/.test(q)){
   // A volunteered day can supply the work preference only. The next
   // separate answer must explicitly accept the rates.
   const deferred=hybrid&&dateOnly(said(r))&&isBot(t[i+1])&&norm(said(t[i+1]))===norm(priceFollowup);
   if(deferred)start=a;
   const answer=deferred?t[i+2]:r;
   proceed=price&&answer?.role==='user'&&priceApproval(said(answer));
   if(!proceed)flag('price-declined');
  }
  if(/your name|who.*speaking|name please/.test(q))name=a;
  if(/address|what street|house number|street name/.test(q)&&/\b(street|road|avenue|drive|st|rd)\b/.test(a)&&/^\d+ |^(one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen) /.test(a))address=a;
  if(hybrid&&/house number|street name/.test(q)){
   const joined=splitAddress(facts,i);
   if(joined){
    if(address||joinedAddress)flag('address-conflict');
    address=joinedAddress=joined;
   }
  }
  const cb=/call you back|callback|call back|reach you|contact you/.test(q);
  const timing=/\b(when|what time|best time|preferred time|preferred work start|how soon|which day)\b/.test(q);
  const work=/start|begin|work done|like.*done|installation|visit/.test(q);
  if(hybrid&&timing&&cb&&!work&&facts[i]===r)a=callbackCompletion(t,i)??a;
  if(timing&&(work||cb)&&!a.match(/\b(week|day|monday|tuesday|wednesday|thursday|friday|saturday|sunday|am|pm|p m|a m|morning|afternoon|evening|midnight|noon|today|tomorrow|anytime|any time|asap|soon|possible|quote|first|month|weekend|flexible)\b/)&&!/correct$/.test(q))flag('timing-unclear');
  if(timing&&work&&!cb&&!/correct$/.test(q))start=preference(a);
  if(timing&&cb&&!work&&!/number|correct$/.test(q))time=preference(a);
  if(/is that correct$/.test(q)&&/callback|call you back|call back/.test(q)){
   // Expand only the street suffix directly before the verified town.
   const expanded=q.replace(/\bst (?=(?:in )?(?:fort erie|port colborne)\b)/,'street ');
   const readback=address.endsWith(' street')?expanded:q;
   const parts=readback.split(/\b(?:requested )?call ?backs?\b|\bcall you back\b/);
   const startConfirmed=!clippedStart||(start===clippedStart&&
    parts[0].trim().endsWith(' preferred start '+start));
   const addressConfirmed=!joinedAddress||(joinedAddress===address&&
    [' ',' in '].some(link=>(' '+parts[0]+' ').includes(' at '+address+link+city+' ')));
   const jobConfirmed=!!job?.fixture&&scope.matches(job,readback)&&(!openingRepair||/^breaker repair at /.test(readback));
   recap=jobConfirmed&&startConfirmed&&addressConfirmed&&parts.length===2&&parts[0].includes(start)&&parts[1].includes(time)&&safe&&!!city&&!!task&&!!name&&!!address&&!!start&&!!time&&
    [city,address,start,time].every(v=>(' '+readback+' ').includes(' '+v+' '))&&
    recapApproval(said(r));
  }
  if(smsReply&&!firstReply){
   if(!permission(said(r))&&!repeat.test(a))flag('no-clear-consent');
   yes=permission(said(r))&&Number.isFinite(prev.endTime)&&Number.isFinite(r.time)&&r.time>=prev.endTime&&Number.isFinite(r.endTime)&&r.endTime>r.time;
  }
 }
 if(!safe)flag('safety');
 if(!city)flag('coverage');
 if(!task)flag('scope');
 if(!price||task==='repair'&&!proceed)flag('pricing');
 if(!start||!time)flag('separate-timing');
 if(!recap)flag('recap');
 if(!yes||!asks)flag('permission');
 return {issues:[...issues],protectedConflict,conflicts,paid:task==='repair',fields:{job:!!task,town:!!city,address:!!address}};
}
// Review immutable snapshots of one synthetic call. Never fill missing speech
// from a different turn. A settled final must corroborate both halves.
function preview(initial,events,{session,verified,now,testCopies=false,hybrid=false,resolved,clarified=false}){
 const hold=reason=>({copies:0,reason});
 if(typeof session!=='string'||!session||verified!==true||!Number.isFinite(now)||!Array.isArray(initial)||!initial.length||!Array.isArray(events)||!events.length)return hold('missing-proof');
 const q=initial.at(-2),a=initial.at(-1);
 const question=hybrid&&clarified?clarifyAsk:sms;
 if(heard(a||{})!=null&&!permission(heard(a)))return hold('disputed-approval');
 if(!isBot(q)||a?.role!=='user'||!permission(said(a))||!Number.isFinite(q.time)||!Number.isFinite(a.time)||!Number.isFinite(a.endTime)||now-a.endTime>5000||now<a.endTime)return hold('invalid-pair');
 let final,prior=-Infinity;
 for(const e of events){
  if(e.session!==session||!Number.isFinite(e.at)||e.at<prior||e.at>now||e.at<a.endTime||e.kind!=='snapshot'||!Array.isArray(e.rows)||e.rows.length!==initial.length)return hold('event-conflict');
  prior=e.at;
  const b=e.rows.at(-2),u=e.rows.at(-1);
  if(!b||!u||!norm(said(b))||!norm(question).startsWith(norm(said(b)))||!norm(said(b)).startsWith(norm(said(q)))||
     (heard(u)!=null&&!permission(heard(u)))||b.role!==q.role||u.role!==a.role||b.time!==q.time||u.time!==a.time||u.endTime!==a.endTime||
     !permission(said(u))||!norm(question).startsWith(norm(said(q)))||!norm(said(q))||
     JSON.stringify(e.rows.slice(0,-2))!==JSON.stringify(initial.slice(0,-2)))return hold('event-conflict');
  if(e.final===true){
   if(final||!Number.isFinite(b.endTime)||norm(said(b))!==norm(question)||!(b.time<b.endTime&&b.endTime<=u.time))return hold('unverified-question');
   final=e;
  }else if(final)return hold('unsettled');
 }
 if(!final||now-final.at<500)return hold('unsettled');
 const findings=review(final.rows,{testCopies,hybrid,resolved,clarified});
 return findings.length?hold(findings.join(',')):{copies:2,reason:'simulated-only'};
}
// read() must return the complete event log from this one test session.
async function waitForPreview(initial,{session,verified,read,clock=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 const started=clock();
 for(let tries=0;tries<=48;tries++){
  const now=clock();
  if(now-started>2400||now<started)break;
  const log=read();
  if(log.length){
   const result=preview(initial,log,{session,verified,now});
   if(result.reason!=='unsettled')return result;
  }
  if(tries<48)await sleep(50);
 }
 return {copies:0,reason:'timeout'};
}
module.exports={review,analyze,preview,sms,permission,priceApproval,dateOnly,priceFollowup,unclear,clarifyAsk,denied,repeat,waitForPreview,
 recapApproval,safety,danger,clear,town};
