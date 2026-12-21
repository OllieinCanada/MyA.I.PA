'use strict';
// De-identified V1.2 transcript and relative voice timestamps. The original
// was an outbound rehearsal. Inbound and second-event cases are simulated.
const assert=require('node:assert/strict');
const {ROUTE,sundayDecision}=require('../server/sundayReceptionist');
const {confirmationMessages}=require('../server/automaticCallNotifications');
const {createPermissionHistory}=require('../server/testonePermissionHistory');
const turns=require('../tests/fixtures/sunday-v12-call.json');

function messages(now,count=24){
  const offset=now-turns[23][2]-500;
  return turns.slice(0,count).map(([role,time,endTime,message])=>({role,time:time+offset,endTime:endTime+offset,message}));
}
function audit(rows){
  const flags=new Set();
  let callback=false, time=false;
  for(const [role,line] of rows){
    if(role!=='bot'&&role!=='Receptionist')continue;
    if(/best callback number/i.test(line)){
      if(callback)flags.add('callback question repeated');
      callback=true;
    }
    if(/when should the team call you back/i.test(line)){
      if(time)flags.add('callback time repeated');
      time=true;
    }
    if(/next week at (?:6|six)\s*p\.?m/i.test(line))flags.add('callback attached to work start');
    if(/is that in Niagara Falls/i.test(line))flags.add('suggested service city');
  }
  return [...flags];
}
async function replay(){
  const timestamp=Date.now();
  const call={...ROUTE,id:'replay-v12',type:'inboundPhoneCall',customer:{number:'+19055550102'}};
  const context={...ROUTE,automaticSignupEnrolled:true,sundayCallerId:true};
  const check=(m,corroborated=false)=>sundayDecision(confirmationMessages(m),m,{corroborated}).proof.allowed;
  const m={timestamp,call,artifact:{messages:messages(timestamp)}};
  const before={...m,artifact:{messages:messages(timestamp,22)}};
  const history=createPermissionHistory({combined:true,waitMs:10});
  const event={...structuredClone(m),type:'conversation-update',timestamp:timestamp+1};
  assert.equal(check(before),false);
  assert.equal(check(m),false);
  assert.equal(check({...m,call:{...call,type:'outboundPhoneCall'}},true),false);
  assert.equal(history.observe({authenticated:true,message:event}),true);
  const proof=await history.wait({authenticated:true,message:m,context});
  assert.equal(proof.corroboratedSplit,true);
  proof.assertCurrent();
  assert.equal(check(proof.message,proof.corroboratedSplit),true);
  assert.equal(audit(turns.map(t=>[t[0],t[3]])).length,4);
  const dialogue=require('./build-conversation-v14').build(require('../tests/fixtures/sunday406.json').businessSections).examples[0];
  assert.deepEqual(audit(dialogue),[]);
  return {sourceTurns:turns.length,observedIssues:audit(turns.map(t=>[t[0],t[3]])),exampleIssues:audit(dialogue),
    originalOutboundCanSend:false,earlyReplyAccepted:false,transcriptAloneAccepted:false,
    simulatedInboundWithMatchingUpdateAndFinalYes:true,liveCalls:0,realTexts:0};
}
if(require.main===module)replay().then(x=>console.log(JSON.stringify(x,null,2)));
module.exports={messages,replay,audit};
