'use strict';
// The issued turn and its audio establish what was played. A transcript
// can veto a conflicting detail, but is not a second copy of the script.
const {norm}=require('./copyPolicy');
const {names}=require('./firstryNiagara22');
const streets={st:'street',ave:'avenue',rd:'road',ln:'lane',dr:'drive',blvd:'boulevard',ct:'court',cres:'crescent'};
const digits='zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
const towns=names.map(normalize).sort((a,b)=>b.length-a.length);
const address=/\b(\d+(?: \d+)*[a-z]?) ([a-z]+(?: [a-z]+){0,7}? (?:street|avenue|road|lane|drive|boulevard|court|way|crescent|ridge|rdg))\b/g;
function normalize(text){
  return norm(text).replace(/\bcall back\b/g,'callback').replace(/\b([ap]) m\b/g,'$1m')
    .replace(/\b(\d+)(am|pm)\b/g,'$1 $2').replace(/\b0?([1-9]|1[012]) 00 (am|pm)\b/g,'$1 $2')
    .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,w=>digits.indexOf(w))
    .replace(/\b(\d+) in the (morning|evening)\b/g,(_,n,t)=>n+(t==='morning'?' am':' pm'))
    .replace(/\b(?:st|ave|rd|ln|dr|blvd|ct|cres)\b/g,w=>streets[w])
    .replace(/\b(?:fix|fixing|repairs|repaired|repairing)\b/g,'repair')
    .replace(/\b(?:install|installing|installed)\b/g,'installation');
}
function facts(text){
  const addresses=[];
  const words=normalize(text).replace(address,(_,digits,street)=>{
    addresses.push(digits.replace(/ /g,'')+' '+street);
    return ' ';
  }).replace(/\s+/g,' ').trim();
  const town=towns.find(t=>(' '+words+' ').includes(' '+t+' '));
  return {addresses,town,words};
}
const framing=/\b(?:so|okay|ok|great|alright|lets|let|me|just|to|confirm|confirming|recap|heres|here|are|details|what|ive|i|we|have|got|you|youre|your|youve|would|like|want|need|a|an|the|for|at|in|on|and|with|address|town|preferred|prefer|start|starting|requested|request|callback|time|is|does|that|this|all|sounds?|looks?|correct|right|please)\b/g;
const tokens=s=>s.replace(framing,' ').split(/\s+/).filter(Boolean);
function conflicts(issued,heard){
  if(!heard)return false;
  if(typeof heard!=='string'||heard.length>1200||/\d\s*[-/]\s*\d/.test(heard))return true;
  const expected=facts(issued),actual=facts(heard);
  if(actual.addresses.some(a=>!expected.addresses.includes(a))||
     actual.town&&actual.town!==expected.town)return true;
  // Preserve which time belongs to which request even if both times
  // appear in the recap. An absent label doesn't supply a new fact.
  const slots=line=>line.split(/\b(?:requested )?callback\b/);
  const want=slots(expected.words),got=slots(actual.words);
  return got.some((part,i)=>{
    const reference=got.length===2&&want.length===2?want[i]:expected.words;
    const allowed=new Set(tokens(reference));
    return tokens(part).some(word=>!allowed.has(word));
  });
}

// Keep only the field label. Never replace a caller's answer with the
// assistant transcript, which can itself have transposed or omitted digits.
function mismatches(issued,heard){
  const expected=facts(issued),actual=facts(heard),fields=[];
  const number=/\b(?:at|address) (\d+(?: \d+)*)\b/.exec(normalize(heard));
  if(actual.addresses.some(a=>!expected.addresses.includes(a))||
     number&&expected.addresses.length&&number[1].replace(/ /g,'')!==expected.addresses[0].split(' ')[0])
    fields.push('address');
  const unknownTown=expected.town&&!actual.town&&/\b(?:at|in|town) [a-z]+ville\b/.test(actual.words);
  if(unknownTown||actual.town&&actual.town!==expected.town)fields.push('town');
  // Compare each labeled preference independently, including swapped times.
  // Missing words alone cannot introduce a contradictory fact.
  function slots({words,town}){
    const [head,callbackTime='']=words.split(/\b(?:requested )?callback\b/);
    const [job,workTime='']=head.split(/\bpreferred start\b/);
    const subject=job.split(/\b(?:at|address|in|town) /)[0];
    return {job:town?subject.replace(town,' '):subject,workTime,callbackTime};
  }
  const want=slots(expected),got=slots(actual);
  for(const key of ['workTime','callbackTime','job']){
    const known=new Set(tokens(want[key]));
    if(tokens(got[key]).some(word=>!known.has(word)&&word!=='not'))fields.push(key);
  }
  return fields.length?fields:['recap'];
}
function readback(s,p,events,diagnosis){
  if(!s.prompt||p.id!==s.prompt.id||s.voiced<=0||events.some(e=>e.kind==='closed'))return false;
  const disputed=new Set();
  for(const src of ['server','socket']){
    const rows=events.filter(e=>e.src===src&&e.role==='assistant');
    const start=rows.find(e=>e.kind==='speech');
    const transcripts=rows.filter(e=>e.kind==='transcript');
    if(!start||start.ms<(s.prompt.orderedAt??0)||s.voiced<=start.ms||
       transcripts.some(e=>!e.final||e.ms<start.ms))return false;
    if(!transcripts.some(e=>e.words?.trim())){
      // A missing recognizer feed is tolerable only with current-turn audio.
      if(!Buffer.isBuffer(s.audio)||!Number.isSafeInteger(s.prompt.offset)||
         s.prompt.offset<0||!(s.end>s.prompt.offset&&s.end<=s.audio.length))return false;
      let voiced=false;
      for(let i=s.prompt.offset;i+1<s.end;i+=2){
        if(Math.abs(s.audio.readInt16LE(i))>300){voiced=true;break;}
      }
      if(!voiced)return false;
    }
    // A feed may split a house number across fragments. Join each
    // version independently, never splice the two channels together.
    for(const key of ['words','original','consumed']){
      if(key!=='words'&&!transcripts.some(e=>e[key]!=null))continue;
      const heard=transcripts.map(e=>e[key]??e.words).join(' ');
      if(conflicts(p.text,heard)){
        if(!diagnosis)return false;
        for(const field of mismatches(p.text,heard))disputed.add(field);
      }
    }
  }
  if(disputed.size){
    diagnosis.recapFields=[...disputed];
    diagnosis.recapMismatch=disputed.has('address')?'address':diagnosis.recapFields[0];
    return false;
  }
  return true;
}
module.exports={conflicts,readback};
