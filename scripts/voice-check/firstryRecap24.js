'use strict';
// A signed lab operator can run a second, independent recognizer on the
// assistant track. No caller audio, model tool or webhook can set a reading.
const {createHash}=require('node:crypto');
const {canonical}=require('./firstryRecapAudio');
const clean=s=>canonical(s).replace(/\bsix\b/g,'6').replace(/\b6 in the evening\b/g,'6 pm');

function capture(s,p,events){
  if(p.step!=='RECAP'||p.id!==s.prompt.id||s.telemetry.parseErrors||
    events.some(e=>e.disputed||e.kind==='interrupt')||!Buffer.isBuffer(s.audio))return;
  const edges=src=>events.filter(e=>e.src===src&&e.kind==='speech'&&e.role==='assistant');
  const socket=edges('socket'),server=edges('server');
  if(![socket,server].every(a=>a.length===2&&a[0].status==='started'&&a[1].status==='stopped'&&
    a[0].ms<a[1].ms&&Math.abs(s.voiced-a[1].ms)<800)||
    !socket.every((e,i)=>Math.abs(server[i].ms-e.ms)<=500))return;
  const start=s.prompt.offset,end=(Math.max(socket[1].ms,s.voiced)+450)*32;
  if(!Number.isSafeInteger(start)||start<0||start>socket[0].ms*32||
     end>s.audio.length||end-start>640000||end-start<32000)return;
  const pcm=s.audio.subarray(start,end);
  if(!pcm.some(b=>b))return;
  const digest=createHash('sha256').update(JSON.stringify([s.id,p.id,start,end])).update(pcm).digest('hex');
  return {pcm,digest};
}

// Allow at most two single-word omissions at actual recognition boundaries.
// Never patch a substitution, guess a number or stitch together two retries.
function compatible(parts,expected){
  const full=clean(expected).split(' ');
  let pos=0,gaps=0;
  for(const [i,part] of parts.entries()){
    const fragment=clean(part);
    if(!fragment)return false;
    const tokens=fragment.split(' ');
    if(i&&tokens[0]!==full[pos]){
      if(++gaps>2)return false;
      pos++;
    }
    for(const token of tokens)if(token!==full[pos++])return false;
  }
  return pos===full.length;
}

function corroborated(s,p,events,reading){
  if(typeof reading?.text!=='string'||reading.text.length>500||!reading.digest||
    clean(reading.text)!==clean(p.text))return false;
  const clip=capture(s,p,events);
  if(!clip||clip.digest!==reading.digest)return false;
  const lines=['socket','server'].map(src=>{
    const rows=events.filter(e=>e.src===src&&e.role==='assistant');
    const start=rows.find(e=>e.kind==='speech');
    const finals=rows.filter(e=>e.kind==='transcript');
    if(finals.some(e=>!e.final||!(e.ms>=start.ms)))return;
    const parts=finals.map(e=>e.words);
    if(compatible(parts,p.text))return clean(parts.join(' '));
  });
  return !!lines[0]&&lines[0]===lines[1];
}
module.exports={clean,capture,compatible,corroborated};
