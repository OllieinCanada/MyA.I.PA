'use strict';
// A proposed name is useful for a question. Only a resolved town may
// reach the existing service area, disclosure and receipt checks.
const {names}=require('./firstryNiagara22');
const {cityChoices,key}=require('./location');
const {place,townChoice}=require('./firstryOrdinary24');
const {jobLocation}=require('./firstryTown24');
const {norm}=require('./copyPolicy');
const {municipality}=require('./niagaraDirectory25');
const {assent,uncertain}=require('./firstryReplies25');
const choices=Object.freeze(['Beamsville','Grimsby']);
// Match the longest name first, so West Lincoln is one location.
const byName=new Map(names.map(name=>[key(name),name]));
const townPattern=new RegExp('\\b(?:'+[...byName.keys()].sort((a,b)=>b.length-a.length).join('|')+')\\b','g');

function sound(s){
  // English consonant groups, including nasal substitutions and the
  // silent letters of common endings. Never treat a sound code as proof.
  return key(s).replace(/ /g,'').replace(/ph/g,'f').replace(/ght/g,'t')
    .replace(/ck|qu|[kq]/g,'c').replace(/[fv]/g,'f').replace(/[mn]/g,'n')
    .replace(/[sz]/g,'s').replace(/[dt]/g,'t').replace(/[aeiouyh]/g,'')
    .replace(/(.)\1+/g,'$1');
}
function matchTown(raw,scored=false){
  if(typeof raw!=='string'||raw.length>80)return;
  if(scored)raw=raw.replace(/!+\s*$/,'');
  if(/[^a-z .’',-]/i.test(raw))return;
  const cue=townChoice(raw,false);
  if(cue)return {name:cue,explicit:true};
  const exact=place(raw,false)||(scored&&choice({},raw));
  if(exact)return scored?{name:exact,exact:true,confident:true}:{name:exact,exact:true};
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
// Extract only an explicit job location, not where the caller lives.
function jobTown(raw){
  return jobLocation(norm(raw),words=>matchTown(words));
}
// A caller may give town and full civic address in either order. Only
// take the shortcut for one exact town and one independently parsed street.
function fullLocation(raw,parse){
  if(typeof raw!=='string'||raw.length>160||uncertain(raw))return;
  const line=raw.trim().replace(/[.!]+$/,'');
  const first=/^(.+?)(?:, +| +at +)(\d.+)$/i.exec(line);
  const last=/^(\d.+?)(?:, +| +in +)([a-z .'-]+)$/i.exec(line);
  if(!!first===!!last)return;
  const town=matchTown(first?first[1]:last[2],true);
  if(!town?.exact)return;
  const street=parse('streetAddress',first?first[2]:last[1]);
  if(street?.streetAddress)return {town,street:street.streetAddress};
}
function checkAddress(book,address,city){
  if(!address)return 'missing';
  if(!book?.lookup)return 'unavailable';
  // Keep the complete address for the caller. A unit must not hide a
  // known conflict between the civic address and the stated municipality.
  const civic=address.replace(/^(?:unit|apartment|apt\.?|suite) [\da-z-]+,? (?:at )?(?=\d)/i,'')
    .replace(/,? (?:unit|apartment|apt\.?|suite) [\da-z-]+$/i,'');
  const towns=book.lookup(civic);
  if(!towns.length)return 'unlisted';
  if(!city)return 'unconfirmed';
  if(!towns.includes(municipality(city)))return 'conflict';
  return towns.length>1?'multiple':'matched';
}
function resolve(input,book,address){
  const name=input?.name;
  const status=checkAddress(book,address,name);
  if(!name||input.disputed)return {question:'Please tell me just the town where the work is needed.'};
  // Record the town spoken by the caller. A contradictory directory entry
  // still prevents automatic service eligibility in the manager.
  if(input.exact&&input.confident)return {city:name};
  const pair=name==='Beamsville'||name==='Grimsby';
  if(status==='conflict')return {question:'That address appears in a different municipality. Which town is the job in?'};
  // An exact civic match can disambiguate the municipality of Grimsby.
  // A Lincoln address alone cannot distinguish Beamsville from Vineland.
  if(input.explicit||input.exact&&(!pair||name==='Grimsby'&&status==='matched'))return {city:name};
  if(input.suggested)return {suggestion:name,question:'Did you mean '+name+'?'};
  return {offerCues:true,choices,question:'Is the job in '+choices[0]+', '+choices[1]+', or somewhere else?'};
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
// Resolve positions against this turn's actual choices. A single-town
// suggestion or an open question has no first/second answer.
function choice(prompt,raw){
  const words=key(raw);
  if(!words||uncertain(raw)||/\b(?:street|road|avenue|lane|drive|place|boulevard|rd|ave|near|outside|from|other|which|minute|moment|sec|hang on|(?:a|one|1) second|second thought|last time|first time|st$)\b/.test(words))return;
  const selected=new Set((words.match(townPattern)||[]).map(word=>byName.get(word)));
  if(prompt.choices?.length===2){
    const [first,second]=prompt.choices;
    if(/\b(?:first|1st|former|bravo)\b/.test(words))selected.add(first);
    if(/\b(?:second|2nd|latter|last|golf)\b/.test(words))selected.add(second);
    // Vapi renders both "the first one" and "the second one" with a
    // trailing digit 1. That noun is not a second selection.
    for(const [,number] of words.matchAll(/(?:^|\b(?:option|number|choice|town) )(one|two|1|2)\b/g)){
      selected.add(number==='1'||number==='one'?first:second);
    }
  }
  if(selected.size)return selected.size===1?[...selected][0]:undefined;
  if(prompt.suggestion&&assent(raw))return prompt.suggestion;
}
function clarify(prompt,raw,scored=false){
  if(/[?？]/.test(raw))return;
  // "No, you're right" withdraws an objection to a single town. Never
  // use this interpretation for a choice, a bare no, or any permission.
  if(scored&&prompt.suggestion&&!prompt.choices&&
     /^no (?:youre|you are|thats|that is) (?:right|correct)$/.test(key(raw)))return prompt.suggestion;
  if(!scored&&prompt.suggestion&&/^(?:yes|yeah|yep|right|correct|thats right|yes please|yes thats correct|yes it is)$/.test(key(raw)))
    return prompt.suggestion;
  const corrected=raw.replace(/^(?:no[, ]+|actually[, ]+|i meant |i said )/i,'');
  if(scored){
    const resolved=choice(prompt,raw);
    if(resolved)return resolved;
    // Preserve explicit corrections such as "Beamsville, not Grimsby".
  }
  return townChoice(corrected,prompt.offerCues)||place(corrected,false);
}
module.exports={fullLocation,matchTown,jobTown,resolve,clarify,checkAddress,directionalDetail};
