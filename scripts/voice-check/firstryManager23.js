'use strict';
// Per-call state for signed V2.3 WebSocket simulations. The only permitted
// contact is a reserved fictional NANP number, never a delivery destination.
const {norm}=require('./copyPolicy');
const {apply,sameDetail}=require('./firstryMemory');
const contact='Is the number you called from the best number for a callback?';
const checkContact='May the electrician call you back on this number?';
const address=['streetAddress','streetName','houseNumber'];
const group=k=>address.includes(k)?'streetAddress':k;
const valid=n=>typeof n==='string'&&/^\+190555501\d\d$/.test(n);
const unknown=/^(?:yes|no|nope|maybe|yes please|some time|i dont know|i do not know|i have no idea|not sure|im not sure|unknown|unsure|skip(?: it)?|i just told you|i already told you|whatever)$/;
function create(number){
  if(!valid(number))throw Error('lab callback number');
  const retry=new Set(), missing=new Set();
  let verified=false, report=null, sequence=0, consumed=0, lastReply;
  function claim(question,reply){
    // The call's ordered bot count is the question ID, independent of how
    // many tool calls or transcript fragments arrived for the same speech.
    if(!Number.isFinite(reply)||question<=sequence||reply<=consumed)return false;
    sequence=question; consumed=reply; return true;
  }
  function tryAgain(key){
    const k=group(key);
    if(retry.has(k))return false;
    retry.add(k);
    return true;
  }
  function defer(k,fields){
    missing.add(k);
    delete fields[k];
    if(address.includes(k))delete fields.streetAddress;
  }
  function skipped(key){
    return [...missing].some(k=>group(k)===group(key));
  }
  function next(fields){
    for(const key of ['name','streetAddress','workTime','callbackTime']){
      if(fields[key]||skipped(key))continue;
      if(key==='streetAddress'){
        if(fields.streetName)return 'houseNumber';
        if(fields.houseNumber)return 'streetName';
      }
      return key;
    }
  }
  function record(fields,interpretation,current,editing,resolving,value,final){
    // Only store suggestions grounded in this answer. A model hint or
    // acknowledgement alone cannot fill a contact field.
    const heard=norm(final);
    const ask=editing?interpretation.field:current;
    if(!heard||unknown.test(heard)||!sameDetail(value,final)&&norm(value)!==heard)
      return {ask};
    const present=x=>!x.value||!unknown.test(norm(x.value))&&(
      sameDetail(x.value,final)||(' '+heard+' ').includes(' '+norm(x.value)+' '));
    if(![interpretation,...(interpretation.additional||[])].every(present))return {ask};
    const result=apply(fields,interpretation,current,editing,resolving);
    for(const k of missing)if(fields[k]||address.includes(k)&&fields.streetAddress)missing.delete(k);
    return result;
  }
  function summary(work,city,fields){
    const street=!skipped('streetAddress')&&fields.streetAddress;
    const location=street?' at '+street+', '+city:' in '+city;
    return [work+location+'.',
      fields.workTime&&'Preferred start, '+fields.workTime+'.',
      fields.callbackTime&&'Requested callback, '+fields.callbackTime+'.',
      'Is that correct?'].filter(Boolean).join(' ');
  }
  function save(work,city,fields){
    if(!verified)return;
    report={status:missing.size?'callback only':'confirmed intake',number,work,city,details:{...fields},
      followUp:[...missing].map(field=>({field,status:'To be confirmed'}))};
  }
  return {claim,tryAgain,defer,skipped,next,record,summary,save,
    contact:()=>retry.has('contact')?checkContact:contact,
    verify:()=>{verified=true;},verified:()=>verified,
    report:()=>structuredClone(report),cancel:()=>{report=null;},
    // Incomplete ordinary records cannot authorize a price, SMS or booking.
    incomplete:()=>missing.size>0,
    remember:(q,a)=>{lastReply=[q?.time,a?.endTime];},
    duplicate:(q,a)=>!!lastReply&&!!q&&!!a&&q.time===lastReply[0]&&a.endTime===lastReply[1]};
}
module.exports={create,valid,contact,checkContact};
