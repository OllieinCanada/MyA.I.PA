'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {publish} = require('../scripts/publish-verified-call-repair');

const baseline = 'a'.repeat(40);
const candidate = 'b'.repeat(40);
const patch = 'c'.repeat(64);
const verified = {
  status: 'verified',
  replay: 'callback-confirmation-spoken-number',
  baseHead: baseline,
  candidateHead: candidate,
  patchSha256: patch,
};
const expectedRef = candidate + '\trefs/heads/codex/call-repair-replay-' + patch;

test('failed replay cannot issue a GitHub command', () => {
  const commands = [];
  assert.throws(() => publish(__dirname, __dirname, {execute(command, args) {
    commands.push(command);
    assert.match(args[0], /verify-call-repair-replay\.js$/);
    throw Error('Candidate replay failed');
  }}), /Candidate replay failed/);
  assert.deepEqual(commands, [process.execPath]);
});

test('a passing replay still cannot create a draft if the base moved', () => {
  const commands = [];
  assert.throws(() => publish(__dirname, __dirname, {execute(command, args) {
    commands.push([command, args[0]]);
    if (command === process.execPath) return JSON.stringify(verified);
    assert.equal(args[0], 'api');
    return 'f'.repeat(40);
  }}), /Main changed/);
  assert.equal(commands.length, 2);
});

test('opens a draft only after verifying the pushed commit, then reuses it', () => {
  let pushed = false;
  let created = 0;
  const execute = (command, args) => {
    if (command === process.execPath) return JSON.stringify(verified);
    if (command === 'git') {
      if (args[0] === 'rev-parse') return candidate;
      if (args[0] === 'status') return '';
      if (args[0] === 'ls-remote') return pushed ? expectedRef : '';
      if (args[0] === 'push') {
        assert.equal(args[2], candidate + ':refs/heads/codex/call-repair-replay-' + patch);
        pushed = true;
        return '';
      }
    }
    if (command === 'gh') {
      if (args[0] === 'api') return baseline;
      if (args[1] === 'list') {
        return JSON.stringify(created ? [{url:'https://example.test/pr/1',headRefOid:candidate,isDraft:true,state:'OPEN'}] : []);
      }
      if (args[1] === 'create') {
        assert.equal(pushed,true);
        assert.ok(args.includes('--draft'));
        created++;
        return '';
      }
    }
    assert.fail('Unexpected command ' + command);
  };
  assert.equal(publish(__dirname,__dirname,{execute}).draft,true);
  assert.equal(publish(__dirname,__dirname,{execute}).draft,true);
  assert.equal(created,1);
});
