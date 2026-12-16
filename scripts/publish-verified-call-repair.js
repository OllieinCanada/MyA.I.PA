'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {realpathSync, mkdtempSync, writeFileSync, rmSync} = require('node:fs');
const path = require('node:path');
const {tmpdir} = require('node:os');

const repository = 'OllieinCanada/MyA.I.PA';
const remote = 'https://github.com/' + repository + '.git';

function run(command, args, cwd, timeout = 310_000) {
  const result = spawnSync(command, args, {
    cwd, timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} failed during replay verification or publication`);
  return result.stdout.trim();
}

function publish(baseCheckout, candidateCheckout, {execute = run} = {}) {
  const base = realpathSync(baseCheckout);
  const candidate = realpathSync(candidateCheckout);
  const evidence = JSON.parse(execute(process.execPath, [
    path.join(__dirname, 'verify-call-repair-replay.js'), base, candidate,
  ], base));
  assert.equal(evidence.status, 'verified');
  assert.equal(evidence.replay, 'callback-confirmation-spoken-number');
  for (const name of ['baseHead', 'candidateHead']) assert.match(evidence[name], /^[a-f0-9]{40}$/);
  assert.match(evidence.patchSha256, /^[a-f0-9]{64}$/);

  const liveBase = () => execute('gh', ['api', `repos/${repository}/git/ref/heads/main`, '--jq', '.object.sha'], base);
  assert.equal(liveBase(), evidence.baseHead, 'Main changed. Replay against its current head first.');
  assert.equal(execute('git', ['rev-parse', 'HEAD'], candidate), evidence.candidateHead, 'Candidate changed after verification.');
  assert.equal(execute('git', ['status', '--short', '--untracked-files=all'], candidate), '');

  const branch = 'codex/call-repair-replay-' + evidence.patchSha256;
  const existing = () => JSON.parse(execute('gh', [
    'pr', 'list', '--repo', repository, '--head', branch, '--state', 'all',
    '--json', 'url,headRefOid,isDraft,state',
  ], base));
  const prior = existing();
  if (prior.length) {
    assert.equal(prior.length, 1);
    assert.equal(prior[0].headRefOid, evidence.candidateHead);
    return {...evidence, prUrl: prior[0].url, state: prior[0].state, draft: prior[0].isDraft};
  }

  const remoteRef = () => execute('git', ['ls-remote', '--heads', remote, 'refs/heads/' + branch], candidate);
  let ref = remoteRef();
  if (!ref) {
    execute('git', ['push', remote, evidence.candidateHead + ':refs/heads/' + branch], candidate);
    ref = remoteRef();
  }
  assert.equal(ref, evidence.candidateHead + '\trefs/heads/' + branch,
    'Remote branch does not match the verified candidate.');
  assert.equal(liveBase(), evidence.baseHead, 'Main changed before draft creation.');

  const temporary = mkdtempSync(path.join(tmpdir(), 'call-repair-pr-'));
  try {
    const bodyPath = path.join(temporary, 'body.md');
    writeFileSync(bodyPath, [
      'The callback-confirmation replay reproduced the failure on main. The candidate passed the replay',
      'and the focused controlled-voice tests in a read-only container with networking disabled.',
      '', `Base commit \`${evidence.baseHead}\``, `Candidate commit \`${evidence.candidateHead}\``,
      `Patch SHA-256 \`${evidence.patchSha256}\``,
    ].join('\n') + '\n', {mode: 0o600});
    execute('gh', ['pr', 'create', '--repo', repository, '--base', 'main', '--head', branch,
      '--draft', '--title', 'Confirm matching callback numbers in voice intake', '--body-file', bodyPath], base);
    const [pr] = existing();
    assert.ok(pr?.isDraft && pr.headRefOid === evidence.candidateHead, 'Draft could not be verified on GitHub.');
    return {...evidence, prUrl: pr.url, state: pr.state, draft: true};
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
}

if (require.main === module) {
  try {
    assert.equal(process.argv.length, 4, 'Usage: node scripts/publish-verified-call-repair.js BASE_CHECKOUT CANDIDATE_CHECKOUT');
    console.log(JSON.stringify(publish(process.argv[2], process.argv[3])));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = {publish};
