'use strict';
// Only approved facts from this lab's greeting and intake. Do not borrow
// another business's hours, rates, payment policy, service area or URL.
const {norm}=require('./copyPolicy');
const website='Please check our website for that information.';
const services='We handle residential and commercial electrical installations, maintenance and repairs.';
const purpose={
  NAME:'Your name helps identify your request.',
  CONTACT:'That tells us which number to use for a callback.',
  LOCATION:'That tells us where the work is needed.',
  STREETADDRESS:'That tells us which property needs the work.',
  TOWN:'The town helps identify the service address.',
  RATES:'This lets you decide whether to continue before giving personal details.',
  TECHNICIAN:'Anything about the work or access to the site will help.',
  OFFER:'Your confirmation and the business copy both go to this test number.'
};
const hours=/\b(?:hours|open(?:ing)?|close[ds]?|closing)\b/;
const payment=/\b(?:cash|payment[s]?|pay|debit|credit cards?|cards?|e transfer|cheques?)\b/;
const short=/^(?:(?:and |with |by |what about |how about )?(?:cash|credit|debit|credit cards?|e transfer|cheques?|payment options)|(?:your |business |office |opening |closing )?hours|closing time|opening time|prices|rates|pricing)$/;
const ask=/^(?:who|what|whats|where|wheres|when|whens|why|how|hows|which|whose|(?:can|could|do|does|did|is|are|will|would|should|may) (?:i|we|you|he|she|it|that|this|there|the|your|my|someone|anyone|daves)|have you|tell me|i was wondering|id like to know|i want to know)\b/;
const request=/^(?:can|could|would) you (?:please )?(?:(?:fix|install|repair|replace|maintain) (?:my|our|the|a|an|one|two|three|\d+)|call me (?:back )?(?:at|after|before|tomorrow|next))\b/;
const uncertain=/^(?:(?:yes|yep|yeah|no|okay|sure|right|correct|you got it|it is)\b.*|this (?:number|phone)|is (?:it|that) right)$/;
const repeat=/^(?:can you (?:please )?(?:repeat|say) that(?: again)?|what did you (?:ask|say)|what was that|repeat(?: that)?(?: please)?)$/;
function answer(words,step){
  if(words==='how are you')return "I'm doing well, thanks for asking.";
  if(step==='CONTACT'&&/^(?:can i use )?(?:this (?:number|phone)|the (?:number|one|1|phone) (?:im|i am) (?:calling ){1,2}from)$/.test(words))
    return "You can use the number you're calling from.";
  if(payment.test(words))return 'Please check our website for payment options.';
  if(hours.test(words)&&!/\b(?:open|close) (?:a|the|my)\b/.test(words))return 'Please check our website for our current hours.';
  if(/\b(?:website|web address|url)\b/.test(words))return 'I don’t have a verified web address to give you.';
  if(/\b(?:cost|pricing|charges?|rates?|estimate|quotes?|how much|prices?|fees?|free)\b/.test(words))
    return 'Please check our website for pricing information.';
  if(/\b(?:recording|recorded)\b/.test(words)&&/\b(?:is|are|being|you|this)\b/.test(words))
    return 'Yes, this call is recorded.';
  if(/^(?:who (?:are you|is this|did i call|am i (?:speaking|talking) (?:to|with))|what (?:company|business) is this|are you (?:a robot|an ai|a person|human))$/.test(words))
    return "You've reached the automated test line for Dave's Electrical.";
  if(/^(?:what (?:kind of )?(?:work|services) do you (?:do|offer|provide)|what do you do|do you (?:do|handle|offer) (?:residential|commercial|electrical|installation|maintenance|repair)(?: work| services| repairs|s)?)$/.test(words))
    return services;
  if(/\b(?:why|what for|do you need|whats that for|what do you mean)\b/.test(words)){
    if(/\b(?:number|phone)\b/.test(words))return purpose.CONTACT;
    if(/\b(?:address|location)\b/.test(words))return purpose.LOCATION;
    if(/\bname\b/.test(words))return purpose.NAME;
    if(purpose[step]&&/\b(?:need|asking|that|this|it|mean|what for)\b/.test(words))return purpose[step];
  }
  if(/\b(?:texts?|texting|sms|message)\b/.test(words)&&/\b(?:what|whats|why|optional|have to|need to|will you)\b/.test(words))
    return purpose.OFFER;
  if(/\b(?:book|appointment|scheduled|available|availability|come out|call me back|call back)\b/.test(words))
    return 'I can take your preferences here. I can’t confirm a time.';
  if(/^(?:can you hear me|are you there|is anyone there)$/.test(words))return "I'm here.";
  return website;
}
// Separate clear volunteered statements from an inquiry. Never use the
// question itself as a job, name, date, address or authorization.
function inquiry(raw,step){
  if(typeof raw!=='string'||!raw.trim()||raw.length>500||/[\r\n<>]/.test(raw))return;
  const facts=[],replies=new Set();
  let repeatRequested=false;
  const parts=raw.trim().split(/(?<=[?？!;])\s*|(?<!\bSt)\.\s+|(?:,\s*| +(?:and|but) +|(?<=\b(?:yes|yeah|no|okay|thanks)) +)(?=(?:what(?:'s)?|where|when|how|why|which|are you|do you|can i|is this|who is|will you)\b)/i);
  for(const part of parts){
    let words=norm(part).replace(/^(?:(?:hey|hi|um|uh|also|and|so|but|well|sorry|please) )+/,'');
    if(!words)continue;
    if(repeat.test(words)){repeatRequested=true;replies.add('Of course.');continue;}
    // A recognizer can emit the same short fragment twice in one turn.
    // Collapse only a known inquiry, never a caller detail or agreement.
    const half=words.slice(0,Math.floor(words.length/2));
    if(words===half+' '+half&&short.test(half))words=half;
    const question=ask.test(words)||short.test(words)||/[?？]/.test(part)&&words.split(' ').length>1;
    if(!question||request.test(words)||uncertain.test(words)){
      facts.push(part);continue;
    }
    replies.add(answer(words,step));
  }
  if(!replies.size)return;
  return {reply:[...replies].slice(0,2).join(' '),rest:facts.join('. ').trim(),repeat:repeatRequested};
}
module.exports={inquiry};
