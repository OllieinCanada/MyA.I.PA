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
function matchesCombinedQuestion(text, callerNumber) {
  if (!/^\+[1-9]\d{7,14}$/.test(callerNumber || '')) return false;
  const content = String(text || '').trim().toLowerCase();
  // Provider transcripts may punctuate the same spoken question with a period
  // or split "Is that right? And ...". Require the entire permission clause,
  // its exact caller number and a terminal boundary, never an unfinished turn.
  const match = content.match(/(?:^|[.!?]\s+)(?:is that right[,?]\s+and |and )?may i text the team and send your confirmation to (?:the number you['’]re calling from,?\s+)?([+\d\s(),.\-a-z]+)[?.]$/);
  if (!match) return false;
  const actual = spokenDigits(match[1]);
  const expected = callerNumber.slice(1);
  return Boolean(actual && (actual === expected || expected.length === 11 && expected.startsWith('1') && actual === expected.slice(1)));
}
function normalizeCombinedConfirmation(messages, callerNumber) {
  const rows = [];
  const approval = content => assessConfirmationHistory([
    {role:'assistant',content:'Should I send this request to the team now?'},
    {role:'user',content},
  ]).allowed;
  let afterBoundQuestion = false;
  for (const row of messages) {
    // Scope this assent to the very next reply to the complete two-text
    // question. It must not approve a callback, pricing or a generic send.
    const assent = afterBoundQuestion && row.role === 'user' && /^you sure can[.!]?$/i.test(row.content.trim());
    afterBoundQuestion = row.role === 'assistant' && matchesCombinedQuestion(row.content, callerNumber);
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
module.exports = {QUESTION_PREFIX,spokenDigits,matchesCombinedQuestion,normalizeCombinedConfirmation};
