'use strict';
// A proposed name is useful for a question. Only a resolved town may
// reach the existing service area, disclosure and receipt checks.
const {names}=require('./firstryNiagara22');
const {cityChoices,key}=require('./location');
const {place,townChoice}=require('./firstryOrdinary24');
const {municipality}=require('./niagaraDirectory25');

function sound(s){
  // English consonant groups, including nasal substitutions and the
  // silent letters of common endings. Never treat a sound code as proof.
  return key(s).replace(/ /g,'').replace(/ph/g,'f').replace(/ght/g,'t')
    .replace(/ck|qu|[kq]/g,'c').replace(/[fv]/g,'f').replace(/[mn]/g,'n')
    .replace(/[sz]/g,'s').replace(/[dt]/g,'t').replace(/[aeiouyh]/g,'')
    .replace(/(.)\1+/g,'$1');
}
function matchTown(raw){
  if(typeof raw!=='string'||raw.length>80||/[^a-z .’',-]/i.test(raw))return;
  const cue=townChoice(raw,false);
  if(cue)return {name:cue,explicit:true};
  const exact=place(raw,false);
  if(exact)return {name:exact,exact:true};
  const words=key(raw).replace(/^(?:actually |sorry |i said |i meant )/,'')
    .replace(/^(?:its |it is |the job is |the work is |the town is )?(?:in )?/,'')
    .replace(/^(?:the )?(?:town|city|township) of /,'').replace(/ (?:on|ontario)$/,'');
  if(words.length<4||/\b(?:no|not|never|yes|or|and|near|outside|maybe|unsure|instead|from|except|stop|text|street|st$|road|rd|lane|avenue|ave|drive|court|way|place|blvd)\b/.test(words))return;
  const spelling=cityChoices(words,names),code=sound(words);
  const spoken=code.length<3?[]:names.filter(n=>sound(n)===code&&Math.abs(key(n).length-words.length)<=4);
  const agreement=spelling.filter(n=>spoken.includes(n));
  const options=agreement.length?agreement:[...new Set([...spelling,...spoken])];
  if(options.length===1)return {name:options[0],suggested:true};
}
function checkAddress(book,address,city){
  if(!address)return 'missing';
  if(!book?.lookup)return 'unavailable';
  const towns=book.lookup(address);
  if(!towns.length)return 'unlisted';
  if(!city)return 'unconfirmed';
  if(!towns.includes(municipality(city)))return 'conflict';
  return towns.length>1?'multiple':'matched';
}
function resolve(input,book,address){
  const name=input?.name;
  const status=checkAddress(book,address,name);
  if(!name||input.disputed)return {question:'Please tell me just the town where the work is needed.'};
  if(status==='conflict')return {question:'That address appears in a different municipality. Which town is the job in?'};
  const pair=name==='Beamsville'||name==='Grimsby';
  // An exact civic match can disambiguate the municipality of Grimsby.
  // A Lincoln address alone cannot distinguish Beamsville from Vineland.
  if(input.explicit||input.exact&&(!pair||name==='Grimsby'&&status==='matched'))return {city:name};
  if(input.suggested)return {suggestion:name,question:'Did you mean '+name+'? If not, please say the correct town.'};
  return {offerCues:true,question:'Which town is it? Say Bravo for Beamsville, Golf for Grimsby, or tell me another town.'};
}
// Let the legacy parser validate the civic number and street, retaining
// the direction. Dropping it could turn two different roads into one.
function directionalDetail(field,raw,parse){
  if(field!=='streetAddress'&&field!=='streetName')return;
  const split=/^(.+?) (north|south|east|west|[nsew])[.! ]*$/i.exec(raw);
  if(!split)return;
  const result=parse(field,split[1]);
  const name=result?.streetAddress?'streetAddress':'streetName';
  if(result?.[name])return {[name]:result[name]+' '+split[2]};
}
function clarify(prompt,raw){
  if(/[?？]/.test(raw))return;
  if(prompt.suggestion&&/^(?:yes|yeah|yep|right|correct|thats right|yes please|yes thats correct|yes it is)$/.test(key(raw)))
    return prompt.suggestion;
  const corrected=raw.replace(/^(?:no[, ]+|actually[, ]+|i meant |i said )/i,'');
  return townChoice(corrected,prompt.offerCues)||place(corrected,false);
}
module.exports={matchTown,resolve,clarify,checkAddress,directionalDetail};
