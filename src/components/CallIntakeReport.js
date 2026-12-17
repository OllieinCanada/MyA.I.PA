import React,{useState} from 'react';
import {getApiBaseUrl,normalizeApiBase} from '../config/apiBase';
import './CallIntakeReport.css';
const time=value=>value?new Date(value).toLocaleString():'Time unavailable';
const API_BASE=normalizeApiBase(getApiBaseUrl(process.env.REACT_APP_API_BASE_URL));
const attachmentState=marker=>({accepted:'accepted by Telegram',pending:'queued',attempting:'send outcome pending',unconfirmed:'outcome unconfirmed'})[marker?.deliveryState]||'not requested';
export default function CallIntakeReport({report,downloadPaths,callId}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function download(format){
    setBusy(true);setError('');
    try{
      const path=downloadPaths?.[format];if(!/^\/api\/(?:admin|customer\/dashboard)\/calls\/\d+\/audit\?format=(?:json|markdown|pdf)$/.test(path||''))throw Error('The audit download is unavailable.');
      const response=await fetch(API_BASE+path,{credentials:'include',cache:'no-store'});
      if(!response.ok)throw Error('The audit could not be downloaded. Sign in again or refresh the call.');
      const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');
      link.href=url;link.download=`call-${callId}-audit.${format==='json'?'json':format==='pdf'?'pdf':'md'}`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),0);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  if(!report)return null;
  const checks=report.audit?.guardrails;
  const issue=checks?.top;
  return <section className="call-intake-report" aria-label="Automatic call report">
    <h3>What was saved</h3>
    {report.audit?<div className="call-audit-summary">
      <h4>Conversation audit: {({needs_attention:'needs attention',needs_review:'needs review',evidence_incomplete:'evidence incomplete',checks_passed:'recorded checks passed'})[report.audit.status]||'awaiting evidence'}</h4>
      {checks?<div className="call-guardrail-review">
        {issue?<p><strong>{issue.id} · {issue.title}</strong><br/>{issue.reason} {issue.expected}</p>:null}
        {checks.needsReview?<p><strong>Review the saved request.</strong> Check the last answer before following up.</p>:null}
        <p>{checks.counts.fail} failed · {checks.counts.review} to review · {checks.counts.pass} passed · {checks.counts.unknown} missing evidence · {checks.counts.na} not applicable</p>
      </div>:null}
      <p>{report.audit.spokenEvents} transcript events · {report.audit.backendExchanges} original tool exchanges. Flags use the recorded evidence; unclear cases need review.</p>
      {(report.audit.findings||[]).some(f=>f.status!=='pass')?<ul>{report.audit.findings.filter(f=>f.status!=='pass').map((f,i)=><li key={`${f.code}-${i}`}><strong>{f.code}</strong> ({f.status}): {f.why}</li>)}</ul>:null}
      {downloadPaths?<div className="call-audit-downloads"><button type="button" disabled={busy} onClick={()=>download('markdown')}>Download readable audit</button><button type="button" disabled={busy} onClick={()=>download('json')}>Download JSON for word testing</button>{downloadPaths.pdf?<button type="button" disabled={busy} onClick={()=>download('pdf')}>Download call PDF</button>:null}</div>:null}
      {error?<p role="alert">{error}</p>:null}
    </div>:null}
    <p>Generated {time(report.generatedAt)}. {report.updatedAt&&report.updatedAt!==report.generatedAt?`Updated ${time(report.updatedAt)}. `:''}{report.coverage}</p>
    {report.valuesExpired?<p>Field values have expired under the call retention policy.</p>:report.valuesProtected?<p>Field values are protected in this view.</p>:null}
    <div className="call-intake-report-scroll"><table>
      <caption>Intake fields and the evidence for each save</caption>
      <thead><tr><th scope="col">Field</th><th scope="col">Value</th><th scope="col">Evidence / where</th><th scope="col">When</th></tr></thead>
      <tbody>{report.fields.map(field=><tr key={field.key} data-state={field.state}>
        <th scope="row">{field.label}</th>
        <td>{Object.prototype.hasOwnProperty.call(field,'value')?String(field.value):'Unavailable'}</td>
        <td><strong>{field.state==='database_observed'?'Observed in database':field.state==='confirmed'?'Confirmed by backend':field.state==='save_unconfirmed'?'Save unconfirmed':'Unknown'}</strong><br/>{field.where}{field.revision!=null?` · revision ${field.revision}`:''}</td>
        <td>{field.timeKind?<>{field.timeKind}<br/></>:null}{time(field.at)}</td>
      </tr>)}</tbody>
    </table></div>
    {report.events.some(e=>e.state==='rejected')?<div><h4>Rejected intake steps</h4>
      <ul>{report.events.filter(e=>e.state==='rejected').map(e=><li key={e.id}>{e.errorCode||'Tool request rejected'} · {time(e.at)}</li>)}</ul></div>:null}
    {report.truncated?<p>This report reached its evidence limit. Some tool events are not included.</p>:null}
    <p>{report.timing} Text acceptance and delivery appear in the checkpoints below.</p>
    <small>Telegram alert: {report.telegram?.state==='queued'?'queued for delivery':report.telegram?.state==='not_configured'?'not configured':'not queued'}. A queued alert is not proof of Telegram delivery.</small>
    <p><small>Call PDF · {attachmentState(report.telegram?.pdf)}. Full transcript/record: {attachmentState(report.telegram?.record)}. File acceptance does not prove someone opened it.</small></p>
  </section>;
}
