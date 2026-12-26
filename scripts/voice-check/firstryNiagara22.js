'use strict';
// Recognition vocabulary only. Service eligibility stays in firstryDisputes.
// No API lookup, caller identifiers or street address matching.
const {key,cityChoices}=require('./location');
const municipalities=[
  'Fort Erie','Grimsby','Lincoln','Niagara Falls','Niagara-on-the-Lake',
  'Pelham','Port Colborne','St. Catharines','Thorold','Wainfleet','Welland','West Lincoln'
];
const communities=[
  'Beamsville','Crystal Beach','Fonthill','Jordan Station','Port Dalhousie',
  'Queenston','Ridgeway','Smithville','Stevensville','Vineland','Virgil','Chippawa'
];
const names=Object.freeze([...municipalities,...communities]);
function configure(assistant){
  const t=assistant.transcriber;
  if(t.provider!=='deepgram'||t.model!=='nova-3')throw Error('Niagara speech profile');
  assistant.transcriber={...t,keyterm:[...new Set([...t.keyterm,...names])]};
  assistant.model.messages[0].content+=' For town replies report only what the caller said, even outside the service area. Never select a town from the question. For a bare yes or no to CONFIRM_TOWN or CHECK_SERVICE_TOWN use {}. Never infer a booking, rate acceptance or text permission from it.';
}
// Compare consonants after normalizing common speech-to-text splits and
// substitutions. Only a unique short-list result can be read back.
function sound(text){
  return key(text).replace(/^saint /,'st ').replace(/ /g,'')
    .replace(/ph/g,'f').replace(/ck/g,'k').replace(/z/g,'s')
    .replace(/[aeiouy]/g,'').replace(/(.)\1+/g,'$1').replace(/n(?=sb)/g,'m');
}
function candidate(raw){
  if(typeof raw!=='string'||raw.length>80||/[^a-z '.’,-]/i.test(raw))return;
  const phrase=key(raw).replace(/^(?:no (?=its |it is |i meant )|actually |sorry )/,'')
    .replace(/^(?:its |it is |the job is |the work is |i said |i meant )?(?:in )?/,'');
  if(phrase==='well and')return {name:'Welland',exact:false};
  if(!phrase||/\b(?:no|not|never|except|outside|yes|or|and|maybe|unsure|stop|cancel|text|street|st$|rd|road|ave|avenue|drive|lane|way|place|blvd|boulevard)\b/.test(phrase))return;
  const exact=names.find(n=>key(n)===phrase);
  if(exact)return {name:exact,exact:true};
  const code=sound(phrase);
  if(code.length<3||phrase.length<5)return;
  const possible=names.filter(n=>sound(n)===code&&Math.abs(key(n).length-phrase.length)<=4);
  const spelling=cityChoices(phrase,names);
  if(possible.length===1&&(!spelling.length||spelling.includes(possible[0])))
    return {name:possible[0],exact:false};
  // A near spelling alone must have a substantial common prefix.
  if(!possible.length&&spelling.length===1&&phrase.length>=6&&
     key(spelling[0]).slice(0,4)===phrase.slice(0,4))return {name:spelling[0],exact:false};
}
function fromOpening(line){
  if(/\b(?:not|outside|except|or|near)\b/.test(key(line)))return;
  const tail=key(line).match(/\b(?:in|from) ([a-z ]{4,32})$/);
  return tail&&candidate(tail[1]);
}
module.exports={configure,names,candidate,fromOpening};
