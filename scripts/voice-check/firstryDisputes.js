'use strict';
// For the isolated WebSocket intake only. Never feed a disputed value to
// the model. The server selects one fixed question, not a suggested answer.
const {norm}=require('./copyPolicy');
const {subject}=require('./firstryScope');
const said=r=>r?.message??r?.content??'';
const bot=r=>r?.role==='bot'||r?.role==='assistant';
const questions={
  name:'Could you repeat your name?',
  houseNumber:'What is the house number?',
  streetName:'What is the street name?',
  streetAddress:'Could you repeat the house number and street name?',
  town:'Which town is the work in?',
  workTime:'When should the work start?',
  callbackTime:'What time should the team call you back?'
};
const number=/^[1-9]\d{0,5}$/;
const street=/^[a-z]+(?: [a-z]+){0,3} (?:street|road|avenue|drive|st|rd)$/;
const address=s=>{
  const [n,...words]=s.split(' '),st=words.join(' ');
  if(number.test(n)&&street.test(st))return {n,st};
};
const choices={
  name:s=>/^[a-z]+(?: [a-z]+){0,3}$/.test(s)&&
    !/\b(hello|hi|hey|okay|ok|unknown|unsure|maybe|sorry|please|thanks|not|and|or|name|skip|none)\b/.test(s),
  town:s=>/^(fort erie|port colborne)$/.test(s),
  houseNumber:s=>number.test(s),
  streetName:s=>street.test(s),
  streetAddress:address,
  workTime:s=>/^(?:(?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|month)|today|tomorrow|asap|as soon as possible|quote first)(?: morning| afternoon| evening)?$/.test(s),
  callbackTime:s=>/^(?:(?:after |before |at |around )?(?:[1-9]|1[0-2]) [ap] ?m|(?:tomorrow )?(?:morning|afternoon|evening)|any ?time|noon)$/.test(s)
};
const protectedWords=/\b(yes|yep|yeah|yup|sure|absolutely|no|nope|never|dont|not|stop|cancel|withdraw|refuse|text\w*|sms|number|consent|permission|opt out|danger\w*|unsafe|emergency|911|9 1 1|help|price|dollar\w*|rates?|breaker|charger|panel|lights?|lighting|install\w*|repair)\b/;
function fieldOf(q,value,other){
  if(/safety|danger|emergency|correct|continue|agree|texts?|sms|permission|call.*number/.test(q))return;
  if(/your name|who.*speaking|name please/.test(q))return 'name';
  if(/house number|street name|street address|what street/.test(q)){
    const a=address(value),b=address(other);
    if(a&&b){
      if(a.st===b.st)return 'houseNumber';
      if(a.n===b.n)return 'streetName';
    }
    if(number.test(value)&&number.test(other))return 'houseNumber';
    if(street.test(value)&&street.test(other))return 'streetName';
    return 'streetAddress';
  }
  if(/\b(town|city|municipality)\b/.test(q))return 'town';
  if(/\b(when|what time|which day|how soon)\b/.test(q)){
    const callback=/call you back|callback|call back|reach you|contact you/.test(q);
    const work=/start|begin|work done|installation|visit/.test(q);
    if(callback!==work)return callback?'callbackTime':'workTime';
  }
}

// Restrict resolution to a single ordinary intake field. A changed job,
// eligibility, price, safety statement or permission never enters this path.
function next(rows,conflicts,resolved){
  let target;
  for(let i=0;i<rows.length;i++){
    const r=rows[i],prev=rows[i-1];
    if(r.role!=='user'||resolved.has(i))continue;
    const value=norm(said(r)),other=norm(r.metadata?.llmConsumedTranscript);
    const conflict=conflicts.includes(i);
    const q=bot(prev)?norm(said(prev)):'';
    const field=fieldOf(q,value,other);
    const alternatives=value.split(' or ');
    const ambiguous=field&&alternatives.length===2&&
      ['name','workTime','callbackTime'].includes(field)&&alternatives.every(choices[field]);
    if(!conflict&&!ambiguous)continue;
    // A question containing two choices is a reason to ask, never evidence
    // of the answer. Require an independent, declarative reply in answer().
    if(!field||!q||protectedWords.test(value)||protectedWords.test(other)||subject(value)||subject(other)||
       (!ambiguous&&/[?]/.test(said(r)+(r.metadata?.llmConsumedTranscript??''))))return 'HOLD';
    const options=ambiguous?alternatives:[value,other];
    const whole=address(value);
    const part=whole&&field==='houseNumber'?'n':whole&&field==='streetName'?'st':null;
    const values=part?options.map(v=>address(v)?.[part]):options;
    const valid=values.filter(v=>v&&choices[field](v));
    if(!valid.length||(!ambiguous&&valid.length<2&&!(field==='name'&&
        options.every(v=>choices.name(v)||/^(hello|hi|hey)$/.test(v)))))return 'HOLD';
    if(!target)target={field,index:i,valid,whole,part};
  }
  return target;
}
// Vapi can report overlapping versions of the SAME timing answer in
// either order. Never combine words or infer a weekday or meridiem.
function timingAnswer(field,[a,b]){
  const overlap=Math.min(a.endTime,b.endTime)-Math.max(a.time,b.time);
  if(!['workTime','callbackTime'].includes(field)||Math.abs(a.time-b.time)>250||
     overlap<Math.min(a.endTime-a.time,b.endTime-b.time)/2)return;
  const [short,full]=[norm(said(a)),norm(said(b))].sort((x,y)=>x.length-y.length);
  if(short===full)return full;
  if(field==='workTime'&&short==='next'&&
     /^next (monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(full))return full;
  if(field==='callbackTime'&&/^(?:(?:after|before) )?(?:[1-9]|1[0-2])$/.test(short)&&
     full.startsWith(short+' ')&&/^[ap] ?m$/.test(full.slice(short.length+1)))return full;
}
function answer(target,extra,checkedAt){
  const [q,...replies]=extra;
  if(![1,2].includes(replies.length)||!bot(q)||norm(said(q))!==norm(questions[target.field])||
     !(q.time>=checkedAt&&q.endTime>q.time))return;
  for(const a of replies){
    const heard=a.metadata?.llmConsumedTranscript;
    if(a.role!=='user'||!(a.time>=q.endTime&&a.endTime>a.time&&Number.isFinite(a.endTime))||
       said(a).includes('?')||protectedWords.test(norm(said(a)))||
       (heard!=null&&(norm(heard)!==norm(said(a))||heard.includes('?'))))return;
  }
  const value=replies.length===2?timingAnswer(target.field,replies):norm(said(replies[0]));
  if(!value||!target.valid.includes(value))return;
  if(target.part==='n')return {value:value+' '+target.whole.st};
  if(target.part==='st')return {value:target.whole.n+' '+value};
  return {value,overlappingPrefix:replies.length===2};
}
module.exports={questions,next,answer,choices,protectedWords};
