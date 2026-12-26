'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {matchesWave}=require('./firstryWave22');
const pcm=file=>readFileSync(require.resolve('./firstryAudio22/'+file+'.wav')).subarray(44);
const quote=pcm('free-quote-name');

// Render synthetic PCM only from the checked-in WAV. Scatter each sample
// through a quantized 41-tap, 7.6 kHz low-pass filter with a fixed delay.
function render(phase,lead){
  const out=new Float64Array(quote.length/2);
  for(let k=-20;k<=20;k++){
    const x=k+phase;
    if(Math.abs(x)>=20)continue;
    const angle=Math.PI*x/20;
    const w=.42+.5*Math.cos(angle)+.08*Math.cos(2*angle);
    const coeff=w*(x?Math.sin(2*Math.PI*7600*x/16000)/(Math.PI*x):.95);
    const tap=Math.round(65536*coeff)/65536;
    for(let i=20;i<out.length-20;i++)out[i+k]+=tap*quote.readInt16LE(2*i);
  }
  const data=Buffer.alloc(2*lead+quote.length+32000);
  for(let i=0;i<out.length;i++)data.writeInt16LE(Math.round(out[i]),2*(lead+i));
  return data;
}

for(const [phase,lead] of [[0,15470],[1/3,17127],[-1/3,17127]]){
  test('free-quote recording with a fixed filter phase of '+phase,()=>{
    const track=render(phase,lead);
    for(const prefix of [0,1,159,320]){
      assert(matchesWave(quote,Buffer.concat([Buffer.alloc(prefix*2),track])));
    }
    // One changed 20 ms frame in a sibilant, a whole missing word or a
    // substitution must fail even when the rest is a close match.
    for(const [ms,duration] of [[1910,20],[2450,20],[900,300],[3150,320]]){
      const start=2*lead+32*ms,end=start+32*duration;
      const muted=Buffer.from(track);muted.fill(0,start,end);
      assert(!matchesWave(quote,muted));
      const changed=Buffer.from(track);
      quote.copy(changed,start,32*470,32*(470+duration));
      assert(!matchesWave(quote,changed));
    }
    const extra=pcm('offer');
    assert(!matchesWave(quote,Buffer.concat([extra,track])));
    assert(!matchesWave(quote,Buffer.concat([track,extra])));
    assert(!matchesWave(quote,track.subarray(0,2*lead+3500*32)));
    assert(!matchesWave(pcm('rates'),track));
  });
}

test('a quote cannot switch filter phases halfway through',()=>{
  const a=render(0,15470),b=render(1/3,15470);
  const split=15470*2+1920*32;
  assert(!matchesWave(quote,Buffer.concat([a.subarray(0,split),b.subarray(split)])));
});
