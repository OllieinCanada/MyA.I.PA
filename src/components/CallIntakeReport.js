import React from 'react';
import './CallIntakeReport.css';
const time=value=>value?new Date(value).toLocaleString():'Time unavailable';
export default function CallIntakeReport({report}) {
  if(!report)return null;
  return <section className="call-intake-report" aria-label="Automatic call report">
    <h3>What was saved</h3>
    <p>Generated {time(report.generatedAt)}. {report.updatedAt&&report.updatedAt!==report.generatedAt?`Updated ${time(report.updatedAt)}. `:''}{report.coverage}</p>
    {report.valuesExpired?<p>Field values have expired under the call retention policy.</p>:report.valuesProtected?<p>Field values are protected in this view.</p>:null}
    <div className="call-intake-report-scroll"><table>
      <caption>Intake fields and the evidence for each save</caption>
      <thead><tr><th scope="col">Field</th><th scope="col">Value</th><th scope="col">Evidence / where</th><th scope="col">When</th></tr></thead>
      <tbody>{report.fields.map(field=><tr key={field.key} data-state={field.state}>
        <th scope="row">{field.label}</th>
        <td>{Object.prototype.hasOwnProperty.call(field,'value')?String(field.value):'Unavailable'}</td>
        <td><strong>{field.state==='confirmed'?'Confirmed by backend':field.state==='save_unconfirmed'?'Save unconfirmed':'Unknown'}</strong><br/>{field.where}{field.revision!=null?` · revision ${field.revision}`:''}</td>
        <td>{field.timeKind?<>{field.timeKind}<br/></>:null}{time(field.at)}</td>
      </tr>)}</tbody>
    </table></div>
    {report.events.some(e=>e.state==='rejected')?<div><h4>Rejected intake steps</h4>
      <ul>{report.events.filter(e=>e.state==='rejected').map(e=><li key={e.id}>{e.errorCode||'Tool request rejected'} · {time(e.at)}</li>)}</ul></div>:null}
    {report.truncated?<p>This report reached its evidence limit. Some tool events are not included.</p>:null}
    <p>{report.timing} Text acceptance and delivery appear in the checkpoints below.</p>
    <small>Telegram alert: {report.telegram?.state==='queued'?'queued for delivery':report.telegram?.state==='not_configured'?'not configured':'not queued'}. A queued alert is not proof of Telegram delivery.</small>
  </section>;
}
