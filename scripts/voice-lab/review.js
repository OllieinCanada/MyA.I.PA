'use strict';
// Independent tripwires for the two scripted smoke scenarios only.
// These observations cannot save fields, authorize SMS, or verify audio.
const {sameSpokenQuestion,spokenQuestionKey}=require('../../server/spokenQuestionMatch');
const safety='is there an electrical safety concern right now';
const permission='May I text the business these details and send you a confirmation?';
const backendClose='i will not submit or send those texts thank you for calling goodbye';
function review(rows) {
  let asks=0, count=0, permissionIndex=-1, refusalIndex=-1, confirmationIndex=-1, ack=false;
  for (const [index,row] of rows.entries()) {
    const key=spokenQuestionKey(row.message)||'';
    if (row.role==='bot') {
      count+=key.split(safety).length-1;
      if (/\b(?:are|is) (?:all |everything ).*correct\b/.test(key) && /thorold/.test(key)) confirmationIndex=index;
      if(key==='thanks the city spelling matches are all the details correct'
        && rows[index-1]?.role==='user'
        && /^(?:(?:the spelling is|it's spelled) )?t h o r o l d$/.test(spokenQuestionKey(rows[index-1].message))
        && rows[index-2]?.role==='bot' && /\bin thorold\b/.test(spokenQuestionKey(rows[index-2].message))) confirmationIndex=index;
      if (sameSpokenQuestion(row.message,permission)) { asks++; permissionIndex=index; }
      if(refusalIndex>=0 && (key===backendClose || /\bno text(?:s| messages) will be sent\b/.test(key))) ack=true;
    } else if(row.role==='user' && /^(?:no\b|do not text\b|don't text\b)/.test(key)
      && (permissionIndex>=0 || /\btext(?:s|ing| messages?)?\b/.test(key)) && refusalIndex<0) refusalIndex=index;
  }
  const afterConfirmation=confirmationIndex>=0 && permissionIndex===confirmationIndex+2
    && rows[confirmationIndex+1].role==='user' && /^yes(?: all the details are correct now)?$/.test(spokenQuestionKey(rows[confirmationIndex+1].message));
  // Score only the tested sequence. A second permission prompt, a changed
  // answer or a conflicting send claim requires manual review.
  const refusal=spokenQuestionKey(rows[refusalIndex]?.message);
  const clearNo=/^no(?: i (?:do not|don't) want (?:to receive )?a text)?$/.test(refusal);
  const cleanClose=rows.slice(refusalIndex+1).every(r=>r.role==='bot'
    ? spokenQuestionKey(r.message)===backendClose || /^(?:understood )?no text(?:s| messages) will be sent(?: thanks for calling)?(?: goodbye)?$|^goodbye$/.test(spokenQuestionKey(r.message))
    : spokenQuestionKey(r.message)==='goodbye');
  return {safetyQuestionOccurrences:count,exactTextQuestion:permissionIndex>=0,
    refusalObserved:refusalIndex>=0,acknowledgementObserved:ack,
    separateRefusalSequence:asks===1 && afterConfirmation && refusalIndex===permissionIndex+1 && clearNo && ack && cleanClose};
}
module.exports={review};
