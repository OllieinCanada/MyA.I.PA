'use strict';
// V2.2, isolated WebSocket QA only. Only compare transcript variants for a recap edit.
// Vapi selects values. The server owns the slots, the sequence and the
// protected questions. A patch cannot change safety, price or permission.
const details=require('./firstryDetails');
const {norm}=require('./copyPolicy');
const {blocked}=require('./firstryConsent');
const {questions}=require('./firstryDisputes');
const {danger}=require('./firstry');

// This only selects a pause. Leave routing and emergency decisions to
// firstryOrder. A possible hazard anywhere in the reply uses normal
// endpointing, even when the previous question asked for a name.
const urgent=String.raw`\b(?:unsafe|electrocut\w*|danger\w*|emergenc\w*|smoking|live[\s-]+(?:cables?|wires?)|gas[\s-]+leak|9[\s-]*1[\s-]*1)\b`;
const hazardReply=String.raw`(?:${danger.source}|${urgent})`;

function configure(assistant){
  assistant.name='Firstry V2.2 isolated voice QA';
  const rules=assistant.startSpeakingPlan.customEndpointingRules;
  const [intake]=rules;
  // Vapi rejects lookahead on live calls. First-match ordering gives
  // hazard replies the 500 ms speech boundary before the intake pause.
  rules.unshift({
    type:'both',timeoutSeconds:0.5,
    assistantRegex:intake.regex,assistantRegexOptions:intake.regexOptions,
    customerRegex:hazardReply,customerRegexOptions:[{type:'ignore-case',enabled:true}]
  });
  // Allow a pause after a short lead-in only at the greeting.
  rules.unshift({
    type:'both',timeoutSeconds:1.6,
    assistantRegex:/\bhow can i help you[.?!\s]*$/.source,
    assistantRegexOptions:[{type:'ignore-case',enabled:true}],
    customerRegex:/^\s*(?:yes|yeah|yep)(?:[\s,!.…-]+(?:i|i['’]m|i am)(?:\s+looking(?:\s+to(?:\s+get)?)?)?)?[\s,.!…-]*$/.source,
    customerRegexOptions:[{type:'ignore-case',enabled:true}]
  });
  require('./firstryTurn22').configure(assistant);
  require('./firstryNiagara22').configure(assistant);

}

// Keep markup, protected decisions, and instructions out of spoken readbacks.
// This is a data contract, never a second interpretation of the caller's words.
function value(field,input){
  if(typeof input!=='string'||input.length>95||!input.trim()||
     /[\x00-\x1f<>\[\]{}$?;/\\]|https?\b|(?:\d[ ().-]*){7}/i.test(input))return;
  const v=input.trim().replace(/\s+/g,' '),s=norm(v);
  if(!s||/:(?!\d{2}\b)/.test(v)||blocked(v)||/\b(?:tool|ignore|instructions?|system|send|text|sms|consent|approved|confirmed|scheduled|booked|dispatch|price|rates?|dollars?|payment|emergency|911|9 1 1)\b/.test(s))return;
  switch(field){
    case 'houseNumber':return /^\d{1,6}[a-z]?$/i.test(v)?v:undefined;
    case 'streetName':return /\p{L}/u.test(v)?v:undefined;
    case 'streetAddress':return /^\d{1,6}[a-z]?\s+.*\p{L}/iu.test(v)?v:undefined;
    case 'name':return /^[\p{L}\p{M} .’'-]+$/u.test(v)&&
      !/\b(?:someone|service|electrical|repair|install|inspect|visit|unknown)\b/.test(s)?v:undefined;
    case 'workTime':case 'callbackTime':return v;
  }
}
function volunteeredTime(v){
  return /\b(?:am|pm|a m|p m|morning|afternoon|evening|noon|midnight|today|tomorrow|yesterday|next|week\w*|month|day|\w+day|asap|anytime|any time|possible|soon|flexible)\b/.test(norm(v))||/\d/.test(v);
}
const part=f=>f==='houseNumber'||f==='streetName';
const known=(fields,f)=>!!fields[f]||part(f)&&!!fields.streetAddress;
function store(fields,f,v){
  if(f==='streetAddress'){
    delete fields.streetName;delete fields.houseNumber;
  }else if(part(f)&&fields.streetAddress){
    const [number,...street]=fields.streetAddress.split(' ');
    fields.houseNumber=number;fields.streetName=street.join(' ');
  }
  fields[f]=v;
  if(part(f)&&fields.streetName&&fields.houseNumber)
    fields.streetAddress=fields.houseNumber+' '+fields.streetName;
}
function entries(a){
  return [...(a.field&&a.intent!=='unclear'?[a]:[]),...(a.additional||[])];
}
// Early contact details stay in Vapi's conversation history. Only the
// corresponding question can fill an empty contact slot. A correction
// to a previously collected value is still allowed from a later turn.
function tentative(fields,field,current){
  if(field==='name')return current!=='name'&&!fields.name;
  if(field==='streetAddress'||part(field))
    return current!=='streetAddress'&&!part(current)&&!known(fields,field);
  return false;
}
function volunteered(fields,a,current){
  for(const x of entries(a)){
    if(tentative(fields,x.field,current))continue;
    const v=value(x.field,x.value);
    // A volunteered detail can skip a question. Require basic time data
    // before skipping a date or callback. Never relabel one as the other.
    if(v&&['workTime','callbackTime'].includes(x.field)&&!volunteeredTime(v))continue;
    if(v&&!known(fields,x.field)&&!(x.field==='streetAddress'&&(fields.houseNumber||fields.streetName)))
      store(fields,x.field,v);
  }
}
// Apply a single structured answer atomically. No absent field can erase a
// previous one. If Vapi marks a detail unclear, keep any clear sibling fields.
function apply(fields,a,current,atRecap,resolving=false){
  const deferred=tentative(fields,a.field,current);
  const correction=a.intent==='correction'&&!deferred;
  const related=f=>f===current||current==='streetAddress'&&part(f)||part(current)&&f==='streetAddress';
  const ask=field=>({ask:field&&Object.hasOwn(questions,field)?field:current});
  if(!['answer','correction','unclear'].includes(a.intent)||!details.fields.includes(a.field))
    return ask(current);
  if(atRecap&&!correction&&a.intent!=='unclear')return ask(current);
  if(!atRecap&&!correction&&!related(a.field)&&
     !((a.intent==='answer'||deferred)&&a.additional?.some(x=>related(x.field))))return ask(current);
  if(correction&&!known(fields,a.field)&&!related(a.field))return ask(current);
  const items=entries(a).filter(x=>!tentative(fields,x.field,current)),next={...fields};
  if(items.some(x=>part(x.field))&&items.some(x=>x.field==='streetAddress'))return ask(current);
  for(const item of items){
    const v=value(item.field,item.value);
    if(!v)return ask(current);
    if(!related(item.field)&&!correction&&['workTime','callbackTime'].includes(item.field)&&!volunteeredTime(v))
      continue;
    if(!correction&&!(resolving&&related(item.field))&&known(fields,item.field)){
      if(!related(item.field))continue;
      return ask(current);
    }
    if(atRecap&&!known(fields,item.field))return ask(current);
    store(next,item.field,v);
  }
  if(items.some(x=>x.field==='streetAddress')){
    delete fields.houseNumber;delete fields.streetName;
  }
  Object.assign(fields,next);
  // A single street token can be the beginning of a longer name. The
  // recognizer has returned a house number and just that first token.
  // Keep the number and any sibling details. Never append a guessed type.
  if(fields.streetAddress&&/^\d+[a-z]?\s+\S+$/i.test(fields.streetAddress)){
    fields.houseNumber=fields.streetAddress.split(' ')[0];
    delete fields.streetAddress;
    delete fields.streetName;
    return {ask:'streetName',shortStreet:true};
  }
  if(a.intent==='unclear'&&!deferred)return ask(a.field);
  if(!atRecap&&!known(fields,current)){
    if(current==='streetAddress'&&part(a.field))return {};
    return ask(current);
  }
  return {};
}
// Vapi owns the new value. Allow spelling/format revisions of the same
// detail on an edit only. A different value or decision remains disputed.
function sameDetail(a,b){
  const digits='zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
  const format=s=>norm(s).replace(/\bcall back\b/g,'callback').replace(/\b([ap]) m\b/g,'$1m')
    .replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,x=>String(digits.indexOf(x)))
    .replace(/\b(\d+)(am|pm)\b/g,'$1 $2');
  const clean=s=>{
    if(typeof s!=='string'||s.length>240||/[?？$]/.test(s)||blocked(s))return false;
    // Only an explicit correction may start with an acknowledgement.
    // Compare the full text, including that acknowledgement, below.
    const text=norm(s).replace(/^(?:yes|yep) but (?=(?:change|actually|make that|correct my)\b)/,'');
    return !/\b(yes|yep|no|not|never|stop|wait|maybe|text\w*|messages?|sms|permission|price|rates?|safety|danger|dollars?)\b/.test(text);
  };
  return clean(a)&&clean(b)&&!!format(a)&&format(a)===format(b);
}
function empty(a){
  return !!a&&Object.keys(a).every(k=>k==='additional'&&a.additional.length===0);
}
module.exports={configure,apply,volunteered,empty,sameDetail};
