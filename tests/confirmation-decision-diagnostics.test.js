'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { receivedConfirmationCheck, evaluatedConfirmationCheck, projectConfirmationCheck,
  confirmationAuditRecord } = require('../server/confirmationDecisionDiagnostics');
const { assessConfirmationHistory } = require('../server/callConfirmation');
const { normalizeCombinedConfirmation, QUESTION_PREFIX } = require('../server/combinedCallConfirmation');
const number = '+19055550102';
const q = QUESTION_PREFIX + '905 555 0102?';
function check(turns, caller = number) {
  const message = { timestamp: 100000, call: { id: 'PRIVATE_CALL_ID', assistantId: 'PRIVATE_ASSISTANT',
    phoneNumberId: 'PRIVATE_PHONE_ID', customer: { number: caller } }, artifact: { messages: turns } };
  const received = receivedConfirmationCheck(message,100000);
  const rows = turns.map(r => ({ role: r.role === 'bot' ? 'assistant' : r.role, content: r.message ?? r.content ?? '' }));
  const normalized = normalizeCombinedConfirmation(rows,caller);
  const proof = assessConfirmationHistory(normalized);
  return { proof, diagnostic: evaluatedConfirmationCheck(received,normalized,proof) };
}
const pair = () => [{ role: 'bot', message: q }, { role: 'user', message: 'Yes.' }];
test('receiver metadata distinguishes missing context, history and timestamp without copying input values', () => {
  let d = receivedConfirmationCheck({},100000);
  assert.equal(d.callPresent,false); assert.equal(d.artifactState,'missing'); assert.equal(d.timestampState,'missing_or_invalid');
  for (const [timestamp,state] of [[1,'stale'],[110000,'future'],[100000,'current'],['100000','missing_or_invalid']]) {
    assert.equal(receivedConfirmationCheck({timestamp},100000).timestampState,state);
  }
  for (const [messages,state] of [[undefined,'messages_missing'],[[],'empty'],[Array(1002),'too_many']]) {
    assert.equal(receivedConfirmationCheck({artifact:{messages}},100000).artifactState,state);
  }
  const d2 = receivedConfirmationCheck({artifact:{messages:[{role:'user',message:'PRIVATE_ONE',content:'PRIVATE_TWO'},
    {role:'bot',message:{secret:'PRIVATE_OBJECT'}}]}},100000);
  assert.equal(d2.fieldConflictCount,1); assert.equal(d2.invalidContentCount,1);
  assert.equal(JSON.stringify(d2).includes('PRIVATE'),false);
});
test('an oversized artifact is counted but never traversed', () => {
  const row = new Proxy({}, { get: () => { throw Error('Must not inspect'); } });
  const d = receivedConfirmationCheck({artifact:{messages:Array(1002).fill(row)}},100000);
  assert.equal(d.inputMessageCount,1001); assert.equal(d.artifactState,'too_many');
});
test('approved pair is diagnostic evidence only, with normalization counted', () => {
  const turns = [...pair(),{role:'user',message:'Yes. That’s correct.'}];
  const original = structuredClone(turns), {proof,diagnostic:d} = check(turns);
  assert.equal(proof.allowed,true); assert.equal(d.guardAllowed,true); assert.equal(d.detail,'approved_pair');
  assert.equal(d.inputMessageCount,3); assert.equal(d.normalizedMessageCount,2);
  assert.equal(d.boundQuestionCount,1); assert.equal(d.recognizedQuestionCount,1);
  assert.deepEqual(turns,original);
});
for (const [text,kind] of [['1 moment.','numeric_one_moment'],['Give me a moment.','give_me_a_moment'],
  ['Just a moment.','just_a_moment'],['PRIVATE_FREEFORM','other']]) {
  test('records an assistant turn invalidating approval, without allowing it: '+kind, () => {
    const {proof,diagnostic:d} = check([...pair(),{role:'bot',message:text}]);
    assert.equal(proof.allowed,false); assert.equal(d.detail,'assistant_after_approval');
    assert.equal(d.pairAllowedBeforeLastTurn,true); assert.equal(d.lastAssistantKind,kind);
    assert.equal(d.lastRole,'assistant'); assert.equal(JSON.stringify(d).includes('PRIVATE'),false);
  });
}
test('accepted acknowledgement still preserves the original guard result', () => {
  const {proof,diagnostic:d} = check([...pair(),{role:'bot',message:'One moment.'}]);
  assert.equal(proof.allowed,true); assert.equal(d.lastAssistantKind,'one_moment'); assert.equal(d.detail,'approved_pair');
});
test('incomplete question, caller binding, changed details and refusal have distinct structural evidence', () => {
  const incomplete = check([{role:'bot',message:'May I text the team and send your confirmation to'},
    {role:'user',message:'Yes.'}]).diagnostic;
  assert.equal(incomplete.guardAllowed,false); assert.equal(incomplete.detail,'no_recognized_question');
  const invalidCaller = check(pair(),'').diagnostic;
  assert.equal(invalidCaller.detail,'caller_number_unavailable'); assert.equal(invalidCaller.boundQuestionCount,0);
  const wrongCaller = check(pair(),'+19055550103').diagnostic;
  assert.equal(wrongCaller.detail,'no_recognized_question'); assert.equal(wrongCaller.trustedCallerNumberValid,true);
  assert.equal(wrongCaller.permissionClauseCount,1); assert.equal(wrongCaller.boundQuestionCount,0);
  const refusal = check([{role:'bot',message:q},{role:'user',message:'No, change the address.'}]).diagnostic;
  assert.equal(refusal.detail,'refusal_correction_or_uncertainty');
  const extra = check([...pair(),{role:'user',message:'PRIVATE_CHANGED_DETAILS'}]).diagnostic;
  assert.equal(extra.detail,'additional_user_turn'); assert.equal(extra.guardAllowed,false);
  const interposed = check([...pair(),{role:'bot',message:'One moment.'},{role:'user',message:'Yes.'}]).diagnostic;
  assert.equal(interposed.detail,'additional_user_turn'); assert.equal(interposed.pairAllowedBeforeLastTurn,true);
});
test('projection is fail-closed for unknown values, free text, nested objects and oversized counters', () => {
  const p = projectConfirmationCheck({version:1,phase:'conversation_guard',detail:'PRIVATE_SECRET',
    reason:'FRESH_SEND_CONFIRMATION_REQUIRED',trustedCallerNumberValid:'PRIVATE_PHONE',
    inputMessageCount:1002,userCount:-1,assistantCount:Infinity,otherCount:0,headers:{authorization:'PRIVATE_KEY'},
    callerNumber:number,transcript:'PRIVATE_TRANSCRIPT'});
  assert.deepEqual(p,{version:1,phase:'conversation_guard',reason:'FRESH_SEND_CONFIRMATION_REQUIRED',otherCount:0});
  assert.equal(projectConfirmationCheck({version:2}),undefined);
});
test('audit correlates by hashed call/tool IDs, never serializes phone, speech, names or credentials', () => {
  const {diagnostic:d} = check([{role:'system',message:'PRIVATE_SYSTEM_KEY'},...pair(),{role:'bot',message:'PRIVATE_ADDRESS_AND_NAME'}]);
  const r = confirmationAuditRecord({...d,headers:'PRIVATE_AUTH',rawPhoneNumber:number},
    {actionAttempted:false},'PRIVATE_CALL_ID','PRIVATE_TOOL_ID');
  assert.equal(r.callReference,crypto.createHash('sha256').update('PRIVATE_CALL_ID').digest('hex'));
  assert.equal(r.toolReference,crypto.createHash('sha256').update('PRIVATE_TOOL_ID').digest('hex'));
  assert.equal(r.actionAttempted,false); assert.equal(JSON.stringify(r).includes('PRIVATE'),false);
  assert.equal(JSON.stringify(r).includes('905'),false);
  assert.equal(confirmationAuditRecord(undefined,{},'x','y'),null);
  assert.equal(confirmationAuditRecord(d,{},'x','y').actionAttempted,null);
  assert.equal(confirmationAuditRecord(d,{errorCode:'PRIVATE_PROVIDER_ERROR'},'x','y').resultCategory,'other_failure');
  assert.equal(confirmationAuditRecord(d,{errorCode:'__proto__'},'x','y').resultCategory,'other_failure');
  assert.equal(confirmationAuditRecord(d,{clarification:'CALLBACK_CORRECTION_NOT_CONFIRMED'},'x','y').resultCategory,'callback_correction_required');
});

test('temporary Testone capture encrypts the exact bounded raw and normalized tail and authenticates the call',()=>{
 const {createProtectedHistoryCapture}=require('../server/confirmationDecisionDiagnostics');
 const keys=crypto.generateKeyPairSync('rsa',{modulusLength:3072});const now=Date.now();
 const config={expiresAt:new Date(now+60000).toISOString(),publicKey:keys.publicKey.export({type:'spki',format:'pem'})};
 const capture=createProtectedHistoryCapture(config);const target=require('../server/testoneTextConsent').TARGET;
 const rows=[{role:'system',message:'SECRET SYSTEM MUST NOT BE COPIED'},...Array.from({length:6},(_,i)=>({role:i%2?'user':'bot',message:'PRIVATE TURN '+i}))];
 const message={timestamp:now,call:{id:'test-call',assistantId:target.assistantId,phoneNumberId:target.phoneNumberId,customer:{number:'+19055550123'}},artifact:{messages:rows}};
 const normalized=rows.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message+' NORMALIZED'}));
 const input={message,normalized,verifiedTestone:true,result:{actionAttempted:false,errorCode:'FRESH_SEND_CONFIRMATION_REQUIRED'},now};
 const encrypted=capture(input);assert.ok(encrypted);const serialized=JSON.stringify(encrypted);assert.equal(serialized.includes('PRIVATE'),false);assert.equal(serialized.includes('SECRET'),false);
 const secret=crypto.privateDecrypt({key:keys.privateKey,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(encrypted.encryptedKey,'base64'));
 const decipher=crypto.createDecipheriv('aes-256-gcm',secret,Buffer.from(encrypted.iv,'base64'));decipher.setAAD(Buffer.from('testone-consent-history:v1:test-call'));decipher.setAuthTag(Buffer.from(encrypted.authTag,'base64'));
 const decoded=JSON.parse(Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext,'base64')),decipher.final()]));
 assert.equal(decoded.omittedSemanticTurns,2);assert.equal(decoded.turns.length,4);assert.equal(decoded.turns[0].index,3);assert.equal(decoded.turns[0].raw.text,'PRIVATE TURN 2');assert.equal(decoded.turns[0].normalized.text,'PRIVATE TURN 2 NORMALIZED');
 assert.ok(capture(input));assert.equal(capture(input),undefined);
 for(const change of [{verifiedTestone:false},{now:now+60001},{result:{actionAttempted:true,errorCode:'FRESH_SEND_CONFIRMATION_REQUIRED'}},{result:{actionAttempted:false,errorCode:'OTHER'}},{message:{...message,call:{...message.call,assistantId:'other'}}},{message:{...message,timestamp:now-61000}}])assert.equal(createProtectedHistoryCapture(config)({...input,...change}),undefined);
 for(const id of ['second','third'])assert.ok(capture({...input,message:{...message,call:{...message.call,id}}}));
 assert.equal(capture({...input,message:{...message,call:{...message.call,id:'fourth'}}}),undefined);
 const broken=createProtectedHistoryCapture({...config,publicKey:'bad'});assert.equal(broken(input),undefined);
});
