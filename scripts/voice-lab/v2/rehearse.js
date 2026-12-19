'use strict';
// Drive both sides of the Vapi lab harness locally with generated audio.
// No ASR, GPT inference, telephony or provider credentials.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {cases}=require('../scenarios');
const {synthesize}=require('../audio');
const {session}=require('./session');
const {step}=require('./replay');
const {driver,caller}=require('./voice');
function rehearse(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'v2-offline-'));
  const cache=new Map();
  function speak(text,voice){
    const k=voice+text;
    if(!cache.has(k))cache.set(k,synthesize(text,voice,tmp));
    return cache.get(k);
  }
  let answers=0;
  try{
    for(const [i,c] of cases.entries()){
      const s=session();
      const guard=caller(c.answers);
      const clips=c.answers.map(t=>speak(t,['kal','awb','rms','kal16'][i%4]));
      const d=driver(clips,guard);
      let at=0;
      for(const [index,text] of c.answers.entries()){
        const question=s.snapshot().turn.text;
        const audio=speak(question,'slt');
        for(let offset=0;offset<audio.length;offset+=160){
          d.hear(audio.subarray(offset,offset+160),at);
          at+=20;
        }
        guard.transcript({type:'transcript',role:'assistant',transcriptType:'final',transcript:question});
        const clip=clips[index];
        for(let j=0;j<clip.length;j+=160){
          const frame=d.frame(at+1200+j/8);
          assert.ok(frame,c.id);
          assert.deepEqual(frame.subarray(0,Math.min(160,clip.length-j)),clip.subarray(j,j+160));
        }
        at+=1200+clip.length/8;
        step(s,text);
        answers++;
      }
      assert.equal(d.result().answersPlayed,c.answers.length);
      assert.equal(guard.blocked(),null);
      assert.equal(s.snapshot().closed.reason,c.outcome==='approved'?'approved_simulation':c.outcome);
    }
    return {cases:cases.length,answers,providerRequests:0,source:'local synthetic audio and scripted transcripts'};
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
if(require.main===module)console.log(rehearse());
