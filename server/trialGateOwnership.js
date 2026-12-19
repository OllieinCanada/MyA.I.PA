const { isClosedSignup, signupBusinessKey } = require("./signupBusinessIdentity");
const { normalizeNorthAmericanE164 } = require("./canadianPhoneNumber");

function assertTrialGateOwnership(signup, existing, records = []) {
  const fail = () => { throw Object.assign(new Error("This trial phone has conflicting or unverified business ownership. Routing was not changed."), { code: "TRIAL_GATE_OWNERSHIP_CONFLICT", statusCode: 409 }); };
  if (isClosedSignup(signup)) fail();
  const key = signupBusinessKey(signup);
  if (!key) fail();
  const number = normalizeNorthAmericanE164(signup.twilioPhoneNumber);
  for (const other of records) {
    if (isClosedSignup(other) || (signup.signupAttemptId && other.signupAttemptId === signup.signupAttemptId)) continue;
    if (number && normalizeNorthAmericanE164(other.twilioPhoneNumber) === number && signupBusinessKey(other) !== key) fail();
  }
  if (!existing) return;
  // Old configurations carried only a subscription. Require that exact receipt
  // AND an unambiguous open business, never an owner-email match.
  if (existing.businessKey) {
    if (existing.businessKey !== key) fail();
  } else {
    if (!existing.subscriptionId || existing.subscriptionId !== signup.subscriptionId) fail();
    const owners = records.filter(row => row.subscriptionId === existing.subscriptionId);
    if (!owners.length || owners.some(row => isClosedSignup(row) || signupBusinessKey(row) !== key)) fail();
  }
}


// Apply the same admission check used for inbound requests before switching
// a line. An inventory match by number alone cannot prove the target works.
function assertRoutableGate(signup, gate, records) {
  const selected = require('./trialSignupSelection').selectTrialSignup(records, gate);
  if (!selected || selected.signupAttemptId !== signup.signupAttemptId ||
      signupBusinessKey(selected) !== signupBusinessKey(signup)) routeConflict();
}

function routeConflict() {
  throw Object.assign(new Error('Voice routing changed or does not match one open signup. Check the phone and assistant binding.'),
    {code:'TRIAL_GATE_ROUTE_CONFLICT', statusCode:409});
}

// A scheduled sweep may hold an old inventory page for several minutes.
// Re-read the target immediately before patching and defer on any drift.
async function verifyCurrentRoute(phone, loadPhone) {
  const latest = await loadPhone(phone.id);
  const fingerprint = p => JSON.stringify([p.id, p.number || p.phoneNumber || p.twilioPhoneNumber,
    p.assistantId || p.assistant?.id || '', p.server?.url || p.serverUrl || '', p.hooks || [], p.updatedAt || '']);
  if (!latest || latest.squadId || latest.workflowId || latest.squad?.id || latest.workflow?.id ||
      fingerprint(phone) !== fingerprint(latest)) routeConflict();
}

module.exports = { assertTrialGateOwnership, assertRoutableGate, verifyCurrentRoute };
