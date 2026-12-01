'use strict';
// Preparation only. No SQL client, fetch, recovery writer, sender or provider SDK.
const crypto=require('node:crypto');
function preparePurchaseReconciliation(evidence, {attemptId,numberEnding,now=Date.now()}={}) {
  const missing=[];
  if(!/^signup_[a-f0-9]{32}$/.test(attemptId||'')||evidence?.attempt!==attemptId)missing.push('exact_signup');
  if(!/^\d{4}$/.test(numberEnding||'')||evidence?.numberEnding!==numberEnding)missing.push('exact_existing_number');
  const age=now-Date.parse(evidence?.checkedAt);
  if(!Number.isFinite(age)||age<0||age>5*60000)missing.push('fresh_read_only_inspection');
  for(const key of ['readOnly','identityMatches','contextBindingMatches','contextHashMatches','signatureValid','contextLocked','purchaseDispatchRecorded','purchaseContextMatches','inventoryComplete','accountMatches','voiceCapable','smsCapable','sidValid','purchaseLeaseExpired'])if(evidence?.[key]!==true)missing.push(key);
  for(const key of ['contextCompleted','signupClosed','numberAssignmentPresent','assistantReceiptPresent','importReceiptPresent','applied'])if(evidence?.[key]!==false)missing.push(key);
  for(const key of ['otherAttemptNumberReferences','otherDashboardNumberReferences','numberMappingReferences','businessPhoneReferences','purchases','messages'])if(evidence?.[key]!==0)missing.push(key);
  if(evidence?.exactFriendlyNameMatches!==1||evidence?.exactDashboardRows!==1)missing.push('unique_resource_and_record');
  if(!['processing','failed'].includes(evidence?.purchaseStatus))missing.push('unfinished_receipt');
  if(!/^[a-f0-9]{16}$/.test(evidence?.sidFingerprint||''))missing.push('resource_fingerprint');
  return {readOnly:true,prepared:missing.length===0,applyAllowed:false,requiresApproval:true,requiresFreshRecheck:true,
    scope:{attemptId,numberEnding,sidFingerprint:evidence?.sidFingerprint},missing,
    ...(missing.length?{}:{inspectionDigest:crypto.createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
      proposedActions:['Reconcile the existing Twilio purchase into the exact signup receipt','Associate that same existing number with the same saved signup records'],
      excludedActions:['New purchase','Signup replay','Vapi creation or import','SMS or calls','Billing or flag changes']}),
    providerActions:0,messages:0,writes:0};
}
module.exports={preparePurchaseReconciliation};
