import React,{useState} from 'react';
import './SignupProviderFailures.css';
export default function SignupProviderFailures({report,exportBase}){
 const [download,setDownload]=useState(''),[error,setError]=useState('');
 if(report?.version!==1||report.readOnly!==true||!Array.isArray(report.failures)||!Array.isArray(report.groups))return null;
 async function save(format){
  setDownload(format);setError('');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
   const response=await fetch(exportBase+'/errors.'+format,{method:'GET',credentials:'include',cache:'no-store',signal:controller.signal});
   if(!response.ok)throw Error('read_failed');
   const type=response.headers.get('content-type')||'';
   if(!type.includes(format==='pdf'?'application/pdf':'application/json'))throw Error('invalid_download');
   const blob=await response.blob();if(blob.size>2*1024*1024)throw Error('oversized_download');
   const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=report.attemptId+'-errors.'+format;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),0);
  }catch{setError('The saved report could not be downloaded. Check your admin sign-in and try again.');}
  finally{clearTimeout(timer);setDownload('');}
 }
 return <section className="signup-provider-failures" aria-label="Expanded signup error report">
  <h5>What failed, and why?</h5>
  <p>Provider replies come first; Make and backend reports stay labelled separately. These are retained observations, not a live check or a confirmed repair.</p>
  {!report.complete?<p role="status"><strong>Evidence coverage: {report.coverage}.</strong> Missing or unsaved observations can leave gaps.</p>:null}
  {report.acceptedSteps?.length?<details><summary>What worked in the recorded provider replies?</summary><ul>{report.acceptedSteps.map(s=><li key={s.evidenceId}>{s.provider} · {s.operation}: HTTP {s.httpStatus} received · {s.persistence==='saved'?'Saved':'Save not confirmed'}</li>)}</ul><p>An HTTP success is not proof that all setup completed or messages arrived.</p></details>:null}
  {!report.failures.length?<p>No linked failure was captured in this read. This does not prove signup succeeded.</p>:report.failures.map(f=><details key={f.id} open={f.id===report.failures[0].id}>
   <summary>{f.provider} · {f.operation}{f.httpStatus?' · HTTP '+f.httpStatus:''} · {f.persistence==='saved'?'Saved':'Save not confirmed'}</summary>
   <p><strong>{f.explanation}</strong></p>
   <dl><div><dt>Exact recorded code</dt><dd>{f.code||'Not captured'}{f.codeSource==='same_backend_request'?' · application code from the same backend request':''}{f.codePersistence!=='saved'?' · save not confirmed':''}</dd></div>
    {f.codeReference?<div><dt>Unclassified code reference</dt><dd>{f.codeReference} · original value is hidden</dd></div>:null}
    <div><dt>Safe recorded explanation</dt><dd>{f.safeDetail||'No original detail was retained.'}</dd></div>
    <div><dt>Captured</dt><dd>{new Date(f.capturedAt).toLocaleString('en-CA',{timeZone:'America/Toronto'})} Toronto</dd></div>
    <div><dt>Request ID</dt><dd>{f.requestId||'Not captured'}</dd></div>
    <div><dt>Backend / provider request IDs</dt><dd>{f.backendRequestId||'Backend ID not captured'} · {f.providerRequestId||'Provider ID not captured'}</dd></div>
    <div><dt>Evidence ID</dt><dd>{f.evidenceId}</dd></div>
    <div><dt>Matching-error signature</dt><dd>{f.signature} · {report.groups.find(g=>g.signature===f.signature)?.count||1} matching report(s) in this evidence read</dd></div>
   </dl>
   <h6>Which variables reached this step?</h6>
   <p>Names and check results only. “Present” does not prove the provider accepted a value.{f.inputPersistence!=='saved'?' These input checks are not confirmed saved.':''}</p>
   {f.inputChecks.length?<ul>{f.inputChecks.map((c,i)=><li key={c.name+':'+i}><code>{c.name}</code>: {c.result}</li>)}</ul>:<p>No input checks could be linked to this exact request.</p>}
   <p><strong>Next:</strong> {f.nextAction}</p>
  </details>)}
  <p>Matching signatures mean the same recorded error pattern; they do not prove the same root cause. No automatic retry or provider change runs here.</p>
  {exportBase?<div className="signup-error-downloads"><button type="button" disabled={Boolean(download)} onClick={()=>save('pdf')}>{download==='pdf'?'Reading PDF…':'Download one-page PDF'}</button><button type="button" disabled={Boolean(download)} onClick={()=>save('json')}>{download==='json'?'Reading record…':'Download full safe error record'}</button></div>:null}
  {error?<p role="alert">{error}</p>:null}
 </section>;
}
