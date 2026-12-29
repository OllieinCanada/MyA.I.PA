'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {plan,create}=require('./firstryBenchmark23');
const host='https://qa.onrender.com';
test('recognition arms share the same transport and omit tools, numbers and delivery',()=>{
 const [base,terms,flux]=['base','terms','flux'].map(k=>plan(k,host));
 for(const request of [base,terms,flux]){
  assert.deepEqual(Object.keys(request).sort(),['assistant','transport']);
  assert.equal(request.transport.provider,'vapi.websocket');
  assert.deepEqual(request.transport,base.transport);
  assert.equal(request.assistant.model.tools,undefined);
  assert.equal(request.assistant.server,undefined);
 }
 const t=terms.assistant.transcriber;
 assert.equal(t.model,'nova-3');
 assert.ok(t.keyterm.includes('pool pump'));
 assert.ok(!base.assistant.transcriber.keyterm.includes('pool pump'));
 assert.deepEqual({...t,keyterm:[]},{...base.assistant.transcriber,keyterm:[]});
 assert.equal(flux.assistant.transcriber.model,'flux-general-en');
 assert.deepEqual(flux.assistant.transcriber.keyterm,t.keyterm);
 assert.throws(()=>plan('unknown',host));
});
test('signed audio matrix rejects missing or unverified clips and duplicate attempts',async()=>{
 const pcm=Buffer.alloc(640),hash=require('crypto').createHash('sha256').update(pcm).digest('hex');
 const clips=Object.fromEntries(Array.from({length:23},(_,i)=>['A'+i,hash]));
 let n=0;
 const run=create({host,clips},host,async()=>{n++;throw Error('mock');});
 const start=()=>run({action:'simulate',arm:'base'});
 await assert.rejects(start);
 await assert.rejects(run({action:'sample',name:'A0',pcm:'abc'}));
 for(const name of Object.keys(clips))await run({action:'sample',name,pcm:pcm.toString('base64')});
 await assert.rejects(start,/mock/);
 await assert.rejects(start);
 assert.equal(n,1);
 run.close();
});
