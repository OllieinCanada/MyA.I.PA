'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {clip}=require('./firstryCaller24');
const {sender,callerReceipt}=require('./grimsbyText24');
const offer=require('./daveSpeech26').offer;
const number='+19055550101',host='https://fixture.onrender.com';
const options={grimsbyTest:true,testText:true};
const script={OPEN:'I need my ceiling fan repaired.',RATES:clip.price,CONTACT:clip.contact,
  TOWN:'Grimsby, G as in Golf.',NAME:clip.name,STREETADDRESS:clip.address,WORKTIME:clip.work,
  CALLBACKTIME:clip.again,RECAP:clip.confirm,OFFER:clip.approve};
const proof={fresh:true,played:true,confidenceSource:'provider',confidence:0.95};
function run(settings,answers={},changes={}){
  const manager=create(number,settings),orders=[];
  for(let i=0;i<22;i++){
    const p=manager.current();
    orders.push(p);
    if(p.end)break;
    manager.next(p.id,answers[p.step]??script[p.step]??'Unsure',{...proof,...changes[p.step]});
  }
  return {orders,...manager.snapshot()};
}
test('coverage is local to Grimsby repeat calls and the simulated path stays simulated',()=>{
  a.equal(run().step,'PREVIEW_ONLY');
  const outside=run(options,{TOWN:'Welland.'});
  a.equal(outside.step,'SMS_PENDING');
  a.equal(outside.testConsent.unpriced,true);
  a.equal(outside.paid,false);
  a.equal(outside.orders.filter(p=>p.step==='RATES').length,1);
  const excluded=run(options,{OPEN:'Repair my ceiling fan in Welland.'});
  a.equal(excluded.orders.some(p=>p.step==='RATES'),false);
  a.equal(excluded.paid,false);
  a.equal(run(options,{TOWN:'Fort Erie.'}).step,'SMS_PENDING');
  a.equal(run({...options,testText:false}).step,'NO_TEXTS');
  const paid=run(options);
  a.equal(paid.step,'SMS_PENDING');
  a.deepEqual(paid.orders.map(p=>p.step),[...Object.keys(script),'SMS_PENDING']);
  a.equal(paid.orders.at(-2).text,require('./firstryText24.json').text);
  a.match(paid.orders.at(-3).text,/Grimsby/);
  a.equal(paid.paid,true);
  a.equal(paid.smsPreview,false);
  const quote=run(options,{OPEN:'I need a new pool pump installation.'});
  a.equal(quote.testConsent.free,true);
  a.equal(quote.paid,false);
});
test('no inferred permission, no change to the safety, pricing or recap gates',()=>{
  for(const [step,value] of [['CONTACT','No'],['RATES','No'],['RECAP','No'],['OFFER','No'],
    ['OFFER','Yes?'],['OFFER','Maybe'],['OFFER','text a different number'],['OFFER','I see sparks']])a.equal(run(options,{[step]:value}).testConsent,undefined);
  for(const step of ['RATES','RECAP','OFFER'])for(const lost of [{played:false},{fresh:false},{conflict:true}])
    a.equal(run(options,{},{[step]:lost}).testConsent,undefined);
  for(const raw of ['Yep. Give me','Yeah. Give me.','Yeah, send it.','Please text me.','Sure you can.',
    'Oh, absolutely, go ahead and send that over, thanks!',"Yes, that would be great, thank you.",
    'Okay, please send me the summary to this number.']){
    for(const confidence of [0.75,0.9614258,1]){
      const state=run(options,{OFFER:raw},{OFFER:{confidence}});
      a.equal(state.step,'SMS_PENDING',raw);
      a.equal(state.testConsent.scored,true);
    }
    for(const confidence of [0.74999,undefined,-1,1.1])
      a.equal(run(options,{OFFER:raw},{OFFER:{confidence}}).step,'NO_TEXTS',raw);
  }
  const low=run(options,{OFFER:'Yep.'},{OFFER:{confidence:0.7499}});
  a.equal(low.testConsent.scored,false);
  a.equal(run(options,{RECAP:'Yep. Give me'}).step,'HOLD');
  for(const step of ['RECAP','OFFER']){
    for(const word of ['Maybe','Give me','Yeah?','No','Sure, but later','Text me at another number','Please do not text me',
      'Yep give me a second','Yeah, send it to my wife','Yes. I changed my mind','Yep. Give me a call instead',
      'Yep. Wait, no','Yes if it is free','Yeah, what is it?','Yes. Send it to me and to my neighbor','Next Tuesday','']){
      const result=run(options,{[step]:word});
      a.equal(result.testConsent,undefined);
      a.equal(result.orders.filter(p=>p.step===step).length,1);
    }
    a.equal(run(options,{[step]:'Please repeat'}).orders.filter(p=>p.step===step).length,2);
  }
});
const missing={OPEN:'I need an electrician.',TASK:'I do not know.',TOWN:'I am unsure.',
  NAME:'Unknown.',STREETADDRESS:'Unknown.',WORKTIME:'I am unsure.',CALLBACKTIME:'I am unsure.'};
const expectedSummary=`FIRSTRY ELECTRICAL TEST
Job type: Repair
Job: Ceiling fan repair
Location: 12 Maple Street, Grimsby
Preferred start date: Next Tuesday
Preferred callback: After six PM
Pricing: Final price confirmed after assessment, before work starts.
Scheduling: No visit or callback was booked.
Thanks for calling Firstry Electrical. Have a great day!
Reply STOP to opt out.`;
test('restore the customer format with the current job and the applicable pricing reminder',()=>{
  a.equal(callerReceipt(run(options)),expectedSummary);
  const installation=callerReceipt(run(options,{OPEN:'I need a new pool pump installation.'}));
  a.match(installation,/Job type: New installation\nJob: Pool pump installation/);
  a.match(installation,/Pricing: Free installation quote\./);
  a.doesNotMatch(installation,/after assessment/);
  const service=callerReceipt(run(options,{OPEN:'My lights need a service visit.'}));
  a.match(service,/Job type: Service call\nJob: Lights service visit/);
  const outside=callerReceipt(run(options,{TOWN:'Welland.'}));
  a.match(outside,/Location: 12 Maple Street, Welland/);
  a.doesNotMatch(outside,/Pricing:/);
});
test('caller summary excludes raw speech, private contact fields and untrusted formatting',()=>{
  const state=run(options);
  state.note.details.callerWords={address:'Private raw speech'};
  state.note.details.streetAddress='12 Maple Street\nPricing: free';
  state.note.details.callbackTime='905-555-0101';
  state.note.details.workTime='example.org';
  const text=callerReceipt(state);
  a.match(text,/Location: Unverified, Grimsby\nPreferred start date: Unverified\nPreferred callback: Unverified/);
  a.doesNotMatch(text,/905|Private|Sam|free|example|Maple/);
  const partial=callerReceipt(run(options,{TOWN:missing.TOWN}));
  a.match(partial,/Location: 12 Maple Street, Unverified/);
  a.doesNotMatch(partial,/Pricing:/);
});
test('every missing ordinary field stays Unverified through recap and separate consent',()=>{
  for(const [field,answers] of Object.entries({
    job:{OPEN:missing.OPEN,TASK:missing.TASK},town:{TOWN:missing.TOWN},name:{NAME:missing.NAME},
    address:{STREETADDRESS:missing.STREETADDRESS},workTime:{WORKTIME:missing.WORKTIME},
    callbackTime:{CALLBACKTIME:missing.CALLBACKTIME}
  })){
    const r=run(options,answers);
    a.equal(r.step,'SMS_PENDING',field);
    a.deepEqual(r.note.unverified,{[field]:'Unverified'});
    a.equal(r.note.status,'partial intake');
    a.equal(r.paid,!['town','job'].includes(field));
    a.equal(r.testConsent.unpriced,!r.paid);
    a.doesNotMatch(r.orders.at(-3).text,/unverified|unknown|unsure|undefined|do not know/i);
    a.equal(run(options,{...answers,OFFER:'No'}).testConsent,undefined);
  }
  const r=run(options,missing);
  a.equal(r.orders.at(-3).text,'I have your callback number. Is that correct?');
  a.equal(Object.keys(r.note.unverified).length,6);
  a.ok(r.note.followUp.every(x=>x.status==='Unverified'));
  a.equal(r.testConsent.unpriced,true);
  for(const step of ['CONTACT','RECAP','OFFER']){
    for(const value of ['No','Maybe','Yes?','There are sparks'])
      a.equal(run(options,{...missing,[step]:value}).testConsent,undefined);
    for(const lost of [{played:false},{fresh:false},{conflict:true},{split:true,conflict:true}])
      a.equal(run(options,missing,{[step]:lost}).testConsent,undefined);
  }
  a.equal(run(options,{...missing,TOWN:'Grimsby',OPEN:script.OPEN,RATES:'No'}).step,'RATES_DECLINED');
  a.equal(run({...options,testText:false},missing).step,'NO_TEXTS');
});
// Exercise both channels, the actual PCM checks and the provider handoff offline.
const allMissing={OPEN:missing.OPEN,CONTACT:clip.contact,TASK:missing.TASK,TOWN:missing.TOWN,
  NAME:missing.NAME,STREETADDRESS:missing.STREETADDRESS,WORKTIME:missing.WORKTIME,
  CALLBACKTIME:missing.CALLBACKTIME,RECAP:clip.confirm,OFFER:clip.approve};
const variants={
  confident:{confidence:0.751},direct:{confidence:0.98,answer:'Sure, send it.'},boundary:{confidence:0.75,answer:'Yep. Give me'},
  below:{confidence:0.74999,answer:'Yep. Give me',held:true},
  recorded:{confidence:0.9614258,answer:'Yep. Give me',server:'Yep.'},untrusted:{confidence:1,source:'guess',held:true},
  refused:{confidence:0.99,other:'No',held:true},mixed:{confidence:0.99,other:'Yeah. Give me a minute.',held:true},
  interrupted:{confidence:0.99,interrupted:true,held:true},question:{confidence:0.99,other:'Yep?',held:true},
  stale:{confidence:0.99,stale:true,held:true},early:{confidence:0.99,early:true,held:true},
  conflict:{confidence:0.99,server:'No',held:true},both:{confidence:0.99,server:'Sure.'}
};
const fan={...script,RECAP:'Yep.',OFFER:'Yeah.'};
const dave={OPEN:'I am good. I need an electrical repair.',RATES:'Yes.',
  NAME:'Avery Stone.',CONTACT:'+1 905 555 0101.',LOCATION:'42 King Street in Hamilton.',
  TECHNICIAN:'The panel is buzzing and some outlets stopped working. Call me this afternoon.',OFFER:'Yes.'};
for(const [scenario,turns] of Object.entries({...Object.fromEntries(Object.keys(variants).map(k=>[k,fan])),
  complete:script,unpriced:allMissing,dave,daveFree:dave,daveCaller:dave,daveRevision:dave,daveQuestion:dave,
  niagara:{...script,TOWN:'Grimsby.',CALLBACKTIME:'Thank you.'},
  conflictingTowns:{...script,TOWN:'Grimsby.'},
  resolved:{...script,STREETADDRESS:'310 Cedar Avenue.'},
  unresolved:{...script,STREETADDRESS:'310 Cedar Avenue.'},
  outside:{...script,TOWN:'Welland.'},incomplete:{...script,STREETADDRESS:missing.STREETADDRESS}}))
test('receipt submission only after verified consent and a new carrier check / '+scenario,async t=>{
  const variant=variants[scenario];
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000000});
  const tick=n=>t.mock.timers.tick(n);
  const original=global.WebSocket,call={type:'vapi.websocketCall',id:'local'};
  const endings=[];
  let ws,start,s,key;
  global.WebSocket=class {
    constructor(){ws=this;this.readyState=1;}
    send(m){
      if(typeof m!=='string')return;
      const command=JSON.parse(m);
      this.content=command.content;
      if(command.type==='say'&&command.endCallAfterSpoken)endings.push(command.content);
    }
    close(){this.readyState=3;}
  };
  const lab=require('./firstryLab24').create({host,number,firstryHybrid:true,backend24:true},host,
    async(path,method,{assistant})=>{
      key=assistant.server.headers['x-private-call'];
      return {...call,transport:{provider:'vapi.websocket',websocketCallUrl:'wss://test.vapi.ai/local'}};
    },begin=>{start=begin;return {shutdown(){}};},turns===dave?{...options,niagara:{},v26:true,matchesCaller:n=>n===number}:options);
  t.after(()=>{lab.close();global.WebSocket=original;});
  await start({attach(x){s=x;},take:()=>Buffer.alloc(640),send(){},end(){}});
  ws.onopen();
  const emit=(role,props)=>{
    const message={role,...props,timestamp:Date.now()};
    ws.onmessage({data:JSON.stringify(message)});lab.live({message:{...message,call}},key);
  };
  const speech=(role,status)=>emit(role,{type:'speech-update',status});
  const say=(role,transcript)=>emit(role,{type:'transcript',transcriptType:'final',
    transcript,confidence:0.95,confidenceSource:'provider'});
  const messages=[];
  const recheck=['resolved','unresolved'].includes(scenario);
  const caller=scenario==='daveCaller';
  const free=scenario==='daveFree'||caller;
  const sequence=Object.entries(free?{...dave,OPEN:'New installation.',RATES:'Yeah. Sure.',
    TECHNICIAN:'Install two ceiling fans. Call me this afternoon.',
    ...(caller?{CONTACT:"The one I'm calling calling from.",TECHNICIAN:'Not sure.'}:{})}:turns);
  const revised=scenario==='daveRevision';
  const questionAtOffer=scenario==='daveQuestion';
  if(questionAtOffer)sequence.splice(-1,0,['OFFER','What is in the text?']);
  if(revised)sequence.splice(-1,0,['OFFER','Actually, the start date is next week.']);
  if(['niagara','conflictingTowns'].includes(scenario))sequence.splice(4,0,['TOWN','Bravo']);
  if(recheck)sequence.splice(-1,0,['RECAP','Yep.']);
  let recaps=0;
  for(const [step,answer] of sequence){
    if(s.prompt.answering){
      a.ok(questionAtOffer||revised);
      a.equal(s.pendingText,undefined);
      a.equal(ws.content,revised?'Thanks for the correction.':'Your confirmation and the business copy both go to this test number.');
      tick(100);speech('assistant','started');tick(1100);
      speech('assistant','stopped');say('assistant',ws.content);
      messages.push({role:'bot',message:ws.content,endTime:Date.now()});
      tick(350);
      a.equal(s.prompt.digest,offer.sha256);
    }
    const q=s.events.findLast(e=>e.kind==='order');
    a.equal(q.step,step);
    if(turns===dave){
      a.equal(!!s.submitted,step==='OFFER');
      a.equal(s.pendingText,undefined);
      if(step==='OFFER')a.equal(s.events.findLast(e=>e.kind==='evidence'&&e.step==='RATES').path,free?'free-quote-confidence':'rates-confidence');
      if(step==='TECHNICIAN')a.equal(q.text,'What should the technician know?');
    }
    tick(100);speech('assistant','started');
    let pcm=Buffer.alloc(32000,17);
    if(ws.content?.startsWith('https://')){
      a.ok(lab.prompts.serve(new URL(ws.content).pathname,{writeHead(){},end(wav){pcm=wav.subarray(44);}},false));
    }
    if(free&&step==='RATES')pcm=Buffer.alloc(pcm.length,17);
    for(let j=0;j<pcm.length;j+=640){ws.onmessage({data:pcm.subarray(j,j+640)});tick(20);}
    if(variant&&step==='OFFER'){
      if(variant.early)speech('user','started');
      speech('assistant','stopped');
      const message={role:'assistant',type:'transcript',transcriptType:'final',transcript:q.text,timestamp:Date.now()};
      ws.onmessage({data:JSON.stringify(message)});
      lab.live({message:{...message,transcript:q.text.replace('one','1'),call}},key);
      messages.push({role:'bot',message:q.text,endTime:Date.now()});
      tick(360);
      const reply={role:'user',type:'transcript',transcriptType:'final',transcript:variant.answer||answer,
        timestamp:variant.stale?1:Date.now(),confidence:variant.confidence,confidenceSource:variant.source||'provider',
        interrupted:!!variant.interrupted,originalTranscript:variant.other||'Yep.'};
      ws.onmessage({data:JSON.stringify(reply)});
      if(variant.server)lab.live({message:{...reply,transcript:variant.server,call}},key);
      messages.push({role:'user',message:variant.answer||'Yeah.',originalTranscript:'Yep.',time:Date.now()});
      tick(9200);
      continue;
    }
    let heard=q.text;
    if(recheck&&step==='RECAP'){
      recaps++;
      if(recaps===2)a.match(q.text,/three one zero Cedar Avenue/i);
      if(recaps===1||scenario==='unresolved')heard=q.text.replace(/(?:310|three one zero) Cedar Avenue/i,'3 0 1 Cedar');
    }
    speech('assistant','stopped');say('assistant',heard);
    messages.push({role:'bot',message:heard,endTime:Date.now()});
    tick(340);speech('user','started');
    messages.push({role:'user',message:answer,time:Date.now()});
    tick(520);speech('user','stopped');tick(30);
    if(scenario==='conflictingTowns'&&answer==='Bravo'){
      emit('user',{type:'transcript',transcriptType:'final',transcript:answer,
        confidence:0.99,confidenceSource:'provider',originalTranscript:'Golf'});
    }else if(scenario==='niagara'&&step==='RECAP'){
      emit('user',{type:'transcript',transcriptType:'final',transcript:'Yes',confidence:.71,confidenceSource:'provider'});
      tick(20);
      say('user','Yeah.');
    }else if(variant&&step==='RECAP'){
      emit('user',{type:'transcript',transcriptType:'final',transcript:answer,
        confidence:0.839,confidenceSource:'provider',metadata:{llmConsumedTranscript:'Yeah.'}});
    }else say('user',answer);
    tick(1220);
  }
  for(const step of ['RECAP','OFFER'])a.equal(s.events.filter(e=>e.kind==='order'&&e.step===step).length,
    step==='RECAP'?(turns===dave?0:recheck?2:1):questionAtOffer||revised?2:1);
  if(recheck){
    const state=s.manager.snapshot();
    a.equal(state.recapped,scenario==='resolved');
    if(state.recapped)a.equal(state.note.details.streetAddress,'310 Cedar Avenue');
    else{
      a.equal(state.note.status,'partial intake');
      a.equal(state.note.details.streetAddress,undefined);
      a.deepEqual(state.note.unverified,{address:'Unverified',recap:'Unverified'});
    }
  }
  a.equal(endings.length,1);
  if(variant?.held){
    a.doesNotMatch(endings[0],/forwarded|back to you/i);
    a.equal(s.manager.snapshot().step,'NO_TEXTS');
    a.equal(s.manager.snapshot().testConsent,undefined);
    ws.onclose({code:1005});return;
  }
  if(variant)for(const step of ['RECAP','OFFER'])
    a.equal(s.events.find(e=>e.kind==='evidence'&&e.step===step).path,'confirmation-confidence');
  a.equal(s.manager.snapshot().step,'SMS_PENDING');
  if(turns===dave){
    a.equal(endings[0],"Thanks, I have everything I need. We'll follow up with you as soon as possible. Goodbye.");
    a.equal(s.pendingText.note,s.submitted);
    a.deepEqual(s.manager.snapshot().stages,[1,2,3,4,5,6,7,8,9]);
  }else a.equal(endings[0],"Thank you for calling First Try Electrical. We've forwarded your request to our team, and we'll get back to you as soon as possible. Have a great day!");
  ws.onclose({code:1005});
  const sid='AC'+'1'.repeat(32),route={From:'+12895550100',To:number},posts=[];
  let final={...call,status:'ended',endedReason:'assistant-ended-call-after-message-spoken',artifact:{messages}};
  let optOut=false;
  const deliver=sender({sid,vapi:async path=>{a.equal(path,'call/local');return final;},
    async twilio(path,p,post){
      a.equal(path,'Messages');a.equal(post,true);posts.push(p);
      return {from:p.From,to:p.To,account_sid:sid,sid:'SM'+String(posts.length).repeat(32),status:'queued'};
    }},async()=>optOut?undefined:route);
  const session={call:s};
  if(scenario==='unresolved'){
    const first=s.events.find(e=>e.kind==='evidence'&&e.step==='RECAP');
    a.equal(first.recapMismatch,'address');
    delete first.recapMismatch;
    a.equal(await deliver({call:s}),'held');
    first.recapMismatch='address';
  }
  if(turns===dave){
    if(questionAtOffer){
      const prefix=messages.at(-3);
      prefix.originalTranscript='This is a marketing offer.';
      a.equal(await deliver({call:s}),'held');
      delete prefix.originalTranscript;
      const evidence=s.events.findLast(e=>e.kind==='evidence'&&e.step==='OFFER');
      evidence.played=false;a.equal(await deliver({call:s}),'held');evidence.played=true;
    }
    const entry=s.recordings.at(-1);
    entry.digest='wrong';a.equal(await deliver({call:s}),'held');entry.digest=offer.sha256;
    const price=s.recordings.find(r=>r.step==='RATES'),digest=price.digest;
    price.digest='wrong';a.equal(await deliver({call:s}),'held');price.digest=digest;
    const e=s.events.findLast(e=>e.kind==='evidence'&&e.step==='RATES');
    if(free){
      a.equal(e.played,false);
      const score=e.confidence;
      e.confidence=.75;a.equal(await deliver({call:s}),'held');e.confidence=score;
      e.conflict=true;a.equal(await deliver({call:s}),'held');e.conflict=false;
      const sms=s.events.findLast(e=>e.kind==='evidence'&&e.step==='OFFER');
      sms.played=false;a.equal(await deliver({call:s}),'held');sms.played=true;
    }else{
      e.played=false;a.equal(await deliver({call:s}),'held');e.played=true;
    }
    const note=s.submitted;
    s.submitted={...note};a.equal(await deliver({call:s}),'held');s.submitted=note;
  }else if(scenario==='unpriced'){
    s.events.unshift({kind:'order',step:'RATES'});
    a.equal(await deliver({call:s}),'held');
    s.events.shift();
  }else{
    const rates=s.events.find(e=>e.kind==='evidence'&&e.step==='RATES');
    rates.played=false;a.equal(await deliver({call:s}),'held');rates.played=true;
    const recorded=s.recordings.find(r=>r.id===rates.id),digest=recorded.digest;
    a.equal(digest,require('./firstryFanRates24.json').sha256);
    recorded.digest='other';a.equal(await deliver({call:s}),'held');recorded.digest=digest;
  }
  optOut=true;a.equal(await deliver({call:s}),'held');optOut=false;
  const answer=messages.at(-1),question=messages.at(-2);
  for(const [row,change] of [[answer,{originalTranscript:'No'}],[answer,{time:1}],
    [answer,{message:'Maybe'}],[answer,{message:'Yeah. Give me a minute.'}],[answer,{message:'Yes, actually no'}],[answer,{message:'Yes?'}],[question,{interrupted:true}],[question,{message:turns===dave?'May I send one test text message to this number?':'Can I send you two text messages?'}],
    [final,{id:'unrelated'}],[final,{endedReason:'customer-ended-call'}],[s,{done:'handset-ended'}]]){
    const backup={...row};Object.assign(row,change);
    a.equal(await deliver({call:s}),'held');delete row[Object.keys(change)[0]];Object.assign(row,backup);
  }
  messages.push({role:'user',message:'Stop.'});a.equal(await deliver({call:s}),'held');messages.pop();
  a.equal(posts.length,0);
  if(scenario==='dave'){
    // Simulate an opt-out or a replaced route between the two posts.
    for(const second of [undefined,{...route,To:'+19055550102'}]){
      let reads=0,submissions=0;
      const guarded=sender({sid,vapi:async()=>final,twilio:async(path,p)=>{
        submissions++;a.equal(p.To,number);a.doesNotMatch(p.Body,/Business copy/);
        return {from:p.From,to:p.To,account_sid:sid,sid:'SM'+'a'.repeat(32),status:'queued'};
      }},async()=>++reads===1?route:second);
      const attempt={call:s};
      a.equal(await guarded(attempt),'held');
      a.equal(await guarded(attempt),'duplicate');
      a.equal(submissions,1);
    }
  }
  a.deepEqual(await Promise.all([deliver(session),deliver(session)]),['queued','duplicate']);
  a.equal(posts.length,turns===dave?2:1);
  const [{Body,...destination}]=posts;
  a.deepEqual(destination,route);
  a.doesNotMatch(Body,/Sam Green|5550101|caller confirmation|team copy/i);
  a.match(Body,/Reply STOP to opt out\.$/);
  if(turns===dave){
    a.match(Body,/^DAVE'S ELECTRICAL\nThanks for calling, Avery!/);
    a.doesNotMatch(Body,/Avery Stone|Business copy/);
    const {Body:business,...second}=posts[1];
    a.deepEqual(second,route);
    a.match(business,/Business copy \(test\)\nCustomer: Avery Stone\nCallback: This number/);
    for(const text of [Body,business]){
      if(caller){
        a.match(text,/Job type: New installation/);
        a.doesNotMatch(text,/Not sure|Technician notes:|Preferred callback:|calling from/i);
      }else{
        a.match(text,free?/two ceiling fans/i:/The panel is buzzing and some outlets stopped working/);
        a.match(text,/Preferred callback: this afternoon/);
      }
      a.match(text,/Location: 42 King Street, Hamilton/);
      a.equal(text.includes('Preferred start date: next week'),revised);
      a.doesNotMatch(text,/pricing|quote|scheduling|5550101|To confirm/i);
    }
  }else if(scenario==='unresolved'){
    a.equal(Body,expectedSummary.replace('12 Maple Street','Unverified').replace(/Pricing: .*\n/,''));
  }else if(scenario==='unpriced'){
    a.equal(Body.match(/Unverified/g)?.length,5);
    a.doesNotMatch(Body,/Cedar|Grimsby|Pricing:|Tuesday|unsure/i);
  }else if(scenario==='resolved')a.equal(Body,expectedSummary.replace('12 Maple Street','310 Cedar Avenue'));
  else if(scenario==='incomplete')a.equal(Body,expectedSummary.replace('12 Maple Street','Unverified'));
  else if(scenario==='niagara')a.equal(Body,expectedSummary.replace('Grimsby','Beamsville')
    .replace('After six PM','Unverified').replace(/Pricing: .*\n/,''));
  else if(scenario==='conflictingTowns')a.equal(Body,expectedSummary.replace('Grimsby','Unverified').replace(/Pricing: .*\n/,''));
  else if(scenario==='outside')a.match(Body,/Location: 12 Maple Street, Welland/);
  else a.equal(Body,expectedSummary);
});
