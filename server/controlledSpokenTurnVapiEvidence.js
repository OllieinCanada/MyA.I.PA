'use strict';

// Provider-contract adapter for the offline pilot. This evaluates authenticated,
// scoped events; it never sends messages, modifies intake, or grants permission.
// Contract: https://docs.vapi.ai/server-url/events (read 2026-12-12).
const {createHash} = require('node:crypto');
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => Object.assign(new Error(code), {code});

class VapiSpokenTurnEvidence {
  constructor({binding, expected, now = Date.now, maxAgeMs = 60000}) {
    if (!Number.isSafeInteger(binding?.businessId) || binding.businessId < 1
      || ['callId', 'assistantId', 'phoneNumberId'].some(key => typeof binding[key] !== 'string' || !binding[key])
      || typeof expected?.outputId !== 'string' || !expected.outputId || typeof expected.text !== 'string'
      || !expected.text || expected.text.length > 1600 || !Number.isSafeInteger(expected.sentAt)
      || !Number.isSafeInteger(expected.providerTurn) || expected.providerTurn < 0
      || typeof expected.modelTurnId !== 'string' || !expected.modelTurnId
      || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1000 || maxAgeMs > 60000) throw fail('vapi_evidence_binding_required');
    this.binding = structuredClone(binding);
    this.expected = structuredClone(expected);
    this.now = now;
    this.maxAgeMs = maxAgeMs;
    this.seen = new Set();
    this.state = {events: [], refusals: [], omittedEvents: 0, latestProgressAt: null,
      latestSpeechAt: null, stoppedAt: null, matchedText: false, mismatch: false,
      interrupted: false, providerFailed: false, fullWordProgress: false,
      latestProgressHash: null, ambiguousProgress: false,
      finalInputs: [], confidence: 'not_measured'};
  }
  observe({authenticated, message}) {
    const refuse = reason => {
      if (this.state.refusals.length < 40) this.state.refusals.push(reason);
      return {accepted: false, reason};
    };
    if (authenticated !== true) return refuse('unauthenticated');
    const call = message?.call;
    if (call?.id !== this.binding.callId || call.assistantId !== this.binding.assistantId
      || call.phoneNumberId !== this.binding.phoneNumberId) return refuse('wrong_call_binding');
    const timestamp = message.timestamp;
    if (!Number.isSafeInteger(timestamp) || timestamp < this.expected.sentAt
      || timestamp > this.now() + 5000 || this.now() - timestamp > this.maxAgeMs) return refuse('stale_or_invalid_timestamp');
    // Fingerprint only contract fields. Do not copy arbitrary call metadata,
    // assistant configuration, headers or artifacts into this evidence store.
    const key = fingerprint(Object.fromEntries(['type', 'timestamp', 'role', 'status', 'turn', 'turnId',
      'source', 'text', 'timing', 'transcript', 'transcriptType', 'output', 'component', 'failed']
      .filter(field => Object.hasOwn(message, field)).map(field => [field, message[field]])));
    if (this.seen.has(key)) return {accepted: true, duplicate: true};
    if (this.seen.size >= 200) { this.state.omittedEvents++; return refuse('capture_limit'); }
    let result;
    if (message.type === 'model-output') {
      if (message.turnId !== this.expected.modelTurnId) return refuse('wrong_model_turn');
      result = {kind: 'generation_only'};
    } else if (message.type === 'speech-update') {
      if (message.role !== 'assistant' || message.turn !== this.expected.providerTurn
        || !['started', 'stopped'].includes(message.status)) return refuse('wrong_speech_turn_or_role');
      if (message.status === 'stopped') this.state.stoppedAt = Math.max(timestamp, this.state.stoppedAt || 0);
      result = {kind: 'provider_speech_' + message.status};
    } else if (message.type === 'assistant.speechStarted') {
      if (message.turn !== this.expected.providerTurn || typeof message.text !== 'string'
        || message.text.length > 1600 || !['model', 'force-say', 'custom-voice'].includes(message.source)) return refuse('invalid_speech_progress');
      const timing = message.timing;
      let fullWordProgress = false;
      // A text-only event carries the full accumulated text, not a cursor.
      // Force-say has no provider word alignment even with ElevenLabs/Minimax.
      if (message.source !== 'force-say' && timing?.type === 'word-progress') {
        const {wordsSpoken, totalWords} = timing;
        if (!Number.isSafeInteger(wordsSpoken) || !Number.isSafeInteger(totalWords)
          || wordsSpoken < 0 || totalWords < 0 || wordsSpoken > totalWords) return refuse('invalid_word_progress');
        // totalWords=0 is a documented sentinel, not evidence of completion.
        fullWordProgress = totalWords > 0 && wordsSpoken === totalWords && message.text === this.expected.text;
      }
      this.state.latestSpeechAt = Math.max(timestamp, this.state.latestSpeechAt || 0);
      if (!this.expected.text.startsWith(message.text)) this.state.mismatch = true;
      if (message.text === this.expected.text) this.state.matchedText = true;
      const progressHash = fingerprint([message.text, message.source, timing || null]);
      if (timestamp === this.state.latestProgressAt && progressHash !== this.state.latestProgressHash) this.state.ambiguousProgress = true;
      if (this.state.latestProgressAt === null || timestamp >= this.state.latestProgressAt) {
        this.state.fullWordProgress = fullWordProgress;
        this.state.latestProgressAt = timestamp;
        this.state.latestProgressHash = progressHash;
      }
      result = {kind: 'provider_speech_progress', text: message.text,
        timing: timing?.type || 'text_only', source: message.source};
    } else if (message.type === 'user-interrupted') {
      if (message.turnId && message.turnId !== this.expected.modelTurnId) return refuse('wrong_interrupted_turn');
      // Missing turnId cannot clear an interruption. Preserve the uncertainty.
      this.state.interrupted = true;
      result = {kind: 'interrupted', correlation: message.turnId ? 'model_turn' : 'call_only'};
    } else if (message.type === 'provider.failed') {
      this.state.providerFailed = true;
      result = {kind: 'provider_failed'};
    } else if (message.type === 'transcript' || message.type === 'transcript[transcriptType="final"]') {
      if (message.role !== 'user' || message.type === 'transcript' && message.transcriptType !== 'final') return refuse('not_final_caller_input');
      if (typeof message.transcript !== 'string' || !message.transcript.trim() || message.transcript.length > 1600) return refuse('invalid_caller_input');
      // A transcript event has no documented output/question ID or speech-time
      // interval. Arrival after sentAt does not establish what it answers.
      this.state.finalInputs.push({text: message.transcript, timestamp, questionCorrelation: 'unknown'});
      result = {kind: 'final_input_observed_correlation_unknown'};
    } else return refuse('unsupported_event');
    this.seen.add(key);
    this.state.events.push({timestamp, ...result});
    return {accepted: true, ...result};
  }
  snapshot() {
    const state = structuredClone(this.state);
    const completeProgress = state.fullWordProgress && state.latestProgressAt !== null
      && state.latestSpeechAt !== null && state.stoppedAt !== null
      && state.stoppedAt >= state.latestProgressAt && state.stoppedAt >= state.latestSpeechAt;
    return {binding: structuredClone(this.binding), expected: structuredClone(this.expected), ...state,
      providerReportsFullPlayback: Boolean(completeProgress && state.matchedText && !state.mismatch
        && !state.ambiguousProgress && !state.interrupted && !state.providerFailed && !state.omittedEvents),
      audioVerified: false, callerHeardVerified: false, grantsTextPermission: false,
      safeToAdvanceIntake: false,
      boundary: 'Provider progress is not independent audio review or final-input/question correlation.'};
  }
}

module.exports = {VapiSpokenTurnEvidence};
