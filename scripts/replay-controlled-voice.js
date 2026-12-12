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
 if(!['bounded-stop','decision-tracker'].includes(scenario))throw Error('Use bounded-stop or decision-tracker scenario.');
 const f=fixture(),app=express();app.use(express.json({limit:'128kb'}));
 registerControlledVoice({app,authenticate:(req,res,next)=>{if(req.headers['x-vapi-secret']!=='synthetic-only')return res.sendStatus(401);req.vapiWebhookAuthenticated=true;next();},
  prisma:f.stub.db,readContext:f.readContext,env:f.env,send:f.sender});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{
  const exchanges=[];
  const inputs=scenario==='decision-tracker'?[...installation.slice(0,4),'Hi',...installation.slice(4),'Yes, you may.']:[...installation.slice(0,4),'Hi','Hi'];
  for(const input of inputs){
   const body={...await f.prepare(input),stream:false};
   const response=await fetch('http://127.0.0.1:'+server.address().port+BASE_PATH+'/chat/completions',{
    method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-only'},body:JSON.stringify(body)});
   if(!response.ok)throw Error('Synthetic HTTP rehearsal failed: '+response.status);
   const result=await response.json();exchanges.push({input,output:result.choices[0].message});
  }
  const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data,journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
  const retained=audit.buildAudit({...f.call,artifact:{messages:[{role:'system',message:'MYAIPA_AGENT_VERSION: synthetic-tracker-demo-v1'},...f.rows]}},{journal,businessId:f.context.businessId});
  const report={...audit.exportAudit({id:1,businessId:f.context.businessId,externalId:f.call.id,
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
