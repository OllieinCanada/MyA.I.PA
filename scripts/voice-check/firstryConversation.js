'use strict';
// Signed V3.2 simulation only. No decisions here authorize messages.
const {norm}=require('./copyPolicy');
const {recapApproval}=require('./firstry');
const {same}=require('./firstryPlayback');
const versions=r=>[r.message??r.content,r.originalTranscript,r.metadata?.llmConsumedTranscript].filter(x=>x!=null);
function confirmed(a,replies,turn,end,understanding23=false){
  const finals=turn.filter(x=>x.final);
  if(a.intent==='unclear'||a.intent==='correction'||a.additional?.length||a.field||
     finals.length!==1||!replies.length||replies.length>2)return false;
  const yes=s=>typeof s==='string'&&!s.includes('?')&&(recapApproval(s)||
    understanding23&&a.intent==='confirmed'&&norm(s)==='yes that is correct'||
    /^(?:(?:yes|yep|yeah|yup) ){1,2}(yes|yep|yeah|yup)$/.test(norm(s))||
    a.intent==='confirmed'&&/^(?:all correct|that sounds (?:good|right)|you got it|thats (?:all )?correct|everything is correct|exactly|sounds (?:good|right)|right|yes thats right|thats perfect|perfect|thats it)$/.test(norm(s)));
  if(!yes(finals[0].text)||replies.some(r=>r.time<end||!versions(r).every(yes)))return false;
  if(replies.length===2&&Math.min(...replies.map(r=>r.endTime))<=Math.max(...replies.map(r=>r.time)))return false;
  // Provisional syllables do not override a complete, affirmative answer.
  if(turn.some(t=>!t.final&&(t.text.includes('?')||/\b(no|nope|not|wait|maybe|stop|wrong|actually|instead|except|but|change|dont|cancel)\b/.test(norm(t.text)))))return false;
  return yes;
}
function closing(replies,turn,intent,completeSpeech=false){
  // Match whole courtesy turns only. Never truncate a follow-up question.
  const polite=s=>typeof s==='string'&&!s.includes('?')&&(
    intent==='courtesy'&&/^(?:have a good one|have a great day|same here|much appreciated|cheers|take care)$/.test(norm(s))||
    /^(?:(?:thanks|thank you) )?(?:you too|you two|you do|you tube|youtube|youtube youtube|you too you too|likewise|same to you|thanks|thank you|no|no thanks|bye|goodbye|thats all)(?: thanks| thank you| bye)?$/.test(norm(s)));
  const finals=turn.filter(t=>t.final);
  // A separate final transcript can arrive after the closing tool. A
  // complete courtesy in one finished caller turn can close the call.
  // Never truncate a question or accept a competing partial.
  const finished=completeSpeech&&replies.length===1&&turn.every(t=>!t.disputed&&!t.text.includes('?')&&
    (t.final||polite(t.text)||norm(replies[0].message??replies[0].content).startsWith(norm(t.text))));
  return intent!=='question'&&(finished||finals.length>0)&&finals.every(t=>polite(t.text))&&replies.length>0&&
    replies.every(r=>versions(r).every(polite));
}
const labels={name:'Name',streetAddress:'Address',houseNumber:'House number',streetName:'Street',town:'Town',workTime:'Preferred start',callbackTime:'Requested callback'};
function changes(fields){
  return Object.entries(fields).map(([k,v])=>labels[k]+', '+v).join('. ')+'. Is that correct?';
}
function matches(actual,expected){
  const canonical=s=>norm(s).replace(/\b([ap]) m\b/g,'$1m').replace(/\bcall back\b/g,'callback');
  return same(canonical(actual),canonical(expected));
}
module.exports={confirmed,closing,changes,matches};
