'use strict';
const SID=/^CA[a-f0-9]{32}$/i,ACCOUNT=/^AC[a-f0-9]{32}$/i;
function sidFor(call){const candidates=[call.twilioCallSid,call.twilio?.callSid,call.phoneCallProviderDetails?.twilioCallSid,call.phoneCallProviderDetails?.callSid,call.transport?.callSid,call.metadata?.twilioCallSid].filter(v=>SID.test(v||''));return new Set(candidates).size===1?candidates[0]:null;}
// Only metric-shaped keys and finite scalar measurements; no addresses, URLs or raw provider errors.
function metrics(value,depth=0){if(depth>8||!value||typeof value!=='object')return {};
 const out={};for(const [k,v] of Object.entries(value).slice(0,200)){
 if(!/^(metrics|properties|audio|inbound|outbound|both|codec|packets?|packets_\w+|\w*packet\w*|jitter\w*|\w*jitter|rtt\w*|\w*latency\w*|mos\w*|\w*loss\w*|silence\w*|\w*silence|bytes\w*|levels?|min|max|avg|mean|total|count|duration|round_trip_time|sdp\w*|error_code|sip_response_code|sip_reason|q850_cause)$/i.test(k))continue;
 if(typeof v==='number'&&Number.isFinite(v))out[k]=v;else if(typeof v==='boolean')out[k]=v;else if(v&&typeof v==='object')out[k]=metrics(v,depth+1);
 }return out;
}
const flags=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'&&/^[a-z0-9_-]{1,80}$/i.test(x)).slice(0,40):[];
async function diagnose(call,{env,fetchImpl=fetch}={}){
 const sid=sidFor(call),account=env.TWILIO_ACCOUNT_SID,user=env.TWILIO_API_KEY_SID||account,pass=env.TWILIO_API_KEY_SID?env.TWILIO_API_KEY_SECRET:env.TWILIO_AUTH_TOKEN;
 const result={readOnly:true,callSidAvailable:!!sid,vapi:{endedReason:typeof call.endedReason==='string'&&/^[a-z0-9.-]{1,100}$/i.test(call.endedReason)?call.endedReason:null,measurements:metrics(call),artifactMeasurements:metrics(call.artifact),processingMeasurements:metrics(call.performanceMetrics),errorFieldsPresent:['error','errorCode','transcriberError','transportError'].filter(k=>call[k]!=null)},twilio:{status:'unavailable'}};
 if(!sid||!ACCOUNT.test(account||'')||!pass)return result;
 const read=async url=>{try{const r=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{authorization:'Basic '+Buffer.from(user+':'+pass).toString('base64')}});if(!r.ok)return {status:'unavailable',httpStatus:r.status};const text=await r.text();if(text.length>2000000)return {status:'unavailable',reason:'response_limit'};return{status:'read',data:JSON.parse(text)};}catch{return{status:'unavailable',reason:'read_failed'};}};
 const record=await read(`https://api.twilio.com/2010-04-01/Accounts/${account}/Calls/${sid}.json`);
 if(record.status!=='read'||record.data.sid!==sid||record.data.account_sid!==account){result.twilio={status:'unavailable',reason:'exact_carrier_identity_unverified',httpStatus:record.httpStatus??null};return result;}
 result.twilio={status:'identity_verified',callSid:sid,callState:record.data.status,duration:record.data.duration,sipResponseCode:record.data.sip_response_code??null};
 const settings=await read('https://insights.twilio.com/v1/Voice/Settings?AccountSid='+account);
 if(settings.status==='read'&&settings.data.account_sid===account)result.twilio.insightsSettings={status:'read',advancedFeatures:typeof settings.data.advanced_features==='boolean'?settings.data.advanced_features:null,voiceTrace:typeof settings.data.voice_trace==='boolean'?settings.data.voice_trace:null};
 else result.twilio.insightsSettings={status:'unavailable',httpStatus:settings.httpStatus??null};
 const base=`https://insights.twilio.com/v1/Voice/${sid}`;
 const summary=await read(base+'/Summary');
 if(summary.status==='read'){
 const s=summary.data;if(s.call_sid!==sid||s.account_sid!==account)result.twilio.summary={status:'unavailable',reason:'identity_mismatch'};
 else result.twilio.summary={status:'read',processingState:s.processing_state??null,callState:s.call_state??null,tags:flags(s.tags),carrier:metrics(s.carrier_edge),sip:metrics(s.sip_edge),client:metrics(s.client_edge),sdk:metrics(s.sdk_edge),properties:metrics(s.properties)};
 }else result.twilio.summary=summary;
 for(const [kind,key] of [['Metrics','metrics'],['Events','events']]){
 let url=base+'/'+kind+'?PageSize=100',rows=[],complete=false,unavailable=null;
 for(let page=0;page<4;page++){
 const r=await read(url);if(r.status!=='read'){unavailable=r;break;}const list=r.data[key];if(!Array.isArray(list)){unavailable={status:'unavailable',reason:'schema_unknown'};break;}
 for(const v of list){if(v.call_sid!==sid||v.account_sid!==account){unavailable={status:'unavailable',reason:'identity_mismatch'};break;}rows.push(kind==='Metrics'?{timestamp:v.timestamp,edge:v.edge,direction:v.direction,carrier:metrics(v.carrier_edge),sip:metrics(v.sip_edge),sdk:metrics(v.sdk_edge),client:metrics(v.client_edge)}:{timestamp:v.timestamp,edge:v.edge,level:v.level,name:flags([v.name])[0]??null,code:Number.isInteger(v.code)?v.code:null});}
 if(unavailable)break;const next=r.data.meta?.next_page_url;if(!next){complete=true;break;}
 const u=new URL(next);if(u.origin!=='https://insights.twilio.com'||u.pathname!==`/v1/Voice/${sid}/${kind}`||u.username||u.password){unavailable={status:'unavailable',reason:'pagination_refused'};break;}url=u.href;
 }
 result.twilio[key]=unavailable||{status:'read',complete,rows};
 }
 return result;
}
module.exports={diagnose,metrics,sidFor};
