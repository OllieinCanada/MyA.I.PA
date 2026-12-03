'use strict';
// Only the authenticated call's caller number can supply the confirmation target.
// This recognizes explicit current SMS permission; it never selects recipients.
const QUESTION_PREFIX = 'Is that right, and may I text the team and send your confirmation to ';
const WORD_DIGITS = {zero:'0',oh:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9'};
function spokenDigits(text) {
  const value = String(text || '').toLowerCase().trim().replace(/^plus\s+/, '')
    .replace(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g, word => WORD_DIGITS[word])
    .replace(/[+\s(),.\-]/g, '');
  return /^\d{8,15}$/.test(value) ? value : '';
}
function matchesCombinedQuestion(text, callerNumber) {
  if (!/^\+[1-9]\d{7,14}$/.test(callerNumber || '')) return false;
  const content = String(text || '').trim().toLowerCase();
  const prefix = QUESTION_PREFIX.toLowerCase(), index = content.lastIndexOf(prefix);
  if (index < 0 || !content.endsWith('?')) return false;
  const actual = spokenDigits(content.slice(index + prefix.length, -1));
  const expected = callerNumber.slice(1);
  return Boolean(actual && (actual === expected || expected.length === 11 && expected.startsWith('1') && actual === expected.slice(1)));
}
function normalizeCombinedConfirmation(messages, callerNumber) {
  return messages.map(row => row.role === 'assistant' && matchesCombinedQuestion(row.content, callerNumber)
    ? {...row,content:'Should I send this request to the team now?'} : row);
}
module.exports = {QUESTION_PREFIX,spokenDigits,matchesCombinedQuestion,normalizeCombinedConfirmation};
