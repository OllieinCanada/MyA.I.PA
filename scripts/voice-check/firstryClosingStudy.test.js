'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {select,apply,finalMessage,summarize}=require('./firstryClosingStudy');
const lab=require('./firstryLab');
const guard=require('./firstryLive');
const id='21Aservice2-jess-1-1';
const make=()=>lab.plan(guard.create({simulationOnly:true,ordered:true,balanced:true,combined:true},'https://qa.onrender.com',[],()=>{}),true,false,true).assistant;
const sample=n=>select({samples:[n]}).get(n);
test('strict sample allowlist',()=>{
 for(const samples of [[],[id+'x'],[{}],['21Aservice2'],Array(46).fill(id)])assert.throws(()=>select({samples}));
});
test('isolated voice samples have no tools, no server or model trigger',()=>{
 for(const path of ['first','say']){
  const a=make();apply(a,sample('21A'+path+'-mia-0-1'));
  assert.equal(a.voice.voiceId,'Mia');assert.equal(a.voice.cachingEnabled,false);
  assert.equal(a.firstMessage,path==='first'?'Thank you.':undefined);
  assert(!a.server&&!a.model.tools&&!a.model.toolIds&&!a.serverMessages.length);
 }
 assert.equal(make().voice.voiceId,'Jess');
});
test('every non-terminal ordered response and emergency remains untouched',()=>{
 const a=make(),prior=structuredClone(a),s={sample:sample(id),events:[]};apply(a,s.sample);
 assert.deepEqual(a,prior);
 for(const result of ['OFFER','CLARIFY_SMS','DANGER','RATES','RECAP','VETO','PREVIEWS','NO_TEXTS']){
  const r={result,message:{content:'fixed'}};finalMessage(s,r);assert.equal(r.message.content,'fixed');
 }
 const r={result:'DONE',message:{type:'request-complete',role:'assistant',content:'Thank you.',endCallAfterSpokenEnabled:true}};
 finalMessage(s,r);assert.equal(r.message.content,'Thanks again.');assert.equal(r.message.endCallAfterSpokenEnabled,true);
 assert.throws(()=>finalMessage(s,r));
});
test('diagnostic evidence excludes logs, headers, and caller words',()=>{
 const {events}=summarize(['assistant.voice.test','assistant.transcriber.finalTranscript'].map(event=>JSON.stringify({attributes:{event,text:'Thank you.',headers:{},channel:'user',transcript:'private phrase'}})).join('\n'));
 assert.equal(events.length,1);assert.equal(events[0].text,'Thank you.');assert(!events[0].headers&&!events[0].transcript);
});
test('signed history-only review cannot start simulations',async()=>{
 const history=['01234567-89ab-4def-babc-0123456789ab'];
 const host='https://qa.onrender.com',cfg={host,firstryHybrid:true,ordered:true,compare21:true,variants:3,closingStudy:true,evidenceOnly:true,history,clips:{},samples:[id]};
 let calls=0;
 const run=lab.create(cfg,host,()=>calls++);
 for(const scenario of [id,'21Ainstall1','install','21Afirst-jess-0-1'])await assert.rejects(run({action:'simulate',scenario}));
 await assert.rejects(run({action:'evidence',id:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}));
 assert.equal(calls,0);
 const {events}=summarize(JSON.stringify({attributes:{event:'pipeline.sayQueuePush',message:{content:'Thank you.'},secret:'hidden'}}));
 assert.equal(events[0].line,'Thank you.');assert(!JSON.stringify(events).includes('hidden'));
});
test('speech receipt records only allowlisted tool messages and metadata',()=>{
 const results=[{result:'DONE',message:{type:'request-complete',content:'Thank you.',endCallAfterSpokenEnabled:true},header:'not exported',other:'private value'}];
 const attributes={event:'assistant.tool.completed',results};
 const summary=summarize(JSON.stringify({attributes}));
 const {receipt}=summary.events[0];
 assert(receipt.done&&receipt.endAfter&&receipt.requestComplete);
 assert.equal(receipt.line,'Thank you.');
 assert.doesNotMatch(JSON.stringify(summary),/private value|not exported/);
});
