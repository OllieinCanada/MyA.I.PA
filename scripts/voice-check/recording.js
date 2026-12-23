'use strict';
// A review instance is pinned to one completed outbound call. Never return a
// storage URL or forward a Vapi authorization header on a storage redirect.
const fail=code=>{throw Object.assign(Error('recording unavailable'),{safe:code});};
async function quietAssistant(c,voice,host){
  const endpoint='assistant/'+c.assistant;
  const inspect=async()=>{
    const a=await voice(endpoint);
    if(!a || a.id!==c.assistant || a.name!==c.name || a.firstMessage!==c.first ||
      a.server?.url!==host+'/events' || !Array.isArray(a.serverMessages) || a.serverMessages.length ||
      a.model?.provider!=='openai' || a.model.model!=='gpt-4o' ||
      JSON.stringify(a.model.toolIds)!==JSON.stringify(c.toolIds))fail('configuration-changed');
    return a.backgroundSound==='off';
  };
  if(!await inspect())await voice(endpoint,'PATCH',{backgroundSound:'off'});
  if(!await inspect())fail('sound-setting-unconfirmed');
  return {backgroundSound:'off',eventsDisabled:true};
}
function reviewOnly(c,voice,request=fetch,host) {
  let recording;
  return async p=>{
    if(p.action==='quiet' && host)return quietAssistant(c,voice,host);
    if(p.action!=='preflight')fail('review-only');
    if(recording)return recording;
    if(!/^[a-f0-9-]{36}$/.test(c.review))fail('bad-reference');
    const call=await voice('call/'+c.review);
    if(call.status!=='ended' || call.type!=='outboundPhoneCall' || call.id!==c.review ||
      call.phoneNumberId!==c.phone || call.assistantId!==c.assistant || call.customer?.number!==c.to)fail('binding');
    const data=await stereo(c.review,request);
    recording={audio:data.toString('base64')};
    return recording;
  };
}
// Keep the original phone binding separate. The signed isolated lab can
// review only preselected synthetic WebSocket calls from the same lab.
async function labRecording(id,voice,request=fetch){
  if(!/^[a-f0-9-]{36}$/.test(id))fail('bad-reference');
  const call=await voice('call/'+id);
  if(call.id!==id||call.status!=='ended'||call.type!=='vapi.websocketCall'||
     call.transport?.provider!=='vapi.websocket'||call.phoneNumberId||call.assistantId||
     call.customer?.number||call.assistant?.name!=='Firstry V2 isolated voice QA')fail('binding');
  const bytes=await stereo(id,request);
  return {audio:bytes.toString('base64')};
}
async function stereo(id,request){
    let result=await request('https://api.vapi.ai/call/'+id+'/stereo-recording',{
      headers:{Authorization:'Bearer '+process.env.VAPI_API_KEY},redirect:'manual',signal:AbortSignal.timeout(12000)});
    if([301,302,303,307,308].includes(result.status)){
      const url=new URL(result.headers.get('location'));
      if(url.protocol!=='https:'||!/(^|\.)(cloudflarestorage\.com|amazonaws\.com|vapi\.ai|storage\.googleapis\.com)$/.test(url.hostname))
        fail('unknown-storage');
      result=await request(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
    }
    if(!result.ok)fail('artifact-'+result.status);
    if(Number(result.headers.get('content-length'))>32000000)fail('too-large');
    const data=Buffer.from(await result.arrayBuffer());
    if(data.length>32000000||data.length<1000||!['RIFF','ID3','OggS','fLaC'].some(s=>data.toString('ascii',0,s.length)===s))
      fail('unexpected-audio-format');
    return data;
}
module.exports={reviewOnly,labRecording};
