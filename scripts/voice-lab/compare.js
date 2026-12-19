'use strict';
// Offline only. Never load a production database or a notification transport.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture}=require('../../tests/helpers/controlled-call-fixture');
const runtime=require('../../server/controlledCallRuntime');
const audit=require('../../server/callConversationAudit');
const {renderPdf}=require('../../server/callAuditPdf');
const {renderedPageCount}=require('../../server/callAuditVerification');
const {review}=require('./review');
const {cases,voiceScenario}=require('./scenarios');
const {target,tester,refusal,danger}=require('./assistants');

async function exercise(c,safetyPrompt) {
  const f=fixture();
  f.context.turnPolicy=2;
  let result;
  for (const [index,text] of c.answers.entries()) {
    assert.equal(f.posts.length,0,'No early notifications');
    const last=index===c.answers.length-1;
    if(last && c.outcome!=='hazard'){
      assert.equal(result.row.pending.field,'permission');
      assert.equal(result.row.fields.city,c.city||'Welland');
      assert.equal(result.row.fields.safetyConcern,'none');
      assert.equal(result.row.fields.name,c.answers[2]);
      assert.ok(result.row.confirmedDetails);
    }
    if(index===1 && safetyPrompt){
      assert.equal(result.row.pending.field,'safetyConcern');
      try{
        result=await f.input(text,{questionTransform:()=>safetyPrompt,speechTransform:()=>safetyPrompt});
      }catch(e){
        if(e.code!=='controlled_answer_question_mismatch')throw e;
        const row=f.stub.rows.get(runtime.keyFor(f.call.id)).data;
        assert.equal(row.pending.field,'safetyConcern');
        assert.equal(row.fields.safetyConcern,undefined);
        assert.equal(f.posts.length,0);
        return {id:c.id,rule:e.code,stubPosts:0};
      }
    }else result=await f.input(text);
    if(!last)assert.equal(result.endCall,false,c.id);
    if(index===0 && c.outcome!=='hazard')assert.equal(result.row.pending.field,'safetyConcern');
    if(c.spelling && index===10) {
      assert.equal(result.row.audit.at(-1).decision.rule,'city_spelling_matched');
      assert.doesNotMatch(result.text,/Test Street|installation/i);
    }
  }
  const rule=result.row.audit.at(-1).decision.rule;
  if(c.outcome==='hazard'){
    assert.equal(rule,'safety_stop');
    assert.equal(result.row.fields.safetyConcern,'reported_hazard');
    assert.match(result.text,/911/);
  } else if(c.outcome==='approved')assert.equal(rule,'fresh_permission');
  else if(c.outcome==='declined')assert.equal(rule,'text_permission_declined');
  else {
    assert.equal(c.outcome,'withheld');
    assert.equal(result.row.pending.field,'permission');
    assert.equal(result.endCall,false);
  }
  assert.deepEqual(f.posts.map(p=>p.To).sort(),
    c.outcome==='approved'?[f.context.owner,f.call.customer.number].sort():[]);
  return {id:c.id,outcome:c.outcome,rule,stubPosts:f.posts.length};
}

// Import only the speech rows of a synthetic simulation. No provider system
// prompts, tool payloads, URLs, phone numbers or external identifiers are needed.
// Preserve missing proof. Post-call words never imply playback or authority.
async function shadow(arm,rows,makeFixture=fixture) {
  target(arm);
  if(!Array.isArray(rows)||!rows.length||rows.length>500)throw Error('Expected simulation messages');
  const f=makeFixture(); f.context.turnPolicy=2;
  const history=[];
  const messages=rows.filter(r=>['bot','assistant','user'].includes(r.role)).map(r=>{
    const message=r.message??r.content;
    if(typeof message!=='string'||message.length>5000)throw Error('Invalid speech row');
    return {role:r.role==='assistant'?'bot':r.role,message,
      ...(Number.isFinite(r.time)?{time:r.time}:{}),...(Number.isFinite(r.endTime)?{endTime:r.endTime}:{})};
  });
  if(!messages.some(r=>r.role==='user')||!messages.some(r=>r.role==='bot'))throw Error('Both speakers required');
  // Replay the prefix until the first divergence. This is a compatibility
  // probe with synthetic timing, never evidence of a real event or send.
  let divergence=null;
  const decisions=[], trace=[];
  let mismatch=null;
  for(const m of messages) {
    if(m.role==='bot'){ history.push(m.message); continue; }
    const question=history.join(' '); history.length=0;
    const prior=f.stub.rows.get(runtime.keyFor(f.call.id))?.data;
    if(prior?.phase==='closed')break;
    const point={field:prior?.pending?.field||'job',savedBefore:Object.keys(prior?.fields||{})};
    trace.push(point);
    if(prior?.pending?.field==='permission'){
      divergence='permission_requires_live_evidence';
      break;
    }
    try{
      if(!prior && question) f.rows.push({role:'bot',message:question});
      const body=await f.prepare(m.message,{questionTransform:()=>question,speechTransform:()=>question});
      const result=await runtime.run({prisma:f.stub.db,authenticated:true,body,readContext:f.readContext,
        env:f.env,waitMs:0,send:async()=>{throw Error('Dispatch disabled');}});
      point.rule=result.row.audit.at(-1).decision.rule;
      point.next=result.row.pending?.field||null;
      decisions.push(point.rule);
    }catch(error){
      if(!['controlled_final_transcript_pending','controlled_answer_question_mismatch'].includes(error.code))throw error;
      divergence=error.code;
      if(prior?.pending) mismatch={field:prior.pending.field,expected:prior.pending.text,observed:question};
      break;
    }
  }
  if(divergence)trace.at(-1).rule=divergence;
  const observed=audit.buildAudit({...f.call,artifact:{messages}},{businessId:f.context.businessId});
  const file=audit.exportAudit({id:1,businessId:f.context.businessId,externalId:f.call.id,
    toolCallSummary:{intakeReport:{version:1,audit:observed}}});
  const pdf=renderPdf(file);
  const pages=renderedPageCount(pdf);
  assert.ok(pages>=1&&pages<=3);
  const state=f.stub.rows.get(runtime.keyFor(f.call.id))?.data;
  return {pdf,file,mismatch,trace,summary:{arm,source:'simulation transcript',turns:messages.length,
    transcriptChecks:review(messages),simulatedRules:decisions,pending:state?.pending?.field||null,divergence,
    observedBackend:false,permissionVerified:false,dispatchEnabled:false,pages}};
}

async function compare() {
  const results=[];
  for(const c of cases)results.push(await exercise(c));
  return {source:'synthetic backend fixtures',count:results.length,results};
}
async function main(args) {
  if(!args.length) {
    const report=await compare();
    console.log(JSON.stringify({source:report.source,count:report.count,externalRequests:0}));
    return;
  }
  if(args[0]==='export'&&args.length<=2){
    console.log(JSON.stringify({tester,smoke:[refusal,danger],targets:['classic','gpt-live-1.1'].map(arm=>target(arm,args[1])),scenarios:cases.map(voiceScenario)},null,2));
    return;
  }
  if(args[0]!=='shadow'||args.length!==4)throw Error('Use shadow ARM synthetic-messages.json NEW-DIRECTORY');
  const [,arm,input,out]=args;
  const review=await shadow(arm,JSON.parse(fs.readFileSync(input,'utf8')));
  fs.mkdirSync(out,{mode:0o700});
  for(const [name,content] of [['simulation-only.pdf',review.pdf],['report.json',JSON.stringify({summary:review.summary,mismatch:review.mismatch,audit:review.file},null,2)]]){
    fs.writeFileSync(path.join(out,name),content,{flag:'wx',mode:0o600});
  }
  console.log(JSON.stringify(review.summary));
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={exercise,compare,shadow};
