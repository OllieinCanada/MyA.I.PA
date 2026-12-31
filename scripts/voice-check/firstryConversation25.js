'use strict';
// Generate only the conversational parts of the next turn. The manager owns
// the facts, all transitions, and the exact text of every protected prompt.
const {norm}=require('./copyPolicy');
const {firstName}=require('./firstryPrompts25');
const {knownEquipment}=require('./firstryUnderstanding23');
const {uncertain}=require('./firstryReplies25');
const {plausibleName}=require('./firstryRetry25');
const rates=require('./firstryAudio22/manifest.json').find(r=>r.step==='RATES').text;

// Only take an explicit introduction separated from a complete job request.
// "I'm calling about ..." or a third party's name cannot fill this slot.
function introduction(raw){
  if(raw.length>240||/[?？]/.test(raw))return;
  const match=/^(?:(?:hi|hey|hello)[,.! ]+)?(?:my name is|my name['’]s|this is|i['’]m|i am) ([a-z][a-z'’-]{1,29})(?:[,.!]+ +| +and +)(?:and )?(?:i(?:['’]d|['’]m)? |my |we |there |can |could |please )/i.exec(raw.trim());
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

// Pull out only independently labelled details, leaving the primary answer
// with its own parser. Do not guess which of two unlabeled times is which.
function volunteered(raw,jobTurn,parse){
  if(raw.length>320||/[?？\r\n]/.test(raw)||uncertain(raw))return;
  const parts=raw.trim().replace(/[.!]+$/,'').split(/(?:[.,;]\s+|\s+and\s+)(?:and\s+)?(?=(?:you can |please )?call me(?: back)? |(?:the |my )?(?:work date|start date|address|callback time|name) is |(?:i['’]d|i would) (?:like|prefer) )/i);
  let line=parts.shift();
  const details={};
  function add(key,value){
    const item=parse(key,value)?.[key];
    if(!item||details[key]||key==='name'&&!plausibleName(item))return false;
    details[key]=item;
    return true;
  }
  for(const part of parts){
    const label=/^(?:the |my )?(work date|start date|address|callback time|name) is (.+)$/i.exec(part);
    if(label){
      const key=({address:'streetAddress',name:'name','callback time':'callbackTime'})[norm(label[1])]||'workTime';
      if(!add(key,label[2]))return;
    }else if(/^(?:you can |please )?call me /i.test(part)){
      // "Call me Alex" alone is not a callback preference.
      if(!/\b(?:back|at|after|before|around|about|today|tomorrow|tonight|noon|morning|afternoon|evening|next|this|monday|tuesday|wednesday|thursday|friday|saturday|sunday|am|pm)\b|\d/i.test(part))return;
      if(!add('callbackTime',part))return;
    }else{
      // An introduction followed by "I'd like a repair" is still one job.
      if(jobTurn&&!/^(?:i['’]d|i would) (?:like|prefer) (?:next|this|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(part)){
        line+=', '+part;
        continue;
      }
      if(!add('workTime',part))return;
    }
  }
  if(jobTurn){
    const name=introduction(raw);
    if(name&&!add('name',name))return;
    // A trailing start preference can otherwise hide an explicit job town.
    const when=/ (next week|this week|today|tomorrow|(?:next |this |on )?(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))$/i.exec(line);
    if(when&&!/\b(?:call|called|calling|happened|broke|broken|stopped|failed|started|noticed|since|from|available)\b/i.test(line)){
      if(!add('workTime',when[1]))return;
      line=line.slice(0,when.index);
    }
    const at=/(?: at |, )(\d[\d ]* [a-z][a-z .'-]*?)(?=, | in |$)/i.exec(line);
    if(at&&!/\b(?:live|living|from|calling|staying)\b/i.test(line)&&
       /\b(?:street|st|road|rd|avenue|ave|lane|drive|dr|boulevard|blvd|way|court|crescent)$/i.test(at[1])){
      if(!add('streetAddress',at[1]))return;
      line=line.slice(0,at.index)+line.slice(at.index+at[0].length).replace(/^, /,' in ');
    }
  }
  if(Object.keys(details).length)return {line,details};
}

// Brief factual detours return to the SAME question, with no inferred answer.
// Don't echo unparsed speech or answer an unrelated question from memory.
function aside(raw,p,{city,job,fields,paid,free,work}){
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
    const item=fields.quantity&&knownEquipment(job.label)?work:workPhrase(job);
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
module.exports={intro,introduction,volunteered,aside};
