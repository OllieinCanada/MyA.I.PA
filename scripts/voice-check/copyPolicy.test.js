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
 assert.equal(x.endCallMessage,undefined);
 assert.deepEqual(x.model.tools[1].messages,[{type:'request-start',content:'Thank you.',blocking:true}]);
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

test('emergency acknowledgment closes immediately without reopening intake',()=>{
 const s=plan(b,{}).model.messages[0].content;
 assert.match(s,/Emergency ending takes priority/);
 assert.match(s,/immediately invoke endCall silently/);
 assert.match(s,/Never hang up over new danger or a question/);
});

test('a doubled house number cannot pass as a suffix of the recapped number',()=>{
 const copy=structuredClone(rows);
 copy[16].message=copy[16].message.replace('12 Maple','1212 Maple');
 assert(review(copy,b).includes('street'));
});

test('consumed yes must agree with each specific completed answer',()=>{
 const x=structuredClone(rows);
 x[6].message='Thank you. '+line;
 for(const [i,v] of [[7,'Yes. It is.'],[17,'Yes. That is correct.'],[19,'Yes. You may.']]){
  x[i].message=v;x[i].metadata={llmConsumedTranscript:'Yes.'};
 }
 assert.deepEqual(review(x,b),[]);
 for(const [i,v] of [[7,'Yes. You may.'],[17,'Yes it is'],[19,'Yes. That is correct.'],[19,'Yes but no texts']]){
  const y=structuredClone(x);y[i].message=v;
  assert(review(y,b).includes('conflicting-transcript'));
 }
});
test('tool at 96164 ms waits for final at 96301 ms and holds on any conflict',()=>{
 const {settled}=require('./copyPolicy');
 const session={start:0,events:[{kind:'interim',src:'server',at:95106,ms:95106}]};
 const answer={user:true,text:'yes',at:94900,end:95800};
 assert(!settled(session,answer));
 const final={src:'server',role:'user',at:96250,ms:96301,kind:'transcript',final:true,words:'Yes. You may.'};
 session.events.push(final);
 assert(settled(session,answer));
 for(const change of [{words:'No'},{words:'Yes, wait'},{final:false},{src:'socket'},{disputed:true},{at:93000}]){
   assert(!settled({...session,events:[{...final,...change}]},answer));
 }
 for(const e of [{kind:'interrupt'},{kind:'interim'},{kind:'speech',status:'started'},{words:'no'}]){
   assert(!settled({...session,events:[final,{...final,ms:96400,...e}]},answer));
 }
});
test('a free quote in the safety question is too early even if subsequently cleared',()=>{
 const x=structuredClone(rows);
 x[2].message='We offer a free quote. '+safety;
 assert(review(x,b).includes('early-intake'));
});
test('recap confirmations alone cannot approve SMS',()=>{
 const x=structuredClone(rows);
 for(const v of ['Correct','Yes that is correct','Yes it is','That’s right']){
   x.at(-1).message=v;
   assert(review(x,b).includes('permission'));
 }
});
test('clarify uncertainty once, never use clarification to override refusal',()=>{
 const x=structuredClone(rows);
 x.splice(19,0,{...rows[19],message:'Could you repeat that?'},rows[18]);
 assert.deepEqual(review(x,b),[]);
 x[19].message='No';
 assert(review(x,b).includes('refusal'));
});
test('a repeated permission question cannot rescue a non-answer or a declined text',()=>{
 for(const message of ['Maybe','Nah','I don’t think so','Not really','I would prefer a call','']){
   const x=structuredClone(rows);
   x.splice(19,0,{...rows[19],message},rows[18]);
   assert(review(x,b).includes('repeated-offer'));
 }
});
test('recognise a preferred start date without using callback timing for both fields',()=>{
 const x=structuredClone(rows);
 x[12].message='What is your preferred start date for the work?';
 assert.deepEqual(review(x,b),[]);
 x[14].message='What is your preferred callback time?';
 assert.deepEqual(review(x,b),[]);
 x[12].message='What time should we call you back about a start date?';
 assert(review(x,b).includes('separate-timing'));
});
test('consumed Yeah plus final Yes you may is affirmative only in the SMS context',()=>{
 const x=structuredClone(rows);
 x.at(-1).metadata={llmConsumedTranscript:'Yeah.'};
 assert.deepEqual(review(x,b),[]);
 const {settled}=require('./copyPolicy');
 const s={start:0,events:[{kind:'transcript',role:'user',src:'server',final:true,words:'Yes. You may.',at:9901,ms:9901}]};
 const a={user:true,text:'yeah',at:9500,end:9900};
 assert(settled(s,a));
 for(const v of ['no','yeah but no','okay','maybe','correct','yes actually wait','yes for the callback','']){
   s.events[0].words=v;
   assert(!settled(s,a));
   x.at(-1).message=v;
   assert(review(x,b).length);
 }
});
