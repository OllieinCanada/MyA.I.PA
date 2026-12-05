'use strict';
// Fixed metadata only. No recordings, asset URLs, credentials or raw config.
function speechTimingEvidence(call={}){
 const rows=call.artifact?.messages||call.messages,messages=Array.isArray(rows)?rows:[];
 const number=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1e16?value:null;
 const turns=[];
 for(const [sourceIndex,row]of messages.slice(0,1000).entries()){
  if(!['bot','assistant','user'].includes(row?.role))continue;
  turns.push({sourceIndex,role:row.role,time:number(row.time),endTime:number(row.endTime),secondsFromStart:number(row.secondsFromStart),duration:number(row.duration)});
 }
 const assistant=call.assistant,start=assistant?.startSpeakingPlan,stop=assistant?.stopSpeakingPlan;
 return{evidence:'provider_message_metadata',audioReviewed:false,messageLimitExceeded:messages.length>1000,turns,
  recordingAvailable:Boolean(call.artifact?.recordingUrl||call.artifact?.recording?.mono?.combinedUrl||call.recordingUrl),
  assistantConfigAvailable:Boolean(assistant&&typeof assistant==='object'),
  generatedTextHistoryEnabled:typeof assistant?.modelOutputInMessagesEnabled==='boolean'?assistant.modelOutputInMessagesEnabled:null,
  timing:{startWaitSeconds:number(start?.waitSeconds),stopNumWords:number(stop?.numWords),stopVoiceSeconds:number(stop?.voiceSeconds),stopBackoffSeconds:number(stop?.backoffSeconds),
   smartEndpointingProvider:['livekit','vapi','pipecat'].includes(start?.smartEndpointingPlan?.provider)?start.smartEndpointingPlan.provider:null},
  limitation:'Provider fields retain their original names and units; missing values remain unknown. Saved timing is not independent audio evidence and does not establish interruption or transcription root cause.'};
}
module.exports={speechTimingEvidence};
