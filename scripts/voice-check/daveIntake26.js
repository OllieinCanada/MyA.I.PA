'use strict';
// Registered V2.6 repeat line only. Keep the July intake order, skipping
// supplied fields. A change of work always invalidates the earlier rate.
const {norm}=require('./copyPolicy');
const {hazard,cancelled,highConfidence,measured,smsConfidence,confirmationYes}=require('./firstryBackend24');
const {priceApproval}=require('./firstryDecision22');
const {checkAddress}=require('./firstryLocation25');
const {listen}=require('./firstryHearing26');
const {read}=require('./daveDetails26');
const {inquiry}=require('./daveQuestions26');
const speech=require('./daveSpeech26');
const {firstName}=require('./firstryPrompts25');
const categories={install:'New installation',repair:'Repair',service:'Maintenance'};
const questions=[
  [4,'NAME','name'],[5,'CONTACT','phone'],[6,'LOCATION','location'],
  [7,'TECHNICIAN','technician']
];
// Stop a distress request without ever turning the caller's words into
// instructions for the voice or the text. Leave ordinary addresses intact.
function shouldStop(raw){
  const words=norm(raw);
  return hazard(raw)||/\bemergencies\b/.test(words)||
    /\b(?:call(?:ing)?|dial(?:ing)?|reach|contact|get|need|phone|ring|try|for|to) (?:911|9 1 1|9 11|nine one one|nine eleven)\b/.test(words)||
    /^(?:please )?(?:911|9 1 1|nine one one|nine eleven)(?: please| now)?$/.test(words);
}
const verified=e=>e.played===true&&e.fresh===true&&!e.conflict&&!e.split&&!e.refusal&&!e.questioned&&!e.timeout;
// Continuing a free quote grants neither paid approval nor permission to text.
// A split reply is eligible only when the queue checked every reading for assent.
function confidentFreeQuote(kind,e){
  return kind==='install'&&highConfidence(e)&&e.fresh===true&&(!e.split||e.unanimous===true)&&
    !e.conflict&&!e.refusal&&!e.questioned&&!e.timeout&&!e.deferRates;
}
const optOut=/\b(?:no (?:more )?(?:texts?|messages?|sms)|(?:dont|do not|never|stop) (?:send|text|message|contact)|unsubscribe|opt out|withdraw|no sms)\b/;
function noteFor(f,book,name){
  const missing=['name','phone','town','streetAddress'].filter(k=>!f[k]);
  if(!f.jobDescription&&!f.technician)missing.push('job');
  if(!f.jobCategory)missing.push('jobKind');
  const addressCheck=checkAddress(book,f.streetAddress,f.town);
  if(addressCheck!=='matched')missing.push('addressCheck');
  const details=Object.freeze({...f});
  return Object.freeze({status:missing.length?'partial intake':'collected intake',details,
    city:f.town,jobCategory:f.jobCategory,addressCheck,salutation:name,
    unverified:Object.freeze(Object.fromEntries(missing.map(k=>[k,'Unverified']))),
    followUp:Object.freeze(missing.map(field=>Object.freeze({field,status:'To be confirmed'})))});
}
function create(options,session){
  const fields={},stages=[];
  let current,listener,name,approval,seq=0,cursor=0,optedOut=false;
  function remember(details,proof){
    if(details.name)name=highConfidence(proof)&&(!details.name.includes(' ')||proof.confidence>=0.9)
      ?firstName(details.name):undefined;
    if(details.jobCategory&&fields.jobCategory&&fields.jobCategory!==details.jobCategory){
      approval=undefined;
      delete fields.jobDescription;
      delete fields.technician;
    }
    // Preserve the original scope when a technician note adds a symptom.
    if(current.step==='TECHNICIAN'&&fields.jobDescription&&details.jobDescription&&
       !details.technician&&norm(details.jobDescription)!==norm(fields.jobDescription)){
      details.technician=details.jobDescription;
      delete details.jobDescription;
    }
    Object.assign(fields,details);
  }
  function enter(stage){
    if(stages.at(-1)!==stage)stages.push(stage);
  }
  function issue(stage,step,text,extras={}){
    enter(stage);
    current={id:++seq,step,stage,text,...extras};
    listener=listen(step==='TECHNICIAN'?{...current,step:'TASK',equipment:true}:current);
    return current;
  }
  function finish(step='CLOSED',prefix=''){
    return issue(9,step,prefix+speech.closing(step),{end:true});
  }
  function revoke(){delete session.pendingText;}
  function cancel(){
    revoke();delete session.submitted;
  }
  function stopForHazard(){
    cancel();
    if(current.end)return;
    return finish('DANGER');
  }
  function stopUnverified(){
    cancel();
    if(!current.end)return finish('HOLD');
  }
  function checkOptOut(raw){
    if(optOut.test(norm(raw))){optedOut=true;revoke();}
  }
  function rates(prelude){
    return issue(3,'RATES',speech.pricing(fields.jobCategory).text,{recorded:true,prelude,freeQuote:fields.jobCategory==='install'});
  }
  function offer(prelude){
    // Both QA copies use the registered handset. Never promote a supplied
    // callback number to a carrier destination.
    session.submitted=noteFor(fields,options.niagara,name);
    enter(8);
    if(options.testText!==true||optedOut||!fields.phone||
       fields.phone!=='caller'&&!options.matchesCaller?.(fields.phone))
      return finish(optedOut?'NO_TEXTS':'CLOSED',prelude?prelude+' ':'');
    return issue(8,'OFFER',speech.offer.text,{recorded:true,prelude});
  }
  function ask(stage,step,field,prelude){
    return issue(stage,step,(prelude?prelude+' ':'')+speech.questions[step],{field});
  }
  function advance(raw,prelude){
    if(current.step==='OPEN'||current.step==='TASK'){
      enter(2);
      if(!fields.jobCategory){
        if(current.step==='TASK'&&!prelude)return stopUnverified();
        return issue(2,'TASK',prelude?prelude+' '+speech.questions.TASK:speech.reason(raw));
      }
    }
    if(!approval)return rates(prelude);
    if(current.step==='LOCATION'){
      if(fields.town&&!fields.streetAddress)return ask(6,'STREETADDRESS','streetAddress',prelude);
      if(fields.streetAddress&&!fields.town)return ask(6,'TOWN','town',prelude);
    }
    while(cursor<questions.length){
      const [stage,step,field]=questions[cursor++];
      enter(stage);
      if(field==='location'){
        if(fields.streetAddress&&fields.town)continue;
        if(fields.streetAddress)return ask(6,'TOWN','town',prelude);
        if(fields.town)return ask(6,'STREETADDRESS','streetAddress',prelude);
      }
      if(!fields[field])return ask(stage,step,field,prelude);
    }
    return offer(prelude);
  }
  function interrupt(q,proof){
    const {step,stage,field}=current;
    if(cancelled(norm(q.rest))){cancel();return finish('CANCELLED');}
    const facts=proof.questionFacts||proof;
    const updates=q.rest&&highConfidence(facts)&&!facts.conflict&&!facts.split&&!facts.timeout
      ?read(q.rest,current,facts,listener):{};
    remember(updates,facts);
    // Questions never grant permission. Start a fresh, recorded turn
    // after the answer, even when the caller also said "yes".
    if(step==='RATES')return rates(q.reply);
    if(step==='OFFER'){
      if(proof.refusal||/\b(?:no|nope|nah|decline)\b/.test(norm(q.rest)))optedOut=true;
      cancel();
      return approval?offer(q.reply):rates(q.reply);
    }
    if(!field||fields[field]||step==='LOCATION'&&(fields.streetAddress||fields.town)||
       step==='TECHNICIAN'&&updates.jobDescription)return advance(q.rest,q.reply);
    return ask(stage,step,field,q.reply);
  }
  function next(id,raw='',proof={}){
    if(current.end||current.id!==id)return;
    if(shouldStop(raw))return stopForHazard();
    if(cancelled(norm(raw))){cancel();return finish('CANCELLED');}
    checkOptOut(raw);
    const {step}=current;
    const question=!proof.timeout&&inquiry(raw,step);
    if(question)return interrupt(question,proof);
    if(step==='RATES'){
      const clear=confidentFreeQuote(fields.jobCategory,proof)||verified(proof)&&!proof.deferRates;
      const approved=measured(proof)?highConfidence(proof)&&confirmationYes('RATES',raw,true,true):priceApproval(raw);
      if(!clear||!approved){
        // Other details can accompany a price reply. Keep them, but do
        // not strip qualifiers from a mixed reply to manufacture a yes.
        if(verified(proof)&&highConfidence(proof)){
          const extra=read(raw,current,proof,listener);
          if(Object.keys(extra).some(k=>norm(fields[k])!==norm(extra[k]))){
            remember(extra,proof);
            return rates();
          }
        }
        cancel();
        return finish(proof.refusal||/^(?:no|nope|nah|no thanks)$/.test(norm(raw))?'RATES_DECLINED':'HOLD');
      }
      approval=id;
      return advance(raw);
    }
    if(step==='OFFER'){
      const scored=smsConfidence(proof,true);
      if(verified(proof)&&!optedOut&&session.submitted&&(!measured(proof)||scored)&&
         confirmationYes('OFFER',raw,scored,true)){
        // One permission covers the two test copies only. The transport
        // still verifies the final transcript, recordings and carrier.
        const consent=Object.freeze({offer:id,answer:norm(raw),scored,v25:true,approval,
          ...(current.prelude?{prelude:current.prelude}:{})});
        session.pendingText=Object.freeze({note:session.submitted,consent});
        return finish('SMS_PENDING');
      }
      if(!optedOut&&proof.editEligible&&!/^(?:no|nope|nah)\b/.test(norm(raw))){
        const edits=read(raw,current,proof,listener);
        if(Object.keys(edits).some(k=>norm(fields[k])!==norm(edits[k]))){
          cancel();remember(edits,proof);
          return approval?offer('Thanks for the correction.'):rates();
        }
      }
      return finish('NO_TEXTS');
    }
    if(!proof.timeout&&(highConfidence(proof)||proof.played&&proof.ordinary)){
      const details=read(raw,current,proof,listener);
      remember(details,proof);
    }
    return advance(raw);
  }
  issue(1,'OPEN',speech.greeting);
  return {current:()=>current,next,interim:line=>listener.interim(line),checkOptOut,stopForHazard,stopUnverified,revoke,
    snapshot:()=>({step:current.step,stages:[...stages],draft:{...fields},daveIntake:true,
      note:session.submitted,recapped:false,paid:false,rateApproval:approval,sent:0,smsPreview:false,
      safetyStatus:current.step==='DANGER'?'hazard':'unverified',callbackVerified:!!session.submitted?.details.phone,
      testConsent:session.pendingText?.consent})};
}
module.exports={create,greeting:speech.greeting,categories,shouldStop,confidentFreeQuote};
