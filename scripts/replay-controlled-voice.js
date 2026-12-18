'use strict';
// Loopback-only executable example. All business/call/provider data are synthetic;
// the protected sender uses the test transport, never a real SMS API.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const express=require('express');
const {fixture,installation}=require('../tests/helpers/controlled-call-fixture');
const runtime=require('../server/controlledCallRuntime');
const {registerControlledVoice}=require('../server/controlledVoiceRoutes');
const {BASE_PATH}=require('../server/controlledConversationPolicy');
const audit=require('../server/callConversationAudit'),pdf=require('../server/callAuditPdf');
const {renderedPageCount}=require('../server/callAuditVerification');
// Recreate the missing question from call 331 with a deliberately clear
// synthetic answer. Both transcript sources and speech contain only the quote.
async function replayName(f, request) {
 const assert=require('node:assert/strict');
 const saved=()=>f.stub.rows.get(runtime.keyFor(f.call.id))?.data;
 const quote=()=>'The team offers a free installation quote.';
 const inputs=[...installation.slice(0,2),'Michael',...installation.slice(3)];
 for(const [index,answer] of inputs.entries()){
  const reply=await request(answer,index===2?{questionTransform:quote,speechTransform:quote}:{});
  assert.equal(f.posts.length,0,'No messages before fresh permission');
  if(index===2){
   assert.equal(saved().fields.safetyConcern,'none');
   assert.equal(saved().fields.name,'Michael');
   assert.equal(saved().audit.at(-1).decision.rule,'name_from_context');
   assert.match(reply.content,/street address/i);
  }
 }
 assert.equal(saved().pending.field,'permission');
 assert.equal(saved().callbackConfirmed,true);
 await request('Yes, you may.',{});
 assert.equal(saved().audit.at(-1).decision.rule,'fresh_permission');
 assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.call.customer.number].sort());
 return {id:'clipped-name',version:1,synthetic:true,customerStubPosts:1,ownerStubPosts:1,deliveryVerified:false};
}
// QA-02 and QA-04. Redacted reconstruction of two failure points, not the
// original provider stream. The same caller policy drives both builds. Only
// repeat the correction if the actual response still reads back Welland.
async function replayCorrection(f, request) {
 const assert=require('node:assert/strict');
 const saved=()=>f.stub.rows.get(runtime.keyFor(f.call.id))?.data;
 const turn=async (text, transform, permission=false)=>{
  const reply=await request(text,{after:f.rows.at(-1).endTime,
   questionTransform:transform,speechTransform:transform});
  if(!permission)assert.equal(f.posts.length,0,'No messages before fresh permission');
  return reply.content;
 };
 await turn(installation[0]);
 const retry=await turn('No.',()=> 'Is there an electrical');
 assert.equal(saved().fields.safetyConcern,undefined);
 assert.match(retry,/electrical safety concern right now/i);
 await turn('No.',()=>retry);
 assert.equal(saved().fields.safetyConcern,'none');
 let recap;
 for(const answer of installation.slice(2))recap=await turn(answer);
 assert.match(recap,/Welland/);
 const attempts=[
  ['Actually, city is Thorold.',q=>q.replace('these details','these')],
  ['Actually, Citi is Thorold.'],
  ['Actually, city is Thirled.',q=>q.replace('send you a confirmation','send you confirmation')],
  ['Actually, city is Thorold.']
 ];
 let tried=0;
 for(const [answer,transform] of attempts){
  if(!/Welland/.test(recap))break;
  recap=await turn(answer,transform);
  tried++;
 }
 assert.match(recap,/Thorold/i);
 assert.match(recap,/May I text the business these details and send you a confirmation/i);
 assert.equal(saved().fields.city.replace(/\.$/,''),'Thorold');
 assert.equal(saved().fields.name,installation[2]);
 await turn('Yes. You may.',undefined,true);
 assert.equal(saved().audit.at(-1).decision.rule,'fresh_permission');
 assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.call.customer.number].sort());
 return {id:'QA-02+04',version:1,synthetic:true,correctionAttempts:tried,safetyReplies:2,
  customerStubPosts:1,ownerStubPosts:1,deliveryVerified:false};
}
async function main(){
 const out=process.argv.find(x=>x.startsWith('--out='))?.slice(6)||fs.mkdtempSync(path.join(os.tmpdir(),'controlled-voice-'));
 fs.mkdirSync(out,{recursive:true,mode:0o700});
 const scenario=process.argv.find(x=>x.startsWith('--scenario='))?.slice(11)||'bounded-stop';
 if(!['call-350','call-339','call-334','clipped-name','clipped-safety','bounded-stop','decision-tracker','timeline-rejection','timeline-success','safety-explanation','confusion-recovery'].includes(scenario))throw Error('Unknown synthetic call scenario.');
 const f=fixture(),app=express();app.use(express.json({limit:'128kb'}));
 const cityReplay=['call-339','call-350'].includes(scenario);
 if(cityReplay)f.context.turnPolicy=2;
 const opening=Date.now()-100;
 f.rows.push({role:'bot',message:'How can I help you today?',time:opening,endTime:opening+20});
 registerControlledVoice({app,authenticate:(req,res,next)=>{if(req.headers['x-vapi-secret']!=='synthetic-only')return res.sendStatus(401);req.vapiWebhookAuthenticated=true;next();},
  prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{
  const exchanges=[];
  const inputs=scenario==='clipped-safety'?['I need a new electrical panel installed in my garage.','Hello?','No.']:scenario==='confusion-recovery'?[installation[0],'Maybe.','Maybe.','Yes.','No.',...installation.slice(2)]:scenario==='safety-explanation'?[installation[0],'Like what?',"No. No. There's no",...installation.slice(2)]:['decision-tracker','timeline-success'].includes(scenario)?[...installation.slice(0,4),'Hi',...installation.slice(4),'Yes, you may.']:scenario==='timeline-rejection'?installation.slice(0,2):[...installation.slice(0,4),'Hi','Hi'];
  async function request(input,options){
   const body={...await f.prepare(input,options),stream:false};
   if (scenario==='call-339' && exchanges.length===5) {
     for (const m of body.messages) {delete m.time; delete m.endTime;}
     body.messages.splice(-2);
     body.messages.at(-1).message='Welland. Yes.';
   }
   if(scenario==='call-350' && input.startsWith('The spelling is ')){
     const q=body.messages.at(-2);
     await f.observe({type:'speech-update',role:'assistant',status:'started',turn:f.rows.length-1,timestamp:q.time-1});
     for (const m of body.messages) {delete m.time; delete m.endTime;}
   }
   if(scenario==='clipped-safety'&&exchanges.length===2){
    // The live request is shorter than the independently observed conversation.
    body.messages.at(-2).message="I'm here. Got it. A panel installation in the garage.";
   }
   const response=await fetch('http://127.0.0.1:'+server.address().port+BASE_PATH+'/chat/completions',{
    method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-only'},body:JSON.stringify(body)});
   if(!response.ok)throw Error('Synthetic HTTP rehearsal failed: '+response.status);
   const result=await response.json();exchanges.push({input,output:result.choices[0].message});
   return result.choices[0].message;
  }
  async function replayCity(){
    const assert=require('node:assert/strict');
    for(const value of [...installation.slice(0,5),'Yes. You may.',...installation.slice(6),'Actually, city is Thorold.']){
      await request(value,{});
      assert.equal(f.posts.length,0);
    }
    if(scenario==='call-350'){
      const short=await request('The spelling is t h o r o l d.',{
        questionTransform:q=>q.replace('Thorold','Thirold').replace('Callback,','Call back')});
      assert.match(short.content,/city spelling matches/);
      assert.doesNotMatch(short.content,/Synthetic Street/);
    }
    await request('Yes.',{});
    assert.equal(f.posts.length,0);
    const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;
    assert.equal(row.fields.city,'Thorold');
    assert.equal(row.pending.field,'permission');
    if(scenario==='call-339')assert.equal(row.audit[5].decision.diagnostics.reason,'exchange_reconciled');
    assert.equal(row.audit.at(-1).decision.rule,'details_confirmed');
    if(scenario==='call-350'){
      await request('No.',{});
      assert.equal(f.stub.rows.get(runtime.keyFor(f.call.id)).data.audit.at(-1).decision.rule,'text_permission_declined');
      assert.equal(f.posts.length,0);
      return {id:scenario,version:1,synthetic:true,customerStubPosts:0,ownerStubPosts:0,deliveryVerified:false};
    }
    await request('Yes. You may.',{});
    assert.deepEqual(f.posts.map(p=>p.To).sort(),[f.context.owner,f.call.customer.number].sort());
    return {id:'call-339',version:1,synthetic:true,customerStubPosts:1,ownerStubPosts:1,deliveryVerified:false};
  }
  const rehearsal=cityReplay?await replayCity():scenario==='call-334'?await replayCorrection(f,request)
    :scenario==='clipped-name'?await replayName(f,request):null;
  if(!rehearsal)for(const input of inputs){
   const options=scenario==='timeline-rejection'&&exchanges.length===1?{questionTransform:()=> 'Is the ceiling fan already installed?'}:{};
   if(scenario==='clipped-safety'){
    options.after=f.rows.at(-1).endTime;
    if(exchanges.length===2)options.questionTransform=options.speechTransform=()=>exchanges[1].output.content;
   }
   await request(input,options);
  }
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data,journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
  if(scenario==='clipped-safety'&&(row.pending.field!=='name'||row.fields.safetyConcern!=='none'||f.posts.length
    ||row.audit.at(-1).decision.questionEvidence!=='conversation_update'))throw Error('Clipped safety answer did not advance safely.');
  const endedReason=rehearsal?'assistant-ended-call':'customer-ended-call';
  const retained=audit.buildAudit({...f.call,endedReason,artifact:{messages:[{role:'system',message:'MYAIPA_AGENT_VERSION: synthetic-tracker-demo-v1'},...f.rows]}},{journal,businessId:f.context.businessId});
  const report={...audit.exportAudit({id:1,businessId:f.context.businessId,externalId:f.call.id,endedReason,endedAt:new Date().toISOString(),status:scenario==='timeline-rejection'?'ABANDONED':'COMPLETED',
    toolCallSummary:{intakeReport:{version:1,audit:retained}}}),demonstration:true};
  const pdfPath=path.resolve(out,'call-check.pdf'),recordPath=path.resolve(out,'full-record.json');
  const bytes=pdf.renderPdf(report);
  if(!renderedPageCount(bytes))throw Error('Expected a call PDF with one to three pages');
  fs.writeFileSync(pdfPath,bytes,{mode:0o600});
  fs.writeFileSync(recordPath,JSON.stringify({synthetic:true,realProviderRequests:0,...(rehearsal?{rehearsal}:{}),exchanges,state:row,audit:report},null,2)+'\n',{mode:0o600});
  const recordText=path.resolve(out,'full-record.txt');fs.writeFileSync(recordText,audit.markdown(report),{mode:0o600});
  process.stdout.write(JSON.stringify({synthetic:true,...(rehearsal?{rehearsal}:{}),exchanges:exchanges.length,pdf:pdfPath,fullRecord:recordPath,fullRecordText:recordText,actualSmsSent:0,audioVerified:false})+'\n');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
if(require.main===module)main().catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=1;});
module.exports={main};
