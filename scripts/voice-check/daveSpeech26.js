'use strict';
// The recording notice precedes the business greeting on the isolated line.
const {norm}=require('./copyPolicy');
const catalog=require('./firstryAudio22/manifest.json');
const rates=catalog.find(r=>r.step==='RATES');
const {installation}=require('./firstryAudio25.json');
const offer=catalog.find(r=>r.step==='OFFER');
const pricing=kind=>kind==='install'?installation:rates;
const greeting="This test call is recorded. Thanks for calling Dave's Electrical. We handle commercial and residential electrical. Are you calling about a new installation, maintenance or repair?";
const questions={
  OPEN:'Are you looking for a new installation, a repair, or maintenance?',
  TASK:'Are you looking for a new installation, a repair, or maintenance?',
  NAME:'Can I get your name?',
  CONTACT:'What is the best mobile number for the callback?',
  LOCATION:'What is the service address?',
  TOWN:'And what town is that in?',
  STREETADDRESS:"What's the street address?",
  TECHNICIAN:'What should the technician know?'
};
function reason(raw){
  const words=norm(raw);
  let intro='';
  if(/\bhow are you\b/.test(words))intro="I'm doing well, thanks for asking. ";
  else if(/\b(?:frustrated|upset|annoyed|worried|stressed|not good|not well)\b/.test(words))
    intro="I'm sorry to hear that. ";
  else if(/\b(?:fine|good|great|well)\b/.test(words))intro='Glad to hear it. ';
  return intro+questions.TASK;
}
function closing(step){
  if(step==='DANGER')return "I'll stop here. Thank you for calling Dave's Electrical.";
  if(step==='CANCELLED'||step==='RATES_DECLINED')return "Of course. I'll stop here. Thank you for calling.";
  if(step==='HOLD')return "I couldn't confirm those details, so I'll leave it there. Thank you for calling.";
  if(step==='NO_TEXTS')return "No problem. I won't send any texts. Thank you for calling. Goodbye.";
  if(step==='SMS_PENDING')return "Thanks, I have everything I need. We'll follow up with you as soon as possible. Goodbye.";
  return "Thanks for calling. Goodbye.";
}
module.exports={greeting,questions,reason,pricing,offer,closing};
