'use strict';
const {norm}=require('./copyPolicy');
const {place,townChoice}=require('./firstryOrdinary24');
const region=require('./firstryLocation25');
const replies=require('./firstryReplies25');
const {readback}=require('./firstryReadback24');
const {clean,corroborated,timed}=require('./firstryRecap24');
const {corroborates}=require('./firstryPromptProof');
const {denied}=require('./firstry');
const understanding=require('./firstryUnderstanding23');
const {create,singleOffer,hazard,refuses,detail,openingCheck,ordinaryPrompt,confident,scoredIntake,measured,highConfidence,smsConfidence,callbackYes,confirmationYes,priceReply,cancelled}=require('./firstryBackend24');
const {contact}=require('./firstryManager23');
const {trace,observe}=require('./labStream');
const channels=['socket','server'];
// A recognizer can drop words from the optional acknowledgement. Only
// allow omissions from that issued prefix, never additions or substitutions.
function contactPlayback(issued,heard,question=contact){
  const spoken=text=>norm(text).replace(/\bcall back\b/g,'callback');
  const actual=spoken(heard);
  if(!issued.endsWith(question)||issued===question)return actual===spoken(issued);
  const required=spoken(question);
  if(actual===required)return true;
  if(!actual.endsWith(' '+required))return false;
  const intro=spoken(issued.slice(0,-question.length)).split(' ');
  const prefix=actual.slice(0,-required.length-1).split(' ');
  let i=0;
  for(const word of prefix){
    i=intro.indexOf(word,i);
    if(i<0)return false;
    i++;
  }
  return true;
}
function playback(s,p,events,diagnosis){
  if(p.recorded)return corroborates(s,p.step);
  if(s.telemetry.parseErrors||events.some(e=>e.kind==='interrupt'||e.disputed))return false;
  if(p.step==='RECAP'&&s.prompt?.review){
    // A supplied independent audio review remains bound to the same
    // call and turn. It cannot override a conflicting original reading.
    if(events.some(e=>e.original!=null||e.consumed!=null)&&!readback(s,p,events))return false;
    return corroborated(s,p,events,s.prompt.review);
  }
  // An ordinary detail mismatch still deserves one retry if a timing
  // check also failed. Neither condition counts as confirmed playback.
  if(p.step==='RECAP')return readback(s,p,events,diagnosis)&&timed(s,p,events);
  if(!timed(s,p,events))return false;
  return channels.every(src=>{
    const r=events.filter(e=>e.src===src&&e.role==='assistant');
    const words=r.filter(e=>e.kind==='transcript'&&e.final).map(e=>e.words).join(' ');
    if(p.step==='CONTACT')return !r.some(e=>e.kind==='transcript'&&!e.final)&&
      (contactPlayback(p.text,words,p.contactQuestion)||!!p.alternate&&contactPlayback(p.alternate,words));
    return clean(words)===clean(p.text);
  });
}
// A partial can evolve from words to digits. Keep an actual competing
// house number or completed street out of the recap until clarified.
function addressConflict(partial,answer){
  const parts=text=>{
    const v=detail('streetAddress',text);
    if(v?.streetAddress){
      const [number,...street]=norm(v.streetAddress).split(' ');
      return {number,street:street.join(' ')};
    }
    return {number:v?.houseNumber||detail('houseNumber',norm(text).split(' ')[0])?.houseNumber,
      street:norm(v?.streetName)};
  };
  const a=parts(partial),b=parts(answer);
  return !!(a.number&&b.number&&a.number!==b.number||a.street&&b.street&&a.street!==b.street);
}
const maxPause=900;
// Keep each feed independent. Prefer a qualifying server answer, then socket.
// A split answer is only as confident as its lowest-scoring fragment.
function directAnswer(p,finals,v25){
  if(p.requirePlayback)return;
  for(const src of ['server','socket']){
    const rows=finals[src];
    if(!rows.length||!rows.every(row=>v25?scoredIntake(p,row):confident(p,row)))continue;
    const weakest=rows.reduce((a,b)=>a.confidence<=b.confidence?a:b);
    const answer=rows.map(({text},i)=>i===rows.length-1?text:text.replace(/[.,!]+$/,'')).join(' ');
    return {answer,confidence:weakest.confidence,confidenceSource:weakest.confidenceSource,src,split:rows.length>1};
  }
}
// Prefer a more specific catalog phrase actually present in a version of
// this scored equipment reply. Never infer a modifier from sound alone or
// carry it over from a previous attempt.
function equipmentReading(answer,rows){
  if(rows.length!==1||replies.uncertain(answer)||refuses(answer))return answer;
  const value=norm(answer);
  if(!/^[a-z]+(?: [a-z]+){0,2}$/.test(value)||understanding.knownEquipment(value))return answer;
  const noun=value.split(' ').at(-1);
  if(!understanding.knownEquipment(noun))return answer;
  const labels=new Set(rows[0].versions.map(norm).filter(v=>v.endsWith(' '+noun)&&understanding.knownEquipment(v)));
  return labels.size===1?[...labels][0]:answer;
}
// Either feed can mark the end of the current free-quote question. Never
// borrow an earlier turn's stop, or waive a known early answer.
function promptStop(events,src,freeQuote){
  const stopped=e=>e.role==='assistant'&&e.status==='stopped';
  return events.findLast(e=>e.src===src&&stopped(e))||(freeQuote&&events.findLast(stopped));
}
// A single scored final can confirm an explicit yes after the question played.
// The second feed may be absent or use another affirmative. Neither feed
// may indicate a refusal, a question, an interruption or another answer.
function scoredAnswer(finals,events,partials,affirmative,qualifies,step,freeQuote=false){
  const scored=[...finals.server,...finals.socket].find(qualifies);
  if(!scored||!affirmative(scored.text))return;
  if(partials.some(w=>w.disputed||refuses(w.text)||/[?？]/.test(w.text)||
    !(norm(scored.text).startsWith(norm(w.text))||affirmative(w.text))))return;
  for(const src of channels){
    const rows=events.filter(e=>e.src===src&&e.role==='user');
    const stop=promptStop(events,src,freeQuote);
    const replies=rows.filter(e=>e.kind==='transcript');
    const edges=rows.filter(e=>e.kind==='speech');
    // A free quote may get a separate final for each affirmative ("Yeah. Sure.").
    // Keep the reply bound to this prompt even when its audio cannot be verified.
    if(freeQuote&&!rows.length)continue;
    const pair=freeQuote&&replies.length===2;
    // Two near-simultaneous final versions of a single recap yes are
    // common. Both must be assent. Never apply this to money or consent.
    const overlap=step==='RECAP'&&replies.length===2&&edges.length===2&&
      edges[0].status==='started'&&edges[1].status==='stopped'&&
      Math.abs(replies[1].ms-replies[0].ms)<=150&&Math.abs(replies[1].at-replies[0].at)<=150;
    if(!stop||(replies.length>1&&!overlap&&!pair)||replies.length!==finals[src].length||
       (edges.length>2&&!(pair&&grouped(src,stop,edges,replies,stop.at)))||edges.at(-1)?.status==='started'||
       rows.some(e=>e.disputed||e.ms<=stop.ms||
         src==='server'&&(!Number.isFinite(e.at)||!Number.isFinite(stop.at)||e.at<=stop.at||e.at>Date.now()+1000))||
       replies.some(e=>!e.final||!affirmative(e.words)))return;
  }
  return {answer:scored.text,confidence:scored.confidence,confidenceSource:scored.confidenceSource};
}
// Either one transcript covers the entire answer or each burst supplies
// its own final. Never append an unpaired, duplicated or stale fragment.
function grouped(src,stop,edges,finals,issuedAt){
  if(!stop||edges.length<2||edges.length>8||edges.length%2||
     (finals.length!==1&&finals.length!==edges.length/2))return false;
  const clock=e=>src==='server'?e.at:e.ms;
  if(!Number.isFinite(clock(stop))||!Number.isFinite(stop.ms)||
    [...edges,...finals].some(e=>!Number.isFinite(e.ms)||e.ms<=stop.ms||!Number.isFinite(clock(e))||
      clock(e)<=clock(stop)||src==='server'&&(e.at<issuedAt||e.at>Date.now()+1000)))return false;
  if(clock(edges.at(-1))-clock(edges[0])>15000)return false;
  for(let i=0;i<edges.length;i+=2){
    const start=edges[i],end=edges[i+1];
    if(start.status!=='started'||end.status!=='stopped'||clock(start)>=clock(end))return false;
    if(i){
      const gap=clock(start)-clock(edges[i-1]);
      if(gap<=0||gap>maxPause)return false;
    }
    const next=edges[i+2];
    if(next&&finals.length===1)continue;
    const final=finals.length===1?finals[0]:finals[i/2];
    if(clock(final)<clock(start)||Math.abs(clock(final)-clock(end))>1800||
      next&&clock(final)>=clock(next))return false;
  }
  return new Set(finals.map(e=>norm(e.words))).size===finals.length;
}
function competingReply({text}){
  const value=norm(text);
  if(/[?？]/.test(text)||/\b(?:maybe|unsure|uncertain|perhaps|nah|negative|incorrect|rather|sorry|meant|except|but)\b/.test(value))return true;
  const other=understanding.create();
  other.read(value);
  return !!other.job().label||other.needsHelp(value);
}
// Only one fresh, consistent final after playback can approve a protected prompt.
function evidence(events,partials,issuedAt){
  let conflict=false,fresh=true,split=false,aligned=true;
  const lines=channels.map(src=>{
    const rows=events.filter(e=>e.src===src&&e.role==='user');
    const finals=rows.filter(e=>e.kind==='transcript');
    const edges=rows.filter(e=>e.kind==='speech');
    const stop=events.findLast(e=>e.src===src&&e.kind==='speech'&&e.role==='assistant'&&e.status==='stopped');
    if(edges.length>2||finals.length>1)split=true;
    if(!grouped(src,stop,edges,finals,issuedAt))aligned=false;
    if(finals.length!==1||!stop||rows.some(e=>e.ms<=stop.ms)||edges.length!==2||
       edges[0].status!=='started'||edges[1].status!=='stopped'||edges[1].ms<=edges[0].ms||
       finals[0].ms<edges[0].ms||Math.abs(finals[0].ms-edges[1].ms)>1800)fresh=false;
    if(rows.some(e=>e.disputed)||finals.some(e=>!e.final||!e.words?.trim()||
       src==='server'&&(!Number.isFinite(e.at)||e.at<issuedAt||e.at>Date.now()+1000)))conflict=true;
    if(src==='server'&&stop&&(!Number.isFinite(stop.at)||!edges.every(e=>e.at>stop.at)))fresh=false;
    return finals.map((e,i)=>i===finals.length-1?e.words:e.words?.replace(/[.,!]+$/,'')).join(' ');
  });
  const answer=lines[1],value=norm(answer);
  const stable=!!value&&!conflict&&norm(lines[0])===value&&
    !partials.some(w=>w.disputed||hazard(w.text)||denied.test(norm(w.text)));
  // An evolving recognition hypothesis can differ from a valid question
  // like “Could you inspect my panel?”. Never use that exception for yes/no.
  const questioned=lines.some(x=>/[?？]/.test(x));
  const changed=partials.some(w=>/[?？]/.test(w.text)||!value.startsWith(norm(w.text)));
  const correction=/\b(?:no|not|dont|instead|wrong|actually|cancel|change|wait|stop|never|different)\b/;
  const coherent=split?aligned&&!events.some(e=>e.kind==='interrupt'||e.disputed)&&
    !denied.test(value)&&!correction.test(value.replace(/\b(?:will|does|did|is) not (?:spin|work|run|start)\b/g,'')):fresh;
  conflict=split||!stable||questioned||changed;
  const ordinary=stable&&coherent&&!partials.some(w=>!value.startsWith(norm(w.text))&&
    correction.test(norm(w.text)));
  const refusal=[...lines,...partials.map(w=>w.text)].some(refuses);
  // Preserve the strict verdict. A changing hypothesis is only eligible
  // for a device check, with a single timely matching final on both paths.
  const equipmentReply=changed&&ordinary&&aligned&&!split&&!questioned&&!refusal&&
    /^(yes|yes it is|correct)$/.test(value)&&!events.some(e=>e.kind==='interrupt'||e.disputed)&&
    !partials.some(competingReply);
  return {answer,split,conflict,fresh:fresh&&!conflict,ordinary,questioned,changed,refusal,equipmentReply};
}
function connect(s,number,library,send,options){
  const v25=options?.grimsbyTest===true&&!!options.niagara;
  const dave=v25&&options.v26===true&&options.daveIntake===true;
  const intake=dave&&require('./daveIntake26');
  const manager=dave?intake.create(options,s):create(number,options);
  const stopRequested=dave?intake.shouldStop:hazard;
  const textOffer=dave?require('./daveSpeech26').offer:singleOffer(v25);
  const confirmation=p=>options?.grimsbyTest===true&&
    (p.step==='RECAP'||p.step==='OFFER'&&options.testText===true&&p.text===textOffer.text);
  const jobTurn=p=>options?.grimsbyTest&&options.niagara&&['OPEN','TASK'].includes(p.step);
  const decision=p=>p.confirmName?'NAME':p.confirmEquipment?'TASK':p.step;
  const confirmationTurn=p=>confirmation(p)||!dave&&p.step==='CONTACT'||v25&&p.step==='RATES';
  const compareVersions=p=>confirmation(p)||v25&&(p.step==='CONTACT'||p.step==='RATES'||p.equipment||p.confirmName||p.confirmEquipment);
  const scoredYes=(p,text)=>
    p.step==='CONTACT'&&!v25?callbackYes(text):
    confirmationYes(decision(p),text,true,v25);
  const canRoute=(p,text)=>v25&&p.step==='RATES'?priceReply(text):scoredYes(p,text);
  const qualifiesForSms=proof=>smsConfidence(proof,v25);
  const threshold=p=>confirmation(p)&&p.step==='OFFER'?qualifiesForSms:highConfidence;
  let timer,deadline,stopped=false,partial=[],last=0,finals;
  function clearTurn(){
    clearTimeout(timer);clearTimeout(deadline);
    timer=deadline=undefined;
  }
  function failClosed(reason){
    trace(s,reason);
    if(v25&&!stopped&&!manager.current().end){
      try{issue(manager.stopUnverified());}catch{trace(s,'unavailable-transport');}
    }
    stop();
  }
  // A dropped speech-stop or continuous partials must not keep a turn
  // open until the provider's silence timeout. This deadline never resets
  // on speech events and never treats a timeout as an affirmative.
  function expire(id){
    if(stopped||manager.current().id!==id||manager.current().end)return;
    if(s.events.length>=470)return failClosed('evidence-limit');
    try{
      trace(s,'turn-deadline',{id,step:manager.current().step});
      issue(manager.next(id,'',{timeout:true,played:false,fresh:false,conflict:true}));
    }catch{failClosed('manager-error');}
  }
  function issue(p){
    if(stopped||!p||p.id<=last)return;
    clearTurn();last=p.id;partial=[];finals={server:[],socket:[]};
    if(dave&&p.recorded&&p.prelude){
      // Finish the answer before opening a fresh recording/consent window.
      // Speech during this answer can stop the call but cannot grant consent.
      trace(s,p.step==='OFFER'?'offer-answer':'rates-answer',{id:p.id,text:p.prelude});
      s.prompt={id:p.id,answering:true,issuedAt:Date.now(),index:s.events.length};
      deadline=setTimeout(()=>expire(p.id),15000);
      send({type:'say',content:p.prelude,endCallAfterSpoken:false,interruptionsEnabled:true});
      return;
    }
    speak(p);
  }
  function speak(p){
    const message={type:'request-complete',role:'assistant',content:p.text,endCallAfterSpokenEnabled:false};
    const fixed=p.recorded?library.issue({result:p.step,message}):null;
    if(p.recorded&&!fixed)throw Error('missing recording');
    trace(s,'order',{step:p.step,id:p.id,text:p.text,terminal:!!p.end});
    s.prompt={id:p.id,orderedAt:s.events.at(-1).ms,index:s.events.length,issuedAt:Date.now(),offset:Math.max(s.end,32*(Date.now()-s.start)),
      ...fixed,...(fixed||p.field||p.step==='RECAP'?{frames:[]}:{})};
    if(p.step==='RECAP')s.prompt.recap24=true;
    // Only the registered Niagara lab can use packet-backed rate playback.
    if(options?.grimsbyTest===true&&options.niagara&&p.step==='RATES'&&fixed?.step==='RATES'&&fixed.content===p.text)
      s.prompt.rateAudio25=true;
    if(fixed)s.recordings.push(s.prompt);
    if(v25&&!p.end){
      const wait=p.recorded||p.step==='RECAP'||dave&&p.step==='OPEN'?22000:15000;
      deadline=setTimeout(()=>expire(p.id),wait);
    }
    // Vapi plays only the first greeting. Send a recovery like any other turn.
    if(p.id!==1)send({type:'say',content:message.content,interruptAssistantEnabled:p.step==='DANGER',
      endCallAfterSpoken:!!p.end,interruptionsEnabled:p.step!=='DANGER'});
  }
  function answerFinished(){
    const p=manager.current(),events=s.events.slice(s.prompt.index);
    if(timer||!channels.every(src=>{
      const edges=events.filter(e=>e.src===src&&e.kind==='speech'&&e.role==='assistant');
      return edges.length===2&&edges[0].status==='started'&&edges[1].status==='stopped'&&edges[1].ms>edges[0].ms;
    }))return;
    timer=setTimeout(()=>{
      if(stopped||last!==p.id||!s.prompt.answering)return;
      clearTurn();
      try{speak(p);}catch{failClosed('unavailable-transport');}
    },300);
  }
  issue(manager.current());
  function settle(id,timeout){
    const p=manager.current();
    if(stopped||id!==p.id||p.end)return;
    const turn=s.events.slice(s.prompt.index);
    if(s.events.length>=470)return v25?failClosed('evidence-limit'):undefined;
    const direct=directAnswer(p,finals,v25);
    if(s.play?.length){
      // A synthetic caller clip may still be draining after its final arrived.
      if(direct)schedule(id,false);
      return;
    }
    if(direct){
      if(p.step==='RECAP'){
        // Keep a truthful evidence trail. No assertion about playback
        // is required or manufactured for a scored ordinary readback.
        const {answer,...proof}=direct;
        proof.withdrawn=partial.some(w=>denied.test(norm(w.text)))||
          channels.some(src=>finals[src].some(r=>denied.test(norm(r.text))));
        trace(s,'evidence',{step:p.step,id,path:'recap-confidence',played:null,...proof});
        issue(manager.next(id,answer,proof));
        return;
      }
      // The installation name prompt also contains a recorded price disclosure.
      // Check that separately without rejecting or repeating the name.
      // For a line check, playback determines whether to restore the notice.
      const checkNotice=p.step==='OPEN'&&openingCheck(norm(direct.answer));
      const played=p.recorded||checkNotice?playback(s,p,turn):null;
      const {answer:original,...proof}=direct;
      let answer=v25&&(p.equipmentPrompt||p.equipment)?equipmentReading(original,finals[proof.src]):original;
      if(v25&&(p.equipment||p.confirmEquipment))proof.refusal=partial.some(w=>refuses(w.text))||
        channels.some(src=>finals[src].some(r=>refuses(r.text)));
      if(v25&&['TOWN','STREETADDRESS'].includes(p.step)){
        proof.locationConflict=channels.some(src=>finals[src].some(r=>r.versions.some(v=>norm(v)!==norm(answer))));
      }
      if(options?.grimsbyTest&&(p.step==='TOWN'||jobTurn(p))){
        const readings=channels.flatMap(src=>finals[src].flatMap(row=>row.versions));
        if(v25&&jobTurn(p)&&readings.some(line=>norm(line)!==norm(answer))){
          const equivalent=options.v26===true&&require('./firstryHearing26').sameEquipment(p.noun,[answer,...readings]);
          if(!equivalent)proof.disputedIntro=true;
        }
        const towns=readings.map(line=>{
          if(!options.niagara)return townChoice(line,p.offerCues)||place(line,true);
          if(jobTurn(p))return region.jobTown(line)?.city.name;
          return p.townRetry?region.clarify(p,line,true):region.matchTown(line,true)?.name;
        });
        proof.townConflict=new Set(towns.filter(Boolean)).size>1;
        if(dave&&p.step==='TOWN'&&!proof.townConflict){
          const town=require('./daveDetails26').completedTown(answer,readings);
          if(town){answer=town;proof.locationConflict=false;}
        }
        // An incomplete feed may omit the town. A refusal on a town turn
        // still needs clarification unless it names a clear correction.
        if(options.niagara&&p.step==='TOWN'&&readings.some((line,i)=>refuses(line)&&!towns[i]))
          proof.townConflict=true;
      }
      trace(s,'evidence',{step:p.step,id,path:'confidence',played,...proof});
      issue(manager.next(id,answer,{...proof,played}));
      return;
    }
    const diagnosis={};
    const played=playback(s,p,turn,diagnosis);
    const check=confirmationTurn(p)?text=>canRoute(p,text):null;
    const readings=partial.filter(w=>!w.equivalent);
    const free=dave&&p.step==='RATES'&&p.freeQuote&&s.prompt.id===id&&s.prompt.rateAudio25&&
      s.prompt.digest===require('./daveSpeech26').pricing('install').sha256;
    if(free&&!timeout&&!s.telemetry?.parseErrors&&!turn.some(e=>e.kind==='interrupt'||e.disputed)){
      const yes=text=>scoredYes(p,text);
      const assent=channels.every(src=>finals[src].every(row=>row.versions.every(yes)))&&
        scoredAnswer(finals,turn,readings,yes,highConfidence,p.step,true);
      if(assent){
        const {answer,...score}=assent;
        const proof={...score,played,fresh:true,unanimous:true,split:channels.some(src=>finals[src].length>1)};
        trace(s,'evidence',{step:p.step,id,path:'free-quote-confidence',...proof});
        issue(manager.next(id,answer,proof));
        return;
      }
    }
    const accepted=check&&played&&!timeout&&scoredAnswer(finals,turn,readings,check,threshold(p),p.step);
    if(accepted){
      const {answer,...score}=accepted;
      const proof={...score,played,fresh:true,conflict:false,refusal:false,split:false};
      if(v25&&p.step==='RATES'){
        // A neutral version can advance the conversation, never approve
        // pricing. Keep that distinction through the final receipt.
        proof.deferRates=channels.some(src=>finals[src].some(row=>
          row.versions.some(line=>!scoredYes(p,line))));
      }
      const path=p.step==='CONTACT'?'callback-confidence':p.step==='RATES'?'rates-confidence':'confirmation-confidence';
      trace(s,'evidence',{step:p.step,id,path,...proof});
      issue(manager.next(id,answer,proof));
      return;
    }
    const e=evidence(turn,partial,s.prompt.issuedAt);
    // Both feeds must agree on a mixed reply. The ordinary confirmation
    // evidence stays negative for questions, including "Yes. What ...?".
    if(dave&&played&&!timeout&&!e.split&&e.answer&&
       require('./daveQuestions26').inquiry(e.answer,p.step)&&
       !turn.some(r=>r.disputed||r.kind==='interrupt')&&
       partial.every(w=>norm(w.text)&&norm(e.answer).startsWith(norm(w.text)))&&
       channels.every(src=>{
         const rows=turn.filter(r=>r.src===src&&r.role==='user');
         const stop=turn.findLast(r=>r.src===src&&r.role==='assistant'&&r.status==='stopped');
         const lines=rows.filter(r=>r.kind==='transcript');
         return lines.length===1&&lines[0].final&&finals[src].length===1&&highConfidence(finals[src][0])&&
           norm(lines[0].words)===norm(e.answer)&&grouped(src,stop,rows.filter(r=>r.kind==='speech'),lines,s.prompt.issuedAt);
       })){
      const {confidence,confidenceSource}=finals.server[0];
      e.questionFacts={confidence,confidenceSource,played,fresh:true,refusal:e.refusal};
    }
    // A correction can start with "no". Preserve its evidence separately
    // before invalidating the failed approval. It cannot grant consent.
    if(dave&&confirmation(p)&&played&&!timeout&&e.fresh&&!e.conflict&&!e.split&&!e.questioned){
      const rows=[...finals.server,...finals.socket];
      e.editEligible=rows.some(highConfidence)&&rows.every(r=>
        (!measured(r)||highConfidence(r))&&norm(r.text)===norm(e.answer));
    }
    // A failed scored decision must not fall back to a phrase-only approval.
    if((confirmation(p)&&p.step==='OFFER'||dave&&p.step==='RATES')&&
       [...finals.server,...finals.socket].some(dave?measured:qualifiesForSms)){
      e.fresh=false;e.conflict=true;
    }
    // Missing scores still use timing and agreement checks.
    if(ordinaryPrompt(p)){
      const low=[...finals.server,...finals.socket].find(row=>measured(row)&&!highConfidence(row));
      if(low){e.confidence=low.confidence;e.confidenceSource=low.confidenceSource;}
    }
    if(timeout||!e.answer){e.fresh=false;e.conflict=true;e.ordinary=false;}
    if(['streetAddress','houseNumber','streetName'].includes(p.field)){
      e.addressDisputed=partial.some(w=>addressConflict(w.text,e.answer));
    }
    trace(s,'evidence',{step:p.step,id,path:'checks',played,...diagnosis,confidence:e.confidence,equipmentReply:!!p.equipment&&e.equipmentReply,audioReview:!!s.prompt.review,addressDisputed:e.addressDisputed,split:e.split,fresh:e.fresh,conflict:e.conflict,changed:e.changed,questioned:e.questioned,ordinary:e.ordinary,timeout,refusal:e.refusal});
    issue(manager.next(id,e.answer,{...e,played,...diagnosis}));
  }
  const versions=m=>[m.transcript,m.originalTranscript,m.metadata?.llmConsumedTranscript].filter(x=>typeof x==='string');
  function server(m){
    if(stopped)return;
    // Late webhooks for an earlier attempt cannot populate or invalidate
    // the new window. Still act on a reported hazard or withdrawn consent.
    if(m.role==='user'&&Number.isFinite(m.timestamp)&&m.timestamp<s.prompt.issuedAt){
      const words=versions(m);
      if(words.some(stopRequested))issue(manager.stopForHazard());
      if(words.some(refuses)){
        manager.revoke();
        if(['CONTACT','RATES','OFFER','CLARIFY_SMS','RECAP'].includes(manager.current().step))
          partial.push({text:words.find(refuses),disputed:true});
      }
      trace(s,'stale-input',{id:last});
      return;
    }
    observe(s,m,'server');accept(m,'server');
  }
  function accept(m,src){
    if(stopped)return;
    if(dave&&s.prompt.answering){
      if(m.role==='assistant'&&m.type==='speech-update'&&m.status==='stopped')answerFinished();
      if(m.role==='user'&&m.type==='transcript'&&versions(m).some(stopRequested))
        return issue(manager.stopForHazard());
      if(m.type==='user-interrupted'||m.role==='user'&&
         (m.type==='transcript'||m.type==='speech-update'&&m.status==='started'))expire(last);
      return;
    }
    if(m.role==='assistant'&&m.type==='speech-update'&&m.status==='stopped'){
      if(!timer&&!manager.current().end)schedule(last,true,last===1?4500:9000);
      return;
    }
    if(m.role!=='user'&&m.type!=='user-interrupted')return;
    if(m.type==='transcript'){
      const words=versions(m);
      const prefix=s.events.slice(s.prompt.index).filter(e=>e.kind==='transcript'&&e.src===src&&e.role==='user');
      if(m.transcriptType==='final')prefix.pop(); // observe already recorded this final
      if(words.some(w=>stopRequested(w)||prefix.length&&stopRequested([...prefix.map(e=>e.words),w].join(' ')))){
        issue(manager.stopForHazard());return;
      }
      if(words.some(refuses))manager.revoke();
      if(dave)words.forEach(manager.checkOptOut);
      const current=manager.current();
      if(m.transcriptType==='final'&&(ordinaryPrompt(current)||confirmationTurn(current))&&!current.end){
        const text=typeof m.transcript==='string'?m.transcript.trim():'';
        if(ordinaryPrompt(current)&&cancelled(norm(text))){issue(manager.next(last,text));return;}
        // A delayed copy of a previous answer cannot fill a new field.
        const stale=Number.isFinite(m.timestamp)&&m.timestamp<s.prompt.issuedAt;
        if(text&&!stale&&s.events.length<470){
          const rows=finals[src];
          const score=!m.isFiltered&&!m.detectedThreats?.length&&text.length<=500?m.confidence:undefined;
          const row={text:text.slice(0,500),confidence:score,confidenceSource:m.confidenceSource};
          if(v25&&current.step==='RATES')row.versions=words;
          else if(current.step==='TOWN'||jobTurn(current)||v25&&current.step==='STREETADDRESS')row.versions=words.filter(w=>w.length<=500);
          // A cumulative revision replaces the same words, it isn't another burst.
          const previous=rows.at(-1);
          if(previous&&(v25?scoredIntake(current,row):confident(current,row))&&
             (norm(text)+' ').startsWith(norm(previous.text)+' '))rows.pop();
          rows.push(row);
        }
      }
      if(m.transcriptType==='final'||m.transcriptType==='partial'){
        if(confirmation(current)||v25&&confirmationTurn(current)){
          const stop=promptStop(s.events.slice(s.prompt.index),src,dave&&current.freeQuote);
          if(!stop||Number.isFinite(m.timestamp)&&(m.timestamp<=stop.at||m.timestamp<s.prompt.issuedAt||m.timestamp>Date.now()+1000))
            partial.push({text:'',disputed:true});
        }
        const compare=m.transcriptType==='final'&&compareVersions(current);
        for(const text of words){
          // Normalization removes punctuation, including a question mark on
          // the original callback reply that a later transcript may omit.
          if(norm(text)!==norm(m.transcript)||['CONTACT','RATES','RECAP','OFFER'].includes(current.step)&&/[?？]/.test(text))
            partial.push({text,disputed:true,equivalent:compare&&canRoute(current,text)&&canRoute(current,m.transcript)});
        }
      }
      if(m.transcriptType==='partial'){
        if(!m.interrupted&&!m.isFiltered&&!m.detectedThreats?.length&&
           Number.isFinite(m.timestamp)&&m.timestamp>=s.prompt.issuedAt&&m.timestamp<=Date.now()+1000)
          manager.interim(m.transcript);
        if(partial.length>100)return v25?failClosed('partial-limit'):stop();
        partial.push({text:m.transcript||'',disputed:!!(m.interrupted||m.isFiltered||m.detectedThreats?.length||
          words.some(x=>norm(x)!==norm(m.transcript)))});
      }
    }
    const p=manager.current();
    if(p.end){
      if(p.step==='SMS_PENDING')manager.revoke();
      if(m.type==='speech-update'&&m.status==='started')manager.revoke();
      return;
    }
    const turn=s.events.slice(s.prompt.index);
    if(directAnswer(p,finals,v25)){
      // A new burst after a final means the caller is still answering.
      // Don't commit the first fragment while the second is in progress.
      // Keep the independent deadline armed if its final never arrives.
      if(v25&&channels.some(src=>{
        const rows=turn.filter(e=>e.src===src&&e.role==='user');
        const final=rows.findLastIndex(e=>e.kind==='transcript'&&e.final);
        return final>=0&&rows.slice(final+1).some(e=>e.kind==='speech'&&e.status==='started');
      })){
        clearTimeout(timer);timer=undefined;return;
      }
      schedule(p.id,false);return;
    }
    const socketReply=confirmationTurn(p)&&finals.socket.some(r=>threshold(p)(r)&&canRoute(p,r.text));
    const pending=(!socketReply&&!turn.some(e=>e.src==='server'&&e.kind==='transcript'&&e.role==='user'))||
      channels.some(src=>turn.findLast(e=>e.src===src&&e.kind==='speech'&&e.role==='user')?.status==='started');
    schedule(p.id,pending);
  }
  function schedule(id,timeout,wait=9000){
    clearTimeout(timer);
    const p=manager.current();
    let delay=ordinaryPrompt(p)?maxPause+300:800;
    // Keep the whole 900 ms split-speech window. Skip only the extra
    // channel grace period when both feeds have already finished cleanly.
    if(!timeout&&v25&&ordinaryPrompt(p)&&!p.recorded&&!p.confirmName&&
       channels.every(src=>finals[src].length===1&&highConfidence(finals[src][0]))&&
       norm(finals.server[0].text)===norm(finals.socket[0].text)){
      const e=evidence(s.events.slice(s.prompt.index),partial,s.prompt.issuedAt);
      if(e.fresh&&!e.conflict&&!e.split&&!e.questioned&&!e.refusal)delay=maxPause+50;
    }
    timer=setTimeout(()=>{
      try{settle(id,timeout);}catch{failClosed('manager-error');}
    },timeout?wait:delay);
  }
  function stop(){stopped=true;clearTurn();}
  return {accept,server,stop,snapshot:manager.snapshot};
}
module.exports={connect,playback,evidence,addressConflict};
