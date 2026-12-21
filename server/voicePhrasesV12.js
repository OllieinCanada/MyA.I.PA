'use strict';
const SAFETY = 'Is there an electrical safety concern right now?';
const SUNDAY_PERMISSION = 'May I text the team and send a confirmation text to this number?';
const PERMISSION = "May I text the team these details and send a confirmation text to the number you're calling from?";
const NO_RATE = 'The team will confirm the repair cost with you directly.';
// Wording only. The Sunday guard separately requires complete questions,
// a verified callback, a safety denial, correct timing and no withdrawal.
function isSundayAssent(text) {
  return typeof text === 'string' && /^(?:yes|yeah|yep|yup|sure(?: thing)?|of course|absolutely|certainly|you (?:sure )?can|you may|go ahead|please do|send both(?: texts)?)(?:[,!. ]+(?:please(?: do)?|of course|thanks|go ahead|you (?:may|can)|send them|send both(?: texts)?|that would be great))?[.!]*$/i.test(text.trim());
}
module.exports={SUNDAY_PERMISSION,SAFETY,PERMISSION,NO_RATE,isSundayAssent};
