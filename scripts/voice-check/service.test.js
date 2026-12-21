'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {makeServer,operator}=require('./service');
const pins=require('./pins.json');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const id=()=>crypto.randomUUID();

test('no unsigned, replayed or restarted action can initiate calls',async t=>{
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  let ops=[];
  const s=makeServer({publicKey,until:Date.now()+5000,config:hash('{}')},()=>async p=>{ops.push(p.action);return {ok:true};});
  s.listen(0,'127.0.0.1');
  await new Promise(r=>s.once('listening',r));t.after(()=>s.close());
  const host='http://127.0.0.1:'+s.address().port;
  const {boot}=await (await fetch(host+'/health')).json();
  function send(p,signed=true){
    const body=JSON.stringify(p);
    return fetch(host+'/control',{method:'POST',body,headers:{'x-signature':signed?crypto.sign(null,Buffer.from(body),privateKey).toString('base64'):''}});
  }
  const p={action:'preflight',boot,at:Date.now(),nonce:id(),config:{}};
  assert.equal((await send(p,false)).status,409);
  assert.equal((await send({...p,boot:id()})).status,409);
  assert.equal((await send({...p,nonce:id(),config:{x:1}})).status,409);
  assert.equal((await send(p)).status,200);
  assert.equal((await send(p)).status,409);
  assert.equal((await send({...p,action:'close',nonce:id()})).status,200);
  assert.equal((await send({...p,action:'dial',nonce:id()})).status,404);
  assert.deepEqual(ops,['preflight']);
  assert(!pins.publicKey.includes('PRIVATE'));
});
function mock(early=false,setupOnly=false,useDirectory=false,permission='May I send both texts?',spoken=permission,fastClose=false,live=false){
  const sid='AC'+'0'.repeat(32);
  const c={assistant:id(),prior:id(),phone:id(),toolIds:[id(),id()],to:'+12025550101',from:'+12025550102',
    name:'private',prompt:hash('prompt'),first:'hello',tools:[hash('a'),hash('b')],check:'check',stage:'stage',
    setupOnly,fastClose,speech:{provider:'deepgram',model:'nova-3',keyterm:['fitting']},
    stop:{acknowledgementPhrases:['okay'],interruptionPhrases:['no','stop']},
    start:{waitSeconds:0.25,customEndpointingRules:[{type:'assistant',regex:'send both',timeoutSeconds:0.55}]},
    hooks:['assistant.speech.interrupted','customer.speech.timeout'].map((on,i)=>({on,
      ...(i?{options:{timeoutSeconds:5,triggerMaxCount:1}}:{}),
      do:[{type:'message.add',message:{role:'system',content:'Observe speech'},triggerResponseEnabled:!!i}]})),
    qaLabel:'TEST',permission,assistantEnd:'Goodbye'};
  let compressed;
  if(useDirectory){
    const book={cities:['Testville'],active:1,index:{Testville:{'Test Street':'1'}}};
    const zip=require('node:zlib').gzipSync(JSON.stringify(book));
    compressed=zip.toString('base64');
    c.directory=hash(zip);
    c.profile={business:{name:'Test'},aiAssistant:{serviceArea:'Testville'}};
    c.speech.keyterm=require('./speechProfile').vocabulary(c.profile,book);
  }
  const prompt=live?'Neither tool sends messages. Final consent is checked after hang-up. '+permission+
    ' PRIVATE TOOL CLOSING: Hang up now.':'prompt';
  if(live)Object.assign(c,{inCallSms:true,name:'Monday Electrical private outbound QA',qaLabel:'Monday Electrical TEST',
    prompt:hash(prompt),testBusiness:78});
  const a={id:c.assistant,name:c.name,firstMessage:c.first,transcriber:{provider:'deepgram',model:'nova-3'},model:{provider:'openai',model:'gpt-4o',
    messages:[{content:prompt}],toolIds:c.toolIds}};
  const updates=[];
  if(live)Object.assign(a,{backgroundSound:'off',maxDurationSeconds:300,hooks:c.hooks,transcriber:c.speech,
    serverMessages:[],server:{url:'https://example.onrender.com/events'},endCallPhrases:['Goodbye'],
    startSpeakingPlan:c.start,stopSpeakingPlan:c.stop});
  const line={id:c.phone,number:c.from,status:'active',provider:'twilio'};
  const stageTool={type:'function',id:c.toolIds[1],server:{url:'https://example.onrender.com/intake'},
    function:{name:c.stage,parameters:{properties:{workDetailsConfirmed:{type:'boolean'}}}},
    messages:[{type:'request-start',content:'',blocking:false},{type:'request-complete',role:'assistant',content:'Thank you for calling. Goodbye.',endCallAfterSpokenEnabled:true}]};
  let stops=false,called=0,sent=0,call;
  const vapi=async(path,method='GET',body)=>{
    if(method==='PATCH'){assert(!live);assert.equal(path,'assistant/'+c.assistant);Object.assign(a,structuredClone(body));return a;}
    if(path==='call/'+c.prior)return {id:c.prior,type:'outboundPhoneCall',status:'ended',customer:{number:c.to}};
    if(path==='phone-number/'+c.phone)return line;
    if(path==='assistant/'+c.assistant)return a;
    if(path.startsWith('tool/')){
      const i=c.toolIds.indexOf(path.slice(5));
      if(fastClose&&i===1)return stageTool;
      if(useDirectory&&i===0)return {type:'function',id:c.toolIds[0],server:{url:'https://example.onrender.com/intake'},
        function:{name:c.check,parameters:{properties:{nameUncertain:{type:'boolean'}}}}};
      return {type:'code',id:c.toolIds[i],function:{name:i?'stage':'check'},code:i?'b':'a'};
    }
    if(path==='call'){
      called++;assert.equal(method,'POST');assert.deepEqual(body.customer,{number:c.to});
      if(live)updates.push(body.assistantOverrides);
      else assert.deepEqual(body.assistantOverrides.serverMessages,[]);
      const time=Date.now();
      call={id:id(),assistantId:c.assistant,phoneNumberId:c.phone,type:'outboundPhoneCall',customer:body.customer,
        status:'ended',endedReason:'customer-ended-call',startedAt:new Date(time-2000).toISOString(),
        endedAt:new Date(time).toISOString(),artifact:{messages:[
          {role:'bot',message:spoken,endTime:time-1000},
          {role:'user',message:'Yes',time:time-800,endTime:time-200},
          {role:'tool_calls',time:early?time-236:time,toolCalls:[{id:'staged',function:{name:'stage',arguments:'{}'}}]},
          {role:'tool_call_result',toolCallId:'staged',time:time+1,result:'ok'}]}};
      if(live){
        call.status='in-progress';delete call.endedAt;delete call.endedReason;
        call.artifact.messages.pop();
        call.artifact.messages.at(-1).toolCalls[0].function.arguments=JSON.stringify({
          requestType:'repair',workDetailsConfirmed:true,pricingDiscussed:true,safetyConcern:'none'});
      }
      return {id:call.id};
    }
    if(path==='call/'+call?.id)return call;
    throw Error();
  };
  const twilio=async(path,args,send)=>{
    const row={account_sid:sid,from:c.from,to:c.to};
    if(path==='IncomingPhoneNumbers')return {incoming_phone_numbers:[{account_sid:sid,phone_number:c.from,capabilities:{sms:true,voice:true}}]};
    if(!send && path==='Messages')return {messages:stops?[{account_sid:sid,to:c.from,from:c.to,direction:'inbound',body:'STOP'}]:[]};
    if(send){sent++;assert.equal(args.To,c.to);assert.equal(args.From,c.from);
      return {...row,sid:'SM'+String(sent).repeat(32),status:'queued'};}
    return {...row,sid:path.split('/')[1],status:'delivered'};
  };
  const run=operator(c,'https://example.onrender.com',{sid,vapi,twilio},compressed);
  const post=(action,args={})=>run({action,appEnabled:true,checkedAt:Date.now(),...args});
  return {post,stageTool,intake:run.intake,live:run.live,updates,call:()=>call,counts:()=>[called,sent],stop:()=>stops=true,line,a};
}
test('one outbound call, exact transcript, one send per leg, separate receipts',async()=>{
  const m=mock();
  await assert.rejects(m.post('dial'));
  await m.post('preflight');
  await m.post('dial');
  await assert.rejects(m.post('dial'));
  const {call}=await m.post('poll');
  const first={leg:0,body:'TEST - team copy\nReply STOP to opt out.',expires:Date.now()+5000,proof:hash(JSON.stringify(call))};
  await assert.rejects(m.post('send',{...first,proof:'bad'}));
  await assert.rejects(m.post('send',{...first,appEnabled:false}));
  await m.post('send',first);await assert.rejects(m.post('send',first));
  await m.post('send',{...first,leg:1,body:'TEST - caller confirmation\nReply STOP to opt out.'});
  assert.deepEqual(m.counts(),[1,2]);
  assert.deepEqual((await m.post('receipts')).map(x=>x.status),['delivered','delivered']);
});
test('STOP, line reassignment and event leakage block dial',async()=>{
  for(const change of [m=>m.stop(),m=>m.line.assistantId=id(),m=>m.a.serverMessages=['end-of-call-report']]){
    const m=mock();await m.post('preflight');change(m);
    await assert.rejects(m.post('dial'));assert.deepEqual(m.counts(),[0,0]);
  }
});
test('recording review rejects all actions and never authenticates to the redirect target',async()=>{
  const c={review:id(),phone:id(),assistant:id(),to:'+12025550101'};
  const run=require('./recording').reviewOnly(c,async()=>({id:c.review,phoneNumberId:c.phone,assistantId:c.assistant,
    type:'outboundPhoneCall',status:'ended',customer:{number:c.to}}),async (url,options)=>{
    if(typeof url==='string')return new Response(null,{status:302,headers:{location:'https://test.r2.cloudflarestorage.com/clip'}});
    assert.equal(options.headers,undefined);
    return new Response('RIFF'+'0'.repeat(1000));
  });
  for(const action of ['dial','send','poll','receipts'])await assert.rejects(run({action}));
  assert.ok((await run({action:'preflight'})).audio.length>1000);
});
test('quiet mode changes only the private assistant sound and verifies the result',async()=>{
  const host='https://example.onrender.com';
  const c={assistant:id(),name:'private',first:'hello',toolIds:[id(),id()]};
  const a={id:c.assistant,name:c.name,firstMessage:c.first,server:{url:host+'/events'},serverMessages:[],
    model:{provider:'openai',model:'gpt-4o',toolIds:c.toolIds}};
  let changes=0;
  const run=require('./recording').reviewOnly(c,async(path,method,body)=>{
    assert.equal(path,'assistant/'+c.assistant);
    if(method==='PATCH'){
      changes++;
      assert.deepEqual(body,{backgroundSound:'off'});
      Object.assign(a,body);
    }
    return a;
  },undefined,host);
  assert.equal((await run({action:'quiet'})).backgroundSound,'off');
  a.server.url='https://example.invalid/other';
  await assert.rejects(run({action:'quiet'}));
  assert.equal(changes,1);
});

test('silent staging skew requires a completed turn and a later tool result',async()=>{
  const m=mock(true);
  await assert.rejects(m.post('recording'));
  await m.post('preflight');
  await m.post('dial');
  const {call}=await m.post('poll');
  await m.post('send',{leg:0,body:'TEST - team copy\nReply STOP to opt out.',expires:Date.now()+5000,proof:hash(JSON.stringify(call))});
  assert.deepEqual(m.counts(),[1,1]);
});

for(const [key,change] of Object.entries({
  'missing end trigger':a=>a.endCallPhrases=[],
  'different end trigger':a=>a.endCallPhrases=['Thank you for calling. Goodbye.'],
  'duplicate farewell message':a=>a.endCallMessage='Goodbye.',
  'missing recovery hook':a=>a.hooks.pop(),
  'extra action':a=>a.hooks[0].do.push({type:'tool.call'}),
  'speech detection drift':a=>a.stopSpeakingPlan.interruptionPhrases.pop(),
  'changed endpointing':a=>a.startSpeakingPlan.customEndpointingRules[0].timeoutSeconds=2,
  'repeating idle prompt':a=>a.hooks[1].options.triggerMaxCount=3
}))test('dial refused after '+key,async()=>{
  const m=mock();
  await m.post('preflight');
  change(m.a);
  await assert.rejects(m.post('dial'));
  assert.deepEqual(m.counts(),[0,0]);
});

test('a settings-only operation cannot call or send',async()=>{
  const m=mock(false,true);
  await m.post('preflight');
  await assert.rejects(m.post('dial'));
  await assert.rejects(m.post('send'));
  assert.deepEqual(m.counts(),[0,0]);
});
test('unverified speech changes stop dialing',async()=>{
  const m=mock();
  await m.post('preflight');
  delete m.a.transcriber.keyterm;
  await assert.rejects(m.post('dial'));
  assert.deepEqual(m.counts(),[0,0]);
});

test('setup loads the signed directory without a dial or production tool',async()=>{
  const m=mock(false,true,true);
  await m.post('preflight');
  assert.deepEqual(await m.post('directory-check'),{cities:1,points:1,terms:2});
  assert.throws(()=>m.intake({}));
  await assert.rejects(m.post('dial'));
  assert.deepEqual(m.counts(),[0,0]);
});
test('one private call checks spelling without changing consent or sending',async()=>{
  const m=mock(false,false,true);
  await m.post('preflight');
  const {callId}=await m.post('dial');
  const args={city:'Testville',streetAddress:'1 Test St',name:'Alex',safetyConcern:'none',
    requestType:'repair',jobDetails:'Fan repair',pricingDiscussed:true,bestCallbackTime:'6 PM',preferredStartDate:'Next week'};
  const message={type:'tool-calls',call:{id:callId,type:'outboundPhoneCall',phoneNumberId:m.line.id,assistantId:m.a.id},
    toolCallList:[{id:'lookup',function:{name:'check',arguments:args}}]};
  const result=JSON.parse(m.intake({message}).results[0].result);
  assert.equal(result.verified.streetAddress,'1 Test Street');
  assert.equal(result.actionAttempted,false);
  assert.deepEqual(m.counts(),[1,0]);
});
test('only a full two-copy offer survives a missing plural after the digit 2',async()=>{
  const permission='May I send the team summary and your confirmation as two texts to this number?';
  for(const words of ['2 text','2 texts','two texts','a text','1 text','2','3 texts','2 texts or more']){
    const m=mock(false,false,false,permission,permission.replace('two texts',words));
    await m.post('preflight');await m.post('dial');
    const {call}=await m.post('poll');
    const send=()=>m.post('send',{leg:0,body:'TEST - team copy\nReply STOP to opt out.',expires:Date.now()+5000,proof:hash(JSON.stringify(call))});
    if(['2 text','2 texts','two texts'].includes(words))assert.equal((await send()).accepted,true);
    else {await assert.rejects(send);assert.deepEqual(m.counts(),[1,0]);}
  }
});
test('direct closing needs one private synchronous tool with an exact message and hangup enabled',async()=>{
  for(const change of [t=>t.async=true,t=>t.messages.pop(),t=>t.messages[1].role='system',
    t=>t.messages[1].endCallAfterSpokenEnabled=false,t=>t.messages[1].content='Sent!',t=>t.server.url+='2']){
    const m=mock(false,false,true,undefined,undefined,true);
    await m.post('preflight');change(m.stageTool);await assert.rejects(m.post('dial'));
    assert.deepEqual(m.counts(),[0,0]);
  }
});

async function activeCall(){
  const m=mock(false,false,true,'May I send two texts?',undefined,true,true);
  await m.post('preflight');
  await m.post('dial');
  const call=m.call(),plan=m.updates[0],key=plan.server.headers['x-private-call'];
  const event={message:{timestamp:Date.now(),type:'tool-calls',call,artifact:call.artifact,
    toolCallList:call.artifact.messages.at(-1).toolCalls}};
  const attempt=(leg,call)=>({leg,expires:Date.now()+6000,proof:hash(JSON.stringify(call)),
    body:'Monday Electrical TEST - '+(leg?'caller confirmation':'team copy')+'\nReply STOP to opt out.'});
  return {...m,plan,key,event,attempt};
}
test('same-name replacement speaks a receipt, leaves room for a reply, and keeps saved configuration intact',async()=>{
  const m=await activeCall();
  const {plan,key,event,attempt}=m;
  assert.deepEqual(m.counts(),[1,0]);
  assert.equal(plan.model.tools[0].function.name,'stage');
  assert.equal(plan.model.tools[0].server.url,'https://example.onrender.com/private-live');
  assert(plan.model.tools[0].messages.every(x=>!x.endCallAfterSpokenEnabled));
  assert(plan.serverMessages.includes('speech-update'));
  assert(plan.serverMessages.includes('transcript'));
  assert.deepEqual(plan.endCallPhrases,[]);
  assert.equal(plan.model.tools[1].type,'endCall');
  assert.deepEqual(plan.model.tools[1].messages,[{type:'request-start',content:'Thank you.',blocking:true}]);
  assert(!('endCallFunctionEnabled' in plan));
  assert.equal(plan.hooks[1].options.timeoutSeconds,5);
  assert.match(plan.hooks[1].do[0].message.content,/invoke endCall now/);
  assert.match(plan.model.messages[0].content,/You too.*invoke endCall once/);
  assert.doesNotMatch(plan.model.messages[0].content,/Hang up now|after hang-up/);
  assert(m.stageTool.messages[1].endCallAfterSpokenEnabled);
  assert.match(m.a.model.messages[0].content,/Hang up now/);
  m.intake(event);
  assert.equal((await m.post('poll')).call,undefined);
  for(const wrong of [undefined,'','a'.repeat(64)])assert.throws(()=>m.live(event,wrong));
  const other=structuredClone(event);other.message.call.id=id();assert.throws(()=>m.live(other,key));
  const response=m.live(event,key);
  assert.throws(()=>m.live(event,key));
  const {call}=await m.post('poll');
  assert.equal(call.status,'in-progress');
  assert(!JSON.stringify(call).includes(key));
  const first=attempt(0,call);
  await assert.rejects(m.post('send',{...first,proof:'wrong'}));
  await assert.rejects(m.post('send',{...first,checkedAt:Date.now()-26000}));
  assert.deepEqual(m.counts(),[1,0]);
  await m.post('send',first);
  await assert.rejects(m.post('send',first));
  await m.post('send',attempt(1,call));
  const {results:[r]}=await response;
  assert.equal(r.message.content,"I've sent both texts. Thank you for calling Monday Electrical. Have a great day!");
  assert.equal(r.message.endCallAfterSpokenEnabled,false);
  assert.equal(r.toolCallId,'staged');
  const observed=await m.post('receipts');
  assert(observed.every(x=>x.acceptedAt>0 && x.deliveredBy>=x.acceptedAt));
  await m.post('poll');
  assert.deepEqual(await m.post('receipts'),observed);
  assert.throws(()=>m.live(event,key));
  m.call().status='ended';assert.equal((await m.post('poll')).call,undefined);
  assert.deepEqual(m.counts(),[1,2]);
});

for(const reason of ['speech','stop','hold','hangup','ended-event','expiry']){
  test('live authorization cannot outlast '+reason,async t=>{
    if(reason==='expiry')t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()});
    const m=await activeCall();
    const {key,event,attempt}=m;
    const response=m.live(event,key);
    const {call}=await m.post('poll');
    await m.post('send',attempt(0,call));
    if(reason==='speech')m.live({message:{type:'speech-update',status:'started',role:'user',call:m.call()}},key);
    if(reason==='stop')m.stop();
    if(reason==='hold')await m.post('hold');
    if(reason==='hangup')m.call().status='ended';
    if(reason==='ended-event')m.live({message:{type:'status-update',status:'ended',call:m.call()}},key);
    if(reason==='expiry')t.mock.timers.tick(12001);
    await assert.rejects(m.post('send',attempt(1,call)));
    if(reason==='stop'||reason==='hangup')await m.post('hold');
    const {results:[r]}=await response;
    assert.match(r.result,/only confirm one/);
    if(['speech','ended-event'].includes(reason)){
      assert.equal(r.message.role,'system');
      assert.match(r.message.content,/danger or withdrawal/);
    }
    assert.deepEqual(m.counts(),[1,1]);
    assert.equal((await m.post('poll')).call,undefined);
  });
}
test('spoken receipts never equate submission, partial failure or a timeout with transmission',()=>{
  const {spokenStatus}=require('./inCall');
  const check=(...states)=>spokenStatus(states.map(status=>({status})));
  assert.match(check('delivered','sent'),/sent both/);
  assert.match(check('queued','sent'),/submitted both/);
  assert.match(check('sent','failed'),/only confirm one/);
  assert.match(check('undelivered','failed'),/couldn't confirm both/);
  assert.match(check(undefined),/couldn't confirm both/);
  assert.match(check(),/haven't sent any/);
});

test('a new turn between the answer and the tool holds both messages even when the event arrived first',async()=>{
  for(const speech of [{type:'speech-update',status:'started'},{type:'transcript',transcript:'No, wait.'}]){
    const m=await activeCall();
    const answer=m.event.message.artifact.messages.at(-2);
    m.live({message:{...speech,role:'user',timestamp:answer.endTime+50,call:m.call()}},m.key);
    const response=await m.live(m.event,m.key);
    assert.equal(response.results[0].message.role,'system');
    assert.equal((await m.post('poll')).call,undefined);
    assert.deepEqual(m.counts(),[1,0]);
  }
});

test('the same delayed final transcript before staging is not a second answer',async()=>{
  const m=await activeCall(),answer=m.event.message.artifact.messages.at(-2);
  m.live({message:{type:'transcript',role:'user',transcript:'Yes.',timestamp:answer.endTime+50,call:m.call()}},m.key);
  const response=m.live(m.event,m.key);
  assert((await m.post('poll')).call);
  await m.post('hold');
  assert.match((await response).results[0].result,/haven't sent/);
  assert.deepEqual(m.counts(),[1,0]);
});

async function earlyWindow(t,words='Yes.'){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
  const m=await activeCall(),rows=m.event.message.artifact.messages;
  const answer=rows.at(-2);
  answer.message=words;
  answer.endTime=Date.now()+16;
  rows.at(-1).time=answer.endTime-105;
  const response=m.live(m.event,m.key);
  const transcript=(text='Yes.',extra={})=>m.live({message:{type:'transcript',call:m.call(),
    timestamp:Date.now(),role:'user',transcriptType:'final',transcript:text,...extra}},m.key);
  return {...m,response,transcript,answer};
}
test('provisional tool 105 ms before answer end waits for a matching final transcript and quiet',async t=>{
  const m=await earlyWindow(t);
  assert(!(await m.post('poll')).call);
  t.mock.timers.tick(20);
  m.transcript();
  t.mock.timers.tick(299);
  assert(!(await m.post('poll')).call);
  t.mock.timers.tick(1);
  const {call}=await m.post('poll');
  assert.equal(call.liveStage.time,m.answer.endTime-16);
  assert.equal(call.liveStage.confirmation.settledAt,Date.now());
  assert.equal(call.artifact.messages.at(-1).time,m.answer.endTime-105);
  await m.post('send',m.attempt(0,call));
  await m.post('send',m.attempt(1,call));
  assert.deepEqual(m.counts(),[1,2]);
  assert.match((await m.response).results[0].result,/sent both/);
});
for(const reason of ['missing','partial','interrupted','refused','filtered','withdrawn','new-turn','stale']){
  test('early submission never proceeds on '+reason+' evidence',async t=>{
    const m=await earlyWindow(t);
    t.mock.timers.tick(50);
    if(reason==='partial')m.transcript('Yes.',{transcriptType:'partial'});
    if(reason==='interrupted')m.transcript('Yes.',{interrupted:true});
    if(reason==='refused')m.transcript('No, wait.');
    if(reason==='filtered')m.transcript('Yes.',{isFiltered:true});
    if(reason==='withdrawn'){m.transcript();t.mock.timers.tick(100);m.transcript('Stop.');}
    if(reason==='stale')m.transcript('Yes.',{timestamp:m.answer.time-50});
    if(reason==='new-turn'){
      m.transcript();
      m.live({message:{type:'speech-update',role:'user',status:'started',timestamp:Date.now(),call:m.call()}},m.key);
    }
    t.mock.timers.tick(500);
    assert(!(await m.post('poll')).call);
    t.mock.timers.tick(3000);
    assert(!(await m.post('poll')).call);
    assert.deepEqual(m.counts(),[1,0]);
    assert.match((await m.response).results[0].result,/haven't sent/);
  });
}

function callerFinal(m,text,at,extra={}){
  m.live({message:{type:'transcript',transcriptType:'final',role:'user',transcript:text,
    timestamp:at,call:m.call(),...extra}},m.key);
}
test('same final arriving after a completed-answer tool keeps the signed evidence stable',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()});
  const m=await activeCall(),response=m.live(m.event,m.key);
  const {call}=await m.post('poll');
  const first=m.attempt(0,call);
  t.mock.timers.tick(100);
  callerFinal(m,'Yes.',Date.now());
  await m.post('send',first);
  await m.post('send',m.attempt(1,call));
  assert.match((await response).results[0].result,/sent both/);
  assert.deepEqual(m.counts(),[1,2]);
});

for(const reason of ['new speech','partial','filtered','unknown time','older refusal','late refusal','overflow']){
  test('matching final cannot mask '+reason+' on a completed answer',async t=>{
    t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.now()});
    const m=await activeCall(),answer=m.event.message.artifact.messages.at(-2);
    const conflict=()=>callerFinal(m,'No, stop.',answer.endTime-125);
    if(reason==='older refusal')conflict();
    if(reason==='overflow')for(let i=0;i<33;i++)callerFinal(m,'Yes.',answer.endTime-50);
    callerFinal(m,'Yes.',answer.endTime+5);
    const response=m.live(m.event,m.key);
    t.mock.timers.tick(100);
    if(reason==='new speech')m.live({message:{type:'speech-update',status:'started',role:'user',timestamp:Date.now(),call:m.call()}},m.key);
    if(reason==='late refusal')conflict();
    const extra={'partial':{transcriptType:'partial'},'filtered':{isFiltered:true},'unknown time':{timestamp:undefined}};
    callerFinal(m,'Yes.',Date.now(),extra[reason]);
    assert.equal((await m.post('poll')).call,undefined);
    assert.equal((await response).results[0].message.role,'system');
    assert.deepEqual(m.counts(),[1,0]);
  });
}

test('out-of-order correction invalidates a settled early answer before the second leg',async t=>{
  const m=await earlyWindow(t);
  t.mock.timers.tick(20);
  m.transcript();
  t.mock.timers.tick(300);
  const {call}=await m.post('poll');
  await m.post('send',m.attempt(0,call));
  m.transcript('Actually, no.',{timestamp:m.answer.endTime-175});
  await assert.rejects(m.post('send',m.attempt(1,call)));
  assert.equal((await m.response).results[0].message.role,'system');
  assert.deepEqual(m.counts(),[1,1]);
});

test('an interim prefix cannot authorize the early tool and does not veto its matching final',async t=>{
  const m=await earlyWindow(t,'Yes, you may.');
  m.transcript('Yes',{transcriptType:'partial',timestamp:m.answer.endTime-200});
  t.mock.timers.tick(400);
  assert(!(await m.post('poll')).call);
  m.transcript('Yes. You may.');
  t.mock.timers.tick(300);
  const {call}=await m.post('poll');
  assert.equal(call.liveStage.confirmation.text,'Yes. You may.');
  await m.post('send',m.attempt(0,call));
  await m.post('send',m.attempt(1,call));
  await m.response;
});
test('a conflicting interim refusal is never erased by a matching final',async t=>{
  const m=await earlyWindow(t);
  m.transcript('No',{transcriptType:'partial',timestamp:m.answer.endTime-200});
  m.transcript('Yes.');
  t.mock.timers.tick(400);
  assert(!(await m.post('poll')).call);
  assert.equal((await m.response).results[0].message.role,'system');
  assert.deepEqual(m.counts(),[1,0]);
});
