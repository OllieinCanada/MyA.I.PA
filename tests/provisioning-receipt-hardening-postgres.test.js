'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {runProvisioningStep,provisioningStateKey}=require('../server/provisioningState');
const {createSignupReminderLookup}=require('../server/signupDashboardIdentity');
const {dashboard}=require('../server/adminSignupTracker');
const enabled=process.env.RUN_DATABASE_INTEGRATION==='1';let db,guard;const prefixes=[];
test.before(async()=>{if(!enabled)return;assert.equal(process.env.DISABLE_LOCAL_ENV_FILES,'1');const url=new URL(process.env.DATABASE_URL);assert.equal(url.hostname,'127.0.0.1');assert.match(url.pathname,/^\/myaipa_recovery_drill_[a-z0-9_]+$/);const {PrismaClient}=require('@prisma/client');db=new PrismaClient({datasources:{db:{url:url.href}},__internal:{configOverride:c=>({...c,relativeEnvPaths:{}})}});await db.$connect();guard=require('../scripts/local-staging-egress').install({ports:[Number(url.port)]});});
test.after(async()=>{if(!enabled)return;try{for(const p of prefixes)await db.runtimeStore.deleteMany({where:{key:{startsWith:p}}});assert.equal(guard.status().unexpectedOutboundAttempts,0);}finally{await db.$disconnect();}});
function fixture({delay=0,deadline,loseAck=false}={}){const idempotencyKey=crypto.randomBytes(32).toString('hex'),key=provisioningStateKey('twilio-number',idempotencyKey);prefixes.push(key);let transactions=0,buys=0;const prisma={runtimeStore:db.runtimeStore,$transaction:async(work,options)=>{const n=++transactions;const result=await db.$transaction(async tx=>{if(n===3&&delay)await tx.$queryRaw`SELECT pg_sleep(${delay})::text`;return work(tx);},n===3&&deadline?{...options,timeout:deadline}:options);if(n===3&&loseAck)throw Object.assign(Error('Synthetic lost commit acknowledgement'),{code:'P2028'});return result;}};return{key,buys:()=>buys,args:{prisma,kind:'twilio-number',idempotencyKey,contextHash:'a'.repeat(64),verifyCompleted:async()=>true,execute:async()=>{buys++;return {sid:'PN'+'b'.repeat(32),twilioPhoneNumber:'+12895550123'};}}};}
const sql=(name,fn)=>test(name,{skip:!enabled,timeout:60000},fn);
sql('old 5-second SQL completion expiry preserves candidate and blocks a second purchase',async()=>{const f=fixture({delay:6.1,deadline:5000});await assert.rejects(runProvisioningStep(f.args),e=>e.code==='P2028'&&e.resultEvidenceSaved===true);const rows=await db.runtimeStore.findMany({where:{key:{startsWith:f.key}}});assert.ok(rows.some(r=>r.data.providerOutcome==='success_observed'&&r.data.result.sid==='PN'+'b'.repeat(32)));await assert.rejects(runProvisioningStep(f.args),{code:'PROVISIONING_RECONCILIATION_REQUIRED'});assert.equal(f.buys(),1);});
sql('same 6.1-second database delay succeeds with bounded 15-second completion budget',async()=>{const f=fixture({delay:6.1});await runProvisioningStep(f.args);assert.equal((await db.runtimeStore.findUnique({where:{key:f.key}})).data.status,'completed');await runProvisioningStep(f.args);assert.equal(f.buys(),1);});
sql('lost completion acknowledgement reuses committed resource and never creates twice',async()=>{const f=fixture({loseAck:true});await assert.rejects(runProvisioningStep(f.args),{code:'P2028'});assert.equal((await runProvisioningStep(f.args)).reused,true);assert.equal(f.buys(),1);});
sql('600 simulated accounts plus 20 simultaneous signups and duplicate requests keep one resource each',async()=>{
 const fixtures=Array.from({length:20},()=>fixture());
 const pending=Promise.allSettled(fixtures.flatMap(f=>[runProvisioningStep(f.args),runProvisioningStep(f.args)]));
 const records=Array.from({length:600},(_,i)=>({signupAttemptId:'signup_'+i.toString(16).padStart(32,'0'),subscriptionId:'sub_synthetic_'+i,businessName:'Synthetic '+i,ownerEmail:'owner'+i+'@example.test',status:'setup_started'}));
 const lookup=createSignupReminderLookup(Object.fromEntries(records.map((r,i)=>['r'+i,r])));
 for(let i=0;i<46;i++)assert.equal(lookup.findKey({subscriptionId:'sub_synthetic_'+i}),'r'+i);
 const projection=dashboard(Object.values(lookup.store),Date.now(),{compact:true});assert.equal(projection.rows.length,600);assert.ok(projection.rows.every(r=>!r.setup&&!r.info));
 const results=await pending;
 for(const r of results)if(r.status==='rejected')assert.ok(['PROVISIONING_ALREADY_IN_PROGRESS','P2024','P2028'].includes(r.reason.code));
 for(const f of fixtures){await runProvisioningStep(f.args);assert.equal(f.buys(),1);assert.equal((await db.runtimeStore.findUnique({where:{key:f.key}})).data.status,'completed');}
});
