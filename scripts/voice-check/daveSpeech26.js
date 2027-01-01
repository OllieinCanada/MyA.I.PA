'use strict';
// Copy only. The caller's last answer can change the acknowledgement, never
// the cursor, the recorded consent question or an authorization decision.
const {norm}=require('./copyPolicy');
const {equipment}=require('./firstryPrompts25');
const contact="Is the number you're calling from the best number to reach you?";
const {knownEquipment}=require('./firstryUnderstanding23');

const greeting="This test call is recorded. Welcome to Dave's Electrical. We specialize in commercial and residential electrical. Are you looking for a new installation, maintenance or repairs?";
const questions={
  NAME:'May I have your name?',
  CONTACT:contact,
  LOCATION:'Where would you like the work done?',
  TOWN:'And what town is that in?',
  STREETADDRESS:"What's the street address?",
  WORKTIME:'When would you like the work to start?',
  CALLBACKTIME:'When would be a good time to call you back?'
};
const lower=text=>text.replace(/^(Today|Tomorrow|Next|After|Before|Between|Around|This|In|As|At|On|The|My|Two|One|Three|Four|Anytime|Any|Mornings|Evenings)\b/,w=>w.toLowerCase());
function social(words){
  if(/\b(?:frustrated|frustrating|upset|annoyed|worried|stressed)\b/.test(words))return "I'm sorry you're dealing with that. ";
  if(/\bhow are you\b/.test(words))return "I'm doing well, thanks for asking. ";
}
function task(kind,raw){
  if(!kind)return (social(norm(raw))||'')+'What electrical work can I help you with?';
  return (social(norm(raw))||equipment[kind].intro)+equipment[kind].question;
}

// Only reshape an entire, recognizable phrase. Keep any number, location,
// symptom and equipment modifier together. Leave other descriptions intact.
function workSummary({jobDescription:line,jobCategory:kind}){
  if(!line)return;
  const room=/^(?:i['’]m|i am|we['’]re|we are) having (?:some )?(?:trouble|problems?) with (?:my|our|the) (light|lights|lighting|outlets?|switch(?:es)?|fans?) in (?:my|our|the) (garage|kitchen|basement|bathroom|bedroom|hallway|living room|office|shop)$/i.exec(line);
  if(room)return "You're having trouble with the "+(norm(room[1])==='lighting'?'lights':norm(room[1]))+' in your '+norm(room[2]);
  const fault=/^(?:the|my|our) (.+?) (is|are|isn['’]t|aren['’]t|won['’]t|doesn['’]t|don['’]t) (flickering|working|not working|turn on|work|spinning)$/i.exec(line);
  if(fault)return 'Your '+fault.slice(1).join(' ').replace(/\b(?:my|our)\b/ig,'your');
  const service=/^(?:i|we) (?:need|want|would like) (?:you to do )?(?:some )?maintenance on (?:a |the )?(.+) in (?:my|our) (office|garage|house|kitchen|shop|basement|bedroom|bathroom)$/i.exec(line);
  if(service&&knownEquipment(norm(service[1])))return "You'd like maintenance on the "+service[1]+' in your '+service[2];
  const request=/^(?:i|we) (need|want|would like) (.+)$/i.exec(line);
  if(request)return (request[1].toLowerCase()==='need'?'You need ':"You'd like ")+
    request[2].replace(/^you to /i,'us to ').replace(/\b(?:my|our) /ig,'your ');
  const action=/^(?:install|repair|fix|service) (.+)$/i.exec(line);
  let item=(action?.[1]||line).replace(/^(?:my|our) /i,'your ');
  const noun=norm(item).replace(/^(?:a|an|the|your|one|two|three|four|five|six|seven|eight|nine|ten|\d+) /,'');
  if(knownEquipment(noun)){
    item=item.replace(/^\w+/,word=>word.toLowerCase()).replace(/\b(ev|gfci)\b/ig,x=>x.toUpperCase());
    if(noun===norm(item)&&!noun.endsWith('s'))item=(/^[aeiou]/i.test(noun)?'an ':'a ')+item;
    if(kind==='install')return "You'd like "+item+' installed';
    if(kind==='repair')return 'You need '+item+' repaired';
    if(kind==='service')return "You'd like maintenance on "+item;
  }
}
function jobReply(fields){
  const line=workSummary(fields);
  if(line&&line.length<=86)return 'Got it. '+line+'. ';
  return {repair:'I understand. ',install:'Happy to help with that. ',service:'That makes sense. '}[fields.jobCategory]||'Thanks for explaining that. ';
}
function question(step,previous,fields,answer,name,raw){
  const words=norm(raw);
  let intro=social(words)||'';
  if(intro)return intro+questions[step];
  if(/\b(?:actually|correction|i meant|thats incorrect)\b/.test(words)&&Object.keys(answer).length)
    intro='Thanks for clearing that up. ';
  else if(previous.stage===1&&answer.jobDescription)intro=jobReply(fields);
  else if(answer.name)intro=name?'Nice to meet you, '+name+'. ':'Nice to meet you. ';
  else if(previous.step==='CONTACT'&&answer.phone)intro=answer.phone==='caller'?'Perfect. ':"Thanks, I've got that number. ";
  else if(step==='STREETADDRESS'&&answer.town)intro='Got it, '+answer.town+'. ';
  else if(answer.streetAddress)intro='Thanks for the address. ';
  else if(answer.town)intro='Thanks, I have '+answer.town+'. ';
  else if(previous.step==='WORKTIME'){
    const when=answer.workTime;
    if(!when)intro="I'll leave the start date open for now. ";
    else if(/^(?:as soon as possible|asap|right away)$/i.test(when))intro="I understand. I've noted you'd like it done as soon as possible. ";
    else if(/^(?:any ?time|flexible)$/i.test(when))intro="Thanks, I'll note that you're flexible. ";
    else intro="Thanks, that helps. ";
  }
  return intro+questions[step];
}
function recap(f,correction=false){
  const lines=[correction?'Thanks for catching that.':'Let me make sure I have that right.'];
  const work=workSummary(f);
  if(work)lines.push(work+'.');
  else{
    const kind={repair:'a repair',install:'a new installation',service:'maintenance'}[f.jobCategory];
    if(kind)lines.push("You're calling about "+kind+'.');
    if(f.jobDescription)lines.push('You said, “'+f.jobDescription+'.”');
  }
  if(f.name)lines.push('I have your name as '+f.name+'.');
  if(f.phone==='caller')lines.push('This is the best number to reach you.');
  else if(f.phone)lines.push('Your number ends in '+f.phone.slice(-4).split('').join(' ')+'.');
  if(f.streetAddress||f.town)lines.push('The work is '+[f.streetAddress&&'at '+f.streetAddress,f.town&&'in '+f.town].filter(Boolean).join(' ')+'.');
  if(f.workTime)lines.push((correction?"You'd like the work to start ":'Your preferred start is ')+lower(f.workTime)+'.');
  if(f.callbackTime){
    const time=lower(f.callbackTime);
    lines.push("You'd like a callback "+(/^\d|^(?:noon|midnight|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.test(time)?'at ':'')+time+'.');
  }
  lines.push('Is that right?');
  return lines.join(' ');
}
function closing(step,name){
  if(step==='DANGER')return "I'll stop here. Thank you for calling Dave's Electrical.";
  const prefix={CANCELLED:"Of course. I'll stop here. ",NO_TEXTS:"No problem. I won't send a text. ",
    HOLD:"I couldn't confirm those details, so I'll leave it there. "}[step]||'';
  return prefix+"Thank you for calling Dave's Electrical"+(name&&step!=='HOLD'&&step!=='CANCELLED'?', '+name:'')+'. Have a great day!';
}
const checkStart=when=>"You mentioned "+lower(when)+". Is that when you'd like the work to start?";
const otherStart="Of course. What day would work better for you?";
// Resume only the missing question, without the greeting or acknowledgement.
function resume(current,fields,hint){
  if(current.step==='OPEN')return 'Are you looking for a new installation, maintenance or repairs?';
  if(current.step==='TASK')return equipment[fields.jobCategory]?.question||'What electrical work can I help you with?';
  if(current.step==='WORKTIME'&&hint)return checkStart(hint);
  return questions[current.step];
}
module.exports={greeting,contact,task,question,recap,checkStart,otherStart,closing,resume};
