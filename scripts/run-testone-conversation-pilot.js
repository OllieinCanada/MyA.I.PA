'use strict';
// Existing operator bridge; no credentials are logged, returned or persisted.
const fs = require('node:fs');
const { clients } = require('./rollout-signup-assistant-policy');
const { sealEvidence } = require('./postrelease-evidence-envelope');
const { run } = require('./testone-conversation-pilot');
async function operate({env=process.env,fetchImpl=fetch,makeClients=clients}={}) {
  sealEvidence({},env.INSPECTION_PUBLIC_KEY);
  if (!env.RENDER_DIAGNOSTICS_API_KEY) throw Error('OPERATOR_ACCESS_UNAVAILABLE');
  const get = async path => {
    const r=await fetchImpl('https://api.render.com/v1'+path,{method:'GET',headers:{Authorization:'Bearer '+env.RENDER_DIAGNOSTICS_API_KEY},redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('OPERATOR_READ_UNAVAILABLE');return r.json();
  };
  const id='srv-d92503a8qa3s73crdpog',raw=await get('/services/'+id),s=raw.service||raw;
  if(s.id!==id||s.ownerId!=='tea-d9247q1o3t8c73avjscg'||s.branch!=='main'||s.repo!=='https://github.com/OllieinCanada/MyA.I.PA')throw Error('OPERATOR_SERVICE_CHANGED');
  const selected={},seen=new Set();let cursor='',complete=false;
  for(let page=0;page<10;page++){
    const rows=await get('/services/'+id+'/env-vars?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
    if(!Array.isArray(rows)||rows.length>100)throw Error('OPERATOR_RESPONSE_INVALID');
    for(const row of rows){const v=row?.envVar;if(typeof v?.key!=='string'||seen.has(v.key))throw Error('OPERATOR_RESPONSE_INVALID');seen.add(v.key);if(['ADMIN_PASSWORD','ADMIN_TOTP_SECRET','VAPI_API_KEY'].includes(v.key))selected[v.key]=v.value;}
    if(rows.length<100){complete=true;break;}
    const next=rows.at(-1)?.cursor;if(typeof next!=='string'||!/^[a-zA-Z0-9_-]{1,500}$/.test(next)||next===cursor)throw Error('OPERATOR_PAGINATION_INVALID');cursor=next;
  }
  if(!complete||!selected.ADMIN_PASSWORD||!selected.VAPI_API_KEY)throw Error('OPERATOR_ACCESS_UNAVAILABLE');
  const io=await makeClients(selected);
  const execute=env.PILOT_VERSION==='v5'?require('./testone-conversation-v5').run:env.PILOT_VERSION==='v4'?require('./testone-conversation-v4').run:env.PILOT_VERSION==='v3'?require('./testone-conversation-v3').run:env.PILOT_VERSION==='v2'?require('./testone-conversation-v2').run:run;
  const result=await execute({io,action:env.PILOT_ACTION,release:env.PILOT_RELEASE,sourceRelease:env.GITHUB_SHA,expectedDigest:env.PILOT_DIGEST,
    saveBackup:async backup=>fs.writeFileSync('testone-pilot-backup.encrypted.json',JSON.stringify(sealEvidence(backup,env.INSPECTION_PUBLIC_KEY)),{mode:0o600,flag:'wx'})});
  return sealEvidence(result,env.INSPECTION_PUBLIC_KEY);
}
if(require.main===module)operate().then(envelope=>{
  fs.writeFileSync('testone-pilot-result.encrypted.json',JSON.stringify(envelope),{mode:0o600,flag:'wx'});
  console.log('Testone pilot result encrypted. No calls or messages initiated.');
}).catch(()=>{console.error('Testone pilot stopped; inspect live assistant and snapshot before any retry.');process.exitCode=1;});
module.exports={operate};
