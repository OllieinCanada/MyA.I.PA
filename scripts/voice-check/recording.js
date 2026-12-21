'use strict';
// A review instance is pinned to one completed outbound call. Never return a
// storage URL or forward a Vapi authorization header on a storage redirect.
const fail=code=>{throw Object.assign(Error('recording unavailable'),{safe:code});};
function reviewOnly(c,voice,request=fetch) {
  let recording;
  return async p=>{
    if(p.action!=='preflight')fail('review-only');
    if(recording)return recording;
    if(!/^[a-f0-9-]{36}$/.test(c.review))fail('bad-reference');
    const call=await voice('call/'+c.review);
    if(call.status!=='ended' || call.type!=='outboundPhoneCall' || call.id!==c.review ||
      call.phoneNumberId!==c.phone || call.assistantId!==c.assistant || call.customer?.number!==c.to)fail('binding');
    let result=await request('https://api.vapi.ai/call/'+c.review+'/stereo-recording',{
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
    recording={audio:data.toString('base64')};
    return recording;
  };
}
module.exports={reviewOnly};
