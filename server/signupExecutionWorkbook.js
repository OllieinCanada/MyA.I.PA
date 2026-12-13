'use strict';
// Fixed-schema, redacted rows for the tracker and optional Google Sheets mirror.
// No credentials, customer labels, network client or automatic sender here.
const {readEvent,fieldStatus}=require('./signupExecutionEvidence');
const TABS=['Overview','Make prepared','Backend received','Twilio','Vapi','Errors','Error signatures'];
const HEADERS=['Field','Expected','Observed','Check','Step','Saved','Observed at (UTC)','Run reference'];
const checks={match:'✓ Matches',missing:'✕ Missing',invalid:'✕ Invalid',mismatch:'✕ Does not match',present:'Present; receipt not proven',not_checked:'— Not checked',not_echoed:'— Not echoed by provider'};
function workbookRows(input) {
 const source=Array.isArray(input?.events)?input.events:[],safe=[];
 for(const value of source){const event=readEvent(value);if(!event)throw Error('UNTRUSTED_EXECUTION_EXPORT');safe.push({...event,persistence:value.persistence==='saved'?'Saved':'Save not confirmed'});}
 const sheets=Object.fromEntries(TABS.map(name=>[name,[]]));
 sheets.Overview=[['My AI PA signup handoffs'],[input?.syntheticOnly===true?'SYNTHETIC EXAMPLES — NOT LIVE CUSTOMER RESULTS':'Saved observations — not a live provider check'],
  ['Live connection',input?.liveConnected===true?'Explicitly connected':'Not connected'],
  ['Observed events',safe.length],['Meaning','Green proves only the named check. Prepared ≠ delivered. Unknown ≠ missing.'],
  ['Privacy','No credentials, prompts, full phone numbers or customer contact details.'],['Run reference','Stage','Observations','Missing / invalid / mismatched fields']];
 for(const tab of TABS.slice(1))sheets[tab].push([...HEADERS]);
 for(const event of safe){
  const tab=event.point.endsWith('_error')?'Errors':event.point==='make_prepared'?'Make prepared':event.point==='backend_received'?'Backend received':event.stage==='purchase'?'Twilio':'Vapi';
  const fields=event.comparison?.rows?.map(row=>({name:row.label,expected:row.expected,observed:row.received,status:fieldStatus(row)}))||event.fields;
  for(const row of fields || [])sheets[tab].push([row.name,row.expected,row.observed,checks[row.status],event.stage+' / '+event.point,event.persistence,event.capturedAt,event.sessionId]);
  if(!fields?.length || event.detail || event.code)sheets[tab].push([event.code || 'HTTP observation','',event.detail || (event.httpStatus?'HTTP '+event.httpStatus+' — ':'')+event.outcome,
   event.outcome==='response_received'?'HTTP reply observed; setup not proven':'— Inspect evidence',event.stage+' / '+event.point,event.persistence,event.capturedAt,event.sessionId]);
 }
 const groups=new Map();for(const e of safe){const key=e.sessionId+'\0'+e.stage,g=groups.get(key)||{session:e.sessionId,stage:e.stage,count:0,issues:new Set()};g.count++;
  for(const f of e.comparison?.rows || [])if(['missing','invalid','mismatch'].includes(fieldStatus(f)))g.issues.add(f.label);
  for(const f of e.fields)if(['missing','invalid','mismatch'].includes(f.status))g.issues.add(f.name);groups.set(key,g);}
 for(const g of groups.values())sheets.Overview.push([g.session,g.stage,g.count,g.issues.size?[...g.issues].join(', '):'No captured field issue; completeness not proven']);
 const failures=require('./signupProviderFailures').buildReport(input);
 sheets['Error signatures']=[['Signature','Provider','Failed action','Recorded code','HTTP status','Safe explanation','Request ID','Backend request ID','Provider request ID','Evidence ID','Saved','Variables and check results','Captured at']];
 for(const f of failures.failures)sheets['Error signatures'].push([f.signature,f.provider,f.operation,f.code||'Not captured',f.httpStatus||'Not captured',f.explanation,
  f.requestId||'Not captured',f.backendRequestId||'Not captured',f.providerRequestId||'Not captured',f.evidenceId,f.persistence,
  f.inputChecks.map(c=>c.name+': '+c.status).join('; ')||'Not captured',f.capturedAt]);
 return {version:1,syntheticOnly:input?.syntheticOnly===true,liveConnected:input?.liveConnected===true,sheets};
}
module.exports={TABS,HEADERS,workbookRows};
