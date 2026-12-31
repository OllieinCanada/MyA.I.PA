'use strict';
// Only the registered lab opts in. Vapi sets Nova's vocabulary once at
// connection time. Select the narrower grammar locally BEFORE each question.
const {norm}=require('./copyPolicy');
const {distance}=require('./location');
const {uncertain}=require('./firstryReplies25');
const {knownEquipment}=require('./firstryUnderstanding23');
const categories=['maintenance','installation','repair'];
const devices=[
  'ceiling fan','attic fan','exhaust fan','bathroom fan','wall fan','ventilation fan',
  'light fixture','light switch','circuit breaker','pool pump','sump pump','heat pump',
  'electrical panel','solar panel','water heater','smoke detector','surge protector',
  'baseboard heater','dryer plug','EV charger','garage door opener'
];
const endings=['road','lane','way','street','court','avenue','drive','boulevard'];
const timing=['next week','this week','tomorrow','morning','afternoon','evening','noon'];
function transcriber(base){
  if(base.provider!=='deepgram'||base.model!=='nova-3')throw Error('unexpected lab transcriber');
  // No caller data, price, yes/no, opt-in or pronunciation guesses in the bias list.
  const terms=[...base.keyterm,...categories,...devices,...endings,...timing];
  return {...base,keyterm:[...new Map(terms.map(v=>[norm(v),v])).values()]};
}

// Small stress-free US English pronunciation vocabulary. Near sounds are
// admitted only in a closed choice or with an independent equipment noun.
// Unknown words, legitimate alternatives and ties stay literal.
const phones=new Map(Object.entries({
  installation:'IH N S T AX L EY SH AX N',insulation:'IH N S AX L EY SH AX N',
  maintenance:'M EY N T AX N AX N S',maintainance:'M EY N T EY N AX N S',
  repair:'R IH P EH R',inspection:'IH N S P EH K SH AX N',isolation:'AY S AX L EY SH AX N',
  ceiling:'S IY L IH NG',sealing:'S IY L IH NG',feeling:'F IY L IH NG',
  attic:'AE T IH K',exhaust:'IH G Z AO S T',bathroom:'B AE TH R UW M',
  wall:'W AO L',ventilation:'V EH N T AX L EY SH AX N',
  light:'L AY T',lite:'L AY T',circuit:'S ER K AX T',circus:'S ER K AX S',
  breaker:'B R EY K ER',braker:'B R EY K ER',
  pool:'P UW L',pull:'P UH L',heat:'HH IY T',sump:'S AH M P',
  road:'R OW D',rode:'R OW D',lane:'L EY N',lain:'L EY N',way:'W EY',weigh:'W EY',
  week:'W IY K',weak:'W IY K',two:'T UW',too:'T UW',four:'F AO R',for:'F AO R',
  eight:'EY T',ate:'EY T'
}).map(([word,line])=>[word,line.split(' ')]));
function nearest(word,choices,limit){
  const heard=phones.get(word);
  if(!heard||choices.includes(word))return word;
  const candidates=choices.filter(c=>phones.has(c)&&distance(heard,phones.get(c))<=limit);
  return candidates.length===1?candidates[0]:word;
}

const phrases=devices.map(norm).filter(knownEquipment).map(d=>d.split(' ')).filter(d=>d.length===2);
function equipment(text){
  const words=text.split(' '),hits=[];
  for(let i=1;i<words.length;i++){
    const a=words[i-1],b=words[i].replace(/s$/,'');
    // Keep one word exact. Never turn two guesses into a product.
    const left=nearest(a,phrases.filter(p=>p[1]===b).map(p=>p[0]),1);
    const right=nearest(b,phrases.filter(p=>p[0]===a).map(p=>p[1]),0);
    if(a!==left||b!==right)hits.push([i,left,right+words[i].slice(b.length)]);
  }
  if(hits.length!==1)return text;
  const [i,left,right]=hits[0];
  words.splice(i-1,2,left,right);
  return words.join(' ');
}
function jobScope(p){
  if(p.step==='OPEN')return p.equipmentPrompt?'equipment':'opening';
  if(p.step==='TASK')return p.equipment?'equipment':'category';
}
function category(text){
  // A statement about insulation as a material is not a menu choice.
  const one=/^(?:an? )?([a-z]+)(?: please)?$/.exec(text);
  if(!one)return text;
  const choice=nearest(one[1],categories,1);
  return choice===one[1]?text:choice;
}
const jobTerms=[...categories,...devices.map(norm)];
const exactTerms=text=>jobTerms.filter(term=>(' '+text+' ').includes(' '+term+' ')||
  (' '+text+' ').includes(' '+term+'s '));
// Only a type question supplies the missing noun. Match the whole answer
// against catalog equipment, so a stray modifier cannot create a new job.
function typeWords(text){
  return text.replace(/^(?:actually |its |theyre |they are )?(?:the )?/,'')
    .replace(/ (?:please|thanks|thank you)$/,'')
    .replace(/^ones? (?:that (?:go|goes) )?(?:on|in) the /,'')
    .replace(/^([a-z]+|[1-9]\d?) of the /,'$1 ')
    .replace(/ (?:ones?|type|kind)$/,'');
}
function refinement(text,noun){
  const reply=typeWords(text);
  const match=/^(?:([a-z]+|[1-9]\d?) )?([a-z]+)$/.exec(reply);
  if(!match)return text;
  const candidate=equipment(match[2]+' '+noun);
  if(!knownEquipment(candidate))return text;
  if(!match[1])return candidate;
  const phrase=match[1]+' '+candidate;
  return quantity(phrase,candidate)?phrase:text;
}

// A short reply and its expanded wording can identify the same item.
// Require exact catalog words on both feeds. No sound-alike or vote here.
function sameEquipment(noun,readings){
  const labels=new Set();
  for(const line of readings){
    if(line.length>90||uncertain(line))return false;
    const text=norm(line).replace(/\b[1-9]\d?\b/g,digits=>spellCount(Number(digits)));
    if(!noun){
      labels.add(text);
      continue;
    }
    const words=typeWords(text);
    const label=words.endsWith(' '+noun)?words:words+' '+noun;
    if(!knownEquipment(label))return false;
    labels.add(label);
  }
  return labels.size===1;
}

// Counts belong to a particular device, never to the address, time, or
// rate. Do not convert a homophone ("to fans"), range or conflicting count.
const units='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
function spellCount(n){
  if(n<20)return units[n];
  return tens[Math.floor(n/10)-2]+(n%10?' '+units[n%10]:'');
}
// A fault describes the equipment. Never strip a refusal of work, rates,
// or consent. This check only decides whether to keep a count or ask a type.
function clearItem(line){
  if(/[?？]/.test(line))return false;
  const item=norm(line).replace(/\b(?:do not|does not|dont|doesnt|is not|are not|isnt|arent|wont|not) (?:work(?:ing)?|spin(?:ning)?|turn(?:ing)? on)$/,'');
  return !uncertain(item)&&!/\b(?:refuse|decline|withdraw|disagree|unsubscribe)\b/.test(item);
}
function quantity(text,label){
  if(!knownEquipment(label)||text.length>240||!clearItem(text))return;
  const parts=(' '+text+' ').split(' '+label+' ');
  if(parts.length!==2)return;
  const words=parts[0].trim().replace(/ (?:new|broken|faulty)$/,'').split(' ');
  const last=words.pop();
  let count=units.indexOf(last);
  if(/^[1-9]\d?$/.test(last))count=Number(last);
  else if(tens.includes(last))count=(tens.indexOf(last)+2)*10;
  else if(count>0&&count<10&&tens.includes(words.at(-1)))count+=(tens.indexOf(words.pop())+2)*10;
  if(count<1||words.some(w=>/\d/.test(w)||units.includes(w)||tens.includes(w))||
    /^(?:through|about|approximately|around|hundred|thousand|minus|point|least|most|under|over)$/.test(words.at(-1)))return;
  return count;
}

// A type answer may be singular even when the caller already gave a count.
function counted(label,count){
  if(!count)return label;
  if(count===1)label=label.replace(/switches$/,'switch').replace(/s$/,'');
  else if(!label.endsWith('s'))label+=label.endsWith('switch')?'es':'s';
  return count+' '+label;
}
function listen(prompt){
  const scope=jobScope(prompt);
  // Retain only in-vocabulary hypotheses for this turn. A partial can
  // prevent a dubious inference but can never fill a field or raise a score.
  const heard=new Set();
  function interim(line){
    if(scope&&typeof line==='string'&&line.length<=240)
      for(const term of exactTerms(norm(line)))heard.add(term);
  }
  function job(text,proof){
    if(!scope||proof.disputedIntro||proof.refusal||uncertain(text)||text.length>240)return text;
    let result=scope==='equipment'?text:category(text);
    if(scope!=='category')result=equipment(result);
    if(scope==='equipment'&&prompt.noun)result=refinement(result,prompt.noun);
    if(result===text)return text;
    const terms=exactTerms(result);
    return [...heard].every(term=>terms.includes(term))?result:text;
  }
  return {interim,job};
}

// Read only explicitly spelled letters. Avoid matching people's names
// against a list or changing an actual street name based on a town.
const letters=new Map(Object.entries({
  ay:'a',bee:'b',see:'c',dee:'d',ee:'e',eff:'f',gee:'g',aitch:'h',eye:'i',
  jay:'j',kay:'k',ell:'l',em:'m',en:'n',oh:'o',pee:'p',cue:'q',are:'r',
  ess:'s',tee:'t',you:'u',vee:'v',ex:'x',why:'y',zed:'z',zee:'z'
}));
function detail(key,line){
  if(typeof line!=='string'||line.length>160||uncertain(line))return line;
  if(key==='name'){
    const spelled=/^(?:its |it is |my name is )?(?:spelled|spelt|thats spelled) (.+)$/.exec(norm(line));
    if(!spelled)return line;
    const words=spelled[1].split(' ').map(w=>letters.get(w)||w);
    if(words.length>=2&&words.length<=24&&words.every(w=>/^[a-z]$/.test(w)))
      return words[0].toUpperCase()+words.slice(1).join('');
  }
  if(key==='streetAddress'||key==='streetName')
    return line.replace(/([a-z] +)(rode|lain|weigh)(?=[.,! ]*$)/i,(_,lead,word)=>{
      const suffix=nearest(word.toLowerCase(),endings,0);
      return lead+suffix[0].toUpperCase()+suffix.slice(1);
    });
  if(key==='workTime'||key==='callbackTime')
    return line.replace(/\b(next|this|a|one) weak\b/ig,'$1 week')
      .replace(/\b(too|for|ate)(?= +[ap]\.? *m\b)/ig,word=>nearest(word.toLowerCase(),['two','four','eight'],0));
  return line;
}

function clarification(noun,kind){
  if(!/^(?:fans?|pumps?|lights?|outlets?)$/.test(noun))return;
  const verb={install:'would you like installed',repair:'need repairing',service:'need maintenance'}[kind];
  if(!verb)return;
  const action=kind==='install'||noun.endsWith('s')?verb:verb.replace(/^need /,'needs ');
  return {text:'What kind of '+noun+' '+action+'?',noun};
}
function retry(prompt,raw,kind){
  if(!prompt.equipmentPrompt||uncertain(raw)||raw.length>90)return;
  const match=/^(?:i need |i want ){0,2}(?:a |an |the |my |to |two |2 )?(fans?|pumps?|lights?|outlets?)(?: though| please)?$/.exec(norm(raw));
  if(match)return clarification(match[1],kind);
}
module.exports={transcriber,listen,detail,retry,clarification,quantity,counted,spellCount,sameEquipment,clearItem};
