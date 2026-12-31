'use strict';
// Each candidate lives only on the next ordinary question of this call.
// No caller history, name list, or comparison of unrelated confidence scores.
const {norm}=require('./copyPolicy');
const {firstName}=require('./firstryPrompts25');
const {sameDetail}=require('./firstryMemory');
const {streetKey,distance}=require('./location');
const {knownEquipment}=require('./firstryUnderstanding23');
const {uncertain}=require('./firstryReplies25');

// A sound-alike can shape the existing retry, never the stored job.
// Restrict suggestions to two-word devices recognized by the job parser.
const devices=['ceiling fan','exhaust fan','attic fan','bathroom fan','wall fan',
  'light fixture','light switch','circuit breaker','electrical panel','garage outlet',
  'water heater','smoke detector','surge protector','baseboard heater','dryer plug',
  ...require('./firstryVocabulary23').map(norm)].filter(d=>/^[a-z]+ [a-z]+$/.test(d)&&knownEquipment(d));
function sound(word){
  return word.replace(/^c(?=[eiy])/,'s').replace(/ee|ei|ie|ea/g,'i')
    .replace(/[rl]/g,'l').replace(/^[fpbv]/,'p').replace(/(.)\1+/g,'$1');
}
function equipmentSuggestion(raw){
  if(!raw||raw.length>60||uncertain(raw))return;
  const input=norm(raw).replace(/^(?:my|the|an?) /,'');
  if(!/^[a-z]{3,16} [a-z]{3,16}$/.test(input)||knownEquipment(input))return;
  const parts=input.split(' ').map(sound);
  const matches=devices.filter(d=>d.split(' ').every((word,i)=>{
    const expected=sound(word);
    return expected[0]===parts[i][0]&&distance(parts[i],expected)<=1;
  }));
  if(matches.length===1)return matches[0];
}

const instruction=/\b(?:order|request|booking|repair|service|maintenance|installation|ceiling|fan|electrician|electrical|callback|address|quote|confirm|rates?|tomorrow|today|next week|morning|afternoon|evening|repeat|right|actually|instead|hello|speaking|thanks|please|okay|yeah|yep|yup|private|anonymous|unverified)\b/;
function plausibleName(value){
  return !!firstName(value)&&!instruction.test(norm(value));
}
function question(key,prior,ordinary){
  if(key==='name'){
    // Read only a single, bounded first name on a clean turn. Never
    // echo a low-scoring surname, a command or arbitrary transcript.
    if(ordinary&&prior?.name&&!prior.name.includes(' ')&&plausibleName(prior.name))
      return {text:'Is your first name '+firstName(prior.name)+'?',confirmName:true};
    return {text:'Could you say or spell just your first name?'};
  }
  if(key==='workTime')return {text:'About when should the work start? A day or a week is fine.'};
  if(key==='callbackTime')return {text:'When is a good time for a phone call, for example morning or afternoon?'};
}
function correction(key,raw){
  const value=raw.trim().replace(/[.!]+$/,'');
  const revised=value.replace(/^(?:no[, ]+)?(?:actually|i meant|make that|sorry|correction)[, ]+/i,'');
  let text=revised;
  if(key==='name'){
    if(/^(?:no[, ]+)?(?:my name is|this is|i['’]m|i am|call me|you can call me|it['’]s|it is) /i.test(text)){
      text=text.replace(/^no[, ]+/i,'');
    }
    if(/^[a-z](?:[-. ]+[a-z]){1,29}$/i.test(text)){
      const letters=text.replace(/[-. ]/g,'').toLowerCase();
      text=letters[0].toUpperCase()+letters.slice(1);
    }
  }
  return text;
}
function agree(first,second){
  if(!first||!second)return false;
  const key=Object.keys(first)[0],a=first[key],b=second[key];
  // A complete street can corroborate an earlier fragment. Never
  // construct an address by guessing the missing number or street.
  if(second.streetAddress&&!first.streetAddress){
    const [number,...street]=second.streetAddress.split(' ');
    if(key==='houseNumber')return sameDetail(a,number);
    if(key==='streetName')return streetKey(a)===streetKey(street.join(' '));
  }
  if(!a||!b)return false;
  if(key==='streetAddress'||key==='streetName')return streetKey(a)===streetKey(b);
  return sameDetail(a,b);
}
module.exports={equipmentSuggestion,plausibleName,question,correction,agree};
