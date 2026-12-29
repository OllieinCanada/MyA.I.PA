'use strict';
// Synthetic lab scenarios only. Do not confirm a clipped or different recap.
const {canonical}=require('./firstryRecapAudio');
function response(label,step,words,played){
  const previous=key=>played.includes(key);
  if(step==='REPEAT_FIELD'&&['install','clarify'].includes(label)&&
     /is it (?:a pool pump|the pump for your swimming pool)/i.test(words))
    return previous('equipmentYes')?'equipmentAgain':'equipmentYes';
  if(step==='TASK'){
    if(label==='clarify'&&!previous('frustrated'))return 'frustrated';
    if(['install','clarify'].includes(label)&&/is it (?:a pool pump|the pump for your swimming pool)/i.test(words))
      return 'equipmentYes';
    if(label==='service')return 'inspect';
    if(label==='repair')return 'repair';
    if(label==='install')return 'newJob';
    if(label==='clarify')return previous('frustrated')?'fault':'frustrated';
  }
  if(step==='SAFETY')return label==='danger'?null:previous('clear')?'safeAgain':'clear';
  if(step==='RECAP'){
    const work={service:'electrical panel service visit',repair:'ceiling fan repair',
      install:'pool pump installation',clarify:'pool pump repair'}[label];
    const actual=canonical(words).replace(/^swimming pool /,'pool ').replace(/\bsix\b/g,'6')
      .replace('6 in the evening','6 pm');
    return actual===work+' at 12 maple street fort erie preferred start next tuesday requested callback after 6 pm is that correct'?
      'confirm':'repeat';
  }
  if(step==='NAME'&&label!=='install'&&!previous('price'))return null;
  if(step==='RATES'&&(label==='install'||!previous('clear')))return null;
  if(step==='OFFER'&&!previous('confirm'))return null;
  if(step==='CLARIFY_SMS'&&!previous('unclear'))return null;
  return {OPEN:label,TOWN:'town',RATES:'price',NAME:'name',STREETADDRESS:'address',
    WORKTIME:'work',CALLBACKTIME:'callback',OFFER:label==='service'?'refuse':label==='clarify'?'unclear':'approve',
    CLARIFY_SMS:'approve',PREVIEWS:'courtesy',NO_TEXTS:'courtesy',VETO:'courtesy'}[step];
}
const clips={callbackAgain:'After six PM.',equipmentAgain:'Yes it is.',equipmentYes:'Yes.',newJob:'This is a new installation.',fault:'It stopped working.',
  inspect:'Please inspect my electrical panel.',safeAgain:'No danger.',repeat:'Please repeat that.'};
module.exports={response,clips};

// The callback trial supplies its own speech, never a real destination.
// Confirm only the exact expected summary. The partial case deliberately
// withholds the number so neither a guessed number nor a full recap passes.
function callbackResponse(label,step,words,played){
  const previous=k=>played.includes(k);
  if(step==='CONTACT'){
    const prompt=canonical(words);
    if(!['is the number you called from the best number for a callback',
         'may the electrician call you back on this number'].includes(prompt)){
      if(!previous('repeat')&&/\b(?:callback|call you back|number you called from)\b/.test(prompt))
        return 'repeat';
      return;
    }
    return previous('contact')?'contactAgain':'contact';
  }
  if(step==='TASK'&&label==='clarify'){
    if(/is it (?:a pool pump|the pump for your swimming pool)/i.test(words))
      return previous('equipmentYes')?'equipmentAgain':'equipmentYes';
    return 'fault';
  }
  if(step==='CLARIFY_FIELD'&&previous('callback')&&!previous('callbackAgain')&&
    /when can the team reach you|what time suits you for a call/i.test(words))return 'callbackAgain';
  if(step==='STREETADDRESS'&&label==='clarify')return 'streetOnly';
  if(['HOUSENUMBER','CLARIFY_FIELD'].includes(step)&&previous('streetOnly')&&!previous('work'))
    return 'unknownNumber';
  if(step==='RECAP'&&label==='clarify'){
    const heard=canonical(words).replace(/^swimming pool /,'pool ').replace(/\bsix\b/g,'6').replace('6 in the evening','6 pm');
    return heard==='pool pump repair in fort erie preferred start next tuesday requested callback after 6 pm is that correct'?'confirm':'repeat';
  }
  if(step==='OFFER'&&label==='clarify')return;
  return response(label,step,words,played);
}
module.exports.callbackResponse=callbackResponse;
