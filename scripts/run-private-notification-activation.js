'use strict';
// Main-branch operator bridge. Credentials stay in runner memory. Only encrypted
// evidence leaves this process; no environment writes or provider API requests.
const fs=require('node:fs');
const {clients}=require('./rollout-signup-assistant-policy');
const {run}=require('./activate-confirmed-notifications');
const {isClosedSignup}=require('../server/signupBusinessIdentity');
const {sealEvidence}=require('./postrelease-evidence-envelope');
const SERVICE='srv-d92503a8qa3s73crdpog',WORKSPACE='tea-d9247q1o3t8c73avjscg';
async function operate({apiKey,publicKey,action,release,planDigest,fetchImpl=fetch,makeClients=clients}){
 sealEvidence({},publicKey); // Validate encryption before any private read.
 if(!['preview','inspect','apply'].includes(action)||!/^[a-f0-9]{40}$/.test(release||'')
  ||(action==='apply'&&!/^[a-f0-9]{64}$/.test(planDigest||''))||!apiKey)throw Error('OPERATOR_INPUT_INVALID');
 async function get(path){const r=await fetchImpl('https://api.render.com/v1'+path,{headers:{Authorization:'Bearer '+apiKey,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});if(r.status!==200)throw Error('CONTROL_ACCESS_UNAVAILABLE');return r.json();}
 const raw=await get('/services/'+SERVICE),service=raw?.service||raw;
 if(service.id!==SERVICE||service.ownerId!==WORKSPACE||service.branch!=='main'||service.repo!=='https://github.com/OllieinCanada/MyA.I.PA')throw Error('SERVICE_IDENTITY_CHANGED');
 const selected={},seen=new Set();let cursor='',complete=false;
 const keys=['ADMIN_PASSWORD','ADMIN_TOTP_SECRET','SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS'];
 for(let page=0;page<10;page++){
  const rows=await get('/services/'+SERVICE+'/env-vars?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
  if(!Array.isArray(rows)||rows.length>100)throw Error('CONTROL_RESPONSE_INVALID');
  for(const row of rows){const v=row?.envVar;if(typeof v?.key!=='string'||seen.has(v.key))throw Error('CONTROL_RESPONSE_INVALID');seen.add(v.key);if(keys.includes(v.key))selected[v.key]=v.value;}
  if(rows.length<100){complete=true;break;}
  const next=rows.at(-1)?.cursor;if(typeof next!=='string'||!/^[a-zA-Z0-9_-]{1,500}$/.test(next)||next===cursor)throw Error('CONTROL_PAGINATION_INVALID');cursor=next;
 }
 if(!complete||!selected.ADMIN_PASSWORD||/^\*+$/.test(selected.ADMIN_PASSWORD))throw Error('ADMIN_ACCESS_UNAVAILABLE');
 let ids;try{ids=JSON.parse(selected.SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS);}catch{throw Error('SINGLE_TARGET_REQUIRED');}
 if(!Array.isArray(ids)||ids.length!==1||!Number.isSafeInteger(ids[0])||ids[0]<1)throw Error('SINGLE_TARGET_REQUIRED');
 const io=await makeClients(selected),health=await io.admin('/api/health/ready');
 if(health.ok!==true||health.releaseCommit!==release)throw Error('DEPLOYED_RELEASE_CHANGED');
 const inventory=await io.admin('/api/admin/signups');
 if(!Array.isArray(inventory.signups))throw Error('SIGNUP_INVENTORY_INVALID');
 const targets=inventory.signups.filter(s=>s.businessId===ids[0]&&!isClosedSignup(s));
 if(targets.length!==1)throw Error('SINGLE_SIGNUP_REQUIRED');
 const target={businessId:ids[0],signupAttemptId:targets[0].signupAttemptId};
 const result=await run({admin:io.admin,...target,action,release,planDigest});
 return sealEvidence({action,release,target,result,messagesSent:0},publicKey);
}
async function main(){
 const envelope=await operate({apiKey:process.env.RENDER_DIAGNOSTICS_API_KEY,publicKey:process.env.INSPECTION_PUBLIC_KEY,
 action:process.env.ACTIVATION_ACTION,release:process.env.ACTIVATION_RELEASE,planDigest:process.env.ACTIVATION_PLAN_DIGEST});
 fs.writeFileSync('notification-activation.encrypted.json',JSON.stringify(envelope)+'\n',{flag:'wx',mode:0o600});
 console.log('Private activation result encrypted. No calls or messages initiated.');
}
if(require.main===module)main().catch(()=>{console.error('Private activation stopped. Inspect encrypted evidence and operation state before any retry.');process.exitCode=1;});
module.exports={operate};
