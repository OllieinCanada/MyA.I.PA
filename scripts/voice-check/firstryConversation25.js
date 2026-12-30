'use strict';
// Generate only the conversational parts of the next turn. The manager owns
// the facts, all transitions, and the exact text of every protected prompt.
const {norm}=require('./copyPolicy');
const {firstName}=require('./firstryPrompts25');
const {knownEquipment}=require('./firstryUnderstanding23');
const {plausibleName}=require('./firstryRetry25');
const rates=require('./firstryAudio22/manifest.json').find(r=>r.step==='RATES').text;

// Only take an explicit introduction separated from a complete job request.
// "I'm calling about ..." or a third party's name cannot fill this slot.
function introduction(raw){
  if(raw.length>240||/[?？]/.test(raw))return;
  const match=/^(?:(?:hi|hey|hello)[,.! ]+)?(?:my name is|my name['’]s|this is|i['’]m|i am) ([a-z][a-z'’-]{1,29})(?:[,.!]+ +| +and +)(?:and )?(?:i |my |we |there |can |could |please )/i.exec(raw.trim());
  if(!match||/^(?:calling|looking|wondering|trying|having|hoping|needing|asking|sorry|here|in|at|new|just|only|available|interested|busy|waiting|ready|worried|concerned|frustrated|upset|confused|angry|stuck|unsure|happy|fine|good|great|glad|back|from|not)$/i.test(match[1]))return;
  return plausibleName(match[1])?firstName(match[1]):undefined;
}
function workPhrase({label,kind}){
  if(!knownEquipment(label))return;
  const noun={repair:'repair',install:'installation',service:'maintenance'}[kind];
  return noun&&label+' '+noun;
}
function preference(value){
  if(!value)return;
  const text=value[0].toLowerCase()+value.slice(1);
  return text.replace(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi,
    day=>day[0].toUpperCase()+day.slice(1).toLowerCase());
}
function intro(previous,fields,city){
  if(previous.field==='name'&&fields.name){
    const name=firstName(fields.name);
    if(previous.step==='CLARIFY_FIELD'&&name)return 'Thanks for clearing that up, '+name+'! ';
    return name?'Nice to meet you, '+name+'! ':'Thanks! ';
  }
  if(previous.field==='workTime'&&fields.workTime){
    const when=preference(fields.workTime);
    if(/^(as soon as possible|today|right away)$/.test(when))
      return "I hear you. I've noted you'd like it "+when+'. ';
    if(when==='anytime')return "Thanks, I'll note that you're flexible. ";
    return "I've put down "+when+' as your preference. ';
  }
  if(previous.step==='TOWN'&&city)return 'Got it, '+city+'. ';
  if(previous.field&&['streetAddress','streetName','houseNumber'].includes(previous.field)&&fields.streetAddress)
    return 'Thanks for the address. ';
  return '';
}

// Recognize a clearly labelled extra preference in the same turn. Both
// values must parse independently. Never use these clauses as permission.
function preferences(field,raw,parse){
  if(!['name','workTime'].includes(field)||raw.length>160||/[?？]/.test(raw))return;
  const parts=raw.trim().replace(/[.!]+$/,'').split(/(?:[.,;]\s+|\s+and\s+)(?:and\s+)?(?=(?:you can |please )?call me(?: back)? |(?:the |my )?(?:work date|callback time) is |(?:i'd|i would) (?:like|prefer) )/i);
  if(parts.length<2||parts.length>3)return;
  const values=parse(field,parts.shift());
  if(!values?.[field])return;
  for(const part of parts){
    const key=/^(?:(?:you can |please )?call me(?: back)? |(?:the |my )?callback time is )/i.test(part)?'callbackTime':'workTime';
    const value=parse(key,part.replace(/^(?:the |my )?(?:work date|callback time) is /i,''));
    if(!value?.[key]||values[key])return;
    values[key]=value[key];
  }
  return values;
}

// Brief factual detours return to the SAME question, with no inferred answer.
// Don't echo unparsed speech or answer an unrelated question from memory.
function aside(raw,p,{city,job,fields,paid,free}){
  const words=norm(raw);
  if(/^(?:sorry )?(?:what was (?:that|the question)|(?:can|could|would) you (?:please )?(?:repeat (?:the question|that)|say (?:it|that) again)|please repeat(?: that)?|repeat|pardon)$/.test(words))return 'Of course.';
  if(/^(?:is (?:this|that|it|my appointment) (?:already )?(?:booked|confirmed|scheduled)|did you book (?:it|that)|am i booked(?: in)?)$/.test(words))
    return "This is a test call. Nothing has been booked.";
  if(/^(?:when (?:will|can) (?:you|they|the team) call me(?: back)?|is (?:the|my) callback confirmed)$/.test(words))
    return 'I can note a preferred time, but this test won’t schedule a call.';
  if(/^(?:who (?:is this|am i (?:talking|speaking) to)|are you (?:a bot|a robot|an ai|human))$/.test(words))
    return "I'm the automated test assistant for First Try Electrical.";
  if(/^(?:what (?:was|is) (?:the |my )?(?:start date|work date)|when did i (?:say|want|ask) (?:to start|the work to start))$/.test(words))
    return fields.workTime?'You asked for '+preference(fields.workTime)+'.':"I don't have a start preference yet.";
  if(/^(?:what(?:s| is| was| were| are) (?:the |your )?(?:price|pricing|rates?|cost|charge)(?: again)?|how much (?:is that|does it cost|do you charge)(?: again)?)$/.test(words)){
    // A reminder can use only facts from the already completed disclosure.
    if(paid)return rates.replace(/ Would you like to continue\?$/,'');
    if(free)return 'The installation quote is free. The cost of the work is separate.';
    return "I can't confirm pricing until we check the job and service area.";
  }
  if(/^(?:what (?:town|city) (?:did i (?:say|give you)|do you have)|where did i say the job was)$/.test(words))
    return city?'You said '+city+'.':"I don't have a confirmed town yet.";
  if(/^(?:what (?:job|work) (?:did i (?:ask for|mention)|do you have)|what did i call about)$/.test(words)){
    const item=workPhrase(job);
    return item?"I've got your "+item+' here.':"I'm still getting the job details.";
  }
  if(/^(?:what(?:s| is) my name|what name (?:do you have|did i give you))$/.test(words)){
    const name=fields.name&&firstName(fields.name);
    return name?'I have '+name+'.':"I don't have your name yet.";
  }
  if(/^(?:why (?:do you )?need (?:that|it|(?:my |the )?(?:name|address|town|time))|what do you mean|what(?:s| is) that for)$/.test(words)){
    return {NAME:'It helps identify your request.',TOWN:'It helps us check the service area.',
      STREETADDRESS:'It tells us where the work would be.',
      WORKTIME:'An approximate day or week is fine.',
      CALLBACKTIME:'This is just a preference for a call, separate from the work date.'}[p.step];
  }
}
module.exports={intro,introduction,preferences,aside};
