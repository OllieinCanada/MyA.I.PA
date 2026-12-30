'use strict';
const {norm}=require('./copyPolicy');

// Only for a scored reply to an ordinary question. Confidence measures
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
module.exports={uncertain,canAdvance,assent};
