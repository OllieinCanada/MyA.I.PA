'use strict';
const {document}=require('./signupEvidencePdfDocument');
// Reports contain only the fixed-schema projection, never raw events or bodies.
function render(report){
 const ops=[];
 const clean=s=>String(s??'Not captured').normalize('NFKD').replace(/[^\x20-\x7e]/g,' ').replace(/\s+/g,' ').trim();
 const line=(s,y,size=10,bold=false)=>ops.push(`0.1 0.18 0.28 rg BT /${bold?'F2':'F1'} ${size} Tf 1 0 0 1 42 ${y} Tm (${clean(s).replace(/([\\()])/g,'\\$1')}) Tj ET`);
 function wrap(text,y,max=3,size=11){
  const width=Math.floor(528/(size*.6)),words=clean(text).split(' '),rows=[];let current='';
  for(let word of words){while(word.length>width){if(current){rows.push(current);current='';}rows.push(word.slice(0,width));word=word.slice(width);}if((current?current.length+1:0)+word.length>width){rows.push(current);current='';}current+=(current?' ':'')+word;}
  if(current)rows.push(current);if(rows.length>max){rows.length=max;rows[max-1]=rows[max-1].slice(0,width-3)+'...';}
  rows.forEach((r,i)=>line(r,y-i*(size+4),size));return y-rows.length*(size+4);
 }
 line('MY AI PA | SIGNUP ERROR REPORT',750,17,true);
 line(report.attemptId||'Exact signup unavailable',727,9);
 let y=wrap('We show what was recorded, what failed and what still needs checking. This page does not retry setup.',701,2,11)-9;
 line('WHAT HAPPENED',y,12,true);y-=23;
 const shown=report.failures.slice(0,1);
 if(!shown.length)y=wrap('No linked failure was captured in this read. That is not proof of a successful signup.',y,3);
 for(const f of shown){
  line(f.provider+' - '+f.operation,y,11,true);y-=17;
  y=wrap(f.explanation,y,3);
  y=wrap('Code: '+(f.code||'not captured')+' | HTTP: '+(f.httpStatus||'not captured'),y,2);
  if(f.safeDetail)y=wrap('Recorded detail: '+f.safeDetail,y,2);
  y=wrap('When: '+f.capturedAt+' | Saved evidence: '+(f.persistence==='saved'?'yes':'not confirmed'),y,2,9);
  y=wrap('Request: '+(f.requestId||f.backendRequestId||'not captured'),y,1,9);
  y=wrap('Evidence: '+f.evidenceId,y,1,9);
  y=wrap('Match signature: '+f.signature,y,1,9);
  const checks=f.inputChecks.map(c=>c.name+': '+c.status);
  y=wrap('Input checks: '+(checks.length?checks.join('; '):'not captured')+'. Present does not mean accepted.',y,3,9)-12;
 }
 if(report.acceptedSteps?.length){
  line('WHAT WORKED IN THE RECORDED REPLIES',y,11,true);y-=20;
  for(const step of report.acceptedSteps.slice(0,2))y=wrap(step.provider+' - '+step.operation+': HTTP '+step.httpStatus+' received.',y,1,9);
  y=wrap('These replies do not prove that all setup completed or messages arrived.',y,2,9)-10;
 }
 y-=14;line('WHAT TO CHECK NEXT',y,12,true);y-=22;
 y=wrap(shown[0]?.nextAction||'Read the full retained record and its coverage notes before choosing a repair.',y,4,10)-10;
 line('WHAT WE CANNOT PROVE',y,11,true);y-=19;
 wrap('Coverage: '+report.coverage+'. A provider error is not always a complete root cause. Matching signatures group recorded patterns. They do not prove identical causes or a repair.',y,4,9);
 line(`${shown.length}/${report.failures.length} reports shown. Full safe record: companion JSON in the signup tracker.`,59,9);
 line('1 page | No credentials or raw input values | No automatic purchases, sends or recovery',39,8.5);
 return document(ops);
}
module.exports={render};
