'use strict';
// Opt-in only, in the existing signed, transient WebSocket lab. No caller
// audio on the independent samples. Full calls keep all prior validation.
const {trace}=require('./labStream');
const lines=['Thank you.','Thanks again.','Goodbye.','Thank you for calling.','Thank you!','Thanks.'];
const profiles={jess:['Jess','2'],mia:['Mia','2'],leo:['Leo','2'],legacy:['Jess','1']};
const options=new Map();
for(const [key,[voiceId,version]] of Object.entries(profiles)){
  for(const [index,content] of lines.entries()){
    for(const path of ['first','say','service2','install1']){
      if(key!=='jess' && index>1)continue;
      for(const repeat of [1,2,3]){
        const label='21A'+path+'-'+key+'-'+index+'-'+repeat;
        options.set(label,{voiceId,version,content,path,direct:path==='say'||path==='first'});
      }
    }
  }
}
function select(c){
  if(c.evidenceOnly===true){
    if(!Array.isArray(c.history)||!c.history.length||c.history.length>32||
      c.history.some(id=>!/^[a-f0-9-]{36}$/.test(id)))throw Error('invalid history');
    return new Map();
  }
  if(!Array.isArray(c.samples)||!c.samples.length||c.samples.length>45||
    c.samples.some(n=>!options.has(n)))throw Error('invalid study');
  return new Map(c.samples.map(n=>[n,options.get(n)]));
}
function apply(a,sample){
  const {voiceId,version,content,path,direct}=sample;
  if(a.voice.provider!=='vapi'||a.voice.cachingEnabled!==false)throw Error('voice mismatch');
  a.voice={...a.voice,voiceId,version};
  if(!direct)return;
  // A fixture supplies only silence. Disconnect the tool path altogether.
  a.name='Firstry V2.1 closing QA';
  delete a.server;
  a.serverMessages=[];
  a.model={provider:a.model.provider,model:a.model.model,messages:[{role:'system',content:'Remain silent.'}]};
  a.maxDurationSeconds=30;
  a.silenceTimeoutSeconds=17;
  if(path==='first')a.firstMessage=content;
  else {delete a.firstMessage;a.firstMessageMode='assistant-waits-for-user';}
}
function finalMessage(s,receipt){
  if(receipt.result!=='DONE')return;
  const m=receipt.message;
  if(s.sample.direct||m?.type!=='request-complete'||m.role!=='assistant'||
     m.content!==lines[0]||m.endCallAfterSpokenEnabled!==true)throw Error('unexpected closing');
  trace(s,'closing',{original:m.content,content:s.sample.content,end:true});
  m.content=s.sample.content;
}
// No log URLs, secrets, headers, tool arguments, or raw log messages
// returned. Only previously signed synthetic sessions, after they end.
async function evidence(id,vapi){
  const call=await vapi('call/'+id);
  const a=call.assistant;
  if(call.id!==id||call.status!=='ended'||call.type!=='vapi.websocketCall'||call.customer?.number||
    call.assistantId||call.phoneNumberId||call.transport?.provider!=='vapi.websocket'||
    !['Firstry V2.1 closing QA','Firstry V2.1 isolated voice QA','Firstry V2 isolated voice QA'].includes(a?.name))
    throw Error('call mismatch');
  const result={id,voice:a.voice.voiceId,version:a.voice.version,cached:a.voice.cachingEnabled,
    endedReason:call.endedReason,turns:call.artifact?.messages?.filter(m=>m.role==='bot').slice(-1).map(m=>m.message),
    callsToTools:call.artifact?.messages?.filter(m=>m.role==='tool_calls').length};
  try{
    const u=new URL(call.artifact.presignedLogUrl);
    if(u.protocol!=='https:'||!u.hostname.endsWith('.r2.cloudflarestorage.com')||u.username||u.password)return result;
    const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!r.ok||Number(r.headers.get('content-length'))>12000000)return {...result,log:r.status};
    let b=Buffer.from(await r.arrayBuffer());
    if(b[0]===31&&b[1]===139)b=require('node:zlib').gunzipSync(b,{maxOutputLength:24000000});
    return {...result,...summarize(b.toString('utf8'))};
  }catch{return {...result,log:'unavailable'};}
}
// Some call log versions store a tool response in a nested array or
// serialized JSON. Return only the expected literal, never other text.
function receiptFacts(input,depth=0,out={}){
  if(depth>7||input==null)return out;
  if(typeof input==='string'){
    const s=input.trim();
    if(lines.includes(s))out.line=s;
    if(s==='DONE')out.done=true;
    if(/STIHL|divide that|play size|USA and then/i.test(s))out.extraWords=true;
    if(s==='request-complete')out.requestComplete=true;
    if(/^[{[]/.test(s)&&s.length<64000)try{receiptFacts(JSON.parse(s),depth+1,out);}catch{}
  }else if(Array.isArray(input)){
    for(const value of input.slice(0,4))receiptFacts(value,depth+1,out);
  }else if(typeof input==='object'){
    const fields=Object.keys(input).filter(k=>/^[a-zA-Z0-9_.-]{1,64}$/.test(k)&&!/credential|header|secret|token|auth/i.test(k));
    out.fields=[...new Set([...(out.fields||[]),...fields])].slice(0,30);
    for(const k of ['results','result','output','toolCallResult','toolCallResults','toolResult','toolResults','response','responseBody','body','data','message','messages','content','text','type','value'])
      receiptFacts(input[k],depth+1,out);
    if(input.endCallAfterSpokenEnabled===true)out.endAfter=true;
  }
  return out;
}
function summarize(text){
  const events=[],counts={},delivery=[];
  for(const line of text.split(/\r?\n/)){
    let e,row;try{row=JSON.parse(line);e=row.attributes;}catch{continue;}
    if(!/^[a-zA-Z][a-zA-Z0-9_.-]{1,85}$/.test(e?.event||''))continue;
    counts[e.event]=(counts[e.event]||0)+1;
    if(e.event==='serverMessage.requestSucceeded'){
      const facts=receiptFacts(e.responseBody||e.response||e.results);
      if(facts.line||facts.done||facts.requestComplete)delivery.push(facts);
    }
    if(!/voice|speech|tts|synth|cache|sayQueue|tool\.completed|model\.responseSucceeded|transcriber\.finalTranscript|tool.*(result|succe)/i.test(e.event))continue;
    if(e.event.includes('finalTranscript')&&e.channel!=='assistant')continue;
    const detail={event:e.event,keys:Object.keys(e).filter(k=>/^[a-zA-Z0-9_.-]{1,64}$/.test(k)).slice(0,40)};
    for(const k of ['provider','voiceProvider','voiceId','model','channel','cacheHit','cached','duration','textLength','characterCount','audioDuration','latency','timeToFirstByte','audioDurationMs']){
      if(typeof e[k]==='number'||typeof e[k]==='boolean'||typeof e[k]==='string'&&/^[a-zA-Z0-9_.-]{1,28}$/.test(e[k]))detail[k]=e[k];
    }
    for(const k of ['text','inputText','content','completionText','transcript','message','input','originalText','formattedText']){
      if(typeof e[k]==='string'){
        detail[k+'Chars']=e[k].length;
        if(lines.includes(e[k].trim()))detail[k]=e[k].trim();
        if(/STIHL|divide that|play size|USA and then/i.test(e[k]))detail.extraWords=true;
      }
    }
    if(e.event==='assistant.tool.completed')detail.receipt=receiptFacts(e.results);
    if(e.event==='pipeline.sayQueuePush'||e.event==='assistant.tool.completed'){
      // Only compare to the approved lines. Do not export raw event data.
      for(const [key,v] of Object.entries(e)){
        if(!/^[a-zA-Z0-9_.-]{1,64}$/.test(key)||/header|url|token|secret|auth|request|credential/i.test(key))continue;
        if(typeof v==='boolean'||typeof v==='number')detail[key]=v;
        if(typeof v==='object'&&v!==null&&!Array.isArray(v))detail[key+'Keys']=Object.keys(v).filter(k=>/^[a-zA-Z0-9_.-]{1,64}$/.test(k)).slice(0,15);
        if(typeof v==='string'){
          if(lines.includes(v.trim()))detail[key]=v.trim();
          else if(/thank you|thanks again/i.test(v))detail[key+'HasClosing']=true;
          if(/content|speech|message|input|words|payload|text|utterance/i.test(key))detail[key+'Chars']=v.length;
          if(['text','content','message','say','utterance','textToSpeak','textToSay','result','response','speech'].includes(key))detail[key+'Length']=v.length;
          if(/STIHL|divide that|play size|USA and then/i.test(v))detail.extraWords=true;
        }
        if(['say','message','result','speech','response'].includes(key)){
          let body=v;
          if(typeof v==='string'&&v.startsWith('{'))try{body=JSON.parse(v);}catch{}
          const t=body?.results?.[0]?.message?.content??body?.message?.content??body?.content??body?.text;
          if(typeof t==='string'&&lines.includes(t.trim()))detail.line=t.trim();
        }
      }
      if(typeof row.body==='string'){
        detail.bodyChars=row.body.length;
        detail.hasThanks=/thank you|thanks again/i.test(row.body);
        detail.hasExtra=/STIHL|divide that|play size|USA and then/i.test(row.body);
        const end=lines.find(x=>row.body.trim().endsWith(x));
        if(end)detail.logEndsIn=end;
      }
    }
    events.push(detail);
  }
  return {counts,delivery:delivery.slice(-2),events:events.slice(-30)};
}
module.exports={select,apply,finalMessage,evidence,summarize};
