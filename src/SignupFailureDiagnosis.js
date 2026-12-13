import React from 'react';
import useSavedEvidence from './useSavedEvidence';
import './SignupFailureDiagnosis.css';
import SignupInputComparison,{selectInputComparisons} from './SignupInputComparison';
const human=value=>typeof value==='string'?value.replaceAll('_',' '):'Not captured';
const validTemporary=body=>body?.readOnly===true&&Array.isArray(body.events);
export function selectFailureDiagnosis(saved,temporary){
 if(!saved)return {diagnosis:temporary,temporary:Boolean(temporary)};
 if(temporary&&Date.parse(temporary.capturedAt)>Date.parse(saved.capturedAt))return {diagnosis:temporary,temporary:true};
 return {diagnosis:saved,temporary:false};
}
export function FailureDiagnosisDetail({diagnosis,temporary=false,showInputs=true}){
 if(!diagnosis)return null;
 const d=diagnosis;
 return <section className="signup-failure-diagnosis" aria-label="Recorded signup failure diagnosis">
  <h5>Recorded failure{temporary?' · temporary server evidence':''}</h5>
  <p><strong>{d.code||'Exact code not captured'}: {d.message}</strong></p>
  <dl><div><dt>Failed operation</dt><dd>{human(d.failedOperation)}</dd></div>
   <div><dt>Captured</dt><dd>{d.capturedAt&&Number.isFinite(Date.parse(d.capturedAt))?new Date(d.capturedAt).toLocaleString('en-CA',{timeZone:'America/Toronto'})+' Toronto':'Not captured'}</dd></div>
   <div><dt>Stopped at</dt><dd>{human(d.lastCheckpoint)}</dd></div>
   <div><dt>Last completed step</dt><dd>{human(d.lastCompletedCheckpoint)}</dd></div>
   <div><dt>Timing</dt><dd>{d.elapsedMs??'Unknown'} ms total{d.operationElapsedMs!=null?' · '+d.operationElapsedMs+' ms in this database operation':''}{d.timeoutMs!=null?' · '+d.timeoutMs+' ms timeout':''}{d.driverElapsedMs!=null?' · driver reported '+d.driverElapsedMs+' ms':''}</dd></div>
   {d.poolWaitMs!=null||d.lockWaitMs!=null?<div><dt>Database waits</dt><dd>Admission: {d.poolWaitMs??'unknown'} ms{d.admissionTimeoutMs!=null?' / '+d.admissionTimeoutMs+' ms limit':''} · Lock: {d.lockWaitMs??'unknown'} ms{d.lockTimeoutMs!=null?' / '+d.lockTimeoutMs+' ms limit':''}{d.sqlState?' · SQLSTATE '+d.sqlState:''}</dd></div>:d.sqlState?<div><dt>SQLSTATE</dt><dd>{d.sqlState}</dd></div>:null}
   <div><dt>Provider outcome</dt><dd>{({response_received:'A provider response was observed; saving or later setup may still have failed.',uncertain:'Uncertain—inspect existing resources before retrying.',no_dispatch_observed:'No provider dispatch observed in this request. This says nothing about earlier requests.'})[d.providerOutcome]||'Not established'}</dd></div>
   <div><dt>Request ID</dt><dd>{d.traceId}</dd></div>
   <div><dt>Gateway reference</dt><dd>{d.gatewayRequestId?d.gatewayRequestId+' · observed header, not verified identity':'Not captured. A gateway failure before reaching the API needs separate platform evidence.'}</dd></div>
   <div><dt>Running version</dt><dd>{d.release||'Not captured'}</dd></div>
   <div><dt>Make / provider IDs</dt><dd>{d.makeExecutionId||'Make execution ID not captured'} · {d.providerRequestId||'Provider request ID not captured'}</dd></div>
  </dl>
  {d.redactedDetail?<p><strong>Redacted original detail:</strong> {d.redactedDetail}</p>:null}
  {temporary?<p>This is a temporary copy, not confirmation of durable journal storage. It expires and disappears on restart.</p>:null}
  <p>Confirmed error is not necessarily the complete root cause. No automatic retry, purchase or message is authorized.</p>
  {showInputs&&d.inputComparison?<SignupInputComparison comparisons={selectInputComparisons(d,[],temporary)}/>:null}
 </section>;
}
export default function SignupFailureDiagnosis({attemptId,apiBase='',savedDiagnosis,evidenceRead}){
 const {data,error}=useSavedEvidence({url:apiBase+'/api/admin/signup-tracker/'+encodeURIComponent(attemptId)+'/diagnosis',
  validate:validTemporary,intervalMs:10000});
 const selected=selectFailureDiagnosis(savedDiagnosis,data?.events?.[0]),diagnosis=selected.diagnosis;
 return <>{diagnosis?<FailureDiagnosisDetail diagnosis={diagnosis} temporary={selected.temporary} showInputs={false}/>:null}
  <SignupInputComparison comparisons={selectInputComparisons(diagnosis,data?.inputs,selected.temporary)} executionEvidence={data?.executionEvidence} exportBase={apiBase+'/api/admin/signup-tracker/'+encodeURIComponent(attemptId)+'/execution-evidence'}/>
  {error?<p>Temporary failure evidence could not be read. Missing evidence is not an all-clear.</p>:null}
  {!diagnosis&&['unavailable','partial_history','not_captured'].includes(evidenceRead)?<p>Exact source diagnosis is not available in the evidence read. This is an evidence gap, not a successful setup.</p>:null}</>;
}
