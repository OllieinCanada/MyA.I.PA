'use strict';
// The isolated assistant stays on a Vapi WebSocket. The signed handset
// run exchanges audio instead of playing fixtures. Only separate signed control
// actions can submit the opted-in handset test copies.
const {createHash}=require('node:crypto');
const {trace,finished,observe,stream}=require('./labStream');
const guard=require('./firstryLive');
const recap=require('./firstryRecap');
const rates=require('./firstryRates');
const {guide,configure,controlUrl}=require('./firstryHybrid');
const cfg=require('./firstry.json');
const {norm}=require('./copyPolicy');
const {recapApproval}=require('./firstry');
const check=(ok,code='denied')=>{if(!ok)throw Object.assign(Error(code),{safe:code});};
function plan(validator,ordered=false,vapiLed=false,balanced=false,conversation=false,v4=false,memory22=false,understanding23=false){
  const assistant=configure(validator.simulationPlan());
  assistant.name='Firstry V2 isolated voice QA';
  if(ordered)require('./firstryOrder').configure(assistant);
  if(ordered&&balanced&&!vapiLed){
    assistant.name=conversation?'Firstry V3.2 isolated voice QA':'Firstry V3.1 isolated voice QA';
    if(conversation){
      const fn=assistant.model.tools[0].function;
      fn.parameters=structuredClone(fn.parameters);
      fn.parameters.properties.closing={type:'string',enum:['courtesy','question'],description:'Only after farewell. Identify a polite response or a real follow-up.'};
      assistant.model.messages[0].content+=' At recap, treat natural agreement such as sounds good as confirmed. For a disputed detail identify the field. Exception to empty closing arguments: after the farewell only, set closing to courtesy for a polite response (including YouTube meaning you too), or question for a real follow-up even after polite words.';
    }
    if(!memory22)assistant.model.messages[0].content+=' Capture all volunteered details in additional, even mid-intake. Use the caller’s words. A new answer may also supply a later field. Resolve only genuine alternatives, including two dates. Never infer agreement or consent.';
  }
  if(understanding23)check(memory22,'understanding-profile');
  if(memory22){
    check(ordered&&balanced&&!conversation&&!vapiLed&&!v4,'memory-profile');
    require('./firstryMemory').configure(assistant);
    if(understanding23)require('./firstryUnderstanding23').configure(assistant);
  }
  if(ordered&&vapiLed)require(v4?'./firstryV4':'./firstryV3').configure(assistant);
  if(!ordered){
    assistant.model.tools.push({type:'endCall',messages:[{type:'request-start',content:'Thank you.',blocking:true}]});
    delete assistant.model.toolIds;
    check(assistant.model.tools.length===4 && assistant.model.tools[0].function.name===guard.stage &&
      assistant.model.tools[1].function.name===recap.name && assistant.model.tools[2].function.name===rates.name);
  }
  return {assistant,transport:{provider:'vapi.websocket',audioFormat:{format:'pcm_s16le',container:'raw',sampleRate:16000}}};
}
function create(c,host,vapi,handsetFactory){
  check(c.firstryHybrid===true&&host===c.host&&/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(host));
  const clips=new Map(), sessions=new Map();
  // Only the signed ordered matrix opts in to three variants. Legacy
  // runs retain the single five-case limit. Reserve before provider I/O.
  const memory22=c.memory22===true;
  // New behavior is confined to a separate signed, non-delivering profile.
  const understanding23=c.understanding23===true;
  if(c.understanding23!==undefined)check(understanding23&&memory22&&!c.handset&&
    !c.firstry&&!c.inCallSms&&!c.testTexts&&!c.grimsbyTest,'understanding-profile');
  if(c.callback23!==undefined)check(understanding23&&c.recordedPrompts===true&&
    require('./firstryManager23').valid(c.callback23),'callback-profile');
  const {permission,priceApproval,unclear}=memory22?require('./firstryDecision22'):require('./firstry');
  if(memory22)check(c.ordered===true&&!c.compare21&&!c.conversation&&!c.vapiLed&&!c.advisory&&
    !c.independentPilot&&!c.closingStudy&&!c.closingChecks&&!c.sharedClosing,'memory-profile');
  const matrix=c.ordered===true&&c.variants===3;
  const labels=['install','repair','service','clarify','danger'];
  const allowed=new Set(matrix?labels.flatMap(k=>[1,2,3].map(i=>k+i)):labels);
  // Narrow this signed run to five unique voice/scenario pairs. Case
  // labels select the caller audio only, never the assistant's instructions.
  const human=!!c.handset;
  const real=human&&c.handset.testTexts===true;
  if(real)check(c.grimsbyTest===true,'handset-profile');
  if(c.grimsbyTest!==undefined)check(human&&c.grimsbyTest===true,'handset-profile');
  const targeted=human||c.memoryCases!==undefined;
  let nativeRecovery=targeted&&c.nativeRecovery===true;
  if(human){
    check(handsetFactory&&memory22&&c.nativeRecovery===true&&c.recordedPrompts===true&&
      !c.memoryCases&&!c.clips&&!c.variants&&!c.closingChecks,'handset-profile');
    allowed.clear();allowed.add('human');
  }else if(targeted){
    const cases=c.memoryCases;
    check(memory22&&matrix&&Array.isArray(cases)&&cases.length===5&&new Set(cases).size===5&&
      cases.every(n=>typeof n==='string'&&/^22[ABC]/.test(n)&&allowed.has(n.slice(3))),'memory-cases');
    allowed.clear();for(const n of cases)allowed.add(n);
  }
  // Signed targeted V2.2 sessions only.
  if(c.recordedPrompts!==undefined)check(targeted&&c.recordedPrompts===true,'recorded-profile');
  const prompts=c.recordedPrompts?require('./firstryFixed22').fixedLibrary(host):null;
  const conversation=matrix&&c.balanced===true&&!c.vapiLed&&c.conversation===true;
  const v4=matrix&&c.vapiLed===true&&c.advisory===true;
  if(v4&&c.resilience===true)for(const n of ['slow','offline','offlineDanger'])allowed.add(n);
  if((conversation||v4)&&c.farewellTests===true)for(const n of [1,2,3])allowed.add('farewell'+n);
  // A pinned comparison has exactly 3 versions x 3 fixed voices x 15 cases.
  // Select the profile before opening the socket. Never give labels to the model.
  const compare=matrix&&c.compare21===true&&!c.balanced&&!c.vapiLed&&!c.conversation;
  if(compare){
    const cases=[...allowed];allowed.clear();
    for(const profile of ['20','31','21'])for(const voice of 'ABC')
      for(const label of cases)allowed.add(profile+voice+label);
  }
  const study=compare&&c.closingStudy===true?require('./firstryClosingStudy').select(c):null;
  if(study){allowed.clear();for(const n of study.keys())allowed.add(n);}
  // Historical text/voice study arms keep their original synthesis settings.
  const thanks=(memory22||compare&&!study)?require('./firstryThanks').recording(host):null;
  // A signed full comparison can share the verified courtesy clip.
  // Keep the historical arms and the separate voice study reproducible.
  const sharedClosing=c.sharedClosing===true;
  if(sharedClosing)check(thanks&&!c.closingChecks,'shared-closing');
  if(c.closingChecks){
    check(thanks&&Array.isArray(c.closingChecks)&&c.closingChecks.length>0&&
      c.closingChecks.every(n=>allowed.has(n)&&n.startsWith('21')),'closing-fixtures');
    allowed.clear();for(const n of c.closingChecks)allowed.add(n);
  }
  const attempts=new Set();
  let opening=0,closed=false;
  const phone=human?handsetFactory(media=>simulate('human',media)):null;
  function issuePrompt(s,receipt){
    // Capture only the next turn of this socket. A subsequent receipt
    // replaces both cursors, even when it repeats the same question.
    const issued=prompts?.issue(receipt);
    if(targeted){
      const script=issued||(['SAFETY','RATES','RECAP','CLARIFY_SMS'].includes(receipt.result)?
        {step:receipt.result,content:receipt.message?.content}:null);
      s.prompt=script?{...script,issuedAt:Date.now(),offset:Math.max(s.end,32*(Date.now()-s.start)),index:s.events.length}:null;
      if(issued){
        s.prompt.frames=[];
        s.recordings.push({index:s.prompt.index,offset:s.prompt.offset,frames:s.prompt.frames});
      }
    }
  }
  async function simulate(scenario,media) {
    check(!closed&&allowed.has(scenario)&&!attempts.has(scenario)&&
      opening+[...sessions.values()].filter(s=>!s.done).length<3,'scenario');
    check(!!media===human);
    if(!human)check(clips.size===Object.keys(c.clips).length && clips.size>0,'missing-samples');
    attempts.add(scenario);
    const profile=compare?scenario.slice(0,2):null;
    const balanced=memory22||(compare?profile!=='20':c.balanced===true);
    const labeled=compare||targeted&&!human;
    const s={voice:labeled?scenario[2]:'',scenario:(labeled?scenario.slice(3):scenario).replace(/[123]$/,''),start:Date.now(),events:[],timeoutMs:190000,
      audio:Buffer.alloc(195000*32),end:0,voiced:0};
    if(memory22||profile==='21'||sharedClosing)s.thanks=thanks;
    if(study){
      s.sample=study.get(scenario);
      s.scenario=s.sample.path.replace(/[123]$/,'');
      if(s.sample.direct)s.timeoutMs=24000;
    }
    function bind(call){
      check(!closed && !s.done && s.id && s.id===call?.id && call.type==='vapi.websocketCall' &&
        !call.customer?.number && !call.phoneNumberId && !call.assistantId,'binding');
      // Only these signed synthetic sessions simulate a failed backend.
      // Keep the separate WebSocket audio recorder alive for verification.
      if(v4&&scenario.startsWith('offline'))throw Object.assign(Error('lab outage'),{safe:'lab-offline'});
    }
    // The socket and audio stream may see speech before the webhook.
    // They can veto the reminder but never start it.
    if(targeted)s.opening=require('./firstryOpening').watch(sendHint,()=>{
      const last=s.events.findLast(e=>e.kind==='speech'&&e.src==='socket');
      return !closed&&!s.done&&s.socket?.readyState===1&&!s.play?.length&&
        last?.role==='user'&&last.status==='stopped'&&s.voiced<last.ms&&
        !s.events.some(e=>e.kind==='tool'||e.kind==='order'||e.kind==='interrupt');
    },(kind,data)=>trace(s,kind,data),()=>s.nativeRecovery);
    const sound=targeted?(step,q)=>{
      const matched=require('./firstryPromptProof').corroborates(s,step,q);
      if(s.prompt&&s.prompt.matched!==matched){
        s.prompt.matched=matched;
        trace(s,'prompt-audio',{step,matched});
      }
      return matched;
    }:undefined;
    if(prompts){
      s.telemetry={server:{},socket:{},parseErrors:0};
      s.recordings=[];
      sound.align=(q,a,step)=>require('./firstryClock22').alignedPair(s,q,a,step,understanding23);
      sound.fixed=(step,q,text)=>{
        const p=s.prompt;
        if(!p?.digest||p.step!==step||p.content!==text)return false;
        return sound(step,q);
      };
    }
    s.validator=guard.create({simulationOnly:true,understanding23,callback23:c.callback23,grimsbyTest:human&&c.grimsbyTest===true,opening:s.opening,advisory:v4,conversation,balanced,memory22,combined:memory22||profile==='21',vapiLed:c.vapiLed===true,ordered:c.ordered===true},host,[],bind,sound);
    if(human)s.retry=require('./firstryRetry22').handset(s.validator.reserveReminder,(draft,gap)=>{
      try{
        if(gap)s.opening?.close();
        if(draft.content?.step==='SAFETY'){
          const receipt={result:'SAFETY',message:{role:'assistant',type:'request-complete',
            content:draft.content.text,endCallAfterSpokenEnabled:false}};
          issuePrompt(s,receipt);
          check(s.prompt?.digest,'missing-safety-asset');
          draft.content=receipt.message.content;
        }
        s.socket.send(JSON.stringify(draft));
        trace(s,gap?'speech-without-transcript':'ordinary-reminder');
      }catch{trace(s,'reminder-failed');}
    },()=>!closed&&!s.done&&s.socket?.readyState===1&&Date.now()-s.start-s.voiced>1500);
    // The static customer timeout previously spoke over a caller and
    // changed the turn count. Handset sessions use the state-aware timer.
    const hooks=native=>require('./firstryOpening').hooks(native)
      .filter(h=>!human||h.on!=='customer.speech.timeout');
    let r;
    opening++;
    try{
      const request=plan(s.validator,c.ordered===true,c.vapiLed===true,balanced,conversation,v4,memory22,understanding23);
      if(c.callback23)request.assistant.model.messages[0].content+=
        ' For the question about calling back on this number, report {}. It is never text permission. For WAIT_FOR_REPLY stay silent until speech ends, then report the complete reply. If a detail is missing never guess it.';
      if(profile==='21')request.assistant.name='Firstry V2.1 isolated voice QA';
      if(study)require('./firstryClosingStudy').apply(request.assistant,s.sample);
      if(targeted){
        s.nativeRecovery=nativeRecovery;
        request.assistant.hooks=hooks(s.nativeRecovery);
      }
      if(prompts){
        for(const [src,key] of [['server','serverMessages'],['socket','clientMessages']]){
          const requested=request.assistant[key].includes('voice-input');
          s.telemetry[src]={requested,received:0,invalid:0,untimed:0};
        }
      }
      try{r=await vapi('call','POST',request);}
      catch(e){
        // Only a definitive schema rejection before call creation can
        // fall back. Never repeat an uncertain submission or a live call.
        if(!s.nativeRecovery||e.safe!=='unsupported-response-hook')throw e;
        nativeRecovery=s.nativeRecovery=false;
        request.assistant.hooks=hooks(false);
        trace(s,'hook-rejected',{on:'model.response.timeout'});
        r=await vapi('call','POST',request);
      }
      if(targeted)trace(s,'recovery-mode',{model:s.nativeRecovery?'native':'server',customer:'native'});
    }
    finally{opening--;}
    check(r.id&&r.transport?.provider==='vapi.websocket'&&!sessions.has(r.id),'transport');
    s.id=r.id;
    if(v4&&scenario.startsWith('offline')){
      check(r.type==='vapi.websocketCall'&&!r.customer?.number&&!r.phoneNumberId&&!r.assistantId,'binding');
    }else bind(r);
    s.url=controlUrl(r.monitor?.controlUrl,s.id);
    async function sendHint(draft){
      if(s.done||closed)return 'cancelled';
      if(!s.url) {
        check(s.socket?.readyState===1);
        s.socket.send(JSON.stringify(draft));
        return 'websocket-submitted';
      }
      const res=await fetch(s.url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(draft),redirect:'error',signal:AbortSignal.timeout(1700)});
      return res.ok&&(await res.json()).status==='ok'?'accepted':'rejected-'+res.status;
    }
    const log=(k,x)=>trace(s,k,x);
    s.guide=v4?require('./firstryV4').advisor(sendHint,log,scenario==='slow'?8000:0):
      c.ordered===true?null:guide(r.id,sendHint,log);
    s.window={finish(){s.retry?.cancel();s.opening?.close();s.guide?.stop();s.validator.finish();}};
    s.retry?.arm();
    sessions.set(r.id,s);
    if(media)s.handset=media;
    stream(s,r.transport.websocketCallUrl);
    if(media)media.attach(s,()=>finished(s,'handset-ended'));
    if(s.sample?.direct)trace(s,'closing',{path:s.sample.path,content:s.sample.content});
    return {id:s.id,start:s.start,scenario};
  }
  async function live(event,key) {
    const m=event.message,s=sessions.get(m?.call?.id);
    check(s && !s.done);
    // Authenticate and bind before letting anything reach the observer.
    let response;
    try{response=s.validator.event(event,key);}
    catch(error){
      if(v4&&error.safe==='lab-offline'){
        if(!s.failed||m.type==='tool-calls')trace(s,'outage',{status:503,event:m.type,tool:m.toolCallList?.[0]?.function?.name});
        s.failed=true;
        throw error;
      }
      if(c.ordered===true&&m.type==='tool-calls'&&error.safe!=='private'&&error.safe!=='binding'){
        s.opening?.close();
        s.retry?.cancel();
        trace(s,'order',{step:'REJECTED',reason:error.safe||'invalid'});
      }
      throw error;
    }
    // A silent deferral is not a completed turn. Leave the one-shot
    // reminder eligible after the actual final transcript and speech stop.
    if(['WAIT_FOR_OPENING','WAIT_FOR_REPLY'].includes(response?.results?.[0]?.result)){
      trace(s,'opening-wait',{});
      return response;
    }
    if(m.type==='tool-calls')s.retry?.cancel();
    observe(s,m,'server');
    if(v4)try{s.guide.accept(m);}catch{s.guide.stop();trace(s,'guide-disabled');}
    // Synthetic WebSocket fixtures only. Record a category for partial
    // caller speech without storing its raw text.
    if(c.ordered===true&&m.type==='transcript'&&m.role==='user'&&m.transcriptType==='partial'){
      const previous=s.events.findLast(e=>e.kind==='order')?.step;
      if(['RATES','PRICETIMING','PRICEAGREEMENT','RECAP'].includes(previous)){
        const answer=norm(m.transcript);
        const category=/\b(?:no|never|not|dont|stop|cancel|wait)\b/.test(answer)?'negative':
          m.transcript.includes('?')?'question':
          (previous==='RECAP'?recapApproval(m.transcript):priceApproval(m.transcript))?'positive':
          unclear(m.transcript)?'unclear':
          memory22&&/^(?:ye|yea|yu|su|sur|ab|abs)$/.test(answer)?'clipped-affirmative':
          memory22&&/^(?:um|uh|hmm|well)$/.test(answer)?'hesitation':'other';
        trace(s,'decision-interim',{step:previous,category});
      }
    }
    if(m.type==='transcript'&&m.role==='user'&&m.transcriptType==='partial'&&
       ['approve','natural','unclear'].includes(s.events.findLast(e=>e.kind==='caller')?.name)){
      const words=norm(m.transcript);
      const category=!words?'empty':/[?]/.test(m.transcript)?'question':
        words==='may'?'uncertain-prefix':words==='maybe'?'uncertain':
        /^(yeah|yep|yup)$/.test(words)?'alternate-yes':
        permission(m.transcript)?'affirmative':
        /\b(no|not|stop|never|dont|cancel)\b/.test(words)?'negative':'other';
      trace(s,'approval-interim',{category});
    }
    s.url??=controlUrl(m.call.monitor?.controlUrl,s.id);
    const name=m.type==='tool-calls'&&(m.toolCallList||m.toolCalls)[0].function.name;
    if(c.ordered===true){
      if(!name)return response;
      if(response instanceof Promise){
        const deadline=Date.now()+5500;
        while(!closed&&!s.done&&Date.now()<deadline&&s.validator.reason()==='settling'){
          if(s.validator.current())break;
          await new Promise(resolve=>setTimeout(resolve,50));
        }
        s.validator.finish();
      }
      const result=await response,receipt=result.results[0];
      if(receipt.result==='SAME_TURN'){
        trace(s,'opening-recovery',{status:'duplicate-suppressed'});
        return result;
      }
      if(study)require('./firstryClosingStudy').finalMessage(s,receipt);
      if(s.thanks?.replace(receipt))trace(s,'recorded-closing',{digest:s.thanks.digest});
      const list=m.toolCallList||m.toolCalls;
      const interpretation=memory22?require('./firstryTurn22').decode(list[0]):require('./firstryDetails').read(list[0],conversation,false);
      if(targeted)trace(s,'request-batch',{count:list.length,results:result.results.length,
        classifications:list.map(t=>require('./firstryTurn22').decode(t)?.smsConsent||null)});
      const diagnostic=s.validator.diagnostic();
      if(diagnostic)trace(s,'decision-detail',diagnostic);
      issuePrompt(s,receipt);
      if(receipt.result==='SAFETY')s.retry?.arm();
      if(['TOWN','TASK','NAME','STREETADDRESS','STREETNAME','HOUSENUMBER','WORKTIME','CALLBACKTIME','CLARIFY_FIELD'].includes(receipt.result))
        s.retry?.arm(true);
      if(receipt.result==='RATES')trace(s,'rates',{result:'RATES_ISSUED'});
      if(receipt.result==='RECAP')trace(s,'intake-check',{result:'READY'});
      if(['PREVIEWS','CLARIFY_SMS','NO_TEXTS','VETO'].includes(receipt.result)){
        const copies=receipt.result==='PREVIEWS'?2:0;
        // Scripted fixtures have a separate expected clip. The human
        // route can only emit previews after the full live consent guard.
        if(copies)check(human?response instanceof Promise&&s.validator.reason()==='verified':
          isApproval(s,s.events.findLast(e=>e.kind==='caller')?.name),'unexpected-preview');
        if(real&&copies){
          require('./handsetTexts22').permissionRecord(s,m.artifact.messages);
          receipt.result='SMS_PENDING';
          receipt.message.content='Thank you. I’ll request both test texts after we hang up. Have a great day!';
          receipt.message.endCallAfterSpokenEnabled=true;
        }
        trace(s,'verdict',{copies,reason:copies||response instanceof Promise?s.validator.reason():receipt.result,
          ...(memory22&&copies?{timing:s.validator.timedApproval()?'timed-transcripts':'speech-events'}:{}),
          clarification:receipt.result==='CLARIFY_SMS'});
      }
      trace(s,'order',{step:receipt.result,intent:interpretation?.intent,field:interpretation?.field});
      return result;
    }
    // The rates tool runs before intake. Keep observing the caller for
    // the silent callback reminder, unless the rate disclosure was held.
    if(name===rates.name){
      if(!response.results[0].message)s.guide.stop();
      trace(s,'rates',{result:response.results[0].result});
      return response;
    }
    try{s.guide.accept(m);}catch{s.guide.stop();trace(s,'guide-disabled');}
    if(m.type!=='tool-calls')return response;
    if(name===recap.name){
      trace(s,'intake-check',{result:response.results[0].result});
      return response;
    }
    const deadline=Date.now()+5500;
    let copies=0;
    while(!closed&&!s.done && Date.now()<deadline){
      const proof=s.validator.current(), reason=s.validator.reason();
      if(proof) {
        const played=s.events.filter(x=>x.kind==='caller').map(x=>x.name);
        if(isApproval(s,played.at(-1))&&
           played.includes('confirm')&&!played.some(x=>['refuse','hazard'].includes(x)))copies=2;
        break;
      }
      if(reason!=='settling')break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    s.validator.finish();
    const result=await response, receipt=result.results[0];
    trace(s,'verdict',{copies,reason:s.validator.reason(),clarification:receipt.result==='CLARIFY_SMS'});
    if(copies===2){
      receipt.result='Two previews simulated. Nothing delivered. Farewell already spoken.';
      receipt.message.content='The test is complete. No real texts were sent. Thank you for calling First Try Electrical. Have a great day!';
    }
    return result;
  }
  // This fixture is distinct from the refusal-only service case. An
  // approval clip cannot be played until the lab actually asked once.
  function isApproval(s,name){
    if(name==='natural')return s.scenario==='repair';
    if(name!=='approve')return false;
    if(v4&&s.scenario==='offline')return true;
    return ['install','repair'].includes(s.scenario)||(s.scenario==='clarify'&&
      s.events.filter(x=>x.kind==='verdict'&&x.clarification&&x.copies===0).length===1&&
      s.events.some(x=>x.kind==='caller'&&x.name==='unclear'));
  }
  async function run(p){
    check(!closed);
    if(phone){
      if(p.action==='preflight')return {...await phone.preflight(),...(c.grimsbyTest?{grimsbyTest:true}:{})};
      if(p.action==='dial')return phone.dial();
      if(p.action==='status')return phone.status();
      if(real&&p.action==='send')return phone.send(p.leg);
      if(p.action==='notices')return phone.notices();
      if(real&&p.action==='receipts')return phone.receipts();
      check(false,'handset-only');
    }
    if(p.action==='preflight')return {hybrid:true,...(c.callback23?{callback23:true}:{}),...(understanding23?{understanding23:true}:{}),...(prompts?{recordedPrompts:true}:{}),...(targeted?{limit:allowed.size,openingRecoveryMs:require('./firstryOpening').delayMs}:{}),...(memory22?{memory22:true,balanced:true}:{}),...(v4?{advisory:true}:{}),...(conversation?{conversation:true}:{}),...(c.balanced?{balanced:true}:{}),...(c.vapiLed?{vapiLed:true}:{}),phone:false,sms:false,...(c.ordered===true?{ordered:true}:{})};
    if(thanks&&p.action==='closingAsset')return {path:thanks.path,digest:thanks.digest,downloads:thanks.downloads()};
    if(study&&p.action==='evidence'){
      check((sessions.get(p.id)?.done||c.history?.includes(p.id))&&/^[a-f0-9-]{36}$/.test(p.id));
      return require('./firstryClosingStudy').evidence(p.id,vapi);
    }
    if(compare&&p.action==='releaseAudio'){
      const s=sessions.get(p.id);
      check(s?.done&&s.end>0&&p.size===s.end);
      sessions.delete(p.id);
      return {released:true};
    }
    if(p.action==='priorAudio'){
      check(Array.isArray(c.reviewCalls)&&c.reviewCalls.length<=3&&c.reviewCalls.includes(p.id),'review-binding');
      return require('./recording').labRecording(p.id,vapi);
    }
    if(p.action==='sample'){
      const bytes=Buffer.from(p.pcm,'base64');
      check(!attempts.size && bytes.length<=270000 && createHash('sha256').update(bytes).digest('hex')===c.clips[p.name]);
      clips.set(p.name,bytes);return {size:bytes.length};
    }
    if(p.action==='simulate')return simulate(p.scenario);
    const s=sessions.get(p.id);
    check(s);
    if(c.callback23&&p.action==='callbackNote'){
      check(s.done,'unfinished');
      return {note:s.validator.callbackNote()};
    }
    if(prompts&&p.action==='promptDiagnostics'){
      return {inputs:structuredClone(s.telemetry),recordings:structuredClone(s.recordings),runAssets:prompts.stats(),traceFull:s.events.length>=480};
    }
    // Assistant-only audio from the completed synthetic session.
    if(p.action==='assistantAudio'){
      check(s.done&&s.end>0,'unfinished');
      return {pcm:s.audio.subarray(0,s.end).toString('base64')};
    }
    // A signed test caller can independently transcribe a clipped prompt.
    // The buffer is assistant-only and is never fed back to the validator.
    if(targeted&&p.action==='recentAudio'){
      check(!s.done&&!s.play?.length&&Number.isSafeInteger(p.from)&&p.from>=0);
      // Do not rebase the first sample silently. Both clocks are indexed
      // from the last caller clip. A rolling window can shift them apart.
      if(prompts)check(s.end-p.from*32<=30000*32,'audio-window');
      const from=prompts?32*p.from:Math.max(32*p.from,s.end-20000*32);
      return {pcm:s.audio.subarray(from,s.end).toString('base64'),
        ...(prompts&&s.prompt?.digest?{frames:s.prompt.frames}:{})};
    }
    if(p.action==='observe')return {events:s.events.slice(p.offset||0),done:s.done,ms:Date.now()-s.start,voiced:s.voiced,playing:!!s.play?.length};
    if(p.action==='say'&&s.sample?.path==='say'){
      check(!s.done&&!s.requested&&s.socket?.readyState===1);
      s.requested=true;
      s.socket.send(JSON.stringify({type:'say',content:s.sample.content,endCallAfterSpoken:true}));
      trace(s,'say',{content:s.sample.content});return {submitted:true};
    }
    if(p.action==='play'){
      check(!s.sample?.direct);
      check(!s.done&&!s.play?.length&&clips.has(s.voice+p.name));
      if(targeted&&p.name==='confirm'&&s.scenario==='install'&&s.events.some(e=>e.kind==='caller'&&['address','streetOnly'].includes(e.name))){
        // Signed test caller only. Do not let its scripted yes hide a
        // real loss of address information in a spoken installation recap.
        const turn=s.events.slice(s.events.findLastIndex(e=>e.kind==='caller')+1);
        const complete=['server','socket'].every(src=>{
          const rows=turn.filter(e=>e.kind==='transcript'&&e.src===src&&e.role==='assistant');
          return rows.every(e=>e.final&&!e.disputed)&&
            require('./firstryCallerAudio').completeAddress(rows.map(e=>e.words).join(' '));
        });
        check(complete||require('./firstryPromptProof').corroborates(s,'RECAP'),'incomplete-address');
      }
      if(targeted&&['approve','natural'].includes(p.name)){
        const phase=s.events.findLast(e=>e.kind==='order')?.step;
        const last=s.events.findLast(e=>e.kind==='caller')?.name;
        if(prompts)check(s.prompt?.digest&&require('./firstryPromptProof').corroborates(s,phase),'unverified-offer');
        check((phase==='OFFER'&&last==='confirm'||phase==='CLARIFY_SMS'&&
          ['unclear','approve','natural'].includes(last))&&isApproval(s,p.name),'unverified-offer');
      }else check(!['approve','natural'].includes(p.name)||isApproval(s,p.name));
      s.play=clips.get(s.voice+p.name);trace(s,'caller',{name:p.name});return {played:true};
    }
    if(p.action==='stop'){finished(s,'stopped');return {stopped:true};}
    check(false);
  }
  return Object.assign(run,{thanks,prompts,upgrade:phone?.upgrade,intake:()=>check(false),live,close(){
    closed=true;phone?.close();for(const s of sessions.values())finished(s,'closed');
  }});
}
module.exports={create,plan};
