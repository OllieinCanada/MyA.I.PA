'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateDrillTarget}=require('../scripts/sms-dispatch-postgres-safety');
const {createAutomaticNotificationActivation:create}=require('../server/automaticNotificationActivation');
const {fixture}=require('./helpers/automatic-notification-activation-fixture');
test('activation journal fences real PostgreSQL processes and uncertain publications',{
 skip:process.env.RUN_AUTOMATIC_ACTIVATION_POSTGRES!=='1'&&'Requires the disposable PostgreSQL drill',timeout:60000
},async t=>{
 const url=validateDrillTarget(process.env),{PrismaClient}=require('@prisma/client');
 const db=new PrismaClient({datasources:{db:{url}},__internal:{configOverride:c=>({...c,relativeEnvPaths:{}})}});
 const key='automatic-notification-activation:v1:7';
 const reset=()=>db.runtimeStore.deleteMany({where:{key}});
 const attach=()=>{const f=fixture();f.deps.prisma=db;f.service=create(f.deps);return f;};
 const preview=f=>f.service.execute({...f.target,action:'preview'},f.auth);
 const apply=(f,p)=>f.service.execute({...f.target,action:'apply',planDigest:p.planDigest,confirmation:'ACTIVATE_CONFIRMED_TEXTS'},f.auth);
 try{
  await t.test('two independent instances publish once under the real intent lock',async()=>{
   await reset();const a=attach(),b=attach(),pa=await preview(a),pb=await preview(b);
   const result=await Promise.allSettled([apply(a,pa),apply(b,pb)]);
   assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
   assert.equal(a.stats().patches+b.stats().patches,1);
   assert.equal((await db.runtimeStore.findUnique({where:{key}})).data.phase,'completed');
   const c=attach();await assert.rejects(preview(c),/PRIOR_OPERATION/);
  });
  await t.test('lost commit acknowledgement retains intent and publishes nothing',async()=>{
   await reset();const f=attach();
   f.deps.prisma={runtimeStore:db.runtimeStore,$transaction:async(fn,options)=>{await db.$transaction(fn,options);throw Error('lost acknowledgement');}};
   f.service=create(f.deps);await assert.rejects(apply(f,await preview(f)));
   assert.equal(f.stats().patches,0);assert.equal((await db.runtimeStore.findUnique({where:{key}})).data.phase,'intent');
   await assert.rejects(preview(attach()),/PRIOR_OPERATION/);
  });
  await t.test('gate failure persists inspection hold across fresh instances',async()=>{
   await reset();const f=attach();f.deps.publishGate=async()=>{throw Error('synthetic gate failure');};f.service=create(f.deps);
   await assert.rejects(apply(f,await preview(f)),/OUTCOME_INSPECT_FIRST/);
   assert.equal(f.stats().patches,1);assert.equal((await db.runtimeStore.findUnique({where:{key}})).data.phase,'inspection_required');
   await assert.rejects(preview(attach()),/PRIOR_OPERATION/);
  });
  await t.test('runtime revocation at the real SQL lock boundary prevents publication',async()=>{
   await reset();const f=attach();let release,locked,entered;
   const hold=new Promise(resolve=>release=resolve),ready=new Promise(resolve=>locked=resolve),waiting=new Promise(resolve=>entered=resolve);
   const holder=db.$transaction(async tx=>{await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text AS locked`;locked();await hold;},{timeout:10000});
   await ready;
   f.deps.prisma={runtimeStore:db.runtimeStore,$transaction:(fn,options)=>db.$transaction(tx=>fn({runtimeStore:tx.runtimeStore,$queryRaw:(...args)=>{entered();return tx.$queryRaw(...args);}}),options)};
   f.service=create(f.deps);const fresh=await preview(f),result=apply(f,fresh).then(()=>null,error=>error);
   try{await waiting;f.env.SMS_NOTIFICATION_DISPATCH_ENABLED='false';release();await holder;assert.ok(await result);assert.equal(f.stats().patches,0);
    assert.equal(await db.runtimeStore.findUnique({where:{key}}),null);
   }finally{release();await holder;await result;}
  });
 }finally{await reset();await db.$disconnect();}
});
