'use strict';
// Read-only, encrypted-operator diagnostic. Never return raw logs or asset URLs.
const zlib = require('node:zlib');
const { conversation } = require('../server/callForensics');
const LIMIT = 20 * 1024 * 1024;
function allowedAsset(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port
      && (u.hostname === 'storage.vapi.ai'
        || /^vapi[a-z0-9-]*\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(u.hostname));
  } catch { return false; }
}
function projectEntries(entries, call) {
  const snapshots = [], seen = new Set();
  let visited = 0, limited = false;
  function visit(value, depth) {
    if (++visited > 100000 || depth > 16) { limited = true; return; }
    if (typeof value === 'string') {
      if (value.length <= 1000000 && /^[\s]*[\[{]/.test(value)) {
        try { visit(JSON.parse(value), depth + 1); } catch { /* Non-JSON log text. */ }
      }
      return;
    }
    if (!value || typeof value !== 'object') return;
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
      if (['headers','authorization','cookie','server','assistant','system','environmentVariables'].includes(key)) continue;
      if (visited > 100000) { limited = true; break; }
      visit(child, depth + 1);
    }
  }
  for (const entry of entries) visit(entry, 0);
  return { status: snapshots.length ? 'snapshots_found' : 'no_exact_tool_envelope_found',
    snapshots, traversalLimited: limited,
    // A pipeline log is not proof of HTTP delivery or backend receipt.
    backendReceiptProven: false };
}
async function callLogConfirmationEvidence(call, { fetchImpl = fetch } = {}) {
  const url = call.artifact?.presignedLogUrl || call.artifact?.logUrl;
  if (!url) return { status: 'log_asset_unavailable', snapshots: [] };
  if (!allowedAsset(url)) return { status: 'log_asset_host_not_allowed', snapshots: [] };
  try {
    const r = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { status: 'log_asset_read_unavailable', snapshots: [] };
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
    return { ...projectEntries(entries, call), malformedLines, oversizedLines };
  } catch { return { status: 'log_asset_read_unavailable', snapshots: [] }; }
}
module.exports = { allowedAsset, projectEntries, callLogConfirmationEvidence };
