'use strict';
// Real Express HTTP, synthetic contexts/in-memory persistence. Loopback only.
const test=require('node:test'),assert=require('node:assert/strict');
const express=require('express'),{rateLimit}=require('express-rate-limit');
const {registerRoutes,REPORT_ROUTE}=require('../server/signupExecutionCapture');
const {fixture}=require('./helpers/signup-execution-fixture');
const f=fixture();let server,base,guard,recordReads=0;
test.before(async()=>{
 const app=express();registerRoutes({app,express,rateLimit,...f.deps,
  requireAdmin:(req,res,next)=>req.headers['x-test-admin']==='approved'?next():res.sendStatus(401),
  readRecords:()=>{recordReads++;return[{signupAttemptId:f.attemptId,businessName:f.payload.business.name,ownerEmail:f.payload.owner.email,ownerPhone:f.payload.owner.phone}];}});
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});base='http://127.0.0.1:'+server.address().port;
 guard=require('../scripts/local-staging-egress').install({ports:[server.address().port]});
});
test.after(async()=>{assert.equal(guard?.status().unexpectedOutboundAttempts,0);if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}});
test('error exports require admin access, exact identity and GET, and return private one-page evidence',async()=>{
 const route=base+'/api/admin/signup-tracker/'+f.attemptId+'/execution-evidence',headers={'x-test-admin':'approved'};
 for(const format of ['json','pdf']){
  const before=recordReads;assert.equal((await fetch(route+'/errors.'+format)).status,401);assert.equal(recordReads,before);
  const response=await fetch(route+'/errors.'+format,{headers});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.match(response.headers.get('content-disposition'),/attachment/);
  if(format==='pdf'){assert.match(response.headers.get('content-type'),/application\/pdf/);assert.match(await response.text(),/\/Count 1\b/);}
  else{const body=await response.json();assert.equal(body.readOnly,true);assert.equal(body.attemptId,f.attemptId);assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC_EXECUTION|proofHash|businessHash/);}
  assert.equal((await fetch(route+'/errors.'+format,{method:'POST',headers})).status,404);
 }
 assert.equal((await fetch(base+'/api/admin/signup-tracker/signup_'+'e'.repeat(32)+'/execution-evidence/errors.json',{headers})).status,404);
});
test('real reporting POST links sanitized rows and admin GET returns the same workbook, without provider traffic',async()=>{
 const query=new URLSearchParams({...f.query,evidenceStage:'purchase',evidencePoint:'make_error'});
 const response=await fetch(base+REPORT_ROUTE+'?'+query,{method:'POST',headers:{...f.headers,'content-type':'text/plain'},body:'Validation failed: missing required parameter gzip. SYNTHETIC_EXECUTION_CONNECTION_SECRET'});
 assert.equal(response.status,202);assert.equal((await response.json()).providerCallsAllowed,false);await f.evidence.flush();
 const route=base+'/api/admin/signup-tracker/'+f.attemptId+'/execution-evidence',before=recordReads;
 assert.equal((await fetch(route)).status,401);assert.equal(recordReads,before);
 const headers={'x-test-admin':'approved'},rows=await(await fetch(route,{headers})).json();
 assert.equal(rows.events.length,1);assert.match(rows.events[0].detail,/missing required parameter gzip/);assert.equal(rows.events[0].persistence,'saved');
 assert.doesNotMatch(JSON.stringify(rows),/SYNTHETIC_EXECUTION|synthetic@example|19055550123|PRIVATE BUSINESS/);
 const sheet=await(await fetch(route+'/workbook',{headers})).json();assert.equal(sheet.liveConnected,false);assert.equal(sheet.sheets.Errors.length>1,true);
 for(const method of ['POST','PATCH','DELETE'])assert.equal((await fetch(route,{method,headers})).status,404);
});
test('wrong key or observation cannot append; malformed identity and oversize reports are rejected',async()=>{
 const query=new URLSearchParams({...f.query,evidenceStage:'purchase',evidencePoint:'make_prepared'}),url=base+REPORT_ROUTE+'?'+query;
 for(const headers of [{...f.headers,'x-myaipa-integration-key':'wrong'},{...f.headers,'x-myaipa-observation-token':'f'.repeat(64)}])
  assert.equal((await fetch(url,{method:'POST',headers})).status,401);
 assert.equal((await fetch(url,{method:'POST',headers:{...f.headers,'content-type':'text/plain'},body:'x'.repeat(9000)})).status,413);
 assert.equal((await fetch(base+'/api/admin/signup-tracker/invalid/execution-evidence',{headers:{'x-test-admin':'approved'}})).status,400);
 assert.equal((await f.evidence.read(f.attemptId,f.proof.idempotencyKey)).events.length,1);
});

test('actual Make-observed missing-URL detail reaches local authenticated capture and workbook, not only a generic message',async()=>{
 const body=require('./fixtures/make-error-capture-canary-20261130.json').correctedHttp.capturedErrorText;
 const query=new URLSearchParams({...f.query,evidenceStage:'purchase',evidencePoint:'make_error'});
 const response=await fetch(base+REPORT_ROUTE+'?'+query,{method:'POST',headers:{...f.headers,'content-type':'text/plain'},body});
 assert.equal(response.status,202);await f.evidence.flush();
 const route=base+'/api/admin/signup-tracker/'+f.attemptId+'/execution-evidence',headers={'x-test-admin':'approved'};
 const result=await(await fetch(route,{headers})).json(),error=result.events.find(e=>e.code==='MAKE_MODULE_INPUT_INVALID');
 assert.ok(error);assert.match(error.detail,/Missing value of required parameter 'url'/);assert.equal(error.persistence,'saved');
 const workbook=await(await fetch(route+'/workbook',{headers})).json();
 assert.ok(workbook.sheets.Errors.some(row=>row[0]==='MAKE_MODULE_INPUT_INVALID'&&row[2].includes("required parameter 'url'")));
 assert.doesNotMatch(JSON.stringify(workbook),/SYNTHETIC_EXECUTION|19055550123|synthetic@example/);
});
