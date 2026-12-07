'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const record=require('../server/testoneRequestRecord'),{TARGET,MODE}=require('../server/testoneTextConsent');
test('Testone revision fence and rollback on disposable actual-schema PostgreSQL',{skip:process.env.RUN_CONFIRMED_REQUEST_POSTGRES!=='1'&&'Dedicated disposable CI database required',timeout:120000},async()=>{
 assert.equal(process.env.CI,'true');assert.equal(process.env.DATABASE_URL,'postgresql://request_fixture:synthetic-ci-only@127.0.0.1:5432/myaipa_confirmed_request_ci?connection_limit=8');assert.equal(fs.existsSync('.env'),false);assert.equal(fs.existsSync('.env.local'),false);
 const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();assert.equal(head,process.env.CONFIRMED_REQUEST_HEAD);
 const {PrismaClient}=require('@prisma/client'),db=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}},__internal:{configOverride:c=>({...c,relativeEnvPaths:{}})}});
 const call={id:'synthetic-record-'+crypto.randomUUID(),...TARGET,customer:{number:'+19055550102'}},context={...TARGET,businessName:'Synthetic Testone',eligible:true,textPermissionMode:MODE,requestRecordMode:true,timingQuestionsMode:true,from:'+19055550100',owner:'+19055550101'};
 const message={call,timestamp:Date.now(),toolCallList:[{}],artifact:{messages:[{role:'bot',message:'Can the team call you back on this number?'},{role:'user',message:'Yes.'}]}};
 const env={SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true'};
 const options={prisma:db,message,env,authenticated:true,readContext:async()=>structuredClone(context)};
 const run=(id,rev,fields)=>record.execute({...options,toolCall:{id,name:record.TOOL,parameters:{action:'update',expectedRevision:rev,fields}}});let passed=false;
 try{
 assert.equal((await run('initial',0,{name:'Fixture'})).revision,1);
 const results=await Promise.all([run('race1',1,{city:'A'}),run('race2',1,{city:'B'})]);assert.equal(results.filter(x=>x.ok).length,1);assert.equal(results.filter(x=>x.errorCode==='notification_record_revision_changed').length,1);
 const stored=(await db.runtimeStore.findUnique({where:{key:record.keyFor(call)}})).data;assert.equal(stored.revision,2);assert.ok(['A','B'].includes(stored.fields.city));
 let reads=0;const drift=await record.execute({...options,readContext:async()=>({...context,owner:++reads===1?context.owner:'+19055550999'}),toolCall:{id:'drift',name:record.TOOL,parameters:{action:'update',expectedRevision:2,fields:{name:'Never committed'}}}});assert.equal(drift.ok,false);assert.equal((await db.runtimeStore.findUnique({where:{key:record.keyFor(call)}})).data.fields.name,'Fixture');message.artifact.messages.push({role:'bot',message:record.TIMING_QUESTIONS.preferredStartDate},{role:'user',message:'No preference.'});
 const work=await run('timing-work',2,{name:'Fixture',requestType:'installation',jobDetails:'Install fixture',streetAddress:'10 Test Street',city:'Thorold',pricingDiscussed:false,preferredStartDate:'Not provided'});assert.equal(work.timing.preferredStartDate,'declined');assert.deepEqual(work.missingFields,['bestCallbackTime']);
 message.artifact.messages.push({role:'bot',message:record.TIMING_QUESTIONS.bestCallbackTime},{role:'user',message:'Around six PM.'});assert.equal((await run('timing-callback',3,{bestCallbackTime:'Around six PM'})).ready,true);
 const prepared=await record.execute({...options,toolCall:{id:'prepare',name:record.TOOL,parameters:{action:'prepare',expectedRevision:4}}});assert.equal(prepared.prepared,true);assert.equal(prepared.submissionArguments.bestCallbackTime,'Around six PM');assert.equal((await db.runtimeStore.findUnique({where:{key:record.keyFor(call)}})).data.timing.bestCallbackTime,'answered');passed=true;
 }finally{await db.runtimeStore.deleteMany({where:{key:record.keyFor(call)}});await db.$disconnect();const dir=path.resolve('diagnostics/testone-record-ci');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify({head,realPostgreSQL:true,passed,providerRequests:0,productionWrites:0,cleanup:true},null,2)+'\n');}
});
