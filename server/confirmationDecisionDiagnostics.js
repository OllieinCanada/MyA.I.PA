'use strict';
// Fixed enums/counts only. These observations never authorize a send.
const crypto = require('node:crypto');
const { assessConfirmationHistory } = require('./callConfirmation');
const { matchesCombinedQuestion } = require('./combinedCallConfirmation');
const enums = {
  phase: ['received','conversation_guard','diagnostic_unavailable'],
  artifactState: ['missing','messages_missing','empty','too_many','present'],
  timestampState: ['missing_or_invalid','future','stale','current'],
  lastRole: ['missing','user','assistant'],
  lastAssistantKind: ['missing','empty','recognized_question','numeric_one_moment','one_moment',
    'give_me_a_moment','just_a_moment','other'],
  reason: ['not_evaluated','CURRENT_CONVERSATIONAL_PAIR','FRESH_SEND_CONFIRMATION_REQUIRED','REFUSAL_CORRECTION_OR_UNCERTAINTY'],
  detail: ['not_evaluated','approved_pair','refusal_correction_or_uncertainty','caller_number_unavailable',
    'no_recognized_question','assistant_after_approval','additional_user_turn','user_not_clear_approval','no_current_pair'],
};
const booleans = ['callPresent','assistantIdPresent','phoneNumberIdPresent','trustedCallerNumberValid',
  'guardAllowed','pairAllowedBeforeLastTurn','lastUserClearApproval'];
const counts = ['inputMessageCount','normalizedMessageCount','userCount','assistantCount','otherCount',
  'fieldConflictCount','invalidContentCount','permissionClauseCount','boundQuestionCount','recognizedQuestionCount'];
function projectConfirmationCheck(value) {
  if (!value || value.version !== 1) return undefined;
  const out = { version: 1 };
  for (const [key, allowed] of Object.entries(enums)) if (allowed.includes(value[key])) out[key] = value[key];
  for (const key of booleans) if (typeof value[key] === 'boolean') out[key] = value[key];
  for (const key of counts) if (Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 1001) out[key] = value[key];
  return out;
}
function receivedConfirmationCheck(message, now = Date.now()) {
  const rows = message?.artifact?.messages, call = message?.call;
  const hasRows = Array.isArray(rows), timestamp = message?.timestamp;
  const out = { version: 1, phase: 'received', reason: 'not_evaluated', detail: 'not_evaluated',
    callPresent: Boolean(call && typeof call === 'object'),
    assistantIdPresent: typeof call?.assistantId === 'string' && Boolean(call.assistantId),
    phoneNumberIdPresent: typeof call?.phoneNumberId === 'string' && Boolean(call.phoneNumberId),
    trustedCallerNumberValid: /^\+[1-9]\d{7,14}$/.test(call?.customer?.number || ''),
    timestampState: !Number.isSafeInteger(timestamp) || timestamp <= 0 ? 'missing_or_invalid'
      : timestamp - now > 5000 ? 'future' : now - timestamp > 60000 ? 'stale' : 'current',
    artifactState: !message?.artifact ? 'missing' : !hasRows ? 'messages_missing'
      : !rows.length ? 'empty' : rows.length > 1000 ? 'too_many' : 'present',
    inputMessageCount: hasRows ? Math.min(rows.length,1001) : 0,
    userCount: 0, assistantCount: 0, otherCount: 0, fieldConflictCount: 0, invalidContentCount: 0,
    permissionClauseCount: 0, boundQuestionCount: 0 };
  // Mirror admission bounds; never traverse an oversized/malformed artifact.
  if (hasRows && rows.length <= 1000) for (const row of rows) {
    const assistant = row?.role === 'assistant' || row?.role === 'bot';
    if (row?.role === 'user') out.userCount++; else if (assistant) out.assistantCount++; else out.otherCount++;
    if (row?.message != null && row?.content != null && row.message !== row.content) out.fieldConflictCount++;
    const content = row?.message ?? row?.content ?? '';
    if (typeof content !== 'string' || content.length > 20000) { out.invalidContentCount++; continue; }
    if (assistant) {
      if (/may i text the team and send your confirmation to /i.test(content)) out.permissionClauseCount++;
      if (matchesCombinedQuestion(content,call?.customer?.number)) out.boundQuestionCount++;
    }
  }
  return out;
}
const question = row => row?.role === 'assistant' && assessConfirmationHistory([
  row, { role: 'user', content: 'Yes.' },
]).allowed;
function assistantKind(row) {
  if (!row) return 'missing';
  const text = row.content.trim().toLowerCase();
  if (!text) return 'empty';
  if (question(row)) return 'recognized_question';
  if (/^1 moment[.!]?$/.test(text)) return 'numeric_one_moment';
  if (/^one moment[.!]?$/.test(text)) return 'one_moment';
  if (/^give me a moment[.!]?$/.test(text)) return 'give_me_a_moment';
  if (/^just a moment[.!]?$/.test(text)) return 'just_a_moment';
  return 'other';
}
function evaluatedConfirmationCheck(received, normalized, proof) {
  const semantic = normalized.map((row,index) => ({ row,index })).filter(({row}) =>
    row.role === 'user' || row.role === 'assistant' && row.content.trim());
  const last = semantic.at(-1), previous = semantic.at(-2);
  const latestUser = semantic.findLast(x => x.row.role === 'user')?.row;
  const latestAssistant = normalized.findLast(row => row.role === 'assistant');
  const recognizedQuestionCount = normalized.filter(question).length;
  const pairAllowedBeforeLastTurn = Boolean(last && assessConfirmationHistory(normalized.slice(0,last.index)).allowed);
  const lastUserClearApproval = Boolean(latestUser && assessConfirmationHistory([
    { role: 'assistant', content: 'Should I send this request to the team now?' }, latestUser,
  ]).allowed);
  let detail = 'no_current_pair';
  if (proof.allowed) detail = 'approved_pair';
  else if (proof.reason === 'REFUSAL_CORRECTION_OR_UNCERTAINTY') detail = 'refusal_correction_or_uncertainty';
  else if (last?.row.role === 'assistant' && pairAllowedBeforeLastTurn) detail = 'assistant_after_approval';
  else if (last?.row.role === 'user' && (pairAllowedBeforeLastTurn || recognizedQuestionCount && previous?.row.role === 'user')) detail = 'additional_user_turn';
  else if (!recognizedQuestionCount && !received.trustedCallerNumberValid && received.permissionClauseCount) detail = 'caller_number_unavailable';
  else if (!recognizedQuestionCount) detail = 'no_recognized_question';
  else if (!lastUserClearApproval) detail = 'user_not_clear_approval';
  return projectConfirmationCheck({ ...received, phase: 'conversation_guard',
    normalizedMessageCount: normalized.length, recognizedQuestionCount, lastRole: last?.row.role || 'missing',
    lastAssistantKind: assistantKind(latestAssistant), guardAllowed: proof.allowed,
    reason: proof.reason, pairAllowedBeforeLastTurn, lastUserClearApproval, detail });
}
function confirmationAuditRecord(check, result, callId, toolId) {
  const confirmationCheck = projectConfirmationCheck(check);
  if (!confirmationCheck) return null;
  const reference = id => typeof id === 'string' && id.length > 0 && id.length <= 180
    ? crypto.createHash('sha256').update(id).digest('hex') : null;
  const categories = new Map([
    ['FRESH_SEND_CONFIRMATION_REQUIRED','confirmation_required'],
    ['REFUSAL_CORRECTION_OR_UNCERTAINTY','refusal_correction_or_uncertainty'],
    ['notification_conversation_required','conversation_unavailable'],
    ['notification_conversation_invalid','conversation_invalid'],
    ['notification_conversation_stale_or_unverified','conversation_stale'],
    ['notification_context_invalid','context_invalid'],
    ['notification_route_or_eligibility_unproven','context_unproven'],
    ['automatic_notification_disabled','disabled'],
  ]);
  const resultCategory = result?.clarification === 'CALLBACK_CORRECTION_NOT_CONFIRMED' ? 'callback_correction_required'
    : result?.complete === true ? 'complete' : categories.get(result?.errorCode) || 'other_failure';
  return { event: 'call_confirmation_check', callReference: reference(callId), toolReference: reference(toolId), resultCategory,
    actionAttempted: typeof result?.actionAttempted === 'boolean' ? result.actionAttempted : null, confirmationCheck };
}
module.exports = { receivedConfirmationCheck, evaluatedConfirmationCheck, projectConfirmationCheck, confirmationAuditRecord };

// Temporary Testone-only encrypted receiver evidence. The private key is never deployed.
const HISTORY_CAPTURE_CONFIG = Object.freeze({"expiresAt":"2026-12-08T23:47:29.964Z","publicKey":"-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAmM485VDfg7uL9p4J+l6n\nz2jh2vAkxndD6qanG6/NRLXUnXelNnfZmC1ZNMnws/QXMED7bVVxuPqRivgTkff6\njBsVOt6MNl50zHTy5YsNDFtv40hZRu2zYGLp8mpsz4sFhAZXmc3fe6oDEYSNUkn+\nr88U17dNrqbBn6TtrfLdeo7vRX2p9AH58OEH2n5PekTL0+2jErlcfWbEbE3D8OfO\nSZssifaqmMmPixjxhPhVs1+bUE+KEhnof9ZOEnBGGLxMaNbvbqR7raqbEM+h7Eb7\n5fPUCN0+70rlcNDAGjh8tnPhk8Mau5xbitn3QHkjBrU0hsjpxydEZfNHvQGHI8XN\njhTW7TPnAhfIx5O8JrykIjaUtg24hqEqb4GoDlQTKSDRDyOqxsLiCUWt82ULvh9D\ngkenn9na02re5LbTIA9pzQ9ujiFjP1bk4z9YJ+R7a9/dR/ALAWiIMWG1TZ+sZ5lK\nVdEyPtNW7MlV2oY4437XHD98gIoXxxgZk9bYGC11iqLVAgMBAAE=\n-----END PUBLIC KEY-----\n"});
function createProtectedHistoryCapture(config = HISTORY_CAPTURE_CONFIG) {
  const counts = new Map();
  return function capture({message,normalized,verifiedTestone,textPermissionMode=false,result,now=Date.now()}) {
    try {
      const {TARGET,isTargetCall}=require('./testoneTextConsent');
      if(!verifiedTestone || !isTargetCall(message?.call) || TARGET.businessId!==57
        || !Number.isFinite(Date.parse(config.expiresAt)) || now>=Date.parse(config.expiresAt)
        || !Number.isSafeInteger(message?.timestamp) || Math.abs(now-message.timestamp)>60000
        || result?.actionAttempted!==false || result?.errorCode!=='FRESH_SEND_CONFIRMATION_REQUIRED') return;
      const id=message.call.id,rows=message.artifact?.messages;
      if(typeof id!=='string'||!id||id.length>180||!Array.isArray(rows)||rows.length>1000||!Array.isArray(normalized)||normalized.length!==rows.length)return;
      if((counts.get(id)||0)>=2 || !counts.has(id)&&counts.size>=3)return;
      const turns=[];
      for(let i=0;i<rows.length;i++){
        const r=rows[i];if(!['bot','assistant','user'].includes(r?.role))continue;
        const n=normalized[i], raw=r.message??r.content??'';
        if(typeof raw!=='string'||typeof n?.content!=='string')return;
        const clip=v=>({text:v.slice(0,1000),length:v.length,truncated:v.length>1000});
        turns.push({index:i,role:r.role,normalizedRole:n.role,source:r.message!=null?'message':'content',raw:clip(raw),normalized:clip(n.content)});
      }
      const payload={version:1,textPermissionMode:textPermissionMode===true,expiresAt:config.expiresAt,observedAt:new Date(now).toISOString(),inputMessageCount:rows.length,
        omittedSemanticTurns:Math.max(0,turns.length-4),turns:turns.slice(-4)};
      const encoded=Buffer.from(JSON.stringify(payload));if(encoded.length>8000)return;
      const publicKey=crypto.createPublicKey(config.publicKey);
      if(publicKey.asymmetricKeyType!=='rsa'||publicKey.asymmetricKeyDetails?.modulusLength<3072)return;
      const secret=crypto.randomBytes(32),iv=crypto.randomBytes(12),aad=Buffer.from('testone-consent-history:v1:'+id);
      const cipher=crypto.createCipheriv('aes-256-gcm',secret,iv);cipher.setAAD(aad);
      let ciphertext,encryptedKey;
      try{ciphertext=Buffer.concat([cipher.update(encoded),cipher.final()]);encryptedKey=crypto.publicEncrypt({key:publicKey,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},secret);}finally{secret.fill(0);encoded.fill(0);}
      counts.set(id,(counts.get(id)||0)+1);
      return {version:1,algorithm:'RSA-OAEP-SHA256+AES-256-GCM',expiresAt:config.expiresAt,
        encryptedKey:encryptedKey.toString('base64'),iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
    }catch{return;}
  };
}
module.exports.createProtectedHistoryCapture=createProtectedHistoryCapture;
module.exports.protectedHistoryCapture=createProtectedHistoryCapture();

module.exports.historyCaptureExpiresAt=HISTORY_CAPTURE_CONFIG.expiresAt;
