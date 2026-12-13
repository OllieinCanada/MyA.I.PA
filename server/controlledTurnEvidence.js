'use strict';
const {createHash}=require('node:crypto');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const words=h=>h.map(({role,content})=>({role,content}));
const text=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
function anchor(h){
 const i=h.findLastIndex(e=>e.role==='assistant'),answers=h.slice(i+1),q=h[i],a=answers[0];
 if(answers.length!==1||a?.role!=='user'||!Number.isFinite(a.time)||!Number.isFinite(a.endTime)||a.time>=a.endTime
  ||q&&(!Number.isFinite(q.time)||!Number.isFinite(q.endTime)||q.time>=q.endTime))return null;
 return {id:digest([i<0?[]:words(h.slice(0,i)),q?.time??null,a.time]),questionAt:q?.time??null,answerAt:a.time,answerEndAt:a.endTime};
}
function extendsAnswer(previous,next){
 // Only append to the exact original input. No fuzzy consent/number matching.
 const a=text(previous),b=text(next);return Boolean(a&&b.length>a.length&&b.startsWith(a)&&/\s/.test(b[a.length]));
}
function fragmentsCorroborate(broker,h){
 const a=h.at(-1),proof=anchor(h),providerProof=broker?.history&&anchor(broker.history);
 if(!proof||!providerProof||providerProof.id!==proof.id||providerProof.answerEndAt!==proof.answerEndAt
  ||broker?.clipped||digest(words(broker.history))!==digest(words(h)))return false;
 const parts=(broker.events||[]).filter(e=>e.type.startsWith('transcript')&&typeof e.text==='string'
  &&e.timestamp>=a.time&&e.timestamp<=a.endTime+5000&&e.timestamp<=broker.historyAt+5000)
  .sort((a,b)=>a.timestamp-b.timestamp);
 if(!parts.length||parts.length>32)return false;
 let joined='';
 for(const p of parts){const s=text(p.text);if(s===joined)continue;joined=extendsAnswer(joined,s)||!joined?s:joined+' '+s;}
 return joined===text(a.content)&&parts.at(-1).timestamp===broker.final?.timestamp;
}
module.exports={anchor,extendsAnswer,fragmentsCorroborate};
