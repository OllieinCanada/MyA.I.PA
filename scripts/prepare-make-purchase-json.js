'use strict';
// Pure exact-checksum proposal. No credential loader, network, apply or writer.
const crypto = require('node:crypto');
const { buildFailureBody } = require('./make-provisioning-failure-format');
const checksum = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function preparePurchaseJson(current, expectedChecksum) {
  if (!/^[a-f0-9]{64}$/.test(expectedChecksum || '') || checksum(current) !== expectedChecksum) throw Error('FRESH_BLUEPRINT_CHECKSUM_REQUIRED');
  if (!Array.isArray(current?.flow)) throw Error('PURCHASE_TRANSPORT_CHANGED');
  const copy = structuredClone(current), module = copy.flow?.find(m => m.id === 9);
  if (copy.flow.filter(m => m.id === 9).length !== 1 || module.module !== 'http:ActionSendData' || module.version !== 3
    || module.mapper?.url !== 'https://api.myaipa.ca/api/integrations/twilio/purchase-number'
    || module.parameters?.handleErrors !== true || String(module.mapper.method || '').toLowerCase() !== 'post'
    || module.mapper.bodyType !== 'multipart_form_data' || module.mapper.formDataFields?.length !== 0) throw Error('PURCHASE_TRANSPORT_CHANGED');
  const qs = module.mapper.qs;
  const fields = ['areaCode','region','voiceUrl','voiceMethod','idempotencyKey','contextHash'];
  if (!Array.isArray(qs) || qs.length !== fields.length || fields.some(k => qs.filter(x => x.name === k).length !== 1)) throw Error('PURCHASE_FIELDS_CHANGED');
  const values = Object.fromEntries(qs.map(x => [x.name,x.value]));
  let voice;
  try { voice=new URL(values.voiceUrl); } catch { throw Error('VOICE_MAPPING_REVIEW_REQUIRED'); }
  if (voice.protocol!=='https:' || !/^hook(?:\.[a-z0-9-]+)?\.make\.com$/.test(voice.hostname) || voice.username || voice.password
    || !['GET','POST'].includes(values.voiceMethod)) throw Error('VOICE_MAPPING_REVIEW_REQUIRED');
  for (const [k,v] of Object.entries({areaCode:'{{21.provisioning.preferredAreaCode}}',region:'{{21.provisioning.preferredRegion}}',idempotencyKey:'{{21.provisioning.idempotencyKey}}',contextHash:'{{21.provisioning.contextHash}}'})) {
    if (values[k] !== v) throw Error('SIGNED_MAPPING_CHANGED');
  }
  const headers = module.mapper.headers || [];
  const name = h => String(h.name || h.key || '').toLowerCase();
  const proofs = headers.filter(h => name(h) === 'x-provisioning-token');
  if (proofs.length !== 1 || proofs[0].value !== '{{21.provisioning.authorizationToken}}'
    || headers.filter(h => /^(x-myaipa-integration-key|authorization|x-api-key|x-vapi-secret|x-make-apikey|x-make-webhook-token)$/.test(name(h))).length !== 1) throw Error('PURCHASE_AUTH_CHANGED');
  module.mapper.qs = []; module.mapper.bodyType = 'raw'; module.mapper.contentType = 'application/json';
  module.mapper.headers = headers.filter(h => !['content-type','accept'].includes(name(h))).concat({name:'Accept',value:'application/json'});
  module.mapper.data = JSON.stringify({areaCode:values.areaCode,region:values.region,voiceUrl:values.voiceUrl,voiceMethod:values.voiceMethod,
    provisioning:{idempotencyKey:values.idempotencyKey,contextHash:values.contextHash}});
  delete module.mapper.formDataFields;
  // Only known generated terminal bodies. Preserve error reporters and resumes.
  for (const id of [9,25,28]) {
    const target = copy.flow.find(m => m.id === id);
    if (copy.flow.filter(m => m.id === id).length !== 1 || target?.module !== 'http:ActionSendData'
      || target.version !== 3 || target.parameters?.handleErrors !== true
      || target.mapper?.url !== 'https://api.myaipa.ca/api/integrations/'+({9:'twilio/purchase-number',25:'vapi/create-signup-assistant',28:'vapi/import-twilio-number'})[id]) throw Error('PROVISIONING_STAGE_CHANGED');
    const handlers = (target?.onerror || []).filter(m => m.module === 'gateway:WebhookRespond');
    if (handlers.length !== 1 || ![buildFailureBody(id),buildFailureBody(id,{previous:true})].includes(handlers[0].mapper?.body)) throw Error('FAILURE_BODY_REVIEW_REQUIRED');
    handlers[0].mapper.body = buildFailureBody(id);
  }
  return {blueprint:copy,beforeChecksum:expectedChecksum,afterChecksum:checksum(copy),applied:false,providerActions:0};
}
module.exports = { preparePurchaseJson, checksum };
