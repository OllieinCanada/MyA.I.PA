import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import CallOutcomeTimeline from './CallOutcomeTimeline';
test('automatic report shows saved, uncertain and unknown evidence without actions or interpreting HTML',()=>{
 global.IS_REACT_ACT_ENVIRONMENT=true;const container=document.createElement('div'),root=createRoot(container);
 const report={generatedAt:'2030-01-01T12:00:00Z',coverage:'Backend response only.',timing:'Not database commit timestamps.',telegram:{state:'queued'},events:[{id:'x',state:'rejected',errorCode:'notification_record_arguments_invalid',at:null}],fields:[
 {key:'city',label:'City',value:'<script>unsafe()</script>',state:'confirmed',where:'Intake record',timeKind:'Write acknowledged',at:'2030-01-01T12:00:10Z',revision:1},
 {key:'bestCallbackTime',label:'Callback time',value:'5:30',state:'save_unconfirmed',where:'Tool request only',at:null},
 {key:'callbackNumber',label:'Callback number',state:'unknown',where:'No field-level evidence',at:null}]};
 try{act(()=>root.render(<CallOutcomeTimeline call={{id:1,status:'COMPLETED',intakeReport:report}}/>));
 expect(container.querySelectorAll('tbody tr').length).toBe(3);expect(container.textContent).toContain('Confirmed by backend');expect(container.textContent).toContain('Save unconfirmed');expect(container.textContent).toContain('Unknown');expect(container.textContent).toContain('notification_record_arguments_invalid');expect(container.textContent).toContain('not proof of Telegram delivery');expect(container.querySelector('script')).toBeNull();expect(container.querySelectorAll('button,a,input').length).toBe(0);
 }finally{act(()=>root.unmount());}
});
test('audit downloads use the authenticated attachment route and do not fetch automatically',async()=>{
 global.IS_REACT_ACT_ENVIRONMENT=true;const container=document.createElement('div'),root=createRoot(container),originalFetch=global.fetch,originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;
 const click=jest.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 global.fetch=jest.fn(async()=>({ok:true,blob:async()=>new Blob(['synthetic audit'])}));URL.createObjectURL=jest.fn(()=> 'blob:synthetic-audit');URL.revokeObjectURL=jest.fn();
 const report={fields:[],events:[],telegram:{state:'queued'},audit:{status:'needs_attention',spokenEvents:3,backendExchanges:1,findings:[{code:'UNSUPPORTED_INTAKE_FIELD',status:'fail',why:'The attempted field is unsupported.'}]}};
 try{
  act(()=>root.render(<CallOutcomeTimeline call={{id:11,intakeReport:report,auditPaths:{json:'/api/admin/calls/11/audit?format=json',markdown:'/api/admin/calls/11/audit?format=markdown',pdf:'/api/admin/calls/11/audit?format=pdf'}}}/>));
  expect(global.fetch).not.toHaveBeenCalled();expect(container.textContent).toContain('needs attention');expect(container.textContent).toContain('UNSUPPORTED_INTAKE_FIELD');
  await act(async()=>container.querySelectorAll('button')[1].click());expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/admin/calls/11/audit?format=json'),{credentials:'include',cache:'no-store'});expect(click).toHaveBeenCalledTimes(1);
  await new Promise(resolve=>setTimeout(resolve,5));expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic-audit');
  expect(container.querySelectorAll('button')[2].textContent).toBe('Download call PDF');await act(async()=>container.querySelectorAll('button')[2].click());expect(global.fetch).toHaveBeenLastCalledWith(expect.stringContaining('/api/admin/calls/11/audit?format=pdf'),{credentials:'include',cache:'no-store'});expect(click).toHaveBeenCalledTimes(2);
  await new Promise(resolve=>setTimeout(resolve,5));expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
 }finally{act(()=>root.unmount());global.fetch=originalFetch;URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;click.mockRestore();}
});
test('a refused download shows a useful error and creates no local file',async()=>{
 global.IS_REACT_ACT_ENVIRONMENT=true;const container=document.createElement('div'),root=createRoot(container),originalFetch=global.fetch;
 global.fetch=jest.fn(async()=>({ok:false,status:401}));
 try{
  act(()=>root.render(<CallOutcomeTimeline call={{id:11,intakeReport:{fields:[],events:[],audit:{findings:[]}},auditPaths:{json:'/api/admin/calls/11/audit?format=json'}}}/>));
  await act(async()=>container.querySelectorAll('button')[1].click());expect(container.querySelector('[role="alert"]').textContent).toContain('Sign in again');
 }finally{act(()=>root.unmount());global.fetch=originalFetch;}
});

test('private call details put an evidence-backed failure ahead of routine flags',()=>{
 global.IS_REACT_ACT_ENVIRONMENT=true;
 const container=document.createElement('div'),root=createRoot(container);
 const report={generatedAt:'2030-01-01T12:00:00Z',fields:[],events:[],telegram:{},audit:{
  status:'needs_attention',spokenEvents:6,backendExchanges:3,findings:[],
  guardrails:{counts:{pass:2,fail:1,review:1,unknown:22,na:30},needsReview:true,
   top:{id:'GR-07.1',title:'Safety',reason:'The agent continued intake.',expected:'Give safety guidance immediately.'}}
 }};
 try {
  act(()=>root.render(<CallOutcomeTimeline call={{id:1,status:'COMPLETED',intakeReport:report}}/>));
  const issue=container.querySelector('.call-guardrail-review');
  expect(issue.textContent).toContain('GR-07.1');
  expect(issue.textContent).toContain('Give safety guidance immediately.');
  expect(issue.textContent).toContain('22 missing evidence');
  expect(issue.querySelectorAll('button,a,input')).toHaveLength(0);
 } finally {act(()=>root.unmount());}
});
