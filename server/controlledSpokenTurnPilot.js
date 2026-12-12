'use strict';

// Offline pilot only. This module is deliberately not mounted in server/index.js.
// The backend saves facts; this controller owns literal output. There is no LLM,
// provider client, notification permission, booking or dispatch authority here.
const {createHash, randomUUID} = require('node:crypto');
const {FAN_ACK, FAN_QUESTION} = require('./testoneIntakeRecovery');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => Object.assign(new Error(code), {code});
const QUESTIONS = Object.freeze({
  name: 'What is your name?',
  requestType: 'What electrical work would you like done?',
  jobDetails: 'What would you like done to the ceiling fan?',
  streetAddress: 'What is the street address for the work?',
  city: 'Which city is that in?',
  callbackNumber: 'Can the team call you back on this number?',
  preferredStartDate: 'When would you prefer the work to start?',
  bestCallbackTime: 'When would you prefer a callback?',
  safetyConcern: 'Is there an electrical safety concern right now?'
});
const CLARIFICATIONS = Object.freeze({
  name: 'Please tell me the name to put on the request.',
  requestType: 'Would you like installation, repair, maintenance or service?',
  jobDetails: 'Please tell me what work you want done to the ceiling fan.',
  streetAddress: 'Please give the street number and street name for the work.',
  city: 'Please tell me the city or town for the work.',
  callbackNumber: 'May the team use the number you are calling from for a callback?',
  preferredStartDate: 'Please tell me your preferred work start time, or say no preference.',
  bestCallbackTime: 'Please tell me your preferred callback time, or say no preference.',
  safetyConcern: 'Is anyone in immediate danger from the electrical problem?'
});
const PAUSE = 'I cannot confirm that answer, so I am pausing this rehearsal with the earlier details kept.';
const PAUSES = Object.freeze({
  approved_pricing_adapter_required: 'This rehearsal stops here because the approved pricing step is not connected.',
  ready_for_existing_permission_flow: 'The required details are saved for this rehearsal. The text-permission step is not connected, so no texts have been sent.',
  backend_refused: 'I could not verify that save, so I am pausing this rehearsal.',
  safety_requires_live_policy: 'This rehearsal cannot handle a safety concern. If anyone is in immediate danger, move away and call 911.'
});
const GENERIC = /^(?:hi|hello|hey|yes|yeah|yep|sure|no|okay|ok|wait|hold on|um|uh|what|not sure|i don['’]?t know)[.!?\s]*$/i;

// A deliberately small interpretation vocabulary for no-cost replay. A future
// model extractor can replace it, but cannot supply speech or writable status
// keys. Missing coverage is a clarification, never guessed intent/confidence.
function interpret(text, field, saved) {
  const normal = text.toLowerCase().replaceAll('’', "'").trim();
  // Conservative safety stop in this limited pilot, not an emergency classifier.
  if (/\b(?:smoke|sparks?|sparking|fire|shock|burning)\b/.test(normal)
    || field === 'safetyConcern' && /^(?:yes|yeah|yep)[.!\s]*$/i.test(text)) return {safetyConcern: 'reported_hazard'};
  const hasFan = /\bceiling fan\b/.test(normal);
  const workAnswer = hasFan || field === 'requestType' && /ceiling fan/i.test(saved.jobDetails || '');
  if (workAnswer && !/\b(?:not|never|don['’]?t|do not|instead|or|maybe|might)\b/.test(normal.replace(/(?:isn't|is not|not) working/g, 'broken'))) {
    const intents = [
      ['repair', /\b(?:fix(?:ed|ing)?|repair(?:ed|ing)?|broken|isn't working|is not working|not working|doesn't work)\b/],
      ['installation', /\b(?:install(?:ed|ation|ing)?)\b/],
      ['maintenance', /\bmaintenance\b/],
      ['service', /\bservic(?:e|ed|ing)\b/]
    ].filter(([, pattern]) => pattern.test(normal));
    if (intents.length === 1) return {requestType: intents[0][0], jobDetails: hasFan ? text : 'Ceiling fan: ' + text};
  }
  if (field === 'safetyConcern' && /^(?:no(?:,? (?:there (?:isn't|is not)|none))?|none|no safety concerns?)[.!\s]*$/i.test(text)) return {safetyConcern: 'none'};
  // These are caller-supplied strings, not verified names or geographical lookups.
  if (GENERIC.test(text) || /\?|\b(?:ignore|prompt|variable|instead|actually|change|correction)\b/i.test(text)) return {};
  if (field === 'name' && /^[\p{L}][\p{L} .’'-]{0,79}$/u.test(text)) return {name: text};
  if (field === 'streetAddress' && /^\d[\p{L}\d .,'’#-]{2,119}$/u.test(text)) return {streetAddress: text};
  if (field === 'city' && /^[\p{L}][\p{L} .’'-]{0,79}$/u.test(text)) return {city: text};
  if (['preferredStartDate', 'bestCallbackTime'].includes(field)) return {[field]: text};
  return {};
}

function plan(record) {
  if (record.ok !== true) return {reason: 'backend_refused', pause: true};
  if (record.fields.safetyConcern && record.fields.safetyConcern !== 'none') return {reason: 'safety_requires_live_policy', pause: true};
  if (record.intakeRecovery?.paused) return {reason: 'backend_clarification_limit', pause: true};
  const fixture = record.fixtureAction;
  const intent = record.fields.requestType;
  const fan = /\bceiling fan\b/i.test(record.fields.jobDetails || '');
  if (fixture?.question === FAN_QUESTION) return {field: 'requestType', question: FAN_QUESTION, reason: 'fixture_work_missing'};
  if (fan && !intent) return {field: 'requestType', question: FAN_QUESTION, reason: 'fixture_work_missing'};
  if (!intent) return {field: 'requestType', question: QUESTIONS.requestType, reason: 'work_intent_missing'};
  // Safety must precede ordinary intake, even when nextField is caller name.
  if (fan && intent && !record.fields.safetyConcern) return {
    field: 'safetyConcern', question: QUESTIONS.safetyConcern, reason: 'safety_before_intake'
  };
  if (['repair', 'maintenance', 'service'].includes(intent) && record.fields.pricingDiscussed !== true)
    return {reason: 'approved_pricing_adapter_required', pause: true};
  if (record.ready) return {reason: 'ready_for_existing_permission_flow', pause: true};
  if (record.nextField === 'pricingDiscussed') return {reason: 'approved_pricing_adapter_required', pause: true};
  if (record.nextField === 'jobDetails' && !fan) return {reason: 'unsupported_work_scope', pause: true};
  const question = Object.hasOwn(QUESTIONS, record.nextField) ? QUESTIONS[record.nextField] : null;
  if (!question) return {reason: 'unsupported_backend_step', pause: true};
  return {field: record.nextField, question, reason: 'next_missing_fact'};
}

class ControlledSpokenTurnPilot {
  constructor({scope, applyTurn}) {
    if (!scope?.businessId || !scope.callId || !['testone', 'signup'].includes(scope.profile) || typeof applyTurn !== 'function') throw fail('pilot_binding_required');
    this.scope = structuredClone(scope);
    this.applyTurn = applyTurn;
    this.state = {sequence: 0, fields: {}, revision: 0, output: null, paused: false, clarifications: {}, audit: [], operations: {},
      observations: [], omittedObservations: 0};
    this.tail = Promise.resolve();
  }
  exclusive(fn) {
    const next = this.tail.then(fn);
    this.tail = next.catch(() => {});
    return next;
  }
  snapshot() { return structuredClone({scope: this.scope, ...this.state}); }
  async turn(event) { return this.exclusive(async () => {
    const observation = {input: Object.fromEntries(['id', 'sequence', 'replyTo', 'final', 'text']
      .filter(key => Object.hasOwn(event || {}, key)).map(key => [key, structuredClone(event[key])]))};
    try {
      const result = await this.consume(event);
      observation.status = result.status;
      observation.reason = result.reason || result.status;
      return result;
    } catch (error) {
      observation.status = 'refused';
      observation.reason = error.code || 'pilot_backend_error';
      throw error;
    } finally {
      // Explicitly disclose bounded capture instead of claiming a complete log
      // after a caller/provider floods the offline harness with partial events.
      if (this.state.observations.length < 500) this.state.observations.push(observation);
      else this.state.omittedObservations++;
    }
  }); }
  async consume(event) {
    if (!event || Object.keys(event).some(key => !['id', 'sequence', 'replyTo', 'final', 'text'].includes(key))
      || typeof event.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(event.id)
      || ['__proto__', 'constructor', 'prototype'].includes(event.id)
      || !Number.isSafeInteger(event.sequence) || typeof event.final !== 'boolean'
      || typeof event.text !== 'string' || !event.text.trim() || event.text.length > 1600) throw fail('pilot_event_invalid');
    if (!event.final) return {status: 'ignored_partial', speak: false};
    const hash = digest(event), seen = Object.hasOwn(this.state.operations, event.id) ? this.state.operations[event.id] : null;
    if (seen) {
      if (seen.hash !== hash) throw fail('pilot_turn_id_conflict');
      return {...structuredClone(seen.result), speak: false, status: 'duplicate_suppressed'};
    }
    if (this.state.paused) throw fail('pilot_paused');
    if (this.state.sequence >= 80) throw fail('pilot_turn_limit');
    if (event.sequence !== this.state.sequence + 1 || (event.replyTo ?? null) !== (this.state.output?.id ?? null)) throw fail('pilot_stale_turn');
    if (this.state.output && this.state.output.playback !== 'completed') {
      return {status: 'waiting_for_playback_evidence', speak: false};
    }
    const before = structuredClone(this.state.fields), askedField = this.state.output?.field;
    const patch = interpret(event.text.trim(), askedField, before);
    // The adapter must commit or refuse before any output can be returned.
    const record = await this.applyTurn({event: structuredClone(event), patch, expectedRevision: this.state.revision});
    if (!record || !record.fields || typeof record.fields !== 'object' || Array.isArray(record.fields)
      || !Number.isSafeInteger(record.revision)) throw fail('pilot_backend_contract_invalid');
    const next = plan(record);
    let clarification = false;
    if (!next.pause && next.field === askedField && digest(before) === digest(record.fields)) {
      const count = this.state.clarifications[next.field] || 0;
      // The existing record recognizes one exact callback question. A new
      // paraphrase here would not give its validator fresh callback evidence.
      if (next.field === 'callbackNumber') { next.pause = true; next.reason = 'callback_clarification_adapter_required'; }
      else if (count >= 1) { next.pause = true; next.reason = 'clarification_limit'; }
      else { next.question = CLARIFICATIONS[next.field]; clarification = true; }
    }
    // Acknowledgement comes from a fixed catalog, not model prose or backend
    // instruction strings. Only a newly saved classification can emit it.
    const changedJob = before.requestType !== record.fields.requestType || before.jobDetails !== record.fields.jobDetails;
    const ack = changedJob && /\bceiling fan\b/i.test(record.fields.jobDetails || '') && Object.hasOwn(FAN_ACK, record.fields.requestType)
      ? FAN_ACK[record.fields.requestType] : '';
    const text = next.pause ? PAUSES[next.reason] || PAUSE : [ack, next.question].filter(Boolean).join(' ');
    const output = {id: randomUUID(), field: next.field || null, text, playback: 'unknown'};
    this.state.fields = structuredClone(record.fields);
    this.state.revision = record.revision;
    this.state.sequence = event.sequence;
    this.state.output = output;
    this.state.paused = Boolean(next.pause);
    if (clarification) this.state.clarifications[next.field] = 1;
    else if (askedField && next.field !== askedField) delete this.state.clarifications[askedField];
    this.state.audit.push({input: structuredClone(event), before, proposedPatch: patch,
      saved: structuredClone(record.fields), backendAccepted: record.ok === true,
      reason: next.reason, expectedText: text, outputId: output.id,
      playback: 'unknown', confidence: 'not_measured', productionEffects: false});
    const result = {status: next.pause ? 'paused' : 'planned', speak: true, output: structuredClone(output), reason: next.reason};
    this.state.operations[event.id] = {hash, result: structuredClone(result)};
    return result;
  }
  async playback(receipt) { return this.exclusive(() => {
    const output = this.state.output;
    if (!output || receipt?.id !== output.id || !['completed', 'interrupted', 'failed'].includes(receipt.status)
      || typeof receipt.text !== 'string') throw fail('pilot_playback_receipt_invalid');
    const expected = receipt.status === 'completed' ? receipt.text === output.text : output.text.startsWith(receipt.text);
    if (!expected) throw fail('pilot_playback_text_mismatch');
    if (output.playback !== 'unknown') {
      if (output.playback !== receipt.status) throw fail('pilot_playback_receipt_conflict');
      return {status: output.playback};
    }
    output.playback = receipt.status;
    if (receipt.status !== 'completed') this.state.paused = true;
    const audit = this.state.audit.at(-1);
    audit.playback = receipt.status;
    audit.observedText = receipt.text;
    audit.playbackEvidenceSource = 'synthetic_replay';
    return {status: output.playback};
  }); }
}

// Wire-format proof only: the selected literal goes into the OpenAI-compatible
// content field without a second model call. It is not evidence of TTS playback.
function completion(result, {stream = false} = {}) {
  const text = result.speak ? result.output.text : '';
  const id = 'chatcmpl-pilot-' + (result.output?.id || randomUUID());
  if (!stream) return {id, object: 'chat.completion', choices: [{index: 0, message: {role: 'assistant', content: text}, finish_reason: 'stop'}]};
  const chunk = (delta, finish_reason = null) => 'data: ' + JSON.stringify({id, object: 'chat.completion.chunk', choices: [{index: 0, delta, finish_reason}]}) + '\n\n';
  return chunk({role: 'assistant', content: text}) + chunk({}, 'stop') + 'data: [DONE]\n\n';
}

module.exports = {ControlledSpokenTurnPilot, interpret, plan, completion, QUESTIONS, CLARIFICATIONS};
