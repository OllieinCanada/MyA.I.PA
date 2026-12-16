'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdtempSync, chmodSync, mkdirSync, realpathSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');

const replayName = 'callback-confirmation-spoken-number';
const {runtimePath, pinFiles, updatedPin} = require('./prepare-callback-repair-candidate');
const fixturePath = 'tests/helpers/controlled-call-fixture.js';
const voiceTests = [
  'tests/controlled-call-runtime.test.js',
  'tests/controlled-voice-routes.test.js',
  'tests/controlled-response-contract.test.js',
  'tests/controlled-voice-verification.test.js',
  'tests/controlled-spoken-turn-vapi-evidence.test.js',
];

// Candidate code runs in a disposable container with the network disabled.
const nodeImage = 'node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8';

function isolatedNode(checkout, args) {
  const dependencies = realpathSync(path.join(checkout, 'node_modules'));
  const scratch = mkdtempSync(path.join(tmpdir(), 'call-repair-'));
  const snapshot = path.join(scratch, 'source');
  const archive = path.join(scratch, 'source.tar');
  try {
    mkdirSync(snapshot);
    assert.equal(run('git', ['archive', '--output', archive, 'HEAD'], checkout).status, 0,
      'Could not archive the tracked source');
    assert.equal(run('tar', ['-xf', archive, '-C', snapshot], checkout).status, 0,
      'Could not extract the tracked source');
    mkdirSync(path.join(snapshot, 'node_modules'), {recursive: true});
    chmodSync(snapshot, 0o755);
    return run('docker', [
      'run', '--rm', '--pull=never', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--user=1000:1000', '--memory=768m', '--cpus=2', '--pids-limit=128',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
      '--mount', `type=bind,source=${snapshot},target=/checkout,readonly`,
      '--mount', `type=bind,source=${dependencies},target=/checkout/node_modules,readonly`,
      '--mount', `type=bind,source=${__filename},target=/verify.cjs,readonly`,
      '--mount', `type=bind,source=${path.join(__dirname, 'prepare-callback-repair-candidate.js')},target=/prepare-callback-repair-candidate.js,readonly`,
      '--workdir=/checkout', nodeImage, 'node', ...args,
    ], checkout);
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
}
function environment() {
  return {PATH: process.env.PATH, LANG: 'C.UTF-8', CI: 'true'};
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd, env: environment(), timeout: 90_000, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function git(cwd, ...args) {
  const result = run('git', args, cwd);
  assert.equal(result.status, 0, 'Git could not verify a checkout');
  return result.stdout.trim();
}

function cleanHead(directory) {
  assert.equal(realpathSync(git(directory, 'rev-parse', '--show-toplevel')), directory,
    'Use a checkout root');
  assert.equal(git(directory, 'status', '--short', '--untracked-files=all'), '',
    'The checkout must be clean');
  return git(directory, 'rev-parse', 'HEAD');
}

async function callback(directory, text, options) {
  const {fixture, installation} = require(path.join(directory, fixturePath));
  const call = fixture();
  for (const answer of installation.slice(0, 5)) await call.input(answer);
  assert.equal(call.last().row.pending.field, 'callbackNumber');
  const result = await call.input(text, options);
  assert.equal(call.posts.length, 0, 'Callback handling cannot send text messages');
  assert.equal(result.shouldSend, false, 'Callback handling cannot authorize submission');
  return {call, result};
}

const matching = "Yeah. It’s 9 0 5 5 5 5 0 1 0 2. You can call me back on that number.";

async function verifyReplay(role, directory) {
  const {call, result} = await callback(directory, matching);
  if (role === 'baseline') {
    assert.equal(result.reason, 'bounded_clarification', 'The baseline must reproduce the specific failure');
    assert.equal(result.row.pending.field, 'callbackNumber');
    assert.equal(result.row.callbackConfirmed ?? false, false);
    const retry = await call.input(matching);
    assert.equal(retry.reason, 'recovery_offered');
    assert.equal(retry.endCall, false);
    assert.equal(call.posts.length, 0);
    return;
  }
  assert.equal(result.row.callbackConfirmed, true, 'Matching spoken number must confirm callback');
  assert.equal(result.row.pending.field, 'preferredStartDate');
  assert.equal(result.endCall, false);

  for (const reply of [
    'Yeah. It is 9 0 5 5 5 5 0 1 0 3. You can call me back on that number.',
    'Yeah. It is 9 0 5 5 5 5 0 1 0. You can call me back on that number.',
    'No. Do not call me back on 9 0 5 5 5 5 0 1 0 2.',
  ]) {
    const attempt = await callback(directory, reply);
    assert.equal(attempt.result.row.callbackConfirmed ?? false, false);
    assert.equal(attempt.result.row.pending.field, 'callbackNumber');
    assert.equal(attempt.result.endCall, false, 'An unclear reply must not end intake');
  }

  for (const answer of ['Next week.', 'After lunch.', 'No.']) await call.input(answer);
  assert.equal(call.last().row.pending.field, 'permission');
  assert.equal(call.posts.length, 0);
  await call.input('No.');
  assert.equal(call.posts.length, 0);
}

function outsideCallback(source) {
  const callback = "} else if (field === 'callbackNumber') {";
  const next = "} else if (field === 'safetyConcern'";
  const start = source.indexOf(callback);
  const end = source.indexOf(next, start + callback.length);
  assert.ok(start >= 0 && end > start && source.lastIndexOf(callback) === start,
    'The callback branch could not be located uniquely');
  return [source.slice(0, start + callback.length), source.slice(end)];
}

function verifyPair(baseDirectory, candidateDirectory) {
  const baseline = realpathSync(baseDirectory);
  const candidate = realpathSync(candidateDirectory);
  const baseHead = cleanHead(baseline);
  const candidateHead = cleanHead(candidate);
  assert.notEqual(baseHead, candidateHead, 'Supply a distinct candidate commit');
  assert.equal(git(candidate, 'merge-base', baseHead, candidateHead), baseHead, 'Candidate must descend from the tested base');
  const changed = git(candidate, 'diff', '--name-only', baseHead, candidateHead).split('\n').sort();
  assert.deepEqual(changed, [runtimePath, ...pinFiles].sort(), 'Candidate changed files outside its scope');
  const baseSource = run('git', ['show', `${baseHead}:${runtimePath}`], candidate);
  const candidateSource = run('git', ['show', `${candidateHead}:${runtimePath}`], candidate);
  assert.equal(baseSource.status, 0);
  assert.equal(candidateSource.status, 0);
  assert.deepEqual(outsideCallback(candidateSource.stdout), outsideCallback(baseSource.stdout),
    'The callback pilot refuses changes outside the callback branch');
  for (const file of pinFiles) {
    const basePins = run('git', ['show', `${baseHead}:${file}`], candidate);
    const candidatePins = run('git', ['show', `${candidateHead}:${file}`], candidate);
    assert.equal(basePins.status, 0);
    assert.equal(candidatePins.status, 0);
    assert.equal(candidatePins.stdout, updatedPin(basePins.stdout, baseSource.stdout, candidateSource.stdout),
      'Candidate may update only the expected runtime digest');
  }
  const patch = run('git', ['diff', '--binary', baseHead, candidateHead], candidate);
  assert.equal(patch.status, 0, 'Git could not load the candidate patch');
  const digest = createHash('sha256').update(patch.stdout).digest('hex');

  for (const [role, directory] of [['baseline', baseline], ['candidate', candidate]]) {
    const replay = isolatedNode(directory, ['/verify.cjs', '--replay', role, '/checkout']);
    assert.equal(replay.status, 0, replay.stderr || `The ${role} replay did not pass`);
  }
  const focused = isolatedNode(candidate, ['--test', ...voiceTests]);
  assert.equal(focused.status, 0, focused.stdout || 'Controlled voice regression tests failed');
  assert.equal(cleanHead(baseline), baseHead);
  assert.equal(cleanHead(candidate), candidateHead);
  return {status: 'verified', replay: replayName, baseHead, candidateHead, patchSha256: digest};
}

async function main(args) {
  if (args.length === 3 && args[0] === '--replay' && ['baseline', 'candidate'].includes(args[1])) {
    await verifyReplay(args[1], args[2]);
    return;
  }
  assert.equal(args.length, 2, 'Usage: node scripts/verify-call-repair-replay.js BASE_CHECKOUT CANDIDATE_CHECKOUT');
  console.log(JSON.stringify(verifyPair(...args)));
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
