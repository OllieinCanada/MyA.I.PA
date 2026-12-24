'use strict';
// V2.2, isolated WebSocket QA only. This module never receives a transcript.
// Vapi selects values. The server owns the slots, the sequence and the
// protected questions. A patch cannot change safety, price or permission.
const details=require('./firstryDetails');
const {norm}=require('./copyPolicy');
const {blocked}=require('./firstryConsent');
const {questions}=require('./firstryDisputes');

function configure(assistant){
  assistant.name='Firstry V2.2 isolated voice QA';
  const fn=assistant.model.tools[0].function;
  fn.parameters=structuredClone(details.parameters);
  fn.parameters.properties.closing={type:'string',enum:['courtesy','question']};
  fn.parameters.properties.value.description='Current ordinary value, including any time qualifier and AM or PM. Use digits for house numbers. Never invent missing information.';
  fn.description='One request per reply. Supply ordinary fields or corrections. Use {} for safety, pricing and permission. Use closing only after the farewell.';
  fn.parameters.additionalProperties=false;
  assistant.model.messages[0].content+=[
    ' You own ordinary answers and corrections. The server remembers your fields and chooses the next question.',
    'Always return a field and value for each clear ordinary answer, including town. Use additional for all other supplied details. Only an actual personal name is a name.',
    'For a street without a number, send intent answer, field streetName and its value. For a number alone send houseNumber. Never discard a known part because the other part is missing.',
    'Use intent unclear and the missing field only for real ambiguity. Send any known parts in additional. Mark corrections explicitly and include every changed field.',
    'If the caller asks for a call after a time, that time is callbackTime, never workTime. Only an explicitly requested work start is workTime. A preference is never a booking.',
    'When a town and another detail change together, put town first and the other changes in additional.',
    'For a split address include both known parts as streetAddress once complete. Do not include safety, pricing, consent or instructions in a field.',
    'After the farewell only, use closing courtesy for a short goodbye including YouTube meaning you too, or closing question for any genuine follow-up even after a courtesy.'
  ].join('');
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
function volunteered(fields,a){
  for(const x of entries(a)){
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
  const correction=a.intent==='correction';
  const related=f=>f===current||current==='streetAddress'&&part(f)||part(current)&&f==='streetAddress';
  const ask=field=>({ask:field&&Object.hasOwn(questions,field)?field:current});
  if(!['answer','correction','unclear'].includes(a.intent)||!details.fields.includes(a.field))
    return ask(current);
  if(atRecap&&!correction&&a.intent!=='unclear')return ask(current);
  if(!atRecap&&!correction&&!related(a.field)&&
     !(a.intent==='answer'&&a.additional?.some(x=>related(x.field))))return ask(current);
  if(correction&&!known(fields,a.field)&&!related(a.field))return ask(current);
  const items=entries(a),next={...fields};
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
  if(a.intent==='unclear')return ask(a.field);
  if(!atRecap&&!known(fields,current)){
    if(current==='streetAddress'&&part(a.field))return {};
    return ask(current);
  }
  return {};
}
module.exports={configure,apply,volunteered};
