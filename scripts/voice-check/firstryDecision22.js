'use strict';
// Only the signed V2.2 WebSocket simulation uses these rules. Text
// classification does not establish timing, playback or authorization.
const base=require('./firstry');
const {norm}=require('./copyPolicy');
function permission(s){
  if(typeof s!=='string'||/[?？]/.test(s))return false;
  const a=norm(s);
  return base.permission(s)||/^(yes|yeah|yep|yup) (?:\1|please|you may|you can|go ahead|thats fine|that is fine)$/.test(a);
}
function unclear(s){
  return typeof s==='string'&&!permission(s)&&
    (base.unclear(s)||/^(?:i guess so|maybe later|im unsure)$/.test(norm(s))||
     /[?？]/.test(s)&&permission(s.replace(/[?？]/g,'')));
}
function priceApproval(s){
  return permission(s)||typeof s==='string'&&!/[?？]/.test(s)&&
    /^(?:i agree|i agree to (?:the|those) rates|yes i agree)$/.test(norm(s));
}
// Compare hypotheses only after verifying the complete quote and the
// caller's single, fresh final against every version of the answer.
function priceFragment(text,final){
  const part=norm(text);
  if(!part||/[?？]/.test(text))return false;
  return priceApproval(text)||/^(?:um|uh|hmm|well)$/.test(part)||
    part.length>=2&&final.startsWith(part);
}
// Both speech events can be absent. Require a timed, progressing
// affirmative in the current user row and a separate matching final.
// A lone transcript, an echo, or a guessed speech boundary cannot qualify.
function timedAffirmative(row,turn,requestedAt){
  const final=turn.at(-1),parts=turn.slice(0,-1);
  if(parts.length<2||!final.final||final.time<row.endTime||
     final.time-row.endTime>1500||final.time>requestedAt||
     row.time>=row.endTime||row.endTime-row.time>4000)return false;
  const text=norm(final.text);
  if(!permission(final.text)||norm(row.message??row.content)!==text||
     row.metadata?.llmConsumedTranscript!=null&&norm(row.metadata.llmConsumedTranscript)!==text||
     parts[0].time>row.endTime||norm(parts[0].text)===text||
     norm(parts.at(-1).text)!==text)return false;
  return parts.every((p,i)=>!p.final&&!p.disputed&&permission(p.text)&&
    p.time>=row.time&&p.time<=row.endTime+500&&p.time<final.time&&
    (!i||p.time>parts[i-1].time)&&
    (text+' ').startsWith(norm(p.text)+' '));
}
module.exports={permission,unclear,priceApproval,priceFragment,timedAffirmative};
