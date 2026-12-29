'use strict';
// Signed recorded-prompt tests only. Compare a single provider message pair
// with this offer's two speech streams. Never shift freshness or settlement,
// replace words, manufacture an edge or turn an unclear reply into permission.
const {same}=require('./firstryPlayback');
function alignedPair(s,q,a,step,understanding23=false){
  const p=s.prompt;
  if(!p?.digest||p.step!==step||!['OFFER','CLARIFY_SMS'].includes(step)||
     !Number.isSafeInteger(p.index)||p.index<0||s.done||s.telemetry?.parseErrors||
     !q||!a||!(q.time<q.endTime&&q.endTime<a.time&&a.time<a.endTime))return;
  const turn=s.events.slice(p.index);
  if(turn.some(e=>e.disputed||['interrupt','closed'].includes(e.kind)))return;
  const caller=turn.filter(e=>e.kind==='caller');
  if(caller.length!==1)return;
  const marks=[];
  for(const src of ['server','socket']){
    const rows=turn.filter(e=>e.src===src);
    const edges=rows.filter(e=>e.kind==='speech');
    if(edges.map(e=>e.role+'-'+e.status).join()!==
       'assistant-started,assistant-stopped,user-started,user-stopped')return;
    const [start,end,reply,stop]=edges;
    if(!(start.ms<end.ms&&end.ms<caller[0].ms&&caller[0].ms<=reply.ms&&reply.ms<stop.ms))return;
    const finals=rows.filter(e=>e.kind==='transcript'&&e.role==='user');
    if(finals.length!==1||!finals[0].final||!same(finals[0].words,a.message??a.content)||
       !(finals[0].ms>reply.ms))return;
    if(src==='server')marks.push(...edges);
    else if(edges.some((e,i)=>Math.abs(e.ms-marks[i].ms)>500))return;
  }
  const times=[q.time,q.endTime,a.time,a.endTime];
  const offsets=marks.map((e,i)=>e.at-times[i]);
  // Only explain a coherent lag. Never widen the one-second playback test.
  // One shared offset leaves <=500 ms error at each of the four boundaries.
  const min=Math.min(...offsets),max=Math.max(...offsets);
  if(!offsets.every(Number.isFinite)||min<=0||max>3000||
     Math.max(...offsets.slice(0,2))<=1000||marks.some((e,i)=>i&&e.at<=marks[i-1].at))return;
  if(max-min>1000){
    // Separate word and playback clocks. Re-anchor ONLY the question when
    // its entire fixed waveform and both streams independently prove it.
    // Never move the original reply, its freshness deadline or consent.
    // Limit recovery to demonstrable lag: the server user-start event
    // trails even the last word of the reply on the transcript clock.
    if(!understanding23||step!=='OFFER'||!p.frames?.length||
       Math.abs(offsets[0]-offsets[1])>1000||Math.abs(offsets[2]-offsets[3])>1000||
       marks[1].at>=a.time||marks[2].at<=a.endTime||
       !turn.filter(e=>e.kind==='transcript'&&e.role==='assistant').every(e=>
          e.ms<caller[0].ms&&(e.src!=='server'||e.at<a.time))||
       !Number.isFinite(caller[0].ms))return;
    const shift=(offsets[0]+offsets[1])/2;
    const question={...q,time:q.time+shift,endTime:q.endTime+shift};
    if(question.endTime>=a.time||!require('./firstryPromptProof').corroborates(s,step,question))return;
    return {question,answer:a,shift};
  }
  const shift=(min+max)/2;
  const moved=r=>({...r,time:r.time+shift,endTime:r.endTime+shift});
  const question=moved(q),answer=moved(a);
  if(question.endTime>=marks[2].at||answer.time<=marks[1].at)return;
  return {question,answer,shift};
}
module.exports={alignedPair};
