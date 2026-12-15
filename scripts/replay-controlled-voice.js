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
 if(!['clipped-safety','bounded-stop','decision-tracker','timeline-rejection','timeline-success','safety-explanation','confusion-recovery'].includes(scenario))throw Error('Unknown synthetic call scenario.');
 const f=fixture(),app=express();app.use(express.json({limit:'128kb'}));
 const opening=Date.now()-100;
 f.rows.push({role:'bot',message:'How can I help you today?',time:opening,endTime:opening+20});
 registerControlledVoice({app,authenticate:(req,res,next)=>{if(req.headers['x-vapi-secret']!=='synthetic-only')return res.sendStatus(401);req.vapiWebhookAuthenticated=true;next();},
  prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{
  const exchanges=[];
  const inputs=scenario==='clipped-safety'?['I need a new electrical panel installed in my garage.','Hello?','No.']:scenario==='confusion-recovery'?[installation[0],'Maybe.','Maybe.','Yes.','No.',...installation.slice(2)]:scenario==='safety-explanation'?[installation[0],'Like what?',"No. No. There's no",...installation.slice(2)]:['decision-tracker','timeline-success'].includes(scenario)?[...installation.slice(0,4),'Hi',...installation.slice(4),'Yes, you may.']:scenario==='timeline-rejection'?installation.slice(0,2):[...installation.slice(0,4),'Hi','Hi'];
  for(const input of inputs){
   const options=scenario==='timeline-rejection'&&exchanges.length===1?{questionTransform:()=> 'Is the ceiling fan already installed?'}:{};
   if(scenario==='clipped-safety'){
    options.after=f.rows.at(-1).endTime;
    if(exchanges.length===2)options.questionTransform=options.speechTransform=()=>exchanges[1].output.content;
   }
   const body={...await f.prepare(input,options),stream:false};
   if(scenario==='clipped-safety'&&exchanges.length===2){
    // The live request is shorter than the independently observed conversation.
    body.messages.at(-2).message="I'm here. Got it. A panel installation in the garage.";
   }
   const response=await fetch('http://127.0.0.1:'+server.address().port+BASE_PATH+'/chat/completions',{
    method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-only'},body:JSON.stringify(body)});
   if(!response.ok)throw Error('Synthetic HTTP rehearsal failed: '+response.status);
   const result=await response.json();exchanges.push({input,output:result.choices[0].message});
  }
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data,journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
  if(scenario==='clipped-safety'&&(row.pending.field!=='name'||row.fields.safetyConcern!=='none'||f.posts.length
    ||row.audit.at(-1).decision.questionEvidence!=='conversation_update'))throw Error('Clipped safety answer did not advance safely.');
  const endedReason='customer-ended-call';
  const retained=audit.buildAudit({...f.call,endedReason,artifact:{messages:[{role:'system',message:'MYAIPA_AGENT_VERSION: synthetic-tracker-demo-v1'},...f.rows]}},{journal,businessId:f.context.businessId});
  const report={...audit.exportAudit({id:1,businessId:f.context.businessId,externalId:f.call.id,endedReason,endedAt:new Date().toISOString(),status:scenario==='timeline-rejection'?'ABANDONED':'COMPLETED',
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
