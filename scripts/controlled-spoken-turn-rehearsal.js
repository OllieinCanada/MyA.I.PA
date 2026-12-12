'use strict';
// Synthetic-only adapter: reuse the real record validator and a transaction
// stub. No env loading, API clients, real calls, SMS or Telegram are involved.
const record = require('../server/testoneRequestRecord');
const {TARGET, MODE} = require('../server/testoneTextConsent');
const {createDispatchStub} = require('./stub-notification-dispatch');
const {ControlledSpokenTurnPilot, completion} = require('../server/controlledSpokenTurnPilot');
const {VapiSpokenTurnEvidence} = require('../server/controlledSpokenTurnVapiEvidence');

function providerEvidenceExamples() {
  const timestamp = Date.now(), text = 'May I text the business these details and send you a confirmation?';
  const binding = {businessId: 57, callId: 'synthetic-evidence', assistantId: 'synthetic-assistant', phoneNumberId: 'synthetic-phone'};
  const call = {id: binding.callId, assistantId: binding.assistantId, phoneNumberId: binding.phoneNumberId};
  return ['generated_only', 'text_only', 'full_provider_progress', 'interrupted', 'late_yes'].map(name => {
    const evidence = new VapiSpokenTurnEvidence({binding, expected: {outputId: name, text, sentAt: timestamp,
      providerTurn: 2, modelTurnId: 'synthetic-model-turn'}, now: () => timestamp + 10000});
    const emit = patch => evidence.observe({authenticated: true, message: {call, timestamp: timestamp + 1000, ...patch}});
    if (name === 'generated_only') emit({type: 'model-output', turnId: 'synthetic-model-turn', output: text});
    else emit({type: 'assistant.speechStarted', turn: 2, source: 'model', text,
      ...(name === 'text_only' ? {} : {timing: {type: 'word-progress', wordsSpoken: 15, totalWords: 15}})});
    emit({type: 'speech-update', turn: 2, role: 'assistant', status: 'stopped', timestamp: timestamp + 2000});
    if (name === 'interrupted') emit({type: 'user-interrupted', turnId: 'synthetic-model-turn', timestamp: timestamp + 1500});
    if (name === 'late_yes') emit({type: 'transcript', role: 'user', transcriptType: 'final', transcript: 'Yes, you may.', timestamp: timestamp + 2500});
    return {name, source: 'synthetic_documented_event_shape', evidence: evidence.snapshot()};
  });
}

function createRehearsal({seed = {}, profile = 'testone'} = {}) {
  const stub = createDispatchStub();
  const call = {id: 'synthetic-controlled-turn-' + profile, ...TARGET, customer: {number: '+19055550102'}};
  const context = {...TARGET, businessName: 'Synthetic Electric', from: '+19055550100', owner: '+19055550101',
    eligible: true, textPermissionMode: MODE, requestRecordMode: true, timingQuestionsMode: true, intakeRecoveryMode: true};
  const message = {call, timestamp: Date.now(), toolCallList: [{}], artifact: {messages: []}};
  const env = {SMS_AUTOMATIC_NOTIFICATION_ENABLED: 'true', SMS_NOTIFICATION_DISPATCH_ENABLED: 'true'};
  const run = async (id, revision, patch) => {
    message.timestamp = Date.now();
    return record.execute({prisma: stub.db, authenticated: true, message, readContext: async () => structuredClone(context), env,
      toolCall: {id, name: record.TOOL, parameters: {action: 'update', expectedRevision: revision, fields: patch}}});
  };
  const pilot = new ControlledSpokenTurnPilot({scope: {businessId: TARGET.businessId, callId: call.id, profile},
    applyTurn: async ({event, patch, expectedRevision}) => {
      message.artifact.messages.push({role: 'user', message: event.text});
      // Seeded facts model already completed earlier intake. They are clearly
      // marked in the report, not passed off as extracted from this utterance.
      return run(event.id, expectedRevision, {...(expectedRevision === 0 ? seed : {}), ...patch});
    }});
  const playback = async receipt => {
    const result = await pilot.playback(receipt);
    if (receipt.status === 'completed' && !message.artifact.messages.some(row => row.outputId === receipt.id)) {
      // Append a complete assistant turn only after explicit simulated playback.
      message.artifact.messages.push({role: 'bot', message: receipt.text, outputId: receipt.id});
    }
    return result;
  };
  return {pilot, playback, message, stub, seed: structuredClone(seed)};
}

async function replay({inputs, seed, profile}) {
  const f = createRehearsal({seed, profile});
  const exchanges = [];
  for (const [index, text] of inputs.entries()) {
    const output = f.pilot.snapshot().output;
    const response = await f.pilot.turn({id: 'turn-' + (index + 1), sequence: index + 1,
      replyTo: output?.id || null, final: true, text});
    exchanges.push({user: text, assistant: completion(response).choices[0].message.content, reason: response.reason});
    if (response.speak) await f.playback({id: response.output.id, status: 'completed', text: response.output.text});
    if (response.status === 'paused') break;
  }
  return {synthetic: true, seed: f.seed, exchanges, state: f.pilot.snapshot(),
    limitations: ['No live provider or TTS audio tested', 'Playback receipts are simulated',
      'Runtime coordinator is in memory; restart recovery is not implemented',
      'The real backend adapter is Testone-only; signup profile tests shared controller logic, not provisioning',
      'Approved pricing, corrections, recording consent and notification flow require adapters before live use']};
}

async function main() {
  const cases = [
    {name: 'repair-paraphrase', inputs: ["I'm looking to get a ceiling fan fixed.", 'No.']},
    {name: 'installation', inputs: ['I need a ceiling fan installed.']},
    {name: 'fixture-only', inputs: ['Ceiling fan.', 'Repair.']},
    {name: 'city-and-callback', seed: {name: 'Synthetic Caller', requestType: 'installation', jobDetails: 'Ceiling fan installation',
      streetAddress: '1 Synthetic Street', safetyConcern: 'none', pricingDiscussed: false},
    inputs: ['I need a ceiling fan installed.', 'Welland', 'Of course.', 'Next week.', 'After lunch.']},
    {name: 'social-answer-does-not-become-city', seed: {name: 'Synthetic Caller', requestType: 'installation', jobDetails: 'Ceiling fan installation',
      streetAddress: '1 Synthetic Street', safetyConcern: 'none', pricingDiscussed: false}, inputs: ['I need a ceiling fan installed.', 'Hi', 'Hi']}
  ];
  const report = {schemaVersion: 1, scope: 'Offline controlled spoken turn proof; no production effects',
    cases: await Promise.all(cases.map(async ({name, ...scenario}) => ({name, ...await replay(scenario)}))),
    providerEvidenceExamples: providerEvidenceExamples()};
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}
if (require.main === module) main().catch(error => {process.stderr.write(error.code || error.message); process.exitCode = 1;});
module.exports = {createRehearsal, replay, providerEvidenceExamples};
