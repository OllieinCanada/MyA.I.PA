'use strict';
// Reviewed assistant-only recordings for the signed V2.2 WebSocket
// pilot. A tool, transcript or caller can never supply an asset or URL.
const {readFileSync}=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const {clarificationVariant}=require('./firstryPlayback');
const {matchesWave}=require('./firstryWave22');

// safety-general.wav is the complete second sentence of safety-ceiling-fan.wav,
// starting at sample 29440 (1.84 s) during the pause between sentences.
const single=require('./firstryText24.json');
const fan=require('./firstryFanRates24.json');
// V2.5 installation disclosure joins existing 16 kHz recordings in their
// silent pauses: free-quote-name [0,44800) and rates [156800,end).
const audio25=require('./firstryAudio25.json');
const catalog=[...require('./firstryAudio22/manifest.json'),single,fan,
  audio25.single,audio25.installation].map(({file,step,text,sha256})=>{
  if(!/^[a-z-]+\.wav$/.test(file))throw Error('prompt filename');
  const wav=readFileSync(require.resolve('./firstryAudio22/'+file));
  if(createHash('sha256').update(wav).digest('hex')!==sha256||
     wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,16)!=='WAVEfmt '||
     wav.readUInt32LE(16)!==16||wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||
     wav.readUInt32LE(24)!==16000||wav.readUInt16LE(34)!==16||
     wav.toString('ascii',36,40)!=='data'||wav.readUInt32LE(40)!==wav.length-44)
    throw Error('prompt recording mismatch');
  return {step,text,sha256,wav};
});

// A script is selected by the local router BEFORE transmission. Preserve
// its text separately from the wire representation throughout settlement.
function fixedLibrary(host,testText=false,fanRates=false,v25=false){
  if(!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host))throw Error('lab host');
  const paths=new Map(),prefix='/audio/'+randomUUID()+'/';
  for(const asset of catalog){
    if(asset.sha256===single.sha256&&(!testText||v25))continue;
    if(asset.sha256===audio25.single.sha256&&(!testText||!v25))continue;
    if(asset.text===fan.text&&(!fanRates||v25))continue;
    if(v25?asset.step==='NAME':asset.sha256===audio25.installation.sha256)continue;
    paths.set(prefix+asset.sha256.slice(0,24)+'.wav',{asset,gets:0});
  }
  return {
    serve(path,res,head){
      const entry=paths.get(path);
      if(!entry)return false;
      const {wav}=entry.asset;
      if(!head)entry.gets++;
      res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':wav.length,
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      res.end(head?undefined:wav);
      return true;
    },
    stats:()=>Array.from(paths.values(),({asset,gets})=>({digest:asset.sha256,gets})),
    issue(receipt){
      const m=receipt.message,step=receipt.result;
      if(!['SAFETY','RATES','OFFER','CLARIFY_SMS'].includes(step)&&
         !(step==='NAME'&&m?.content?.startsWith('We offer a free quote')))return;
      const entry=[...paths].find(([,r])=>r.asset.step===step&&r.asset.text===m?.content);
      if(!entry||m.type!=='request-complete'||m.role!=='assistant'||m.endCallAfterSpokenEnabled!==false)
        throw Error('unreviewed fixed prompt');
      const [path,{asset}]=entry;
      m.content=host+path;
      return Object.freeze({step,content:asset.text,digest:asset.sha256});
    }
  };
}

function formatted(line,step){
  if(typeof line!=='string'||(line.includes('$')&&(step!=='RATES'||/\$(?!(?:50|500)\b)/.test(line))))return '';
  // These two contractions occur only in the assistant's V2.5 offer.
  if(step==='OFFER')line=line.replace(/\bwe['’]re\b/gi,'we are').replace(/\bthey['’]ll\b/gi,'they will');
  if(line.length>500||/[^a-z0-9\s.,?!$]/i.test(line)||/[.,]\d/.test(line))return '';
  return line.toLowerCase().replace(/\$(?=\d)/g,'').replace(/[.,?!]/g,' ').trim().replace(/\s+/g,' ')
    .replace(/\bfive hundred\b/g,'500').replace(/\bfifty\b/g,'50')
    .replace(/\blabor\b/g,'labour').replace(/\bcost\b/g,'costs')
    .replace(/\b(500|50) dollars\b/g,'$1').replace(/\b2 text messages\b/g,'two text messages')
    .replace(/^may i send 1 test text message to this number$/,'may i send one test text message to this number');
}
// Two observed transcription faults occurred at a final-fragment boundary.
// Do not repair a caller answer, a voice input, or a standalone omission.
// recordedTurn also requires both channels to show the specific split.
function splitFault(step,line,full){
  if(step==='NAME'&&full.startsWith('we offer a free quote ')&&
     line===full.replace('we offer ','we offer offer '))return ['we offer','offer a free quote'];
  if(step==='RATES'&&full.includes(' we assess the work ')&&
     line===full.replace(' we assess the work ',' we the work '))return ['hour we','the work and confirm'];
}
function fragments(step,texts,expected){
  const parts=texts.map(x=>formatted(x.words,step));
  const fault=splitFault(step,formatted(texts.map(x=>x.words).join(' '),step),formatted(expected,step));
  if(!fault)return true;
  return parts.every(Boolean)&&parts.some((s,i)=>i>0&&(' '+parts[i-1]).endsWith(' '+fault[0])&&
    (s+' ').startsWith(fault[1]+' '));
}
// Only the secondary transcription of Jess may have a deletion. An explicit
// replacement number, added condition, different fixture or scope vetoes.
// The issued text and any independent generation input must be complete.
function reading(step,raw,expected){
  const line=formatted(raw,step),full=formatted(expected,step);
  if(!line||!full)return false;
  if(line===full||splitFault(step,line,full))return true;
  // Only the secondary transcript can shorten this noun. Require the
  // full installation recording and full independent reading as before.
  if(step==='NAME'&&full==='we offer a free quote for new installations may i have your name'&&
     line.replace(/\binstalls?\b|\binstallation\b/,'installations')===full)return true;
  if(step==='CLARIFY_SMS')return !!clarificationVariant(raw);
  if(step==='SAFETY'&&line===full.replace('electrical safety','electric safety'))return true;
  if(step==='RATES'&&line===full.replace(' 50 per hour ',' dollars per hour '))return true;
  const deletions=step==='SAFETY'?['is','safety']:step==='RATES'?['confirm','price','50']:[];
  return deletions.some(w=>line===full.replace(' '+w+' ',' '));
}
function lookup(step,text){
  return catalog.find(a=>a.step===step&&a.text===text);
}
function matches(step,text,pcm,digest,packetProof=false){
  const asset=catalog.find(a=>a.step===step&&a.text===text&&a.sha256===digest);
  return !!asset&&matchesWave(asset.wav.subarray(44),pcm,packetProof);
}
function independent(step,heard){
  const line=formatted(heard,step);
  if(!line)return;
  return catalog.find(a=>a.step===step&&formatted(a.text,step)===line)?.text;
}
function reference(step,text){
  const asset=lookup(step,text);
  if(asset)return {step,content:text,digest:asset.sha256};
}
function topic(fixture){
  if(/^(?:light|lights|lighting)$/.test(fixture))return 'lights';
  if(/^ceiling fans?$/.test(fixture))return 'ceiling fan';
  if(/^(?:circuit )?breakers?$/.test(fixture))return 'circuit breaker';
  return fixture;
}
module.exports={topic,fixedLibrary,reading,fragments,matches,independent,reference};
