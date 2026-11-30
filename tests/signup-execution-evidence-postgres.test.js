'use strict';
// Opt-in disposable SQL only. No provider SDK, live credentials or sender.
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createExecutionEvidence,PREFIX}=require('../server/signupExecutionEvidence');
const {buildInputComparison}=require('../server/signupInputComparison');
const {fixture}=require('./helpers/signup-execution-fixture');
const {workbookRows}=require('../server/signupExecutionWorkbook');
test('real SQL retains redacted exact-run evidence across clients and isolates other identities',{skip:process.env.RUN_OBSERVABILITY_POSTGRES!=='1',timeout:30000},async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));
 assert.ok(process.env.GITHUB_ACTIONS==='true'&&url.pathname==='/ci'||/^\/myaipa_observability_[a-z0-9_]+$/.test(url.pathname),'Only disposable CI/test databases');
 const {PrismaClient}=require('@prisma/client'),make=()=>new PrismaClient({datasources:{db:{url:url.href}},__internal:{configOverride:c=>({...c,relativeEnvPaths:{}})}});
 const db=make(),other=make(),f=fixture(),attemptId='signup_'+crypto.randomBytes(16).toString('hex'),keys=[];
 const service=client=>createExecutionEvidence({enabled:()=>true,getSecret:()=>f.getSigningSecret(),getPrisma:()=>client,readTimeoutMs:5000});
 const evidence=service(db),observation=evidence.issue(attemptId,f.proof),ctx=evidence.context({attemptId,proof:f.proof,observation,stage:'purchase'});
 try{
  const eventId=evidence.recordInputs(ctx,buildInputComparison(f.req,{context:f.payload}),{point:'make_prepared'});keys.push(PREFIX+eventId);
  await evidence.flush();const saved=await other.runtimeStore.findUnique({where:{key:keys[0]}});assert.ok(saved);
  assert.equal(saved.data.attemptId,attemptId);assert.doesNotMatch(JSON.stringify(saved),/SYNTHETIC_EXECUTION|synthetic@example|19055550123|PRIVATE BUSINESS/);
  const restarted=service(other),result=await restarted.read(attemptId,f.proof.idempotencyKey);
  assert.equal(result.coverage,'available');assert.equal(result.events.length,1);assert.equal(result.events[0].persistence,'saved');
  assert.equal(result.events[0].sessionId,observation.id);assert.equal(workbookRows(result).sheets['Make prepared'].length,9);
  assert.equal((await restarted.read('signup_'+crypto.randomBytes(16).toString('hex'),f.proof.idempotencyKey)).events.length,0);
  assert.equal((await restarted.read(attemptId,'f'.repeat(64))).events.length,0);
 }finally{
  try{for(const key of keys){const row=await db.runtimeStore.findUnique({where:{key}});if(row){assert.equal(row.data.attemptId,attemptId);assert.equal(row.data.sessionId,observation.id);await db.runtimeStore.deleteMany({where:{key}});}}}
  finally{await Promise.all([db.$disconnect(),other.$disconnect()]);}
 }
});
