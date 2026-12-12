'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {buildIntakeReport:build,mergeIntakeReports:merge,projectIntakeReport:project,stripValues,telegramNotice,queueReportAlert,redactExpiredReports}=require('../server/postCallIntakeReport');
const {mergeToolSummaries}=require('../server/callNotificationEvidence');
const start='2030-01-01T12:00:00Z';
const request=(id,fields,extra={})=>({role:'tool_calls',secondsFromStart:10,toolCalls:[{id,function:{name:'manage_testone_request',arguments:JSON.stringify({action:'update',expectedRevision:0,fields,...extra})}}]});
const response=(id,result,extra={})=>({role:'tool_call_result',toolCallId:id,result:JSON.stringify(result),secondsFromStart:11,...extra});
const call=messages=>({id:'fictional-call',startedAt:start,artifact:{messages}});
const fixture=()=>build(call([request('one',{city:'Sampletown',jobDetails:'Replace fictional light'}),response('one',{ok:true,revision:1,fields:{city:'Sampletown',jobDetails:'Replace fictional light'}}),request('two',{bestCallbackTime:'5:30'}),response('two',{ok:false,errorCode:'notification_record_timing_answer_unproven'})]),{now:Date.parse(start)});
test('separates acknowledged writes, failed requested values and unknown fields; never invents commit times',()=>{
 const r=project(fixture());const city=r.fields.find(f=>f.key==='city'),timing=r.fields.find(f=>f.key==='bestCallbackTime');
 assert.equal(city.state,'confirmed');assert.equal(city.value,'Sampletown');assert.equal(city.timeKind,'Write acknowledged');assert.equal(city.at,'2030-01-01T12:00:11.000Z');
 assert.equal(timing.state,'save_unconfirmed');assert.equal(timing.value,'5:30');assert.equal(timing.errorCode,'notification_record_timing_answer_unproven');assert.equal(r.fields.find(f=>f.key==='callbackNumber').state,'unknown');
 assert.match(r.timing,/not database commit/);
});
test('empty artifact arrays do not hide a populated provider message envelope',()=>{
 const messages=[request('x',{city:'Example'}),response('x',{ok:true,revision:1,fields:{city:'Example'}})];
 const r=build({startedAt:start,artifact:{messages:[]},messages});assert.equal(project(r).fields.find(f=>f.key==='city').state,'confirmed');
});
test('inspect is observation, not write; unmatched responses and spoken assurances are not saves',()=>{
 const r=project(build(call([request('inspect',{}, {action:'inspect'}),response('inspect',{ok:true,revision:2,fields:{city:'Example'}}),response('orphan',{ok:true,revision:99,fields:{name:'Never export'}}),{role:'bot',message:'I saved your name.'}])));
 assert.equal(r.fields.find(f=>f.key==='city').timeKind,'Record observed');assert.equal(r.fields.find(f=>f.key==='name').state,'unknown');
});
test('requires a matching revision increment to call an update a write',()=>{
 const r=build(call([request('x',{city:'Example'}),response('x',{ok:true,revision:4,fields:{city:'Example'}})]));assert.equal(r.events[0].state,'record_observed');
});
test('partial late events preserve evidence and per-call alert marker while new higher revisions enrich values',()=>{
 const old={...fixture(),telegram:{state:'queued'}},empty=build(call([]));
 const combined=mergeToolSummaries({count:1,toolCallIds:['one'],intakeReport:old},{count:0,intakeReport:empty});
 assert.equal(combined.intakeReport.events.length,2);assert.equal(combined.intakeReport.telegram.state,'queued');
 const late=build(call([request('three',{city:'New example'},{expectedRevision:1}),response('three',{ok:true,revision:2,fields:{city:'New example'}})]));
 assert.equal(project(merge(combined.intakeReport,late)).fields.find(f=>f.key==='city').value,'New example');
});
test('sparse report enrichment cannot erase legacy notification acceptance evidence',()=>{
 const old={count:1,results:[{name:'send_call_summaries_example',ok:true,owner:{sent:true,messageIdSet:true}}]};
 const next={count:0,results:[{name:'send_call_summaries_example',ok:false}],intakeReport:fixture()};
 const merged=mergeToolSummaries(old,next);assert.deepEqual(merged.results,old.results);assert.equal(merged.intakeReport.events.length,2);
});
test('expiry removes all values while preserving statuses, errors, revision and event times',()=>{
 const r={...fixture(),expiresAt:'2030-01-01T13:00:00Z'};
 const p=project(r,{now:Date.parse('2030-01-01T14:00:00Z')});assert.equal(p.valuesExpired,true);assert.equal(p.fields.find(f=>f.key==='city').state,'confirmed');assert.equal(p.fields.find(f=>f.key==='bestCallbackTime').state,'save_unconfirmed');assert.ok(!JSON.stringify(p).includes('Sampletown'));
 assert.ok(!JSON.stringify(merge(stripValues(r),fixture())).includes('Sampletown'),'a late event must not rehydrate expired values');
 assert.ok(!JSON.stringify(project(r,{showValues:false})).includes('Sampletown'));
});
test('limits arrays, fields and value length and excludes prompts, credentials and arbitrary tool payloads',()=>{
 const messages=[request('x',{city:'x'.repeat(3000),secret:'do-not-copy'}),response('x',{ok:true,revision:1,fields:{city:'x'.repeat(3000),secret:'do-not-copy'},instruction:'do-not-copy'})];
 const r=build(call(messages));assert.equal(r.events[0].confirmed.city.length,1600);assert.ok(!JSON.stringify(r).includes('do-not-copy'));
 assert.equal(build(call(Array.from({length:1001},()=>({role:'system',message:'do-not-copy'})))).truncated,true);
});
test('ambiguous numeric time never becomes a fabricated absolute timestamp',()=>{
 const r=build(call([request('x',{}),response('x',{ok:false},{secondsFromStart:undefined,time:42})]));assert.equal(r.events[0].at,null,'A request timestamp is not a response timestamp');
 const q=request('x',{});delete q.secondsFromStart;assert.equal(build(call([q,response('x',{ok:false},{secondsFromStart:undefined,time:42})])).events[0].at,null);
});
test('Telegram contains metadata and a protected destination, never caller values or raw tool errors',()=>{
 const notice=telegramNotice({id:1,businessId:7,caller:{phone:'+15555550123'},toolCallSummary:{intakeReport:fixture()}},'https://example.test/#/admin?tab=calls');
 for(const secret of ['Sampletown','5:30','Replace fictional light','+15555550123','notification_record_timing_answer_unproven'])assert.ok(!notice.text.includes(secret));
 assert.match(notice.text,/Fields confirmed by intake: 2/);assert.match(notice.text,/Rejected intake steps: 1/);
});
function database(){let row={id:1,businessId:7,externalProvider:'vapi',toolCallSummary:{intakeReport:fixture()}},queue=[];let fail=false,conflict=false;
 const db={call:{findFirst:async({where})=>where.businessId===row.businessId&&where.id===row.id?structuredClone(row):null,updateMany:async({where,data})=>{if(conflict)return {count:0};assert.deepEqual(where.toolCallSummary.equals,row.toolCallSummary);row={...row,...structuredClone(data)};return {count:1};},findMany:async()=>[structuredClone(row)]},
 telegramOutboxMessage:{findUnique:async({where})=>queue.find(r=>r.dedupeHash===where.dedupeHash)||null,count:async()=>0,create:async({data})=>{if(fail)throw Error('Synthetic queue failure');queue.push(data);return data;}},
 $transaction:async fn=>{const before=structuredClone(row),size=queue.length;try{return await fn(db);}catch(e){row=before;queue.length=size;throw e;}}};
 return {db,row:()=>row,queue,fail:()=>{fail=true;},conflict:()=>{conflict=true;}};
}
const alertArgs=f=>({prisma:f.db,callId:1,businessId:7,configured:true,adminUrl:'https://example.test/#/admin?tab=calls'});
test('terminal alert is atomic and permanently deduped even after outbox receipt deletion',async()=>{
 const f=database();await queueReportAlert(alertArgs(f));assert.equal(f.queue.length,1);f.queue.length=0;
 await queueReportAlert(alertArgs(f));assert.equal(f.queue.length,0);assert.equal(f.row().toolCallSummary.intakeReport.telegram.state,'queued');
});
test('queue failure rolls marker back and a conflicting update cannot publish a stale alert',async()=>{
 for(const setup of ['fail','conflict']){const f=database();f[setup]();await assert.rejects(queueReportAlert(alertArgs(f)));assert.equal(f.queue.length,0);assert.equal(f.row().toolCallSummary.intakeReport.telegram,undefined);}
});
test('missing channel or wrong tenant never queues a report',async()=>{
 const f=database();assert.equal((await queueReportAlert({...alertArgs(f),configured:false})).state,'not_configured');
 assert.equal((await queueReportAlert({...alertArgs(f),businessId:9})).state,'unavailable');assert.equal(f.queue.length,0);
});
test('retention cleanup uses a compare-and-swap so concurrent call enrichment is preserved',async()=>{
 const f=database();f.row().toolCallSummary.intakeReport.expiresAt='2000-01-01T00:00:00Z';assert.equal(await redactExpiredReports({prisma:f.db}),1);assert.equal(f.row().toolCallSummary.intakeReport.containsValues,false);assert.ok(!JSON.stringify(f.row()).includes('Sampletown'));
});
