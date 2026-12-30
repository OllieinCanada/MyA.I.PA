'use strict';
// One exact spoken question on both transports. Only punctuation, case and
// numeric formatting may differ. Do not apply these rules to caller speech.
const ask='Can I send you two text messages?';
const words=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
  .replace(/\b2 text messages\b/g,'two text messages')
  .replace(/^may i send 1 test text message to this number$/,'may i send one test text message to this number');
const same=(a,b)=>words(a)===words(b);

function clarificationVariant(words){
  if(same(words,'May I send both text to this number?'))return 'singular';
  if(same(words,'May I send both texts to this member?'))return 'member';
}

// Feed only authenticated events bound to this call. The conversation snapshot
// alone cannot prove the assistant finished speaking. Vapi sends transcript
// fragments independently of start/stop events and sometimes after stop.
function playback(sound){
  const events=[],inputs=[];
  let invalid=false;
  function record(m,now){
    if(m.type==='voice-input'){
      // Fixed recordings use the authenticated receipt and two local
      // speech clocks. An optional generation timestamp grants no authority.
      const untimed=sound?.fixed&&m.timestamp===undefined;
      if(inputs.length>=120||typeof m.input!=='string'||!m.input.trim()||m.input.length>1000||
        (!untimed&&!Number.isFinite(m.timestamp))||m.timestamp>now+2000||m.interrupted||m.isFiltered||m.detectedThreats?.length)invalid=true;
      else inputs.push({text:m.input,at:m.timestamp});
      return;
    }
    if(m.type==='user-interrupted'){
      if(!Number.isFinite(m.timestamp)||events.length>=480)invalid=true;
      else events.push({at:m.timestamp,kind:'interruption',bad:true});
      return;
    }
    if(m.role!=='assistant'||!['speech-update','transcript'].includes(m.type))return;
    if(m.type==='transcript'&&m.transcriptType==='partial')return;
    const at=m.timestamp;
    if(!Number.isFinite(at)||at>now+2000||events.length>=480){invalid=true;return;}
    const bad=!!(m.interrupted||m.isFiltered||m.detectedThreats?.length);
    if(m.type==='speech-update'){
      events.push({at,kind:m.status,bad:bad||!['started','stopped'].includes(m.status)});
    }else{
      const text=words(m.transcript);
      events.push({at,kind:'words',text,raw:m.transcript,bad:bad||m.transcriptType!=='final'||!text||text.length>500||
        (m.originalTranscript!=null&&!same(m.originalTranscript,text))});
    }
  }
  function checkTurn(q,reply,expected,interrupt,matches,skew){
    if(invalid||!Number.isFinite(q.time)||!Number.isFinite(q.endTime)||!Number.isFinite(reply.time)||
       !(q.time<q.endTime&&q.endTime<=reply.time)||!matches(q.message??q.content,expected))return false;
    // Speech detection can start slightly ahead of the first timed word.
    const starts=events.filter(e=>e.kind==='started'&&Math.abs(e.at-q.time)<=skew&&e.at<q.endTime);
    if(starts.length!==1)return false;
    const start=starts[0].at;
    if(interrupt>=Math.min(start,q.time))return false;
    const turn=events.filter(e=>e.at>=start&&e.at<=reply.time).sort((a,b)=>a.at-b.at);
    const edges=turn.filter(e=>e.kind!=='words');
    return !turn.some(e=>e.bad)&&edges.length===2&&edges[0].kind==='started'&&edges[1].kind==='stopped'&&
      edges[1].at>start&&Math.abs(edges[1].at-q.endTime)<=skew&&
      matches(turn.filter(e=>e.kind==='words').map(e=>e.raw).join(' '),expected);
  }
  // Only the authenticated, opted-in lab owns this capability. Keep the
  // actual row for timing, history and caller checks even on an ASR omission.
  const fixed=sound?.fixed?(step,q,reply,expected,interrupt,skew=1000)=>{
    if(!q||!reply)return false;
    const raw=q.message??q.content;
    return checkTurn(q,reply,raw,interrupt,same,skew)&&sound.fixed(step,q,expected)===true;
  }:undefined;
  function complete(q,reply,expected,interrupt,matches=same){
    if(fixed&&matches===same&&(expected===ask||expected===require('./firstry').clarifyAsk))
      return fixed(expected===ask?'OFFER':'CLARIFY_SMS',q,reply,expected,interrupt);
    if(matches===same&&same(expected,require('./firstry').clarifyAsk)&&
       clarificationVariant(q.message??q.content)){
      return clarifiedPlayback(q,reply,interrupt);
    }
    return checkTurn(q,reply,expected,interrupt,matches,1000);
  }
  // An older tool snapshot can lag the speech clock. This proof is
  // restricted to repeating the exact two-text offer, never approval.
  function repeatOnly(q,reply,interrupt){
    return fixed?fixed('OFFER',q,reply,ask,interrupt,1500):checkTurn(q,reply,ask,interrupt,same,1500);
  }
  // The 'member' transcription always requires the complete, previously
  // verified audio, even if generation data is present.
  // Missing generation data alone is never evidence. A conflict vetoes.
  function clarifiedPlayback(q,reply,interrupt){
    const raw=q.message??q.content,variant=clarificationVariant(raw);
    if(!variant)return false;
    const phrase=require('./firstry').clarifyAsk;
    if(fixed)return fixed('CLARIFY_SMS',q,reply,phrase,interrupt);
    const source=inputs.filter(x=>x.at>=q.time-1800&&x.at<=q.endTime);
    const generated=source.length>0&&same(source.map(x=>x.text).join(' '),phrase);
    if(source.length&&!generated)return false;
    return ((variant==='singular'&&generated)||sound?.('CLARIFY_SMS',q)===true)&&
      !q.interrupted&&!q.isFiltered&&!q.detectedThreats?.length&&
      [q.message,q.content,q.originalTranscript,q.metadata?.llmConsumedTranscript].every(v=>v==null||same(v,raw))&&
      checkTurn(q,reply,raw,interrupt,same,1000);
  }
  return {record,complete,repeatOnly,clarifiedPlayback,sound,fixed};
}
module.exports={ask,same,playback,clarificationVariant};
