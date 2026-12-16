'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const original = "if (YES(text) || /^(?:of course|course|(?:you can |please )?use this number)[.!\\s]*$/i.test(text))";
const replacement = original.replace('YES(text)', "require('./callbackSpokenNumber').confirmsSpokenCallbackNumber(text, call.customer.number) || YES(text)");

function prepare(directory) {
  const runtime = path.join(directory, 'server/controlledCallRuntime.js');
  const source = fs.readFileSync(runtime, 'utf8');
  const callback = "} else if (field === 'callbackNumber') {\n        ";
  const before = callback + original;
  assert.equal(source.split(before).length, 2, 'The expected callback branch changed or was already repaired');
  fs.writeFileSync(runtime, source.replace(before, callback + replacement));
}

if (require.main === module) {
  assert.equal(process.argv.length, 3, 'Supply the isolated candidate checkout');
  prepare(process.argv[2]);
}
module.exports = {prepare};
