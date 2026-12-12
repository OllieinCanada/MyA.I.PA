'use strict';
const {sealEvidence}=require('./postrelease-evidence-envelope');
function inspectedFetch(fetchImpl,requests){return async(url,init={})=>{
 const u=new URL(url),method=init.method||'GET';let stage;
 if(u.origin==='https://api.render.com'&&method==='GET'&&/^\/v1\/services\/srv-d92503a8qa3s73crdpog(?:\/env-vars)?$/.test(u.pathname))stage=u.pathname.endsWith('env-vars')?'render_environment':'render_service';
 else if(u.origin==='https://api.myaipa.ca'){
  const paths={'/api/admin/login':['POST','admin_login'],'/api/health/ready':['GET','release_read'],'/api/admin/signups':['GET','signup_read'],'/api/admin/vapi/mappings':['GET','mapping_read'],'/api/admin/automatic-notifications/activation':['POST','activation_preview']};
  const p=paths[u.pathname];if(p&&p[0]===method)stage=p[1];
  if(stage==='activation_preview'&&JSON.parse(init.body||'null')?.action!=='preview')stage=null;
 }
 if(!stage)throw Error('DIAGNOSTIC_WRITE_REFUSED');
 const r=await fetchImpl(url,init),record={stage,http:r.status};requests.push(record);
 if(!r.ok){try{const p=await r.clone().json();if(/^(AUTOSMS_|ADMIN_)[A-Z_]+$/.test(p.code||''))record.code=p.code;}catch{}}
 return r;
};}
async function diagnose({operate,apiKey,publicKey,release,fetchImpl=fetch,makeClients,getFacts=()=>[],onFailure=async()=>null}){
 sealEvidence({},publicKey);const requests=[],original=global.fetch,wrapped=inspectedFetch(fetchImpl,requests);global.fetch=wrapped;
 let report;
 try{const previewEnvelope=await operate({apiKey,publicKey,release,action:'preview',fetchImpl:wrapped,...(makeClients?{makeClients}:{})});report={success:true,requests,previewEnvelope};}
 catch(e){report={success:false,requests,failureCode:/^[A-Z_]{1,80}$/.test(e.message||'')?e.message:'OPERATION_FAILED',providerFacts:await onFailure().catch(()=>({unavailable:true}))};}
 finally{global.fetch=original;}
 return sealEvidence({...report,targetFacts:getFacts(),scope:'read_only_activation_diagnosis',providerWrites:0,messagesSent:0},publicKey);
}
if(require.main===module){
 const {operate}=require('../activation-source/scripts/run-private-notification-activation');
 const {clients}=require('../activation-source/scripts/rollout-signup-assistant-policy');
 const {getTrialLifecycle}=require('../activation-source/server/trialUsagePolicy');
 const {isClosedSignup}=require('../activation-source/server/signupBusinessIdentity');
 const facts=[];let target,admin;const originalFetch=fetch;
 const onFailure=()=>target&&admin?require('./diagnose-private-provider').inspectTarget({signup:target,admin,apiKey:process.env.RENDER_DIAGNOSTICS_API_KEY,fetchImpl:originalFetch}):null;
 const makeClients=async env=>{const io=await clients(env);admin=io.admin;const ids=JSON.parse(env.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS);return {...io,admin:async(path,request)=>{const data=await io.admin(path,request);if(path==='/api/admin/signups')for(const s of data.signups.filter(s=>ids.includes(Number(s.businessId)))){if(!isClosedSignup(s))target=s;facts.push({businessId:s.businessId,signupAttemptId:s.signupAttemptId,assistantId:s.vapiAssistantId,phoneNumberId:s.vapiPhoneNumberId,lifecycle:getTrialLifecycle(s),closed:isClosedSignup(s),hasSubscription:Boolean(s.subscriptionId)});}return data;}}};
 diagnose({operate,makeClients,onFailure,getFacts:()=>facts,apiKey:process.env.RENDER_DIAGNOSTICS_API_KEY,publicKey:process.env.INSPECTION_PUBLIC_KEY,release:'dbc432f626b83b89ef8bb70286f709d872d95525'})
 .then(p=>console.log(JSON.stringify(p))).catch(()=>{console.error('Private read-only diagnosis unavailable.');process.exitCode=1;});
}
module.exports={diagnose,inspectedFetch};
