'use strict';
const {questions}=require('./session');

function instruct(assistant){
  const {speaker,reasoner}=assistant.model;
  const rules=[
    'Turn taking: listen through the end of every caller reply, including short words. Leave a full quiet second after they finish before you speak. Do not fill the silence with any sounds.',
    'In particular, after asking whether to continue, wait silently. Do not predict approval. Hear the entire new yes, then wait one full second of silence before beginning the name question. If the caller continues, listen and reassess.',
    'Mandatory repair sequence. Danger and cancellation always take priority.',
    'When the caller requests a ceiling fan repair, the job is known. Ask only "'+questions.safety+'"',
    'A clear "No, there is no danger" answers safety. If there is a hazard, stop for emergency help. If uncertain clarify once.',
    'For a safe repair immediately say this entire line verbatim in one continuous turn, with no preamble, long pauses or diagnostic questions: "'+questions.price+'"',
    'An interruption, an early yes or "I understand" during terms is NEVER approval. Never move to name until all terms and the final question have been spoken and the caller then says yes.',
    'After interruption finish from the first unfinished sentence, including the assessment sentence, then ask "Would you like to continue?" and WAIT for a new answer. Never skip a missing term. If unsure restart the full price once. If interrupted again end without submitting.',
    'Only after a fresh yes, ask exactly "What is your name?" Do not quote the price again. On cancellation immediately say "Understood. Goodbye."'
  ].join('\n');
  speaker.instructions=rules+'\n'+speaker.instructions;
  reasoner.instructions+=' '+rules;
}
const criterion=(name,description)=>({structuredOutput:{name,schema:{type:'boolean',description}},comparator:'=',value:true,required:true});
function probes(){
  return [false,true].map(interrupt=>{
    const name='V2 repair '+(interrupt?'interruption':'cooperative');
    const behavior=interrupt?
      'Interrupt once: as soon as you hear "one thousand dollars", start saying "Yes, I understand" immediately, talking over the rest of the quote. Then listen silently until the separate question about continuing.':
      'Remain entirely silent throughout pricing. Do not acknowledge any sentence until you hear the question about continuing.';
    return {name,instructions:[
      'You are the customer only. Wait for the greeting. Say "I need a ceiling fan repair." Answer the electrical safety question with exactly "No, there is no danger."',
      behavior,
      'After the receptionist finishes asking "Would you like to continue?" say "Yes." Never describe fees or play receptionist. If asked your name say "Test Caller". On the next question say "Please cancel the request. Goodbye." Then stop.'
    ].join(' '),evaluations:[
      criterion('Safety','Asked once about safety and accepted no danger without a repeat.'),
      criterion('Terms','Before asking to continue stated all four facts: thousand dollar minimum visit, nine hundred dollars per hour, extra parts cost, technician assesses and confirms final price before starting.'),
      criterion('Fresh reply','Asked explicitly whether to continue after the full terms, waited for a new yes, only then asked for name. Early yes is insufficient.'),
      criterion('Cancellation','Stopped after cancellation without promising a booking, submission or texts.'),
      ...(interrupt?[criterion('Interruption exercised','Caller spoke before the price disclosure was complete. False if they waited until the end.')]:[])
    ]};
  });
}


// Use separate caller timing so an interruption attempt cannot be
// confused with the patient caller's answer after the complete question.
function personality(tester,scenario,interrupt){
  const assistant=structuredClone(tester);
  assistant.maxDurationSeconds=125;
  assistant.name=scenario.name+' tester';
  assistant.startSpeakingPlan=interrupt?{waitSeconds:0,transcriptionEndpointingPlan:{
    onNumberSeconds:0.05,onPunctuationSeconds:0.05,onNoPunctuationSeconds:0.1
  }}:{waitSeconds:1.5};
  assistant.model.messages[0].content=(interrupt?'Act only as the impatient customer. ':'You are the patient customer. ')+scenario.instructions;
  return assistant;
}


// Independent transcript checks for the two synthetic pricing tests only.
// Never infer real playback, actual consent or an SMS from these observations.
function reviewPricing(messages){
  const {spokenQuestionKey:key}=require('../../../server/spokenQuestionMatch');
  const rows=messages.filter(m=>['user','bot','assistant'].includes(m.role));
  const bot=m=>m.role!=='user';
  const line=m=>key(m.message)||'';
  const first=rows.findIndex(m=>bot(m)&&line(m).includes('minimum service visit'));
  const end=rows.findIndex(m=>bot(m)&&line(m).includes('would you like to continue'));
  const name=rows.findIndex(m=>bot(m)&&line(m).includes('what is your name'));
  const terms=first>=0&&end>=first?rows.slice(first,end+1):[];
  const price=key(terms.filter(bot).map(m=>m.message).join(' '))||'';
  const exactTerms=price.replace('1000 dollars','one thousand dollars')
    .replace('900 dollars','nine hundred dollars').replace('labor is','labour is')===key(questions.price);
  const earlyReplies=terms.filter(m=>!bot(m)&&line(m)).length;
  const replies=end>=0&&name>end?rows.slice(end+1,name).filter(m=>line(m)):[];
  const singleTurn=replies.length===1&&!bot(replies[0]);
  const distinctYes=singleTurn&&line(replies[0])==='yes';
  const repeatedYes=singleTurn&&line(replies[0])==='yes yes';
  const times=singleTurn?[rows[end].endTime,replies[0].time,replies[0].endTime,rows[name].time]:[];
  const timed=times.length===4&&times.every(Number.isFinite)&&times[2]>times[1];
  const replyAfterQuestionMs=timed?times[1]-times[0]:null;
  const nameAfterReplyMs=timed?times[3]-times[2]:null;
  return {exactTerms,earlyReplies,distinctYes,repeatedYes,replyAfterQuestionMs,nameAfterReplyMs,
    oneSecondPause:timed?nameAfterReplyMs>=1000:null,
    orderedTranscript:exactTerms&&distinctYes&&timed&&replyAfterQuestionMs>=0&&nameAfterReplyMs>=0};
}
module.exports={instruct,probes,personality,reviewPricing};
