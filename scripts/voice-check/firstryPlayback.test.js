'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {ask,same,playback}=require('./firstryPlayback');
const q={message:ask,time:3000,endTime:7360},answer={time:9700};
const events=()=>[
 {type:'speech-update',status:'started',timestamp:2590},
 {type:'transcript',transcriptType:'final',timestamp:6870,transcript:'Can I send 2 texts to this number?'},
 {type:'speech-update',status:'stopped',timestamp:7720},
 {type:'transcript',transcriptType:'final',timestamp:8210,transcript:'1 for the team and one for you.'}
];
function check(es,interrupted=0){
 const s=playback();
 for(const e of es)s.record({role:'assistant',...e},11000);
 return s.complete(q,answer,ask,interrupted);
}
test('the exact two-text question can span final chunks either side of speech stop',()=>{
 assert.equal(ask,'Can I send two texts to this number, one for the team and one for you?');
 assert(check(events()));
 assert(check(events().reverse()));
 assert(!same(ask,ask.replace('two texts','2 text')));
 assert(!same(ask,ask.replace('one for you','one for another number')));
 assert(!check(events(),4800));
 assert(!check(events(),7950));
});
for(const [what,edit] of [
 ['no start',e=>e.shift()],['no stop',e=>e.splice(2,1)],['partial playback',e=>e.pop()],
 ['extra clause',e=>e.at(-1).transcript+=' Is that correct?'],
 ['mistranscription',e=>e[1].transcript='Can I touch this number?'],
 ['early caller',e=>e[2].timestamp=9800],['stale question',e=>e[0].timestamp=800],
 ['missing final',e=>e[3].transcriptType='partial'],['caller as evidence',e=>e[1].role='user'],
 ['filtered',e=>e[1].isFiltered=true],['changed text',e=>e[1].originalTranscript='No.'],
 ['interrupted',e=>e[2].interrupted=true],['duplicate audio',e=>e.push(...e)],
 ['premature stop',e=>e[2].timestamp=3500]
])test('withhold permission on '+what,()=>{
 const e=events();edit(e);assert(!check(e));
});
test('a signed lab review cannot fetch a phone call, live assistant or unpinned session',async()=>{
 const {labRecording}=require('./recording');
 const id='01111111-1111-1111-1111-111111111111';
 const base={id,status:'ended',type:'vapi.websocketCall',transport:{provider:'vapi.websocket'},
   assistant:{name:'Firstry V2 isolated voice QA'}};
 for(const change of [{phoneNumberId:'other'},{assistantId:'other'},{status:'active'},{customer:{number:'test'}},
   {id:'other'},{type:'outboundPhoneCall'},{assistant:{name:'Other'}}]){
   await assert.rejects(labRecording(id,async()=>({...base,...change}),()=>assert.fail()),e=>e.safe==='binding');
 }
 const run=require('./firstryLab').create({host:'https://example.onrender.com',firstryHybrid:true,clips:{}},'https://example.onrender.com',()=>assert.fail());
 await assert.rejects(run({action:'priorAudio',id}),e=>e.safe==='review-binding');
 await assert.rejects(run({action:'assistantAudio',id}));
});
