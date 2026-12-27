const test=require('node:test'),assert=require('node:assert/strict');const {inspectedFetch}=require('../scripts/diagnose-private-activation');
test('read-only diagnostic refuses apply, foreign hosts, service changes and environment writes before request',async()=>{
 let count=0;const f=inspectedFetch(async()=>{count++;return{ok:true,status:200}},[]);
 for(const [url,init] of [['https://api.myaipa.ca/api/admin/automatic-notifications/activation',{method:'POST',body:JSON.stringify({action:'apply'})}],['https://api.render.com/v1/services/other',{}],['https://other.invalid/',{}],['https://api.render.com/v1/services/srv-d92503a8qa3s73crdpog/env-vars',{method:'PUT'}]])await assert.rejects(f(url,init),/DIAGNOSTIC_WRITE_REFUSED/);
 assert.equal(count,0);
});
test('only named stage, status and allowlisted error code enter evidence',async()=>{
 const records=[];const f=inspectedFetch(async()=>({ok:false,status:409,clone:()=>({json:async()=>({code:'AUTOSMS_EVIDENCE_UNAVAILABLE',secret:'must-not-copy'})})}),records);
 await f('https://api.myaipa.ca/api/admin/automatic-notifications/activation',{method:'POST',headers:{cookie:'must-not-copy'},body:JSON.stringify({action:'preview',businessId:7})});
 assert.deepEqual(records,[{stage:'activation_preview',http:409,code:'AUTOSMS_EVIDENCE_UNAVAILABLE'}]);assert.ok(!JSON.stringify(records).includes('must-not-copy'));
});
test('provider diagnosis performs only fixed GETs and reports a limit rejection without credential values',async()=>{
 const {inspectTarget}=require('../scripts/diagnose-private-provider'),a='11111111-1111-4111-8111-111111111111',p='22222222-2222-4222-8222-222222222222',t='33333333-3333-4333-8333-333333333333';
 const methods=[];const fetchImpl=async(url,init)=>{methods.push(init.method);let value,status=200;
 if(url.startsWith('https://api.render.com/'))value=[{envVar:{key:'VAPI_API_KEY',value:'never-print-provider-key'}}];
 else if(url.includes('/call?')){status=400;value={message:['limit must not exceed 100']};}
 else if(url.includes('/assistant/'))value={id:a,model:{toolIds:[t],messages:[]}};
 else if(url.includes('/phone-number/'))value={id:p,number:'synthetic-number'};
 else if(url.includes('/tool/'))value={id:t,type:'code',function:{name:'send_call_summaries_0000_abcd1234_v1'},environmentVariables:[]};
 else throw Error('Unexpected request');return{status,ok:status===200,json:async()=>value};};
 const out=await inspectTarget({signup:{businessId:7,vapiAssistantId:a,vapiPhoneNumberId:p,twilioPhoneNumber:'synthetic-number'},apiKey:'never-print-render-key',admin:async()=>({mappings:[]}),fetchImpl});
 assert.ok(methods.every(m=>m==='GET'));assert.ok(!JSON.stringify(out).includes('never-print'));assert.equal(out.statuses.find(r=>r.read==='calls_limit_1000').reason,'PROVIDER_LIMIT_VALIDATION');
 let count=0;await assert.rejects(inspectTarget({signup:{vapiAssistantId:'not-a-uuid'},fetchImpl:async()=>{count++}}));assert.equal(count,0);
});
