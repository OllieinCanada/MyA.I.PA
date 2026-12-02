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
