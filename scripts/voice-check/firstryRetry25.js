'use strict';
// Each candidate lives only on the next ordinary question of this call.
// No caller history, name list, or comparison of unrelated confidence scores.
const {norm}=require('./copyPolicy');
const {firstName}=require('./firstryPrompts25');
const {sameDetail}=require('./firstryMemory');
const {streetKey}=require('./location');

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
  let text=revised,explicit=revised!==value;
  if(key==='name'){
    if(/^(?:no[, ]+)?(?:my name is|this is|i['’]m|i am|call me|you can call me|it['’]s|it is) /i.test(text)){
      text=text.replace(/^no[, ]+/i,'');
      explicit=true;
    }
    if(/^[a-z](?:[-. ]+[a-z]){1,29}$/i.test(text)){
      const letters=text.replace(/[-. ]/g,'').toLowerCase();
      text=letters[0].toUpperCase()+letters.slice(1);
      explicit=true;
    }
  }
  return {text,explicit};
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
module.exports={plausibleName,question,correction,agree};
