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
