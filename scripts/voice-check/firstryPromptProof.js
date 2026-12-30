'use strict';
// Fixed synthetic V2.2 prompts only. Both SMS references come from the
// earlier call where Vapi verified the clarification wording at synthesis.
// References contain no caller audio, caller transcript, customer data or call ID.
const {createHash}=require('node:crypto');
const refs=require('./firstryReferences22.json');
const {same,clarificationVariant}=require('./firstryPlayback');
const {clarifyAsk}=require('./firstry');
const scripts={
  SAFETY:'I can help with your lights. Is there an electrical safety concern right now?',
  RATES:'The minimum service visit costs five hundred dollars. Labour costs fifty dollars per hour. We assess the work and confirm the final price before starting. Would you like to continue?',
  CLARIFY_SMS:clarifyAsk
};

// Only reviewed, complete utterances from the synthetic V2.2 fixture.
// An ASR reading locates a candidate. It never proves what was spoken.
// Bind the *whole* issued sentence and PCM, never substitute street names.
const recaps=require('./firstryRecapReferences22.json');
const recapAudio=require('./firstryRecapAudio');
function recapReference(words,expected){
  if(!recapAudio.disputedStreet(words,expected))return;
  return recaps.find(r=>recapAudio.canonical(r.content)===recapAudio.canonical(expected));
}

// Compare the whole assistant-only socket buffer since the prompt was
// issued. Never look for a matching substring inside a longer utterance.
function matchesAudio(step,pcm){
  return Object.hasOwn(refs,step)&&matchesReference(refs[step],pcm);
}
function matchesReference(ref,pcm){
  if(!ref||!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2||pcm.length>20*32000)return false;
  if(ref.levels)return recapAudio.matches(ref,pcm);
  // Restore moderate attenuation of the fixed assistant clarification
  // before checking its exact frame sequence. Never scale caller audio,
  // permission evidence, safety or price disclosures.
  if(ref.peak){
    let peak=0;
    for(let i=0;i<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
    if(peak<Math.floor(ref.peak/2))return false;
    if(peak<ref.peak){
      const scaled=Buffer.allocUnsafe(pcm.length);
      for(let i=0;i<pcm.length;i+=2)scaled.writeInt16LE(Math.round(pcm.readInt16LE(i)*ref.peak/peak),i);
      pcm=scaled;
    }
  }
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
  if(!p||p.step!==step||s.done||s.events.length>=480)return false;
  const turn=s.events.slice(p.index);
  if(p.digest){
    if((s.telemetry&&!Array.isArray(p.frames))||!Number.isSafeInteger(p.index)||p.index<0||!Number.isSafeInteger(p.offset)||
       p.offset<0||p.offset%2||p.offset>=s.end||s.end>s.audio.length||s.telemetry?.parseErrors)return false;
    // A second transcription can garble a correctly played rate recording.
    // Only this live lab turn can rely on the full packet and waveform check.
    if(step==='RATES'&&p.rateAudio25===true&&!q){
      if(!Array.isArray(p.frames))return false;
      return recordedTurn(turn,undefined,p.content,s.audio.subarray(p.offset,s.end),p.offset/32,p,q,true);
    }
    const raw=q?(q.message??q.content):turn.filter(e=>e.src==='socket'&&
      e.kind==='transcript'&&e.role==='assistant').map(e=>e.words).join(' ');
    const fixed=require('./firstryFixed22');
    if(q?.interrupted||q?.isFiltered||q?.detectedThreats?.length||
       !fixed.reading(step,raw,p.content)||
       ![q?.content,q?.originalTranscript,q?.metadata?.llmConsumedTranscript].every(v=>v==null||
         same(v,raw)&&fixed.reading(step,v,p.content)))return false;
    return recordedTurn(turn,raw,p.content,s.audio.subarray(p.offset,s.end),p.offset/32,p,q);
  }
  // Before a scripted confirmation there is no webhook snapshot yet.
  // Recheck both streams, the snapshot and its times when the reply arrives.
  if(!q&&step!=='RECAP')return false;
  const words=q?(q.message??q.content):turn.filter(e=>e.src==='socket'&&
    e.role==='assistant'&&e.kind==='transcript').map(e=>e.words).join(' ');
  const ref=step==='RECAP'?recapReference(words,p.content):null;
  if(step==='RECAP'){
    if(!ref)return false;
  }else if(!Object.hasOwn(scripts,step)||p.content!==scripts[step])return false;
  return recordedTurn(turn,words,p.content,s.audio.subarray(p.offset,s.end),p.offset/32,ref||refs[step],q);
}

// The lab and the test driver each check their own copy of the current
// turn. Neither can pass an approval flag to the other. The driver starts
// its buffer at its last clip, the lab starts at the issued prompt.
function recordedTurn(turn,words,expected,pcm,origin,ref,q,rateAudio=false){
  if(!Number.isFinite(origin)||turn.some(e=>e.kind==='interrupt'||e.disputed||e.kind==='closed'))return false;
  const fixed=ref.digest&&require('./firstryFixed22');
  const packets=fixed&&ref.frames!==undefined;
  const track=packets&&require('./firstryPackets22').playback(pcm,origin,ref.frames);
  if(packets&&!track)return false;
  // Both verifiers anchor comparison blocks at the first captured packet.
  // playback already checked that every earlier sample is exactly zero.
  // Retain the original times and every packet, including silent packets.
  const signal=track?track.pcm.subarray(ref.frames[0][0]-origin*32):pcm;
  const intact=fixed?fixed.matches(ref.step,expected,signal,ref.digest,!!track):matchesReference(ref,pcm);
  if(!intact)return false;
  let serverEdges;
  for(const src of ['server','socket']){
    const rows=turn.filter(e=>e.src===src);
    const inputs=rows.filter(e=>e.kind==='voice-input');
    if(inputs.length){
      const generated=inputs.map(e=>e.words).join(' ');
      if(fixed?fixed.independent(ref.step,generated)!==expected:!same(generated,expected))return false;
    }
    const assistant=rows.filter(e=>e.role==='assistant');
    const edges=assistant.filter(e=>e.kind==='speech');
    if(edges.length!==2||edges[0].status!=='started'||edges[1].status!=='stopped'||
       !(edges[0].ms<edges[1].ms))return false;
    if(q&&src==='server'&&!(Math.abs(edges[0].at-q.time)<=1000&&Math.abs(edges[1].at-q.endTime)<=1000))return false;
    if(src==='server')serverEdges=edges;
    if(src==='socket'){
      // Both event receipt times use the same local clock. A stale server
      // event cannot verify the current socket prompt.
      if((ref.digest||ref.levels||clarificationVariant(words)==='member')&&
         !edges.every((e,i)=>Math.abs(e.ms-serverEdges[i].ms)<=500))return false;
      // Audio positions use the local socket clock. Provider timestamps
      // are separate. A correct clip at the wrong time is no proof.
      let start=0,stop=pcm.length;
      while(start<stop&&Math.abs(pcm.readInt16LE(start))<=300)start+=2;
      while(stop>start&&Math.abs(pcm.readInt16LE(stop-2))<=300)stop-=2;
      const onset=track?track.first:origin+start/32;
      const finish=track?track.last:origin+stop/32;
      if(start===stop||!(Math.abs(onset-edges[0].ms)<=500&&
         Math.abs(finish-edges[1].ms)<=500))return false;
    }
    if(rows.some(e=>e.role==='user'&&e.ms<=edges[1].ms))return false;
    if(rateAudio)continue;
    const texts=assistant.filter(e=>e.kind==='transcript');
    const raw=texts.map(e=>e.words).join(' ');
    if(!texts.length||texts.some(e=>!e.final||!Number.isFinite(e.ms)||e.ms<edges[0].ms)||
       !same(raw,words)||fixed&&(!fixed.reading(ref.step,raw,expected)||
         !fixed.fragments(ref.step,texts,expected)))return false;
  }
  return true;
}

// A driver has no server snapshot. Its own earlier question/answer is
// checked separately in completeTurn, including any overlap or refusal.
function callerPlayback(events,words,pcm,recap){
  if(!events.some(e=>e.kind==='recovery-mode')||events.length>=480)return false;
  const i=events.findLastIndex(e=>e.kind==='caller');
  if(i<0)return false;
  const turn=events.slice(i+1).filter(e=>e.role!=='user');
  return recordedTurn(turn,words,recap?recap.content:clarifyAsk,pcm,events[i].ms,recap||refs.CLARIFY_SMS);
}
// The synthetic caller never receives the server's selection or verdict.
// An independent reading selects a candidate from spoken words alone.
function fixedCaller(events,step,words,heard,pcm,frames){
  const fixed=require('./firstryFixed22');
  const expected=fixed.independent(step,heard);
  const ref=fixed.reference(step,expected);
  if(!ref||!fixed.reading(step,words,expected)||events.length>=480||
     !events.some(e=>e.kind==='recovery-mode'))return;
  const i=events.findLastIndex(e=>e.kind==='caller');
  if(i<0)return;
  const rows=events.slice(i+1);
  const first=rows.find(e=>e.kind==='speech'&&e.role==='assistant');
  if(!first||rows.some(e=>e.role==='user'&&(e.disputed||e.ms>=first.ms)))return;
  const turn=rows.filter(e=>e.role!=='user');
  if(recordedTurn(turn,words,expected,pcm,events[i].ms,{...ref,frames}))return expected;
}
module.exports={matchesAudio,recapReference,corroborates,callerPlayback,fixedCaller};
