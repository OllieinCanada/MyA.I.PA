import React from 'react';
import './SignupInputComparison.css';
const STAGES={purchase:'Number purchase callback','assistant-create':'Assistant creation callback','assistant-import':'Number connection callback'};
const source=value=>({signed_signup:'Signed signup',purchase_receipt:'Saved purchase receipt',assistant_receipt:'Saved assistant receipt',
 authentication:'Actual authentication check',backend_policy:'Backend policy',unavailable:'Expected value not available',
 query:'Query string',body:'Request body','body.provisioning':'Request body · provisioning',header:'Request header',multiple_headers:'Multiple credential headers',missing:'Not supplied'})[value]||'Not captured';
export function inputStatus(row){
 if(row.conflictingSources)return 'Conflicting inputs';
 if(row.format==='unresolved')return 'Unresolved mapping';
 if(['rejected','unconfigured'].includes(row.comparison))return row.comparison==='rejected'?'Authentication rejected':'Authentication not configured';
 if(row.format==='missing')return 'Missing';if(row.format==='empty')return 'Empty';if(row.format==='invalid')return 'Wrong type or format';
 return ({match:'Matches',mismatch:'Does not match',accepted:'Authentication accepted',not_checked:'Not checked'})[row.comparison]||'Not checked';
}
const issue=row=>!['Matches','Authentication accepted','Not checked'].includes(inputStatus(row));
export function selectInputComparisons(diagnosis,inputs=[],temporary=false){
 const candidates=Array.isArray(inputs)?inputs.map(i=>({...i,temporary:true})):[];
 if(diagnosis?.inputComparison)candidates.push({traceId:diagnosis.traceId,stage:diagnosis.stage,capturedAt:diagnosis.capturedAt,comparison:diagnosis.inputComparison,temporary});
 const latest=new Map();
 for(const item of candidates){
  if(!Object.hasOwn(STAGES,item.stage)||item.comparison?.stage!==item.stage||!Array.isArray(item.comparison.rows))continue;
  const previous=latest.get(item.stage);
  if(!previous||Date.parse(item.capturedAt)>Date.parse(previous.capturedAt)||item.traceId===previous.traceId&&!item.temporary)latest.set(item.stage,item);
 }
 return Object.keys(STAGES).filter(stage=>latest.has(stage)).map(stage=>latest.get(stage));
}
export default function SignupInputComparison({comparisons=[]}){
 return <section className="signup-input-comparison" aria-label="Signup input comparison">
  <h5>What information reached each step?</h5>
  <p>Actual parsed API inputs compared with the signed signup or existing saved receipts. Keys, tokens, hashes, IDs and URLs stay hidden. Numbers show only their last four digits.</p>
  <p className="input-evidence-gap"><strong>Make runtime inputs: not captured.</strong> These are backend observations—not proof of Make’s internal values or configured mappings. A request that never reaches the API leaves a gap here.</p>
  {!comparisons.length?<p>No input snapshot is available for this signup. Missing evidence is not an all-clear.</p>:comparisons.map(item=>{
   const rows=item.comparison.rows,issues=rows.filter(issue).length;
   return <details key={item.stage} open={issues>0}>
    <summary>{STAGES[item.stage]} · {issues?issues+' fields to inspect':'Expand input checks'}</summary>
    <p>Request {item.traceId}. {item.capturedAt&&Number.isFinite(Date.parse(item.capturedAt))?new Date(item.capturedAt).toLocaleString('en-CA',{timeZone:'America/Toronto'})+' Toronto. ':''}{item.temporary?'Temporary server copy; expires after 30 minutes and disappears on restart.':'Saved with the failure report.'}</p>
    <p>Body encoding: {item.comparison.encoding||'not captured'}. Matches are input checks, not proof that setup succeeded.</p>
    <ul>{rows.map(row=><li key={row.key} className={issue(row)?'input-needs-review':'input-observed'}>
     <h6>{row.label} <code>{row.key}</code></h6>
     <dl><div><dt>Expected</dt><dd>{row.expected} · {source(row.expectedSource)}</dd></div>
      <div><dt>Received</dt><dd>{row.received} · {row.type} · {source(row.source)}{row.otherSourcesPresent?' · more than one source supplied':''}
       {row.locations?.length?<span className="input-field-locations">Keys present: {row.locations.join(', ')}{row.selectedLocation?' · selected: '+row.selectedLocation:row.key==='connectionKey'?' · authentication is an aggregate check':''}</span>:null}</dd></div>
      <div><dt>Check</dt><dd><strong>{inputStatus(row)}</strong></dd></div></dl>
    </li>)}</ul>
   </details>;
  })}
  <p>Read-only evidence. No signup retry, purchase or message runs from this panel.</p>
 </section>;
}
