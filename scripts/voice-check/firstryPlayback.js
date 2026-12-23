'use strict';
// One exact spoken question on both transports. Only punctuation, case and
// numeric formatting may differ. Do not apply these rules to caller speech.
const ask='Can I send you two text messages?';
const words=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
  .replace(/\b2 text messages\b/g,'two text messages');
const same=(a,b)=>words(a)===words(b);

// Feed only authenticated events bound to this call. The conversation snapshot
// alone cannot prove the assistant finished speaking. Vapi sends transcript
// fragments independently of start/stop events and sometimes after stop.
function playback(){
  const events=[];
  let invalid=false;
  function record(m,now){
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
  function complete(q,reply,expected,interrupt,matches=same){
    if(invalid||!Number.isFinite(q.time)||!Number.isFinite(q.endTime)||!Number.isFinite(reply.time)||
       !(q.time<q.endTime&&q.endTime<=reply.time)||!matches(q.message??q.content,expected))return false;
    // Speech detection can start slightly ahead of the first timed word.
    const starts=events.filter(e=>e.kind==='started'&&Math.abs(e.at-q.time)<=1000&&e.at<q.endTime);
    if(starts.length!==1)return false;
    const start=starts[0].at;
    if(interrupt>=Math.min(start,q.time))return false;
    const turn=events.filter(e=>e.at>=start&&e.at<=reply.time).sort((a,b)=>a.at-b.at);
    const edges=turn.filter(e=>e.kind!=='words');
    return !turn.some(e=>e.bad)&&edges.length===2&&edges[0].kind==='started'&&edges[1].kind==='stopped'&&
      edges[1].at>start&&Math.abs(edges[1].at-q.endTime)<=1000&&
      matches(turn.filter(e=>e.kind==='words').map(e=>e.raw).join(' '),expected);
  }
  return {record,complete};
}
module.exports={ask,same,playback};
