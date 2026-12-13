// Diagnostic metadata only. These events never grant signup permission.
const MAX_VERIFICATION_EVENTS = 8;
const PROVIDERS = Object.freeze({ recaptcha: 'Google', turnstile: 'Cloudflare' });
const EVENT_REASONS = Object.freeze({
  loading: ['widget_loading'], ready: ['widget_ready'],
  interaction_required: ['interaction_requested'], completed: ['proof_received'],
  expired: ['proof_expired'], reset: ['widget_unmounted', 'submission_retry'],
  error: ['provider_error', 'script_load_error', 'widget_render_error', 'configuration_missing', 'load_timeout', 'challenge_timeout'],
});
const REASON_LABELS = Object.freeze({
  widget_loading: 'The verification widget is loading.',
  widget_ready: 'The widget loaded; completion has not been observed.',
  interaction_requested: 'The widget asked the visitor to complete a challenge.',
  proof_received: 'The browser received a verification proof; server acceptance is separate.',
  proof_expired: 'The widget reported that its verification proof expired.',
  widget_unmounted: 'The widget closed; a fresh check is needed when it opens again.',
  submission_retry: 'The submission did not complete; fresh verification is required for retry.',
  provider_error: 'The widget reported an error; the underlying cause may be unknown.',
  script_load_error: 'The browser could not load the verification script.',
  widget_render_error: 'The verification widget could not be displayed.',
  configuration_missing: 'The required public verification configuration is missing.',
  load_timeout: 'The widget did not become ready within 20 seconds.',
  challenge_timeout: 'The provider reported that the challenge timed out.',
});
// https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/
const CLOUDFLARE_CODES = Object.freeze({
  '110200': 'Cloudflare reports that this website domain is not authorized for its verification key.',
  '110600': 'Cloudflare reports that the challenge timed out; the visitor’s clock may also need checking.',
  '110620': 'Cloudflare reports that the interaction timed out before it was completed.',
  '200100': 'Cloudflare reports a browser clock or cached-challenge problem.',
});
const eventExplanation = (provider, event) => provider === 'turnstile' && event.reason === 'provider_error'
  && Object.prototype.hasOwnProperty.call(CLOUDFLARE_CODES, event.code) ? CLOUDFLARE_CODES[event.code] : REASON_LABELS[event.reason];
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function safeWidgetCode(provider, code) {
  // Cloudflare publishes six-digit widget error codes. Never retain arbitrary
  // callback strings, exception messages, tokens, URLs or browser fingerprints.
  return provider === 'turnstile' && typeof code === 'string' && /^\d{6}$/.test(code) ? code : '';
}
function createVerificationObservation(configuredProvider) {
  const providers = configuredProvider === 'turnstile+recaptcha' ? ['recaptcha', 'turnstile']
    : own(PROVIDERS, configuredProvider) ? [configuredProvider] : [];
  return { providers: providers.map(provider => ({ provider, dropped: 0, events: [] })) };
}
function recordVerificationEvent(previous, input, now = Date.now()) {
  if (!own(PROVIDERS, input?.provider) || !own(EVENT_REASONS, input?.state)
    || !EVENT_REASONS[input.state].includes(input.reason) || !Number.isSafeInteger(now) || now < 0) return previous;
  return { providers: previous.providers.map(row => {
    if (row.provider !== input.provider) return row;
    const last = row.events.at(-1), code = input.state === 'error' ? safeWidgetCode(input.provider, input.code) : '';
    if (last?.state === input.state && last?.reason === input.reason && last?.code === code) return row;
    const id = globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const n = Math.floor(Math.random() * 16); return (c === 'x' ? n : (n & 3) | 8).toString(16); });
    const event = { id, sequence: (last?.sequence || 0) + 1, at: Math.max(now, last?.at || 0), state: input.state, reason: input.reason, code };
    return { ...row, events: [...row.events, event].slice(-MAX_VERIFICATION_EVENTS),
      dropped: row.dropped + (row.events.length === MAX_VERIFICATION_EVENTS ? 1 : 0) };
  }) };
}
function validVerificationObservation(value) {
  const keys = (v, allowed) => v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length === allowed.length && Object.keys(v).every(k => allowed.includes(k));
  if (!keys(value, ['providers']) || !Array.isArray(value.providers) || value.providers.length > 2) return false;
  const seen = new Set();
  return value.providers.every(row => {
    if (!keys(row, ['provider', 'events', 'dropped']) || !own(PROVIDERS, row.provider) || seen.has(row.provider)
      || !Number.isSafeInteger(row.dropped) || row.dropped < 0 || row.dropped > 10000
      || !Array.isArray(row.events) || row.events.length > MAX_VERIFICATION_EVENTS) return false;
    seen.add(row.provider);
    let sequence = row.dropped; const ids = new Set();
    return row.events.every(event => {
      if (!keys(event, ['id', 'sequence', 'at', 'state', 'reason', 'code'])
        || typeof event.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(event.id) || ids.has(event.id) || event.sequence !== sequence + 1
        || !Number.isSafeInteger(event.at) || event.at < 0 || !own(EVENT_REASONS, event.state)
        || !EVENT_REASONS[event.state].includes(event.reason) || typeof event.code !== 'string'
        || event.code !== (event.state === 'error' ? safeWidgetCode(row.provider, event.code) : '')) return false;
      ids.add(event.id); sequence = event.sequence; return true;
    });
  });
}
// Retain server-observed events across refreshes; browser event IDs make
// repeated full snapshots idempotent. Server receipt order is authoritative for
// the history order, while event.at remains explicitly browser-reported time.
function mergeVerificationObservation(previous, incoming) {
  if (!validVerificationObservation(previous)) return incoming;
  return { providers: incoming.providers.map(row => {
    const old = previous.providers.find(p => p.provider === row.provider);
    if (!old) return row;
    const seen = new Set(old.events.map(e => e.id));
    const added = row.events.filter(e => !seen.has(e.id));
    const all = [...old.events, ...added];
    const dropped = Math.max(old.dropped, row.dropped) + Math.max(0, all.length - MAX_VERIFICATION_EVENTS);
    const events = all.slice(-MAX_VERIFICATION_EVENTS).map((e, i) => ({ ...e, sequence: dropped + i + 1 }));
    return { provider: row.provider, dropped, events };
  }) };
}
function verificationReport(value) {
  if (!validVerificationObservation(value)) return { source: 'not_observed', providers: [] };
  return { source: 'browser_reported', providers: value.providers.map(row => {
    const latest = row.events.at(-1);
    return { ...row, label: PROVIDERS[row.provider], state: latest?.state || 'not_observed',
      explanation: latest ? eventExplanation(row.provider, latest) : 'No widget events were captured; the cause is unknown.',
      events: row.events.map(event => ({ ...event, explanation: eventExplanation(row.provider, event) })) };
  }) };
}
function verificationReportLines(value) {
  return value?.providers?.map(row => {
    const latest = row.events.at(-1), failure = row.events.findLast(e => ['expired', 'error'].includes(e.state));
    return `${row.label}: ${row.explanation}${latest?.code ? ' Provider code: ' + latest.code + '.' : ''}`
      + (failure && failure.id !== latest?.id ? ` Earlier issue: ${failure.explanation}${failure.code ? ' Provider code: ' + failure.code + '.' : ''}` : '')
      + (row.dropped ? ' Older history is partial.' : '');
  }) || [];
}
module.exports = { MAX_VERIFICATION_EVENTS, createVerificationObservation, recordVerificationEvent,
  safeWidgetCode, validVerificationObservation, mergeVerificationObservation, verificationReport, verificationReportLines };
