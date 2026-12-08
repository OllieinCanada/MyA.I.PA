'use strict';
const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');
const { assertPublicWebsiteUrl, isBlockedIp } = require('../server/safeWebsiteFetch');
function assetUrlMetadata(value) {
  try {
    const u = new URL(value);
    return { urlValid: true, protocol: ['https:','http:','s3:','gs:'].includes(u.protocol) ? u.protocol : 'other:',
      hostname: u.hostname.slice(0,253), credentialsPresent: Boolean(u.username || u.password),
      customPortPresent: Boolean(u.port), fragmentPresent: Boolean(u.hash) };
  } catch { return { urlValid: false }; }
}
function allowedAsset(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port
      && !u.hash && !net.isIP(u.hostname) && !u.hostname.includes(':');
  } catch { return false; }
}
async function publicAssetTarget(value, { lookup = dns.lookup } = {}) {
  if (!allowedAsset(value)) throw Error('ASSET_URL_BLOCKED');
  let addresses;
  const url = await assertPublicWebsiteUrl(value, { lookup: async (host, options) => {
    // Pin IPv4 results so the request cannot re-resolve to a private address.
    addresses = await lookup(host, { ...options, family: 4 });
    if (!Array.isArray(addresses) || !addresses.length || addresses.some(r =>
      r.family !== 4 || net.isIP(r.address) !== 4 || isBlockedIp(r.address))) throw Error('ASSET_NETWORK_BLOCKED');
    return addresses;
  } });
  return { url, addresses };
}
function readPinnedAsset(target, { signal, retainErrorBody = false }, { requestImpl = https.request } = {}) {
  return new Promise((resolve, reject) => {
    const req = requestImpl(target.url, { method: 'GET', agent: false, signal,
      // No provider credentials, cookies, custom Host or redirect support.
      lookup: (host, options, callback) => {
        if (host !== target.url.hostname) return callback(Error('ASSET_HOST_CHANGED'));
        if (options.all) callback(null, target.addresses);
        else callback(null, target.addresses[0].address, 4);
      } }, res => {
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      if (!ok && !retainErrorBody) res.destroy();
      resolve({ ok, status: res.statusCode, body: res,
        headers: { get: key => res.headers[key.toLowerCase()] ?? null } });
    });
    req.on('error', reject); req.end();
  });
}
module.exports = { allowedAsset, publicAssetTarget, readPinnedAsset, assetUrlMetadata };
