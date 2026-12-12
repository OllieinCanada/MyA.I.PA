'use strict';
const assert = require('node:assert/strict');
const {schemas} = require('../fixtures/vapi-controlled-response-contract-20261212.json');

// An independent snapshot of Vapi's published DTOs, not the builder's keys.
// Check the emitted field names, primitive constraints and native endCall shape.
// Provider variants behind external $refs are covered by their existing tests.
function check(value, schema, label) {
  if (schema.type === 'object') {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), label);
    for (const key of schema.required || []) assert.ok(Object.hasOwn(value, key), label + '.' + key);
    if (schema.properties) for (const [key, item] of Object.entries(value)) {
      assert.ok(Object.hasOwn(schema.properties, key), label + ': unsupported field ' + key);
      check(item, schema.properties[key], label + '.' + key);
    }
    else if (schema.additionalProperties?.type) for (const item of Object.values(value)) check(item, schema.additionalProperties, label);
  } else if (schema.type === 'array') {
    assert.ok(Array.isArray(value), label);
    for (const item of value) check(item, schema.items || {}, label + '[]');
  } else if (schema.type) {
    assert.equal(typeof value, schema.type === 'integer' ? 'number' : schema.type, label);
    if (schema.type === 'integer') assert.ok(Number.isInteger(value), label);
    if (schema.enum) assert.ok(schema.enum.includes(value), label + ': unsupported enum');
    if (schema.minimum !== undefined) assert.ok(value >= schema.minimum, label);
    if (schema.maximum !== undefined) assert.ok(value <= schema.maximum, label);
    if (schema.minLength !== undefined) assert.ok(value.length >= schema.minLength, label);
    if (schema.maxLength !== undefined) assert.ok(value.length <= schema.maxLength, label);
  }
}
function assertControlledResponse(response) {
  check(response, schemas.ServerMessageResponseAssistantRequest, 'assistant-request');
  assert.ok(response.assistantId);
  check(response.assistantOverrides, schemas.AssistantOverrides, 'assistantOverrides');
  const model = response.assistantOverrides.model;
  check(model, schemas.CustomLLMModel, 'custom-llm');
  assert.equal(model.provider, 'custom-llm');
  assert.deepEqual(model.toolIds, [], 'No inherited legacy endCall IDs');
  assert.deepEqual(model.toolRefs, [], 'No pinned legacy tools may override the native closing action');
  const end = model.tools.filter(tool => tool.type === 'endCall');
  assert.equal(end.length, 1);
  check(end[0], schemas.CreateEndCallToolDTO, 'endCall');
  for (const message of end[0].messages) check(message, schemas.ToolMessageStart, 'endCall.message');
}
module.exports = {assertControlledResponse};
