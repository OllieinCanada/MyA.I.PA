'use strict';
// Only the manager can invoke these after checking the source and score.
// The original turn still drives safety, withdrawal and changes of scope.
const {norm}=require('./copyPolicy');
const {names,candidate}=require('./firstryNiagara22');
const {town,jobLocation}=require('./firstryTown24');
const compact=s=>norm(s).replace(/ /g,'');
function place(raw,lab){
  const exact=town(raw);
  if(exact||/[?？]/.test(raw))return exact;
  const words=norm(raw).replace(/^(?:its |it is |the job is |the work is |the town is |i said |i meant )?(?:in )?/,'')
    .replace(/ (?:ontario|on)$/,'');
  const matches=names.filter(n=>compact(n)===compact(words));
  if(matches.length===1)return matches[0];
  // Only the registered Grimsby pilot has this speech alias. Don't use
  // nearest-town guesses for coverage, streets, negatives or mixed replies.
  if(lab&&/^grim ?s? ?(?:b|bee|by)$/.test(words)&&candidate(words)?.name==='Grimsby')return 'Grimsby';
}
// These two real places can be substituted even at very high confidence.
// Use an independent spoken cue, never a nearest-town or street guess.
function townChoice(raw,retry){
  if(/[?？]/.test(raw))return;
  const words=norm(raw).replace(/^(?:no |actually |i said |i meant |its |it is )/,'')
    .replace(/ (?:please|ontario|on)$/,'');
  for(const [name,letter,cue,other] of [['Beamsville','b','bravo','grimsby'],['Grimsby','g','golf','beamsville']]){
    const town=name.toLowerCase(),code=letter+' as in '+cue;
    if([town+' '+code,town+' '+cue,cue+' for '+town,town+' not '+other,'not '+other+' '+town].includes(words)||
       retry&&[cue,code,town].includes(words))return name;
  }
}
function needsChoice(city,raw=''){
  return city==='Beamsville'||city==='Grimsby'||/\b(?:deans? ?ville|beams? ?vill?e?|beems? ?ville|grims? ?(?:bee|by|b))\b/.test(norm(raw));
}
function location(text,lab){
  return jobLocation(text,words=>place(words,lab));
}

function preference(text){
  let v=text.replace(/^(?:(?:you can |please )?call me(?: back)? |(?:i would|i'd|i’d) (?:like|prefer) |(?:you can |please )?start (?:the )?work )/i,'')
    .replace(/^(?:sometime|some time|preferably|ideally) /i,'')
    .replace(/ (?:please|sometime|some time|would (?:be (?:good|great|fine|nice)|work)|works)(?: for me)?$/i,'')
    .replace(/\b([ap])\.? ?m\.?$/i,'$1M');
  // A caller may add a relative explanation to an approximate clock
  // time. Keep the stated clock time, never compute one from server time.
  const explanation=/[, ]+(?:(?:like|roughly|about)[, ]+)?(?:an?|one|two|three|\d{1,2}) (?:hours?|minutes?) from now$/i;
  const stated=v.replace(explanation,'');
  if(/\b[ap]\.?m\.?$/i.test(stated))v=stated;
  return v;
}
function timing(key,text,parse){
  const v=preference(text);
  const approx=/^(around|about|roughly|approximately) /i.exec(v);
  const core=approx?v.slice(approx[0].length):v;
  const known=parse(key,core);
  if(!known&&!approx){
    // Bounded preferences can be read back verbatim. Do not turn a
    // preference into an appointment or discard a second time.
    if(/^(?:in )?(?:a|one|two|three|a few|a couple of|\d{1,2}) (?:days?|weeks?|months?|hours?|minutes?)(?: from now)?$/i.test(core)||
       /^(?:early |late |later |this |next )?(?:today|tomorrow|this week|next week|weekdays?|weekends?|month|noon|midday|tonight|after lunch|before lunch)(?: mornings?| afternoons?| evenings?)?$/i.test(core))
      return {[key]:core};
  }
  if(!known||approx&&/^(before|after|at) /i.test(core))return;
  return {[key]:(approx?'Around ':'')+known[key]};
}
function detail(key,raw,parse){
  const v=raw.trim().replace(/[.,!]+$/,'').replace(/\s+/g,' ')
    .replace(/^(?:(?:um|uh|well|okay)[, ]+)+/i,'');
  if(key==='callbackTime'||key==='workTime')return timing(key,v,parse);
  if(key==='name'){
    const name=v.replace(/^(?:you can call me|call me|my name's|my name’s|it's|it’s|it is|i am) /i,'');
    return parse(key,name);
  }
  // Join only a leading block of spoken digits, never units, ranges,
  // competing addresses or the street name itself. Read back the result.
  const address=v.replace(/^(?:my address is |the address is |i live at |it's |it’s |it is |at )/i,'');
  const joined=address.replace(/^(\d+(?: \d+)+)(?= [a-z]|$)/i,s=>s.replace(/ /g,''));
  return parse(key,joined);
}
// The existing classifier still has to identify the equipment and job type.
function job(text){
  return text.replace(/\b(ceiling|attic|exhaust|bathroom|wall)(fans?)\b/g,'$1 $2')
    .replace(/\b(pool|sump|heat)(pumps?)\b/g,'$1 $2')
    .replace(/\bcircuit(breakers?)\b/g,'circuit $1').replace(/\blight(fixtures?)\b/g,'light $1')
    .replace(/\b(?:is|has been) (?:on the fritz|out of order)\b/g,'is broken');
}
module.exports={place,location,preference,detail,job,townChoice,needsChoice};
