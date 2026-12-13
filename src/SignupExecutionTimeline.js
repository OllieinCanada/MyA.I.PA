import React from 'react';
import {inputStatus} from './signupInputStatus';
import SignupProviderFailures from './SignupProviderFailures';
const STAGES={purchase:'Number purchase','assistant-create':'Assistant creation','assistant-import':'Number connection'};
const POINTS={make_prepared:'1. Prepared in Make',backend_received:'2. Received by our backend',provider_request:'3. Provider request prepared',provider_response:'4. Provider response',provider_error:'Provider connection error',make_error:'Make reported an error',backend_error:'Backend reported an error'};
const labels={match:'✓ Matches',missing:'✕ Missing required input',invalid:'✕ Invalid input',mismatch:'✕ Does not match',present:'Present in outgoing request; receipt not proven',not_checked:'— Not checked',not_echoed:'— Provider did not echo this field'};
export function executionRows(event){
 if(event.comparison?.rows)return event.comparison.rows.map(r=>{
  const status=inputStatus(r),tone=['Matches','Authentication accepted'].includes(status)?'pass':status==='Not checked'?'unknown':'fail';
  return{name:r.label,expected:r.expected,observed:r.received,check:({pass:'✓ ',unknown:'— ',fail:'✕ '})[tone]+status,tone};
 });
 return (event.fields||[]).map(r=>({...r,check:labels[r.status]||'— Not checked',tone:r.status==='match'?'pass':['missing','invalid','mismatch'].includes(r.status)?'fail':'unknown'}));
}
export default function SignupExecutionTimeline({evidence,exportBase}){
 const events=Array.isArray(evidence?.events)?evidence.events:[];
 const sessions=[...new Set(events.map(e=>e.sessionId))].reverse();
 return <section className="signup-execution-timeline" aria-label="Linked signup handoff evidence">
  <SignupProviderFailures report={evidence?.failureReport} exportBase={exportBase}/>
  <h5>Follow the same signup through each handoff</h5>
  <p>Green checks prove only the named check. Prepared inputs are not delivery proof. A provider may not echo every field. Secrets stay hidden.</p>
  {evidence?.coverage==='unavailable'?<p role="status">Saved evidence could not be read. Any temporary rows are labelled below.</p>:null}
  {evidence?.dropped>0?<p role="status">Some observations were not saved because the evidence writer was busy. This view is incomplete; missing rows are not proof of missing requests.</p>:null}
  {!sessions.length?<p>No linked execution snapshots yet. This is unknown—not proof of missing inputs or a successful signup.</p>:sessions.map(session=>{
   const items=events.filter(e=>e.sessionId===session);
   return <details key={session}><summary>Run reference {session.slice(0,8)} · {items.length} observations</summary>
    {Object.entries(STAGES).map(([stage,title])=><section key={stage}><h6>{title}</h6>
     {Object.entries(POINTS).map(([point,label])=>{
      const matches=items.filter(e=>e.stage===stage&&e.point===point),latest=matches.at(-1);
      if(!latest)return point.endsWith('_error')?null:<p key={point}>— {label}: not observed</p>;
      const rows=executionRows(latest);
      return <details key={point}><summary>{label}{latest.httpStatus?' · HTTP '+latest.httpStatus:''}{latest.persistence!=='saved'?' · save not confirmed':''}</summary>
       <p>{new Date(latest.capturedAt).toLocaleString('en-CA',{timeZone:'America/Toronto'})} Toronto{latest.elapsedMs!=null?' · '+latest.elapsedMs+' ms':''}. {latest.source==='reported_by_make'?'Reported by Make; not independent proof of sending':latest.outcome.replaceAll('_',' ')}.</p>
       {latest.code||latest.detail?<p><strong>{latest.code||'Unclassified error'}</strong> {latest.detail}</p>:null}
       {rows.length?<ul>{rows.map(row=><li key={row.name} className={'execution-check-'+row.tone}><strong>{row.name}: {row.check}</strong><br/>Expected: {row.expected}. Observed: {row.observed}.</li>)}</ul>:<p>No field-level response evidence was captured.</p>}
       {latest.extraFields?<p>{latest.extraFields} additional fields were deliberately not exported.</p>:null}
      </details>;
     })}
    </section>)}
   </details>;
  })}
  <p>No retry, purchase, message, billing change or recovery action runs from this view.</p>
 </section>;
}
