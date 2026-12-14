// Read-only: no sendMessage/sendPhoto, incident update, sync replay, or provider mutation.
const fs = require('node:fs');
async function read(url, headers = {}) {
  try {
    const response = await fetch(url, {method:'GET', headers, redirect:'error', signal:AbortSignal.timeout(10000)});
    const data = await response.json().catch(() => null);
    return {status:response.status, data};
  } catch (error) {
    return {status:null, failure:['TimeoutError','AbortError'].includes(error.name) ? 'timeout' : 'request_failed'};
  }
}
async function main() {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chat = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  const report = {readOnly:true, messagesSent:0, mutations:0, checkedAt:new Date().toISOString()};
  report.telegramConfiguration = {tokenPresent:Boolean(token), chatPresent:Boolean(chat)};
  if (token && chat) {
    for (const [label, endpoint] of [['bot','getMe'],['chat','getChat?chat_id='+encodeURIComponent(chat)]]) {
      const response = await read('https://api.telegram.org/bot'+token+'/'+endpoint);
      report[label] = {httpStatus:response.status, ok:response.data?.ok === true,
        errorCode:Number.isInteger(response.data?.error_code) ? response.data.error_code : null,
        ...(response.failure ? {failure:response.failure} : {})};
    }
  }
  if (process.env.MONITOR_API_KEY) {
    const response = await read('https://api.myaipa.ca/api/internal/operations/health', {'x-monitor-api-key':process.env.MONITOR_API_KEY});
    const issues = Array.isArray(response.data?.issues) ? response.data.issues : [];
    const knownKinds = new Set(['runtime_incident','twilio_receipt_worker','business_mapping_incomplete','call_missing_handoff','high_priority_support',
      'owner_text_failed','payment_failed','signup_duplicate','signup_failed','signup_review_required','signup_stuck',
      'stripe_trial_creation_failed','subscription_past_due','subscription_paused','subscription_unpaid']);
    const criticalGroups = {};
    for (const issue of issues.filter(i => i.severity === 'critical')) {
      const kind = knownKinds.has(issue.kind) ? issue.kind : 'other';
      const group = criticalGroups[kind] ||= {count:0, seenLast24Hours:0, lastDetectedAt:null};
      group.count++;
      const timestamp = Date.parse(issue.diagnostics?.lastDetectedAt || issue.detectedAt);
      if (Number.isFinite(timestamp)) {
        if (timestamp >= Date.now()-86400000) group.seenLast24Hours++;
        if (!group.lastDetectedAt || timestamp > Date.parse(group.lastDetectedAt)) group.lastDetectedAt = new Date(timestamp).toISOString();
      }
    }
    report.operations = {httpStatus:response.status, ok:response.data?.ok === true,
      returnedIssues:issues.length, critical:issues.filter(i => i.severity === 'critical').length, criticalGroups};
  }
  report.limit = 'Successful GET checks do not prove sending permission, photo acceptance, or delivery. No test notification was sent.';
  const output = JSON.stringify(report,null,2);
  console.log(output);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'```json\n'+output+'\n```\n');
}
if (require.main === module) main().catch(() => {console.error('Read-only diagnostic failed; no delivery is implied.');process.exitCode=1;});
