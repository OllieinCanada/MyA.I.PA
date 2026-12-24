'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {recording}=require('./firstryThanks');
const {makeServer}=require('./service');
const lab=require('./firstryLab');
const host='https://example.onrender.com';
const config={host,ordered:true,firstryHybrid:true,variants:3,compare21:true,closingChecks:['21Ainstall1'],clips:{}};
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const reply=(result='DONE')=>({result,message:{type:'request-complete',role:'assistant',content:'Thank you.',endCallAfterSpokenEnabled:true}});
test('only an ordinary verified final courtesy response uses the clip',()=>{
 const clip=recording(host),r=reply();
 assert(clip.replace(r));
 assert.equal(r.message.content,host+clip.path);
 assert.equal(r.message.endCallAfterSpokenEnabled,true);
 for(const result of ['DANGER','SAFETY','OFFER','RECAP','VETO','FOLLOWUP','RATES','PREVIEWS','NO_TEXTS','CLARIFY_SMS']){
   const other=reply(result);assert(!clip.replace(other));assert.deepEqual(other,reply(result));
 }
 for(const patch of [{role:'system'},{type:'request-start'},{content:'Call 911'},{endCallAfterSpokenEnabled:false}]){
   const wrong=reply();Object.assign(wrong.message,patch);assert.throws(()=>clip.replace(wrong));
 }
 assert.throws(()=>recording('https://example.onrender.com/other'));
 assert.notEqual(clip.path,recording(host).path);
});
test('signed fixture subsets cannot enable another version or a phone session',async()=>{
 const run=lab.create(config,host,()=>assert.fail('unexpected provider request'));
 assert(run.thanks);
 for(const scenario of ['20Ainstall1','31Ainstall1','21Bservice1','install1'])
   await assert.rejects(run({action:'simulate',scenario}),/scenario/);
 assert.throws(()=>lab.create({...config,closingChecks:['20Ainstall1']},host));
 assert.equal(lab.create({...config,compare21:false,closingChecks:undefined},host).thanks,null);
});
test('HTTP delivers only the verified recording during the signed run',async t=>{
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const keys={firstryHybrid:true,publicKey,until:Date.now()+15000,config:hash(JSON.stringify(config))};
 const labRun=lab.create(config,host,()=>assert.fail('provider request'));
 const srv=makeServer(keys,()=>labRun);srv.listen(0,'127.0.0.1');
 await new Promise(r=>srv.once('listening',r));t.after(()=>srv.close());
 const base='http://127.0.0.1:'+srv.address().port;
 const {boot}=await (await fetch(base+'/health')).json();
 async function post(action){
   const body=JSON.stringify({action,config,boot,at:Date.now(),nonce:crypto.randomUUID()});
   const response=await fetch(base+'/control',{method:'POST',body,headers:{'x-signature':crypto.sign(null,Buffer.from(body),privateKey).toString('base64')}});
   assert.equal(response.status,200);return response.json();
 }
 const url=base+labRun.thanks.path;
 assert.equal((await fetch(url)).status,404);
 assert.equal((await post('preflight')).sms,false);
 const meta=await post('closingAsset');assert.equal(url,base+meta.path);
 for(const suffix of ['?file=other','/foo','.txt'])assert.equal((await fetch(url+suffix)).status,404);
 assert.equal((await fetch(url,{method:'POST'})).status,404);
 assert.equal((await fetch(url,{method:'HEAD'})).status,200);
 assert.equal((await post('closingAsset')).downloads,0);
 const response=await fetch(url);
 assert.equal(response.headers.get('content-type'),'audio/wav');
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.equal(hash(bytes),meta.digest);assert.equal(bytes.toString('ascii',0,4),'RIFF');
 assert.equal(bytes.readUInt32LE(24),16000);assert.equal(bytes.readUInt16LE(22),1);
 assert.equal((await post('closingAsset')).downloads,1);
 const until=keys.until;keys.until=0;assert.equal((await fetch(url)).status,404);keys.until=until;
 await post('close');assert.equal((await fetch(url)).status,404);
});

test('signed shared comparison uses one recording across profiles and preserves emergency priority',async t=>{
 const guard=require('./firstryLive');
 const real=guard.create;
 t.mock.method(guard,'create',(...args)=>{
   const g=real(...args);
   g.event=({message:m})=>({results:[m.receipt]});
   return g;
 });
 const old=global.WebSocket;
 t.after(()=>{global.WebSocket=old;});
 global.WebSocket=class {close(){}};
 const matrix={...config,sharedClosing:true,closingChecks:undefined,clips:{Awork:hash('demo')}};
 const provider=async(path,method,request)=>{
   assert.equal(request.transport.provider,'vapi.websocket');
   assert.equal(request.customer,undefined);
   return {id:crypto.randomUUID(),type:'vapi.websocketCall',
     transport:{provider:'vapi.websocket',websocketCallUrl:'wss://api.vapi.ai/unused'}};
 };
 assert.throws(()=>lab.create({...matrix,compare21:false},host,provider));
 assert.throws(()=>lab.create({...matrix,closingChecks:['21Ainstall1']},host,provider));
 const run=lab.create(matrix,host,provider);
 t.after(()=>run.close());
 await run({action:'sample',name:'Awork',pcm:Buffer.from('demo').toString('base64')});
 for(const version of ['20','31','21']){
   const {id}=await run({action:'simulate',scenario:version+'Ainstall1'});
   const send=async receipt=>(await run.live({message:{type:'tool-calls',call:{id},receipt,
     toolCallList:[{function:{name:'next_firstry_turn',arguments:'{}'}}]}})).results[0].message.content;
   const hazard=reply('DANGER');
   hazard.message.content='Move away. Call 911.';
   assert.equal(await send(hazard),'Move away. Call 911.');
   assert.equal(await send(reply()),host+run.thanks.path);
 }
});
