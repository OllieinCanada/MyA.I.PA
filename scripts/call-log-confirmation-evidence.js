'use strict';
// Read-only, encrypted-operator diagnostic. Never return raw logs or asset URLs.
const zlib = require('node:zlib');
const { conversation } = require('../server/callForensics');
const { allowedAsset, publicAssetTarget, readPinnedAsset, assetUrlMetadata } = require('./public-provider-asset');
const LIMIT = 20 * 1024 * 1024;
function projectEntries(entries, call) {
  const snapshots = [], seen = new Set(), controllerErrors = [], controllerRequests = [], diagnostics = new Set();
  let visited = 0, limited = false;
  function diagnostic(target, value) {
    const key = JSON.stringify(value);
    if (diagnostics.has(key)) return;
    diagnostics.add(key);
    if (target.length < 12) target.push(value); else limited = true;
  }
  function visit(value, depth, parentStatus = null) {
    if (++visited > 100000 || depth > 16) { limited = true; return; }
    if (typeof value === 'string') {
      if (value.length <= 1000000 && /^[\s]*[\[{]/.test(value)) {
        try { visit(JSON.parse(value), depth + 1, parentStatus); } catch { /* Non-JSON log text. */ }
      }
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (value.call?.id && value.call.id !== call.id) return;
    const status = [value.statusCode, value.httpStatus, value.status, parentStatus]
      .find(x => Number.isInteger(x) && x >= 100 && x <= 599) ?? null;
    if (/^(?:controlled_[a-z_]{1,100}|notification_[a-z_]{1,100}|VAPI_BUSINESS_ROUTE_[A-Z_]{1,100})$/.test(value.code || '')) {
      diagnostic(controllerErrors, {source:'linked_provider_log', code:value.code, httpStatus:status,
        backendReceiptProven:false});
    }
    if (value.model === 'myaipa-controlled-v1' && value.call?.id === call.id && Array.isArray(value.messages)) {
      diagnostic(controllerRequests, {source:'linked_provider_log', exactCall:true,
        assistantIdPresent:typeof value.call.assistantId === 'string', assistantIdMatches:value.call.assistantId === call.assistantId && Boolean(call.assistantId),
        phoneNumberIdPresent:typeof value.call.phoneNumberId === 'string', phoneNumberIdMatches:value.call.phoneNumberId === call.phoneNumberId && Boolean(call.phoneNumberId),
        topLevelPhonePresent:Boolean(value.phoneNumber), topLevelCustomerPresent:Boolean(value.customer),
        timestampKind:value.timestamp == null ? 'absent' : typeof value.timestamp,
        messageCount:value.messages.length,
        lastRole:['system','assistant','bot','user','tool'].includes(value.messages.at(-1)?.role) ? value.messages.at(-1).role : 'other',
        backendReceiptProven:false});
    }
    if (value.type === 'tool-calls' && value.call?.id === call.id
      && value.call.assistantId === call.assistantId && value.call.phoneNumberId === call.phoneNumberId) {
      const projected = conversation(value.artifact?.messages);
      const tools = Array.isArray(value.toolCallList) ? value.toolCallList.filter(t =>
        typeof t?.id === 'string' && t.id.length <= 200
        && /^send_call_summaries_auto_\d{4}_[a-f0-9]{8}_v\d+$/i.test(t.name || t.function?.name || ''))
        .slice(0, 4).map(t => ({ id: t.id, name: t.name || t.function.name })) : [];
      if (tools.length) {
        const snapshot = { source: 'retained_log_tool_calls_envelope',
          // Presence/equality only: do not export additional caller numbers.
          callerNumberPresent: typeof value.call.customer?.number === 'string',
          callerMatchesFinalCall: typeof call.customer?.number === 'string'
            && value.call.customer?.number === call.customer.number,
          timestamp: typeof value.timestamp === 'number' && Number.isFinite(value.timestamp) ? value.timestamp : null,
          tools, conversation: projected };
        const key = JSON.stringify(snapshot);
        if (!seen.has(key)) {
          seen.add(key);
          if (snapshots.length < 12) snapshots.push(snapshot); else limited = true;
        }
      }
    }
    for (const [key, child] of Object.entries(value)) {
      // Never inspect credentials or unrelated assistant/system configuration.
      if (/^(?:headers|authorization|cookie|server|assistant|system|environmentVariables|apiKey|token|password|secret|credentials?)$/i.test(key)) continue;
      if (visited > 100000) { limited = true; break; }
      visit(child, depth + 1, status);
    }
  }
  for (const entry of entries) visit(entry, 0);
  return { status: snapshots.length ? 'snapshots_found' : 'no_exact_tool_envelope_found',
    snapshots, controllerErrors, controllerRequests, traversalLimited: limited,
    // A pipeline log is not proof of HTTP delivery or backend receipt.
    backendReceiptProven: false };
}
async function callLogConfirmationEvidence(call, { fetchImpl, lookup } = {}) {
  const url = call.artifact?.presignedLogUrl || call.artifact?.logUrl;
  if (!url) return { status: 'log_asset_unavailable', snapshots: [] };
  if (!allowedAsset(url)) return { status: 'log_asset_url_not_allowed', urlMetadata: assetUrlMetadata(url), snapshots: [] };
  const assetHost = new URL(url).hostname;
  let target;
  try { target = await publicAssetTarget(url, { lookup }); }
  catch { return { status: 'log_asset_network_unavailable', assetHost, snapshots: [] }; }
  try {
    const options = { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000) };
    const r = fetchImpl ? await fetchImpl(url, options) : await readPinnedAsset(target, options);
    if (!r.ok) return { status: 'log_asset_read_unavailable', assetHost, snapshots: [] };
    if (Number(r.headers.get('content-length')) > LIMIT) throw Error('LIMIT');
    // Streaming bounds apply even when Content-Length is missing or incorrect.
    const parts = []; let bytes = 0;
    for await (const chunk of r.body) {
      bytes += chunk.length;
      if (bytes > LIMIT) throw Error('LIMIT');
      parts.push(chunk);
    }
    const raw = Buffer.concat(parts);
    const body = raw[0] === 31 && raw[1] === 139 ? zlib.gunzipSync(raw, { maxOutputLength: LIMIT }) : raw;
    const entries = []; let malformedLines = 0, oversizedLines = 0;
    for (const line of body.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (line.length > 1000000) { oversizedLines++; continue; }
      try { entries.push(JSON.parse(line)); } catch { malformedLines++; }
    }
    return { ...projectEntries(entries, call), assetHost, malformedLines, oversizedLines };
  } catch { return { status: 'log_asset_read_unavailable', assetHost, snapshots: [] }; }
}
module.exports = { allowedAsset, projectEntries, callLogConfirmationEvidence };
