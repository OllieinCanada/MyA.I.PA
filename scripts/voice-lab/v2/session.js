'use strict';
// Private in-memory session. Only a trusted media adapter may issue playback
// receipts. A model or transcript never supplies one. No dispatch capability.
const {randomUUID}=require('node:crypto');
const {extract,prices}=require('../../../server/controlledCallRuntime');
const {detectHazard,safetyReply}=require('../../../server/voiceHazards');
const {business}=require('../experiment');
const {spokenQuestionKey:key}=require('../../../server/spokenQuestionMatch');
const policy=business().context.controlledPolicy.pricing;
const questions={
  job:'Thanks for calling Synthetic Electric. How can we help you today?',
  safety:'Is there an electrical safety concern right now?',
  price:prices(policy,'repair')+' Would you like to continue?',
  name:'What is your name?',streetAddress:'What is the street address for the work?',
  city:'Which city is that in?',callback:'Can the team call you back on this number?',
  preferredStartDate:'When would you prefer the work to start?',
  bestCallbackTime:'When would you prefer a callback?',
  additions:'Is there anything else you would like to add?',
  permission:'May I text the business these details and send you a confirmation?'
};
// A trusted media player can acknowledge whole clauses independently.
const pricing=Object.freeze(questions.price.split(/(?<=\.) /));
const detailFields=['name','streetAddress','city','callback','preferredStartDate','bestCallbackTime','additions'];

const yes=/^yes(?:[,.]? you may)?[.!]*$/i;
const safe=/^(?:no|nope|no safety concerns|no danger|nothing unsafe|no, just a planned installation|(?:no[,.]? )?there(?: is|[’']s) no (?:electrical )?(?:danger|safety concerns?))[.!]*$/i;
const refusal=/\b(?:do not|don't|never) (?:send|text)|\bno texts?\b/i;

function session(){
  const id=randomUUID(),facts={},trace=[],seen=new Set();
  let turn,receipt,answer,closed,sequence=0,deadline,now=0,opened=0;
  let nextClause=0,lastEnd=0;
  const snapshot=()=>structuredClone({id,turn,closed,fields:facts,trace,dispatchEnabled:false});
  function record(rule){
    trace.push({number:turn.number,field:turn.field,rule,saved:Object.keys(facts)});
  }
  function ask(field,text=questions[field],retry=false){
    opened=now;
    turn=Object.freeze({number:++sequence,token:randomUUID(),field,text,retry});
    answer=receipt=deadline=undefined;
  }
  function finish(reason,text){
    record(reason);
    closed={reason,text};
    turn=null;
  }
  const handoff=()=>finish('needs_review','I cannot safely finish this request. Please contact the business directly. No texts were sent.');
  function retry(reason){
    record(reason);
    if(turn.retry)return handoff();
    // Only carry over clauses whose audio completed before the interruption.
    if(turn.field==='price'){
      if(reason!=='interrupted')nextClause=0;
      return ask('price',pricing.slice(nextClause).join(' '),true);
    }
    ask(turn.field,turn.text,true);
  }
  function details(){
    const field=detailFields.find(k=>!facts[k]);
    if(field){
      const free=field==='name'&&facts.requestType==='installation';
      return ask(field,(free?prices(policy,'installation')+' ':'')+questions[field]);
    }
    const job=/ceiling fan/i.test(facts.jobDetails)?'ceiling fan '+facts.requestType:facts.jobDetails;
    ask('confirm','For '+facts.name+'. Your '+job+' request'+
      ' is at '+facts.streetAddress+' in '+facts.city+'. Your preferred start is '+facts.preferredStartDate+
      ' Callback, '+facts.bestCallbackTime+' Is that correct?');
  }
  function accept(text){
    const f=turn.field,positive=yes.test(text);
    const save=(name,value)=>{facts[name]=value;record('accepted');};
    if(f==='job'){
      const p=extract(text,'requestType',{});
      if(/\b(?:no dispatch|do not dispatch|don't dispatch)\b/i.test(text))facts.noDispatch=true;
      if(!['repair','installation'].includes(p.requestType)||!p.jobDetails)return retry('unclear_job');
      for(const k of ['jobDetails','name','streetAddress','city','preferredStartDate','bestCallbackTime'])
        if(p[k])facts[k]=p[k];
      save('requestType',p.requestType);
      return ask('safety');
    }
    if(f==='safety'){
      if(positive)return finish('hazard',safetyReply('electrical'));
      if(!safe.test(text))return retry('unclear_safety');
      save('safety','none');
      return facts.requestType==='repair'?ask('price'):details();
    }
    if(f==='permission'){
      if(!positive)return finish('withheld','No texts will be sent.');
      save('permission','yes');
      return finish('approved_simulation','This test is complete. No actual messages were sent.');
    }
    if(f==='confirm'){
      const city=text.match(/^(?:actually[, ]+)?(?:the )?city (?:is|should be) ([a-z ]{2,40})[.!]*$/i);
      if(city&&!turn.retry&&!facts.cityCorrected){
        facts.cityCorrected=true;
        facts.city=city[1].trim();
        record('city_corrected');
        return details();
      }
      const spelling=key(text)?.replace(/^(?:the spelling is|it's spelled) /,'');
      if(!turn.retry&&/^[a-z](?: [a-z]){2,}$/.test(spelling)&&spelling.replaceAll(' ','')===key(facts.city)){
        record('spelling_matched');
        return ask('confirm','Thanks, the city spelling matches. Are all the details correct?',true);
      }
      if(!positive)return retry('unconfirmed');
      save('confirmed',true);
      return ask('permission');
    }
    if(f==='price'||f==='callback'){
      if(/^(?:no(?:,? thanks)?|nope|no thank you)[.!]*$/i.test(text))return finish('declined_'+f,'Understood. No request was submitted.');
      if(!positive)return retry('unclear_assent');
      save(f,true);
    }else if(f==='additions'){
      if(!/^no[.!]*$/i.test(text))return handoff();
      save(f,'none');
    }else{
      if(positive||/^no[.!]*$/i.test(text))return retry('unexpected_boolean');
      const value=f==='name'?text.replace(/^(?:yeah,? )?(?:you can |please )?put (?:me )?down (?:as )?/i,''):text;
      const patch=extract(value,f,facts);
      if(!patch[f])return retry('unclear_detail');
      for(const k of detailFields)if(!['callback','additions'].includes(k)&&patch[k]&&!facts[k])facts[k]=patch[k];
      save(f,patch[f]);
    }
    details();
  }
  function resolve(){
    if(!answer||!receipt)return;
    if(answer.start<receipt.at&&turn.field!=='job')return retry('overlap');
    accept(answer.text);
  }
  // Events and receipt timestamps use the same monotonic call clock (ms).
  function receive(e){
    if(closed||e.session!==id||!e.id||seen.has(e.id))return;
    if(e.token!==turn.token&&e.type!=='final')return;
    seen.add(e.id);
    const text=typeof e.text==='string'?e.text.trim():'';
    if(e.type==='final'&&text){
      const danger=detectHazard(text);
      if(danger)return finish('hazard',safetyReply(danger));
      if(refusal.test(text)||/^(?:cancel|stop|never mind)\b/i.test(text)
        ||(e.token===turn.token&&turn.field==='permission'&&/^(?:no\b|nope\b|not now)/i.test(text))){
        facts.permission='no';
        return finish('declined','Understood. No texts will be sent. Goodbye.');
      }
    }
    if(e.token!==turn.token||!Number.isFinite(e.at)||e.at<now)return;
    now=e.at;
    if(deadline!=null&&now>=deadline)return retry('expired');
    if(e.type==='interrupt'){
      if(turn.field==='price'&&(!Number.isFinite(e.start)||e.start<lastEnd||e.start>now))nextClause=0;
      return retry('interrupted');
    }
    if(e.type==='clause'&&turn.field==='price'){
      // Never trust the model, text fragments, or an index alone as evidence.
      if(receipt||e.index!==nextClause||e.script!==pricing[nextClause]||
        e.complete!==true||e.cleared!==false||!Number.isFinite(e.start)||!Number.isFinite(e.end)||
        e.start<Math.max(opened,lastEnd)||e.end<=e.start||e.end>now)return retry('invalid_clause');
      lastEnd=e.end;
      if(++nextClause<pricing.length){
        if(answer&&answer.start<lastEnd)return retry('overlap');
        deadline=now+12000;
        return;
      }
      // An interrupted confirmation question can only be asked again.
      nextClause=pricing.length-1;
      receipt={at:lastEnd};
      deadline=now+12000;
      return resolve();
    }
    if(e.type==='played'){
      if(receipt)return;
      if(e.complete!==true||e.cleared!==false||e.script!==turn.text)return retry('incomplete_playback');
      if(!Number.isFinite(e.end)||e.end<opened||e.end>now)return retry('invalid_receipt');
      receipt={at:e.end};
    }else if(e.type==='final'){
      if(!text||text.length>1000||!Number.isFinite(e.start)||e.start<opened||e.start>now)return retry('invalid_reply');
      if(answer)return retry('conflicting_replies');
      answer={text,start:e.start};
    }else if(!['partial','tick'].includes(e.type))return;
    if(e.type==='played'&&!answer)deadline=now+12000;
    if(e.type==='tick'&&deadline==null)deadline=now+12000;
    if(e.type==='partial'||e.type==='final')deadline=Math.min(deadline??Infinity,now+1800);
    resolve();
  }
  ask('job');
  return {snapshot,receive};
}
module.exports={session,questions,pricing};
