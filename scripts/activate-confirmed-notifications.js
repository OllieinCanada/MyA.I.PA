'use strict';
// Authenticated operator client. No Render credentials, provider mutation or
// runtime flag edits here; only the guarded backend can publish an assistant.
const {clients}=require('./rollout-signup-assistant-policy');
const {loadProjectEnv}=require('./_helpers');
async function run({admin,businessId,signupAttemptId,action='preview',planDigest,release}){
 if(!Number.isSafeInteger(businessId)||businessId<1||!/^signup_[a-f0-9]{32}$/.test(signupAttemptId||'')
   ||!['preview','inspect','apply'].includes(action))throw Error('Exact activation target required');
 const path='/api/admin/automatic-notifications/activation',target={businessId,signupAttemptId};
 const post=body=>admin(path,{method:'POST',body:{...target,...body}});
 if(action==='inspect')return post({action});
 if(action==='apply'){
  if(!/^[a-f0-9]{64}$/.test(planDigest||'')||!/^[a-f0-9]{40}$/.test(release||''))throw Error('Reviewed digest and deployed release required');
  const health=await admin('/api/health/ready');
  if(health.ok!==true||health.releaseCommit!==release)throw Error('Deployed release changed');
 }
 const preview=await post({action:'preview'});
 if(action==='preview')return preview;
 if(preview.runtimeReady!==true||preview.planDigest!==planDigest)throw Error('Fresh preview differs or runtime is not enabled');
 return post({action:'apply',planDigest,confirmation:'ACTIVATE_CONFIRMED_TEXTS'});
}
async function main(){
 const args=process.argv.slice(2),allowed=['business-id','attempt','action','plan-digest','release'];
 const values={};
 for(const arg of args){const match=/^--([^=]+)=(.+)$/.exec(arg);if(!match||!allowed.includes(match[1])||values[match[1]])throw Error('Invalid activation argument');values[match[1]]=match[2];}
 const io=await clients(loadProjectEnv());
 console.log(JSON.stringify(await run({admin:io.admin,businessId:Number(values['business-id']),signupAttemptId:values.attempt,
  action:values.action||'preview',planDigest:values['plan-digest'],release:values.release}),null,2));
}
if(require.main===module)main().catch(()=>{console.error('Activation command stopped. Inspect saved operation state before any retry.');process.exitCode=1;});
module.exports={run};
