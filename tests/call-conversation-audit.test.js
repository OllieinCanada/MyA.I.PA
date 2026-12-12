'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const audit=require('../server/callConversationAudit'),report=require('../server/postCallIntakeReport');
const record=require('../server/testoneRequestRecord'),{TARGET,MODE}=require('../server/testoneTextConsent');
const {createDispatchStub}=require('../scripts/stub-notification-dispatch');
function fixture(){
 const gate=createDispatchStub(),now=Date.now(),call={id:'synthetic-complete-audit',...TARGET,startedAt:new Date(now-20000).toISOString(),customer:{number:'+19055550102'}};
 const context={...TARGET,businessName:'Synthetic Electric',from:'+19055550100',owner:'+19055550101',eligible:true,textPermissionMode:MODE,requestRecordMode:true};
 const rows=[{role:'bot',message:'Can the team call you back on this number?',time:now-16000,endTime:now-15000},{role:'user',message:'Yes, you may.',time:now-14000,endTime:now-13000},
  {role:'user',message:"My ceiling fan isn't working.",time:now-11000,endTime:now-10000}];
 const message={type:'tool-calls',timestamp:now,call,artifact:{messages:rows},toolCallList:[]};
 let rev=0,seq=0;
 async function run(fields,{action='update',reply,resultTransform,contextOverride=context,auth=true}={}){
  const tool={id:'audit-op-'+(++seq),name:record.TOOL,parameters:{action,expectedRevision:rev,fields}};message.toolCallList=[tool];message.timestamp=Date.now();
  let result=reply||await record.execute({prisma:gate.db,authenticated:true,message,toolCall:tool,readContext:async()=>structuredClone(context),env:{SMS_AUTOMATIC_NOTIFICATION_ENABLED:'true',SMS_NOTIFICATION_DISPATCH_ENABLED:'true'}});
  if(resultTransform)result=resultTransform(result);
  if(result.ok)rev=result.revision;
  const captured=await audit.captureExchange({prisma:gate.db,authenticated:auth,message,results:[{toolCallId:tool.id,result:JSON.stringify(result)}],businessId:57,context:contextOverride});
  return{result,captured,tool};
 }
 const journal=()=>gate.rows.get(audit.keyFor(call.id))?.data;
 const build=async()=>report.buildReport({...call,artifact:{messages:rows},status:'ended'},{prisma:gate.db,businessId:57});
 return{gate,now,call,context,rows,message,run,journal,build};
}
const fields={name:'Synthetic Caller',requestType:'repair',jobDetails:"My ceiling fan isn't working.",streetAddress:'1 Fictional Street',city:'Sampletown',pricingDiscussed:false,safetyConcern:'none'};
test('records original user/tool input, actual result and a separately read scoped database snapshot',async()=>{
 const f=fixture(),x=await f.run(fields);assert.equal(x.result.ok,true);assert.equal(x.captured.state,'captured');
 const c=f.journal().captures[0];assert.equal(c.arguments.fields.city,'Sampletown');assert.equal(c.result.fields.jobDetails,fields.jobDetails);assert.equal(c.database.fields.city,'Sampletown');assert.equal(c.database.revision,1);
 assert.notEqual(c.database.source,'Tool acknowledgement');assert.ok(c.intakeSchema.properties.fields.properties.city);
 const r=await f.build(),file=report.exportAudit({id:11,businessId:57,toolCallSummary:{intakeReport:r},caller:{phone:f.call.customer.number},lead:{businessId:57,summary:'Saved lead summary'}});
 assert.equal(file.wordTestCases[0].callerInput,"My ceiling fan isn't working.");assert.equal(file.wordTestCases[0].saved.fields.city,'Sampletown');
 assert.ok(file.findings.some(x=>x.code==='SAVE_DATABASE_VERIFIED'&&x.status==='pass'));assert.ok(file.findings.some(x=>x.code==='KNOWN_FIXTURE_INTENT_SAVED'));
 assert.equal(file.wordTestCases[0].savedChanges[0].beforeKnown,false);assert.equal(file.savedRecords.lead.summary,'Saved lead summary');
 assert.match(report.renderAuditMarkdown(file),/Original backend exchanges and saved variables/);
});
test('persistent timing and clarification state survive in the file alongside returned next-question guidance',async()=>{
 const f=fixture();f.context.timingQuestionsMode=true;f.context.intakeRecoveryMode=true;await f.run(fields);
 assert.equal(f.journal().captures[0].database.controlState.timing.preferredStartDate,'not_asked');
 f.rows.push({role:'bot',message:record.TIMING_QUESTIONS.preferredStartDate},{role:'user',message:'Next week.'});await f.run({preferredStartDate:'Next week.'});
 const c=(await f.build()).audit.captures.at(-1);assert.equal(c.database.controlState.timing.preferredStartDate,'answered');assert.equal(c.database.controlState.intakeRecoveryMode,true);assert.ok(c.database.controlState.verifiedJob);
});
test('a known clear callback assent returning false is flagged even though saving other fields succeeded',async()=>{
 const f=fixture();f.rows.pop();const x=await f.run({name:'Synthetic Caller'},{resultTransform:result=>({...result,callbackNumberConfirmed:false})});assert.equal(x.result.callbackNumberConfirmed,false,'The injected bad acknowledgement tests the auditor independently of the parser fix');
 const a=(await f.build()).audit;assert.ok(a.findings.some(c=>c.code==='CLEAR_CALLBACK_ASSENT_UNRECOGNIZED'&&c.status==='fail'));assert.ok(a.findings.some(c=>c.code==='INTAKE_INCOMPLETE_AT_END'));
});
test('unsupported field rejection preserves the exact attempted alias and explains the schema failure',async()=>{
 const f=fixture();await f.run({callbackNumber:'+19055550102'});const file=await f.build();
 assert.equal(file.audit.captures[0].arguments.fields.callbackNumber,'+19055550102');assert.equal(file.audit.captures[0].result.errorCode,'notification_record_arguments_invalid');
 const flag=file.audit.findings.find(x=>x.code==='UNSUPPORTED_INTAKE_FIELD');assert.equal(flag.status,'fail');assert.match(flag.why,/not intake write fields/);
 assert.equal(file.audit.captures[0].database,null,'A failed request is not an independently observed save');
});
test('same-revision acknowledgement/database divergence is a failure, not a successful save',async()=>{
 const f=fixture();await f.run(fields);await f.run({}, {reply:{ok:true,revision:1,fields:{...fields,city:'Wrong acknowledgement'}}});
 assert.ok((await f.build()).audit.findings.some(x=>x.code==='ACK_DATABASE_MISMATCH'&&x.status==='fail'));
});
test('the exact original missing-answer history is retained beside later final caller speech',async()=>{
 const f=fixture();f.rows.push({role:'bot',message:'When would you prefer a callback?',time:Date.now()-1000});
 await f.run({bestCallbackTime:'Five thirty'}, {reply:{ok:false,errorCode:'notification_record_timing_answer_unproven'}});
 f.rows.push({role:'user',message:'Sometime around five thirty.',time:Date.now()+1000});
 const file=(await f.build()).audit,capture=file.captures[0],lookup=new Map(file.frames.map(x=>[x.id,x]));
 assert.equal(lookup.get(capture.inputHistory.at(-1)).role,'assistant');assert.equal(file.providerEvents.at(-1).text,'Sometime around five thirty.');
 assert.ok(file.findings.some(x=>x.code==='ANSWER_ABSENT_FROM_TOOL_HISTORY'&&x.status==='review'));
});
test('multiple questions and repeated questions after replies are review flags with evidence references',async()=>{
 const f=fixture();f.rows.push({role:'bot',message:'What city? What time?'},{role:'user',message:'Sampletown, after six.'},{role:'bot',message:'What city? What time?'});
 const a=(await f.build()).audit;assert.ok(a.findings.some(x=>x.code==='MULTIPLE_QUESTIONS'&&x.status==='review'));assert.ok(a.findings.some(x=>x.code==='REPEATED_QUESTION_AFTER_REPLY'));
});
test('known ceiling-fan work being asked again and invented bare-fixture intent are inspectable review cases',async()=>{
 const f=fixture();f.rows.push({role:'bot',message:'Is this an installation or repair? What is wrong with it?'});assert.ok((await f.build()).audit.findings.some(x=>x.code==='KNOWN_WORK_ASKED_AGAIN'));
 const g=fixture();g.rows.at(-1).message='Ceiling fan.';await g.run(fields);assert.ok((await g.build()).audit.findings.some(x=>x.code==='BARE_FIXTURE_WITH_UNPROVEN_WORK'));
});
test('accepted final permission with no observed sending request is flagged without inventing a provider attempt',async()=>{
 const f=fixture();f.rows.push({role:'bot',message:'Ceiling fan repair in Sampletown. May I text the business these details and send you a confirmation?'},{role:'user',message:'Yes, you may.'});
 const a=(await f.build()).audit;assert.ok(a.findings.some(x=>x.code==='APPROVAL_WITHOUT_SEND_REQUEST'&&x.status==='review'));assert.equal(a.captures.length,0);
});
test('requested versus saved revisions retain changes and do not rewrite earlier evidence',async()=>{
 const f=fixture();await f.run(fields);f.rows.push({role:'user',message:'Actually, the city is New Example.'});await f.run({city:'New Example'});
 const file=report.exportAudit({id:11,businessId:57,toolCallSummary:{intakeReport:await f.build()}}),change=file.wordTestCases[1].savedChanges.find(x=>x.field==='city');
 assert.equal(change.before,'Sampletown');assert.equal(change.after,'New Example');assert.equal(file.wordTestCases[0].saved.fields.city,'Sampletown');
});
test('journal replay is deduped; wrong identity, wrong tenant, stale and unauthenticated requests cannot append',async()=>{
 const f=fixture();await f.run(fields);const original=structuredClone(f.journal());
 await audit.captureExchange({prisma:f.gate.db,authenticated:true,message:f.message,results:[{toolCallId:f.message.toolCallList[0].id,result:JSON.stringify(original.captures[0].result)}],businessId:57,context:f.context});assert.equal(f.journal().captures.length,1);
 for(const kind of ['tenant','caller','auth','stale']){
  const message=structuredClone(f.message);if(kind==='caller')message.call.customer.number='+19055550999';if(kind==='stale')message.timestamp-=61000;
  const x=await audit.captureExchange({prisma:f.gate.db,authenticated:kind!=='auth',message,results:[],businessId:kind==='tenant'?99:57,context:f.context});assert.notEqual(x.state,'captured');assert.equal(f.journal().captures.length,1);
 }
});
test('unavailable capture is passive and an observed handler exception is retained as unknown',async()=>{
 const f=fixture();const result=await f.run(fields);f.gate.db.runtimeStore.update=async()=>{throw Error('Synthetic database failure');};
 const x=await audit.captureExchange({prisma:f.gate.db,authenticated:true,message:f.message,results:[],businessId:57,context:f.context});assert.equal(x.state,'unavailable');assert.equal(result.result.ok,true);
 const g=fixture();g.message.toolCallList=[{id:'failed-tool',name:'synthetic_tool',parameters:{city:'Sampletown'}}];
 await audit.captureExchange({prisma:g.gate.db,authenticated:true,message:g.message,results:[],businessId:57,failure:{code:'SYNTHETIC_FAILURE',outcome:'unknown'}});
 const a=(await g.build()).audit;assert.equal(a.captures[0].handlerFailure.code,'SYNTHETIC_FAILURE');assert.ok(a.findings.some(x=>x.code==='BACKEND_RESULT_UNAVAILABLE'));
});
test('transport secrets and system prompts are excluded while actual caller and tool values are retained',async()=>{
 const f=fixture();f.rows.unshift({role:'system',message:'Private prompt must not be exported'});
 f.message.toolCallList=[{id:'credential-test',name:'synthetic_tool',parameters:{city:'Sampletown',apiKey:'inert-sensitive-key',headers:{Authorization:'Bearer inert-secret'}}}];
 await audit.captureExchange({prisma:f.gate.db,authenticated:true,message:f.message,results:[{toolCallId:'credential-test',result:JSON.stringify({ok:false,error:'Bearer inert-secret',password:'inert-pass'})}],businessId:57});
 const a=(await f.build()).audit,s=JSON.stringify(a);for(const v of ['inert-sensitive-key','inert-secret','inert-pass','Private prompt must not be exported'])assert.ok(!s.includes(v),v);
 assert.ok(s.includes('Sampletown'));assert.equal(a.policyReferences.length,1);assert.ok(a.redacted>0);
});
test('serialized and malformed wire argument strings cannot bypass credential redaction',()=>{
 const state={clipped:false,redacted:0},wire={function:{arguments:JSON.stringify({apiKey:'inert-wire-key',nested:JSON.stringify({password:'inert-inner-password'}),city:'Sampletown'})}};
 const text=JSON.stringify(audit.scrub(wire,state));assert.ok(!text.includes('inert-wire-key'));assert.ok(!text.includes('inert-inner-password'));assert.ok(text.includes('Sampletown'));
 assert.ok(!audit.scrub('{"apiKey":"inert-broken-key',state).includes('inert-broken-key'));
});
test('historical provider-only requests can supply word-test rows while clearly lacking original backend proof',()=>{
 const call={id:'synthetic-legacy-call',artifact:{messages:[{role:'user',message:'Yes, you may.'},{role:'tool_calls',toolCalls:[{id:'legacy-tool',function:{name:'manage_testone_request',arguments:JSON.stringify({fields:{callbackNumber:'+19055550102'}})}}]},{role:'tool_call_result',toolCallId:'legacy-tool',result:{ok:false,errorCode:'notification_record_arguments_invalid'}}]}};
 const a=audit.buildAudit(call,{businessId:7}),file=audit.exportAudit({id:11,businessId:7,toolCallSummary:{intakeReport:{audit:a}}});
 assert.equal(file.wordTestCases[0].callerInput,'Yes, you may.');assert.equal(file.wordTestCases[0].saved,null);assert.match(file.wordTestCases[0].callerInputSource,/Final provider artifact only/);
 assert.ok(file.findings.some(f=>f.code==='BACKEND_INPUT_NOT_CAPTURED'));assert.ok(file.findings.some(f=>f.code==='UNSUPPORTED_INTAKE_FIELD'&&f.status==='review'));
});
test('native provider rejection-plan messages are flagged even when no backend request exists',()=>{
 const a=audit.buildAudit({artifact:{messages:[{role:'user',message:'Yes, you may.'},{role:'tool_call_result',toolCallId:'provider-blocked',result:'Tool call rejected based on configured rejection plan'}]}},{businessId:7});
 assert.ok(a.findings.some(f=>f.code==='PROVIDER_REJECTION_PLAN'&&f.status==='review'));assert.equal(a.captures.length,0);
});
test('wrapped tool calls and conflicting message envelopes retain both available histories',async()=>{
 const f=fixture();f.message.messages=[{role:'user',message:'Alternate caller words',time:f.now-5000}];
 f.message.toolCallList=[{toolCall:{id:'wrapped-tool',function:{name:'synthetic_tool',arguments:'{"city":"Sampletown"}'}}}];
 assert.equal((await audit.captureExchange({prisma:f.gate.db,authenticated:true,message:f.message,results:[{toolCallId:'wrapped-tool',result:'{"ok":true}'}],businessId:57})).state,'captured');
 const a=(await f.build()).audit,c=a.captures[0];assert.equal(c.toolCallId,'wrapped-tool');assert.equal(c.result.ok,true);assert.equal(c.arguments.city,'Sampletown');assert.ok(c.alternateInputHistory.length);assert.ok(a.findings.some(x=>x.code==='INPUT_ENVELOPES_DISAGREE'));
});
test('retention strips conversation, original arguments and saved observations from projections and downloads',async()=>{
 const f=fixture();await f.run(fields);const r=await f.build();r.expiresAt=r.audit.expiresAt='2000-01-01T00:00:00Z';
 const p=report.projectIntakeReport(r),file=report.exportAudit({id:11,businessId:57,toolCallSummary:{intakeReport:r},lead:{summary:'Sampletown'}});
 assert.equal(p.audit.valuesExpired,true);assert.equal(file.assessment.valuesExpired,true);assert.equal(file.wordTestCases.length,0);assert.ok(!JSON.stringify(file).includes('Sampletown'));
 const merged=report.mergeIntakeReports(report.stripValues(r),await f.build());assert.ok(!JSON.stringify(merged).includes('Sampletown'));
});
test('partial provider updates preserve the original exchange and expired or differently bound journals are unavailable',async()=>{
 const f=fixture();await f.run(fields);const old=await f.build(),partial=await report.buildReport({...f.call,artifact:{messages:[]}},{businessId:57});
 assert.equal(report.mergeIntakeReports(old,partial).audit.captures.length,1);assert.equal(report.mergeIntakeReports(old,partial).audit.providerEvents.length,old.audit.providerEvents.length);
 for(const change of [j=>j.expiresAt=0,j=>j.binding='different']){const j=structuredClone(f.journal());change(j);assert.equal(audit.buildAudit(f.call,{businessId:57,journal:j}).captures.length,0);}
});
test('limits are explicit and incomplete recordings never become a clean bill of health',()=>{
 const rows=Array.from({length:1300},(_,i)=>({role:i%2?'user':'bot',message:'Synthetic words '+i}));
 const a=audit.buildAudit({artifact:{messages:rows}},{businessId:57});assert.equal(a.truncated,true);assert.ok(a.findings.some(x=>x.code==='EVIDENCE_LIMIT_REACHED'));
 const empty=audit.buildAudit({transcript:'A plain transcript only.'},{businessId:57});assert.equal(audit.summary(empty).status,'evidence_incomplete');
 assert.equal(audit.eventsFrom([{role:'user',message:'Words',time:42}])[0].at,null);
});
test('oversized nested tool batches are explicitly flagged instead of silently dropping requests',()=>{
 const toolCalls=Array.from({length:51},(_,i)=>({id:'synthetic-limit-'+i,function:{name:'synthetic_tool',arguments:'{}'}}));
 const a=audit.buildAudit({artifact:{messages:[{role:'tool_calls',toolCalls}]}},{businessId:7});assert.equal(a.providerEvents.length,50);assert.equal(a.truncated,true);assert.ok(a.findings.some(x=>x.code==='EVIDENCE_LIMIT_REACHED'));
});
test('malformed speech or a corrupt journal cannot prevent normal call-report persistence',async()=>{
 const f=fixture();f.rows.push({role:'bot',message:{unexpected:'not spoken text'}});assert.ok((await f.build()).audit);
 await f.run(fields);const j=f.journal();f.gate.rows.get(audit.keyFor(f.call.id)).data={...j,captures:null};
 const built=await f.build();assert.ok(built.audit.findings.some(x=>x.code==='AUDIT_GENERATION_UNAVAILABLE'));assert.equal(built.version,1);
});
test('Telegram includes objective flags without copying caller phrases, variables or tool errors',async()=>{
 const f=fixture();await f.run({callbackNumber:'+19055550102'});const notice=report.telegramNotice({id:11,businessId:57,toolCallSummary:{intakeReport:await f.build()}},'https://example.test/#/admin?tab=calls');
 assert.match(notice.text,/UNSUPPORTED_INTAKE_FIELD/);for(const v of ['+19055550102',"My ceiling fan isn't working.",'notification_record_arguments_invalid'])assert.ok(!notice.text.includes(v));
});
