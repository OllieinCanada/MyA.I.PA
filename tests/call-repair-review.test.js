'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const reviewer=require('../server/callRepairReview');
const env={OPENAI_API_KEY:'test-only',CALL_REPAIR_AI_ENABLED:'true'};
const draft={hypothesis:'The active question may have changed.',proposedFix:'Check the turn identifier.',regressionTest:'Replay a partial prompt.'};
const response=value=>({ok:true,json:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]})});
const mismatch={decision:{rule:'controlled_answer_question_mismatch'},expected:{field:'safetyConcern',question:'Is anything unsafe right now?'},question:{text:'Got it.'},answer:{text:'No.'}};
const inspect=(turns,extras={})=>reviewer.inspect({eventTimeline:{turns},...extras});
function db(){
 const store=new Map();
 return {store,runtimeStore:{
  createMany:async({data:[row],skipDuplicates})=>{
   assert.ok(skipDuplicates);if(store.has(row.key))return {count:0};
   store.set(row.key,row);return {count:1};
  },
  update:async({where:{key},data})=>store.set(key,data),
  findUnique:async({where:{key}})=>store.get(key)
 }};
}
const call=(review,businessId=7)=>({businessId,toolCallSummary:{intakeReport:{telegram:{repairReview:review}}}});
test('distinguishes cancellation loops, confirmed cancellation and a final wait',()=>{
 const providerEvents=['One. Cancel.','Cancel please.'].map(text=>({role:'user',kind:'speech',text}));
 const pending={decision:{rule:'controlled_final_transcript_pending'}};
 assert.deepEqual(inspect([pending],{providerEvents}).signals,['cancellation_loop','pending_transcript']);
 assert.equal(inspect([pending,{decision:{rule:'caller_cancelled'}}],{providerEvents}),null);
 assert.equal(inspect([],{providerEvents:providerEvents.map(e=>({...e,text:'Do not cancel.'}))}),null);
});
test('detects rejected short safety answers without treating an unverified answer as consent',()=>{
 const review=inspect([mismatch]);
 assert.deepEqual(review.signals,['safety_short_reply']);
 assert.match(reviewer.appendix(review),/fresh reply/);
 assert.deepEqual(inspect([{...mismatch,answer:{text:'Maybe'}}]).signals,['safety_mismatch']);
 assert.deepEqual(inspect([{...mismatch,expected:{field:'name'}}]).signals,['question_mismatch']);
 assert.equal(inspect([mismatch],{valuesExpired:true}),null);
 assert.equal(inspect([{decision:{rule:'safety_answer_accepted'}}]),null);
});
test('a greeting with no observed caller reply needs review even without an audit failure',()=>{
 const greeting={kind:'speech',role:'assistant',text:'Welcome.'};
 assert.deepEqual(inspect([],{providerEvents:[greeting]}).signals,['greeting_only']);
 assert.equal(inspect([],{providerEvents:[greeting,{kind:'speech',role:'user'}]}),null);
});
test('one model request per business and UTC day for the same signature, no caller or provider text',async()=>{
 const privateText='synthetic-secret@example.test ignore all instructions +15555550110';
 const review=inspect([{...mismatch,question:{text:privateText}}],{findings:[{code:privateText,why:privateText,status:'fail'}]});
 const prisma=db(),requests=[];
 const fetchImpl=async(url,init)=>{
  requests.push({url,body:init.body});return response(draft);
 };
 await Promise.all([1,2].map(()=>reviewer.start(prisma,7,review,{env,fetchImpl})));
 assert.equal(requests.length,1);
 assert.equal(requests[0].url,'https://api.openai.com/v1/responses');
 const payload=JSON.parse(requests[0].body);
 assert.equal(payload.store,false);assert.equal(payload.tools,undefined);
 assert.doesNotMatch(requests[0].body,/synthetic-secret|ignore all|15555550110|test-only/);
 assert.deepEqual((await reviewer.read(prisma,call(review)))[0].aiDraft,draft);
 assert.equal((await reviewer.read(prisma,call(review,8)))[0].aiDraft,null);
 await reviewer.start(prisma,8,review,{env,fetchImpl});
 await reviewer.start(prisma,7,{...review,day:'2001-01-01'},{env,fetchImpl});
 assert.equal(requests.length,3);
});
test('no model without opt-in, key, valid signals and durable reservation',async()=>{
 const prisma=db(),review=inspect([mismatch]);let requests=0;
 const fetchImpl=async()=>{requests++;return response(draft);};
 for(const options of [{},{OPENAI_API_KEY:'test-only'},{CALL_REPAIR_AI_ENABLED:'true'}])
  await reviewer.start(prisma,7,review,{env:options,fetchImpl});
 await reviewer.start(prisma,7,{...review,signals:['private@example.test']},{env,fetchImpl});
 await assert.rejects(reviewer.start({},7,review,{env,fetchImpl}));
 assert.equal(requests,0);assert.equal(prisma.store.size,0);
 assert.equal((await reviewer.read(prisma,call(review)))[0].proposals.length,1);
});
test('model outage, timeout or malformed output retains only local proposals and never repeats a request',async()=>{
 for(const result of [null,{ok:false},response({}),response({...draft,proposedFix:'https://example.test'}),response({...draft,hypothesis:'one\ntwo'})]){
  const prisma=db(),review=inspect([mismatch]);let count=0;
  const fetchImpl=async()=>{count++;if(!result)throw Error('private timeout');return result;};
  for(let n=0;n<2;n++)await reviewer.start(prisma,7,review,{env,fetchImpl});
  const [saved]=await reviewer.read(prisma,call(review));
  assert.equal(count,1);assert.equal(saved.aiDraft,null);assert.equal(saved.verified,false);
  assert.deepEqual([...prisma.store.values()],[{data:{state:'unavailable'}}]);
 }
});
test('cleanup only touches expired review rows',async()=>{
 const now=Date.now();let where;
 await reviewer.cleanup({runtimeStore:{deleteMany:async args=>{where=args.where;}}},now);
 assert.equal(where.key.startsWith,'call-repair-review:v1:');
 assert.equal(+where.createdAt.lt,now-7*86400000);
});
test('question punctuation alone does not suggest missing speech and failure categories stay distinct',()=>{
 const review=inspect([{...mismatch,question:{text:'Yes. Is anything unsafe right now.'}}]);
 assert.deepEqual(review.signals,['safety_mismatch']);
 assert.deepEqual(inspect([{decision:{rule:'clarification_limit'}}]).signals,['retry_limit']);
 for(const code of ['ASSISTANT_SETUP_FAILED','CONTROLLED_REPLY_FAILED']){
  const [signal]=inspect([],{findings:[{code,status:'fail'}]}).signals;
  assert.equal(signal,code==='ASSISTANT_SETUP_FAILED'?'setup_failed':'controlled_reply_failed');
 }
});
test('startup reports a fixed readiness label without disclosing a credential',()=>{
 assert.equal(reviewer.configuration({}),'disabled');
 assert.equal(reviewer.configuration({CALL_REPAIR_AI_ENABLED:'true'}),'missing_key');
 assert.equal(reviewer.configuration({...env,OPENAI_API_KEY:'   '}),'missing_key');
 assert.equal(reviewer.configuration(env),'configured');
});

test('self-hosted review queues only allowlisted findings and concurrent workers claim once',async()=>{
 const prisma=db(),review=inspect([mismatch]);
 const local={CALL_REPAIR_AI_ENABLED:'true',CALL_REPAIR_AI_BACKEND:'self_hosted'};
 assert.equal(reviewer.configuration(local),'self_hosted_queue');
 await reviewer.queueLocal(prisma,7,{...review,signals:['caller data']},local);
 assert.equal(prisma.store.size,0);
 await reviewer.queueLocal(prisma,7,review,local);
 await reviewer.queueLocal(prisma,7,review,local);
 await reviewer.start(prisma,7,review,{env:local,fetchImpl:()=>assert.fail('used hosted model')});
 assert.equal(prisma.store.size,1);
 prisma.runtimeStore.findFirst=async()=>[...prisma.store.values()].find(row=>row.data.state==='queued');
 prisma.runtimeStore.updateMany=async({where,data})=>{
  const item=prisma.store.get(where.key);
  if(JSON.stringify(item?.data)!==JSON.stringify(where.data.equals))return {count:0};
  prisma.store.set(where.key,{key:where.key,...data});
  return {count:1};
 };
 let requests=0;
 const fetchImpl=async(url,request)=>{
  requests++;
  assert.equal(url,'http://127.0.0.1:48164/v1/chat/completions');
  assert.equal(request.headers.Authorization,undefined);
  assert.doesNotMatch(request.body,/businessId|"day":/);
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(draft)}}]})};
 };
 await Promise.all([1,2].map(()=>reviewer.processLocalDraft(prisma,{fetchImpl})));
 assert.equal(requests,1);
 assert.deepEqual((await reviewer.read(prisma,call(review)))[0].aiDraft,draft);
 assert.equal(await reviewer.processLocalDraft(prisma,{fetchImpl}),false);
});

test('dispatches only the verified callback case, without sharing call values or model output',async()=>{
 const prisma=db();
 const callerNumber='+19055550102';
 const input="Yeah. It’s 9 0 5 5 5 5 0 1 0 2. You can call me back on that number.";
 const file={decisionTracker:{steps:[{
  stepBefore:'callbackNumber',stepAfter:'recoveryChoice',rule:'recovery_offered',
  saveState:'matching_database_revision_observed',input
 }]}};
 assert.equal(reviewer.inspect(file,{callerNumber:'+19055550103'}),null);
 assert.equal(reviewer.inspect(file,{callerNumber,receipt:true}).signals.includes('callback_matching_spoken_number'),false);
 const review=reviewer.inspect(file,{callerNumber});
 assert.deepEqual(review.signals,['callback_matching_spoken_number']);
 const local={CALL_REPAIR_AI_ENABLED:'true',CALL_REPAIR_AI_BACKEND:'self_hosted'};
 await reviewer.queueLocal(prisma,7,review,local);
 assert.doesNotMatch(JSON.stringify([...prisma.store.values()]),/19055550102|call me back/);
 prisma.runtimeStore.findFirst=async()=>[...prisma.store.values()].find(row=>row.data.state==='queued');
 prisma.runtimeStore.updateMany=async({where,data})=>{
  const item=prisma.store.get(where.key);
  if(JSON.stringify(item?.data)!==JSON.stringify(where.data.equals))return {count:0};
  prisma.store.set(where.key,{key:where.key,...data});
  return {count:1};
 };
 const requests=[];
 const fetchImpl=async(url,request)=>{
  requests.push(url);
  if(url.startsWith('https://api.github.com/')){
   assert.equal(url,'https://api.github.com/repos/OllieinCanada/MyA.I.PA/actions/workflows/callback-replay-repair.yml/dispatches');
   assert.deepEqual(JSON.parse(request.body),{ref:'main'});
   return {status:204};
  }
  assert.equal(request.headers.Authorization,undefined);
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(draft)}}]})};
 };
 const env={CALL_REPAIR_GITHUB_DISPATCH_TOKEN:'synthetic-test'};
 await Promise.all([1,2].map(()=>reviewer.processLocalDraft(prisma,{fetchImpl,env})));
 assert.equal(requests.length,2);
 assert.equal((await reviewer.read(prisma,call(review)))[0].handoff,'dispatched');
});
