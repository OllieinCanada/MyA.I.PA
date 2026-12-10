'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const record=require('../server/testoneRequestRecord'),{TARGET,MODE}=require('../server/testoneTextConsent');
test('Testone revision fence and rollback on disposable actual-schema PostgreSQL',{skip:process.env.RUN_CONFIRMED_REQUEST_POSTGRES!=='1'&&'Dedicated disposable CI database required',timeout:120000},async()=>{
 assert.equal(process.env.CI,'true');assert.equal(process.env.DATABASE_URL,'postgresql://request_fixture:synthetic-ci-only@127.0.0.1:5432/myaipa_confirmed_request_ci?connection_limit=8');assert.equal(fs.existsSync('.env'),false);assert.equal(fs.existsSync('.env.local'),false);
 const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();assert.equal(head,process.env.CONFIRMED_REQUEST_HEAD);
 const {PrismaClient}=require('@prisma/client'),db=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}},__internal:{configOverride:c=>({...c,relativeEnvPaths:{}})}});
 const call={id:'synthetic-record-'+crypto.randomUUID(),...TARGET,customer:{number:'+19055550102'}},context={...TARGET,businessName:'Synthetic Testone',eligible:true,textPermissionMode:MODE,requestRecordMode:true,timingQuestionsMode:true,intakeRecoveryMode:true,from:'+19055550100',owner:'+19055550101'};
 const cityCall={...call,id:call.id+'-city'};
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
 const prepared=await record.execute({...options,toolCall:{id:'prepare',name:record.TOOL,parameters:{action:'prepare',expectedRevision:4}}});assert.equal(prepared.prepared,true);assert.equal(prepared.submissionArguments.bestCallbackTime,'Around six PM');assert.equal((await db.runtimeStore.findUnique({where:{key:record.keyFor(call)}})).data.timing.bestCallbackTime,'answered');message.artifact.messages.push({role:'bot',message:'The preferred callback is around six PM. Is that right?'},{role:'user',message:'Yeah. That works.'},{role:'bot',message:require('../server/testoneTextConsent').QUESTIONS[0]},{role:'user',message:'Yes.',time:100,endTime:200},{role:'user',message:'Yes.',time:210,endTime:300});
 const canonical=await record.preparedArguments({...options,context,provided:{}});assert.equal(canonical.args.bestCallbackTime,'Around six PM');
 const cityMessage={...message,call:cityCall,artifact:{messages:[{role:'bot',message:'Can the team call you back on this number?'},{role:'user',message:'Yes.'},{role:'user',message:'Install a fixture at 10 Test Street.'}]}};
 const cityRun=(id,rev,fields={})=>record.execute({...options,message:cityMessage,toolCall:{id,name:record.TOOL,parameters:{action:'update',expectedRevision:rev,fields}}});
 const first=await cityRun('city-initial',0,{name:'Fixture',requestType:'installation',jobDetails:'Install fixture',streetAddress:'10 Test Street',pricingDiscussed:false});assert.equal(first.nextQuestion,'Which city is that in?');
 cityMessage.artifact.messages.push({role:'user',message:'Unclear city.'});
 const cityRace=await Promise.all([cityRun('city-race-a',1),cityRun('city-race-b',1)]);assert.equal(cityRace.filter(x=>x.ok).length,1);assert.equal(cityRace.find(x=>x.ok).nextQuestion,'Could you spell the city for me?');
 assert.equal(cityRace.find(x=>!x.ok).nextQuestion,null);assert.equal((await db.runtimeStore.findUnique({where:{key:record.keyFor(cityCall)}})).data.intakeRecovery.city.attempts,2);
 cityMessage.artifact.messages.push({role:'user',message:'Still unclear.'});assert.match((await cityRun('city-postal',2)).nextQuestion,/postal code/);
 cityMessage.artifact.messages.push({role:'user',message:'I do not know.'});assert.equal((await cityRun('city-pause',3)).intakeRecovery.paused,true);passed=true;
 }finally{await db.runtimeStore.deleteMany({where:{key:{in:[record.keyFor(call),record.keyFor(cityCall)]}}});await db.$disconnect();const dir=path.resolve('diagnostics/testone-record-ci');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify({head,realPostgreSQL:true,passed,providerRequests:0,productionWrites:0,cleanup:true},null,2)+'\n');}
});
