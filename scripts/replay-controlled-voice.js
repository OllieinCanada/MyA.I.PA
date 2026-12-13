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
async function main(){
 const out=process.argv.find(x=>x.startsWith('--out='))?.slice(6)||fs.mkdtempSync(path.join(os.tmpdir(),'controlled-voice-'));
 fs.mkdirSync(out,{recursive:true,mode:0o700});
 const scenario=process.argv.find(x=>x.startsWith('--scenario='))?.slice(11)||'bounded-stop';
 if(!['bounded-stop','decision-tracker','timeline-rejection','timeline-success','answer-refinement'].includes(scenario))throw Error('Unknown synthetic call scenario.');
 const f=fixture(),app=express();app.use(express.json({limit:'128kb'}));
 const opening=Date.now()-100;
 f.rows.push({role:'bot',message:'How can I help you today?',time:opening,endTime:opening+20});
 registerControlledVoice({app,authenticate:(req,res,next)=>{if(req.headers['x-vapi-secret']!=='synthetic-only')return res.sendStatus(401);req.vapiWebhookAuthenticated=true;next();},
  prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{
  const exchanges=[];
  const inputs=scenario==='answer-refinement'?[...installation,'Yes, you may.']:['decision-tracker','timeline-success'].includes(scenario)?[...installation.slice(0,4),'Hi',...installation.slice(4),'Yes, you may.']:scenario==='timeline-rejection'?installation.slice(0,2):[...installation.slice(0,4),'Hi','Hi'];
  for(const input of inputs){
   const body={...await f.prepare(input,scenario==='timeline-rejection'&&exchanges.length===1?{questionTransform:()=> 'Is the ceiling fan already installed?'}:{}),stream:false};
   const response=await fetch('http://127.0.0.1:'+server.address().port+BASE_PATH+'/chat/completions',{
    method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-only'},body:JSON.stringify(body)});
   if(!response.ok){if(scenario==='timeline-rejection'&&response.status===409){exchanges.push({input,rejected:await response.json(),httpStatus:409});break;}throw Error('Synthetic HTTP rehearsal failed: '+response.status);}
   const result=await response.json();exchanges.push({input,output:result.choices[0].message});
   if(scenario==='answer-refinement'&&exchanges.length===1){
    const a=f.rows.at(-1),suffix='Please use the existing ceiling fan fixture.';a.message+=' '+suffix;a.endTime+=5;
    await f.observe({type:'transcript',role:'user',transcriptType:'final',transcript:suffix,timestamp:a.endTime});
    await f.observe({type:'conversation-update',artifact:{messages:f.rows},timestamp:a.endTime});
    const refined=await fetch('http://127.0.0.1:'+server.address().port+BASE_PATH+'/chat/completions',{method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-only'},
     body:JSON.stringify({call:f.call,messages:f.rows.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message})),stream:false})});
    if(!refined.ok)throw Error('Synthetic answer refinement failed');exchanges.push({input:a.message,output:(await refined.json()).choices[0].message});
   }
  }
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data,journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
  const endedReason=scenario==='timeline-rejection'?'call.in-progress.error-providerfault-custom-llm-llm-failed':'customer-ended-call';
  const retained=audit.buildAudit({...f.call,endedReason,artifact:{messages:[{role:'system',message:'MYAIPA_AGENT_VERSION: synthetic-tracker-demo-v1'},...f.rows]}},{journal,businessId:f.context.businessId});
  const report={...audit.exportAudit({id:1,businessId:f.context.businessId,externalId:f.call.id,endedReason,endedAt:new Date().toISOString(),status:scenario==='timeline-rejection'?'FAILED':'COMPLETED',
    toolCallSummary:{intakeReport:{version:1,audit:retained}}}),demonstration:true};
  const pdfPath=path.resolve(out,'call-check.pdf'),recordPath=path.resolve(out,'full-record.json');
  const bytes=pdf.renderPdf(report);
  if((bytes.toString('latin1').match(/\/Type \/Page\b/g)||[]).length!==1)throw Error('PDF must have exactly one page');
  fs.writeFileSync(pdfPath,bytes,{mode:0o600});
  fs.writeFileSync(recordPath,JSON.stringify({synthetic:true,realProviderRequests:0,exchanges,state:row,audit:report},null,2)+'\n',{mode:0o600});
  const recordText=path.resolve(out,'full-record.txt');fs.writeFileSync(recordText,audit.markdown(report),{mode:0o600});
  process.stdout.write(JSON.stringify({synthetic:true,exchanges:exchanges.length,pdf:pdfPath,fullRecord:recordPath,fullRecordText:recordText,actualSmsSent:0,audioVerified:false})+'\n');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
if(require.main===module)main().catch(error=>{process.stderr.write(error.message+'\n');process.exitCode=1;});
module.exports={main};
