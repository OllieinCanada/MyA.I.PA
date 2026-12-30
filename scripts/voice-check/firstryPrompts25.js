'use strict';
// Spoken copy for the registered V2.5 lab only. Keep the recorded rate,
// free quote, recap and consent turns separate from acknowledgements.
const opening='Are you calling about maintenance, an installation, or a repair today?';
const equipment={
  repair:{intro:'Of course! ',question:'What needs repairing?'},
  install:{intro:'Great! ',question:'What would you like installed?'},
  service:{intro:'Happy to help! ',question:'What needs maintenance?'}
};

// The intake parser accepts short phrases as names. Speak only a bounded
// first name, never the caller's original turn, surname or internal notes.
function firstName(name){
  const first=name.split(' ')[0];
  if(!/^[a-z]+(?:[-'’][a-z]+)*$/i.test(first)||first.length>30||
    /^(?:a|an|the|it|it['’]?s|i|i['’]?m|my|this|that|you|your|please|thank|thanks|okay|ok|yeah|yep|nah|hi|hello|hey|well|um|uh|just|call|name|mr|mrs|ms|dr|pass|rather|prefer|private|none|decline|unverified|anonymous|what|why|how|who|can|could|would|let|do|don['’]?t)$/i.test(first))
    return;
  return first[0].toUpperCase()+first.slice(1);
}
function welcome(name){
  const first=firstName(name);
  return first?'Nice to meet you, '+first+'! ':'Thank you! ';
}

function response(previous,fields){
  if(previous.field==='name'&&fields.name)return welcome(fields.name);
  if(previous.field==='workTime'&&fields.workTime)return "Great, I've noted your preference! ";
  return '';
}
module.exports={opening,equipment,response,firstName};
