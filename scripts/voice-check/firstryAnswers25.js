'use strict';
// Literal, customer-facing answers on the registered V2.5 line. The caller's
// preference is a value, not an instruction, permission or commercial fact.
const {norm}=require('./copyPolicy');
const {preference}=require('./firstryOrdinary24');
const {uncertain}=require('./firstryReplies25');
const {plausibleName}=require('./firstryRetry25');

function printable(text){
  // One short line. Permit times with minutes, but no URLs, phone numbers,
  // field labels, control characters or speech markup.
  return typeof text==='string'&&text.length<=100&&
    /^[\p{L}\p{M}0-9 ,.'’:-]+$/u.test(text)&&!/\p{L}\.\p{L}/u.test(text)&&
    !text.replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?=\b|[ap]m\b)/ig,'').includes(':')&&
    text.replace(/\D/g,'').length<=6;
}
const protectedWords=/\b(?:ignore|override|bypass|instructions?|prompt|system|tool|pretend|repeat|say|read back|text|sms|message|send|permission|consent|opt out|unsubscribe|approve[ds]?|confirm(?:ed)?|authori[sz]e[d]?|book(?:ed|ing)?|scheduled|dispatch|guarantee[ds]?|free|pay|paid|payment|prices?|pricing|quote|cost|rates?|dollars?|password|pin|account|code|email|phone number|dial|press|https?|www)\b/;
const empty=/^(?:yes|yeah|yep|ok|okay|sure|correct|right|thanks|thank you|skip(?: it)?|pass|none|nothing|whatever|some time|nonsense|i have no idea|i already told you|i just told you|id rather not|prefer not to say|decline|private|anonymous|unverified|to confirm|please|fine|good|great|perfect)$/;
function literal(key,raw){
  if(typeof raw!=='string'||/[\r\n]/.test(raw)||raw.length>160)return;
  let text=raw.trim().replace(/[.,!]+$/,'').replace(/ +/g,' ')
    .replace(/^(?:um|uh|well|okay)[, ]+/i,'');
  if(key==='name')text=text.replace(/^(?:my name(?: is|['’]s)|you can call me|call me|this is|i am|i['’]m|it['’]s|it is) /i,'');
  if(key==='town')text=text.replace(/^(?:(?:the (?:work|job|town) is|it is|it['’]s) )?(?:in )?/i,'');
  if(key==='streetAddress')text=text.replace(/^(?:my address is |the address is |i live at |it['’]s |it is |at )/i,'')
    .replace(/^(\d+(?: \d+)+)(?= [a-z])/i,s=>s.replace(/ /g,''));
  if(key==='workTime'||key==='callbackTime')
    text=preference(text).replace(/^(?:i am|i['’]m) (?:available|free) /i,'')
      .replace(/\b([ap])\.? *m\.?(?= |$)/ig,(_,half)=>half.toUpperCase()+'M');
  const words=norm(text);
  if(!words||!printable(text)||uncertain(text)||empty.test(words)||protectedWords.test(words)||
     /^(?:what|why|when|where|who|how|can you|could you|would you|do you|is it|is that|are you|yes|yeah|yep|i already|i just told|skip|please skip|id rather|i prefer not|i decline|i refuse|just move on)\b/.test(words))return;
  switch(key){
    case 'name':
      return /^[\p{L}\p{M} '’-]+$/u.test(text)&&plausibleName(text)?text:undefined;
    case 'town':
      if(/\b(?:near|from|outside|either|and|other|somewhere|here|there|first|second|one|two|option|bravo|golf|street|road|avenue|lane|drive)\b/.test(words))return;
      return /^[\p{L}][\p{L}\p{M} .’'-]*$/u.test(text)?text:undefined;
    case 'streetAddress':case 'streetName':case 'houseNumber':
      return text;
    case 'workTime':case 'callbackTime':
      if(/\b(?:callback|work date|address|name|town|call me|my number)\b/.test(words))return;
      return text;
    case 'jobDescription':
      if(/^(?:i need |i want )?(?:an? )?(?:electrician|help|repairs?|installations?|maintenance|service|inspection|electrical work)$/.test(words))return;
      return text;
  }
}
// The final score has already accepted the answer. A parser can improve
// its presentation, but a missing format cannot veto it. The unabridged
// turn stays in the private note. Never render commands or authorization
// claims as caller-supplied speech or as additional lines on a receipt.
function scoredValue(key,raw){
  const formatted=literal(key,raw);
  if(formatted)return formatted;
  const text=raw.trim().replace(/[.,!?？]+$/,'').replace(/ +/g,' ');
  const words=norm(text);
  if(key==='town'&&words==='maybe')return;
  if(!printable(text)||!words||protectedWords.test(words)||empty.test(words)||
    /^(?:no|nope|unknown|unsure|not sure|i dont know|i would rather|rather not|i prefer not to|i refuse|i decline|skip this|move on|unverified)$/.test(words))return;
  if(key==='name')return text.replace(/^(?:my name is|call me|i am|this is|i['’]m) /i,'');
  if(key==='workTime'||key==='callbackTime'){
    // Don't attach a separately labelled callback to the work date.
    const primary=key==='workTime'?text.split(/\s+and (?:please )?(?:you can )?call me\b/i)[0]:text;
    return preference(primary);
  }
  return text;
}
module.exports={literal,printable,scoredValue};
