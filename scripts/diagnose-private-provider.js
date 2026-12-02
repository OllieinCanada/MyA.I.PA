'use strict';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
async function inspectTarget({signup,apiKey,admin,fetchImpl=fetch}){
 if(!signup||!UUID.test(signup.vapiAssistantId||'')||!UUID.test(signup.vapiPhoneNumberId||''))throw Error('EXACT_PROVIDER_TARGET_REQUIRED');
 let key='',explicitWebhook='',cursor='',complete=false;const statuses=[];
 for(let page=0;page<10;page++){
  const r=await fetchImpl('https://api.render.com/v1/services/srv-d92503a8qa3s73crdpog/env-vars?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+apiKey},signal:AbortSignal.timeout(10000)});
  if(r.status!==200)throw Error('ENVIRONMENT_UNAVAILABLE');const rows=await r.json();if(!Array.isArray(rows)||rows.length>100)throw Error('ENVIRONMENT_INVALID');
  for(const row of rows){if(row.envVar?.key==='VAPI_API_KEY')key=row.envVar.value;if(row.envVar?.key==='VAPI_WEBHOOK_SECRET')explicitWebhook=row.envVar.value;}
  if(rows.length<100){complete=true;break;}const next=rows.at(-1)?.cursor;if(typeof next!=='string'||!/^[a-zA-Z0-9_-]{1,500}$/.test(next)||next===cursor)throw Error('ENVIRONMENT_PAGINATION_INVALID');cursor=next;
 }
 if(!complete||!key)throw Error('PROVIDER_ACCESS_UNAVAILABLE');
 async function get(path,label){const r=await fetchImpl('https://api.vapi.ai/'+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(10000)});statuses.push({read:label,http:r.status});if(!r.ok){const e=await r.json().catch(()=>({}));if(/limit/i.test(JSON.stringify(e.message||'')))statuses.at(-1).reason='PROVIDER_LIMIT_VALIDATION';return null;}return r.json();}
 const [a,p,c]=await Promise.all([get('assistant/'+signup.vapiAssistantId,'assistant'),get('phone-number/'+signup.vapiPhoneNumberId,'phone'),get('call?assistantId='+signup.vapiAssistantId+'&limit=1000','calls_limit_1000')]);
 const expected=explicitWebhook||require('node:crypto').createHmac('sha256',String(key).trim()).update('myaipa:vapi-webhook-auth:v1').digest('base64url');
 const headerEntries=Object.entries(p?.server?.headers||{}),headerSecret=headerEntries.find(([k])=>k.toLowerCase()==='x-vapi-secret')?.[1],bearer=headerEntries.find(([k])=>k.toLowerCase()==='authorization')?.[1];
 const tools=[];for(const id of a?.model?.toolIds||[]){if(!UUID.test(id))throw Error('TOOL_REFERENCE_INVALID');if(tools.length>=8)throw Error('TOOL_READ_BUDGET');tools.push(await get('tool/'+id,'attached_tool'));}
 const legacy=tools.filter(t=>/^send_call_summaries_\d{4}_[a-f0-9]{8}_v\d+$/i.test(t?.function?.name||''));
 const v=Object.fromEntries((legacy[0]?.environmentVariables||[]).map(e=>[e.name,e.value]));
 const prompt=(a?.model?.messages||[]).find(m=>m.role==='system')?.content||'';
 const payload=await admin('/api/admin/vapi/mappings'),bindings=[['assistantId',signup.vapiAssistantId],['phoneNumberId',signup.vapiPhoneNumberId],['phoneNumber',signup.twilioPhoneNumber]];
 const rows=Array.isArray(c)?c:c?.calls||c?.data||c?.results;
 return{statuses,assistant:{idMatches:a?.id===signup.vapiAssistantId,modelPresent:!!a?.model,toolCount:a?.model?.toolIds?.length,legacyCount:legacy.length,legacyType:legacy[0]?.type,ownerPhonePresent:!!signup.ownerPhone,ownerMatches:v.DEFAULT_OWNER_TO_NUMBER===signup.ownerPhone,fromMatches:v.DEFAULT_FROM_NUMBER===signup.twilioPhoneNumber,systemMessageCount:(a?.model?.messages||[]).filter(m=>m.role==='system').length,isolatedRoutingMarker:prompt.includes('## MYAIPA ISOLATED SMS ROUTING'),isolatedRoutingEnd:prompt.includes('## END MYAIPA ISOLATED SMS ROUTING')},phone:{idMatches:p?.id===signup.vapiPhoneNumberId,numberMatches:p?.number===signup.twilioPhoneNumber,assistantMatches:p?.assistantId===signup.vapiAssistantId,hasAssistant:!!p?.assistantId,hasSquad:!!p?.squadId,serverUrlIsExpected:(p?.server?.url||p?.serverUrl)==='https://api.myaipa.ca/api/webhooks/voice',serverSecretPresent:!!p?.server?.secret,serverKeys:Object.keys(p?.server||{}),headerNames:headerEntries.map(([k])=>k),hasCredentialId:!!p?.server?.credentialId,isServerUrlSecretSet:p?.isServerUrlSecretSet===true,legacySecretPresent:!!p?.serverUrlSecret,legacySecretMatches:!!p?.serverUrlSecret&&p.serverUrlSecret===expected,headerSecretMatches:typeof headerSecret==='string'&&headerSecret.trim()===expected,bearerMatches:typeof bearer==='string'&&bearer.replace(/^Bearer\s+/i,'').trim()===expected},calls:{array:!!rows,count:rows?.length,foreignOrNonEnded:rows?.filter(x=>x.assistantId!==signup.vapiAssistantId||x.status!=='ended').length},mappings:bindings.map(([type,value])=>({type,matching:(payload.mappings||[]).filter(m=>m.matchType===type&&m.matchValue===value&&m.businessId===signup.businessId).length,foreign:(payload.mappings||[]).filter(m=>m.matchType===type&&m.matchValue===value&&m.businessId!==signup.businessId).length}))};
}
module.exports={inspectTarget};
