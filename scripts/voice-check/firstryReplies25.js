'use strict';
const {norm}=require('./copyPolicy');

// For scored replies on the isolated V2.5 line. Confidence measures
// the words heard, so a clear correction or refusal must keep its meaning.
function uncertain(raw){
  return /[?？]/.test(raw)||/\b(?:no|nope|nah|negative|neither|not|never|dont|didnt|isnt|wasnt|arent|cant|wont|wouldnt|wrong|incorrect|inaccurate|mistake|mistaken|false|unsure|maybe|possibly|probably|guess|unknown|uncertain|unclear|i think|might|nearly|almost|partly|partially|or|either|both|but|except|unless|instead|however|change|different|wait|stop|cancel|repeat|hold on)\b/.test(norm(raw));
}
// A confident, unopposed answer can advance to the separate SMS question.
// This transition does not itself verify the recap, authorize a price or text.
function canAdvance(raw){
  if(typeof raw!=='string'||!raw.trim()||raw.length>500||uncertain(raw))return false;
  const value=norm(raw);
  return !!value&&!/\b(?:actually|correction|fix|update|should be|meant|rather|only|minus|apart from|other than|what|why|when|where|how|can you|could you|please correct|correct the|\d+)\b/.test(value);
}
function assent(raw){
  if(!canAdvance(raw))return false;
  const value=norm(raw);
  return /\b(?:yes|yeah|yep|yup|yea|absolutely|definitely|certainly|indeed|correct|right|accurate|exactly|perfect|perfectly|affirmative|confirmed|spot on|bang on|you got it|you got that|you nailed it|all good|sounds good|looks good|thats it|that is it|sure)\b/.test(value);
}
// Decide what the answer authorizes separately from whether the call
// advances. Parse the entire reply so a qualified yes cannot grant consent.
const positive=/^(?:yes|yeah|yea|yep|yup|sure|certainly|absolutely|indeed|definitely|affirmative|of course|for sure|you bet|go (?:right )?ahead)\b/;
const agreementTail=/^(?:it is|you can|you may|that works(?: for me)?|sounds good(?: to me)?|im (?:fine|good) with that|thats right|that is correct|thats correct|thats fine|that is fine)$/;
function agreement(raw,step){
  if(!canAdvance(raw)||!/^[a-z\s.,!'’-]+$/i.test(raw))return false;
  let rest=norm(raw).replace(/\b(?:thank you(?: very much)?|thanks(?: a lot)?|please|kindly|uh|um|well|really|very much)\b/g,' ')
    .replace(/\s+/g,' ').trim();
  const agreed=positive.test(rest);
  while(positive.test(rest))rest=rest.replace(positive,'').trim();
  if(agreed&&(!rest||agreementTail.test(rest)))return true;
  if(step==='OFFER')return false;
  if(/^(?:correct|exactly|thats right|thats correct|that is correct|thats fine|that is fine)$/.test(rest))return true;
  if(step==='RATES'){
    return /^(?:i|we) (?:agree|accept|approve)(?: (?:to )?(?:the|those|these|your) (?:rates|prices|terms))?$/.test(rest)||
      /^(?:lets |you can |you may |we can |id like to |i would like to )?(?:continue|proceed|move forward|go ahead)(?: with (?:that|it|those rates|the quote))?$/.test(rest)||
      /^(?:(?:that|it|those rates|the rates) )?(?:works?|sounds? (?:good|fine|great|fair)|is (?:fine|okay|good)|are (?:fine|okay|good))(?: (?:to|for|with) me)?$/.test(rest)||
      /^im (?:fine|happy|good|okay) with (?:that|those rates)$/.test(rest);
  }
  if(step==='CONTACT')
    return /^(?:(?:this|that) is|thats|its) (?:my |the )?(?:best |right |correct )?number(?: (?:to (?:reach|call) me|for a callback))?$/.test(rest)||
      /^(?:you can |you may )?(?:call me back on|use) (?:this|that) (?:number|phone)$/.test(rest);
  return false;
}
module.exports={uncertain,canAdvance,assent,agreement};
