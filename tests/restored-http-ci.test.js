const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {verifyHttp,BASE_HEAD}=require('../scripts/restored-http-fixture');
function proof(){return {scope:'restored-disposable-http-read-only',passed:true,realSql:true,sourceDependency:BASE_HEAD,
 success:{authenticatedTenants:2,receiptDelivered:true,suppressionPreserved:true,authRefusals:4,databaseMutationAttempts:0,fileMutationAttempts:0,receiptReads:1,fileProbeRefusals:4,sqlWritePrivilegeProbeRefused:true},
 refusal:{forcedReadFailure:true,databaseMutationAttempts:0,fileMutationAttempts:1,fileWritesPrevented:true,fileProbeRefusals:4,sqlWritePrivilegeProbeRefused:true},
 databaseFingerprintsUnchanged:true,filesUnchanged:true,roleRemoved:true,providerCallsOrMessages:0,liveRecoveryProven:false,osSandboxProven:false,allPathsNaturallyReadOnly:false};}
test('complete bounded HTTP evidence accepted but every missing/changed claim refused',()=>{
 assert.equal(verifyHttp(proof()),true);
 for(const key of Object.keys(proof())){const p=proof();delete p[key];assert.ok(!verifyHttp(p),key);}
 for(const section of ['success','refusal'])for(const key of Object.keys(proof()[section])){
  const p=proof();delete p[section][key];assert.ok(!verifyHttp(p),section+'.'+key);
 }
 for(const [section,key,value] of [['success','authenticatedTenants',1],['success','fileMutationAttempts',1],['success','databaseMutationAttempts',1],['refusal','fileMutationAttempts',0],['refusal','fileWritesPrevented',false]]){
  const p=proof();p[section][key]=value;assert.ok(!verifyHttp(p));
 }
});
test('partial restored HTTP evidence cannot clear live or full recovery predicates',()=>{
 const gates=require('../scripts/launch-evidence');assert.equal(gates.logicalRestorePassed(proof(),BASE_HEAD),false);assert.equal(gates.fullRecoveryPassed(proof(),BASE_HEAD),false);
});
test('canonical pinned dependencies are exact; corruption refused',()=>{
 const pins=require('../scripts/restored-http-pins.json'),sha=require('../scripts/composite-recovery-fixture').sha;
 assert.equal(pins.reviewedHead,BASE_HEAD);assert.equal(Object.keys(pins.sha256).length,117);
 const runtime = require('../scripts/combined-pilot-repair-provenance.json').runtimeSha256;
 for (const file of ['server/sundayReceptionist.js','server/conversationV14.js','server/voicePhrasesV12.js']) {
  assert.ok(pins.sha256[file], 'Sunday routing and consent dependencies must remain pinned');
  assert.equal(pins.sha256[file], runtime[file]);
 }
 for(const file of ['server/privateQaAllowance.js','server/trialGateOwnership.js','server/mondayElectricalPrompt.js'])assert.ok(pins.sha256[file],'Trial routing dependencies must remain pinned');
 for(const file of ['server/voiceHazards.js','server/callGuardrailCatalog.js','server/callGuardrails.js','server/callIntakeMemory.js','server/callMessageReview.js'])
  assert.ok(pins.sha256[file],'Guardrail dependencies must remain pinned');
 assert.ok(pins.sha256['server/voiceIntakeAnswers.js']);
 assert.ok(pins.sha256['server/callRepairReview.js']);
 for(const file of ['server/signupProviderFailures.js','server/signupProviderFailurePdf.js','server/signupEvidencePdfDocument.js'])assert.ok(pins.sha256[file],'Signup report dependencies must remain source pinned');
 assert.ok(pins.sha256['server/callReviewPages.js']);
 assert.ok(pins.sha256['server/callEventTimeline.js'],'The connected timeline dependency must remain source pinned');
 assert.ok(pins.sha256['server/spokenQuestionMatch.js'],'Speech comparison must remain exact-source pinned');
 assert.ok(pins.sha256['server/callDecisionTracker.js'],'The report decision projection must remain exact-source pinned');
 for(const file of ['server/controlledCallRuntime.js','server/controlledConversationPolicy.js','server/controlledVoiceRoutes.js'])assert.ok(pins.sha256[file]);
 for(const file of ['server/testoneTimingHistory.js','server/confirmationDecisionDiagnostics.js','server/callConfirmation.js','server/testoneTextConsent.js','server/testoneRequestRecord.js','server/testonePermissionHistory.js','server/testoneIntakeRecovery.js'])assert.ok(pins.sha256[file]);
 for(const file of ['server/directSignupReceptionist.js','server/newSignupAutomaticNotifications.js','server/automaticConfirmationPrompt.js','server/combinedCallConfirmation.js','server/signupAssistantVerification.js'])assert.ok(pins.sha256[file],'Automatic signup runtime dependencies must remain exact-source pinned');
 for(const file of ['server/provisioningResultEvidence.js','server/signupDashboardIdentity.js'])assert.ok(pins.sha256[file],'New receipt and identity dependencies must remain exact-source pinned');
 for(const file of ['server/signupExecutionEvidence.js','server/signupExecutionCapture.js','server/signupExecutionWorkbook.js','server/makeExecutionError.js'])assert.ok(pins.sha256[file]);
 for(const file of ['server/provisioningRequestTrace.js','server/signupProvisioningContext.js','server/signupFailureDiagnosis.js','server/signupInputComparison.js'])assert.ok(pins.sha256[file]);
 for(const file of ['server/callAuditVerification.js','server/callRecordVerification.js','scripts/verify-saved-call-record.js','server/postCallIntakeReport.js','server/callConversationAudit.js','server/vapiToolCalls.js','server/callAuditPdf.js','server/callAuditTelegram.js','server/telegramOutbox.js','server/telegramOutboxRepository.js'])assert.ok(pins.sha256[file]);
 assert.ok(pins.sha256['server/callSyncWorkload.js'],'Background workload dependency must also be exact-source pinned');
 assert.ok(pins.sha256['server/provisioningPreflightDiagnostic.js'],'The added read-only controller must be exact-source pinned');
 for(const file of ['server/signupAgentTesting.js','server/smsDispatchReadiness.js'])assert.ok(pins.sha256[file]);
 for(const file of ['server/signupPendingConnection.js','server/vapiPhoneImportVerification.js','server/provisioningState.js'])assert.ok(pins.sha256[file],file);
 for(const file of ['server/signupConnectionControl.js','server/signupConnectionEvidence.js','server/signupConnectionPreparation.js','server/signupConnectionTransport.js'])assert.ok(pins.sha256[file],file);
 for(const file of ['server/telegramBotApi.js','server/telegramWebhookState.js'])assert.ok(pins.sha256[file],file);
 for(const file of ['server/signupBusinessRegistry.js','server/signupBindingTransaction.js','server/signupSavedDiagnosis.js',
   'server/signupAlerts.js','server/incidentAlerts.js'])assert.ok(pins.sha256[file],file);
 for(const file of ['server/serviceIntakePrompt.js','server/confirmationConversationPolicy.js','server/compositeCallNotifications.js'])assert.ok(pins.sha256[file],file);
 for(const file of ['server/signupActivationControl.js','server/signupActivationPreparation.js','server/signupActivationEvidence.js',
  'server/signupActivationSave.js','server/signupActivationPreview.js','server/automaticAssistantConnectionPlan.js'])assert.ok(pins.sha256[file],file);
 for(const file of ['server/automaticNotificationActivation.js','server/automaticNotificationActivationEvidence.js','scripts/activate-confirmed-notifications.js'])assert.ok(pins.sha256[file],file);
 assert.ok(pins.sha256['server/signupRecoveryGuidance.js'],'Read-only guidance must be exact-source pinned');
 assert.ok(pins.sha256['server/signupVerificationPreview.js'],'The read-only preview dependency must be exact-source pinned');
 assert.ok(pins.sha256['server/reconciledTrackerEvidence.js'],'The new actual tracker dependency must be exact-source pinned too');
 for(const file of ['server/incidentInvestigationBridge.js','server/operationalErrorClassifier.js'])assert.ok(pins.sha256[file]);
 for(const file of ['server/providerMaintenance.js','server/signupBugHistory.js','server/signupDiagnosticError.js'])assert.ok(pins.sha256[file]);
 assert.equal(pins.runtimeSourceHead,'bb2e52b4781c0c470899135572aad604b8af341c');
 assert.ok(pins.sha256['server/signupLiveDiagnostics.js']);assert.ok(pins.sha256['server/signupLiveDiagnosticRoutes.js']);assert.ok(pins.sha256['server/signupDiagnosticProviders.js']);
 assert.ok(pins.sha256['server/confirmedCallRequest.js']);assert.ok(pins.sha256['server/agentTools.js']);
 assert.ok(pins.sha256['server/notificationOutcomes.js']);
 // Windows checkout conversion is not canonical-byte proof; Linux CI checks raw bytes.
 for(const [file,hash]of Object.entries(pins.sha256))assert.equal(sha(fs.readFileSync(path.join(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n')),hash,file);
});

test('current-runtime consumer refuses old or absent runtime provenance',()=>{
 const {verifyReport}=require('../scripts/run-restored-http-ci');
 for(const runtimeSourceHead of [undefined,BASE_HEAD,'a'.repeat(40)])
  assert.equal(verifyReport({scope:'restored-disposable-http-synthetic-recovery-only',httpDependencyHead:BASE_HEAD,runtimeSourceHead},{}),false);
});

test('restored HTTP pins reject tampering with every confirmation prompt dependency',()=>{
 const {verifyPins}=require('../scripts/run-restored-http-ci');
 // Local canonical-LF contract only; sealed Linux CI verifies raw checkout bytes.
 const read=file=>Buffer.from(fs.readFileSync(path.join(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n'));
 assert.equal(verifyPins(read),true);
 for(const file of ['server/signupProviderFailures.js','server/signupProviderFailurePdf.js','server/signupEvidencePdfDocument.js','server/testoneTimingHistory.js','server/confirmationDecisionDiagnostics.js','server/callConfirmation.js','server/signupExecutionEvidence.js','server/signupExecutionCapture.js','server/signupExecutionWorkbook.js','server/makeExecutionError.js','server/provisioningRequestTrace.js','server/signupFailureDiagnosis.js','server/signupInputComparison.js','server/signupProvisioningContext.js','server/callSyncWorkload.js','server/signupSetupJobs.js','server/automaticAssistantConnectionPlan.js','server/automaticCallbackConfirmation.js','server/runtimeIncidentStore.js','server/compositeCallNotifications.js',
    'server/serviceIntakePrompt.js','server/confirmationConversationPolicy.js','server/signupAssistantError.js','server/signupProvisioningError.js',
    'server/signupBusinessRegistry.js','server/signupBindingTransaction.js','server/signupSavedDiagnosis.js','server/signupAlerts.js','server/incidentAlerts.js',
    'server/signupConnectionControl.js','server/signupConnectionEvidence.js','server/signupConnectionPreparation.js','server/signupConnectionTransport.js',
    'server/signupPendingConnection.js','server/vapiPhoneImportVerification.js','server/automaticNotificationActivation.js','server/automaticNotificationActivationEvidence.js','scripts/activate-confirmed-notifications.js','server/testoneIntakeRecovery.js','server/callConversationAudit.js','server/vapiToolCalls.js']){
  assert.throws(()=>verifyPins(p=>p===file?Buffer.from('unreviewed prompt change'):read(p)),/DEPENDENCY_BYTES_CHANGED/);
 }
});
test('sealed workflow uses disposable PG18 and publishes only result summaries',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../.github/workflows/restored-http.yml'),'utf8');
 assert.match(source,/image: postgres:18/);assert.match(source,/node-version: '24.22.3'/);assert.match(source,/persist-credentials: false/);
 assert.match(source,/run-restored-http-ci.js --verify-evidence/);assert.match(source,/expected-abort.json/);
 assert.ok(!source.includes('secrets.'));assert.ok(!source.includes('continue-on-error'));
});
test('worker is fixed read-only HTTP with native role ACLs and async filesystem detection',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/restored-http-worker.js'),'utf8');
 for(const term of ['has_table_privilege','NOSUPERUSER','fs.promises','createWriteStream','HTTP_DATABASE_WRITE_REFUSED']){
  if(term==='NOSUPERUSER')assert.ok(fs.readFileSync(path.join(__dirname,'../scripts/restored-http-fixture.js'),'utf8').includes(term));else assert.ok(source.includes(term));
 }
 assert.ok(!source.includes('startServer('));assert.ok(!source.includes('/api/webhooks/'));assert.ok(!source.includes('/api/internal/'));
});
