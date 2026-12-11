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
