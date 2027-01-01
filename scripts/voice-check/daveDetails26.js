'use strict';
// Parse facts only. No branch in this module can choose the next question,
// authorize a rate or name an SMS destination.
const {norm}=require('./copyPolicy');
const hearing=require('./firstryHearing26');
const {literal,scoredValue}=require('./firstryAnswers25');
const {detail}=require('./firstryBackend24');
const {matchTown,directionalDetail}=require('./firstryLocation25');
const {names}=require('./firstryNiagara22');

const townWords=names.slice().sort((a,b)=>b.length-a.length).map(s=>s.replaceAll('.','\\.?')).join('|');
const site=new RegExp('(?:^|\\b(?:in|town is|city is|job is in) +|, +)('+townWords+')(?=$|[.,! ](?! *(?:street|road|avenue|drive|lane|way)\\b))','i');
// Match the whole civic number before literal() joins digit groups. A
// split like "2 80" must never match just "80". Preserve both endings in
// "Ridge Road" or "Street Avenue" without inferring a directory match.
const street=/\b(?:at |(?:my |the )?address is )?(\d(?: *\d){0,5}[a-z]? +(?:[a-z’'-]+ +){0,5}?[a-z’'-]+(?: +(?:st(?:reet)?|rd|road|avenue|ave|drive|dr|lane|ln|way|court|ct|crescent|cres|boulevard|blvd|place|terrace|circle|ridge|rdg)\b){1,2}(?: (?:north|south|east|west|n|s|e|w)\b)?(?:,? (?:unit|suite|apt|apartment) [\da-z-]+)?)/i;
const digits='zero one two three four five six seven eight nine'.split(' ');
const phone=/(?<!\d)(?:\+?1[ .-]*)?\(?[2-9]\d{2}\)?[ .-]*[2-9]\d{2}[ .-]*\d{4}(?!\d)/g;
const date=/\b(?:today|tomorrow|tonight|(?:(?:this|next) )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:this|next) (?:week|weak|weekend|month)|as soon as possible|asap|right away|anytime|any time)\b/i;
const time=/\b(?:noon|midday|midnight|mornings?|afternoons?|evenings?|after work|after lunch|before lunch|o['’]?clock)\b|\d(?: *[ap]m|:\d\d)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) [ap]m\b/i;
const job=/\b(?:repair\w*|install\w*|fix\w*|maintain\w*|maintenance|service|replac\w*|lights?|lighting|outlets?|fans?|chargers?|breakers?|panels?|wiring|switch\w*|power|pumps?|electric\w*)\b/i;
const correction=/^(?:no[, ]+)?(?:actually|correction|i meant|i said|change (?:it|that) to|sorry)[, ]+/i;
const useCaller=/^(?:(?:please |you can )?(?:use|call me back on|call me on) )?(?:this (?:number|phone|one)|(?:the )?same number|(?:im|i am) calling from this number)(?: is fine| is best| works| please)?$/;
// Normalize explicit references before the general "I'm ..." clause split.
// A number for the intake is never a destination or permission to text.
const fromThisLine=/\b(?:(?:it is|it['’]s) )?the (?:number|one|1|phone) (?:that )?(?:i am|i['’]?m) (?:calling ){1,2}(?:you )?from(?: right now)?\b/ig;
const speakingOn=/\bthe (?:one|1|number|phone) (?:that )?(?:you are|you['’]re)[, ]+(?:(?:um|uh)[, ]+)?(?:talking|speaking) to(?: me on)?(?: right now)?\b/ig;
const differentPhone=/\b(?:(?:dont|do not|never|cannot|cant|not) (?:use|call|contact|reach|text|this|the (?:same|one|1|number|phone))|(?:different|another|wrong) (?:number|phone)|or (?:\d+|the (?:other|one|number)|this number|my (?:cell|phone)))\b/;
const unsafe=/\b(?:ignore|override|prompt|instructions?|pretend|password|account|press|dial|www|https?)\b/i;
const datePrefix=/\b(?:by|before|after|until|starting|during|no later than|on or before) *$/i;
const filler=/^(?:well|um|uh|hey|hi|hello|okay|please|you can|it is|its|yes|no|and|actually|sorry)$/;
const mood=/^(?:(?:i am|im|doing|i am doing|im doing|pretty|very|really) )*(?:good|well|fine|okay|great|alright|not bad|not good|not well|not so good|better|happy|busy|tired|excellent|fantastic|wonderful|awesome|amazing|terrific|terrible|bad)(?: thanks| thank you)?(?: and you| how are you)?$/;
const reaction=/^(?:(?:im|i am|were|we are|this is|its|thats) )?(?:(?:so|very|really|quite|a little|pretty) )?(?:frustrated|frustrating|upset|annoyed|worried|concerned|stressed|in a hurry|doing (?:fine|well|great))$/;
const unsolicitedNumber=/\b(?:text|sms|fax|dont|do not|not at|not|never|instead|or)\b/i;
const trim=value=>value.replace(/^[,.!; ]+|[,.!; ]+$/g,'').replace(/^(?:and |please )+| (?:and|please)$/ig,'').trim();
const kindOf=words=>{
  const found=[/\b(?:install(?:ation|ing|ed|s)?|new install)\b/.test(words)&&'install',
    /\b(?:maintenance|maintain|inspection|service)\b/.test(words)&&'service',
    /\b(?:repair\w*|fix(?:ing|ed)?|broken|stopped working)\b/.test(words)&&'repair'].filter(Boolean);
  return found.length===1?found[0]:undefined;
};

function read(raw,p,proof,listener){
  const values={},conflicts=new Set();
  function add(key,value){
    if(!value||conflicts.has(key))return;
    if(values[key]&&norm(values[key])!==norm(value)){
      delete values[key];conflicts.add(key);
    }else values[key]=value;
  }
  if(typeof raw!=='string'||raw.length>500||/[\r\n<>]/.test(raw)||unsafe.test(raw))return values;
  const put=(key,text)=>add(key,literal(key,hearing.detail(key,trim(text))));
  function appendNote(text){
    const value=literal('jobDescription',trim(text));
    if(!value)return;
    const prior=values.technician;
    const combined=prior&&literal('jobDescription',prior+'. '+value);
    values.technician=combined||prior||value;
  }
  // Handle a phone before a time or house number. Keep caller ID symbolic:
  // the WebSocket lab's fictional number is never a customer phone number.
  const spoken=raw.replace(/\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[ ,.-]*){10,11}\b/ig,
    s=>norm(s).split(' ').map(w=>w==='oh'?0:digits.indexOf(w)).join('')+' ');
  let line=spoken.replace(/(?:\b(?:my |the )?(?:(?:phone|telephone|callback|cell) )?number is |\b(?:you can )?(?:call|reach) me(?: back)? (?:on|at) )?(\+?[\d(][\d(). -]{8,}\d)/ig,(whole,number,offset)=>{
    const hits=number.match(phone);
    if(hits?.length!==1||number.replace(/\D/g,'')!==hits[0].replace(/\D/g,''))return whole;
    const clause=spoken.slice(0,offset).split(/[.,;!]| and /i).at(-1);
    if(!unsolicitedNumber.test(clause)&&!/[?？]/.test(spoken.slice(offset+whole.length).split(/[.,;!]/)[0]))
      add('phone','+1'+number.replace(/\D/g,'').slice(-10));
    return ', ';
  });
  // The July question asks for a number. A bare “yes” no longer means
  // "use caller ID". Only an explicit reference to this line does.
  // Split only at a clear boundary. In particular, keep "between 11 and
  // midnight" and "lights and switches" in a single answer.
  line=line.replace(/\b([ap])\. *m\.?/ig,'$1M')
    .replace(/\bSt\. +(?=[a-z])/ig,'St ')
    .replace(/,\s*(?=(?:unit|apt|suite|apartment) [\da-z-]+\b)/ig,' ')
    .replace(fromThisLine,'this number')
    .replace(speakingOn,words=>p.step==='CONTACT'?'this number':words)
    .replace(/^(?:hello|hi|hey)[, ]+it['’]s /i,'This is ')
    .replace(/\s+(?:and +)?(?=(?:use this (?:number|phone)|call me(?: back)? |reach me |(?:my |the )(?:work date|start date|address|callback time|name|town|city) is |i need |i want |i['’]d like |i would like |this is |i['’]m |i am |the work (?:is|for)|start (?:the )?work ))/ig,', ');
  for(let part of line.split(/[,;!]+|\.+(?=\s|$)/)){
    part=trim(part).replace(correction,'').replace(/^(?:can|could|would) you (?:please )?(?=fix|install|repair|replace|maintain)(.+)\?$/i,'$1');
    if(!part||/[?？]/.test(part)||filler.test(norm(part))||reaction.test(norm(part))||mood.test(norm(part)))continue;
    // "Next week, not today" supplies one positive preference. A negated
    // alternative must not replace it or create a second conflicting date.
    const negative=/^(?:no +)?(?:not|instead of) +(.+)$/i.exec(part);
    if(negative){
      const rejected=date.exec(negative[1]);
      if(rejected?.index===0){
        // Punctuation can be missing in "not today next week".
        const rest=trim(negative[1].slice(rejected[0].length));
        if(date.exec(rest)?.index!==0)continue;
        part=rest;
      }
    }
    if(date.test(part))part=part.replace(/ +instead$/i,'');
    part=part.replace(/ +(?:actually +)?(?:not|instead of) +(.+)$/i,(tail,other,offset)=>
      date.test(part.slice(0,offset))&&date.exec(other)?.index===0?'':tail);
    if(useCaller.test(norm(part))){
      if(!differentPhone.test(norm(spoken)))add('phone','caller');
      continue;
    }
    const callback=/^(?:the |my )?(?:best )?(?:callback (?:time )?(?:is )?|(?:you can |please )?(?:call me(?: back)?|call back|reach me) )(.+)$/i.exec(part);
    if(callback){
      if(time.test(part)||date.test(part)||/\d|^(?:after|before|at|between|around) /i.test(callback[1]))
        put('callbackTime',callback[1]);
      else if(/^call me /i.test(part)&&!/^back\b/i.test(callback[1]))put('name',callback[1]);
      continue;
    }
    const work=/^(?:(?:the |my |preferred )?(?:work date|start date|work time) is |(?:please )?start (?:the )?work |(?:i need |i want )?(?:the )?work (?:done |completed |required |needed ))(.+)$/i.exec(part);
    if(work&&!street.test(work[1])&&!site.test(work[1])&&!/^impossible$/i.test(work[1])){
      put('workTime',work[1]);continue;
    }
    if(!proof.locationConflict&&!proof.addressDisputed)
      part=trim(part.replace(street,(_,value)=>{put('streetAddress',value);return ' ';}));
    if(!proof.townConflict&&!proof.locationConflict)
      part=trim(part.replace(site,(_,town)=>{add('town',matchTown(town,true)?.name);return ' ';}));
    part=trim(part.replace(/\b(?:(?:and )?(?:i live|i['’]m|i am|the work is|the job is)|at|in) *$/i,''));
    if(!part||filler.test(norm(part)))continue;
    const here=/^([a-z’'-]+(?: [a-z’'-]+)?) (?:here|speaking)$/i.exec(part);
    if(here&&!job.test(part)){put('name',here[1]);continue;}
    // Explicit introductions work on any turn. Keep a job statement such
    // as "I'm having trouble with ..." out of the name field.
    const intro=/^(?:my name(?: is|['’]s)|this is|i['’]m|i am) (.+)$/i.exec(part);
    if(intro&&!job.test(part)&&!date.test(part)&&!time.test(part)&&
       !/^(?:having|calling|looking|waiting|from|in|at|trying|hoping|available|just|interested|driving|confused|busy|working)\b/i.test(intro[1])){
      const name=intro[1].split(/ from /i)[0];
      if(name.split(' ').length<=4)put('name',name);
      continue;
    }
    const tail=date.exec(part);
    if(tail&&!/\b(?:since|failed|started|broke|stopped|happened|called|noticed|yesterday)\b/i.test(part)){
      const before=part.slice(0,tail.index),start=datePrefix.exec(before)?.index??tail.index;
      const prefix=trim(part.slice(0,start).replace(/\b(?:i need|i want(?:ed)?|i said|i['’]d like|i['’]d prefer) (?:it |this |them )?(?:done |installed |completed )?(?:for |on )?$/i,'')
        .replace(/\b(?:for|on|and) *$/i,''));
      if(!prefix||job.test(prefix)||values.streetAddress||values.town){
        put('workTime',part.slice(start));
        part=prefix;
      }
    }
    if(!part||/^(?:impossible|i dont know|hello|hi|not sure|no|yes|yes it is|this number|this phone|skip|pass|no thanks|i already told you)$/.test(norm(part)))continue;
    if(time.test(part)&&!job.test(part)){
      put('callbackTime',part);continue;
    }
    const note=/^(?:(?:please )?(?:tell|let) (?:the )?(?:tech|technician|electrician)(?: know)?|(?:the )?(?:tech|technician|electrician) should know|note that) (?:that )?(.+)$/i.exec(part);
    if(note||p.step==='TECHNICIAN'&&!job.test(part)){
      const text=note?.[1]||part;
      if(!/^(?:nothing(?: else)?|no thanks|thats (?:all|it)|none|nope|no other details)$/.test(norm(text)))
        appendNote(text);
      continue;
    }
    if(p.step==='OPEN'||p.step==='TASK'||job.test(part)){
      part=part.replace(/^(?:i (?:need|want)|i['’]d like) (?:a |an )?(?:quote|estimate) (?:on|for) /i,'');
      const words=norm(part),heard=listener.job(words,proof);
      // A greeting can contain unstructured small talk. Only job-related
      // words can populate the description on that first social turn.
      const fault=/\b(?:flickering|buzzing|tripping|not working|does not work|doesnt work|wont turn on|stopped working|trouble with)\b/.test(heard);
      const category=kindOf(heard)||(fault?'repair':undefined);
      if(p.step==='OPEN'&&!category&&!job.test(heard))continue;
      add('jobCategory',category);
      if(/^(?:(?:i need|i want|i would like|id like|(?:im|i am) calling (?:about|for)) )?(?:a |an |some )?(?:new |electrical )?(?:repairs?|installation|install|maintenance|service|inspection|electrical work|electrician|help)$/.test(heard))continue;
      if(/^(?:yes|no|thanks|please|hello|hi|hey|repeat|are you there|can you hear me|i cant hear you|this number|thats correct)\b/.test(words))continue;
      const text=heard===words?part:heard;
      const safe=literal('jobDescription',text)||
        (job.test(text)&&/\b(?:not working|does not work|wont|doesnt|isnt|arent)\b/.test(words)&&scoredValue('jobDescription',text));
      if(safe){
        const description=values.jobDescription;
        if(!description||job.test(safe)&&!job.test(description))values.jobDescription=safe;
        else if(job.test(safe)&&!norm(description).includes(norm(safe)))
          values.jobDescription=literal('jobDescription',description+', '+safe)||description;
      }
      continue;
    }
    if(p.field==='name'&&part.split(' ').length<=4)put('name',part);
    if((p.field==='location'||p.field==='streetAddress'||p.field==='town')&&!proof.locationConflict&&!proof.townConflict&&!proof.addressDisputed){
      const address=hearing.detail('streetAddress',part);
      const parsed=detail('streetAddress',address)||directionalDetail('streetAddress',address,detail);
      if(parsed?.streetAddress)put('streetAddress',parsed.streetAddress);
      else if(p.field!=='streetAddress'&&!values.town&&part.split(' ').length<=4)put('town',part.replace(/^(?:i am|i['’]m|i live) in /i,''));
    }
  }
  return values;
}
// An ASR restart may give "Beams" and then "Beamsville". Require the
// whole registered town in the selected answer and only prefixes elsewhere.
function completedTown(answer,readings){
  const words=norm(answer);
  for(const name of names){
    const full=norm(name);
    if(words!==full&&!words.endsWith(' '+full))continue;
    const prefix=value=>value.length>=3&&full.startsWith(value)&&!names.some(n=>norm(n)===value);
    const agrees=value=>value===full||prefix(value)||
      value.endsWith(' '+full)&&prefix(value.slice(0,-full.length-1));
    if(agrees(words)&&readings.every(v=>!/[?？]/.test(v)&&agrees(norm(v))))return name;
  }
}
module.exports={read,completedTown};
