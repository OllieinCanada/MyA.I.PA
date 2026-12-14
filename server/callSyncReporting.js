// Reporting only. Never grants a business route, dispatch admission or completion.
const fs = require('node:fs');
const crypto = require('node:crypto');
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const proofs = new WeakMap();
const exclusionProofs = new WeakMap();
const qaEvidenceProofs = new WeakMap();
const categories = ['verified_simulation', 'signup_intake', 'unresolved_routing', 'verified_qa_caller'];
const id = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

function parseSimulationEvidence(data) {
  if (data?.schemaVersion !== 1 || data.reportingOnly !== true || !Array.isArray(data.sources)
    || !data.sources.length || data.sources.length > 100 || !Array.isArray(data.calls)
    || !data.calls.length || data.calls.length > 500) throw Error('SIMULATION_REPORT_EVIDENCE_INVALID');
  const sources = new Set(data.sources.map(s => s.sha256));
  if (sources.size !== data.sources.length || [...sources].some(s => !HASH.test(s))) throw Error('SIMULATION_REPORT_EVIDENCE_INVALID');
  const entries = new Map();
  for (const row of data.calls) {
    if (!UUID.test(row?.callId || '') || row.type !== 'vapi.websocketCall'
      || !['tester', 'target'].includes(row.role) || !sources.has(row.sourceSha256)
      || entries.has(row.callId)) throw Error('SIMULATION_REPORT_EVIDENCE_INVALID');
    entries.set(row.callId, row.type);
  }
  // Only an operator-controlled, source-reviewed file may attest historical
  // simulations. Its format/digest links are not a signature or provider proof.
  const proof = Object.freeze({ status: 'loaded', count: entries.size });
  proofs.set(proof, entries);
  return proof;
}

function readSimulationEvidence(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw Error('INVALID_FILE');
    return parseSimulationEvidence(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (error) {
    return Object.freeze({ status: error.code === 'ENOENT' ? 'absent' : 'invalid', count: 0 });
  }
}

function qaFingerprint(call, assistant, phone) {
  if (call?.type !== 'outboundPhoneCall' || ![id(call.id), assistant, phone].every(v => UUID.test(v))) return '';
  return crypto.createHash('sha256').update('qa-outbound-reporting-v1\n' + JSON.stringify([id(call.id), call.type, assistant, phone])).digest('hex');
}

function parseQaEvidence(data) {
  if (data?.schemaVersion !== 1 || data.reportingOnly !== true || !Array.isArray(data.sources)
    || !data.sources.length || data.sources.length > 100 || !Array.isArray(data.calls)
    || !data.calls.length || data.calls.length > 500) throw Error('QA_REPORT_EVIDENCE_INVALID');
  const sources = new Set(data.sources.map(s => s.sha256)), entries = new Set();
  if (sources.size !== data.sources.length || [...sources].some(s => !HASH.test(s))) throw Error('QA_REPORT_EVIDENCE_INVALID');
  for (const row of data.calls) {
    if (!HASH.test(row?.fingerprint || '') || row.role !== 'tester' || row.type !== 'outboundPhoneCall'
      || !sources.has(row.sourceSha256) || entries.has(row.fingerprint)) throw Error('QA_REPORT_EVIDENCE_INVALID');
    entries.add(row.fingerprint);
  }
  // Operator-reviewed retained test records, not a provider signature. Opaque
  // tuple hashes keep customer identifiers and original record paths private.
  const proof = Object.freeze({status:'loaded', count:entries.size});
  qaEvidenceProofs.set(proof, entries);
  return proof;
}

// Filled only from reviewed original run records and provider tuple read-back.
const approvedQaEvidence = parseQaEvidence({
  "schemaVersion": 1,
  "reportingOnly": true,
  "sources": [
    {
      "sha256": "0b73334947168f969bc4e665948e033a3bfa3869d3172d62e207f61c66a17a02"
    },
    {
      "sha256": "b95f315e5a1265ca414ed48c924b2c7beb8432fa2a970b6ce19c00da904c10ac"
    },
    {
      "sha256": "cd914b849aeaaf02907846bf264edc8278766245f800635a8fbe438ee3c48b57"
    },
    {
      "sha256": "fa5d30018b4d5c60835eaa7a42962bb726ff385f63788b92cd1e22a7c335b25a"
    }
  ],
  "calls": [
    {
      "fingerprint": "373029a420400e31de6a3ae6edb9a28210aa0f9f65659400883006df502382c5",
      "type": "outboundPhoneCall",
      "role": "tester",
      "sourceSha256": "cd914b849aeaaf02907846bf264edc8278766245f800635a8fbe438ee3c48b57"
    },
    {
      "fingerprint": "46407a3ac9a51f46a90c5ff25c2f1e5381cafab9659a5e3ffbc319f0dc7a277b",
      "type": "outboundPhoneCall",
      "role": "tester",
      "sourceSha256": "cd914b849aeaaf02907846bf264edc8278766245f800635a8fbe438ee3c48b57"
    },
    {
      "fingerprint": "b05e54aa75a1a25e9981db00d842348fb019f2f331ca63d86ee9000a822706ef",
      "type": "outboundPhoneCall",
      "role": "tester",
      "sourceSha256": "b95f315e5a1265ca414ed48c924b2c7beb8432fa2a970b6ce19c00da904c10ac"
    },
    {
      "fingerprint": "f24b3b6563aa5fa59cf52c39bcddd964f1b48e7f1ee2374dbf4af081906d173b",
      "type": "outboundPhoneCall",
      "role": "tester",
      "sourceSha256": "0b73334947168f969bc4e665948e033a3bfa3869d3172d62e207f61c66a17a02"
    },
    {
      "fingerprint": "3a0011926fd31c0a5aa696b0f4fcf629bb452d9eafa2b4928d24b327e1d5c591",
      "type": "outboundPhoneCall",
      "role": "tester",
      "sourceSha256": "fa5d30018b4d5c60835eaa7a42962bb726ff385f63788b92cd1e22a7c335b25a"
    }
  ]
});

function classifyCallSyncExclusion(call, code, { signupIntake = {}, simulationEvidence, qaEvidence = approvedQaEvidence } = {}) {
  // Even a known source must not hide a conflict, malformed ID or incomplete read.
  if (!['VAPI_BUSINESS_ROUTE_REQUIRED', 'VAPI_BUSINESS_ROUTE_UNKNOWN_IDENTIFIER'].includes(code)) return 'unresolved_routing';
  const rawIds = [call?.assistantId, call?.assistant?.id, call?.phoneNumberId, call?.phoneNumber?.id];
  if (rawIds.some(v => v != null && typeof v !== 'string')) return 'unresolved_routing';
  const assistantIds = [call?.assistantId, call?.assistant?.id].map(id).filter(Boolean);
  const phoneIds = [call?.phoneNumberId, call?.phoneNumber?.id].map(id).filter(Boolean);
  if (assistantIds.length && phoneIds.length && assistantIds.every(v => v === assistantIds[0]) && phoneIds.every(v => v === phoneIds[0])
    && qaEvidenceProofs.get(qaEvidence)?.has(qaFingerprint(call, assistantIds[0], phoneIds[0]))) return 'verified_qa_caller';
  if (code === 'VAPI_BUSINESS_ROUTE_REQUIRED' && !assistantIds.length && !phoneIds.length
    && call?.type === 'vapi.websocketCall' && proofs.get(simulationEvidence)?.get(call.id) === call.type) return 'verified_simulation';
  const assistant = id(signupIntake.assistantId), phone = id(signupIntake.phoneNumberId);
  if (call?.type === 'inboundPhoneCall' && assistant && phone && assistantIds.length && phoneIds.length
    && assistantIds.every(v => v === assistant) && phoneIds.every(v => v === phone)) return 'signup_intake';
  return 'unresolved_routing';
}

function summarizeCallSyncReporting(rows, simulationEvidence) {
  const counts = Object.fromEntries(categories.filter(c => c !== 'verified_qa_caller' || rows.some(r => r.reportingCategory === c)).map(c => [c, 0]));
  for (const row of rows) counts[categories.includes(row.reportingCategory) ? row.reportingCategory : 'unresolved_routing']++;
  return { scope: 'routing_exclusions_only', counts, total: rows.length,
    simulationEvidenceStatus: ['loaded', 'absent', 'invalid'].includes(simulationEvidence?.status) ? simulationEvidence.status : 'absent',
    grantsRouting: false, completionEvidence: false };
}

// Health may distinguish a verified non-customer exclusion, but never infer it
// from a serialized category/count or caller-supplied metadata. Bind the proof
// to this exact in-process routing refusal and its original provider call.
function attestCallSyncExclusion(row, call, context) {
  const category = classifyCallSyncExclusion(call, row.code, context);
  const result = Object.freeze({ ...row, reportingCategory: category });
  if (UUID.test(call?.id || '') && row.vapiCallId === call.id
    && ['verified_simulation', 'signup_intake', 'verified_qa_caller'].includes(category)) {
    exclusionProofs.set(result, { callId: call.id, code: row.code, category });
  }
  return result;
}

function verifiedNonCustomerExclusion(row) {
  const proof = exclusionProofs.get(row);
  return proof && row.vapiCallId === proof.callId && row.code === proof.code
    && row.reportingCategory === proof.category ? proof.category : null;
}

module.exports = { parseSimulationEvidence, readSimulationEvidence, classifyCallSyncExclusion, summarizeCallSyncReporting,
  attestCallSyncExclusion, verifiedNonCustomerExclusion, parseQaEvidence, qaFingerprint };
