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
const clips={equipmentAgain:'Yes it is.',equipmentYes:'Yes.',newJob:'This is a new installation.',fault:'It stopped working.',
  inspect:'Please inspect my electrical panel.',safeAgain:'No danger.',repeat:'Please repeat that.'};
module.exports={response,clips};
