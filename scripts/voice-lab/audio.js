'use strict';
// Build private, reproducible telephone-band audio from synthetic fixtures.
// No microphone, network, real phone numbers or provider recordings.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {cases}=require('./scenarios');
const {business}=require('./experiment');
const {target}=require('./assistants');
const rate=8000, frame=160;
const silence=n=>Buffer.alloc(n,255);
function synthesize(text,voice,dir){
  // Use a file instead of passing speech through a shell or a filter expression.
  fs.writeFileSync(path.join(dir,'speech.txt'),text,{mode:0o600});
  const proc=spawnSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',
    'flite=textfile=speech.txt:voice='+voice,'-ar',String(rate),'-ac','1','-f','mulaw','pipe:1'],
  {cwd:dir,maxBuffer:2000000});
  if(proc.status!==0||!proc.stdout?.length)throw Error('Requires FFmpeg with flite');
  // Trim the synthesizer's leading/trailing quiet samples. The sign bit
  // distinguishes positive and negative mu-law. Both signs have a zero.
  const active=b=>(b&127)<112;
  const start=proc.stdout.findIndex(active),last=proc.stdout.findLastIndex(active);
  if(start<0)throw Error('Empty speech');
  return proc.stdout.subarray(Math.max(0,start-80),last+81);
}
// Separate lanes avoid destroying one voice during simulated interruptions.
function render(lines,voice,speak,offsetMs=0){
  const clips=[];
  let end=0;
  for(const {role,message} of lines){
    const audio=speak(message,role==='user'?voice:'slt');
    const start=clips.length?Math.max(0,end+(role==='user'?offsetMs:300)*8):0;
    clips.push({role,audio,start});
    end=Math.max(end,start+audio.length);
  }
  const size=Math.ceil(end/frame)*frame;
  const lanes={user:silence(size),bot:silence(size)};
  for(const c of clips)c.audio.copy(lanes[c.role],c.start);
  return {lanes,frames:size/frame};
}
async function dialogue(c){
  const f=business();
  const lines=[{role:'bot',message:target('classic').firstMessage}];
  for(const message of c.answers){
    const result=await f.input(message);
    lines.push({role:'user',message});
    // Never synthesize a false claim of submission or read a synthetic number.
    if(result.reason==='fresh_permission'||f.posts.length){
      lines.push({role:'bot',message:'This test is complete. No actual messages were sent.'});
      break;
    }
    lines.push({role:'bot',message:result.text});
    if(result.endCall)break;
  }
  return lines;
}
function verify(lanes,frames){
  const {bot,user}=lanes;
  if(!Number.isSafeInteger(frames)||frames<=0||bot.length!==frames*frame||user.length!==bot.length)
    throw Error('Bad frame count');
  let overlapFrames=0,callerFrames=0,botFrames=0;
  const active=b=>(b&127)<112;
  for(let i=0;i<bot.length;i+=frame){
    const a=bot.subarray(i,i+frame).some(active),b=user.subarray(i,i+frame).some(active);
    if(a)botFrames++;
    if(b)callerFrames++;
    if(a&&b)overlapFrames++;
  }
  if(!callerFrames||!botFrames)throw Error('Silent fixture');
  return {callerFrames,botFrames,overlapFrames};
}
async function build(out){
  fs.mkdirSync(out,{mode:0o700});
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'voice-fixture-'));
  const cache=new Map();
  function speak(text,voice){
    const id=voice+'|'+text;
    if(!cache.has(id))cache.set(id,synthesize(text,voice,tmp));
    return cache.get(id);
  }
  const index=[];
  try{
    for(const [i,c] of cases.entries()){
      const voice=['kal','awb','rms','kal16'][i%4];
      const offsetMs=[500,1700,-250,850,-120][i%5];
      const lines=await dialogue(c);
      const {lanes,frames}=render(lines,voice,speak,offsetMs);
      for(const [role,bytes] of Object.entries(lanes)){
        fs.writeFileSync(path.join(out,c.id+'.'+role+'.ulaw'),bytes,{mode:0o600,flag:'wx'});
      }
      const read=role=>fs.readFileSync(path.join(out,c.id+'.'+role+'.ulaw'));
      const stats=verify({bot:read('bot'),user:read('user')},frames);
      if((offsetMs<0)!==(stats.overlapFrames>0))throw Error('Unexpected overlap in '+c.id);
      index.push({id:c.id,voice,offsetMs,frames,turns:lines.length,...stats});
    }
    const result={format:'G.711 mu-law mono',rate,frameMs:20,modelRuns:0,index};
    fs.writeFileSync(path.join(out,'index.json'),JSON.stringify(result,null,2),{mode:0o600,flag:'wx'});
    return result;
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
if(require.main===module)build(process.argv[2]).then(r=>console.log('Synthetic audio cases:',r.index.length))
  .catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={dialogue,render,verify,synthesize};
