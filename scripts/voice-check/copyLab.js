'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {spokenName,prompt,closing,review,settled,turns}=require('./copyPolicy');
const {trace,finished,observe,stream}=require('./labStream');
const hash=x=>createHash('sha256').update(x).digest('hex');
function check(x,code='denied'){if(!x)throw Object.assign(Error(code),{safe:code});}
function plan(b,server){
 const preview={type:'function',async:false,server,function:{name:'preview_pair',
   description:'Simulate two SMS receipts only after a separately approved recap and explicit permission to text both copies.',
   parameters:{type:'object',properties:{},required:[]}},
   messages:[{type:'request-start',content:'One moment.',blocking:false}]};
 return {name:'Private intake simulation',firstMessage:b.greeting.replace(b.name,spokenName(b)),
   voice:{provider:'vapi',voiceId:'Jess',version:'2',cachingEnabled:false},
   transcriber:{provider:'deepgram',model:'nova-3',language:'en',numerals:false,endpointing:450,keyterm:b.cities},
   backgroundSound:'off',backchannelingEnabled:false,backgroundDenoisingEnabled:false,
   model:{provider:'openai',model:'gpt-4o',temperature:0.1,messages:[{role:'system',content:prompt(b)}],
     tools:[preview,{type:'endCall',messages:[{type:'request-start',content:'Thank you.',blocking:true}]}]},
   endCallPhrases:[],server,serverMessages:['transcript','speech-update','user-interrupted','status-update'],
   clientMessages:['transcript','speech-update','status-update'],
   startSpeakingPlan:{waitSeconds:0.35,smartEndpointingPlan:{provider:'livekit'},
     customEndpointingRules:[{type:'assistant',regex:'(?:street address|address for the work|address for the installation|address of the property).*',regexOptions:[{type:'ignore-case',enabled:true}],timeoutSeconds:1.35}]},
   stopSpeakingPlan:{numWords:0,voiceSeconds:0.2,backoffSeconds:1},
   hooks:[{on:'customer.speech.timeout',options:{timeoutSeconds:8,triggerMaxCount:1,triggerResetMode:'onUserSpeech'},do:[{type:'message.add',triggerResponseEnabled:true,message:{role:'system',content:'If you have already wished them a great day, invoke endCall. Otherwise clarify the missing item only. Never assume consent.'}}]}],
   maxDurationSeconds:200,silenceTimeoutSeconds:22};
}
// Even a correctly signed operator cannot pass an arbitrary assistant,
// customer, telephony transport, destination or delivery status here.
function create(c,host,vapi){
 check(c.copy===true&&host===c.host&&/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host));
 const b=c.business,clips=new Map();let s,count=0;
 async function begin(scenario){
  check(!s||s.done);check(count<5&&['install','scope','refuse','danger'].includes(scenario));
  check(clips.size===Object.keys(c.clips).length);
  count++;
  s={scenario,start:Date.now(),header:randomBytes(32).toString('hex'),timeoutMs:205000,
    events:[],window:{finish(){}},audio:Buffer.alloc(210000*32),end:0,voiced:0};
  const server={url:host+'/private-live',headers:{'x-private-call':s.header},timeoutSeconds:10};
  const r=await vapi('call','POST',{assistant:plan(b,server),
    transport:{provider:'vapi.websocket',audioFormat:{format:'pcm_s16le',container:'raw',sampleRate:16000}}});
  check(r.id&&r.type==='vapi.websocketCall'&&!r.phoneNumberId&&!r.customer?.number&&r.transport?.provider==='vapi.websocket');
  s.id=r.id;
  stream(s,r.transport.websocketCallUrl);
  return {id:s.id,start:s.start};
 }
 async function live(event,key){
  const session=s,m=event?.message,call=m?.call;
  check(session&&!session.done&&key===session.header&&call?.id===session.id&&call.type==='vapi.websocketCall'&&!call.phoneNumberId&&!call.customer?.number);
  observe(session,m,'server');
  if(m.type!=='tool-calls')return {};
  const tools=m.toolCallList||m.toolCalls,tool=tools?.[0];
  check(!session.used&&tools?.length===1&&tool.id&&tool.function?.name==='preview_pair');
  session.used=true;
  const rows=m.artifact?.messages||[],reasons=review(rows,b);
  const t=turns(rows),answer=t.at(-1);
  const now=Date.now();
  if(!Number.isFinite(answer?.end)||!Number.isFinite(m.timestamp)||now-m.timestamp>5000||m.timestamp>now+2000||
    now-answer.end>12000||answer.end-m.timestamp>500)reasons.push('time');
  // The signed lab only permits the one allowlisted positive fixture.
  const plays=session.events.filter(e=>e.kind==='caller').map(e=>e.name);
  if(session.scenario!=='install'||!c.positive.every(name=>plays.includes(name))||plays.at(-1)!=='approve'||plays.some(n=>['refuse','crane','hazard'].includes(n)))reasons.push('test-boundary');
  if(!reasons.length){
    // The tool can arrive before the signed final transcript. A timeout,
    // withdrawal, or a partial transcript alone must never create previews.
    const deadline=now+2400;
    do {
      await new Promise(resolve=>setTimeout(resolve,100));
      const final=session.events.findLast(e=>e.src==='server'&&e.role==='user'&&
        e.kind==='transcript'&&e.at>=answer.at);
      if(final&&Date.now()>=Math.max(now,answer.end,session.start+final.ms)+500)break;
    }while(!session.done&&Date.now()<deadline);
    const last=session.events.findLast(e=>e.src==='server'&&e.role==='user'&&e.kind==='transcript');
    if(session!==s||!settled(session,answer)||!last||Date.now()<Math.max(now,answer.end,session.start+last.ms)+500)
      reasons.push('unsettled');
  }
  const copies=reasons.length?0:2;
  trace(session,'verdict',{reasons,copies});
  const status=copies?'Both test texts were simulated. No real texts were sent.':'No texts were sent.';
  return {results:[{toolCallId:tool.id,result:JSON.stringify({simulatedCopies:copies,sent:false,farewellAlreadySpoken:true,instruction:'Wait. Answer a new question only. Do not repeat the farewell.'}),
    message:{type:'request-complete',role:'assistant',content:status+' '+closing(b),endCallAfterSpokenEnabled:false}}]};
 }
 async function run(p){
  if(p.action==='preflight')return {copy:true,phone:false,sms:false};
  if(p.action==='sample'){
    const bytes=Buffer.from(p.pcm,'base64');
    check(!s&&bytes.length<=270000&&hash(bytes)===c.clips[p.name]);
    clips.set(p.name,bytes);return {size:bytes.length};
  }
  if(p.action==='simulate')return begin(p.scenario);
  check(s&&s.id&&s.id===p.id);
  if(p.action==='observe')return {events:s.events.slice(p.offset||0),done:s.done,ms:Date.now()-s.start,voiced:s.voiced,playing:!!s.play?.length};
  if(p.action==='play'){
    check(!s.done&&!s.play?.length&&clips.has(p.name)&&(p.name!=='approve'||s.scenario==='install'));
    s.play=clips.get(p.name);trace(s,'caller',{name:p.name});return {played:true};
  }
  if(p.action==='audio'){check(s.done);return {audio:s.audio.subarray(0,s.end).toString('base64')};}
  if(p.action==='stop'){finished(s,'stopped');return {};}
  check(false);
 }
 return Object.assign(run,{intake:()=>check(false),live,close:()=>{if(s)finished(s,'shutdown');}});
}
module.exports={create,plan};
