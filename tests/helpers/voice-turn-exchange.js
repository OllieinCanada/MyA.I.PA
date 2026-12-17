'use strict';

// The fixture schedules speech just ahead of its mock clock. Finish the
// preceding answer before the controller creates the next pending question.
async function beforeTurn(f, answer) {
  const body = await f.prepare(answer);
  f.pause(100);
  await f.run(body);
}

// #335 had two identical speech notifications for the same assistant turn.
// All times below are relative to when the controller requested that question.
async function exchange(f, {safety=false, timed=false, userEvents=safety, mutate=()=>{}}={}) {
  const {text,at} = f.saved().pending;
  const reply = safety ? 'No.' : 'Yes. You may.';
  const prompt = safety ? 'Got it. A ceiling fan installation.' : text;
  const events = [
    {type:'speech-update',role:'assistant',status:'started',turn:18,timestamp:at+459},
    ...[461,509].map(ms=>({type:'assistant.speechStarted',turn:18,text,timestamp:at+ms})),
    {type:'speech-update',role:'assistant',status:'stopped',turn:18,timestamp:at+15283},
    ...(userEvents ? [
      {type:'speech-update',role:'user',status:'started',turn:17,timestamp:at+16600},
      {type:'speech-update',role:'user',status:'stopped',turn:17,timestamp:at+17800}
    ]:[]),
    {type:'transcript',role:'user',transcriptType:'final',transcript:reply,timestamp:at+17855}
  ];
  const messages = [...f.rows, {role:'bot',message:prompt}, {role:'user',message:reply}];
  const withTimes = structuredClone(messages);
  Object.assign(withTimes.at(-2),{time:at+1636.01,endTime:at+15856});
  Object.assign(withTimes.at(-1),{time:at+17626,endTime:at+18346});
  mutate(events,at);
  f.pause(Math.max(19000,...events.map(e=>e.timestamp-at+100)));
  for(const e of events) await f.observe(e);
  return {body:{call:f.call,messages:timed?withTimes:messages},withTimes};
}

module.exports = {beforeTurn,exchange};
