'use strict';
// Isolated V2.2 only. A disputed recap has to agree in every field outside
// the street. Never insert a suffix or replace the caller's stored words.
const {norm}=require('./copyPolicy');
const canonical=s=>norm(s).replace(/\bcall back\b/g,'callback').replace(/\b([ap]) m\b/g,'$1m')
  .replace(/\b(\d+)([ap]m)\b/g,'$1 $2').replace(/\btwelve\b/g,'12').replace(/\bst\b/g,'street');
function split(text){
  if(typeof text!=='string'||text.length>500)return;
  // Match the entire issued question, never a fragment or a new instruction.
  const m=canonical(text).match(/^(.+? at \d+[a-z]?) ([a-z]+(?: [a-z]+){0,4}) ((?:fort erie|port colborne) preferred start .+ requested callback .+ is that correct)$/);
  if(m)return {prefix:m[1],street:m[2],rest:m[3]};
}
// A missing street name can request another readback. It never matches
// an address, even when the house number and all other facts agree.
function missingName(words,expected){
  const a=split(words),b=split(expected);
  if(!a||!b||a.prefix!==b.prefix||a.rest!==b.rest)return false;
  return /^(street|road|lane|avenue|drive|boulevard)$/.test(a.street)&&
    b.street.endsWith(' '+a.street);
}
function disputedStreet(words,expected){
  const a=split(words),b=split(expected);
  if(!a||!b||a.prefix!==b.prefix||a.rest!==b.rest)return false;
  const parts=b.street.split(' '),other=a.street.split(' ');
  const type=parts.pop();
  if(!parts.length||!['street','road','avenue','drive','lane','boulevard'].includes(type))return false;
  // A missing type or one clipped/misheard name can request corroboration.
  // Changing the road type, number, town, day, time or job never can.
  if(parts.join(' ')===a.street)return true;
  if(other.pop()!==type||other.length!==parts.length)return false;
  const diff=other.filter((w,i)=>w!==parts[i]);
  if(diff.length!==1||/^(not|no|never|or|wrong|text|sms|price|unsafe)$/.test(diff[0]))return false;
  const i=other.findIndex((w,k)=>w!==parts[k]);
  return (diff[0].length>=3&&parts[i].startsWith(diff[0]))||
    (parts[i]==='maple'&&diff[0]==='may');
}
// Compare the local recognizer's whole reading against the issued sentence.
// A city or fixture homophone is normalized only when the first reading
// independently supplied it. Neither reading can invent the street.
function independentText(heard,words){
  let t=canonical(heard);
  if(/^ceiling fan /.test(canonical(words)))t=t.replace(/^sealing ?fan /,'ceiling fan ');
  if(/\bfort erie preferred start\b/.test(canonical(words)))t=t.replace(/\bfort (?:arie|airy) preferred start\b/,'fort erie preferred start');
  return t.replace(/ is that correct you$/,' is that correct');
}

// Compare reviewed *assistant* speech, never caller answers. Use 32 ms
// Hann windows every 15 ms at 16 kHz. Frequency bands follow the mel
// scale. Normalizing each utterance's log spectrum removes the gain.
const size=512,hop=240,bands=18;
const hann=Float64Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(size-1)));
const bins=Array.from({length:bands+1},(_,i)=>
  Math.round(size/16000*(780*(8500/780)**(i/bands)-700)));
const cos=hann.map((_,i)=>Math.cos(2*Math.PI*i/size));
const sin=hann.map((_,i)=>-Math.sin(2*Math.PI*i/size));
function spectrum(real,imag){
  // In-place radix-2 FFT. Keep the signed lab self-contained.
  for(let i=1,j=0;i<size;i++){
    let bit=size>>1;
    while(j&bit){j^=bit;bit>>=1;}
    j^=bit;
    if(i<j){const tmp=real[i];real[i]=real[j];real[j]=tmp;}
  }
  for(let width=2;width<=size;width*=2){
    for(let k=0;k<size;k+=width){
      for(let j=0;j<width/2;j++){
        const a=k+j,b=a+width/2,p=j*size/width;
        const re=real[b]*cos[p]-imag[b]*sin[p],im=real[b]*sin[p]+imag[b]*cos[p];
        real[b]=real[a]-re;imag[b]=imag[a]-im;
        real[a]+=re;imag[a]+=im;
      }
    }
  }
}
function profile(pcm){
  if(!Buffer.isBuffer(pcm)||pcm.length%2||pcm.length<16000||pcm.length>640000)return;
  let peak=0;
  for(let i=0;i<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
  if(peak<600)return;
  const floor=peak/100;
  let lo=0,hi=pcm.length;
  while(lo<hi&&Math.abs(pcm.readInt16LE(lo))<=floor)lo+=2;
  while(hi>lo&&Math.abs(pcm.readInt16LE(hi-2))<=floor)hi-=2;
  const samples=(hi-lo)/2;
  if(samples<8000)return;
  // Never let time alignment stretch a short pause over missing audio.
  // The reviewed socket recordings have up to 119 ms of digital padding.
  let silence=0;
  for(let i=lo;i<hi;i+=2){
    silence=pcm.readInt16LE(i)===0?silence+1:0;
    if(silence>=2560)return; // 160 ms at 16 kHz
  }
  const re=new Float64Array(size),im=new Float64Array(size),frames=[];
  let max=0;
  for(let pos=lo;pos+size*2<=hi;pos+=hop*2){
    for(let j=0;j<size;j++)re[j]=pcm.readInt16LE(pos+2*j)*hann[j];
    im.fill(0);
    spectrum(re,im);
    for(let k=0;k<bands;k++){
      let power=0;
      for(let i=bins[k];i<bins[k+1];i++)power+=re[i]**2+im[i]**2;
      const level=Math.sqrt(power/(bins[k+1]-bins[k]));
      max=Math.max(max,level);
      frames.push(level);
    }
  }
  if(!max)return;
  const levels=Buffer.from(frames.map(v=>Math.max(0,Math.round(255+85*Math.log10(v/max)))));
  return {samples,levels:levels.toString('base64')};
}

// Bounded dynamic time warping tolerates small differences in cadence.
// Check local error as well as the average so a long, correct ending
// cannot hide a changed word. Never allow free prefix or suffix matches.
function matches(ref,pcm){
  const candidate=profile(pcm);
  // Distinct reviewed deliveries may share the same issued sentence.
  // A new callback time always has its own reference.
  return !!candidate&&!!ref&&[ref,...(ref.variants||[])].some(r=>aligned(r,candidate));
}
function aligned(ref,candidate){
  if(!ref?.levels||Math.abs(candidate.samples/ref.samples-1)>.12)return false;
  const a=Buffer.from(ref.levels,'base64'),b=Buffer.from(candidate.levels,'base64');
  const n=a.length/bands,m=b.length/bands,span=60,stride=span*2+1;
  if(!Number.isInteger(n)||!n||n>1400)return false;
  const cost=new Float64Array(n*stride),from=new Int8Array(n*stride);
  const center=i=>Math.round(i*m/n);
  let prev=new Float64Array(m+1).fill(Infinity),next=new Float64Array(m+1);
  prev[0]=0;
  for(let i=1;i<=n;i++){
    next.fill(Infinity);
    const left=center(i)-span;
    for(let j=Math.max(1,left);j<=Math.min(m,left+2*span);j++){
      const index=(i-1)*stride+j-left;
      let sum=0;
      for(let k=0;k<bands;k++)sum+=(a[(i-1)*bands+k]-b[(j-1)*bands+k])**2;
      cost[index]=Math.sqrt(sum/bands)/255;
      const diagonal=prev[j-1],up=prev[j]+.02,back=next[j-1]+.02;
      const best=Math.min(diagonal,up,back);
      from[index]=best===diagonal?0:best===up?1:-1;
      next[j]=best+cost[index];
    }
    const tmp=prev;prev=next;next=tmp;
  }
  if(prev[m]/Math.max(n,m)>.09)return false;
  const path=[];
  let i=n,j=m;
  while(i&&j){
    const index=(i-1)*stride+j-center(i)+span;
    path.push(cost[index]);
    if(from[index]!==1)j--;
    if(from[index]!==-1)i--;
  }
  if(i||j)return false;
  for(const [width,limit] of [[15,.18],[30,.14]]){
    let total=0;
    for(let k=0;k<path.length;k++){
      total+=path[k]-(k>=width?path[k-width]:0);
      if(total>limit*width)return false;
    }
  }
  return true;
}
module.exports={missingName,canonical,disputedStreet,independentText,profile,matches};
