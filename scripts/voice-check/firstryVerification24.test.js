'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {evidence,playback,addressConflict}=require('./firstryQueue24');
const {capture,corroborated,compatible}=require('./firstryRecap24');
const {reviewRecap}=require('./firstryCaller24');

function ready(){
  const c=create('+19055550123');
  for(const v of ['Repair my ceiling fan','Yes','Fort Erie','Yes I agree','Sam Green'])
    c.next(c.current().id,v,{played:true,fresh:true});
  assert.equal(c.current().step,'STREETADDRESS');
  return c;
}
function address(c,text,partial,played=true,other=text){
  const rows=['socket','server'].flatMap(src=>[
    {src,role:'assistant',kind:'speech',status:'stopped',ms:10,at:10},
    {src,role:'user',kind:'speech',status:'started',ms:100,at:100},
    {src,role:'user',kind:'speech',status:'stopped',ms:900,at:900},
    {src,role:'user',kind:'transcript',words:src==='server'?text:other,final:true,ms:910,at:910}
  ]);
  const e=evidence(rows,[{text:partial}],0);
  return c.next(c.current().id,e.answer,{...e,played,addressDisputed:addressConflict(partial,e.answer)});
}
test('an evolving ordinary address retains the final number and street for explicit recap',()=>{
  for(const [last,partial] of [['12 Maple Street.','Twelve'],['17 River Road','Seventeen'],['28 Oak Drive','Uh']]){
    const c=ready();
    assert.equal(address(c,last,partial).step,'WORKTIME');
    c.next(c.current().id,'Next Tuesday',{played:true,fresh:true});
    const recap=c.next(c.current().id,'After 6 PM',{played:true,fresh:true});
    assert.ok(recap.text.includes(last.replace(/\.$/,'')));
    assert.equal(c.snapshot().recapped,false);
    assert.equal(c.snapshot().smsPreview,false);
  }
});
test('address recovery cannot override a competing detail, question, refusal or missing playback',()=>{
  for(const partial of ['13','Thirteen','13 Maple Street','12 Oak Street','No','Actually','Do not call']){
    assert.equal(address(ready(),'12 Maple Street',partial).step,'CLARIFY_FIELD',partial);
  }
  assert.equal(address(ready(),'12 Maple Street?','Twelve').step,'CLARIFY_FIELD');
  assert.equal(address(ready(),'12 Maple Street','Twelve',false).step,'CLARIFY_FIELD');
  assert.equal(address(ready(),'12 Maple Street','Twelve',true,'14 Maple Street').step,'CLARIFY_FIELD');
  assert.equal(address(ready(),'Maple Street','Uh').field,'houseNumber');
});
const text='Electrical panel service visit at 12 Maple Street, Fort Erie. Preferred start, Next Tuesday. Requested callback, After 6 in the evening. Is that correct?';
const fragments=['Electrical panel service visit at','Maple Street Fort Erie preferred start next Tuesday requested','after 6 in the evening is that correct?'];
function fixture(){
  const p={step:'RECAP',id:10,text};
  const events=['server','socket'].flatMap(src=>[
    {kind:'speech',status:'started',ms:100},
    ...fragments.map((words,i)=>({kind:'transcript',words,ms:300+200*i,final:true})),
    {kind:'speech',status:'stopped',ms:9000}
  ].map(x=>({...x,src,role:'assistant'})));
  const s={id:'one',audio:Buffer.alloc(320000,17),voiced:9000,telemetry:{parseErrors:0},prompt:{id:10,offset:0}};
  const {digest}=capture(s,p,events);
  return {p,s,events,review:{digest,text}};
}
test('two clipped transcripts require an exact, independent reading of this assistant turn',async()=>{
  const {p,s,events,review}=fixture();
  assert.equal(playback(s,p,events),false);
  s.prompt.review=review;
  assert.equal(playback(s,p,events),true);
  assert.equal(compatible(['Electrical panel service visit at 12 Maple Street Fort Erie preferred start next Tuesday requested callback','6 in the evening is that correct'],text),true);
  assert.equal(compatible([fragments.join(' ')],text),false);
  assert.equal(compatible([fragments[0],'13 '+fragments[1],fragments[2]],text),false);
  const fetch=()=>({digest:review.digest,pcm:s.audio.toString('base64')});
  assert.deepEqual(await reviewRecap('service',[],fetch,async b=>{assert.deepEqual(b,s.audio);return text;}),review);
  assert.equal(await reviewRecap('service',[],fetch,async()=>text.replace('12','13')),undefined);
  assert.equal(await reviewRecap('install',[],fetch,async()=>text),undefined);
});
test('never borrow a recap reading from another call, attempt, or approval',()=>{
  for(const change of [
    f=>f.s.id='two',f=>f.s.prompt.id++,f=>f.p.id++,f=>f.s.audio[4000]++,
    f=>f.s.telemetry.parseErrors++,f=>f.events.push({kind:'interrupt'}),
    f=>f.events[1].disputed=true,f=>f.events[3].final=false,f=>f.events.splice(4,1),
    f=>f.events[2].words='13 '+f.events[2].words,f=>f.review.text=text.replace('After','Before'),
    f=>f.review.text=text.replace('12','14'),f=>f.review.text=text.replace('Maple','Oak'),
    f=>f.review.text=text.replace('Tuesday','Thursday'),f=>f.review.text=fragments.join(' '),
    ...['RATES','CONTACT','OFFER','CLARIFY_SMS','NAME'].map(step=>f=>f.p.step=step)
  ]){
    const f=fixture();change(f);
    assert.equal(corroborated(f.s,f.p,f.events,f.review),false,String(change));
  }
});
test('the original packet clock can verify a complete delayed ordinary prompt or recap only',()=>{
  const {p,s,events,review}=fixture();
  s.prompt.orderedAt=0;s.prompt.offset=1200*32;
  s.audio=Buffer.alloc(13000*32);
  s.end=10200*32;s.voiced=10200;
  s.prompt.frames=[];
  for(let i=0;i<450;i++){
    const at=s.prompt.offset+640*i;
    s.audio.fill(17,at,at+640);
    s.prompt.frames.push([at,100+20*i,640,i]);
  }
  const clip=capture(s,p,events);
  assert.ok(clip);
  assert.ok(corroborated(s,p,events,{...review,digest:clip.digest}));
  const words=events.map(e=>e.kind==='transcript'?{...e,words:e.words===fragments[0]?text:''}:e);
  assert.ok(playback(s,p,words));
  assert.ok(playback(s,{...p,step:'STREETADDRESS'},words));
  for(const step of ['CONTACT','RATES','OFFER','CLARIFY_SMS'])assert.equal(playback(s,{...p,step},words),false);
  assert.equal(playback(s,p,[...words,{kind:'interrupt'}]),false);
  s.prompt.frames.at(-1)[1]-=600;
  assert.equal(playback(s,p,words),false);
  delete s.prompt.frames;
  assert.equal(playback(s,p,words),false);
});
test('a delayed stop webhook needs matching provider duration and current socket and packet timing',()=>{
  const {p,s,events}=fixture();
  s.prompt.orderedAt=0;s.prompt.offset=1200*32;
  s.audio=Buffer.alloc(13000*32);
  s.end=10200*32;s.voiced=10200;s.prompt.frames=[];
  for(let i=0;i<450;i++){
    const at=s.prompt.offset+640*i;
    s.audio.fill(17,at,at+640);
    s.prompt.frames.push([at,100+20*i,640,i]);
  }
  const [start,end]=events.filter(e=>e.src==='server'&&e.kind==='speech');
  const socket=events.find(e=>e.src==='socket'&&e.status==='stopped');
  socket.ms=9400;
  start.at=100000;end.at=109300;end.ms=9601;
  assert.ok(capture(s,p,events));
  for(const stamp of [undefined,NaN,99999,108000,109601,110000]){
    end.at=stamp;
    assert.ok(!capture(s,p,events));
  }
  end.at=109300;end.ms=9901;
  assert.ok(!capture(s,p,events));
  end.ms=9601;socket.ms=9601;s.voiced=10600;
  assert.ok(!capture(s,p,events));
});
