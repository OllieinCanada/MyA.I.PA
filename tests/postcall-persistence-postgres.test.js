const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {validatePostCallDrill}=require('../scripts/postcall-drill-safety');
const enabled=process.env.RUN_POSTCALL_PERSISTENCE_DRILL==='1';

test('isolated PostgreSQL terminal-call save and no-send webhook drill', {skip:!enabled,timeout:120000}, async t=>{
  const url=validatePostCallDrill(process.env);
  const {PrismaClient}=require('@prisma/client');
  const {persistCall,mergeCallData}=require('../server/callPersistence');
  const prisma=new PrismaClient({datasources:{db:{url}},__internal:{configOverride:c=>({...c,relativeEnvPaths:{}})}});
  const originalFetch=global.fetch;let externalRequests=0,server,directory;
  global.fetch=async(u,o)=>{const p=new URL(String(u));if(p.protocol!=='http:'||p.hostname!=='127.0.0.1'){externalRequests++;throw Error('external_requests_forbidden');}return originalFetch(u,o);};
  const diagnostics=[];let fixture=0;
  async function seed(){const suffix=crypto.randomUUID();
    const business=await prisma.business.create({data:{name:'Synthetic post-call '+suffix,phone:'synthetic-'+suffix,timezone:'America/Toronto'}});
    const caller=await prisma.caller.create({data:{phone:'synthetic-caller-'+suffix}});
    const identity={businessId:business.id,callerId:caller.id,externalProvider:'vapi',externalId:suffix,twilioCallSid:'CA'+suffix.replaceAll('-','')};
    const data={...identity,startedAt:new Date(Date.now()-60000),endedAt:new Date(),status:'COMPLETED',durationSec:60,endedReason:'assistant-ended-call',aiSummary:'Synthetic final report'};
    fixture++;return {identity,data,business,caller};
  }
  function wrapped({responseDelay=0,expireBeforeWrite=false,loseCommitAck=false,expireEveryTime=false}={}){
    let attempts=0,creates=0;const errors=[];
    return {get attempts(){return attempts;},get creates(){return creates;},errors,db:{$transaction:async(fn,options)=>{
      const attempt=++attempts;
      try {const result=await prisma.$transaction(tx=>fn({$queryRaw:async(...args)=>{
        const result=await tx.$queryRaw(...args);
        const text=(args[0].strings||args[0]).join('');
        if(text.includes('FOR UPDATE')&&(expireEveryTime||expireBeforeWrite&&attempt===1))await delay(8250);
        else if(responseDelay)await delay(responseDelay);return result;
      },call:{create:async(...args)=>{creates++;const r=await tx.call.create(...args);if(responseDelay)await delay(responseDelay);return r;},
        update:async(...args)=>{const r=await tx.call.update(...args);if(responseDelay)await delay(responseDelay);return r;}}}),options);
        if(loseCommitAck&&attempt===1)throw Object.assign(Error('Transaction already closed: simulated lost commit acknowledgement'),{code:'P2028'});
        return result;
      }catch(error){errors.push(error.code);throw error;}
    }}};
  }
  const save=(db,s,data=s.data)=>persistCall({db,identity:s.identity,createData:data,postCall:true,
    updateData:row=>mergeCallData(row,data),onDiagnostic:d=>diagnostics.push(d)});
  try{
    const dbIdentity=await prisma.$queryRaw`SELECT current_database() AS db,current_user AS actor`;
    assert.deepEqual(dbIdentity,[{db:'myaipa_postcall_drill_ci',actor:'postcall_drill'}]);
    assert.equal(await prisma.business.count(),0,'refuse a populated target');
    await t.test('roughly six-second application-observed database responses save inside bounded post-call budget',async()=>{
      const s=await seed(),w=wrapped({responseDelay:1950}),start=Date.now();
      assert.equal((await save(w.db,s)).status,'COMPLETED');assert.ok(Date.now()-start>5700);assert.equal(w.attempts,1);
      assert.equal(await prisma.call.count({where:{externalId:s.identity.externalId}}),1);
    });
    await t.test('simultaneous terminal and final-report saves produce one row and retain final details',async()=>{
      const s=await seed(),w=wrapped({responseDelay:40});
      const sparse={...s.data,aiSummary:'',toolCallSummary:undefined,durationSec:0};
      const records=await Promise.all([save(w.db,s,sparse),save(w.db,s)]);
      assert.equal(records[0].id,records[1].id);assert.equal(await prisma.call.count({where:{externalId:s.identity.externalId}}),1);
      const row=await prisma.call.findUnique({where:{id:records[0].id}});assert.equal(row.aiSummary,s.data.aiSummary);assert.equal(row.durationSec,60);
    });
    await t.test('actual P2028 after identity read retries database work and creates once',async()=>{
      const s=await seed(),w=wrapped({expireBeforeWrite:true});const row=await save(w.db,s);
      assert.equal(row.status,'COMPLETED');assert.equal(w.attempts,2);assert.ok(w.errors.includes('P2028'));
      assert.equal(await prisma.call.count({where:{externalId:s.identity.externalId}}),1);
    });
    await t.test('committed write with lost acknowledgement is reconciled without a second insert',async()=>{
      const s=await seed(),w=wrapped({loseCommitAck:true});assert.equal((await save(w.db,s)).status,'COMPLETED');
      assert.equal(w.attempts,2);assert.equal(w.creates,1);assert.equal(await prisma.call.count({where:{externalId:s.identity.externalId}}),1);
    });
    await t.test('two actual expiries stop without claiming success or leaving a Call row',async()=>{
      const s=await seed(),w=wrapped({expireEveryTime:true});await assert.rejects(save(w.db,s),e=>e.code==='P2028'&&e.callPersistenceFailure===true);
      assert.equal(w.attempts,2);assert.equal(await prisma.call.count({where:{externalId:s.identity.externalId}}),0);
    });
    await t.test('fresh recovery cannot move a committed call to another business or caller',async()=>{
      const s=await seed();await save(prisma,s);const changed={...s,identity:{...s.identity,callerId:s.caller.id+100000}};
      await assert.rejects(save(prisma,changed),{code:'CALL_RECORD_IDENTITY_CONFLICT'});
      assert.equal((await prisma.call.findFirst({where:{externalId:s.identity.externalId}})).callerId,s.caller.id);
    });
    await t.test('post-call report alert marker and durable outbox commit once across concurrent events; expiry removes values',async()=>{
      const {buildIntakeReport,queueReportAlert,redactExpiredReports}=require('../server/postCallIntakeReport');
      const s=await seed(),report=buildIntakeReport({artifact:{messages:[
        {role:'tool_calls',toolCalls:[{id:'synthetic-tool',function:{name:'manage_testone_request',arguments:JSON.stringify({action:'update',expectedRevision:0,fields:{city:'Synthetic city'}})}}]},
        {role:'tool_call_result',toolCallId:'synthetic-tool',result:{ok:true,revision:1,fields:{city:'Synthetic city'}}}
      ]}},{expiresAt:'2000-01-01T00:00:00Z',now:Date.parse('1999-01-01T00:00:00Z')});
      const row=await save(prisma,s,{...s.data,toolCallSummary:{intakeReport:report}});
      const args={prisma,callId:row.id,businessId:s.business.id,configured:true,adminUrl:'https://example.invalid/#/admin?tab=calls'};
      const results=await Promise.allSettled([queueReportAlert(args),queueReportAlert(args)]);
      assert.ok(results.some(r=>r.status==='fulfilled'));
      assert.equal(await prisma.telegramOutboxMessage.count(),1);
      const queued=await prisma.telegramOutboxMessage.findFirst();assert.ok(!queued.text.includes('Synthetic city'));
      await prisma.telegramOutboxMessage.deleteMany({where:{id:queued.id}});
      await queueReportAlert(args);assert.equal(await prisma.telegramOutboxMessage.count(),0,'permanent Call marker outlives receipt pruning');
      const merged=await save(prisma,s,{...s.data,toolCallSummary:{count:0,intakeReport:buildIntakeReport({})}});
      assert.equal(merged.toolCallSummary.intakeReport.telegram.state,'queued');
      // A sparse sync already strips an expired report; restore only this owned
      // synthetic row to exercise the real JSON expiry query and CAS cleanup.
      await prisma.call.update({where:{id:row.id},data:{toolCallSummary:{intakeReport:report}}});
      assert.equal(await redactExpiredReports({prisma}),1);
      assert.ok(!JSON.stringify((await prisma.call.findUnique({where:{id:row.id}})).toolCallSummary).includes('Synthetic city'));
    });
    await t.test('real audit journal preserves concurrent original inputs and independently reads the scoped intake row',async()=>{
      const audit=require('../server/callConversationAudit'),record=require('../server/testoneRequestRecord');
      const {TARGET,MODE}=require('../server/testoneTextConsent'),context={...TARGET,businessName:'Synthetic audit electrical',from:'+19055550100',owner:'+19055550101',eligible:true,textPermissionMode:MODE,requestRecordMode:true};
      const call={id:'synthetic-audit-'+crypto.randomUUID(),...TARGET,customer:{number:'+19055550102'}};
      const original={call,timestamp:Date.now(),artifact:{messages:[{role:'user',message:"My ceiling fan isn't working."}]},toolCallList:[]};
      const fields={name:'Synthetic audit caller',requestType:'repair',jobDetails:"My ceiling fan isn't working.",city:'Synthetic audit city',streetAddress:'1 Synthetic Road',pricingDiscussed:false};
      async function invoke(id,action,expectedRevision,patch){
        const tool={id,name:record.TOOL,parameters:{action,expectedRevision,fields:patch}},message={...original,timestamp:Date.now(),toolCallList:[tool]};
        const result=await record.execute({prisma,authenticated:true,message,toolCall:tool,readContext:async()=>context,env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true'}});
        assert.equal(result.ok,true,JSON.stringify(result));
        return audit.captureExchange({prisma,authenticated:true,message,results:[{toolCallId:id,result:JSON.stringify(result)}],businessId:57,context});
      }
      assert.equal((await invoke('audit-initial','update',0,fields)).state,'captured');
      const concurrent=await Promise.all([invoke('audit-inspect-a','inspect',1,{}),invoke('audit-inspect-b','inspect',1,{})]);assert.ok(concurrent.every(x=>x.state==='captured'));
      const journal=(await prisma.runtimeStore.findUnique({where:{key:audit.keyFor(call.id)}})).data;assert.equal(journal.captures.length,3);assert.equal(journal.captures[0].database.fields.city,'Synthetic audit city');
      assert.equal(journal.captures[0].database.revision,1);assert.equal(journal.captures[0].result.revision,1);
      const refused=await audit.captureExchange({prisma,authenticated:true,message:{...original,toolCallList:[]},results:[],businessId:99});assert.equal(refused.state,'scope_refused');
      const built=await require('../server/postCallIntakeReport').buildReport(call,{prisma,businessId:57});assert.equal(built.audit.captures.length,3);assert.ok(built.audit.findings.some(f=>f.code==='SAVE_DATABASE_VERIFIED'));
      await prisma.runtimeStore.update({where:{key:audit.keyFor(call.id)},data:{data:{...journal,expiresAt:0}}});assert.equal(await audit.cleanupJournals({prisma}),1);assert.equal(await prisma.runtimeStore.findUnique({where:{key:audit.keyFor(call.id)}}),null);
      await prisma.runtimeStore.delete({where:{key:record.keyFor(call)}});
    });
    await t.test('real issue-PDF queue and Call fences survive concurrent drain and receipt pruning without provider traffic',async()=>{
      const report=require('../server/postCallIntakeReport'),audit=require('../server/callConversationAudit'),{processTelegramOutboxDb}=require('../server/telegramOutboxRepository');
      const s=await seed(),record=audit.buildAudit({id:s.identity.externalId,artifact:{messages:[{role:'bot',message:'Which city? What time?'}]}},{businessId:s.business.id});
      const row=await save(prisma,s,{...s.data,toolCallSummary:{intakeReport:{version:1,events:[],containsValues:true,audit:record}}});
      const args={prisma,callId:row.id,businessId:s.business.id,configured:true,adminUrl:'https://example.invalid/#/admin?tab=calls'};
      const queued=await Promise.allSettled([report.queueReportAlert(args),report.queueReportAlert(args)]);assert.ok(queued.some(r=>r.status==='fulfilled'));
      const saved=await prisma.call.findUnique({where:{id:row.id}}),id=saved.toolCallSummary.intakeReport.telegram.pdf.outboxId,
        recordId=saved.toolCallSummary.intakeReport.telegram.record.outboxId;
      assert.notEqual(recordId,id);
      assert.equal(await prisma.telegramOutboxMessage.count({where:{id}}),1);let documents=0;
      const fetchImpl=async(url,request)=>{assert.ok(url.endsWith('/sendDocument'));documents++;const blob=request.body.get('document');
        if(blob.name.endsWith('.pdf')){assert.equal(blob.type,'application/pdf');assert.match(Buffer.from(await blob.arrayBuffer()).toString(),/^%PDF-1.4/);}
        else{assert.equal(blob.type,'text/plain');assert.match(await blob.text(),/Which city\? What time\?/);}
        return{ok:true,status:200,json:async()=>({ok:true,result:{message_id:123,chat:{id:'synthetic-chat'},document:{file_id:'synthetic-document'}}})};};
      await Promise.all([0,1].map(()=>processTelegramOutboxDb(prisma,{token:'synthetic-token',chatId:'synthetic-chat',itemIds:[id,recordId],fetchImpl})));
      // Separate attachments may race on the same Call JSON marker. A lost
      // pre-send CAS safely retries later; neither provider request is replayed.
      await processTelegramOutboxDb(prisma,{token:'synthetic-token',chatId:'synthetic-chat',itemIds:[id,recordId],now:Date.now()+120000,fetchImpl});
      assert.equal(documents,2);assert.equal((await prisma.telegramOutboxMessage.findUnique({where:{id}})).status,'DELIVERED');
      assert.equal((await prisma.telegramOutboxMessage.findUnique({where:{id:recordId}})).status,'DELIVERED');
      assert.equal((await prisma.call.findUnique({where:{id:row.id}})).toolCallSummary.intakeReport.telegram.pdf.deliveryState,'accepted');
      const verify=require('../server/callRecordVerification');
      const proof=await verify.inspectCallRecord({prisma,query:verify.makeReferences(s.identity.externalId,s.business.id),includeAudit:true});
      assert.equal(proof.savedRecordVerified,true);assert.equal(proof.auditVerification.pdfState,'accepted');assert.equal(proof.auditVerification.pdfFileAcknowledged,true);assert.equal(proof.auditVerification.pdfOnePage,true);assert.ok(proof.auditVerification.pdfByteCount>0);
      await prisma.telegramOutboxMessage.deleteMany({where:{id:{in:[id,recordId]}}});await report.queueReportAlert(args);assert.equal(await prisma.telegramOutboxMessage.count({where:{id:{in:[id,recordId]}}}),0);
      // Exercise PostgreSQL JSON containment and receipt joins, not a fixture
      // that merely returns a matching Call for every query.
      const sid='SM'+'d'.repeat(32),receipt={MessageSid:sid,MessageStatus:'failed',ErrorCode:'30003'},key=require('../server/twilioStatusInbox').receiptKey(receipt);
      const latest=await prisma.call.findUnique({where:{id:row.id}});
      await prisma.call.update({where:{id:row.id},data:{toolCallSummary:{...latest.toolCallSummary,results:[{name:'send_call_summaries_synthetic',ok:true,owner:{sent:true,messageIdSet:true,messageId:sid}}]}}});
      await prisma.runtimeStore.create({data:{key,data:{receipt,receivedAt:Date.now()}}});
      const updates=await report.queueReceiptFailureReports({...args,receipt});assert.equal(updates.length,1);assert.equal(updates[0].pendingIds.length,2);
      const updateId=updates[0].pendingIds[0];let updatedDocuments=0;
      await processTelegramOutboxDb(prisma,{token:'synthetic-token',chatId:'synthetic-chat',itemIds:[updateId],fetchImpl:async(url,request)=>{
        updatedDocuments++;assert.match(Buffer.from(await request.body.get('document').arrayBuffer()).toString(),/error 30003/);return fetchImpl(url,request);
      }});assert.equal(updatedDocuments,1);
      const receiptProof=await verify.inspectCallRecord({prisma,query:verify.makeReferences(s.identity.externalId,s.business.id),includeAudit:true});assert.equal(receiptProof.auditVerification.ownerText,'failed');assert.equal(receiptProof.auditVerification.pdfFileAcknowledged,true);
      await prisma.telegramOutboxMessage.delete({where:{id:updateId}});
      await report.queueReceiptFailureReports({...args,receipt});assert.equal(await prisma.telegramOutboxMessage.count({where:{id:updateId}}),0);
      assert.deepEqual(await report.queueReceiptFailureReports({...args,receipt:{...receipt,MessageSid:'SM'+'e'.repeat(32)}}),[]);
    });
    // Exercise the real authenticated HTTP ingestion branches, not just a helper.
    const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
    directory=fs.mkdtempSync(path.join(os.tmpdir(),'myaipa-postcall-drill-'));
    Object.assign(process.env,{NODE_ENV:'test',DATA_DIR:directory,SECURITY_STATE_FORCE_DATABASE:'false',
      VAPI_WEBHOOK_SECRET:'synthetic-postcall-drill-secret',VAPI_AUTO_SYNC_ENABLED:'false',TRIAL_USAGE_LIMIT_ENABLED:'false',
      TRIAL_REMINDER_DISABLE:'true',MISSED_CALL_ALERT_ENABLED:'false',DAILY_DIGEST_ENABLED:'false',SIGNUP_SETUP_WORKER_PAUSED:'true'});
    const httpDb=wrapped({responseDelay:80});global.__myAiPaPrisma=new Proxy(prisma,{get(target,key){if(key==='$transaction')return httpDb.db.$transaction;const value=target[key];return typeof value==='function'?value.bind(target):value;}});
    const {app}=require('../server/index');server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
    await t.test('real status-update and end-of-call-report webhook requests persist once without provider traffic',async()=>{
      const s=await seed(),assistant='synthetic-assistant-'+fixture;
      await prisma.vapiBusinessMapping.create({data:{businessId:s.business.id,matchType:'assistantId',matchValue:assistant}});
      const call={id:s.identity.externalId,assistantId:assistant,customer:{number:s.caller.phone},status:'ended',
        startedAt:s.data.startedAt.toISOString(),endedAt:s.data.endedAt.toISOString(),endedReason:'assistant-ended-call'};
      const send=async type=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/webhooks/voice',{
        method:'POST',headers:{'content-type':'application/json','x-vapi-secret':'synthetic-postcall-drill-secret'},
        body:JSON.stringify({message:{type,status:'ended',call:type==='status-update'?{...call,endedAt:undefined,endedReason:undefined}:call,
          ...(type==='end-of-call-report'?{analysis:{summary:'Synthetic final report'}}:{})}}),signal:AbortSignal.timeout(20000)});
        const body=await r.json();assert.ok([200,201].includes(r.status),JSON.stringify(body));return body;};
      const responses=await Promise.all([send('status-update'),send('end-of-call-report')]);assert.equal(responses[0].localCallId,responses[1].localCallId);
      const rows=await prisma.call.findMany({where:{externalId:s.identity.externalId}});assert.equal(rows.length,1);assert.equal(rows[0].status,'COMPLETED');
      assert.equal(rows[0].aiSummary,'Synthetic final report');assert.equal(rows[0].endedAt.toISOString(),s.data.endedAt.toISOString());
      assert.equal(rows[0].durationSec,60);assert.equal(await prisma.vapiToolExecution.count(),0);
    });
    assert.equal(externalRequests,0);assert.ok(diagnostics.some(d=>d.outcome==='database_retry'));t.diagnostic(JSON.stringify({externalRequests,realCalls:0,realTexts:0,syntheticFixtures:fixture}));
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));global.fetch=originalFetch;await prisma.$disconnect();
    // Only the newly generated, named test directory belongs to this drill.
    if(directory){const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
      assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep+'myaipa-postcall-drill-'));fs.rmSync(directory,{recursive:true,force:true});}
  }
});
