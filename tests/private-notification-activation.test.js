'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {operate}=require('../scripts/run-private-notification-activation');
const {publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:3072,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
const release='a'.repeat(40),digest='b'.repeat(64),attempt='signup_'+'c'.repeat(32);
function fixture(options={}){
 const reads=[],calls=[],value={ADMIN_PASSWORD:'synthetic-only',SMS_AUTOMATIC_NOTIFICATION_BUSINESS_IDS:JSON.stringify(options.ids||[7])};
 const params={apiKey:'synthetic-render-only',publicKey,release,action:'preview',fetchImpl:async(url,init)=>{
  reads.push({url,method:init.method||'GET'});assert.equal(init.redirect,'error');
  return{status:200,json:async()=>url.includes('/env-vars')?Object.entries(value).map(([key,value])=>({envVar:{key,value}})):
   {id:options.foreign?'other':'srv-d92503a8qa3s73crdpog',ownerId:'tea-d9247q1o3t8c73avjscg',branch:'main',repo:'https://github.com/OllieinCanada/MyA.I.PA'}};
 },makeClients:async env=>{assert.equal(env.ADMIN_PASSWORD,'synthetic-only');return{admin:async(path,request)=>{
  calls.push({path,request});if(path==='/api/health/ready')return{ok:true,releaseCommit:options.wrongRelease?'d'.repeat(40):release};
  if(path==='/api/admin/signups')return{signups:options.signups||[{businessId:7,signupAttemptId:attempt,status:'completed'}]};
  assert.equal(path,'/api/admin/automatic-notifications/activation');
  if(options.fail)throw Error('SYNTHETIC_FAILURE');
  return request.body.action==='preview'?{planDigest:digest,runtimeReady:true}:{configured:true,messagesSent:0};
 }}}};return{params,reads,calls};
}
test('preview leaves only ciphertext and uses GET-only Render access',async()=>{
 const f=fixture(),out=await operate(f.params);assert.ok(out.encryptedEvidence);assert.ok(!JSON.stringify(out).includes('synthetic-only'));
 assert.ok(f.reads.every(r=>r.method==='GET'));assert.equal(f.calls.filter(c=>c.request?.body.action==='apply').length,0);
});
test('apply uses fresh backend preview, same session and reviewed digest',async()=>{
 const f=fixture();await operate({...f.params,action:'apply',planDigest:digest});
 assert.deepEqual(f.calls.filter(c=>c.request).map(c=>c.request.body.action),['preview','apply']);
 assert.equal(f.calls.at(-1).request.body.businessId,7);assert.equal(f.calls.at(-1).request.body.confirmation,'ACTIVATE_CONFIRMED_TEXTS');
});
test('foreign service, multiple targets, duplicate signup and changed release refuse publication',async()=>{
 for(const options of [{foreign:true},{ids:[7,8]},{wrongRelease:true},{signups:[{businessId:7},{businessId:7}]}]){
  const f=fixture(options);await assert.rejects(operate({...f.params,action:'apply',planDigest:digest}));
  assert.equal(f.calls.filter(c=>c.request).length,0);
 }
});
test('invalid input or encryption destination refuses all private reads',async()=>{
 for(const bad of [{publicKey:''},{action:'other'},{release:'main'},{action:'apply',planDigest:'bad'}]){
  const f=fixture();await assert.rejects(operate({...f.params,...bad}));assert.equal(f.reads.length,0);
 }
});
test('changed digest and uncertain backend response never retry apply',async()=>{
 const f=fixture();await assert.rejects(operate({...f.params,action:'apply',planDigest:'e'.repeat(64)}));
 assert.equal(f.calls.filter(c=>c.request?.body.action==='apply').length,0);
 const g=fixture({fail:true});await assert.rejects(operate(g.params));assert.equal(g.calls.filter(c=>c.request).length,1);
});
