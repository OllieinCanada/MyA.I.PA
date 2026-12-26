'use strict';
// Temporary signed reader. Only GET requests, with call references and times
// supplied in the digest-pinned manifest. No raw logs or provider URLs leave it.
const crypto=require('node:crypto');
const zlib=require('node:zlib');
function check(ok,safe='binding'){if(!ok)throw Object.assign(Error('held'),{safe});}
async function get(url,headers={}){
  const r=await fetch(url,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(16000)});
  check(r.ok,'read-'+r.status);
  return r;
}
function events(data){
  if(data[0]===31&&data[1]===139)data=zlib.gunzipSync(data,{maxOutputLength:48000000});
  const counts={},rows=[],keys={};
  for(const line of data.toString().split('\n')){
    let x;try{x=JSON.parse(line);}catch{continue;}
    const a=x?.attributes,e=a?.event;
    if(!/^[A-Za-z][._a-zA-Z0-9-]{1,76}$/.test(e||''))continue;
    counts[e]=(counts[e]||0)+1;
    if(!/drift|requestFailed|call.started|transportDisconnected|recording|requestSucceeded|transcrib|speech|endpoint|vad|silence|audio|interrupt|noise|pipeline|transport|websocket|latency/i.test(e))continue;
    keys[e]??=Object.keys(a).filter(k=>/^[A-Za-z][a-zA-Z0-9_.-]{1,44}$/.test(k)&&!/credential|secret|token|header|key|url/i.test(k)).slice(0,32);
    const detail={e,t:typeof x.time==='number'?x.time:Date.parse(x.time||x.timestamp)};
    for(const k of ['channel','role','status','type','speaker','provider']){
      if(typeof a[k]==='string'&&/^[a-zA-Z0-9_.-]{1,25}$/.test(a[k]))detail[k]=a[k];
    }
    for(const [k,v] of Object.entries(a)){
      if(/^(text|transcript|input|message|originalTranscript|output)$/i.test(k)&&typeof v==='string')detail[k+'Chars']=v.length;
      if(/(tim|delay|volum|audio|duration|start|end|confiden|final|latency|noise|packet|vad|byte|frame|sample|interim|rate|level|probab|silence|drift|statusCode|errorCode|jitter|lag|offset|delta|clock|elapsed|gap|delay|expected|actual)/i.test(k)&&
        /^(?!.*(?:key|token|secret))[a-zA-Z0-9_.-]{1,40}$/i.test(k)&&['boolean','number'].includes(typeof v))detail[k]=v;
    }
    for(const k of ['statusCode','responseStatusCode','status','code']){
      if(typeof a[k]==='number')detail[k]=a[k];
    }
    if(e==='serverMessage.requestFailed'){
      const why=String(a.error?.message||a.error||'');
      detail.reason=/timeout|timed out/i.test(why)?'timeout':/403|forbidden/i.test(why)?'forbidden':/404/i.test(why)?'not-found':'other';
    }
    if(rows.length<3800)rows.push(detail);
  }
  return {counts,rows,keys};
}
function metrics(v,depth=0){
  if(depth>7)return;
  if(typeof v==='number'||typeof v==='boolean')return v;
  if(!v||typeof v!=='object')return;
  const out={};
  for(const [k,val] of Object.entries(v)){
    if(!/^[a-z_0-9]{1,48}$/i.test(k)||/number|name|ip_address|sid|token|phone|address|carrier_name|key/i.test(k))continue;
    const m=metrics(val,depth+1);
    if(m!==undefined)out[k]=m;
  }
  if(Object.keys(out).length)return out;
}
async function carrier(c,item,env){
  const sid=env.TWILIO_ACCOUNT_SID;
  const auth={Authorization:'Basic '+Buffer.from(sid+':'+env.TWILIO_AUTH_TOKEN).toString('base64')};
  const params=new URLSearchParams({'StartTime>':new Date(Date.parse(item.start)-20000).toISOString().slice(0,19)+'Z',
    'StartTime<':new Date(Date.parse(item.start)+3000).toISOString().slice(0,19)+'Z',PageSize:20});
  const {calls}=await (await get('https://api.twilio.com/2010-04-01/Accounts/'+sid+'/Calls.json?'+params,auth)).json();
  const target=calls.filter(r=>r.account_sid===sid&&r.direction==='outbound-api'&&r.status==='completed'&&
    Math.abs(Date.parse(r.start_time)-Date.parse(item.start))<=20000&&Number(r.duration)===item.duration&&
    crypto.createHash('sha256').update(r.from+'|'+r.to).digest('hex')===c.binding);
  check(target.length===1&&/^CA[a-f0-9]{32}$/i.test(target[0].sid),'carrier-match');
  const r=target[0];
  const data={duration:r.duration,start:r.start_time,end:r.end_time};
  try{
    const v=await (await get('https://insights.twilio.com/v1/Voice/'+r.sid+'/Summary',auth)).json();
    check(v.account_sid===sid&&v.call_sid===r.sid);
    Object.assign(data,{state:v.processing_state,edge:metrics(v.carrier_edge),properties:metrics(v.properties),
      tags:v.tags?.filter(x=>/^[a-z_ -]{1,48}$/i.test(x))});
  }catch(e){data.insights=e.safe||'unavailable';}
  return data;
}
function create(c,host,env){
  check(host==='https://'+env.RENDER_EXTERNAL_HOSTNAME&&host===c.host&&c.items.length===2);
  return async p=>{
    if(p.action==='preflight')return {readOnly:true,limit:2};
    check([0,1].includes(p.index)&&['customer','assistant','stereo','log','carrier'].includes(p.action),'scope');
    const item=c.items[p.index];
    if(p.action==='carrier')return carrier(c,item,env);
    check(/^[a-f0-9-]{36}$/.test(item.id));
    const call=await (await get('https://api.vapi.ai/call/'+item.id,{Authorization:'Bearer '+env.VAPI_API_KEY})).json();
    check(call.id===item.id&&call.status==='ended'&&call.startedAt===item.start&&call.type==='vapi.websocketCall'&&
      call.transport?.provider==='vapi.websocket'&&!call.phoneNumberId&&!call.assistantId&&!call.customer?.number&&
      call.assistant?.name==='Firstry V2.2 isolated voice QA','call-binding');
    const kind=p.action,log=kind==='log';
    const u=new URL(call.artifact['presigned'+kind[0].toUpperCase()+kind.slice(1)+'Url']);
    check(u.protocol==='https:'&&u.hostname.endsWith('.r2.cloudflarestorage.com')&&!u.username&&!u.password&&!u.port,'store');
    const r=await get(u);
    check(Number(r.headers.get('content-length'))<30000000,'size');
    const b=Buffer.from(await r.arrayBuffer());
    check(b.length<30000000&&b.length>1000,'size');
    if(log)return events(b);
    check(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WAVE','format');
    return {audio:b.toString('base64'),digest:crypto.createHash('sha256').update(b).digest('hex')};
  };
}
module.exports={create};
