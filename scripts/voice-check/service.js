'use strict';
// Ephemeral private operator. Health checks, inbound events, builds and
// restarts cannot dial or send. The operator signs each separate action.
const http = require('node:http');
const crypto = require('node:crypto');
const pins = require('./pins.json');
const {reviewOnly}=require('./recording');
const {loadDirectory,checkEvent}=require('./directory');
const hash = x => crypto.createHash('sha256').update(x).digest('hex');
const normalize = x => String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function check(ok, code) {
  if (!ok) throw Object.assign(new Error('check failed'),{safe:code});
}
async function api(url, options, kind) {
  const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(9500)});
  const value=await r.json().catch(()=>null);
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
  const vapi=(resource,method='GET',body)=>api('https://api.vapi.ai/'+resource,{
    method,headers:{Authorization:'Bearer '+env.VAPI_API_KEY,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined
  },'voice-'+resource.split('/')[0]+'-'+method);
  return {sid,twilio,vapi};
}
// Providers can add default fields (for example a generated hook name).
// Compare every pinned field, including action counts and their order.
function matchesPlan(actual,expected) {
  if(Array.isArray(expected))return Array.isArray(actual) && actual.length===expected.length &&
    expected.every((item,i)=>matchesPlan(actual[i],item));
  if(expected && typeof expected==='object')return !!actual && Object.keys(expected).every(k=>matchesPlan(actual[k],expected[k]));
  return actual===expected;
}
function operator(c,host,{sid,twilio,vapi},directoryBytes) {
  const book=loadDirectory(c,directoryBytes);
  check(/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host),'bad-host');
  check([c.assistant,c.prior,c.phone,...c.toolIds].every(x=>uuid.test(x)) &&
    [c.from,c.to].every(x=>/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(x)) && c.from!==c.to,'bad-binding');
  const route=host+'/events';
  check(c.hooks?.length===2 && c.hooks[0].on==='assistant.speech.interrupted' &&
    c.hooks[1].on==='customer.speech.timeout' && c.hooks[1].options?.triggerMaxCount===1 &&
    c.hooks.every((h,i)=>h.do?.length===1 && h.do[0].type==='message.add' &&
      h.do[0].triggerResponseEnabled===Boolean(i) && h.do[0].message?.role==='system') &&
    c.start?.customEndpointingRules?.length===1 && c.stop?.interruptionPhrases?.includes('no') &&
    !c.stop.interruptionPhrases.includes('yep') && c.stop.acknowledgementPhrases?.includes('okay') &&
    c.stop.interruptionPhrases.includes('stop') && !c.stop.acknowledgementPhrases?.includes('yes'),'invalid-recovery');
  const claims=[];
  let ready=false,attempted=false,callId,issuedAt,proof,consentExpires=0;
  async function appCheck(p) {
    check(p.appEnabled===true && Number.isSafeInteger(p.checkedAt) &&
      p.checkedAt<=Date.now()+3000 && Date.now()-p.checkedAt<22000,'app-check-required');
  }
  async function noStop() {
    const history=await twilio('Messages',{From:c.to,To:c.from,PageSize:100});
    check(Array.isArray(history.messages),'sms-history');
    for(const row of history.messages){
      check(row.account_sid===sid && row.from===c.to && row.to===c.from &&
        row.direction==='inbound' && typeof row.body==='string' && row.body.trim(),'sms-history-unknown');
      const words=normalize(row.body);
      check(!/\b(stop|stopall|unsubscribe|cancel|end|quit|opt out|no (more )?(texts?|messages?|sms)|(do not|don t|never) (text|send|message|contact))\b/.test(words),'sms-opt-out');
      if(['start','unstop'].includes(words))return;
    }
    check(!history.next_page_uri,'sms-history-partial');
  }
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
    if(configure){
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
    const messages=call.artifact?.messages?.filter(m=>m.role!=='system').map(row=>{
      const {role,message,content,time,endTime,toolCallId,result}=row;
      const toolCalls=row.toolCalls?.map(t=>({id:t.id,function:{name:t.function?.name,arguments:t.function?.arguments}}));
      return {role,message,content,time,endTime,toolCallId,result,toolCalls,metadata:{llmConsumedTranscript:row.metadata?.llmConsumedTranscript}};
    });
    return {id,type,assistantId,phoneNumberId,status,endedReason,startedAt,endedAt,
      customer:{number:c.to},artifact:{messages}};
  }
  function bindProof(call){
    check(call.status==='ended' && (['assistant-ended-call','customer-ended-call','assistant-said-end-call-phrase'].includes(call.endedReason) || (c.fastClose===true && call.endedReason==='assistant-ended-call-after-message-spoken')) &&
      Date.parse(call.startedAt)>=issuedAt-5000 && Date.now()-Date.parse(call.endedAt)<60000,'ineligible-call');
    const rows=call.artifact.messages;
    const stages=rows.filter(m=>m.toolCalls?.some(t=>t.function.name===c.stage));
    check(stages.length===1,'no-single-stage');
    const idx=rows.indexOf(stages[0]),answer=rows[idx-1],question=rows[idx-2];
    check(['assistant','bot'].includes(question?.role) && ['two texts','2 texts','2 text'].some(words=>
      normalize(c.permission.replace('two texts',words))===normalize(question.message||question.content))
      && answer?.role==='user' && answer.time>=question.endTime && answer.time<stages[0].time && answer.endTime<=stages[0].time+100,'incomplete-permission');
    // A provisional event cannot authorize sending before the full reply.
    if(answer.endTime>stages[0].time){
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
  async function run(p){
    switch(p.action){
      case 'preflight':
        check(!attempted,'used');
        await appCheck(p);
        await verifySms();
        await verifyVoice(true);
        ready=true;
        return {ready,verified:['sms-capability','opt-out','voice','destination','gpt-4o','tools','private-events','interruption-recovery']};
      case 'directory-check': {
        check(ready && c.setupOnly===true && book,'setup-only');
        return {cities:book.cities.length,points:book.active,terms:c.speech.keyterm.length};
      }
      case 'dial': {
        check(ready && !attempted && c.setupOnly!==true,'blocked');
        await Promise.all([verifySms(),verifyVoice(false)]);
        await appCheck(p);
        attempted=true;
        issuedAt=Date.now();
        const call=await vapi('call','POST',{assistantId:c.assistant,phoneNumberId:c.phone,customer:{number:c.to},
          assistantOverrides:{serverMessages:[],server:{url:route},maxDurationSeconds:300}});
        check(uuid.test(call.id),'unknown-dial-outcome');
        callId=call.id;
        return {callId,issuedAt};
      }
      case 'poll': {
        const call=await readCall();
        if(call.status!=='ended')return {status:call.status};
        if(!call.artifact.messages?.length)return {status:'processing',endedReason:call.endedReason};
        return {status:'ended',call,issuedAt};
      }
      case 'send': {
        // An operator signature is issued only after the local shared validator
        // accepts this exact final transcript. No recipient is taken from a tool.
        check(Number.isInteger(p.leg) && p.leg===claims.length && p.leg<2 &&
          (p.leg===0 || claims[0].accepted),'duplicate-or-unknown');
        check(typeof p.body==='string' && p.body.startsWith(c.qaLabel+' - '+(p.leg?'caller confirmation':'team copy')) &&
          p.body.endsWith('Reply STOP to opt out.') && p.body.length<=1600,'invalid-text');
        const [latest]=await Promise.all([readCall(),noStop()]);
        const current=bindProof(latest);
        check(current===p.proof && (!proof || proof===current),'evidence-changed');
        proof=current;
        await appCheck(p);
        check(Date.now()<consentExpires && Date.now()<p.expires,'permission-expired');
        const claim={accepted:false};
        claims.push(claim);
        const r=await twilio('Messages',{From:c.from,To:c.to,Body:p.body},true);
        check(/^SM[0-9a-f]{32}$/i.test(r.sid) && r.account_sid===sid && r.from===c.from && r.to===c.to &&
          !claims.some(v=>v.id===r.sid),'unverified-submission');
        claim.id=r.sid;
        claim.accepted=['accepted','queued','sending','sent','delivered'].includes(r.status);
        return {accepted:claim.accepted,status:r.status,code:r.error_code};
      }
      case 'recording':
        check(uuid.test(callId),'no-call');
        return reviewOnly({...c,review:callId},vapi)({action:'preflight'});
      case 'receipts':
        return Promise.all(claims.map(async({id})=>{
          if(!id)return {status:'unknown'};
          const r=await twilio('Messages/'+id);
          check(r.account_sid===sid && r.sid===id && r.to===c.to && r.from===c.from,'receipt-mismatch');
          return {status:r.status,code:r.error_code};
        }));
      default:check(false,'unknown-action');
    }
  }
  // Webhooks never enter the signed control dispatcher.
  return Object.assign(run,{intake});
}

function makeServer(keys=pins,create=cfg=>operator(cfg.config,cfg.host,providers(process.env),cfg.directoryBytes)){
  const boot=crypto.randomUUID(),seen=new Set();
  let inUse=false,run,closed=false;
  return http.createServer(async(req,res)=>{
    const finish=(code,record)=>{
      res.writeHead(code,{'content-type':'application/json','cache-control':'private,no-store','x-content-type-options':'nosniff'});
      res.end(JSON.stringify(record));
    };
    if(req.method==='GET' && req.url==='/health')return finish(200,{boot,now:Date.now()});
    if(req.method==='POST' && req.url==='/events'){req.resume();return finish(200,{});}
    if(req.method==='POST' && req.url==='/intake' && !closed && run?.intake && Date.now()<keys.until){
      try {
        const chunks=[];let size=0;
        for await (const chunk of req){size+=chunk.length;check(size<=512000,'size');chunks.push(chunk);}
        const result=run.intake(JSON.parse(Buffer.concat(chunks)));
        return finish(200,result);
      }catch{return finish(403,{error:'invalid-intake'});}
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
      if(p.action==='close'){closed=true;run=null;return finish(200,{closed:true});}
      if(p.action==='preflight' && !run) {
        check(hash(JSON.stringify(p.config))===keys.config,'invalid-target');
        run=create(p);
      }
      check(run,'uninitialized');
      finish(200,await run(p));
    } catch(e){
      finish(409,{error:e.safe||'provider-unconfirmed'});
    } finally { if(locked)inUse=false; }
  });
}
module.exports={makeServer,operator};
if(require.main===module)makeServer(pins,({config,host,directoryBytes})=>{
  const api=providers(process.env);
  return config.review?reviewOnly(config,api.vapi,fetch,host):operator(config,host,api,directoryBytes);
}).listen(Number(process.env.PORT||10000),'0.0.0.0');
