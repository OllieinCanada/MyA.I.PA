'use strict';
// Call-local rate disclosure for the isolated hybrid only. The model has no
// amount or approval parameters. A tool result alone never proves playback.
const {isDeepStrictEqual}=require('node:util');
const {analyze,priceApproval,dateOnly,priceFollowup}=require('./firstry');
const {norm}=require('./copyPolicy');
const {blocked}=require('./firstryConsent');
const name='speak_firstry_rates';
const quote='The minimum service visit costs five hundred dollars. Labour costs fifty dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?';
const code='RATES_ISSUED';
const instruction='For repairs and diagnostic service visits, call '+name+' alone and silently once. It speaks the fixed rates and asks whether to continue. Never say prices yourself or repeat the question. On RATES_ISSUED, wait for the caller. On HOLD or failure, prioritize safety, skip intake and texts, and suggest checking directly with the business if safe.';
function tool(server){
  return {type:'function',async:false,server,function:{
    name,description:'Speak the repair or service visit rates once after clear safety denial, specific work and covered town. Never for installations or emergencies.',
    parameters:{type:'object',properties:{},required:[]}
  },messages:[{type:'request-start',content:'',blocking:false}]};
}
const bot=r=>r?.role==='assistant'||r?.role==='bot';
const said=r=>r?.message??r?.content;
const charge=/\b(?:dollars?|per hour|minimum service|would you like to continue)\b/;
const followup=r=>bot(r)&&/\bagree to those rates\b/.test(norm(said(r)));
const rateLine=r=>bot(r)&&(charge.test(norm(said(r)))||/\$\s*\d/.test(said(r)));
const format=s=>norm(s).replace(/\blabor\b/g,'labour')
  .replace(/\bfive hundred\b/g,'500').replace(/\bfifty\b/g,'50')
  .replace(/\b(500|50) dollars\b/g,'$1');
const matches=(a,b)=>format(a)===format(b);
function request(t){
  if(t?.function?.name!==name||typeof t.id!=='string'||!t.id||t.id.length>200)return false;
  let args=t.function.arguments;
  if(typeof args==='string'){try{args=JSON.parse(args);}catch{return false;}}
  return isDeepStrictEqual(args,{});
}
function eligible(rows){
  if(!rows.length||rows.length>150||rows.at(-1).role!=='user'||
    !rows.every((r,i)=>(bot(r)||r.role==='user')&&typeof said(r)==='string'&&
      (r.message==null||r.content==null||r.message===r.content)&&Number.isFinite(r.time)&&
      Number.isFinite(r.endTime)&&r.time<r.endTime&&(!i||rows[i-1].time<=r.time)))return false;
  if(rows.some(r=>bot(r)?rateLine(r)||followup(r)||
    /\b(?:free quote|your name|house number|street name|texts?|callback|is that correct|911|9 1 1)\b/.test(norm(said(r))):
    blocked(said(r))||blocked(r.metadata?.llmConsumedTranscript)))return false;
  const {issues,paid,protectedConflict}=analyze(rows,{hybrid:true});
  return paid&&!protectedConflict&&issues.every(k=>['pricing','separate-timing','recap','permission'].includes(k));
}
const ensure=ok=>{if(!ok)throw Object.assign(Error('Unverified rate disclosure'),{safe:'unverified-rates'});};
function create(spoken){
  let attempted=false,receipt,checked=false;
  function issue(t,history,now,lastInterrupt,lastSpeech){
    ensure(request(t)&&!attempted&&!checked);
    attempted=true;
    const rows=history.slice();
    if(rows.at(-1)?.role==='tool_calls'){
      const r=rows.pop();
      ensure(r.toolCalls?.length===1&&request(r.toolCalls[0])&&r.toolCalls[0].id===t.id&&
        r.time>=rows.at(-1)?.endTime&&r.time<=now);
    }
    const last=rows.at(-1);
    if(!eligible(rows)||last.endTime>now||now-last.endTime>=5000||
       lastInterrupt>=last.time||lastSpeech>=last.endTime)return {toolCallId:t.id,result:'HOLD'};
    receipt={id:t.id,issued:now};
    return {toolCallId:t.id,result:code,message:{role:'assistant',type:'request-complete',
      content:quote,endCallAfterSpokenEnabled:false}};
  }
  // Accept either order of the spoken line and its tool result. Remove
  // exactly this tool pair, preserving the real words and every caller row.
  function history(input,forIntake){
    if(forIntake)checked=true;
    if(!receipt){
      ensure(!attempted);
      if(forIntake)ensure(!analyze(input,{hybrid:true}).paid&&!input.some(r=>rateLine(r)||followup(r)));
      return input;
    }
    const rows=input.slice(),i=rows.findIndex(r=>r.role==='tool_calls'&&
      r.toolCalls?.some(t=>t.id===receipt.id||t.function?.name===name));
    // Once the recap check verified the original playback, a later SMS
    // snapshot may omit BOTH tool rows. It cannot change the quoted rates.
    if(!forIntake&&i<0){
      ensure(receipt.verified&&!changed(input));
      return input;
    }
    ensure(i>0&&(!forIntake||eligible(rows.slice(0,i))));
    const [req]=rows.splice(i,1),t=req.toolCalls?.[0];
    const [res]=rows.splice(bot(rows[i])?i+1:i,1);
    const q=rows[i],a=rows[i+1];
    ensure(req.toolCalls?.length===1&&request(t)&&t.id===receipt.id&&
      res?.role==='tool_call_result'&&res.toolCallId===receipt.id&&[code,JSON.stringify(code)].includes(res.result)&&
      rows[i-1].endTime<=req.time&&req.time<=res.time&&res.time<=a?.time&&req.time<=q?.time&&
      q.time>=receipt.issued&&rateLine(q)&&a.role==='user'&&a.time<a.endTime&&!changed(rows));
    const deferred=dateOnly(said(a)),confirm=rows[i+2],answer=deferred?rows[i+3]:a;
    ensure(rows.filter(followup).length===(deferred?1:0)&&answer?.role==='user'&&
      answer.time<answer.endTime&&priceApproval(said(answer))&&
      (answer.metadata?.llmConsumedTranscript==null||priceApproval(answer.metadata.llmConsumedTranscript)));
    if(deferred)ensure(bot(confirm)&&a.endTime<=confirm.time&&norm(said(confirm))===norm(priceFollowup)&&
      (!forIntake||spoken.complete(confirm,answer,priceFollowup,0)));
    if(forIntake){
      ensure(spoken.complete(q,a,quote,0,matches));
      receipt.verified=true;
    }else ensure(receipt.verified);
    return rows;
  }
  function changed(rows){
    const prices=rows.filter(rateLine);
    return receipt?prices.length!==1||!matches(said(prices[0]),quote):prices.length>0;
  }
  return {issue,history,changed};
}
module.exports={name,quote,instruction,tool,create,matches};
