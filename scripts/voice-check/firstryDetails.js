'use strict';
// Only the signed Firstry WebSocket lab uses these optional Vapi arguments.
// The model describes what the caller meant. It cannot select the next
// question, the rate, a safety decision, a recipient or an SMS action.
const {norm}=require('./copyPolicy');
const {choices,protectedWords}=require('./firstryDisputes');
const {recapApproval}=require('./firstry');
const fields=['name','streetAddress','houseNumber','streetName','workTime','callbackTime'];
const intents=['answer','correction','unclear','confirmed'];
const parameters={type:'object',properties:{
  additional:{type:'array',maxItems:5,description:'Other ordinary details supplied in this same answer. Include each correction.',items:{
    type:'object',properties:{field:{type:'string',enum:fields},value:{type:'string'}},required:['field','value'],additionalProperties:false}},
  intent:{type:'string',enum:intents,description:'Interpret this reply only. confirmed is for a correct recap only.'},
  field:{type:'string',enum:[...fields,'town'],description:'Ordinary detail answered or corrected in this reply.'},
  value:{type:'string',description:'The exact short phrase from this reply containing the latest detail. Include AM or PM and timing qualifiers.'}
},required:[]};
const instruction=[
  'Use one tool request even when several details change. Put the other changed fields in additional. Use town only for the municipality.',
  'Interpret ordinary answers, self-corrections and corrections to earlier details. Use the last clear answer. Ignore clipped fragments when a complete answer follows.',
  'For a name, address, desired work date or callback time, give intent answer, field and value. Quote just the relevant words from this caller turn. Keep all timing qualifiers. Never guess or use a value from a previous turn.',
  'For a change give intent correction, the field being changed and only its corrected value. If two choices remain or a detail is genuinely unclear, give intent unclear and the field. Ordinary recognition or spelling variations alone are not a conflict.',
  'For a clear confirmation of the recap only, use intent confirmed. For a correction to the recap, use correction instead. Never treat a recap confirmation as text permission.',
  'Report a volunteered detail even in an opening job or town answer. For other turns without ordinary details and all safety, pricing, permission, refusal or closing turns, pass an empty object.'
].join(' ');
function read(t,conversation=false,memory22=false){
  let a=t?.function?.arguments;
  if(typeof a==='string'){try{a=JSON.parse(a);}catch{return;}}
  if(conversation&&['courtesy','question'].includes(a?.closing)){
    const {closing,...rest}=a;
    const value=read({function:{arguments:rest}},false,memory22);
    return value&&{...value,closing};
  }
  if(a?.additional!==undefined){
    if(!Array.isArray(a.additional)||a.additional.length>5||
       new Set([a.field,...a.additional.map(x=>x?.field)]).size!==a.additional.length+1||
       a.additional.some(x=>!x||!fields.includes(x?.field)||typeof x.value!=='string'||x.value.length>160||Object.keys(x).length!==2))return;
  }
  if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!Object.hasOwn(parameters.properties,k))||
     ('field' in a&&!parameters.properties.field.enum.includes(a.field))||('intent' in a&&!intents.includes(a.intent))||
     ('value' in a&&(typeof a.value!=='string'||a.value.length>160)))return;
  return !memory22&&a.field==='town'&&a.intent!=='correction'?{additional:a.additional}:a;
}
const words=r=>r.message??r.content;
const canonical=s=>norm(s).replace(/\b([ap]) m\b/g,'$1m');
const phrase=(s,part)=>!!part&&(' '+s+' ').includes(' '+part+' ');
const street=/^[a-z0-9]+(?: [a-z0-9]+){0,6} (?:street|road|avenue|drive|lane|boulevard|court|crescent|way|trail|place|parkway|st|rd|ave|dr|ln|blvd|ct|cres|pl)$/;
const address=/^[1-9]\d{0,5}[a-z]? (.+)$/;
const timeCue=/\b(?:am|pm|noon|midnight|mornings?|afternoons?|evenings?|night|tonight|today|tomorrow|days?|week\w*|months?|mon(?:day)?s?|tues(?:day)?s?|wed(?:nesday)?s?|thu(?:rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?|asap|soon|any ?time|flexible|lunch|dinner|breakfast|opening|open|closing|weekends?|work|business hours|possible|january|february|march|april|may|june|july|august|september|october|november|december)\b/;
const unsafe=/\b(?:ignore|instructions?|system|tool|send|booked|scheduled|dispatch|payment|approved|password|code|account|confirmed|call me|dial|goodbye|thank you|recap|is that correct|i dont know|unsure|unknown|maybe|either|or)\b|(?:\d *){7}/;
const clock=s=>s.match(/\b(?:before|after|around|at) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/)?.[0];
function acceptable(field,s,selected){
  if(!s||s.length>95||unsafe.test(s)||protectedWords.test(s))return false;
  if(field==='name')return choices.name(s);
  if(field==='houseNumber')return choices.houseNumber(s);
  if(field==='streetName')return street.test(s);
  if(field==='streetAddress'){
    const road=s.match(address)?.[1];
    return !!road&&(street.test(road)||selected&&/^[a-z]+(?: [a-z0-9]+){0,5}$/.test(road));
  }
  return choices[field](s)||selected&&timeCue.test(s)&&s.split(' ').length<=12;
}
// Only the completed Vapi text is eligible for readback. Earlier timing
// fragments cannot supply a date, negate a correction or authorize anything.
function detail(field,a,final,rows){
  const full=canonical(final);
  const value=canonical(a.value);
  const submitted=a.field===field&&phrase(full,value);
  if(/\bor\b/.test(full)||words(rows.at(-1)).includes('?'))return;
  // Vapi can order overlapping hypotheses by their start timestamps.
  // Prefer the one that finished last only when the independent final
  // agrees with it. Never combine two distinct caller turns.
  const [first,last]=rows.slice().sort((a,b)=>a.endTime-b.endTime);
  const revised=rows.length===2&&Math.abs(first.time-last.time)<=250&&
    first.endTime-Math.max(first.time,last.time)>=80&&last.endTime>first.endTime&&
    canonical(words(last))===full&&!rows.some(r=>words(r).includes('?'));
  if(a.intent==='unclear'&&!(revised&&choices[field](full)))return;
  const correction=a.intent==='correction';
  if(correction&&!submitted)return;
  if(correction&&full.lastIndexOf(value)<Math.max(full.lastIndexOf('actually '),full.lastIndexOf('i meant '),full.lastIndexOf('make that ')))return;
  // For a fully formed time, preserve the caller's qualifier and meridiem
  // even when the model had only a shorter partial at tool-call time.
  if(!correction&&['callbackTime','workTime'].includes(field)&&choices[field](full)){
    if(rows.length>1&&!revised&&canonical(rows.map(words).join(' '))!==full)return;
    return full;
  }
  if(submitted&&acceptable(field,value,true)){
    if(['callbackTime','workTime'].includes(field)&&!correction&&
       ((clock(full)&&clock(full)!==clock(value))||(/\b(?:am|pm)\b/.test(full)&&!/\b(?:am|pm)\b/.test(value))))return;
    return value;
  }
  if(correction)return;
  // Empty tool arguments and stale ASR fragments use the completed Vapi
  // final, never a stitched transcript of overlapping hypotheses.
  if(!rows.some(r=>canonical(words(r))===full)&&canonical(rows.map(words).join(' '))!==full)return;
  if(acceptable(field,full,false))return full;
}
// This permits the system to ASK for permission, never to grant it.
function confirmed(a,rows,turn,end){
  if(a.intent==='unclear'||a.intent==='correction'||!rows.length)return false;
  const positive=s=>typeof s==='string'&&!s.includes('?')&&(recapApproval(s)||
    a.intent==='confirmed'&&/^(?:all correct|that sounds right|you got it|thats all correct|everything is correct|exactly|sounds right|right|yes thats right)$/.test(norm(s)));
  const finals=turn.filter(x=>x.final);
  const last=rows.at(-1);
  if(finals.length!==1||!positive(finals[0].text)||rows.length>2||
     rows.length===2&&(Math.abs(rows[0].time-last.time)>250||rows[0].endTime-last.time<80))return false;
  for(const r of rows){
    if(r.time<end||![words(r),r.metadata?.llmConsumedTranscript,r.originalTranscript].filter(x=>x!=null).every(positive))return false;
  }
  return turn.every(x=>positive(x.text)||(!x.final&&!x.text.includes('?')&&norm(x.text)&&
    (norm(finals[0].text)+' ').startsWith(norm(x.text)+' ')))?positive:false;
}
// Keep volunteered facts only when grounded in this completed caller turn.
// An early detail can skip its question but cannot answer any protected step.
function volunteered(a,final,rows){
  const result={};
  if(/\b(?:or|maybe|unsure|not|dont|instead|actually)\b/.test(final))return result;
  const callbackContext=/\b(?:call (?:me )?back|callback|reach me|call me)\b/.test(final);
  if(a.intent==='answer'&&fields.includes(a.field)&&a.value&&phrase(canonical(final),canonical(a.value))&&
     !(a.field==='workTime'&&callbackContext)&&
     !(a.field==='callbackTime'&&!callbackContext)){
    const v=detail(a.field,a,final,rows);
    if(v&&((a.field!=='name')||/\b(?:my name is|i am|im|this is)\b/.test(final)))result[a.field]=v;
  }
  for(const extra of a.additional||[]){
    if(!phrase(canonical(final),canonical(extra.value)))continue;
    if(extra.field==='name'&&!/\b(?:my name is|i am|im|this is)\b/.test(final))continue;
    if(extra.field==='callbackTime'&&!callbackContext)continue;
    if(extra.field==='workTime'&&callbackContext&&!/\b(?:work to start|start|begin)\b/.test(final))continue;
    const v=detail(extra.field,{...extra,intent:'answer'},final,rows);
    if(v)result[extra.field]=v;
  }
  for(const [field,re] of [
    ['callbackTime',/\b(?:call (?:me )?back|call me|reach me|callback) (.+)$/],
    ['workTime',/\b(?:start (?:the )?work|work to start|start) (.+)$/],
    ['streetAddress',/\b(?:address is|i live at|job is at) (.+)$/],
    ['name',/\bmy name is (.+)$/]
  ]){
    const candidate=canonical(final).match(re)?.[1].split(/\b(?:please|and|in|for)\b/)[0].trim();
    if(candidate&&acceptable(field,candidate,false))result[field]=candidate;
  }
  return result;
}
module.exports={fields,parameters,instruction,read,detail,confirmed,volunteered};
