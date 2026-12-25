'use strict';
// Fixed synthetic V2.2 prompts only. Both SMS references come from the
// earlier call where Vapi verified the clarification wording at synthesis.
// References contain no caller audio, transcript, customer data or call ID.
const {createHash}=require('node:crypto');
const refs=require('./firstryReferences22.json');
const {same}=require('./firstryPlayback');
const {clarifyAsk}=require('./firstry');
const scripts={
  SAFETY:'I can help with your lights. Is there an electrical safety concern right now?',
  RATES:'The minimum service visit costs five hundred dollars. Labour costs fifty dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?',
  CLARIFY_SMS:clarifyAsk
};

// Compare the whole assistant-only socket buffer since the prompt was
// issued. Never look for a matching substring inside a longer utterance.
function matchesAudio(step,pcm){
  if(!Object.hasOwn(refs,step)||!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2||pcm.length>20*32000)return false;
  const ref=refs[step];
  const threshold=ref.frames?300:0;
  let lo=0,hi=pcm.length;
  while(lo<hi&&Math.abs(pcm.readInt16LE(lo))<=threshold)lo+=2;
  while(hi>lo&&Math.abs(pcm.readInt16LE(hi-2))<=threshold)hi-=2;
  const size=(hi-lo)/2;
  if(ref.sha256){
    // The recorder pads socket jitter with zero samples. Limit drift to
    // 40 ms and require every nonzero sample in exactly the same order.
    if(Math.abs(size-ref.samples)>640)return false;
    const signal=Buffer.allocUnsafe(hi-lo);
    let n=0;
    for(let i=lo;i<hi;i+=2){
      const x=pcm.readInt16LE(i);
      if(x!==0){signal.writeInt16LE(x,n);n+=2;}
    }
    return createHash('sha256').update(signal.subarray(0,n)).digest('hex')===ref.sha256;
  }
  // The two short questions can be resampled a fraction of one sample
  // apart. Compare RMS and high-frequency energy in EVERY 10 ms frame,
  // including the tail. Never use this approximate match for a price.
  if(Math.abs(size-ref.samples)>1||ref.frames.length!==2*Math.ceil(size/160))return false;
  // Allow at most 9% deviation per measurement and less than 1% on
  // average. The 20-count floor keeps quiet frames numerically stable.
  let error=0;
  for(let i=0,k=0;i<size;i+=160){
    const n=Math.min(160,size-i);
    let power=0,delta=0,prev=0;
    for(let j=0;j<n;j++){
      const x=pcm.readInt16LE(lo+(i+j)*2);
      power+=x*x;
      if(j)delta+=(x-prev)**2;
      prev=x;
    }
    for(const value of [Math.sqrt(power/n),Math.sqrt(delta/(n-1))]){
      const want=ref.frames[k++];
      const diff=Math.abs(value-want)/(20+want);
      if(!Number.isFinite(diff)||diff>0.09)return false;
      error+=diff;
    }
  }
  return error/ref.frames.length<0.01;
}

// This capability belongs to one signed lab session. It cannot be supplied
// by the webhook, the model, the caller, or a different call. Check it again
// during settlement so a late interruption or conflicting input wins.
function corroborates(s,step,q){
  const p=s.prompt;
  if(!p||!Object.hasOwn(scripts,step)||p.step!==step||p.content!==scripts[step]||s.done||s.events.length>=480)return false;
  const turn=s.events.slice(p.index);
  if(turn.some(e=>e.kind==='interrupt'||e.disputed))return false;
  const words=q.message??q.content;
  for(const src of ['server','socket']){
    const rows=turn.filter(e=>e.src===src);
    const inputs=rows.filter(e=>e.kind==='voice-input');
    if(inputs.length&&!same(inputs.map(e=>e.words).join(' '),p.content))return false;
    const assistant=rows.filter(e=>e.role==='assistant');
    const edges=assistant.filter(e=>e.kind==='speech');
    if(edges.length!==2||edges[0].status!=='started'||edges[1].status!=='stopped'||
       !(edges[0].ms<edges[1].ms))return false;
    if(src==='server'&&!(Math.abs(edges[0].at-q.time)<=1000&&Math.abs(edges[1].at-q.endTime)<=1000))return false;
    if(src==='socket'){
      // Audio positions use the local socket clock. Provider timestamps
      // are separate. A correct clip at the wrong time is no proof.
      let start=p.offset,stop=s.end;
      while(start<stop&&Math.abs(s.audio.readInt16LE(start))<=300)start+=2;
      while(stop>start&&Math.abs(s.audio.readInt16LE(stop-2))<=300)stop-=2;
      if(start===stop||Math.abs(start/32-edges[0].ms)>500||Math.abs(stop/32-edges[1].ms)>500)return false;
    }
    const texts=assistant.filter(e=>e.kind==='transcript');
    if(texts.some(e=>!e.final||e.ms<edges[0].ms)||!same(texts.map(e=>e.words).join(' '),words))return false;
    if(rows.some(e=>e.role==='user'&&e.ms<=edges[1].ms))return false;
  }
  return matchesAudio(step,s.audio.subarray(p.offset,s.end));
}
module.exports={matchesAudio,corroborates};
