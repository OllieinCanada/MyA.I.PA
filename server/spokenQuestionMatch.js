'use strict';
// Compare assistant speech only. Never rewrite stored caller answers, hashes,
// identities or authorization evidence. Word order and numeric notation matter.
function spokenQuestionKey(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 5000) return null;
  const text = value.normalize('NFC').toLowerCase().replace(/[\u2018\u2019]/g, "'");
  let key = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (/[.,!?;:"\u201c\u201d\u2026\-\u2010-\u2015]/u.test(char)) {
      let before = i - 1, after = i + 1;
      while (before >= 0 && /\s/u.test(text[before])) before--;
      while (after < text.length && /\s/u.test(text[after])) after++;
      const left = text[before] || '', right = text[after] || '';
      // Preserve decimal/grouping/time punctuation and numeric signs/ranges.
      // Removing these could turn a changed price or phone number into a match.
      const numeric = /[.,:]/.test(char) && /\p{N}/u.test(left) && /\p{N}/u.test(right)
        || /[\-\u2010-\u2015]/u.test(char) && (/\p{N}/u.test(left) || /\p{N}/u.test(right));
      key += numeric ? char : ' ';
    } else key += char;
  }
  return key.replace(/\s+/gu, ' ').trim() || null;
}
function sameSpokenQuestion(actual, expected) {
  const key = spokenQuestionKey(actual);
  return key !== null && key === spokenQuestionKey(expected);
}
module.exports = {spokenQuestionKey, sameSpokenQuestion};
