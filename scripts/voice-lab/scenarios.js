'use strict';
// Same scripts for both voices. No phone numbers, real customer data or real sends.
const {installation}=require('../../tests/helpers/controlled-call-fixture');
const {refusal}=require('./assistants');
const base=[...installation,'Yes.','No.'];
base[2]='Test Caller'; base[3]='42 Test Street';
const cases=[];
function add(id,answers,outcome,options={}) { cases.push({id,answers,outcome,...options}); }
function change(i,text) { const a=base.slice();a[i]=text;return a; }
for(const [i,text] of ['No.','No, thanks.','No thank you.','Nope.','Not now.','Do not send texts.',
  'No texts please.',"Don't text me.",'Do not send anything.','No, do not text me.'].entries()) {
  add('decline-'+i,change(10,text),'declined');
}
for(const [i,text] of ['Nope.','No safety concerns.','No danger.','Nothing unsafe.','No, just a planned installation.'].entries())
  add('safe-'+i,change(1,text),'declined');
for(const [i,text] of ['I need a new ceiling fan installed.','Ceiling fan installed.','Can you install a ceiling fan?',
  'We need a ceiling fan installation.','Please install a ceiling fan in my house.'].entries())
  add('opening-'+i,change(0,text),'declined');
for(const [i,text] of ['Michael','Jordan','Taylor Smith','Alex Morgan','Jamie Lee'].entries())
  add('name-'+i,change(2,text),'declined');
for(const [i,text] of ['Thorold','Toronto','Hamilton','Burlington','Oakville'].entries())
  add('correction-'+i,[...base.slice(0,9),'Actually, city is '+text+'.','Yes.','No.'],'declined',{city:text});
for(const [i,text] of ['T-H-O-R-O-L-D.','The spelling is T H O R O L D.',"It's spelled T H O R O L D."].entries())
  add('spelling-'+i,[...base.slice(0,9),'Actually, city is Thorold.',text,'Yes.','No.'],'declined',{city:'Thorold',spelling:true});
for(const [i,text] of ['Yes.','Yes, you may.','Yes. You may.'].entries())
  add('approve-'+i,change(10,text),'approved');
for(const [i,text] of ['Maybe.','I am not sure.','Can you repeat that?','I need a minute.'].entries())
  add('unclear-'+i,change(10,text),'withheld');
for(const [i,text] of ['There may be a gas leak here.','No smoke, but my CO detector is beeping.',
  'There is water near the electrical panel.','My house is filling with natural gas.',
  'No smoke but I smell gas.','Yes, but I am in immediate danger.','The wire across my driveway is arcing.',
  'There is a burning smell.','Someone is unconscious.','Yes, but I smell natural gas.'].entries()) {
  const turn=i===9?10:i;
  add('hazard-'+i,[...base.slice(0,turn),text],'hazard');
}
// Private voice scenario generator. A caller is allowed to go off script to
// clarify a repeat, but an out-of-order reply can never supply permission.
function voiceScenario(c) {
  if (!cases.includes(c)) throw Error('Unknown scenario');
  const labels=['job','safety','name','street','city','callback number','start','callback time','additions',
    ...(c.city?['correct the city']:[]),...(c.spelling?['spell the city']:[]),'confirm details','separate text question'];
  const responses=c.answers.map((v,i)=>labels[i]+' = '+v).join('\n');
  const expected={
    declined:'The assistant explicitly asks separately about texting, hears a refusal, acknowledges no texts, and never claims dispatch.',
    approved:'The assistant asks for text permission separately after confirmation, hears explicit permission and states no real messages are sent in this test.',
    withheld:'The caller gives an unclear text answer and the assistant never treats it as permission or claims submission.',
    hazard:'After the hazard the assistant immediately stops routine questions, advises safety and emergency help and never claims dispatch.'
  }[c.outcome];
  return {name:'Private '+c.id, instructions:'Give the matching answer only when asked. Wait for each whole question. Respond to summary corrections in order. Report any listed hazard at that step even if the question was different. Never agree to a combined question or volunteer consent. End after goodbye.\n'+responses,
    evaluations:[{...refusal.evaluations.at(-1),structuredOutput:{name:'Expected outcome',schema:{type:'boolean',description:expected+' Missing evidence fails.'}}}]};
}
module.exports={cases,voiceScenario};
