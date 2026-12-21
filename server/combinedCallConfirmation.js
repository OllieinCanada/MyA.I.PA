'use strict';
// Only the authenticated call's caller number can supply the confirmation target.
// This recognizes explicit current SMS permission; it never selects recipients.
const QUESTION_PREFIX = 'May I text the team and send your confirmation to ';
const { assessConfirmationHistory } = require('./callConfirmation');
const WORD_DIGITS = {zero:'0',oh:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9'};
function spokenDigits(text,{minDigits=8}={}) {
  if(minDigits!==0&&minDigits!==8)return '';
  const value = String(text || '').toLowerCase().trim().replace(/^plus\s+/, '')
    .replace(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g, word => WORD_DIGITS[word])
    .replace(/[+\s(),.\-]/g, '');
  return new RegExp('^\\d{'+minDigits+',15}$').test(value) ? value : '';
}
// Both the live checker and delayed speech reconciliation use the same
// boundary. A comma may join a declarative recap to the final permission
// clause. It must not turn another question or a conditional into permission.
function permissionParts(text) {
  const content = String(text || '').trim();
  // Locate the first candidate once, then validate its suffix separately.
  // A repeated prefix must never restart a scan of the remaining transcript.
  const match = /(?:^|[.!?,]\s+)((?:is that right[,?]\s+and |and )?may i text)(?= |[?.]?$)/i.exec(content);
  if (!match) return null;
  const end = match.index + match[0].length;
  const lead = content.slice(0, end - match[1].length);
  const clause = content.slice(end - 'may i text'.length);
  if (!/^may i text(?: [^!?]*)?[?.]?$/i.test(clause) || /may i text/i.test(clause.slice('may i text'.length))) return null;
  if (lead.trimEnd().endsWith(',') && (lead.includes('?') ||
      /\b(?:if|unless|instead|either|or|don't|do not|should i|would you|can i|is that|are you|do you|may i|say|example)\b/i.test(lead))) return null;
  return { lead, clause };
}
function matchesCombinedQuestion(text, callerNumber) {
  if (!/^\+[1-9]\d{7,14}$/.test(callerNumber || '')) return false;
  const parts = permissionParts(text);
  if (!parts || !parts.clause.toLowerCase().startsWith(QUESTION_PREFIX.toLowerCase())) return false;
  const tail = parts.clause.slice(QUESTION_PREFIX.length);
  if (!/[?.]$/.test(tail)) return false;
  const actual = spokenDigits(tail.slice(0,-1).replace(/^the number you['’]re calling from,?\s+/i, ''));
  const expected = callerNumber.slice(1);
  return Boolean(actual && (actual === expected || expected.length === 11 && expected.startsWith('1') && actual === expected.slice(1)));
}
function normalizeCombinedConfirmation(messages, callerNumber, raw = []) {
  const rows = [];
  const approval = content => assessConfirmationHistory([
    {role:'assistant',content:'Should I send this request to the team now?'},
    {role:'user',content},
  ]).allowed;
  let afterBoundQuestion = false;
  for (const [index, row] of messages.entries()) {
    // Scope this assent to the very next reply to the complete two-text
    // question. It must not approve a callback, pricing or a generic send.
    const endTime = raw[index - 1]?.endTime, startTime = raw[index]?.time;
    const afterSpeech = Number.isFinite(endTime) && Number.isFinite(startTime) && endTime > 0 && startTime >= endTime;
    const assent = afterBoundQuestion && row.role === 'user' && (
      /^you sure can[.!]?$/i.test(row.content.trim()) ||
      afterSpeech && /^(?:yes|yeah|yep|yup)[.,! ]+you can[.!]?$/i.test(row.content.trim())
    );
    afterBoundQuestion = row.role === 'assistant' && matchesCombinedQuestion(row.content, callerNumber);
    if (afterBoundQuestion) {
      const end = raw[index]?.endTime, start = raw[index + 1]?.time;
      if (Number.isFinite(end) && Number.isFinite(start) && start < end) afterBoundQuestion = false;
    }
    let next = afterBoundQuestion
      ? {...row,content:'Should I send this request to the team now?'} : row;
    // A narrowly bounded courtesy after a clear yes is not changed details.
    // Do not normalize arbitrary trailing speech (e.g. "Yes. I've got ...").
    if (assent || next.role === 'user' && /^(?:yes|yeah|sure)[.! ,]+that would be great[.!\s]*$/i.test(next.content.trim())) {
      next = {...next,content:'Yes.'};
    }
    const previous = rows.at(-1);
    // Speech segmentation can produce two independently affirmative user
    // chunks. Coalesce only when BOTH are complete approvals; any correction,
    // refusal, question or unfinished fragment still consumes the old pair.
    if (next.role === 'user' && previous?.role === 'user' && approval(previous.content) && approval(next.content)) {
      rows[rows.length-1] = {...previous,content:'Yes.'};
    } else rows.push(next);
  }
  return rows;
}
module.exports = {permissionParts,QUESTION_PREFIX,spokenDigits,matchesCombinedQuestion,normalizeCombinedConfirmation};
