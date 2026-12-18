'use strict';
// Independent tripwires for the two scripted smoke scenarios only.
// These observations cannot save fields, authorize SMS, or verify audio.
const {sameSpokenQuestion,spokenQuestionKey}=require('../../server/spokenQuestionMatch');
const safety='is there an electrical safety concern right now';
const permission='May I text the business these details and send you a confirmation?';
function review(rows) {
  let count=0, permissionIndex=-1, refusalIndex=-1, confirmationIndex=-1, ack=false;
  for (const [index,row] of rows.entries()) {
    const key=spokenQuestionKey(row.message)||'';
    if (row.role==='bot') {
      count+=key.split(safety).length-1;
      if (/\b(?:are|is) (?:all |everything ).*correct\b/.test(key) && /thorold/.test(key)) confirmationIndex=index;
      if (sameSpokenQuestion(row.message,permission)) permissionIndex=index;
      if(refusalIndex>=0 && /\bno text(?:s| messages) will be sent\b/.test(key)) ack=true;
    } else if(row.role==='user' && /^(?:no\b|do not text\b|don't text\b)/.test(key)
      && (permissionIndex>=0 || /\btext(?:s|ing| messages?)?\b/.test(key)) && refusalIndex<0) refusalIndex=index;
  }
  const afterConfirmation=confirmationIndex>=0 && permissionIndex===confirmationIndex+2
    && rows[confirmationIndex+1].role==='user' && /^yes\b/i.test(rows[confirmationIndex+1].message);
  return {safetyQuestionOccurrences:count,exactTextQuestion:permissionIndex>=0,
    refusalObserved:refusalIndex>=0,acknowledgementObserved:ack,
    separateRefusalSequence:afterConfirmation && refusalIndex===permissionIndex+1 && ack};
}
module.exports={review};
