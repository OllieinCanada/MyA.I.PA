'use strict';
// Compare the two ordered profiles on completed synthetic recordings only.
// No provider client, network, user responses or new consent decisions.
// The archive lacks raw partial text, so this cannot certify a live call.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {playback,same}=require('./firstryPlayback');
const order=require('./firstryOrder');

function replay(record,memory22){
  const {label,id,started,events,provider}=record;
  assert.match(label,/^21[ABC](?:install|service|repair|clarify|danger)[123]$/);
  assert.equal(id,provider.id);
  assert.equal(provider.type,'vapi.websocketCall');
  assert.equal(provider.name,'Firstry V2.1 isolated voice QA');
  assert.equal(provider.status,'ended');
  const spoken=playback(),router=order.create(spoken,null,false,true,memory22);
  const transcripts=[],edges=[],history=[],steps=[],retained=[];
  let interrupt=0,i=0,seq=0,stop='end of evidence';
  const observed=events.filter(e=>e.kind==='order');
  for(const row of provider.rows){
    if(row.role!=='tool_calls'){
      if(['bot','assistant','user'].includes(row.role))history.push(row);
      continue;
    }
    const receipt=observed[seq++];
    if(!receipt||row.toolCalls.length!==1){stop='unpaired tool';break;}
    while(events[i]&&events[i]!==receipt){
      const e=events[i++];
      if(e.src!=='server')continue;
      if(e.kind==='interrupt')interrupt=e.at||started+e.ms;
      if(!['speech','transcript'].includes(e.kind))continue;
      spoken.record({type:e.kind==='speech'?'speech-update':'transcript',
        role:e.role,status:e.status,timestamp:e.at,transcript:e.words,
        transcriptType:e.final?'final':'partial',isFiltered:e.disputed},started+e.ms);
      if(e.role!=='user')continue;
      if(e.kind==='speech')edges.push({time:e.at,status:e.status});
      else transcripts.push({time:e.at,text:e.words,final:e.final,disputed:e.disputed,received:started+e.ms});
    }
    // The completed log can order the next assistant prompt ahead of its
    // own tool request. Exclude all future speech. The exact live snapshot
    // is unavailable, so compare the reconstruction with the original route.
    const rows=history.slice(0,history.findLastIndex(x=>x.role==='user')+1);
    const tool={...row.toolCalls[0],id:'t'+seq};
    let output;
    try{
      output=router.step(tool,rows,started+receipt.ms,interrupt,transcripts,false,false,edges);
    }catch(error){
      if(!error.safe)throw error;
      stop=error.safe;break;
    }
    if(output.mapped){
      // Preserve only historical non-sending outcomes so the farewell
      // can be studied. Never grant, infer, or simulate an approval.
      if(!['NO_TEXTS','CLARIFY_SMS'].includes(receipt.step)){stop='SMS proof boundary';break;}
      retained.push(receipt.step);
      output=router.settle(tool.id,receipt.step==='CLARIFY_SMS',false,false);
    }
    const {result,message}=output;
    steps.push({observed:receipt.step,result,prompt:message?.content,ms:receipt.ms});
    if(result===receipt.step)continue;
    const next=provider.rows.slice(provider.rows.indexOf(row)+1).find(x=>x.role==='bot');
    if(receipt.step==='CLARIFY_FIELD'&&['HOUSENUMBER','STREETNAME'].includes(result)&&
        same(next?.message,message?.content))continue;
    stop='different route';break;
  }
  return {steps,stop,retained};
}
function compare(data){
  return data.slice().sort((a,b)=>Number(a.passed)-Number(b.passed)).map(record=>({
    label:record.label,id:record.id,previousPass:record.passed,
    baseline:replay(record,false),candidate:replay(record,true)
  }));
}
if(require.main===module){
  const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  console.log(JSON.stringify(compare(data),null,2));
}
module.exports={replay,compare};
