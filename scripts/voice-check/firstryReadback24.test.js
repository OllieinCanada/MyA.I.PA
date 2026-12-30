'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {playback}=require('./firstryQueue24');
const {observe}=require('./labStream');
const {create}=require('./firstryBackend24');

const address='425 Cedar Avenue';
const text='Ceiling fan repair at '+address+', Grimsby. Preferred start, next Tuesday. Requested callback, after 6 PM. Is that correct?';
const variant=text.replace(address,'4 25 Cedar Ave.').replace('after 6 PM','after six in the evening');
function fixture(){
  const p={id:8,step:'RECAP',text};
  const s={start:Date.now()-4400,voiced:4200,telemetry:{parseErrors:0},
    audio:Buffer.alloc(150000,17),end:140800,events:[],prompt:{id:p.id,recap24:true,offset:0,orderedAt:5}};
  for(const src of ['socket','server']){
    const base={src,role:'assistant',kind:'speech'};
    s.events.push({...base,status:'started',ms:100});
    observe(s,{role:'assistant',type:'transcript',transcriptType:'final',
      transcript:src==='server'?variant:text,originalTranscript:text},src);
    s.events.push({...base,status:'stopped',ms:4300});
  }
  return {p,s,heard:()=>playback(s,p,s.events)};
}
test('recap finishes without a word-for-word transcript and checks split numbers across fragments',()=>{
  const {s,heard}=fixture();
  a.ok(heard());
  s.events[1].words='Just to confirm, repair the ceiling fan at 425 Cedar Ave in Grimsby. Next Tuesday. Callback after 6 PM. Correct?';
  a.ok(heard());
  const e=s.events[4];
  s.events.splice(4,1,{...e,original:'Ceiling fan repair at 425',words:'Ceiling fan repair at 4'},
    {...e,original:'Cedar Avenue, Grimsby.',words:'25 Cedar Avenue, Grimsby.'});
  a.ok(heard());
  s.events=s.events.filter(e=>e.kind!=='transcript');
  a.ok(heard());
  s.audio.fill(1); // 257 per sample, below the voice threshold
  a.equal(heard(),false);
});
test('both channels and all available transcript versions can veto contradictory facts',()=>{
  for(const [before,after] of [['425','4 26'],['425','4-25'],['Cedar','Pine'],['Avenue','Road'],
    ['Grimsby','Lincoln'],['fan','light'],['repair','installation'],['Tuesday','Thursday'],
    ['6 PM','7 PM'],['after','before'],['6 PM','6 AM'],['correct','not correct'],
    ['next Tuesday. Requested callback, after 6 PM','after 6 PM. Requested callback, next Tuesday']]){
    for(const i of [1,4])for(const key of ['words','original','consumed']){
      const {s,heard}=fixture();
      s.events[i][key]=text.replace(before,after);
      a.equal(heard(),false,after);
    }
  }
});
test('stale, interrupted, incomplete or disputed playback cannot confirm a recap',()=>{
  for(const change of [s=>s.prompt.id--,s=>s.prompt.orderedAt=110,s=>s.telemetry.parseErrors++,
    s=>s.voiced=0,s=>s.events.pop(),s=>s.events.push({kind:'interrupt'}),
    s=>s.events.push({kind:'closed'}),s=>s.events[4].final=false,s=>s.events[4].disputed=true]){
    const {s,heard}=fixture();change(s);a.equal(heard(),false);
  }
});
test('a disputed reply cannot approve a recap even with perfect playback',()=>{
  for(const flag of ['refusal','split','questioned','conflict']){
    const m=create('+19055550101');
    for(const text of ['Repair my ceiling fan','Yes','Fort Erie','Yes I agree','Sam',address,'next Tuesday','after 6 PM'])
      m.next(m.current().id,text,{played:true,fresh:true});
    a.equal(m.current().step,'RECAP');
    m.next(m.current().id,'Yeah.',{played:true,fresh:true,[flag]:true});
    a.equal(m.snapshot().recapped,false);
  }
});
for(const fresh of [true,false])test('recap cannot consent to a text, fresh='+fresh,()=>{
  const m=create('+19055550101',{grimsbyTest:true,testText:true});
  const feed=(line,more={})=>m.next(m.current().id,line,{played:true,fresh:true,...more});
  for(const line of ['Repair my ceiling fan','Yes I agree','Yes','Grimsby','Golf','Sam',address,'next Tuesday','after 6 PM'])feed(line);
  a.equal(m.current().step,'RECAP');
  a.equal(feed('Yeah.',{fresh}).step,fresh?'OFFER':'HOLD');
  a.equal(m.snapshot().testConsent,undefined);
  if(fresh)a.equal(feed('No').step,'NO_TEXTS');
});

test('one recap discrepancy retry then a fresh SMS decision even if the recap stays unverified',()=>{
  for(const [reply,expected] of [['No','OFFER'],['','OFFER'],['Maybe','OFFER'],['Please repeat','OFFER'],
    ['No texts','NO_TEXTS'],['Stop','CANCELLED'],['There are sparks','DANGER']]){
    const m=create('+19055550101',{grimsbyTest:true,testText:true});
    const feed=(line,more={})=>m.next(m.current().id,line,{played:true,fresh:true,...more});
    for(const line of ['Repair my ceiling fan','Yes I agree','Yes','Grimsby','Golf','Sam',address,'next Tuesday','after 6 PM'])feed(line);
    const previous=m.current().id;
    const retry=feed('Yep.',{played:false,recapMismatch:'address'});
    a.equal(retry.step,'RECAP');
    a.match(retry.text,/four two five Cedar Avenue/);
    a.equal(m.next(previous,'Yes',{played:true,fresh:true}),undefined);
    a.equal(feed(reply,{fresh:!!reply}).step,expected);
    a.equal(m.snapshot().recapped,false);
    a.equal(m.snapshot().testConsent,undefined);
    if(expected==='OFFER'){
      a.equal(m.snapshot().note.unverified.address,'Unverified');
      a.equal(m.next(retry.id,'Yes',{played:true,fresh:true}),undefined);
      a.equal(feed('No').step,'NO_TEXTS');
      a.equal(m.snapshot().testConsent,undefined);
    }
  }
});

test('recap diagnosis identifies the affected fields across both channels',()=>{
  for(const [from,to,key] of [['Grimsby','Beamsville','town'],['Grimsby','Deansville','town'],['Tuesday','Friday','workTime'],
    ['6','seven','callbackTime'],['fan','light','job'],['425','452','address']]){
    const {s,p}=fixture(),diagnosis={};
    s.events[1].words=text.replace(from,to);
    a.equal(playback(s,p,s.events,diagnosis),false);
    a.deepEqual(diagnosis.recapFields,[key]);
  }
  const {s,p}=fixture(),diagnosis={};
  s.events[1].words=text.replace('425','452').replace('Grimsby','Beamsville');
  s.events[4].original=text.replace('Tuesday','Friday');
  a.equal(playback(s,p,s.events,diagnosis),false);
  a.deepEqual(diagnosis.recapFields.sort(),['address','town','workTime']);
});
