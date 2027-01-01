'use strict';
// Ephemeral private operator. Health checks, inbound events, builds and
// restarts cannot dial or send. The operator signs each separate action.
const http = require('node:http');
const crypto = require('node:crypto');
const pins = require('./pins.json');
const {reviewOnly}=require('./recording');
const {loadDirectory,checkEvent}=require('./directory');
const {createWindow,publicMessages}=require('./inCall');
const hash = x => crypto.createHash('sha256').update(x).digest('hex');
const normalize = x => String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function check(ok, code) {
  if (!ok) throw Object.assign(new Error('check failed'),{safe:code});
}
async function api(url, options, kind) {
  const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(9500)});
  const value=await r.json().catch(()=>null);
  if(kind==='voice-call-POST'&&r.status===400&&!value?.id&&
    pins.firstryHybrid===true&&/Firstry V2\.[24] isolated voice QA/.test(options.body)){
    // Return only allowlisted categories. Provider errors can echo payloads.
    check(false,require('./firstryTurn22').validationError(value));
  }
  const code=Number.isInteger(value?.code)?'-'+value.code:'';
  check(r.ok && value,kind+'-'+r.status+code);
  return value;
}
function providers(env) {
  const sid=env.TWILIO_ACCOUNT_SID;
  check(/^AC[0-9a-f]{32}$/i.test(sid||'') && env.TWILIO_AUTH_TOKEN && env.VAPI_API_KEY,'missing-bindings');
  const twilio=async (resource,params={},send=false)=>{
    const query=new URLSearchParams(params);
    const path='https://api.twilio.com/2010-04-01/Accounts/'+sid+'/'+resource+'.json';
    const options={headers:{Authorization:'Basic '+Buffer.from(sid+':'+env.TWILIO_AUTH_TOKEN).toString('base64')}};
    if(send)Object.assign(options,{method:'POST',body:query});
    return api(path+(send?'':'?'+query),options,'sms-'+resource.split('/')[0]);
  };
  return {sid,twilio,vapi:voiceProvider(env)};
}
function voiceProvider(env){
  return (resource,method='GET',body)=>api('https://api.vapi.ai/'+resource,{
    method,headers:{Authorization:'Bearer '+env.VAPI_API_KEY,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined
  },'voice-'+resource.split('/')[0]+'-'+method);
}
// Providers can add default fields (for example a generated hook name).
// Compare every pinned field, including action counts and their order.
function matchesPlan(actual,expected) {
  if(Array.isArray(expected))return Array.isArray(actual) && actual.length===expected.length &&
    expected.every((item,i)=>matchesPlan(actual[i],item));
  if(expected && typeof expected==='object')return !!actual && Object.keys(expected).every(k=>matchesPlan(actual[k],expected[k]));
  return actual===expected;
}
async function checkInbound(c,sid,twilio) {
  const history=await twilio('Messages',{From:c.to,To:c.from,PageSize:100});
  check(Array.isArray(history.messages),'sms-history');
  for(const row of history.messages){
    check(row.account_sid===sid && row.from===c.to && row.to===c.from &&
      row.direction==='inbound' && typeof row.body==='string' && row.body.trim(),'sms-history-unknown');
    const words=normalize(row.body);
    check(!/\b(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout|opt out|no (more )?(texts?|messages?|sms)|(do not|don t|never) (text|send|message|contact))\b/.test(words),'sms-opt-out');
    if(['start','unstop'].includes(words))return;
  }
  check(!history.next_page_uri,'sms-history-partial');
}
function operator(c,host,{sid,twilio,vapi},directoryBytes) {
  const book=loadDirectory(c,directoryBytes);
  check(/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host),'bad-host');
  check([c.assistant,c.prior,c.phone,...c.toolIds].every(x=>uuid.test(x)) &&
    [c.from,c.to].every(x=>/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(x)) && c.from!==c.to,'bad-binding');
  const route=host+'/events';
  const firstry=c.firstry===true ? require('./firstryLive') : null;
  if(!firstry)check(c.hooks?.length===2 && c.hooks[0].on==='assistant.speech.interrupted' &&
    c.hooks[1].on==='customer.speech.timeout' && c.hooks[1].options?.triggerMaxCount===1 &&
    c.hooks.every((h,i)=>h.do?.length===1 && h.do[0].type==='message.add' &&
      h.do[0].triggerResponseEnabled===Boolean(i) && h.do[0].message?.role==='system') &&
    c.start?.customEndpointingRules?.length===1 && c.stop?.interruptionPhrases?.includes('no') &&
    !c.stop.interruptionPhrases.includes('yep') && c.stop.acknowledgementPhrases?.includes('okay') &&
    c.stop.interruptionPhrases.includes('stop') && !c.stop.acknowledgementPhrases?.includes('yes'),'invalid-recovery');
  const claims=[];
  const live=firstry?firstry.create(c,host,claims,checkBinding):c.inCallSms===true?createWindow(c,host,book,claims,checkBinding):null;
  let ready=false,attempted=false,callId,issuedAt,proof,consentExpires=0;
  async function appCheck(p) {
    check(p.appEnabled===true && Number.isSafeInteger(p.checkedAt) &&
      p.checkedAt<=Date.now()+3000 && Date.now()-p.checkedAt<22000,'app-check-required');
  }
  const noStop=()=>checkInbound(c,sid,twilio);
  async function verifySms() {
    const data=await twilio('IncomingPhoneNumbers',{PhoneNumber:c.from,PageSize:2});
    const n=data.incoming_phone_numbers?.[0];
    check(data.incoming_phone_numbers?.length===1 && n.account_sid===sid &&
      n.phone_number===c.from && n.capabilities?.sms===true && n.capabilities?.voice===true,'sender-unverified');
    await noStop();
  }
  function assistant(a) {
    check(a.id===c.assistant && a.name===c.name && a.firstMessage===c.first &&
      a.model?.provider==='openai' && a.model.model==='gpt-4o' &&
      a.model.messages?.length===1 && hash(a.model.messages[0].content)===c.prompt &&
      JSON.stringify(a.model.toolIds)===JSON.stringify(c.toolIds) && !a.model.tools?.length &&
      !a.model.toolRefs?.length && !a.serverUrl && (!a.server?.url || a.server.url===route),'unsafe-assistant');
  }
  async function verifyVoice(configure){
    const [prior,line,a,...tools]=await Promise.all([
      vapi('call/'+c.prior),vapi('phone-number/'+c.phone),vapi('assistant/'+c.assistant),
      ...c.toolIds.map(id=>vapi('tool/'+id))]);
    check(prior.id===c.prior && prior.type==='outboundPhoneCall' && prior.status==='ended' &&
      prior.customer?.number===c.to,'unverified-destination');
    check(line.id===c.phone && line.status==='active' && line.number===c.from && line.provider==='twilio' &&
      !line.assistantId && !line.squadId && !line.workflowId,'line-changed');
    assistant(a);
    if(firstry)return live.plan(a,tools);
    for(const [i,t] of tools.entries()){
      if(i===1 && c.fastClose===true){
        check(book && t.id===c.toolIds[i] && t.type==='function' && t.function?.name===c.stage &&
          !t.async && t.server?.url===host+'/intake' && !t.serverUrl &&
          t.function.parameters?.properties?.workDetailsConfirmed?.type==='boolean' &&
          matchesPlan(t.messages,[{type:'request-start',content:'',blocking:false},
            {type:'request-complete',role:'assistant',content:'Thank you for calling. Goodbye.',endCallAfterSpokenEnabled:true}]) &&
          t.messages.every(m=>!m.conditions?.length&&!m.contents?.length),'closing-tool-changed');
        continue;
      }
      if(i===0 && book){
        check(t.id===c.toolIds[i] && t.type==='function' && t.function?.name===c.check &&
          t.async!==true && t.server?.url===host+'/intake' && !t.serverUrl &&
          t.function.parameters?.properties?.nameUncertain?.type==='boolean','intake-tool-changed');
        continue;
      }
      check(t.type==='code' && t.id===c.toolIds[i] && !t.server?.url && !t.serverUrl &&
        t.function?.name===[c.check,c.stage][i] && hash(t.code)===c.tools[i],'tool-changed');
    }
    if(c.speech){
      check(c.speech.provider==='deepgram' && c.speech.model==='nova-3' &&
        a.transcriber?.provider===c.speech.provider && a.transcriber?.model===c.speech.model,'transcriber-changed');
    }
    let saved=a;
    if(configure && !live){
      await vapi('assistant/'+c.assistant,'PATCH',{serverMessages:[],server:{url:route},
        backgroundSound:'off',maxDurationSeconds:300,stopSpeakingPlan:c.stop,startSpeakingPlan:c.start,hooks:c.hooks,
        ...(c.speech?{transcriber:c.speech}:{}),
        endCallPhrases:[c.assistantEnd]});
      saved=await vapi('assistant/'+c.assistant);
      assistant(saved);
    }
    check(matchesPlan(saved.endCallPhrases,[c.assistantEnd]) && !saved.endCallMessage,'closing-mismatch');
    if(c.speech)check(matchesPlan(saved.transcriber,c.speech),'recognition-mismatch');
    check(matchesPlan(saved.stopSpeakingPlan,c.stop),'stop-plan-mismatch');
    check(matchesPlan(saved.startSpeakingPlan,c.start),'endpointing-mismatch');
    check(matchesPlan(saved.hooks,c.hooks),'recovery-hooks-mismatch');
    check(saved.backgroundSound==='off' && saved.server?.url===route && Array.isArray(saved.serverMessages) &&
      saved.serverMessages.length===0 && saved.maxDurationSeconds===300,'event-isolation-unverified');
    return live?.plan(saved,tools[1]);
  }
  function checkBinding(call) {
    check(call.id===callId && call.type==='outboundPhoneCall' &&
      call.assistantId===c.assistant && call.phoneNumberId===c.phone && call.customer?.number===c.to,'call-binding');
  }
  async function readCall(){
    check(uuid.test(callId),'no-call');
    const call=await vapi('call/'+callId);
    checkBinding(call);
    const {id,type,assistantId,phoneNumberId,status,endedReason,startedAt,endedAt}=call;
    if(status!=='ended')return {status};
    const messages=publicMessages(call.artifact?.messages);
    return {id,type,assistantId,phoneNumberId,status,endedReason,startedAt,endedAt,
      customer:{number:c.to},artifact:{messages}};
  }
  function bindProof(call){
    if(live)check(call && call===live.current() && call.status==='in-progress' &&
      call.liveStage.time>=issuedAt && !call.endedAt,'inactive-stage');
    else check(call.status==='ended' && (['assistant-ended-call','customer-ended-call','assistant-said-end-call-phrase'].includes(call.endedReason) || (c.fastClose===true && call.endedReason==='assistant-ended-call-after-message-spoken')) &&
      Date.parse(call.startedAt)>=issuedAt-5000 && Date.now()-Date.parse(call.endedAt)<60000,'ineligible-call');
    const rows=call.artifact.messages;
    const stages=rows.filter(m=>m.toolCalls?.some(t=>t.function.name===c.stage));
    check(stages.length===1,'no-single-stage');
    const idx=rows.indexOf(stages[0]),answer=rows[idx-1],question=rows[idx-2];
    // Firstry can wait through a premature tool call. Only the private
    // snapshot handler can bind a later reply, after final corroboration.
    const late=firstry && call.liveStage.snapshotAt>=answer?.endTime &&
      call.liveStage.confirmation?.settledAt>=call.liveStage.snapshotAt+500 &&
      stages[0].time>=question?.endTime && answer?.time>=stages[0].time;
    const matchesOffer=r=>['assistant','bot'].includes(r?.role)&&(firstry?
      require('./firstryPlayback').same(c.permission,r.message||r.content):
      ['two texts','2 texts','2 text'].some(words=>normalize(c.permission.replace('two texts',words))===normalize(r.message||r.content)));
    const clarified=firstry&&c.hybridPhone===true&&call.liveStage?.clarified===true;
    check((clarified?matchesOffer(rows[idx-4])&&rows[idx-3]?.role==='user'&&
      ['assistant','bot'].includes(question?.role)&&normalize(question.message||question.content)===normalize(firstry.clarifyAsk):
      matchesOffer(question))
      && answer?.role==='user' && answer.time>=question.endTime && (answer.time<stages[0].time || late) && (live || answer.endTime<=stages[0].time+100),'incomplete-permission');
    if(live)check(idx===rows.length-1 && stages[0].toolCalls[0].id===call.liveStage.toolCallId &&
      stages[0].time<=call.liveStage.time && (answer.endTime<=stages[0].time ||
        (call.liveStage.confirmation?.settledAt>=answer.endTime+300 &&
         call.liveStage.confirmation.settledAt<=Date.now())),'premature-tool');
    // A provisional event cannot authorize sending before the full reply.
    if(!live && answer.endTime>stages[0].time){
      const id=stages[0].toolCalls[0].id;
      const replies=rows.slice(idx+1).filter(m=>m.role==='tool_call_result' && id && m.toolCallId===id);
      check(replies.length===1 && replies[0].time>=answer.endTime,'premature-tool');
    }
    consentExpires=answer.endTime+60000;
    check(consentExpires>Date.now() && consentExpires<=Date.now()+63000,'expired-permission');
    return hash(JSON.stringify(call));
  }
  function intake(event){
    check(ready && attempted && callId && Date.now()-issuedAt<=330000,'inactive');
    return checkEvent(event,c,callId,book);
  }
  async function receipts(){
    return Promise.all(claims.map(async claim=>{
      const {id}=claim;
      if(!id)return {status:'unknown'};
      const r=await twilio('Messages/'+id);
      check(r.account_sid===sid && r.sid===id && r.to===c.to && r.from===c.from,'receipt-mismatch');
      // Receipt observation is an upper bound on carrier delivery time.
      // Never infer delivery from a successful POST, a date_sent or a queue.
      if(live && r.status==='delivered' && !r.error_code)claim.deliveredBy??=Date.now();
      return {status:r.status,code:r.error_code,...(live?{
        acceptedAt:claim.acceptedAt,deliveredBy:claim.deliveredBy}: {})};
    }));
  }
  // Give Twilio a short opportunity to confirm transmission. If the
  // receipt lookup stalls, use the verified POST responses for speech.
  function confirm(){
    const timer=setTimeout(()=>live.finish(),1200);
    receipts().then(rows=>live.finish(rows),()=>live.finish()).finally(()=>clearTimeout(timer));
  }
  async function run(p){
    switch(p.action){
      case 'preflight':
        check(!attempted,'used');
        await appCheck(p);
        await verifySms();
        await verifyVoice(true);
        ready=true;
        if(firstry)return {ready,isolated:true,smsCapable:true,priorVerified:true};
        return {ready,verified:['sms-capability','opt-out','voice','destination','gpt-4o','tools','private-events','interruption-recovery']};
      case 'directory-check': {
        check(ready && c.setupOnly===true && book,'setup-only');
        return {cities:book.cities.length,points:book.active,terms:c.speech.keyterm.length};
      }
      case 'dial': {
        check(ready && !attempted && c.setupOnly!==true,'blocked');
        const [,plan]=await Promise.all([verifySms(),verifyVoice(false)]);
        await appCheck(p);
        attempted=true;
        issuedAt=Date.now();
        const call=await vapi('call','POST',{assistantId:c.assistant,phoneNumberId:c.phone,customer:{number:c.to},
          assistantOverrides:plan||{serverMessages:[],server:{url:route},maxDurationSeconds:300}});
        check(uuid.test(call.id),'unknown-dial-outcome');
        callId=call.id;
        return {callId,issuedAt};
      }
      case 'watch': {
        check(firstry && attempted && callId,'not-dialed');
        const active=live.current();
        return {ready:!!active,reason:live.reason(),count:claims.length};
      }
      case 'pair': {
        check(firstry && !claims.length && live.current(),'no-proof');
        await appCheck(p);
        const evidence=bindProof(live.current());
        const result=[];
        for(let leg=0;leg<2;leg++){
          const receipt=await run({...p,action:'send',leg,proof:evidence,body:firstry.bodies[leg],expires:p.checkedAt+17000});
          result.push(receipt);
          if(!receipt.accepted)break;
        }
        return result;
      }
      case 'poll': {
        // Observe pending receipts during the final turn on signed polls.
        // A failed lookup never retries an SMS or delays the voice reply.
        const observe=live && claims.length===2 && claims.every(x=>x.accepted) &&
          claims.some(x=>!x.deliveredBy);
        const [call]=await Promise.all([readCall(),observe?receipts().catch(()=>null):null]);
        if(firstry){
          if(call.status==='ended')live.finish();
          return {status:call.status,endedAt:call.endedAt,endedReason:call.endedReason,reason:live.reason(),count:claims.length};
        }
        if(live){
          if(call.status!=='in-progress')live.finish();
          const active=live.current();
          if(active)return {status:call.status,call:active,issuedAt};
          // Never authorize the same two texts from a later end report.
          return {status:call.status,endedReason:call.endedReason,
            ...(call.status==='ended' && call.artifact.messages?.length?{completed:call,issuedAt}:{})};
        }
        if(call.status!=='ended')return {status:call.status};
        if(!call.artifact.messages?.length)return {status:'processing',endedReason:call.endedReason};
        return {status:'ended',call,issuedAt};
      }
      case 'hold':
        check(live && attempted,'inactive-stage');
        live.finish();
        return {held:true};
      case 'send': {
        // An operator signature is issued only after the local shared validator
        // accepts this exact transcript. No recipient is taken from a tool.
        check(Number.isInteger(p.leg) && p.leg===claims.length && p.leg<2 &&
          (p.leg===0 || claims[0].accepted),'duplicate-or-unknown');
        if(firstry)check(p.body===firstry.bodies[p.leg],'invalid-test-copy');
        check(typeof p.body==='string' && p.body.startsWith(c.qaLabel+' - '+(p.leg?'caller confirmation':'team copy')) &&
          p.body.endsWith('Reply STOP to opt out.') && p.body.length<=1600,'invalid-text');
        const [latest]=await Promise.all([readCall(),noStop()]);
        if(live)check(latest.status==='in-progress','call-no-longer-active');
        const evidence=live?live.current():latest;
        const current=bindProof(evidence);
        check(current===p.proof && (!proof || proof===current),'evidence-changed');
        proof=current;
        await appCheck(p);
        check(Date.now()<consentExpires && Date.now()<p.expires,'permission-expired');
        if(live)check(evidence===live.current(),'inactive-stage');
        const claim={accepted:false};
        claims.push(claim);
        const r=await twilio('Messages',{From:c.from,To:c.to,Body:p.body},true);
        check(/^SM[0-9a-f]{32}$/i.test(r.sid) && r.account_sid===sid && r.from===c.from && r.to===c.to &&
          !claims.some(v=>v.id===r.sid),'unverified-submission');
        claim.id=r.sid;
        claim.status=r.status;
        claim.code=r.error_code;
        claim.accepted=!claim.code && ['accepted','queued','sending','sent','delivered'].includes(r.status);
        if(live && claim.accepted){
          claim.acceptedAt=Date.now();
          if(r.status==='delivered')claim.deliveredBy=claim.acceptedAt;
        }
        if(live && live.current()){
          if(!claim.accepted)live.finish();
          else if(p.leg===1)confirm();
        }
        return {accepted:claim.accepted,status:r.status,code:r.error_code};
      }
      case 'recording':
        check(!firstry,'unavailable');
        check(uuid.test(callId),'no-call');
        return reviewOnly({...c,review:callId},vapi)({action:'preflight'});
      case 'receipts':return receipts();
      default:check(false,'unknown-action');
    }
  }
  // Webhooks never enter the signed control dispatcher.
  return Object.assign(run,{intake,close:()=>live?.finish(),live(event,key){
    check(live && ready && callId && Date.now()-issuedAt<=330000,'inactive');
    return live.event(event,key);
  }});
}

function makeServer(keys=pins,create=cfg=>operator(cfg.config,cfg.host,providers(process.env),cfg.directoryBytes),persistent){
  const boot=crypto.randomUUID(),seen=new Set();
  let inUse=false,run=persistent,closed=false;
  // Only a separately pinned, boot-created inbound lab may keep taking
  // calls after its operator key expires. Control requests still expire.
  const serving=()=>!closed&&(Date.now()<keys.until||!!persistent);
  const server=http.createServer(async(req,res)=>{
    const finish=(code,record)=>{
      res.writeHead(code,{'content-type':'application/json','cache-control':'private,no-store','x-content-type-options':'nosniff'});
      res.end(JSON.stringify(record));
    };
    if(run?.unavailable?.(req.url)){req.resume();return finish(503,{error:'unavailable'});}
    if(keys.firstryHybrid===true && serving() &&
       (req.method==='GET'||req.method==='HEAD') && run?.prompts?.serve(req.url,res,req.method==='HEAD'))return;
    if(keys.firstryHybrid===true && serving() && run?.thanks &&
       (req.method==='GET'||req.method==='HEAD') && req.url===run.thanks.path)
      return run.thanks.serve(res,req.method==='HEAD');
    if(req.method==='GET'&&req.url==='/wake'&&persistent&&serving()){
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
      return res.end('The Firstry test server is awake. You can dial the lab number from your registered phone.');
    }
    if(req.method==='GET' && req.url==='/health')return finish(200,{boot,now:Date.now(),...persistent?.regionStatus?.()});
    if(req.method==='POST'&&req.url==='/silent24/chat/completions'&&keys.firstryHybrid===true&&
       serving()&&run?.silent){
      req.resume();
      const stream=run.silent(req.headers['x-lab-session']);
      if(!stream)return finish(403,{});
      res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'});
      return res.end(stream);
    }
    // Read-only receipt events survive a cold start and cannot dispatch
    // operator commands, call a handset, or send another message.
    if(req.url.startsWith('/delivery25/')&&persistent?.delivery25&&serving())
      return persistent.delivery25(req,res);
    if(req.url.startsWith('/incoming24/')&&run?.inbound&&serving())
      return run.inbound(req,res);
    if(req.method==='POST' && req.url==='/events'){req.resume();return finish(200,{});}
    if(req.method==='POST' && ['/intake','/private-live'].includes(req.url) && serving() && run?.intake){
      try {
        const chunks=[];let size=0;
        for await (const chunk of req){size+=chunk.length;check(size<=512000,'size');chunks.push(chunk);}
        const event=JSON.parse(Buffer.concat(chunks));
        const result=req.url==='/intake'?run.intake(event):await run.live(event,req.headers['x-private-call']);
        return finish(200,result);
      }catch(e){
        if(keys.firstryHybrid===true&&e.safe==='lab-offline')return finish(503,{error:'unavailable'});
        return finish(403,{error:'invalid-intake'});
      }
    }
    if(closed || req.url!=='/control' || req.method!=='POST' || Date.now()>=keys.until)return finish(404,{});
    let locked=false;
    try{
      const parts=[];
      let size=0;
      for await (const chunk of req){size+=chunk.length;check(size<=560000,'size');parts.push(chunk);}
      const buf=Buffer.concat(parts);
      check(crypto.verify(null,buf,keys.publicKey,Buffer.from(req.headers['x-signature']||'','base64')),'invalid-signature');
      const p=JSON.parse(buf);
      check(p.boot===boot && Math.abs(Date.now()-p.at)<16000 && uuid.test(p.nonce) && !seen.has(p.nonce),'stale');
      check(!inUse,'busy');
      inUse=locked=true;
      seen.add(p.nonce);
      if(p.action==='close'){closed=true;run?.close?.();run=null;return finish(200,{closed:true});}
      if(p.action==='preflight' && (persistent||!run)) {
        check(hash(JSON.stringify(p.config))===keys.config,'invalid-target');
        if(!persistent)run=create(p);
      }
      check(run,'uninitialized');
      finish(200,await run(p));
    } catch(e){
      finish(409,{error:e.safe||'provider-unconfirmed'});
    } finally { if(locked)inUse=false; }
  });
  server.on('upgrade',(req,socket,head)=>{
    if(!serving()||!run?.upgrade)return socket.destroy();
    run.upgrade(req,socket,head);
  });
  return server;
}
module.exports={makeServer,operator};
function repeatLab(){
  if(!pins.repeat24)return;
  check(pins.firstryHybrid===true&&!pins.inboundRestore,'lab-profile');
  const host='https://'+process.env.RENDER_EXTERNAL_HOSTNAME;
  const api=providers(process.env);
  api.checkInbound=c=>checkInbound(c,api.sid,api.twilio);
  if(pins.repeat24.grimsbyTest){
    api.region=require('./niagaraDirectory25').start();
    api.secondCallerDigest=process.env.FIRSTRY_V26_SECOND_CALLER_SHA256;
  }
  return require('./repeatPhone24').create(pins.repeat24,host,api,process.env.TWILIO_AUTH_TOKEN);
}
if(require.main===module&&pins.inboundRestore&&Date.now()<pins.until+3600000){
  const host='https://'+process.env.RENDER_EXTERNAL_HOSTNAME;
  if(hash(host)===pins.inboundRestore.hostDigest){
    const api=providers(process.env);
    require('./inboundPhone24').create(pins.inboundRestore,host,api,process.env.TWILIO_AUTH_TOKEN,pins.until)
      .recover().catch(()=>console.warn('inbound24 restart check failed'));
  }
}
if(require.main===module)makeServer(pins,({config,host,directoryBytes})=>{
  if(pins.firstryHybrid===true){
    check(config.firstryHybrid===true && host==='https://'+process.env.RENDER_EXTERNAL_HOSTNAME,'lab-host');
    if(config.backend24===true&&config.incoming24){
      const api=providers(process.env);
      const {incoming24,...lab}=config;
      return require('./firstryLab24').create(lab,host,api.vapi,start=>
        require('./inboundPhone24').create(incoming24,host,api,process.env.TWILIO_AUTH_TOKEN,pins.until,start));
    }
    if(config.backend24===true)return require('./firstryLab24').create(config,host,voiceProvider(process.env));
    if(config.compareAudio23===true&&!config.handset)return require('./firstryBenchmark23').create(config,host,voiceProvider(process.env));
    if(config.handset){
      const api=providers(process.env);
      api.checkInbound=c=>checkInbound(c,api.sid,api.twilio);
      return require('./firstryLab').create(config,host,api.vapi,start=>
        require('./humanPhone22').create(config.handset,host,api,process.env.TWILIO_AUTH_TOKEN,pins.until,start));
    }
    if(config.independentPilot===true)return require('./firstryIndependent').create(config,host,voiceProvider(process.env));
    return require('./firstryLab').create(config,host,voiceProvider(process.env));
  }
  if(pins.firstry===true){
    check(config.firstry===true && host==='https://'+process.env.RENDER_EXTERNAL_HOSTNAME,'lab-host');
    return operator(config,host,providers(process.env));
  }
  if(pins.voiceLab===true && pins.copy===true)return require('./copyLab').create(config,host,voiceProvider(process.env));
  if(pins.voiceLab===true)return require('./voiceLab').voiceLab({config,host,directoryBytes},voiceProvider(process.env));
  const api=providers(process.env);
  return config.review?reviewOnly(config,api.vapi,fetch,host):operator(config,host,api,directoryBytes);
},repeatLab()).listen(Number(process.env.PORT||10000),'0.0.0.0');
