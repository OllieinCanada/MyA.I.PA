'use strict';

// This pilot verifies the explicitly repeated trusted NANP number. Other
// numbers, refusals, corrections and partial digit strings take the normal path.
function confirmsSpokenCallbackNumber(reply, trustedNumber) {
  if (typeof reply !== 'string' || !/^\+1[2-9]\d{9}$/.test(trustedNumber || '')) return false;
  const match = /^(?:yes|yeah|yep)[.!][ \t]+(?:it is|it['’]s)[ \t]+((?:\d[ \t]+){9}\d)[.!][ \t]+you can call me back on that number[.!]?$/i.exec(reply.trim());
  return Boolean(match && '+1' + match[1].replace(/[ \t]/g, '') === trustedNumber);
}

module.exports = {confirmsSpokenCallbackNumber};
