'use strict';
const {norm}=require('./copyPolicy');
const {canonical}=require('./firstryRecapAudio');
const {corroborates}=require('./firstryPromptProof');
const {denied}=require('./firstry');
const {create,hazard}=require('./firstryBackend24');
const {trace}=require('./labStream');
const clean=s=>canonical(s).replace(/\bsix\b/g,'6').replace(/\b6 in the evening\b/g,'6 pm');
const channels=['socket','server'];
function playback(s,p,events){
  if(p.recorded)return corroborates(s,p.step);
  if(s.telemetry.parseErrors||events.some(e=>e.kind==='interrupt'||e.disputed))return false;
  return channels.every(src=>{
    const r=events.filter(e=>e.src===src&&e.role==='assistant');
    const edges=r.filter(e=>e.kind==='speech');
    const words=r.filter(e=>e.kind==='transcript'&&e.final).map(e=>e.words).join(' ');
    return edges.length===2&&edges[0].status==='started'&&edges[1].status==='stopped'&&
      edges[0].ms<edges[1].ms&&s.voiced>edges[0].ms-500&&Math.abs(s.voiced-edges[1].ms)<800&&
      clean(words)===clean(p.text);
  });
}
// Compare the two paths separately. Only one fresh, consistent final after
// playback can approve a protected prompt. No caller fixture data here.
function evidence(events,partials,issuedAt){
  let conflict=false,fresh=true;
  const lines=channels.map(src=>{
    const rows=events.filter(e=>e.src===src&&e.role==='user');
    const finals=rows.filter(e=>e.kind==='transcript');
    const edges=rows.filter(e=>e.kind==='speech');
    const stop=events.findLast(e=>e.src===src&&e.kind==='speech'&&e.role==='assistant'&&e.status==='stopped');
    if(finals.length!==1||!stop||rows.some(e=>e.ms<=stop.ms)||edges.length!==2||
       edges[0].status!=='started'||edges[1].status!=='stopped'||edges[1].ms<=edges[0].ms||
       finals[0].ms<edges[0].ms||Math.abs(finals[0].ms-edges[1].ms)>1800)fresh=false;
    if(rows.some(e=>e.disputed)||finals.some(e=>!e.final||!e.words?.trim()||
       src==='server'&&(!Number.isFinite(e.at)||e.at<issuedAt||e.at>Date.now()+1000)))conflict=true;
    if(src==='server'&&stop&&(!Number.isFinite(stop.at)||!edges.every(e=>e.at>stop.at)))fresh=false;
    return finals.map(e=>e.words).join(' ');
  });
  const answer=lines[1],value=norm(answer);
  const stable=!!value&&!conflict&&norm(lines[0])===value&&
    !partials.some(w=>w.disputed||hazard(w.text)||denied.test(norm(w.text)));
  // An evolving recognition hypothesis can differ from a valid question
  // like “Could you inspect my panel?”. Never use that exception for yes/no.
  const questioned=lines.some(x=>/[?？]/.test(x));
  const changed=partials.some(w=>/[?？]/.test(w.text)||!value.startsWith(norm(w.text)));
  conflict=!stable||questioned||changed;
  const ordinary=stable&&fresh&&!partials.some(w=>!value.startsWith(norm(w.text))&&
    /\b(?:no|not|dont|instead|wrong|actually|cancel|change|wait|stop|never|different)\b/.test(norm(w.text)));
  return {answer,conflict,fresh:fresh&&!conflict,ordinary,questioned,changed};
}
function connect(s,number,library,send){
  const manager=create(number);
  let timer,stopped=false,partial=[],last=0;
  function issue(p){
    if(stopped||!p||p.id<=last)return;
    clearTimeout(timer);last=p.id;partial=[];
    const message={type:'request-complete',role:'assistant',content:p.text,endCallAfterSpokenEnabled:false};
    const fixed=p.recorded?library.issue({result:p.step,message}):null;
    if(p.recorded&&!fixed)throw Error('missing recording');
    trace(s,'order',{step:p.step,id:p.id,text:p.text,terminal:!!p.end});
    s.prompt={index:s.events.length,issuedAt:Date.now(),offset:Math.max(s.end,32*(Date.now()-s.start)),
      ...(fixed?{...fixed,frames:[]}:{})};
    if(fixed)s.recordings.push(s.prompt);
    if(p.step!=='OPEN')send({type:'say',content:message.content,interruptAssistantEnabled:p.step==='DANGER',
      endCallAfterSpoken:!!p.end,interruptionsEnabled:p.step!=='DANGER'});
  }
  issue(manager.current());
  function settle(id){
    const p=manager.current();
    if(stopped||id!==p.id||p.end)return;
    const turn=s.events.slice(s.prompt.index);
    const e=evidence(turn,partial,s.prompt.issuedAt);
    if(!e.answer||s.events.length>=470||s.play?.length)return;
    const played=playback(s,p,turn);
    trace(s,'evidence',{step:p.step,id,played,fresh:e.fresh,conflict:e.conflict,changed:e.changed,questioned:e.questioned,ordinary:e.ordinary});
    issue(manager.next(id,e.answer,{...e,played}));
  }
  function accept(m,src){
    if(stopped||m.role!=='user'&&m.type!=='user-interrupted')return;
    if(m.type==='transcript'){
      const words=[m.transcript,m.originalTranscript,m.metadata?.llmConsumedTranscript].filter(x=>typeof x==='string');
      if(words.some(hazard)){issue(manager.emergency());return;}
      if(words.some(x=>denied.test(norm(x))||/^no(pe)?$/.test(norm(x))))manager.revoke();
      if(src==='server'&&m.transcriptType==='final'&&words.some(x=>norm(x)!==norm(m.transcript)))
        partial.push({text:'',disputed:true});
      if(src==='server'&&m.transcriptType==='partial'){
        if(partial.length>100){stop();return;}
        partial.push({text:m.transcript,disputed:!!(m.interrupted||m.isFiltered||m.detectedThreats?.length||
          words.some(x=>norm(x)!==norm(m.transcript)))});
      }
    }
    const p=manager.current();
    if(p.end){
      if(m.type==='speech-update'&&m.status==='started')manager.revoke();
      return;
    }
    clearTimeout(timer);
    const turn=s.events.slice(s.prompt.index);
    if(!turn.some(e=>e.src==='server'&&e.kind==='transcript'&&e.role==='user'))return;
    if(channels.some(src=>turn.findLast(e=>e.src===src&&e.kind==='speech'&&e.role==='user')?.status==='started'))return;
    timer=setTimeout(()=>{try{settle(p.id);}catch{stop();trace(s,'manager-error');}},800);
  }
  function stop(){stopped=true;clearTimeout(timer);}
  return {accept,stop,snapshot:manager.snapshot};
}
module.exports={connect,playback,evidence};
