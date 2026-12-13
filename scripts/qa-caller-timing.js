'use strict';
// Private test caller only. This module never places a call or changes routing.
const GREETING_RULE=Object.freeze({type:'customer',regex:'^(?![\\s\\S]*how can i help)[\\s\\S]*(?:thanks for calling|call will be recorded)[\\s\\S]*$',regexOptions:[{type:'ignore-case',enabled:true}],timeoutSeconds:3});
const PATCH=Object.freeze({firstMessageMode:'assistant-waits-for-user',startSpeakingPlan:Object.freeze({waitSeconds:2,customEndpointingRules:[GREETING_RULE]})});
function assess({inboundMessages,callerMessages}){
 const speech=rows=>(Array.isArray(rows)?rows:[]).slice(0,500).filter(r=>['bot','assistant','user'].includes(r?.role));
 const greeting=speech(inboundMessages).find(r=>r.role!=='user'),caller=speech(callerMessages).find(r=>r.role!=='user');
 const text=r=>r?.message??r?.content??r?.text??'';
 const completeOpening=/how can i help(?: you)?(?: today)?\?/i.test(text(greeting));
 const timingAvailable=Number.isFinite(greeting?.endTime)&&Number.isFinite(caller?.time);
 const afterGreeting=timingAvailable&&caller.time>=greeting.endTime;
 const fullRequest=/\bceiling fan\b/i.test(text(speech(inboundMessages).find(r=>r.role==='user')));
 return {version:1,cleanTest:completeOpening&&afterGreeting&&fullRequest,completeOpening,timingAvailable,afterGreeting,fullRequest,
  overlapMs:timingAvailable?Math.max(0,greeting.endTime-caller.time):null,
  evidence:'provider_message_timestamps',audioReviewed:false,scope:'QA timing gate only. A clean caller is not proof of successful intake, permission or delivery.'};
}
module.exports={PATCH,assess,GREETING_RULE};
