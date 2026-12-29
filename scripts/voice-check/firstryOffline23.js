'use strict';
// Exercise the actual lab event handler with local, synthetic speech edges,
// no WebSocket, provider client, recipient, environment variables or network.
const assert = require('node:assert/strict');
const {plan} = require('./firstryLab');
const {create} = require('./firstryLive');
const {name} = require('./firstryOrder');

function sessions(t) {
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  return function session(understanding23=true,callback23,sound) {
    const profile = {simulationOnly:true, callback23, ordered:true, balanced:true, combined:true, memory22:true, understanding23};
    const claims = [];
    const call = {id:'offline-23', type:'vapi.websocketCall'};
    const guard = create(profile,'https://offline.invalid',claims,c=>assert.equal(c.id,call.id),sound);
    const {assistant} = plan(guard,true,false,true,false,false,true,understanding23);
    const token = assistant.server.headers['x-private-call'];
    const send = message => guard.event({message:{timestamp:now,call,...message}},token);
    let prompt = assistant.firstMessage, seq = 0;
    const history = [], steps = [];
    async function turn(value, args={}, opts={}) {
      const time = now + 1600;
      const endTime = time + (opts.promptMs ?? 1400);
      const start = endTime + (opts.gapMs ?? 500);
      const q = {role:'bot',message:opts.prompt??prompt,time,endTime};
      const reply = {role:'user',message:value,time:start,endTime:start+(opts.answerMs ?? 1000)};
      now = reply.endTime + 500;
      history.push(q,reply);
      function edge(role,status,timestamp) {
        send({type:'speech-update',role,status,timestamp});
      }
      function words(role,transcript,timestamp) {
        send({type:'transcript',role,transcript,transcriptType:'final',timestamp});
      }
      if (!opts.skipPlayback) {
        edge('assistant','started',time);
        words('assistant',q.message,q.endTime-1);
        edge('assistant','stopped',q.endTime);
      }
      edge('user','started',reply.time);
      edge('user','stopped',reply.endTime);
      if (opts.fragments) {
        history.pop();
        for (const [i,part] of opts.fragments.entries()) {
          const piece=(reply.endTime-reply.time)/opts.fragments.length;
          history.push({...reply,message:part,time:start+i*piece,endTime:start+(i+1)*piece});
          words('user',part,start+(i+1)*piece);
        }
      }
      if (opts.interim) send({type:'transcript',role:'user',transcript:opts.interim,transcriptType:'partial',timestamp:reply.endTime-50});
      if (!opts.skipFinal&&!opts.fragments) words('user',opts.final??value,reply.endTime+20);
      if(opts.lateInterim)send({type:'transcript',role:'user',transcript:opts.lateInterim,
        transcriptType:'partial',timestamp:reply.endTime-5});
      const toolCallList = [args,...(opts.batch||[])].map(data=>({
        id:'test-'+(++seq),function:{name,arguments:JSON.stringify(data)}
      }));
      const submit=()=>send({type:'tool-calls',artifact:{messages:history.slice()},toolCallList});
      const result = submit();
      if (result instanceof Promise) {
        now += 750;
        guard.current();
        guard.finish();
      }
      const item = (await result).results[0];
      steps.push(item.result);
      prompt = item.message?.content;
      if (opts.duplicate) {
        toolCallList[0].id='test-'+(++seq);
        assert.equal(submit().results[0].result,'SAME_TURN');
      }
      return {step:item.result, text:prompt, end:item.message?.endCallAfterSpokenEnabled};
    }
    return {turn, note:guard.callbackNote, steps, claims, assistant, prompt:()=>prompt};
  };
}
async function toRates(s) {
  for (const [line,args] of [['Repair my ceiling fan'],['No'],['Fort Erie',{town:'Fort Erie'}]])
    await s.turn(line,args);
  assert.equal(s.steps.at(-1),'RATES');
}
async function toOffer(s) {
  await toRates(s);
  for (const [line,args] of [['Yes'],['Sam',{name:'Sam'}],['12 Maple Street',{streetAddress:'12 Maple Street'}],
    ['Next Tuesday',{workTime:'Next Tuesday'}],['After six',{callbackTime:'After 6 PM'}],['Yes',{intent:'confirmed'}]])
    await s.turn(line,args);
  assert.equal(s.steps.at(-1),'OFFER');
}
module.exports = {sessions,toRates,toOffer};
