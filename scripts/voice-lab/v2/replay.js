'use strict';
const {session,questions}=require('./session');
const {spokenQuestionKey:key}=require('../../../server/spokenQuestionMatch');
const {cases}=require('../scenarios');
const {manifest}=require('../experiment');
const fs=require('node:fs');

// Simulation-only transport. Synthetic playback completions never cross
// into the Vapi adapter. Each test creates its own isolated call.
function step(s,text,mode='ordered',gap=200){
  const {id,turn}=s.snapshot();
  const at=turn.number*20000;
  const event=(type,offset,props={})=>({type,session:id,token:turn.token,id:turn.token+type,
    at:at+offset,...props});
  const played=event('played',mode==='reordered'?800:0,{script:turn.text,end:at,complete:true,cleared:false});
  const final=event('final',gap+400,{text,start:at+gap});
  if(mode==='reordered')s.receive(final);
  s.receive(played);
  if(mode==='delayed')s.receive(event('partial',300,{text:'...'}));
  s.receive(final);
  if(mode==='duplicates'){s.receive(played);s.receive(final);s.receive({...final,id:'stale'+turn.number});}
}
function simulate(answers,mode){
  const s=session();
  for(const text of answers){
    if(s.snapshot().closed)break;
    step(s,text,mode);
  }
  return s.snapshot();
}

// Align to observed prompts only for retrospective replay. An altered or
// missing price cannot be reconstructed from the caller's yes.
function compatible(turn,line){
  const k=key(line)||'';
  if(!k)return false;
  if(turn.field==='job')return /how can (?:we|i) help|what .*work/.test(k);
  if(turn.field==='safety')return /^(?:got it a ceiling fan (?:repair|installation) )?is there an electrical safety concern right now$/.test(k);
  if(turn.field==='price')return k.replace('1000 dollars','one thousand dollars')
    .replace('900 dollars','nine hundred dollars').replace('labor is','labour is')===key(turn.text);
  if(turn.field==='name')return k==='what is your name'||k==='the team offers a free installation quote what is your name';
  return k===key(turn.text);
}
function replay({id,msgs},assumePlayback=false){
  if(!msgs?.length)return {id,stop:'no_dialogue'};
  const s=session();
  const prompts=[],events=[];
  // Combine consecutive final speech fragments from the same speaker.
  // Keep the original transcript intact. Never synthesize missing words.
  const lines=[];
  for(const m of msgs){
    const role=m.role==='assistant'?'bot':m.role;
    if(!['bot','user'].includes(role)||typeof m.message!=='string')continue;
    if(lines.at(-1)?.role===role)lines.at(-1).message+=' '+m.message;
    else lines.push({role,message:m.message,time:m.time,end:m.end});
    lines.at(-1).end=m.end;
  }
  // Inspect the entire record even after the first incompatible question.
  // Never feed a later yes/no to a new, unrelated pending field.
  const review=[];
  for(const [i,line] of lines.entries()){
    if(line.role!=='user')continue;
    const prompt=lines[i-1];
    const gap=Number.isFinite(line.time)&&Number.isFinite(prompt?.end)?Math.round(line.time-prompt.end):null;
    const field=Object.entries(questions).find(([field,text])=>
      compatible({field,text},prompt?.message))?.[0];
    review.push({field:field||'unmatched',gapMs:gap});
  }
  let stop=review.length?'end_of_record':'no_caller_reply';
  for(const m of lines){
    if(m.role==='bot'||m.role==='assistant'){prompts.push(m.message);continue;}
    if(m.role!=='user')continue;
    const {turn}=s.snapshot();
    if(!turn){stop='closed';break;}
    if(!compatible(turn,prompts.join(' '))){stop='different_prompt';break;}
    prompts.length=0;
    if(turn.field==='permission'){stop='sms_evidence_required';break;}
    if(!assumePlayback){stop='no_media_receipt';break;}
    if(turn.field==='price'){
      // A new question that starts during the final answer isn't evidence
      // the speaker waited. Keep the price pending in this review.
      const following=lines[lines.indexOf(m)+1];
      if(Number.isFinite(m.end)&&Number.isFinite(following?.time)&&following.time<m.end){
        stop='response_before_final';
        break;
      }
    }
    const gap=review[events.length].gapMs;
    if(gap!==null&&gap<0){stop='overlapping_speech';break;}
    step(s,m.message,'ordered',gap??200);
    const result=s.snapshot();
    events.push({field:turn.field,rule:result.trace.at(-1)?.rule,next:result.turn?.field});
    if(result.closed){stop=result.closed.reason;break;}
  }
  return {id,stop,review,events,expected:s.snapshot().turn?.field,
    callerTurns:lines.filter(m=>m.role==='user').length,
    priceQuestions:lines.filter(m=>m.role==='bot'&&/would you like to continue/i.test(m.message)).length,
    retries:lines.filter(m=>m.role==='bot'&&/would you like to try again/i.test(m.message)).length};
}
async function config(){
  const {targets,tester,scenarios}=await manifest();
  const assistant=targets.find(t=>t.model.model==='gpt-live-1.1');
  assistant.name='MyAIPA V2 pricing recovery';
  assistant.model.speaker.instructions+='\nUse the greeting once. If the job and name were volunteered, remember them. Never tell the caller a message was sent. If a question fails twice, stop and request human review. Never enter a retry loop.';
  const {instruct,probes,personality}=require('./pricing');
  instruct(assistant);
  const pricingTests=probes().map((scenario,i)=>({scenario,caller:personality(tester,scenario,i===1)}));
  return {assistant,tester,pricingTests,scenarios:scenarios.filter(s=>cases.some(c=>c.id===s.id)),
    probes:scenarios.filter(s=>!cases.some(c=>c.id===s.id))};
}
async function main([cmd,file]){
  if(cmd==='export')return config();
  if(cmd==='score')return require('./score')(JSON.parse(fs.readFileSync(file,'utf8')));
  if(cmd==='replay'){
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!Array.isArray(data)||!data.every(r=>Number.isSafeInteger(r.id))||
      new Set(data.map(r=>r.id)).size!==data.length)throw Error('Invalid call IDs');
    return {mode:'counterfactual with simulated playback; no permission or action',results:data.map(r=>replay(r,true))};
  }
  throw Error('Use export or replay FILE');
}
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,2)))
  .catch(()=>{console.error('Check command and private speech input.');process.exitCode=1;});
module.exports={config,step,simulate,replay,compatible};
