const test = require('node:test');
const assert = require('node:assert/strict');
const { consolidateServicePrompt, INTAKE_POLICY } = require('../server/serviceIntakePrompt');
const { buildSignupAssistantConfig } = require('../server/signupAssistantTemplate');
const { updateMessages } = require('../server/vapiIsolatedSmsProvisioning');
const { getSystemPrompt } = require('../server/signupAssistantVerification');
test('consolidation removes only retired execution rules and preserves business prices and safety', () => {
  const source = `Business facts: Test business. Minimum visit 107. Hourly 666. Never approach a downed wire.
## Phone capture guardrail
Always demand the number.
## Confirmation
Reuse confirmed information.
## SMS and owner notification
Call send_customer_sms_dynamic and send_owner_sms_dynamic.
## Custom policy
Keep the owner-selected policy.`;
  const result = consolidateServicePrompt(source);
  assert.match(result, /Minimum visit 107\. Hourly 666/);
  assert.match(result, /Never approach a downed wire/);
  assert.match(result, /Keep the owner-selected policy/);
  assert.doesNotMatch(result, /Always demand|send_customer_sms_dynamic|send_owner_sms_dynamic/);
  assert.equal(consolidateServicePrompt(result), result);
  for (const rule of ['Would you like to continue?', 'Which city or town is that in?', 'never', 'workDetailsConfirmed']) assert.ok(result.toLowerCase().includes(rule.toLowerCase()));
});
test('fresh provisioning and an isolated SMS migration retain the same verified business-content fingerprint', () => {
  const config = buildSignupAssistantConfig({ businessProfile: { businessName: 'Test Electric', services: 'Lighting' },
    setupDetails: { businessType: 'Electrical', serviceArea: 'Test City', ownerPhone: '+15555550100' },
    pricing: { includeVisitFee: true, includeHourlyRate: true, includeAssessment: true, includePartsExtra: true, installationFreeEstimate: false, repairVisitFee: '107', repairHourlyRate: '666' } }, { assignedPhone: '+15555550101' });
  const migrated = { ...config, model: { ...config.model, messages: updateMessages(config.model.messages, 'send_call_summaries_test') } };
  assert.equal(getSystemPrompt(migrated), getSystemPrompt(config));
  assert.equal(migrated.model.messages[0].content.split(INTAKE_POLICY).length, 2);
  assert.match(migrated.model.messages[0].content, /BEFORE EXECUTION ONLY/);
  assert.match(migrated.model.messages[0].content, /DO NOT retry/);
});

test('work-start and callback timing stay separate and availability questions do not create ASAP preferences', () => {
  assert.match(INTAKE_POLICY, /Never copy one answer into both fields/);
  assert.match(INTAKE_POLICY, /business availability; it does not establish an ASAP start or callback preference/);
  const { callerNumberFallbackPrompt } = require('../server/compositeCallNotifications');
  assert.match(callerNumberFallbackPrompt('send_call_summaries_test'), /Never copy a work-start answer into callback timing/);
  assert.match(callerNumberFallbackPrompt('send_call_summaries_test'), /not requesting an ASAP start or callback/);
});

test('new signup intake clarifies the fixture before prices and limits city clarification', () => {
  const config = buildSignupAssistantConfig({businessProfile: {businessName: 'Fixture Electrical', services: 'Lighting and fan repair'},
    setupDetails: {businessType: 'Electrical', serviceArea: 'Fixture City', ownerPhone: '+19055550100'}, specializations: ['Residential'],
    pricing: {includeVisitFee: true, includeHourlyRate: true, repairVisitFee: '107', repairHourlyRate: '666'}}, {assignedPhone: '+19055550101'});
  const prompt = config.model.messages[0].content;
  for (const text of ['do not ask installation versus repair again', 'no power to the fan',
    'Do you mean a ceiling fan or light fitting, or the ceiling itself?', 'Clarify this before routine pricing',
    'A vague yes to this choice does not resolve it', 'Missing is different from unclear',
    'Accept a clearly supplied city, including unfamiliar names', 'spelling at most once',
    'postal-code clarification at most once', 'Never repeat an issued spelling question',
    'A partial transcript is not a new answer']) assert.ok(prompt.includes(text), text);
  assert.ok(prompt.indexOf('UNDERSTAND THE REQUEST BEFORE ROUTINE PRICING:') < prompt.indexOf('PRICING BEFORE ROUTINE INTAKE:'));
  assert.match(prompt, /Once the request type and work object are clear and within the saved services/);
  assert.match(prompt, /107/); assert.match(prompt, /666/); assert.equal(config.voice.voiceId, 'Jess');
  assert.match(config.firstMessage, /We handle residential electrical work/);
  assert.match(prompt, /Should I save this request for review/);
});

test('natural intake retains other trades and exact historical managed intake bytes', () => {
  const {LEGACY_INTAKE_POLICY, legacyIntakeAssistant} = require('../server/serviceIntakePrompt');
  assert.equal(require('node:crypto').createHash('sha256').update(LEGACY_INTAKE_POLICY).digest('hex'),
    '9df5b3190b42795724da5f9a0f3b00212366cb16e5741d84bf78000fbddca11e');
  const config = buildSignupAssistantConfig({businessProfile: {businessName: 'Fixture Plumbing', services: 'Leak repairs'},
    setupDetails: {businessType: 'Plumbing', serviceArea: 'Fixture City', ownerPhone: '+19055550100'}}, {assignedPhone: '+19055550101'});
  const original = structuredClone(config), legacy = legacyIntakeAssistant(config);
  assert.deepEqual(config, original); assert.deepEqual(legacy.voice, config.voice);
  assert.deepEqual(legacy.model.toolIds, config.model.toolIds); assert.equal(legacy.firstMessage, config.firstMessage);
  assert.match(config.model.messages[0].content, /Do not assume every business does electrical work/);
  assert.match(config.model.messages[0].content, /Business type: Plumbing/);
  assert.doesNotMatch(config.firstMessage, /residential electrical work/);
  assert.ok(legacy.model.messages[0].content.includes(LEGACY_INTAKE_POLICY));
  assert.equal(getSystemPrompt({model: {messages: updateMessages(legacy.model.messages, 'send_call_summaries_fixture')}}), getSystemPrompt(config));
});
