'use strict';

// Recognize an affirmative readback of the trusted NANP number. Transcribers
// may emit separated digits or conventional phone-number punctuation.
function confirmsSpokenCallbackNumber(reply, trustedNumber) {
  if (typeof reply !== 'string' || !/^\+1[2-9]\d{9}$/.test(trustedNumber || '')) return false;
  const match = /^(?:yes|yeah|yep)[,.!]?[ \t]+(?:it is|it['’]s)[ \t]+([+\d(][\d \t.()-]{8,31}\d)(?:[.!]?[ \t]+you can call me back on (?:this|that) number)?[.!]?$/i.exec(reply.trim());
  if (!match) return false;
  const digits = match[1].replace(/\D/g, '');
  if (match[1].startsWith('+') || digits.length === 11) return '+' + digits === trustedNumber;
  return digits === trustedNumber.slice(2);
}

module.exports = {confirmsSpokenCallbackNumber};
