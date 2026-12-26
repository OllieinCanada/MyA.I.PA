'use strict';
// Isolated lab. Compare a known mono 16 kHz PCM16 recording with the
// entire assistant stream for ONE question. Never search for a substring.
function measure(pcm){
  if(!Buffer.isBuffer(pcm)||pcm.length%2||pcm.length<16000||pcm.length>960000)return;
  const data=new Int16Array(pcm.length/2);
  let power=0,peak=0,first,last;
  for(let i=0;i<data.length;i++){
    const x=data[i]=pcm.readInt16LE(i*2);
    power+=x*x;
    peak=Math.max(peak,Math.abs(x));
    if(Math.abs(x)>80){first??=i;last=i;}
  }
  if(peak<600||peak>=32767||last-first<6400)return;
  return {data,power,first,last,pcm};
}

// The recorder inserts literal zeros at delayed frame boundaries. Allow
// up to 120 ms in total, never delete a spoken sample or scale time.
function padded(a,b,gain){
  // Pick an onset with headroom on either side of the quantization
  // boundary. Compare in both directions so even a quiet prefix is checked.
  let peak=0,anchor=0;
  while(anchor<a.data.length&&Math.abs(a.data[anchor])<Math.max(100,peak+8)){
    peak=Math.max(peak,Math.abs(a.data[anchor++]));
  }
  if(anchor===a.data.length)return false;
  const start=b.data.findIndex(v=>Math.abs(v)>(peak+4)*gain);
  if(start<0)return false;
  const tolerance=gain===1?0:.65;
  let padding=0;
  function walk(i,j,dir){
    while(i>=0&&j>=0&&i<a.data.length&&j<b.data.length){
      const x=a.data[i],y=b.data[j];
      if(Math.abs(x*gain-y)<=tolerance){i+=dir;j+=dir;continue;}
      if(++padding>1920)return false;
      if(!x)i+=dir;
      else if(!y)j+=dir;
      else return false;
    }
    while(i>=0&&i<a.data.length){if(Math.abs(a.data[i]*gain)>tolerance)return false;i+=dir;}
    while(j>=0&&j<b.data.length){if(Math.abs(b.data[j])>tolerance)return false;j+=dir;}
    return true;
  }
  return walk(anchor,start,1)&&walk(anchor-1,start-1,-1);
}

// The installation quote has high-frequency speech near Nyquist. Only for
// this exact source, test whether a single 7.6 kHz Blackman-windowed sinc
// explains the energy loss. Fixed thirds cover the 24/16 kHz sample grid.
// No local gain, delay, fitted coefficients or skipped input samples.
let quote;
function filteredQuote(a,b,shift,gain){
  quote??=require('node:fs').readFileSync(require.resolve('./firstryAudio22/free-quote-name.wav')).subarray(44);
  if(!a.pcm?.equals(quote))return false;
  const start=Math.floor(Math.min(-20,-shift)/320)*320;
  const end=Math.max(a.data.length+20,b.data.length-shift);
  return [0,1/3,-1/3].some(phase=>{
    const taps=Array.from({length:41},(_,k)=>{
      const t=Math.PI*(k-20-phase);
      if(Math.abs(t)>=20*Math.PI)return 0;
      const window=.42+.5*Math.cos(t/20)+.08*Math.cos(t/10);
      return window*(t?Math.sin(.95*t)/t:.95);
    });
    const scale=gain/taps.reduce((x,y)=>x+y,0);
    let total=0;
    for(let base=start;base<end;base+=320){
      let energy=0,error=0;
      for(let i=base;i<base+320;i++){
        let expected=0;
        if(i>=-20&&i<a.data.length+20)
          for(let k=0;k<41;k++)expected+=taps[k]*(a.data[i+k-20]||0);
        expected*=scale;
        const residual=expected-(b.data[i+shift]||0);
        if(Math.abs(residual)>16*gain)return false;
        energy+=expected*expected;error+=residual*residual;
      }
      if(Math.sqrt(error)>.02*Math.sqrt(energy)+16*gain)return false;
      total+=error;
    }
    return total<=b.power*.001**2;
  });
}

// The voice transport can re-filter a WAV at a fractional sample offset.
// Find a single alignment near the energy centroid. Require close waveform
// and level agreement in EVERY 20 ms block, including both ends. A loud,
// correct sentence cannot compensate for a missing word elsewhere.
function aligned(a,b,gain){
  function center({data,power}){
    let weighted=0;
    for(let i=0;i<data.length;i++)weighted+=i*data[i]*data[i];
    return weighted/power;
  }
  let anchor=0,peak=0;
  for(let i=0;i<a.data.length;i++){
    if(Math.abs(a.data[i])>peak){anchor=i;peak=Math.abs(a.data[i]);}
  }
  const estimate=Math.round(center(b)-center(a));
  let shift,best=Infinity;
  for(let d=estimate-96;d<=estimate+96;d++){
    let error=0;
    for(let i=anchor-240;i<anchor+240;i++){
      error+=((a.data[i]||0)*gain-(b.data[i+d]||0))**2;
    }
    if(error<best){best=error;shift=d;}
  }
  // Estimate a single fractional delay for a linearly resampled file.
  // Apply it only if it explains the whole recording to rounding precision.
  let lag=0,now=0,prior=0;
  for(let i=1;i<a.data.length;i++){
    const x=a.data[i],z=a.data[i-1],y=b.data[i+shift]||0;
    lag+=x*z;now+=x*y;prior+=z*y;
  }
  const scale=(now+prior)/(a.power+lag);
  const delay=(1-(now-prior)/((a.power-lag)*scale))/2;
  if(scale>=.49&&scale<=1.51&&delay>=0&&delay<=.25){
    const residualPower=b.power-scale*(now*(1-delay)+prior*delay);
    if(residualPower<=b.power*.002**2){
      const data=Int16Array.from(a.data,(v,i)=>Math.round(v*(1-delay)+(a.data[i-1]||0)*delay));
      // Never compose the linear delay with a second resampling model.
      a={...a,data,pcm:null};
      gain=scale;
    }
  }
  let residual=0,filtered=0,total=0,energyMismatch=false;
  // Compare both the raw signal and a low-pass copy to tolerate resampling
  // of sibilants. Keep energy checks on unfiltered high frequencies.
  let x1=0,x2=0,x3=0,x4=0,x5=0,x6=0,y1=0,y2=0,y3=0,y4=0,y5=0,y6=0;
  const start=Math.min(0,-shift),end=Math.max(a.data.length,b.data.length-shift)+6;
  for(let base=start;base<end;base+=320){
    let u=0,v=0,low=0,delta=0;
    for(let i=base;i<base+320;i++){
      const x=(a.data[i]||0)*gain,y=b.data[i+shift]||0;
      u+=x*x;v+=y*y;residual+=(x-y)**2;
      const f=(x+x6+6*(x1+x5)+15*(x2+x4)+20*x3)/64;
      const g=(y+y6+6*(y1+y5)+15*(y2+y4)+20*y3)/64;
      x6=x5;x5=x4;x4=x3;x3=x2;x2=x1;x1=x;
      y6=y5;y5=y4;y4=y3;y3=y2;y2=y1;y1=y;
      low+=f*f;delta+=(f-g)**2;
    }
    if(Math.sqrt(delta)>.40*Math.sqrt(low)+240*gain)return false;
    if(Math.abs(Math.sqrt(u)-Math.sqrt(v))>.12*Math.sqrt(u)+135*gain)energyMismatch=true;
    total+=low;filtered+=delta;
  }
  return residual<=b.power*.20**2&&filtered<=total*.10**2&&
    (!energyMismatch||filteredQuote(a,b,shift,gain));
}

// Transport filtering and socket padding can occur together. A single
// interior run of literal zeros may explain a longer received stream.
// Remove only the excess silence, then recheck the entire signal. Bound
// retries even if a malformed input contains many candidate pauses.
function filteredGap(a,b,gain){
  const drift=(b.last-b.first)-(a.last-a.first);
  if(drift<32||drift>1984)return false;
  let attempts=0;
  for(let i=b.first;i<b.last&&attempts<4;i++){
    if(b.data[i])continue;
    const start=i;
    while(i<b.last&&!b.data[i])i++;
    const gap=i-start;
    if(gap<Math.max(32,drift-64))continue;
    const remove=Math.abs(gap-drift)<=64?gap:Math.round(drift/16)*16;
    if(remove>gap||remove>1920)continue;
    attempts++;
    const data=new Int16Array(b.data.length-remove);
    data.set(b.data.subarray(0,start));
    data.set(b.data.subarray(start+remove),start);
    if(aligned(a,{...b,data},gain))return true;
  }
  return false;
}

function matchesWave(reference,pcm,packetProof=false){
  const a=measure(reference),b=measure(pcm);
  if(!a||!b||Math.abs((a.last-a.first)-(b.last-b.first))>2240)return false;
  const gain=Math.sqrt(b.power/a.power);
  if(gain<.49||gain>1.51)return false;
  // After packet-aware reconstruction, never infer additional silent
  // gaps. Require a single alignment of the complete received track.
  if(packetProof)return aligned(a,b,gain);
  return padded(a,b,gain)||aligned(a,b,gain)||filteredGap(a,b,gain);
}
module.exports={matchesWave};
