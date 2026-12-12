'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {assertControlledResponse} = require('./helpers/controlled-response-contract');
const {buildExpectedSignupAssistantConfig} = require('../server/signupAssistantVerification');
const {newSignupAutomaticPatch} = require('../server/newSignupAutomaticNotifications');
const policy = require('../server/controlledConversationPolicy');
function setup() {
  const signup = {businessName: 'Contract Test Electric', businessType: 'electrician', specializations: ['residential'],
    ownerPhone: '+19055550101', serviceArea: 'Niagara', serviceSummary: 'Residential electrical work',
    pricing: {includeVisitFee: true, repairVisitFee: '125.50', includeHourlyRate: true, repairHourlyRate: '10.25', installationFreeEstimate: true}};
  const assistant = {...buildExpectedSignupAssistantConfig(signup, {assignedPhone: '+19055550100'}), id: 'synthetic-assistant'};
  const options = {webhookUrl: 'https://api.example.invalid/api/webhooks/voice', webhookSecret: 'synthetic-only'};
  const patch = newSignupAutomaticPatch({...options, assistant, aiNumber: '+19055550100'});
  const gate = {assistantId: assistant.id, assistantSnapshot: {...assistant, ...patch}};
  gate.assistantSnapshot.model.toolIds = ['synthetic-shared-legacy-end-call'];
  gate.assistantSnapshot.model.toolRefs = [{toolId:'synthetic-shared-legacy-end-call',version:1}];
  return {gate, options};
}
for (const kind of ['saved', 'transient', 'inherited-legacy-overrides']) test('controlled ' + kind + ' response follows the published provider contract', () => {
  const {gate, options} = setup(), snapshot = structuredClone(gate.assistantSnapshot);
  const response = kind === 'transient' ? {assistant: snapshot}
    : {assistantId: gate.assistantId, ...(kind === 'inherited-legacy-overrides' ? {assistantOverrides: {endCallFunctionEnabled: false}} : {})};
  const actual = policy.responseFor({response, gate, ...options});
  assertControlledResponse(actual);
  assert.equal(Object.hasOwn(actual.assistantOverrides, 'endCallFunctionEnabled'), false);
  assert.deepEqual(gate.assistantSnapshot, snapshot, 'Saved voice, routing, artifact plan and snapshot must be preserved');
  assert.equal(actual.assistantOverrides.model.tools.at(-1).messages[0].blocking, true);
});
test('provider contract rejects the old setting and invalid server events instead of blessing the builder', () => {
  const {gate, options} = setup();
  const response = policy.responseFor({response: {assistantId: gate.assistantId}, gate, ...options});
  delete response.assistantOverrides.endCallFunctionEnabled;
  assertControlledResponse(response);
  response.assistantOverrides.endCallFunctionEnabled = false;
  assert.throws(() => assertControlledResponse(response), /unsupported field endCallFunctionEnabled/);
  delete response.assistantOverrides.endCallFunctionEnabled;
  response.assistantOverrides.serverMessages.push('made-up-event');
  assert.throws(() => assertControlledResponse(response), /unsupported enum/);
});
test('provider contract also checks custom-model fields and constraints', () => {
  const {gate, options} = setup();
  const response = policy.responseFor({response: {assistantId: gate.assistantId}, gate, ...options});
  response.assistantOverrides.model.unknownProperty = true;
  assert.throws(() => assertControlledResponse(response), /unsupported field unknownProperty/);
  delete response.assistantOverrides.model.unknownProperty;
  response.assistantOverrides.model.timeoutSeconds = 301;
  assert.throws(() => assertControlledResponse(response), /custom-llm.timeoutSeconds/);
});
