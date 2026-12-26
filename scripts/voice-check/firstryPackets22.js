'use strict';
// 16 kHz mono PCM16. The wall-clock recording includes zero fill when
// a packet arrives late. A burst can also push its byte cursor ahead of
// local speech events. Keep the original recording and both clocks.
const bytesPerMs=32;
const maxPackets=3000;

function capture(prompt,offset,elapsed,length){
  const frames=prompt?.frames;
  if(!frames||frames.length>maxPackets)return;
  frames.push([offset,elapsed,length,frames.length]); // one extra entry invalidates overflow
}

// The same raw bytes are checked separately by the driver and server.
// Only a gap BETWEEN recorded packets may be removed from the proof copy.
// Never infer gaps from near-silence, transcript content or a reference.
function playback(pcm,origin,frames){
  if(!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2||pcm.length>30000*bytesPerMs||
     !Array.isArray(frames)||!frames.length||frames.length>maxPackets||
     !Number.isFinite(origin)||origin<0||!Number.isSafeInteger(origin*bytesPerMs))return;
  let end=origin*bytesPerMs,prior=-1,first,last,firstPacket,lastPacket;
  for(let i=0;i<frames.length;i++){
    const f=frames[i];
    if(!Array.isArray(f)||f.length!==4||f[3]!==i||!f.every(Number.isSafeInteger))return;
    const [offset,ms,len]=f;
    if(offset%2||len%2||len<=0||ms<0||ms<prior||offset<end||offset<ms*bytesPerMs||
       (i>0&&offset!==Math.max(end,ms*bytesPerMs))||
       offset+len>origin*bytesPerMs+pcm.length)return;
    const start=offset-origin*bytesPerMs;
    for(let j=end-origin*bytesPerMs;j<start;j+=2)if(pcm.readInt16LE(j)!==0)return;
    for(let j=0;j<len;j+=2){
      const v=pcm.readInt16LE(start+j);
      if(v){firstPacket??=i;lastPacket=i;}
      if(Math.abs(v)>300){
        first??=ms+j/bytesPerMs;
        last=ms+(j+2)/bytesPerMs;
      }
    }
    prior=ms;end=offset+len;
  }
  if(end!==origin*bytesPerMs+pcm.length||first==null||!(last>first))return;
  const chunks=[];
  let cursor=0,removed=0;
  for(let i=firstPacket+1;i<=lastPacket;i++){
    const [prev,,len]=frames[i-1];
    const gap=frames[i][0]-prev-len;
    if(!gap)continue;
    removed+=gap;
    if(removed>120*bytesPerMs)return;
    const p=prev+len-origin*bytesPerMs;
    chunks.push(pcm.subarray(cursor,p));
    cursor=p+gap;
  }
  if(removed)chunks.push(pcm.subarray(cursor));
  return {pcm:removed?Buffer.concat(chunks):pcm,first,last,paddingMs:removed/bytesPerMs};
}
module.exports={capture,playback};
