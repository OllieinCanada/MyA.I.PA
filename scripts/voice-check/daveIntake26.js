'use strict';
// Registered V2.6 repeat line only. The cursor never moves backwards.
// Fields may arrive in any order, but never choose the next stage.
const {norm}=require('./copyPolicy');
const {singleOffer,hazard,cancelled,highConfidence,measured,smsConfidence,confirmationYes}=require('./firstryBackend24');
const {agreement,assent}=require('./firstryReplies25');
const {checkAddress}=require('./firstryLocation25');
const {listen}=require('./firstryHearing26');
const {read}=require('./daveDetails26');
const {inquiry}=require('./daveQuestions26');
const speech=require('./daveSpeech26');
const {firstName}=require('./firstryPrompts25');
const categories={install:'New installation',repair:'Repair',service:'Maintenance'};
const questions=[
  [2,'NAME','name'],[3,'CONTACT','phone'],[4,'LOCATION','location'],
  [5,'WORKTIME','workTime'],[6,'CALLBACKTIME','callbackTime']
];
// A reliable transcript can confirm the recap in natural language. Use
// the existing assent detector, which rejects uncertainty and corrections.
// A separate instruction or an edit is never confirmation of this draft.
function approves(raw,scored=false){
  if(agreement(raw,'RECAP')||confirmationYes('RECAP',raw))return true;
  if(!scored||!assent(raw))return false;
  const words=norm(raw);
  if(/\b(?:i said|i told you|missed|missing|forgot|left out|right now|right away|right there|turn right)\b/.test(words))return false;
  return !/\b(?:call me|price|pricing|rates?|cost|text|sms|send|book|schedule|withdraw|unsubscribe|opt out)\b/.test(words);
}
// Stop a distress request without ever turning the caller's words into
// instructions for the voice or the text. Leave ordinary addresses intact.
function shouldStop(raw){
  const words=norm(raw);
  return hazard(raw)||/\bemergencies\b/.test(words)||
    /\b(?:call(?:ing)?|dial(?:ing)?|reach|contact|get|need|phone|ring|try|for|to) (?:911|9 1 1|9 11|nine one one|nine eleven)\b/.test(words)||
    /^(?:please )?(?:911|9 1 1|nine one one|nine eleven)(?: please| now)?$/.test(words);
}
const verified=e=>e.played===true&&e.fresh===true&&!e.conflict&&!e.split&&!e.refusal&&!e.questioned&&!e.timeout;
const optOut=/\b(?:no (?:more )?(?:texts?|messages?|sms)|(?:dont|do not|never|stop) (?:send|text|message|contact)|unsubscribe|opt out|withdraw|no sms)\b/;
function noteFor(f,book,name){
  const missing=['name','phone','town','streetAddress','workTime','callbackTime'].filter(k=>!f[k]);
  if(!f.jobDescription)missing.push('job');
  if(!f.jobCategory)missing.push('jobKind');
  const addressCheck=checkAddress(book,f.streetAddress,f.town);
  if(addressCheck!=='matched')missing.push('addressCheck');
  const details=Object.freeze({...f});
  return Object.freeze({status:missing.length?'partial intake':'confirmed intake',details,
    city:f.town,jobCategory:f.jobCategory,addressCheck,salutation:name,
    unverified:Object.freeze(Object.fromEntries(missing.map(k=>[k,'Unverified']))),
    followUp:Object.freeze(missing.map(field=>Object.freeze({field,status:'To be confirmed'})))});
}
function create(options,session){
  const fields={},stages=[];
  let current,listener,name,tentativeStart,seq=0,cursor=0,optedOut=false;
  function remember(details,proof){
    // Keep the full answer in the recap. Avoid nicknames from uncertain
    // multi-word transcriptions, including when a name is corrected.
    if(details.name)name=highConfidence(proof)&&(!details.name.includes(' ')||proof.confidence>=0.9)
      ?firstName(details.name):undefined;
    Object.assign(fields,details);
  }
  function enter(stage){
    if(stages.at(-1)!==stage)stages.push(stage);
  }
  function issue(stage,step,text,extras={}){
    enter(stage);
    current={id:++seq,step,stage,text,...extras};
    listener=listen(current);
    return current;
  }
  function finish(step='CLOSED',prefix=''){
    return issue(10,step,prefix+speech.closing(step,name),{end:true});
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
  function review(text,prefix=''){
    return issue(current.stage===9?9:7,'RECAP',prefix+text,{requirePlayback:true,reviewText:text});
  }
  function advance(answer,raw,prefix=''){
    function ask(stage,step,field){
      if(step==='WORKTIME'&&tentativeStart)
        return issue(stage,step,prefix+speech.checkStart(tentativeStart),{field});
      const text=prefix?prefix+speech.resume({step},fields):speech.question(step,current,fields,answer,name,raw);
      return issue(stage,step,text,{field,...(step==='CONTACT'?{requirePlayback:true,contactQuestion:speech.contact}:{})});
    }
    // One location step, with at most one question for a missing component.
    if(current.step==='LOCATION'){
      if(fields.town&&!fields.streetAddress)return ask(4,'STREETADDRESS','streetAddress');
      if(fields.streetAddress&&!fields.town)return ask(4,'TOWN','town');
    }
    while(cursor<questions.length){
      const [stage,step,field]=questions[cursor++];
      enter(stage);
      if(field==='location'){
        if(fields.streetAddress&&fields.town)continue;
        if(fields.streetAddress)return ask(4,'TOWN','town');
        if(fields.town)return ask(4,'STREETADDRESS','streetAddress');
      }
      if(!fields[field])return ask(stage,step,field);
    }
    if(!fields.jobCategory&&!fields.jobDescription)return stopUnverified();
    return review(speech.recap(fields),prefix);
  }
  function interrupt(q,proof){
    const {stage,step,field,equipment,requirePlayback,contactQuestion}=current;
    const prefix=q.reply+' ';
    if(cancelled(norm(q.rest))){cancel();return finish('CANCELLED');}
    // A question can accompany new facts, never permission or approval.
    const facts=proof.questionFacts||proof;
    const reliable=highConfidence(facts)&&!facts.conflict&&!facts.split&&!facts.timeout;
    const updates=q.rest&&reliable?collect(q.rest,facts):{};
    if(step==='OFFER'||step==='RECAP'){
      if(step==='OFFER'&&(proof.refusal||/\b(?:no|nope|nah|decline)\b/.test(norm(q.rest))))optedOut=true;
      const changes=changesToDraft(updates);
      if(Object.keys(changes).length){
        cancel();remember(changes,facts);
        return review(speech.recap(changes,true),prefix);
      }
      if(step==='OFFER'){
        if(optedOut)return finish('NO_TEXTS',prefix);
        // Speech and the verified recording have separate playback windows.
        return issue(9,'OFFER',singleOffer(false).text,{recorded:true,prelude:q.reply});
      }
      // If the readback was cut short, the caller still needs to hear it.
      return review(proof.played&&!q.repeat?'Do I have those details right?':current.reviewText,prefix);
    }
    remember(updates,facts);
    if(stage===1){
      if(fields.jobDescription)return advance(updates,q.rest,prefix);
      if(fields.jobCategory)return issue(1,'TASK',prefix+speech.resume({step:'TASK'},fields),{equipment:true});
    }else if(fields[field]||step==='LOCATION'&&(fields.town||fields.streetAddress)){
      return advance(updates,q.rest,prefix);
    }
    return issue(stage,step,prefix+speech.resume(current,fields,tentativeStart),
      {field,equipment,requirePlayback,contactQuestion});
  }
  function changesToDraft(values){
    return Object.fromEntries(Object.entries(values).filter(([key,value])=>norm(fields[key])!==norm(value)));
  }
  // Interpret the same facts consistently, with or without a side question.
  function collect(raw,proof){
    const {step}=current;
    const affirmingStart=step==='WORKTIME'&&tentativeStart&&approves(raw,highConfidence(proof));
    const details=read(raw,affirmingStart?{...current,affirmingStart}:current,proof,listener);
    // "Maintenance today" may describe the reason for today's call.
    // Save a hint for step five. An explicit start date always wins.
    if(step==='OPEN'&&details.workTime&&!details.jobDescription&&
       /^(?:new installation|installation|maintenance|repairs?) today$/.test(norm(raw))){
      tentativeStart=details.workTime;
      delete details.workTime;
    }
    if(affirmingStart&&!details.workTime)details.workTime=tentativeStart;
    return details;
  }
  function next(id,raw='',proof={}){
    if(current.end||current.id!==id)return;
    if(shouldStop(raw))return stopForHazard();
    if(cancelled(norm(raw))){cancel();return finish('CANCELLED');}
    checkOptOut(raw);
    const {step}=current;
    const question=!proof.timeout&&inquiry(raw,step);
    if(question)return interrupt(question,proof);
    if(step==='RECAP'||step==='OFFER'){
      const yes=verified(proof);
      const edits=read(raw,current,proof,listener);
      const changes=changesToDraft(edits);
      const changed=Object.keys(changes).length>0;
      // Keep the interview cursor in place. Only a fresh reply to this
      // new prompt can confirm the revision. Invalidate any older offer.
      if(changed){
        cancel();
        if(!proof.editEligible&&!(verified({...proof,refusal:false})&&highConfidence(proof)))return finish('HOLD');
        if(step==='OFFER'&&/^(?:no|nope|nah)\b/.test(norm(raw)))optedOut=true;
        remember(changes,proof);
        return review(speech.recap(changes,true));
      }
      const confidentRecap=step==='RECAP'&&highConfidence(proof);
      if(step==='RECAP'&&yes&&(!measured(proof)||confidentRecap)&&approves(raw,confidentRecap)){
        // The lab's handoff is session-local. Never persist customer values
        // in delivery logs, call an office API, approve a price or book work.
        if(current.stage===7)enter(8);
        session.submitted=noteFor(fields,options.niagara,name);
        enter(9);
        if(options.testText!==true||optedOut||!fields.phone||
           fields.phone!=='caller'&&!options.matchesCaller?.(fields.phone))return finish();
        return issue(9,'OFFER',singleOffer(false).text,{recorded:true});
      }
      const scored=smsConfidence(proof,true);
      if(step==='OFFER'&&yes&&!optedOut&&session.submitted&&(!measured(proof)||scored)&&
         confirmationYes('OFFER',raw,scored,true)){
        // Queue once before the thank-you. The existing sender still needs
        // final transcript, audio, consent and carrier checks after hangup.
        const consent=Object.freeze({offer:id,answer:norm(raw),scored,v25:true,unpriced:true,
          ...(current.prelude?{prelude:current.prelude}:{})});
        session.pendingText=Object.freeze({note:session.submitted,consent});
        return finish('SMS_PENDING');
      }
      return step==='RECAP'?stopUnverified():finish('NO_TEXTS');
    }
    let details={};
    if(!proof.timeout&&(highConfidence(proof)||proof.played&&proof.ordinary||step==='CONTACT'&&verified(proof))){
      details=collect(raw,proof);
      if(step==='WORKTIME'&&tentativeStart&&!details.workTime&&/^(?:no|nope|nah|not today|no not today)$/.test(norm(raw))){
        tentativeStart=undefined;
        return issue(5,'WORKTIME',speech.otherStart,{field:'workTime'});
      }
      remember(details,proof);
    }
    if((step==='OPEN'||step==='TASK'&&!current.equipment&&fields.jobCategory)&&!fields.jobDescription&&!proof.timeout)
      return issue(1,'TASK',speech.task(fields.jobCategory,raw),{equipment:!!fields.jobCategory});
    return advance(details,raw);
  }
  issue(1,'OPEN',speech.greeting);
  return {current:()=>current,next,interim:line=>listener.interim(line),checkOptOut,stopForHazard,stopUnverified,revoke,
    snapshot:()=>({step:current.step,stages:[...stages],draft:{...fields},daveIntake:true,
      note:session.submitted,recapped:!!session.submitted,paid:false,sent:0,smsPreview:false,
      safetyStatus:current.step==='DANGER'?'hazard':'unverified',callbackVerified:!!session.submitted?.details.phone,
      testConsent:session.pendingText?.consent})};
}
module.exports={create,greeting:speech.greeting,approves,categories,shouldStop};
