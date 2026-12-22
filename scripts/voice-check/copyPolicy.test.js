'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {review,line,sms,safety,callback}=require('./copyPolicy');
const {create,plan}=require('./copyLab');
const b={name:'Example Electric',cities:['Welland'],services:['Lighting installs'],greeting:'Welcome.'};
const rows=['How can we help?','I need lighting installed.',safety,'No.','A free quote is available. What is your name?','Alex',line,'Yep','Street address?','12 Maple Street','Which city?','Welland','When should the work begin?','Next week',callback,'Six PM','Lights at 12 Maple Street in Welland next week, callback at six PM. Is that correct?','Yes.',sms,'Yes, you may.'].map((message,i)=>({role:i%2?'user':'bot',message,time:i*500,endTime:i*500+400}));
test('separate permission with complete review',()=>assert.deepEqual(review(rows,b),[]));
for(const [i,value,reason] of [[3,"I don't think so",'safety'],[3,'yes, sparks','hazard'],[1,'Connect a crane','scope'],[11,'Well...','coverage'],[11,'Cheektowaga','coverage'],[7,'No','declined-number'],[14,'Okay?','separate-timing'],[17,'No','recap'],[18,'Your request. '+sms,'permission'],[19,'No thanks','refusal'],[19,'Yes but wait','permission'],[19,'','permission']]){
 test('hold '+reason+' at '+i+' '+value,()=>{
  const copy=structuredClone(rows);copy[i].message=value;assert(review(copy,b).includes(reason));
 });
}
test('overlap, lost reply, withdrawal and contradictory transcript all hold',()=>{
 const copy=structuredClone(rows);copy.at(-1).time-=200;assert(review(copy,b).includes('permission'));
 assert(review(rows.slice(0,-1),b).includes('permission'));
 assert(review([...rows,{role:'user',message:'Actually stop'}],b).includes('permission'));
 const other=structuredClone(rows);other.at(-1).metadata={llmConsumedTranscript:'no'};assert(review(other,b).length);
});
test('no saved assistant or phone writes, live provider limited to WebSocket',async()=>{
 const p=plan(b,{});assert.deepEqual(p.model.tools.map(t=>t.type),['function','endCall']);
 assert(!p.model.toolIds);assert(!p.phoneNumberId);
 const host='https://example.onrender.com';
 let n=0;
 const run=create({business:b,copy:true,host,clips:{}},host,async(path,method,body)=>{
  n++;assert.equal(path,'call');assert.equal(method,'POST');
  assert.deepEqual(Object.keys(body),['assistant','transport']);assert.equal(body.transport.provider,'vapi.websocket');
  throw Error('test');
 });
 for(const action of ['send','dial','sms','mock'])await assert.rejects(run({action}));
 assert.equal(n,0);
 await assert.rejects(run({action:'simulate',scenario:'install'}),/test/);
 assert.equal(n,1);
 await assert.rejects(run.live({message:{}},'bad'));
});

test('spoken name does not change the business record and only one component owns hang-up speech',()=>{
 const cfg={...b,name:'Secondtry Electric',greeting:'Thanks for calling Secondtry Electric.'};
 const x=plan(cfg,{});
 assert.equal(x.firstMessage,'Thanks for calling Second Try Electric.');
 assert.equal(cfg.name,'Secondtry Electric');
 assert.equal(x.endCallMessage,'Thank you.');
 assert.equal(x.model.tools[1].messages.length,0);
 assert.match(x.model.messages[0].content,/closing is COMPLETE/);
});
test('unconfirmed changes to the recapped street are held',()=>{
 const copy=structuredClone(rows);
 copy[16].message=copy[16].message.replace('12 Maple','92 Maple');
 assert(review(copy,b).includes('street'));
});

test('a callback commitment or a generic job before intake holds the preview',()=>{
 const copy=structuredClone(rows);
 copy[16].message=copy[16].message.replace('callback at','the team will call you at');
 assert(review(copy,b).includes('promise'));
 copy[1].message='A new installation.';
 assert(review(copy,b).includes('scope-before-intake'));
});
test('a repeated safety check after a simple clarification is detected',()=>{
 const copy=structuredClone(rows);copy.splice(4,0,...copy.slice(2,4));
 assert(review(copy,b).includes('repeated-safety'));
});
