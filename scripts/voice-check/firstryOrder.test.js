'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const router=require('./firstryOrder');
const live=require('./firstryLive');
const {plan}=require('./firstryLab');
const {quote}=require('./firstryRates');
const {ask}=require('./firstryPlayback');
const {clarifyAsk}=require('./firstry');
const host='https://test.onrender.com';

function build(){
  const guard=live.create({simulationOnly:true,ordered:true},host,[],c=>assert.equal(c.id,'lab'));
  const {assistant,transport}=plan(guard,true);
  const call={id:'lab',type:'vapi.websocketCall'};
  const send=message=>guard.event({message:{timestamp:Date.now(),call,...message}},assistant.server.headers['x-private-call']);
  let prompt=assistant.firstMessage,seq=0;
  const rows=[],steps=[];
  function turn(value,{override,skipPlayback=false,partial,heard,originalTranscript,overlap,skipFinal=false,final=value}={}){
    const clock=Date.now()-3000;
    const q={role:'bot',message:override||prompt,time:clock,endTime:clock+1200};
    const a={role:'user',message:value,time:clock+2100,endTime:clock+2700,metadata:{llmConsumedTranscript:heard},originalTranscript};
    rows.push(q);
    if(overlap)rows.push({...a,message:overlap,time:a.time-50,endTime:a.time+230,metadata:{}});
    rows.push(a);
    const edge=(role,status,timestamp)=>send({type:'speech-update',role,status,timestamp});
    const text=(role,transcript,timestamp,transcriptType='final')=>send({type:'transcript',role,transcriptType,transcript,timestamp});
    if(!skipPlayback){
      edge('assistant','started',q.time);
      text('assistant',q.message,q.endTime-10);
      edge('assistant','stopped',q.endTime);
    }
    edge('user','started',a.time);
    if(partial)text('user',partial,a.time+20,'partial');
    edge('user','stopped',a.endTime);
    if(!skipFinal)text('user',final,a.endTime+50);
    const t={id:'t'+(++seq),function:{name:router.name,arguments:'{}'}};
    const result=send({type:'tool-calls',artifact:{messages:rows.slice()},toolCallList:[t]});
    function receive(r){
      const out=r.results[0];steps.push(out.result);
      prompt=out.message.content;
      return out;
    }
    if(result instanceof Promise)return result.then(receive);
    return receive(result);
  }
  return {turn,rows,steps,assistant,transport,guard,send};
}
function clocked(t){
  // Keep live freshness checks enabled for each synthetic reply.
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=build();
  const original=f.turn;
  f.turn=(...args)=>{now+=4000;return original(...args);};
  f.advance=ms=>{now+=ms;};
  return f;
}
function intake(f){
  for(const msg of ['Repair my ceiling fan','No','Fort Erie','Yes please','Alex','12 Maple Street','Next Tuesday','After 6 PM','Yep'])f.turn(msg);
  assert.equal(f.steps.at(-1),'OFFER');
}
async function settle(f,result){
  f.advance(650);f.guard.current();f.guard.finish();
  return result;
}
test('direct GPT-4o gets only the bound no-argument turn signal',()=>{
  const {assistant,transport}=build();
  assert.equal(assistant.model.model,'gpt-4o');
  assert.deepEqual(assistant.model.tools.map(t=>t.function.name),[router.name]);
  assert.equal(transport.provider,'vapi.websocket');
  assert.equal(assistant.model.toolIds,undefined);
  assert.equal(assistant.monitorPlan,undefined);
  assert.deepEqual(assistant.hooks,[]);
});
test('installation requires a specific task before town and a single free quote',t=>{
  const f=clocked(t);
  for(const msg of ['I need an electrician','No','Wire up a ceiling fan','Port Colborne'])f.turn(msg);
  assert.deepEqual(f.steps,['SAFETY','TASK','TOWN','NAME']);
  f.turn('Alex');f.turn('23 Hill Road');f.turn('Next Friday',{overlap:'Next.'});
  const recap=f.turn('After 4 PM',{overlap:'After',heard:'After'});
  assert.match(f.rows[8].message,/free quote/);
  assert.equal(recap.result,'RECAP');
  assert.match(recap.message.content,/ceiling fan installation at 23 hill road, port colborne.*next friday.*after 4 pm/i);
  assert.equal(f.turn('Correct').message.content,ask);
});
test('paid work and volunteered town trigger the actual rates automatically',t=>{
  for(const work of ['Service visit to check my tripping circuit breaker','Repair my lighting']){
    const f=clocked(t);
    f.turn(work+' in Fort Erie');
    assert.equal(f.turn('No').message.content,quote);
    assert.equal(f.turn('Yes please').result,'NAME');
    assert.deepEqual(f.steps,['SAFETY','RATES','NAME']);
  }
});
test('no progress on omitted, paraphrased, interrupted, disputed or declined pricing',t=>{
  for(const opt of [{skipPlayback:true},{override:'Would you like to continue?'},{heard:'No'}, {partial:'No'},{skipFinal:true},{}]){
    const f=clocked(t);
    f.turn('Check my breaker in Fort Erie');f.turn('No');
    const reply=f.turn(Object.keys(opt).length?'Yes':'No',opt);
    assert.doesNotMatch(reply.message.content,/name|street|text messages/);
    assert.ok(!f.steps.includes('NAME'));
  }
});
test('a disputed ordinary field is clarified once without repeating the rest',t=>{
  const f=clocked(t);
  f.turn('Install a fan in Fort Erie');f.turn('No');f.turn('Alex');
  assert.equal(f.turn('12 Maple Street',{heard:'20 Maple Street'}).message.content,'What is the house number?');
  assert.equal(f.turn('20').result,'WORKTIME');
  f.turn('Tomorrow');assert.match(f.turn('Anytime').message.content,/20 maple street/);
});
test('danger preempts the price, and only a clear acknowledgement ends the call',t=>{
  const f=clocked(t);
  f.turn('Repair a panel in Fort Erie');
  assert.match(f.turn('Yes, smoke and sparks').message.content,/Move away.*safe place/);
  assert.equal(f.turn('Okay, but what if I am trapped?').message.endCallAfterSpokenEnabled,false);
  assert.equal(f.turn('Okay thank you').message.endCallAfterSpokenEnabled,true);
  assert.ok(!f.steps.includes('RATES'));
});
test('uncertain safety and later danger can never lead to a preview',t=>{
  const f=clocked(t);
  f.turn('Install lights in Fort Erie');
  assert.equal(f.turn('No',{heard:'Maybe'}).result,'DANGER');
  const g=clocked(t);intake(g);
  assert.equal(g.turn('There are sparks').result,'DANGER');
});
test('explicit standalone approval and completed playback permit only mock previews',async t=>{
  const f=clocked(t);intake(f);
  const a=f.turn('Sure, go ahead.');
  assert.equal(f.guard.current(),undefined);
  assert.equal((await settle(f,a)).result,'PREVIEWS');
  assert.equal(f.turn('YouTube').message.endCallAfterSpokenEnabled,true);
});
test('refusal, withdrawal and broken playback never permit previews',async t=>{
  for(const [s,opts] of [['No, do not text me'],['Yes',{partial:'No'}],['Yes',{skipPlayback:true}],['Yes',{originalTranscript:'No thanks'}]]){
    const f=clocked(t);intake(f);
    const r=await settle(f,f.turn(s,opts));
    assert.ok(['NO_TEXTS','VETO'].includes(r.result));
    assert.equal(f.turn('Yes').result,'FOLLOWUP');
  }
});
test('unclear permission allows only one clarification with a fresh answer',async t=>{
  for(const msg of ['Maybe','Yes you may']){
    const f=clocked(t);intake(f);
    const a=await settle(f,f.turn('Maybe'));
    assert.equal(a.message.content,clarifyAsk);
    const b=await settle(f,f.turn(msg));
    assert.equal(b.result,msg==='Maybe'?'NO_TEXTS':'PREVIEWS');
  }
});
test('no model arguments, stale responses or unsolicited pricing and no double tool calls',t=>{
  const f=clocked(t);
  f.turn('I need an electrician');
  const replay=(id,args)=>f.send({type:'tool-calls',toolCallList:[{id,function:{name:router.name,arguments:args}}],artifact:{messages:f.rows}});
  assert.throws(()=>replay('t1',{}));
  assert.throws(()=>replay('forged',{approved:true}));
  assert.throws(()=>replay('different',{}));
  assert.equal(f.turn('No',{override:'May I have your name?'}).result,'UNEXPECTED_PROMPT');
});
test('revisions cannot silently change paid or safety decisions',t=>{
  const f=clocked(t);
  intake(f);
  f.rows[7].message='No';
  assert.equal(f.turn('Yes').result,'CHANGED_DECISION');
});
test('a town outside either service area gets no pricing or intake',t=>{
  const f=clocked(t);
  f.turn('Repair my breaker in Welland');
  assert.equal(f.turn('No').result,'AREA');
});
test('post-farewell question must be answered before closing',async t=>{
  const f=clocked(t);intake(f);
  assert.equal((await f.turn('No, please do not text me.')).result,'VETO');
  const a=f.turn('You too, before I go which towns do you serve?');
  assert.match(a.message.content,/Port Colborne and Fort Erie/);
  assert.equal(a.message.endCallAfterSpokenEnabled,false);
  assert.equal(f.turn('You too').result,'DONE');
});
