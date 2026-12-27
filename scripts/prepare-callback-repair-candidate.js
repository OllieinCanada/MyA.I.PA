'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const path = require('node:path');

const original = "if (YES(text) || /^(?:of course|course|(?:you can |please )?use this number)[.!\\s]*$/i.test(text))";
const replacement = original.replace('YES(text)', "require('./callbackSpokenNumber').confirmsSpokenCallbackNumber(text, call.customer.number) || YES(text)");
// Both known forms keep the spoken-number check against the incoming number.
const directReplacement = replacement.replace('YES(text)', 'callbackYes(row.pending,text)');

const runtimePath = 'server/controlledCallRuntime.js';
const pinFiles = ['scripts/combined-pilot-repair-provenance.json', 'scripts/restored-http-pins.json'];
const callbackBranch = "} else if (field === 'callbackNumber') {\n        ";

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

function repairStatus(source) {
  const parts = source.split(callbackBranch);
  assert.equal(parts.length, 2, 'The callback branch could not be located uniquely');
  if (parts[1].startsWith(replacement) || parts[1].startsWith(directReplacement)) return 'repaired';
  assert.ok(parts[1].startsWith(original), 'The expected callback branch changed');
  return 'baseline';
}

function prepare(directory) {
  const runtime = path.join(directory, runtimePath);
  const source = fs.readFileSync(runtime, 'utf8');
  assert.equal(repairStatus(source), 'baseline', 'The callback branch was already repaired');
  const revised = source.replace(callbackBranch + original, callbackBranch + replacement);
  const changes = pinFiles.map(name => [path.join(directory, name), name])
    .map(([file]) => [file, updatedPin(fs.readFileSync(file, 'utf8'), source, revised)]);
  fs.writeFileSync(runtime, revised);
  for (const [file, content] of changes) fs.writeFileSync(file, content);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--status') {
    console.log(repairStatus(fs.readFileSync(path.join(args[1], runtimePath), 'utf8')));
  } else {
    assert.equal(args.length, 1, 'Supply the isolated candidate checkout');
    prepare(args[0]);
  }
}
module.exports = {prepare, updatedPin, pinFiles, runtimePath};
