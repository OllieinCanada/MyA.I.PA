'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),express=require('express');
const report=require('../server/postCallIntakeReport'),audit=require('../server/callConversationAudit');
const source=fs.readFileSync(require.resolve('../server/index.js'),'utf8');
function section(from,to){const at=source.indexOf(from),end=source.indexOf(to,at);assert.ok(at>=0&&end>at);return source.slice(at,end);}
async function fixture(){
 const app=express(),rows=new Map(),reads=[];
 const call={id:11,businessId:7,externalProvider:'vapi',externalId:'synthetic-export',caller:{phone:'+19055550102'},lead:{businessId:7,summary:'Private audit value'},
  toolCallSummary:{intakeReport:{version:1,events:[],containsValues:true,audit:audit.buildAudit({id:'synthetic-export',artifact:{messages:[{role:'user',message:'Private audit value'}]}},{businessId:7})}}};rows.set(11,call);rows.set(12,{...structuredClone(call),id:12,businessId:8});
 const context={app,postCallIntakeReport:report,Number,ADMIN_TOTP_SECRET:'synthetic-mfa-enabled',hasValidAdminSession:req=>req.headers.cookie==='admin=synthetic',hasValidAdminPassword:()=>false,
  asyncRoute:fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next),
  getCustomerDashboardSessionLookupHash:req=>req.headers.cookie==='customer=synthetic'?'synthetic-customer-session':null,
  getCustomerDashboardByLookupHash:async()=>({businessId:7,calls:[{id:11}]}),
  enrichNotificationEvidence:async(_,calls)=>calls.map(c=>({...c,notificationEvidence:{available:true,owner:{state:'accepted'},customer:{state:'delivered'}}})),
  prisma:{call:{findUnique:async({where})=>{reads.push(where);return structuredClone(rows.get(where.id)||null);},findFirst:async({where})=>{reads.push(where);const r=rows.get(where.id);return r?.businessId===where.businessId?structuredClone(r):null;}}}};
 vm.createContext(context);context.requireAdmin=vm.runInContext('('+section('function requireAdmin(','function getAdminActorHash(')+')',context);
 vm.runInContext(section('app.get(\n  "/api/admin/calls/:id/audit",','app.get(\n  "/api/admin/calls/:id",'),context);
 vm.runInContext(section('app.get(\n  "/api/customer/dashboard/calls/:callId/audit",','app.get(\n  "/api/customer/dashboard/calls/:callId/recording",'),context);
 app.use((err,_req,res,_next)=>res.status(500).json({error:'Synthetic handler failure'}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 return{rows,reads,base:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>{server.closeAllConnections?.();server.close(resolve);})};
}
test('actual download routes reject anonymous users before reading stored call data',async()=>{
 const f=await fixture();try{for(const path of ['/api/admin/calls/11/audit','/api/customer/dashboard/calls/11/audit'])assert.equal((await fetch(f.base+path)).status,401);assert.equal(f.reads.length,0);}finally{await f.close();}
});
test('admin JSON and readable exports are explicit attachments with private no-store caching',async()=>{
 const f=await fixture();try{
  const response=await fetch(f.base+'/api/admin/calls/11/audit?format=json',{headers:{cookie:'admin=synthetic'}});assert.equal(response.status,200);assert.match(response.headers.get('content-disposition'),/attachment.*call-11-audit.json/);assert.equal(response.headers.get('cache-control'),'private, no-store');
  const file=await response.json();assert.equal(file.savedRecords.lead.summary,'Private audit value');assert.equal(file.providerEvents[0].text,'Private audit value');assert.ok(file.findings.some(x=>x.code==='TEXT_DELIVERY_UNVERIFIED'));
  const md=await fetch(f.base+'/api/admin/calls/11/audit?format=markdown',{headers:{cookie:'admin=synthetic'}});assert.match(md.headers.get('content-disposition'),/audit.md/);assert.match(await md.text(),/Spoken exchange/);
  const pdf=await fetch(f.base+'/api/admin/calls/11/audit?format=pdf',{headers:{cookie:'admin=synthetic'}});assert.equal(pdf.status,200);assert.match(pdf.headers.get('content-type'),/application\/pdf/);assert.match(pdf.headers.get('content-disposition'),/audit.pdf/);assert.match(Buffer.from(await pdf.arrayBuffer()).toString(),/^%PDF-1.4/);
  assert.equal((await fetch(f.base+'/api/admin/calls/11/audit?format=html',{headers:{cookie:'admin=synthetic'}})).status,400);
 }finally{await f.close();}
});
test('customer can download only its visible call and the database read is tenant bound',async()=>{
 const f=await fixture();try{
  assert.equal((await fetch(f.base+'/api/customer/dashboard/calls/11/audit',{headers:{cookie:'customer=synthetic'}})).status,200);assert.equal(JSON.stringify(f.reads[0]),JSON.stringify({id:11,businessId:7}));
  assert.equal((await fetch(f.base+'/api/customer/dashboard/calls/12/audit',{headers:{cookie:'customer=synthetic'}})).status,404);
  assert.equal((await fetch(f.base+'/api/customer/dashboard/calls/12/audit?format=pdf',{headers:{cookie:'customer=synthetic'}})).status,404);
  f.rows.get(11).businessId=8;assert.equal((await fetch(f.base+'/api/customer/dashboard/calls/11/audit',{headers:{cookie:'customer=synthetic'}})).status,404,'Concurrent tenant reassignment cannot bypass the scoped DB read');
 }finally{await f.close();}
});
test('expired downloads never re-expose conversation or canonical lead values',async()=>{
 const f=await fixture();f.rows.get(11).transcriptExpiresAt='2000-01-01T00:00:00Z';try{
  const response=await fetch(f.base+'/api/admin/calls/11/audit',{headers:{cookie:'admin=synthetic'}}),file=await response.json();assert.equal(file.valuesExpired,true);assert.ok(!JSON.stringify(file).includes('Private audit value'));assert.deepEqual(file.savedRecords,{state:'values_expired'});
 }finally{await f.close();}
});
test('a cross-business linked lead is excluded even from an otherwise authorized customer call',async()=>{
 const f=await fixture();f.rows.get(11).lead={businessId:8,summary:'Another business private lead'};try{
  const response=await fetch(f.base+'/api/customer/dashboard/calls/11/audit',{headers:{cookie:'customer=synthetic'}}),file=await response.json();assert.equal(file.savedRecords.lead,null);assert.ok(!JSON.stringify(file).includes('Another business private lead'));assert.ok(file.findings.some(x=>x.code==='CANONICAL_LEAD_SCOPE_UNPROVEN'));
 }finally{await f.close();}
});
test('ordinary call lists expose assessment metadata and download paths without the raw audit payload',()=>{
 const record=audit.buildAudit({artifact:{messages:[{role:'user',message:'Private audit value'}]}},{businessId:7});
 const call={id:11,businessId:7,caller:{},toolCallSummary:{intakeReport:{version:1,events:[],containsValues:true,audit:record}}};
 const context={postCallIntakeReport:report,notificationEvidence:()=>({available:false}),EXPOSE_CALL_TRANSCRIPTS_IN_ADMIN:false,EXPOSE_RECORDING_URLS_IN_ADMIN:false,
  getCustomerNotificationSummary:()=>({}),sanitizeCustomerStructuredData:x=>x,buildCustomerCallTimeline:()=>[]};
 for(const [from,to]of [['function sanitizeAdminCall(','function sanitizeAdminLead('],['function sanitizeCustomerCall(','function sanitizeCustomerLead(']]){
  const sanitize=vm.runInNewContext('('+section(from,to)+')',context),out=sanitize(call);assert.ok(!JSON.stringify(out).includes('Private audit value'));assert.match(out.auditPaths.json,/\/audit\?format=json$/);assert.equal(out.intakeReport.audit.spokenEvents,1);
 }
});
test('automatic repair proposals appear only in unexpired admin JSON and Markdown',async()=>{
 const f=await fixture();
 try{
  const report=f.rows.get(11).toolCallSummary.intakeReport;
  report.telegram={repairReview:{version:1,day:'2026-12-15',signals:['cancellation_loop']}};
  const get=async(customer,format)=>{
   const route=customer?'customer/dashboard':'admin';
   const r=await fetch(f.base+'/api/'+route+'/calls/11/audit?format='+format,{headers:{cookie:(customer?'customer':'admin')+'=synthetic'}});
   assert.equal(r.status,200);return r.text();
  };
  assert.equal(JSON.parse(await get(false,'json')).repairReviews[0].verified,false);
  assert.match(await get(false,'markdown'),/Automatic engineering review/);
  for(const format of ['json','markdown']){
   assert.doesNotMatch(await get(true,format),/cancellation_loop|repairReview|Automatic engineering review/);
  }
  report.valuesExpired=true;
  assert.doesNotMatch(await get(false,'json'),/repairReview/);
 }finally{await f.close();}
});
