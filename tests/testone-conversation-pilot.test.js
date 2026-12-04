'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {TARGET,MARKER,TOOL_NAME,END_CALL_ID,POLICY,patchFor,run}=require('../scripts/testone-conversation-pilot');
const {automaticSummaryToolDefinition}=require('../server/automaticCallNotifications');
const {operate}=require('../scripts/run-testone-conversation-pilot');
const {confirmationConversationPolicy}=require('../server/confirmationConversationPolicy');
const {assessConfirmationHistory}=require('../server/callConfirmation');
const {normalizeCombinedConfirmation}=require('../server/combinedCallConfirmation');
const release='a'.repeat(40);
function fixture(){
 const original={id:TARGET.assistantId,firstMessage:'Existing greeting and recording notice.',voice:{provider:'fixture',voiceId:'existing'},server:{url:'https://existing.invalid'},model:{provider:'openai',model:'gpt-4o',temperature:0.2,toolIds:[END_CALL_ID],tools:[{id:END_CALL_ID},automaticSummaryToolDefinition(TOOL_NAME)],messages:[{role:'system',content:'Business facts: Synthetic Electric; visit $123.45; labour $65.50; selected free quotes.\n## MYAIPA CONFIRMED SERVICE INTAKE\n'+confirmationConversationPolicy('automatic')+'\n## END MYAIPA CONFIRMED SERVICE INTAKE\n## MYAIPA AUTOMATIC CONFIRMATION\n'+confirmationConversationPolicy('automatic')+'\n## END MYAIPA AUTOMATIC CONFIRMATION'}]}};
 let live=structuredClone(original);const writes=[],backups=[],publications=[];const signup={businessId:TARGET.businessId,signupAttemptId:'fixture-signup',vapiAssistantId:TARGET.assistantId,vapiPhoneNumberId:TARGET.phoneNumberId,twilioPhoneNumber:TARGET.number,agentRouteBindingMode:'trial-gate'};
 const f={original,signup,writes,backups,publications,calls:[{status:'ended'}],phone:{id:TARGET.phoneNumberId,number:TARGET.number,server:{url:'https://api.myaipa.ca/api/webhooks/voice'}},publicationOk:true,release};
 f.io={admin:async(path,options)=>{
  if(path==='/api/health/ready')return{ok:true,releaseCommit:f.release};
  if(path==='/api/admin/signups')return{signups:f.signups||[signup]};
  if(path==='/api/admin/vapi/refresh-trial-snapshot'){
   assert.deepEqual(Object.keys(options.body).sort(),['businessId','signupAttemptId','assistantId','phoneNumberId','expectedFingerprint','expectedPromptHash','apply'].sort());publications.push(options.body);
   if(!f.publicationOk)throw Error('fixture publication denied');
   return{ok:true,mode:options.body.apply?'trial-gate':'dry-run',refreshed:options.body.apply};
  }throw Error('Unexpected admin endpoint');
 },api:async(path,options)=>{
  if(path.startsWith('/call?'))return f.calls;
  if(path==='/phone-number/'+TARGET.phoneNumberId)return structuredClone(f.phone);
  if(path==='/assistant/'+TARGET.assistantId){
   if(options){assert.equal(options.method,'PATCH');writes.push(options);live={...live,model:{...live.model,...options.body.model}};}
   return structuredClone(live);
  }throw Error('Unexpected provider endpoint');
 }};
 f.preview=()=>run({io:f.io,release});
 f.apply=async digest=>run({io:f.io,release,action:'apply',expectedDigest:digest,saveBackup:async b=>backups.push(b)});
 return f;
}
test('patch preserves business facts, voice, greeting, tools and model; only known policies change',()=>{
 const f=fixture(),before=structuredClone(f.original),patch=patchFor(before);
 assert.deepEqual(before,f.original);assert.deepEqual(Object.keys(patch),['model']);assert.deepEqual(patch.model.toolIds,before.model.toolIds);
 assert.equal(patch.model.model,before.model.model);assert.equal(patch.model.temperature,0.2);
 assert.deepEqual(patch.model.tools[0].function.parameters,before.model.tools[1].function.parameters);
 assert.equal(patch.model.tools[0].function.name,TOOL_NAME);
 assert.match(patch.model.messages[0].content,/visit \$123\.45; labour \$65\.50/);
 assert.equal(patch.model.messages[0].content.split(MARKER).length,3);
 assert.doesNotMatch(patch.model.messages[0].content,/ONE RECAP AND TEXT PERMISSION/);
});
for(const mutate of [a=>a.id='other',a=>a.model.messages.push({role:'system',content:'custom'}),a=>a.model.messages[0].content='unknown',a=>a.model.tools.push({type:'function'}),a=>a.model.toolIds=[]])test('unknown identity, policy or tool layout refuses before mutation',()=>{
 const f=fixture();mutate(f.original);assert.throws(()=>patchFor(f.original));assert.equal(f.writes.length,0);
});
test('preview is read-only and gives exact candidate digest',async()=>{
 const f=fixture(),p=await f.preview();assert.equal(p.status,'preview');assert.match(p.digest,/^[a-f0-9]{64}$/);assert.equal(f.writes.length,0);assert.equal(f.publications.length,1);assert.equal(f.publications[0].apply,false);
});
test('apply backs up, changes one existing model, and publishes verified protected snapshot',async()=>{
 const f=fixture(),p=await f.preview(),r=await f.apply(p.digest);assert.equal(r.status,'applied');assert.equal(r.liveConversationVerified,false);assert.equal(r.messagesSent,0);assert.equal(f.writes.length,1);assert.equal(f.backups.length,1);assert.equal(f.publications.at(-1).apply,true);assert.equal(f.backups[0].target.assistantId,TARGET.assistantId);
});
test('wrong preview digest prevents provider writes',async()=>{
 const f=fixture();await assert.rejects(f.apply('b'.repeat(64)),/PILOT_PLAN_CHANGED/);assert.equal(f.writes.length,0);assert.equal(f.backups.length,0);
});
for(const condition of ['active','incomplete','phone','shared','closed','release','publication'])test('publication preconditions refuse '+condition,async()=>{
 const f=fixture();if(condition==='active')f.calls=[{status:'in-progress'}];if(condition==='incomplete')f.calls=Array.from({length:100},()=>({status:'ended'}));if(condition==='phone')f.phone.number='+15555550100';if(condition==='shared')f.signups=[f.signup,{...f.signup}];if(condition==='closed')f.signup.archivedAt='2026-01-01';if(condition==='release')f.release='b'.repeat(40);if(condition==='publication')f.publicationOk=false;
 await assert.rejects(f.preview());assert.equal(f.writes.length,0);
});
test('concurrent model edit after encrypted backup prevents PATCH',async()=>{
 const f=fixture(),p=await f.preview();await assert.rejects(run({io:f.io,release,action:'apply',expectedDigest:p.digest,saveBackup:async()=>{f.signup.signupAttemptId='changed';}}),/PILOT_PLAN_CHANGED/);assert.equal(f.writes.length,0);
});
test('missing durable backup prevents provider PATCH',async()=>{
 const f=fixture(),p=await f.preview();await assert.rejects(run({io:f.io,release,action:'apply',expectedDigest:p.digest,saveBackup:async()=>{throw Error('disk unavailable');}}));assert.equal(f.writes.length,0);
});
test('snapshot failure after PATCH remains failure with backup and no blind provider retry',async()=>{
 const f=fixture(),p=await f.preview(),admin=f.io.admin;f.io.admin=async(path,options)=>{if(options?.body?.apply)throw Error('snapshot unavailable');return admin(path,options);};await assert.rejects(f.apply(p.digest),/snapshot unavailable/);assert.equal(f.writes.length,1);assert.equal(f.backups.length,1);
});
for(const q of ['May I send this request to the team now?','Can I send this request to the team now?','Would you like me to send this request to the team now?'])test('short pilot permission is recognised by deployed guard: '+q,()=>{
 assert.equal(assessConfirmationHistory([{role:'assistant',content:q},{role:'user',content:'Yes, please.'}]).allowed,true);
 for(const a of ['No.','Wait.','Yes, but change the address.',"Yes, I've got",'Maybe'])assert.equal(assessConfirmationHistory([{role:'assistant',content:q},{role:'user',content:a}]).allowed,false);
});
test('actual failure shapes stay blocked; complete fresh recovery succeeds',()=>{
 const caller='+15555550102';for(const question of ['Is that right? And may I text the','Is that right? And may I text the team in 1 moment.']){
  const rows=[{role:'assistant',content:question},{role:'user',content:'Yes.'}];assert.equal(assessConfirmationHistory(normalizeCombinedConfirmation(rows,caller)).allowed,false);
  rows.push({role:'assistant',content:'Can I send this request to the team now?'});assert.equal(assessConfirmationHistory(rows).allowed,false);
  rows.push({role:'user',content:'Yes.'});assert.equal(assessConfirmationHistory(rows).allowed,true);
 }
});
test('pilot explicitly separates callback, corrections, interruption and refusal semantics',()=>{
 for(const phrase of ['A yes to the number question is NEVER a callback time','tool arguments immediately','An interrupted question stays unfinished','Respect stop, no and cancellation','Never retry an accepted, timed-out','existing business\'s relevant pricing'])assert.ok(POLICY.includes(phrase));
});
test('operator bridge refuses wrong control-plane service before reading credentials or mutating',async()=>{
 const {publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:3072,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});let requests=0;
 await assert.rejects(operate({env:{INSPECTION_PUBLIC_KEY:publicKey,RENDER_DIAGNOSTICS_API_KEY:'fixture'},fetchImpl:async()=>{requests++;return{ok:true,json:async()=>({id:'other'})};},makeClients:()=>{throw Error('must not authenticate');}}),/OPERATOR_SERVICE_CHANGED/);assert.equal(requests,1);
});
test('workflow is main-only, target is immutable, inputs never interpolate into shell',()=>{
 const text=fs.readFileSync('.github/workflows/testone-conversation-pilot.yml','utf8');assert.match(text,/github.ref == 'refs\/heads\/main'/);assert.match(text,/cancel-in-progress: false/);assert.doesNotMatch(text,/run:.*\$\{\{/);assert.doesNotMatch(text,/write-all|contents: write|pull_request_target/);
});
