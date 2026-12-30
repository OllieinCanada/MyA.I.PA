'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {contact}=require('./firstryManager23');
const {cases}=require('./firstryPhrases23');
const {norm}=require('./copyPolicy');
const {evidence,connect,playback}=require('./firstryQueue24');
const lab=require('./firstryLab24');
const host='https://test.onrender.com',number='+19055550123';
const valid={fresh:true,played:true};
const paid=['Repair my ceiling fan','Yes it is','Fort Erie'];
const details=['Yes I agree','Sam Green','12 Maple Street','Next Tuesday','After 6 in the evening'];
const recap=[...paid,...details],offer=[...recap,'Yes that is correct'];
function through(...lines){
  const c=create(number);
  for(const line of lines)assert.ok(c.next(c.current().id,line,valid),line);
  return c;
}
test('V2.4 only accepts a signed WebSocket matrix, never a phone, tool, model voice or extra call',async()=>{
  const config={host,number,backend24:true,firstryHybrid:true,clips:{test:require('node:crypto').createHash('sha256').update('test').digest('hex')}};
  for(const option of [{number:'+19055550200'},{handset:{}},{testTexts:true},{customer:{}}])
    assert.throws(()=>lab.create({...config,...option},host,()=>{}));
  let calls=0;
  const run=lab.create(config,host,async (path,method,request)=>{
    calls++;assert.equal(path,'call');assert.equal(method,'POST');
    assert.deepEqual(Object.keys(request),['transport','assistant']);
    assert.equal(request.transport.provider,'vapi.websocket');
    const a=request.assistant;
    assert.equal(a.firstMessage,'Thank you for calling First Try Electrical. This test call is recorded. How can I help you?');
    assert.equal(a.model.provider,'custom-llm');assert.equal(a.model.url,host+'/silent24');
    assert.equal(a.model.tools,undefined);assert.deepEqual(a.hooks,[]);
    assert.equal(a.transcriber.model,'nova-3');assert.equal(a.transcriber.keyterm.length,48);
    throw Error('stub');
  });
  assert.equal((await run({action:'preflight'})).limit,10);
  assert.equal(run.silent('invalid'),undefined);
  await run({action:'sample',name:'test',pcm:Buffer.from('test').toString('base64')});
  for(const scenario of lab.cases){
    await assert.rejects(run({action:'simulate',scenario}),/stub/);
    await assert.rejects(run({action:'simulate',scenario}),/scenario/);
  }
  await assert.rejects(run({action:'simulate',scenario:'another'}));
  assert.equal(calls,10);
});
test('1000 unique normalized V2.4 utterances with expected transitions',()=>{
  const phrases=cases(),seen=new Set();
  for(const {phrase,expected} of phrases){
    if(expected==='smsHold')assert.equal(through(...offer,phrase).snapshot().smsPreview,false,phrase);
    else if(expected==='priceHold')assert.equal(through(...paid,phrase).snapshot().paid,false,phrase);
    else if(expected==='danger')assert.equal(through(phrase).current().step,'DANGER');
    else if(expected==='help')assert.equal(through('I need my pool pump connected','Yes',phrase).current().step,'TOWN');
    else{
      const c=through(phrase,'Yes');
      if(['install','service','repair'].includes(expected)){
        assert.equal(c.current().step,'TOWN',phrase);
        assert.equal(c.next(c.current().id,'Fort Erie',valid).step,expected==='install'?'NAME':'RATES');
      }else assert.equal(c.current().step,'TASK',phrase);
    }
    seen.add(norm(phrase));
  }
  for(const device of ['pool pump','light fixture','outlet','circuit breaker','ceiling fan','thermostat','doorbell','attic fan','garage door opener','EV charger']){
    for(const [verb,decision] of [['repair','RATES'],['inspect','RATES'],['install','NAME'],['check','RATES'],['fix','RATES']]){
      for(const intro of ['Could you','Can someone','Please','I need a technician to','Would you please','Can your team','I want someone to','We need you to','Is it possible to','Would an electrician']){
        const phrase=intro+' '+verb+' my '+device+' in Fort Erie';
        seen.add(norm(phrase));
        assert.equal(through(phrase,'Yes it is').current().step,decision,phrase);
      }
    }
  }
  assert.equal(seen.size,1000);
});
test('5000 different event timings, duplicate requests and stale answers',()=>{
  for(let i=0;i<5000;i++){
    const events=[];
    for(const src of ['socket','server']){
      const edge=(role,status,ms)=>({src,role,kind:'speech',status,ms,at:ms});
      const start=1000+(i%101)-50,stop=start+500+Math.floor(i/101);
      const a=edge('user','started',start),b=edge('user','stopped',stop);
      const f={kind:'transcript',src,role:'user',words:'Yes',final:true,ms:stop+5,at:stop+5};
      events.push(edge('assistant','stopped',1000),a,...(i%2?[b,f]:[f,b]));
    }
    const result=evidence(events,[{text:'Ye'}],1);
    assert.equal(result.fresh,i%101>50);
    const c=create(number);c.next(1,'Repair my ceiling fan',valid);
    assert.equal(c.next(1,'Yes',valid),undefined);
    assert.equal(c.current().step,'CONTACT');
    assert.equal(evidence([...events,events.find(e=>e.kind==='transcript')],[],1).fresh,false);
  }
});
test('no protected decision from a partial, conflicting or interrupted prompt',()=>{
  for(const flags of [{},{fresh:false,played:true},{fresh:true,played:false},{...valid,conflict:true}]){
    for(const [lines,answer,field] of [[paid.slice(0,1),'Yes','callbackVerified'],[paid,'Yes','paid'],[recap,'Yes','recapped'],[offer,'Yes','smsPreview']]){
      const c=through(...lines);c.next(c.current().id,answer,flags);
      assert.equal(c.snapshot()[field],false);
    }
  }
  for(let i=0;i<=offer.length;i++){
    const c=through(...offer.slice(0,i));
    assert.equal(c.next(-1,'There are sparks in the socket',{}).step,'DANGER');
    assert.equal(c.snapshot().note,null);
  }
});
test('partial address is omitted, owner keeps the street, no approval inherited',()=>{
  const c=through(...paid,...details.slice(0,2),'Maple Street');
  assert.equal(c.current().field,'houseNumber');
  for(const x of ['I do not know',...details.slice(-2)])c.next(c.current().id,x,valid);
  assert.doesNotMatch(c.current().text,/Maple|undefined/i);
  assert.equal(c.next(c.current().id,'Yes',valid).step,'OFFER');
  const {note,smsPreview}=c.snapshot();
  assert.equal(note.details.streetName,'Maple Street');
  assert.deepEqual(note.followUp,[{field:'houseNumber',status:'Unverified'}]);assert.equal(smsPreview,false);
});
test('ten scenarios and explicit text consent only',()=>{
  for(const [lines,end] of [
    [['There are sparks'],'DANGER'],[offer.concat('Yes you may'),'PREVIEW_ONLY'],
    [offer.concat('No thank you'),'NO_TEXTS'],[offer.concat('Maybe','Maybe'),'NO_TEXTS'],
    [paid.concat('No thanks'),'RATES_DECLINED'],[paid.slice(0,1).concat('No'),'NO_CALLBACK'],
    [['I need an electrician','Yes','I do not know'],'TOWN'],
    [['I need my full pump hooked up','Yes','Yes','My pool pump stopped working','Fort Erie'],'RATES'],
    [paid.concat('I agree','There is smoke'),'DANGER'],
    [['Install a new pool pump','Yes','Fort Erie',...details.slice(1),'Yes','Yes'],'PREVIEW_ONLY']
  ]){
    const r=through(...lines).snapshot();
    assert.equal(r.step,end,JSON.stringify(lines));assert.equal(r.smsPreview,end==='PREVIEW_ONLY');assert.equal(r.sent,0);
  }
});
test('manager interrupts the greeting immediately on a partial hazard and never emits the old reply',()=>{
  const s={events:[],start:Date.now(),end:0,recordings:[]},out=[];
  const q=connect(s,number,{},m=>out.push(m));
  for(const src of ['server','socket'])q.accept({type:'transcript',role:'user',transcriptType:'partial',transcript:'sparks'},src);
  assert.equal(out.length,1);assert.equal(out[0].interruptAssistantEnabled,true);
  assert.doesNotMatch(out[0].content,/emergency|911|nine one one/i);assert.equal(q.snapshot().step,'DANGER');q.stop();
});
test('volunteered fields are skipped and a recap correction needs another confirmation',()=>{
  const c=through(...paid,'Yes','Sam Green, my address is 12 Maple Street and my work date is Tuesday');
  assert.equal(c.current().step,'CALLBACKTIME');
  for(const v of ['After 6 PM','No, my address is 16 Maple Street']){
    assert.equal(c.next(c.current().id,v,valid).step,'RECAP');
    assert.equal(c.snapshot().recapped,false);
  }
  assert.match(c.current().text,/16 Maple Street/);
  assert.equal(c.next(c.current().id,'Yes',valid).step,'OFFER');
  assert.equal(c.snapshot().smsPreview,false);
});
test('live transport ignores forged webhooks and model responses have zero speech',async t=>{
  const id='synthetic-session';
  const config={host,number,backend24:true,firstryHybrid:true,clips:{one:require('node:crypto').createHash('sha256').update('clip').digest('hex')}};
  let key;
  const run=lab.create(config,host,async(path,method,{assistant})=>{
    key=assistant.server.headers['x-private-call'];
    assert.equal(key,assistant.model.headers['x-lab-session']);
    return {id,type:'vapi.websocketCall',transport:{provider:'vapi.websocket',websocketCallUrl:'wss://fake.vapi.ai/sim'}};
  });
  const original=global.WebSocket;
  let ws;
  global.WebSocket=class {constructor(){ws=this;this.readyState=1;this.output=[];}send(x){this.output.push(JSON.parse(x));} close(){this.readyState=3;}};
  t.after(()=>{run.close();global.WebSocket=original;});
  await run({action:'sample',name:'one',pcm:Buffer.from('clip').toString('base64')});
  await run({action:'simulate',scenario:'danger'});
  assert.ok(run.silent(key).endsWith('data: [DONE]\n\n'));
  assert.doesNotMatch(run.silent(key),/"content":"[^"]|tool_calls/);
  const message={type:'transcript',transcriptType:'partial',transcript:'sparks',role:'user',call:{id,type:'vapi.websocketCall'}};
  assert.throws(()=>run.live({message},'other'));
  assert.throws(()=>run.live({message:{...message,type:'tool-calls'}},key));
  assert.equal(ws.output.length,0);
  run.live({message},key);ws.onmessage({data:JSON.stringify(message)});
  assert.equal(ws.output.length,1);assert.equal(ws.output[0].type,'say');assert.equal(ws.output[0].endCallAfterSpoken,true);
  run.close();assert.equal(run.silent(key),undefined);
});
test('the real ten-case driver matches the planned outcomes using spoken numbers',()=>{
  const {expected,response,clip}=require('./firstryCaller24');
  for(const scenario of lab.cases){
    const c=create(number),history=[];
    for(let i=0;!c.current().end&&i<23;i++){
      const {id,step,text}=c.current(),reply=response(scenario,step,text,history);
      assert.notEqual(step,'SAFETY');
      assert.doesNotMatch(text,/emergency|9[ -]?1[ -]?1|nine[ ,]+one[ ,]+one/i);
      assert.ok(clip[reply],step);
      history.push(reply);c.next(id,clip[reply],valid);
    }
    assert.equal(c.current().step,expected[scenario],scenario);
    assert.doesNotMatch(c.current().text,/emergency|9[ -]?1[ -]?1|nine[ ,]+one[ ,]+one/i);
    if(scenario==='clarify')assert.equal(c.snapshot().note.followUp[0].field,'houseNumber');
  }
});
test('original greeting and job acknowledgement go straight to the callback question',()=>{
  const c=create(number);
  assert.equal(c.current().text,'Thank you for calling First Try Electrical. This test call is recorded. How can I help you?');
  const p=c.next(1,paid[0],valid);
  assert.equal(p.step,'CONTACT');
  assert.equal(p.text,'Got it, you need help with your ceiling fan. Is the number you called from the best number for a callback?');
  assert.equal(c.next(p.id,'Yes',valid).step,'TOWN');
  const r=c.snapshot();
  assert.equal(r.safetyStatus,'unverified');
  assert.equal(r.callbackVerified,true);
  assert.equal(r.paid,false);
  assert.equal(r.smsPreview,false);
});
test('an interrupted or incomplete callback question never verifies the number',()=>{
  const p=through(paid[0]).current();
  const played=(text,interrupt=false)=>{
    const events=['socket','server'].flatMap(src=>[
      {src,role:'assistant',kind:'speech',status:'started',ms:100},
      {src,role:'assistant',kind:'transcript',words:text,final:true,ms:200},
      {src,role:'assistant',kind:'speech',status:'stopped',ms:500}
    ]);
    if(interrupt)events.push({kind:'interrupt'});
    return playback({voiced:490,telemetry:{}},p,events);
  };
  assert.ok(played(p.text));
  assert.ok(played(p.text.replace('callback','call back')));
  assert.equal(played(p.text,true),false);
  assert.equal(played(p.text.replace('best number','wrong number')),false);
  assert.equal(played(p.text.replace(contact,'')),false);
  const c=through(paid[0]);
  assert.equal(c.next(2,'Yes',{fresh:true}).text,'Is the number you called from the best number for a callback?');
  assert.equal(c.next(3,'Yes',{fresh:true}).step,'NO_CALLBACK');
  assert.equal(c.snapshot().callbackVerified,false);
});
test('a request to repeat an incomplete recap can never confirm it',()=>{
  const c=through(...recap);
  const original=c.current();
  const r=c.next(original.id,'Please repeat that.',{conflict:true,played:false,fresh:false});
  assert.equal(r.step,'RECAP');assert.equal(r.text,original.text);
  assert.equal(c.next(original.id,'Yes',valid),undefined);
  assert.equal(c.snapshot().recapped,false);
  assert.equal(c.next(r.id,'Yes',valid).step,'OFFER');
});
test('a standalone job description can recover a clipped ordinary prompt, never a bare yes',()=>{
  for(const [reply,outcome] of [['I need a new pool pump installation.','TOWN'],['Yes','TOWN'],['Install a light fixture','TOWN']]){
    const c=through('I need my swimming pool pump connected','Yes it is');
    assert.equal(c.next(c.current().id,reply,{fresh:true,played:false}).step,outcome);
    assert.equal(c.next(c.current().id,'Fort Erie',valid).recorded===true,reply.startsWith('I need'));
    assert.equal(c.snapshot().paid,false);
  }
});
test('a spoken request in question form is an ordinary job, never a protected approval',()=>{
  const events=['server','socket'].flatMap(src=>[
    {src,kind:'speech',status:'stopped',role:'assistant',ms:20,at:20},
    {src,kind:'speech',status:'started',role:'user',ms:330,at:330},
    {src,kind:'speech',status:'stopped',role:'user',ms:800,at:800},
    {src,kind:'transcript',role:'user',ms:820,at:820,words:'Could you inspect my electrical panel, please?',final:true}
  ]);
  const e=evidence(events,[{text:'Could'}],1);
  assert.equal(e.fresh,false);assert.equal(e.ordinary,true);
  const c=create(number);
  c.next(1,e.answer,e);
  assert.equal(c.next(2,'Yes',{...e,played:true}).step,'CONTACT');
  assert.equal(c.next(3,'Yes it is',valid).step,'TOWN');
  assert.equal(evidence(events,[{text:'No, actually'}],1).ordinary,false);
});
test('only the callback question repeats after an unclear response',()=>{
  const c=through(paid[0],'Please repeat that');
  assert.equal(c.current().text,'May the electrician call you back on this number?');
  assert.equal(c.next(2,'Yes',valid),undefined);
  assert.equal(c.next(3,'Yes',valid).step,'TOWN');
  assert.equal(c.snapshot().safetyStatus,'unverified');
  assert.equal(c.next(2,'No danger but there are sparks',{}).step,'DANGER');
  assert.equal(c.snapshot().safetyStatus,'hazard');
});
test('retry requires an independent answer and cannot override a refusal on either channel',()=>{
  for(const [lines,reply,field,failure,refused] of [
    [paid,'Yes I agree','paid','HOLD','RATES_DECLINED'],
    [recap,'Yes','recapped','HOLD','HOLD'],
    [offer,'Yes you may','smsPreview','NO_TEXTS','NO_TEXTS']
  ]){
    for(const bad of [{...valid,conflict:true},{fresh:true,played:false},{fresh:false,played:true}]){
      const c=through(...lines),p=c.current(),q=c.next(p.id,reply,bad);
      assert.equal(q.step,p.step);
      assert.equal(c.snapshot()[field],false);
      assert.equal(c.next(p.id,reply,valid),undefined);
      c.next(q.id,reply,valid);
      assert.equal(c.snapshot()[field],true);
      const failed=through(...lines);
      for(let i=0;i<2;i++)failed.next(failed.current().id,reply,bad);
      assert.equal(failed.current().step,failure);
      assert.equal(failed.snapshot()[field],false);
      const n=through(...lines);
      const e=evidence([{kind:'transcript',role:'user',src:'socket',words:'No thanks',final:true},
        {kind:'transcript',role:'user',src:'server',words:reply,final:true}],[],0);
      assert.equal(n.next(n.current().id,reply,e).step,refused);
      assert.equal(n.snapshot()[field],false);
    }
  }
  assert.equal(through(...offer,'Maybe','Please repeat that').current().step,'NO_TEXTS');
  assert.equal(through(...offer,'Please repeat that','Maybe').current().step,'NO_TEXTS');
  const n=through(...paid,'No');assert.equal(n.next(n.current().id,'Yes',valid),undefined);assert.equal(n.snapshot().paid,false);
});
test('timeout starts a clean window and late speech cannot approve contact or hide a hazard',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const s={events:[],start:1000,end:0,recordings:[],telemetry:{}},out=[];
  const q=connect(s,number,{issue:({result})=>({step:result,digest:'test'})},m=>out.push(m));
  const stopped=()=>q.server({role:'assistant',type:'speech-update',status:'stopped'});
  const say=(transcript,timestamp)=>q.server({role:'user',type:'transcript',transcriptType:'final',transcript,timestamp});
  say(paid[0],1000);t.mock.timers.tick(1200);
  assert.equal(q.snapshot().step,'CONTACT');
  stopped();t.mock.timers.tick(9000);
  assert.equal(s.recordings.length,0);
  assert.equal(out.length,2);
  assert.equal(out[1].content,contact);
  stopped();say('Yes',2000);t.mock.timers.tick(1000);
  assert.equal(q.snapshot().step,'CONTACT');
  assert.equal(s.events.at(-1).kind,'stale-input');
  t.mock.timers.tick(8000);
  assert.equal(q.snapshot().step,'NO_CALLBACK');
  assert.equal(q.snapshot().callbackVerified,false);
  say('Sparks',2000);assert.equal(q.snapshot().step,'DANGER');
  t.mock.timers.tick(15000);assert.equal(out.length,4);q.stop();
});
test('a hazard reported on one channel beats a disputed negative on the other',()=>{
  const s={events:[],start:Date.now(),end:0,recordings:[],telemetry:{}};
  const q=connect(s,number,{},()=>{});
  q.server({role:'user',type:'transcript',transcriptType:'partial',transcript:'No danger',originalTranscript:'There are sparks'});
  assert.equal(q.snapshot().safetyStatus,'hazard');
  q.stop();
  for(const answer of ['I am in danger','It is not safe','There is a hazard','No danger but there is smoke']){
    const c=through(paid[0]);
    assert.equal(c.next(2,answer,{conflict:true}).step,'DANGER');
  }
});
test('hazard speech during the callback question preempts the callback and any pending retry',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const s={events:[],start:1000,end:0,recordings:[],telemetry:{}},out=[];
  const q=connect(s,number,{},m=>out.push(m));
  q.server({role:'user',type:'transcript',transcriptType:'final',transcript:paid[0],timestamp:1000});
  t.mock.timers.tick(1200);
  assert.ok(out[0].content.endsWith(contact));
  q.accept({role:'user',type:'transcript',transcriptType:'partial',transcript:'The outlet is sparking'},'socket');
  t.mock.timers.tick(10000);
  assert.equal(out.length,2);
  assert.equal(out[1].interruptAssistantEnabled,true);
  assert.equal(q.snapshot().step,'DANGER');
  assert.equal(q.snapshot().note,null);
  q.stop();
});
test('an independent job restatement survives an evolving interim only for a matching device',()=>{
  const events=words=>['server','socket'].flatMap(src=>[
    {src,kind:'speech',status:'stopped',role:'assistant',ms:20,at:20},
    {src,kind:'speech',status:'started',role:'user',ms:330,at:330},
    {src,kind:'speech',status:'stopped',role:'user',ms:800,at:800},
    {src,kind:'transcript',role:'user',ms:820,at:820,words,final:true}
  ]);
  for(const [line,expected] of [['My pool pump stopped working.','RATES'],['I need a new pool pump installation.','NAME']]){
    for(const played of [false,true]){
      const c=through('I need my swimming pool pump connected','Yes it is');
      const e=evidence(events(line),[{text:'Pool'}],1);
      assert.ok(e.ordinary&&e.conflict&&!e.fresh);
      assert.equal(c.next(c.current().id,line,{...e,played}).step,'TOWN');
      assert.equal(c.next(c.current().id,'Fort Erie',valid).step,expected);
      assert.equal(c.snapshot().paid,false);
      assert.equal(c.snapshot().smsPreview,false);
    }
  }
  for(const [line,partial] of [['Yes','Yeah'],['Install my pool pump','No'],['Install my pool pump','Actually'],
    ['Install my pool pump?','Pool'],['Install a fan','Fan'],['Install my pool pump','Never']]){
    const c=through('I need my swimming pool pump connected','Yes it is');
    const e=evidence(events(line),[{text:partial}],1);
    assert.equal(c.next(c.current().id,line,{...e,played:false}).step,'TOWN',line);
  }
  for(const [lines,field] of [[paid.slice(0,1),'callbackVerified'],[paid,'paid'],[recap,'recapped'],[offer,'smsPreview']]){
    const c=through(...lines),line='Yes';
    const e=evidence(events(line),[{text:'Uh'}],1);
    assert.equal(e.ordinary,true);
    c.next(c.current().id,line,{...e,played:true});
    assert.equal(c.snapshot()[field],false);
  }
});

test('acknowledge the job once without changing the callback question',()=>{
  for(const [words,intro] of [
    ['My pool pump stopped working.', 'Got it, your pool pump stopped working.'],
    ['I need a ceiling fan installed.', "Got it, you'd like the ceiling fan installed."],
    ['Could you inspect my electrical panel?', "Got it, you'd like the electrical panel checked."],
    ['My name is Jamie, please repair my doorbell at 5 Pine Road.', 'Got it, you need help with your doorbell.']
  ]){
    const c=create(number);
    const p=c.next(1,words,{...valid,ordinary:true,conflict:words.endsWith('?')});
    assert.equal(p.text,intro+' Is the number you called from the best number for a callback?');
    assert.equal(c.next(p.id,'Yes',valid).step,'TOWN');
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.snapshot().smsPreview,false);
  }
});
test('unclear or unsupported requests never get a guessed acknowledgement',()=>{
  for(const words of ['I need an electrician','Repair the fan or outlet','My full pump needs to be hooked up',
    'I might install a light or repair it','Install an electrical widget','Do not install my fan']){
    assert.equal(through(words).current().text,contact,words);
  }
  for(const flags of [{fresh:false},{...valid,conflict:true}]){
    const c=create(number);
    assert.equal(c.next(1,'My pool pump stopped working',flags).text,contact);
  }
  const c=through('My pool pump stopped working and there are sparks');
  assert.equal(c.current().step,'DANGER');
  assert.doesNotMatch(c.current().text,/Got it|callback/);
});

test('clipped greeting and 94% Hello stay in the opening until a job arrives',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const s={events:[],start:1000,end:0,recordings:[],telemetry:{}},out=[];
  const q=connect(s,number,{},m=>out.push(m));
  t.after(q.stop);
  const tick=n=>t.mock.timers.tick(n);
  const say=transcript=>q.server({role:'user',type:'transcript',transcriptType:'final',
    transcript,timestamp:Date.now(),confidence:0.9370117,confidenceSource:'provider'});
  assert.equal(lab.plan(host,'test').assistant.firstMessageInterruptionsEnabled,false);
  tick(2015);
  q.server({role:'assistant',type:'transcript',transcriptType:'final',transcript:'Thank you for calling'});
  q.server({role:'assistant',type:'speech-update',status:'stopped'});
  tick(4500);
  assert.equal(out.length,1);
  assert.match(out[0].content,/recorded.*electrical work/);
  tick(11290-6515);
  say('Hello?');tick(1200);
  assert.equal(q.snapshot().step,'OPEN');
  assert.equal(q.snapshot().callbackVerified,false);
  assert.equal(out.length,2);
  assert.match(out[1].content,/here.*electrical work/);
  assert.ok(out.every(m=>!m.content.includes(contact)));
  say('I need my ceiling fan repaired.');tick(1200);
  assert.equal(q.snapshot().step,'CONTACT');
  assert.match(out[2].content,/ceiling fan/);
  assert.ok(out[2].content.endsWith(contact));
});
test('opening recovery is bounded, preserves the full request and never grants consent',()=>{
  for(const line of ['','Hello?','Hi there','Hello, can you hear me?','Are you there?','Please repeat']){
    const c=through(line,line);
    assert.equal(c.current().step,'NO_REQUEST');
    assert.equal(c.snapshot().callbackVerified,false);
    assert.equal(c.snapshot().smsPreview,false);
    assert.equal(c.snapshot().paid,false);
    assert.equal(c.snapshot().note,null);
  }
  assert.equal(through('Hello, repair my ceiling fan','Yes').current().step,'TOWN');
  assert.equal(through('Hello?', 'There are sparks').current().step,'DANGER');
  assert.equal(through('Hello?', 'Stop').current().step,'CANCELLED');
});
