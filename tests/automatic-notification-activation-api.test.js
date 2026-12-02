'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {registerAutomaticNotificationActivation:register}=require('../server/automaticNotificationActivation');
const {fixture}=require('./helpers/automatic-notification-activation-fixture');
async function server(run){
 const f=fixture(),app=express();app.use(express.json());
 register({app,limiter:(_q,_s,next)=>next(),requireAdmin:(req,res,next)=>req.headers['x-test-session']==='synthetic'?next():res.status(401).json({error:'Authentication required'}),
  isAllowedOrigin:value=>value==='https://operator.invalid',actorHash:req=>req.headers['x-test-session']==='synthetic'?'b'.repeat(64):'',service:f.service});
 const listener=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const post=async(body,headers={})=>{
  const r=await fetch(`http://127.0.0.1:${listener.address().port}/api/admin/automatic-notifications/activation`,{method:'POST',headers:{'content-type':'application/json',origin:'https://operator.invalid','x-myaipa-editor':'1','x-test-session':'synthetic',...headers},body:JSON.stringify({...f.target,...body})});
  return {status:r.status,headers:r.headers,body:await r.json()};
 };
 try{await run(f,post);}finally{await new Promise(resolve=>listener.close(resolve));}
}
test('HTTP middleware rejects missing authentication and untrusted origin before publication',()=>server(async(f,post)=>{
 assert.equal((await post({action:'preview'},{'x-test-session':''})).status,401);
 const bad=await post({action:'preview'},{origin:'https://untrusted.invalid'});assert.equal(bad.status,409);assert.equal(bad.body.code,'AUTOSMS_ORIGIN_REQUIRED');
 assert.equal(f.stats().patches,0);assert.equal(f.stats().row,null);
}));
test('HTTP preview/apply/inspect completes one migration with no live transport',()=>server(async(f,post)=>{
 const p=await post({action:'preview'});assert.equal(p.status,200);assert.equal(p.headers.get('cache-control'),'no-store');assert.equal(f.stats().patches,0);
 const a=await post({action:'apply',planDigest:p.body.planDigest,confirmation:'ACTIVATE_CONFIRMED_TEXTS'});assert.equal(a.status,200);assert.equal(a.body.configured,true);assert.equal(a.body.deliveryVerified,false);
 assert.equal((await post({action:'inspect'})).body.phase,'completed');
 assert.equal((await post({action:'apply',planDigest:p.body.planDigest,confirmation:'ACTIVATE_CONFIRMED_TEXTS'})).status,409);assert.equal(f.stats().patches,1);
}));
