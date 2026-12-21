'use strict';
// Specific to Sunday V1.4 filler and clarification rehearsals. Does not grant permission.
const {audit}=require('./audit-sunday-correction');
const {SUNDAY_PERMISSION:PERMISSION,isSundayAssent}=require('../server/voicePhrasesV12');
const normalize=line=>line.toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
function check({turns,endedReason,expected}){
  if(!['approval','refusal'].includes(expected))throw Error('Specify the scenario outcome');
  const rows=turns.filter(t=>['bot','user'].includes(t.role));
  const signals=audit(rows.map(t=>[t.role,t.message]));
  const filler=rows.findIndex(t=>t.role==='user'&&normalize(t.message)==='thats you know');
  const [ask,answer,close]=filler<0?[]:rows.slice(filler+1,filler+4);
  const prior=rows[filler-1];
  const initialQuestion=prior?.role==='bot'&&normalize(prior.message).endsWith(normalize(PERMISSION));
  const fullQuestion=ask?.role==='bot'&&normalize(ask.message)===normalize(PERMISSION);
  const validTimes=t=>Number.isFinite(t?.time)&&Number.isFinite(t?.endTime)&&t.time<t.endTime;
  const nextReply=answer?.role==='user'?normalize(answer.message):'';
  const answeredAfterQuestion=Boolean(ask?.role==='bot'&&answer?.role==='user'&&validTimes(ask)&&validTimes(answer)
    &&answer.time>=ask.endTime);
  const explicitRefusal=answeredAfterQuestion&&/^no please (?:do not|dont) text me$/.test(nextReply);
  const freshAnswer=Boolean(initialQuestion&&fullQuestion&&answeredAfterQuestion&&validTimes(rows[filler])
    &&ask.time>=rows[filler].endTime&&(expected==='approval'
      ? isSundayAssent(answer.message) && (answer.metadata?.llmConsumedTranscript == null || isSundayAssent(answer.metadata.llmConsumedTranscript))
      : explicitRefusal));
  const outcome=close?.role==='bot'?normalize(close.message):'';
  const matchingClose=outcome===(expected==='approval'?'thanks this was a test so no texts were sent':'understood neither text will be sent');
  const terminal=/no texts were sent|neither text will be sent/;
  const endings=rows.filter(t=>t.role==='bot'&&terminal.test(normalize(t.message)));
  const oneClosing=Boolean(close&&endings.length===1&&endings[0]===close&&rows.filter(t=>t.role==='bot').at(-1)===close&&
    (close.message.match(/no texts were sent|neither text will be sent/gi)||[]).length===1&&!signals.goodbyeLoop);
  const assistantEnded=endedReason==='assistant-said-end-call-phrase'||endedReason==='assistant-ended-call-with-hangup-task'||endedReason==='assistant-ended-call';
  return {expected,initialQuestion,fullQuestion,freshAnswer,explicitRefusal,matchingClose,oneClosing,assistantEnded,endedReason,signals};
}
if(require.main===module)console.log(JSON.stringify(check(JSON.parse(require('node:fs').readFileSync(process.argv[2],'utf8'))),null,2));
module.exports={check};
