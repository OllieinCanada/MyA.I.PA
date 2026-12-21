'use strict';
// Evidence for the Sunday ceiling-fan simulation only. Not a consent gate.
// The SMS question may need repeating. That is separate from repeating the job.
function audit(turns) {
  const spoken=turns.filter(([role])=>role==='bot'||role==='user');
  const count=pattern=>spoken.filter(([role,line])=>role==='bot'&&pattern.test(line)).length;
  const recapFields=line=>[/ceiling fan/i,/birch/i,/next week/i,/\b(?:6|six)\s*(?:p\.?\s*m\.?|o.clock)/i].filter(p=>p.test(line)).length;
  const recap=spoken.findIndex(([role,line])=>role==='bot'&&recapFields(line)>=2);
  // This fixture uses a synthetic street. Missing speech is unverified.
  const street=/\b(?:12|twelve) birch (?:avenue|ave)\b/i;
  const provided=spoken.some(([role,line],i)=>role==='user'&&i<recap&&street.test(line));
  const streetPreserved=provided?street.test(spoken[recap][1]):null;
  const correction=recap<0?-1:spoken.findIndex(([role,line],i)=>i>recap&&role==='user'&&/\bvineland\b/i.test(line));
  const after=correction<0?[]:spoken.slice(correction+1).filter(([role])=>role==='bot').map(([,line])=>line);
  const summaryRepeated=after.some(line=>recapFields(line)>=2);
  const {SUNDAY_PERMISSION,PERMISSION}=require('../server/voicePhrasesV12');
  const permission=line=>[SUNDAY_PERMISSION,PERMISSION].some(q=>line.toLowerCase().replaceAll('’',"'").endsWith(q.toLowerCase()));
  const uncertain=spoken.findIndex(([role,line])=>role==='user'&&/that['’]s[, ]+you know/i.test(line));
  const next=uncertain<0?null:spoken.slice(uncertain+1).find(([role])=>role==='bot');
  const goodbyes=count(/\bgoodbye\b/i);
  return {
    uncertainReplyFound:uncertain>=0,
    freshQuestionAfterUncertainty:next?permission(next[1]):null,
    goodbyeCount:goodbyes, goodbyeLoop:goodbyes>1,
    safetyQuestions: count(/safety concern|electrical danger/i),
    callbackNumberQuestions: count(/best (?:callback|call back) number/i),
    streetPreserved, recapFound:recap>=0, correctionFound:correction>=0,
    cityAcknowledged:after.some(line=>/\bvineland\b/i.test(line)),
    summaryRepeated:after.length?summaryRepeated:null,
    unchangedDetailsRepeated:after.length?after.some(line=>recapFields(line)>0):null,
    permissionReasked:after.some(line=>/text the team/i.test(line)&&/confirmation text/i.test(line))
  };
}
if(require.main===module)console.log(JSON.stringify(audit(JSON.parse(require('node:fs').readFileSync(process.argv[2],'utf8'))),null,2));
module.exports={audit};
