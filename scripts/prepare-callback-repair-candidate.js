'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const path = require('node:path');

const original = "if (YES(text) || /^(?:of course|course|(?:you can |please )?use this number)[.!\\s]*$/i.test(text))";
const replacement = original.replace('YES(text)', "require('./callbackSpokenNumber').confirmsSpokenCallbackNumber(text, call.customer.number) || YES(text)");

const runtimePath = 'server/controlledCallRuntime.js';
const pinFiles = ['scripts/combined-pilot-repair-provenance.json', 'scripts/restored-http-pins.json'];

function updatedPin(contents, before, after) {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const prior = hash(before);
  const from = '"'+runtimePath+'": "'+prior+'"';
  const manifest = JSON.parse(contents);
  const activePins = manifest.sha256 || manifest.runtimeSha256;
  assert.equal(activePins?.[runtimePath], prior, 'The base runtime pin is stale');
  assert.ok(contents.includes(from), 'Could not locate the runtime pin');
  return contents.replace(from, '"'+runtimePath+'": "'+hash(after)+'"');
}

function prepare(directory) {
  const runtime = path.join(directory, runtimePath);
  const source = fs.readFileSync(runtime, 'utf8');
  const callback = "} else if (field === 'callbackNumber') {\n        ";
  const before = callback + original;
  assert.equal(source.split(before).length, 2, 'The expected callback branch changed or was already repaired');
  const revised = source.replace(before, callback + replacement);
  const changes = pinFiles.map(name => [path.join(directory, name), name])
    .map(([file]) => [file, updatedPin(fs.readFileSync(file, 'utf8'), source, revised)]);
  fs.writeFileSync(runtime, revised);
  for (const [file, content] of changes) fs.writeFileSync(file, content);
}

if (require.main === module) {
  assert.equal(process.argv.length, 3, 'Supply the isolated candidate checkout');
  prepare(process.argv[2]);
}
module.exports = {prepare, updatedPin, pinFiles, runtimePath};
