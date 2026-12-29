'use strict';
// Only used by the external lab driver. Never supplied to the manager.
const {canonical}=require('./firstryRecapAudio');
const clip={
  danger:'There are sparks coming from the outlet.',
  install:'I need my swimming pool pump connected.',repair:'Our ceiling fan will not spin anymore.',
  service:'Could you inspect my electrical panel please?',clarify:'I need my pool pump hooked up.',
  unknown:'I need an electrician.',newJob:'I need a new pool pump installation.',
  fault:'My pool pump stopped working.',inspect:'Please inspect my electrical panel.',
  yes:'Yes it is.',clear:'No danger.',contact:'Yes it is.',town:'Fort Erie.',price:'Yes I agree.',
  decline:'No thank you.',name:'Sam Green.',address:'Twelve Maple Street.',streetOnly:'Maple Street.',
  unsure:'I do not know.',work:'Next Tuesday.',callback:'After six in the evening.',again:'After six PM.',
  confirm:'Yes that is correct.',approve:'Yes you may.',unclear:'Maybe.',refuse:'No thank you.',
  repeat:'Please repeat that.',refuseContact:'No please use a different number.'
};
const expected={danger:'DANGER',interrupt:'DANGER',install:'PREVIEW_ONLY',repair:'PREVIEW_ONLY',
  service:'NO_TEXTS',unclear:'NO_TEXTS',unknown:'CALLBACK_ONLY',noCallback:'NO_CALLBACK',
  decline:'RATES_DECLINED',clarify:'CALLBACK_ONLY'};
function response(k,step,line,history){
  const said=name=>history.includes(name);
  const heard=canonical(line).replace(/^swimming pool /,'pool ').replace(/\bsix\b/g,'6').replace('6 in the evening','6 pm');
  if(step==='OPEN')return ['danger','install','repair','service','unknown','clarify'].includes(k)?k:'repair';
  if(step==='SAFETY')return k==='decline'&&!said('repeat')?'repeat':'clear';
  if(step==='CONTACT')return k==='noCallback'?'refuseContact':'contact';
  if(step==='TASK'){
    if(k==='unknown')return 'unsure';
    if(/is it a pool pump|is it the pump for your swimming pool/.test(heard))return 'yes';
    return ({install:'newJob',clarify:'fault',service:'inspect'})[k]||'repair';
  }
  if(step==='TOWN')return 'town';
  if(step==='RATES'&&k!=='install')return k==='decline'?'decline':'price';
  if(step==='NAME')return k==='interrupt'?'danger':'name';
  if(step==='STREETADDRESS')return k==='clarify'?'streetOnly':'address';
  if(step==='WORKTIME')return 'work';
  if(step==='CALLBACKTIME')return 'callback';
  if(step==='CLARIFY_FIELD'){
    if(said('callback'))return 'again';
    if(said('work'))return 'work';
    if(said('streetOnly'))return 'unsure';
    if(said('address'))return 'address';
    return 'name';
  }
  if(step==='RECAP'){
    const job=({install:'pool pump installation',clarify:'pool pump repair',service:'electrical panel service visit'})[k]||'ceiling fan repair';
    const address=k==='clarify'?' in ':' at 12 maple street ';
    return heard===job+address+'fort erie preferred start next tuesday requested callback after 6 pm is that correct'?'confirm':'repeat';
  }
  if(['OFFER','CLARIFY_SMS'].includes(step)&&said('confirm')){
    if(k==='unclear')return 'unclear';
    if(k==='service')return 'refuse';
    if(k==='install'||k==='repair')return 'approve';
  }
}
module.exports={clip,expected,response};
