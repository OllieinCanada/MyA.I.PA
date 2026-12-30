'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs');
const {create}=require('./firstryBackend24');
const fan=require('./firstryFanRates24.json');
const {fixedLibrary,matches,reading}=require('./firstryFixed22');
const start=()=>create('+19055550101',{grimsbyTest:true,testText:true});
const proof={played:true,fresh:true,confidence:.99,confidenceSource:'provider'};
const next=(m,line,extra)=>m.next(m.current().id,line,{...proof,...extra});
test('registered line gives conditional repair pricing immediately and checks each permission separately',()=>{
  for(const line of ['My ceiling fan stopped working.','I am looking to get a ceiling fan repair.','Repair my ceilingfan.']){
    const m=start(),p=next(m,line);
    a.equal(p.step,'RATES');
    a.equal(p.text,fan.text);
    a.equal(p.recorded,true);
    a.equal(next(m,'Yeah.').step,'CONTACT');
    a.equal(m.next(p.id,'Yes.',proof),undefined);
    a.equal(m.snapshot().callbackVerified,false);
    a.equal(next(m,'Yep.').step,'TOWN');
    a.equal(m.snapshot().paid,false);
    a.equal(next(m,'Grimsby.').step,'TOWN');
    a.equal(next(m,'Golf.').step,'NAME');
    a.equal(m.snapshot().paid,true);
    a.equal(m.snapshot().testConsent,undefined);
  }
  const m=start();
  next(m,'Repair a ceiling fan in Grimsby.');
  a.equal(next(m,'Yes.').step,'CONTACT');
  a.equal(next(m,'Yes.').step,'TOWN');
  a.equal(next(m,'Golf.').step,'NAME');
  const other=start();
  next(other,'I need an electrician.');
  a.equal(next(other,'Yes.').step,'TASK');
  a.equal(next(other,'My ceiling fan stopped working.').step,'RATES');
  a.equal(next(other,'Yes.').step,'TOWN');
});
test('other jobs and hazards stay separate and a premature yes cannot grant price approval',()=>{
  for(const line of ['Install a new ceiling fan','I need a ceiling fan','Repair my pool pump','Repair my ceiling fan in Welland'])
    a.equal(next(start(),line).step,'CONTACT');
  a.equal(next(start(),'My ceiling fan needs repair and there are sparks').step,'DANGER');
  for(const x of [{played:false},{fresh:false},{split:true},{conflict:true},{questioned:true}]){
    const m=start();
    next(m,'Repair my ceiling fan');
    a.equal(next(m,'Yes',x).step,'RATES');
    a.equal(next(m,'Yes',x).step,'HOLD');
    a.ok(!m.snapshot().paid&&!m.snapshot().callbackVerified);
  }
  const m=start();
  next(m,'Repair my ceiling fan');
  a.equal(next(m,'No').step,'RATES_DECLINED');
});
test('the conditional recording includes the original price audio unchanged and is scoped to the lab',()=>{
  const host='https://example.onrender.com';
  const receipt=()=>({result:'RATES',message:{type:'request-complete',role:'assistant',content:fan.text,endCallAfterSpokenEnabled:false}});
  a.throws(()=>fixedLibrary(host).issue(receipt()),/unreviewed/);
  const lib=fixedLibrary(host,false,true),r=receipt();
  const ref=lib.issue(r);
  let pcm;
  a.ok(lib.serve(new URL(r.message.content).pathname,{writeHead(){},end(wav){pcm=wav.subarray(44);}},false));
  const prior=fs.readFileSync(require.resolve('./firstryAudio22/rates.wav')).subarray(44);
  a.ok(pcm.subarray(-prior.length).equals(prior));
  a.ok(matches('RATES',fan.text,pcm,ref.digest));
  a.ok(!matches('RATES',fan.text,prior,ref.digest));
  a.ok(!reading('RATES',fan.text.replace('five hundred','two hundred'),fan.text));
});
