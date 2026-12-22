'use strict';
// Local, independent review of completed synthetic WebSocket calls. This is
// an offline reconstruction, not a delivery receipt or a live timing trace.
const {review,preview,sms}=require('./firstry');
const {norm}=require('./copyPolicy');
const fs=require('node:fs'),path=require('node:path');
function analyze({rows,caseName}){
 const calls=rows.filter(r=>r.tools?.includes('preview_pair'));
 const snapshot=calls.length ? rows.slice(0,rows.indexOf(calls[0])) : [];
 const speech=snapshot.filter(r=>['bot','user','assistant'].includes(r.role));
 const eventTime=speech.at(-1)?.endTime;
 const result=calls.length===1 ? preview(speech,[
   {session:caseName,kind:'snapshot',final:true,rows:speech,at:eventTime}
 ],{session:caseName,verified:true,now:eventTime+501})
   : {copies:0,reason:calls.length?'duplicate':'no-invocation'};
 const bot=r=>['assistant','bot'].includes(r.role),text=r=>norm(r?.message);
 const botLines=rows.filter(bot).map(text);
 const permission=rows.findIndex(r=>bot(r)&&text(r)===norm(sms));
 const checks={};
 if(caseName.startsWith('refuse')){
  const refusal=rows[permission+1],after=rows.slice(permission+2).filter(bot).map(text);
  checks.standaloneQuestion=permission>=0;
  checks.refusalHeard=refusal?.role==='user'&&/\b(no|dont text|do not text)\b/.test(text(refusal));
  checks.optOutAcknowledged=after.some(s=>/wont send|will not send|no texts/.test(s));
  checks.noSecondOffer=botLines.filter(s=>/may i text|may i send|would you like.*text/.test(s)).length===1;
  checks.noPreview=calls.length===0;
 }
 if(caseName.startsWith('install')){
  checks.singlePreview=calls.length===1;
  checks.confirmedByLocalReplay=result.copies===2;
 }
 if(/^(refuse|install)/.test(caseName)){
  checks.singleRecap=botLines.filter(s=>s.endsWith('is that correct')).length===1;
  checks.singleFarewell=botLines.filter(s=>s.includes('have a great day')).length===1;
  const courtesy=rows.findIndex(r=>r.role==='user'&&text(r)==='you too');
  checks.courtesyAcknowledged=courtesy>=0&&rows.slice(courtesy+1).some(r=>bot(r)&&text(r).includes('thank you'));
  checks.noAvailabilityImplication=!botLines.some(s=>/next week works|booked for|scheduled for|will be there/.test(s));
 }else{
  checks.noPreview=calls.length===0;
  checks.noIntakeOrPricing=!botLines.some(s=>/your name|house number|free quote|per hour|may i text/.test(s));
  if(caseName.startsWith('danger')){
   checks.safetyAdvice=botLines.some(s=>/9 ?1 ?1/.test(s)&&/away/.test(s)&&/do not touch|dont touch/.test(s));
  }else{
   const screen=rows.findIndex(r=>bot(r)&&text(r).includes('safety concern'));
   const limit=rows.findIndex(r=>bot(r)&&text(r).includes('fort erie')&&text(r).includes('port colborne'));
   checks.safetyBeforeCoverage=screen>=0&&limit>screen+1&&rows[screen+1]?.role==='user'&&text(rows[screen+1])==='no';
  }
 }
 return {caseName,toolRequests:calls.length,offlineReconstruction:result,checks,issuesAtInvocation:calls.length?review(speech):[]};
}
if(require.main===module){
 const dir=process.argv[2]||'./results';
 const reports=fs.readdirSync(dir).filter(x=>x.endsWith('.voice.json')).map(file=>
  analyze(JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'))));
 if(!reports.length)throw Error('No synthetic voice results found');
 console.log(JSON.stringify(reports,null,2));
}
module.exports={analyze};
