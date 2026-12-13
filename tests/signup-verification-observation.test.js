const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('./helpers/form-observation-memory');
const { createObservationService, validateSnapshot, formObservationLines } = require('../server/signupFormObservation');
const { createVerificationObservation, recordVerificationEvent, validVerificationObservation, verificationReport } = require('../src/signupVerificationObservation');
const snapshot = verification => ({ schemaVersion: 1, sequence: 1, expectedRevision: 0, currentStep: 'final_review', attemptedAdvance: true, fields: [], verification });
const event = (provider, state, reason, code) => ({ provider, state, reason, code });
const add = (v, ...events) => events.reduce((p, e, i) => recordVerificationEvent(p, e, 1800000000000 + i), v);

for (const provider of ['recaptcha', 'turnstile']) {
  test(`${provider}: unfinished, expired and provider error remain distinct after saving and restart`, async () => {
    let now = 1800000010000;
    const store = memory(), options = { store, now: () => now, authenticateAttempt: async () => null };
    const service = createObservationService(options), access = await service.create();
    const other = provider === 'recaptcha' ? 'turnstile' : 'recaptcha';
    let verification = add(createVerificationObservation('turnstile+recaptcha'),
      event(provider, 'ready', 'widget_ready'), event(other, 'completed', 'proof_received'));
    for (const [index, change, expected] of [
      [0, null, 'ready'], [1, event(provider, 'completed', 'proof_received'), 'completed'],
      [2, event(provider, 'expired', 'proof_expired'), 'expired'],
      [3, event(provider, 'error', 'provider_error', provider === 'turnstile' ? '110200' : 'PRIVATE_ERROR'), 'error'],
    ]) {
      now += 1000;
      if (change) verification = recordVerificationEvent(verification, change, now);
      await service.observe(access.id, access.token, { ...snapshot(verification), sequence: index + 1, expectedRevision: index });
      const restarted = createObservationService(options), row = (await restarted.listAdmin()).rows[0];
      assert.equal(row.verification.providers.find(p => p.provider === provider).state, expected);
      assert.equal(row.verification.providers.find(p => p.provider === other).state, 'completed');
      assert.equal(row.verification.receivedAt, now);
      assert.match(formObservationLines(row).join('\n'), new RegExp(provider === 'recaptcha' ? 'Google:' : 'Cloudflare:'));
      assert.doesNotMatch(JSON.stringify([...store.rows.values()]), /PRIVATE_ERROR/);
      assert.deepEqual(Object.keys(await service.read(access.id, access.token)).sort(), ['expiresAt','revision','sequence']);
    }
    const text = formObservationLines((await service.listAdmin()).rows[0]).join('\n');
    assert.match(text, provider === 'turnstile' ? /domain is not authorized/ : /underlying cause may be unknown/);
    if (provider === 'turnstile') assert.match(text, /110200/);
  });
}

test('both complete means browser proof received, never a claimed server acceptance', () => {
  const verification = add(createVerificationObservation('turnstile+recaptcha'), event('recaptcha','completed','proof_received'), event('turnstile','completed','proof_received'));
  assert.ok(validVerificationObservation(verification));
  for (const row of verificationReport(verification).providers) assert.match(row.explanation, /server acceptance is separate/);
});

test('legacy records and configured checks with no events remain unknown', () => {
  assert.equal(verificationReport(null).source, 'not_observed');
  assert.equal(verificationReport(createVerificationObservation('recaptcha')).providers[0].state, 'not_observed');
});

test('only bounded event enums and documented safe numeric widget codes can be stored', () => {
  const original = add(createVerificationObservation('turnstile'), event('turnstile','error','provider_error','110200'));
  for (const mutate of [
    v => { v.providers[0].events[0].code='PRIVATE_TOKEN'; },
    v => { v.providers[0].events[0].token='PRIVATE_TOKEN'; },
    v => { v.providers[0].events[0].reason='PRIVATE_TEXT'; },
    v => { v.providers[0].events[0].state='__proto__'; },
    v => { v.providers[0].provider='__proto__'; },
    v => { v.providers.push(v.providers[0]); },
    v => { v.providers[0].events[0].at=-1; },
    v => { v.providers[0].events[0].sequence=2; },
    v => { v.providers[0].dropped=10001; },
    v => { v.providers[0].events=Array(13).fill(v.providers[0].events[0]); },
  ]) {
    const invalid = structuredClone(original); mutate(invalid);
    assert.equal(validVerificationObservation(invalid), false);
    assert.throws(() => validateSnapshot(snapshot(invalid)), { code: 'FORM_OBSERVATION_INVALID' });
  }
});

test('bounded history keeps fast expiry/failure/recovery, identifies truncation and fits observation budget', async () => {
  const service = createObservationService({ store: memory(), authenticateAttempt: async () => null }), access = await service.create();
  let verification = createVerificationObservation('turnstile+recaptcha');
  for (let i=0;i<50;i++) for (const provider of ['recaptcha','turnstile']) verification = recordVerificationEvent(verification,
    event(provider, i%2 ? 'expired' : 'completed', i%2 ? 'proof_expired' : 'proof_received'), 1800000000000+i);
  assert.ok(validVerificationObservation(verification));
  for (const row of verification.providers) { assert.equal(row.events.length,8); assert.equal(row.dropped,42); }
  await service.observe(access.id, access.token, snapshot(verification));
  const row = (await service.listAdmin()).rows[0]; assert.equal(row.verification.providers[0].dropped,42);
});

test('stall Telegram warning names the failed check without replaying any signup/provider action', async () => {
  let now = 1800000000000;
  const service = createObservationService({ store: memory(), now: () => now, authenticateAttempt: async () => null });
  const access=await service.create(), verification=add(createVerificationObservation('turnstile+recaptcha'),
    event('recaptcha','completed','proof_received'),event('turnstile','error','script_load_error'));
  await service.observe(access.id,access.token,snapshot(verification)); now+=600001;
  const messages=[]; await service.processStalls({frontendUrl:'https://fixture.test',enqueue:async message=>{messages.push(message);return {queued:true};}});
  assert.equal(messages.length,1); assert.match(messages[0].text,/Cloudflare: The browser could not load/);
  assert.match(messages[0].text,/Google: The browser received/); assert.match(messages[0].text,/No signup, text, payment or provider action was retried/);
});

test('refresh preserves an earlier failure and repeated snapshots do not duplicate events', async () => {
  const store=memory(),service=createObservationService({store,authenticateAttempt:async()=>null}),access=await service.create();
  const before=add(createVerificationObservation('turnstile+recaptcha'),event('recaptcha','expired','proof_expired'),event('turnstile','completed','proof_received'));
  await service.observe(access.id,access.token,snapshot(before));
  const after=add(createVerificationObservation('turnstile+recaptcha'),event('recaptcha','ready','widget_ready'),event('turnstile','ready','widget_ready'));
  for(let i=2;i<5;i++) await service.observe(access.id,access.token,{...snapshot(after),sequence:i,expectedRevision:i-1});
  const row=(await service.listAdmin()).rows[0];
  assert.deepEqual(row.verification.providers[0].events.map(e=>e.state),['expired','ready']);
  assert.equal(row.verification.providers[0].events.length,2);
  assert.match(formObservationLines(row).join('\n'),/Earlier issue: The widget reported that its verification proof expired/);
  const oldResult=await service.observe(access.id,access.token,snapshot(before));assert.equal(oldResult.ignored,'stale_sequence');
  assert.equal((await service.listAdmin()).rows[0].verification.providers[0].state,'ready');
});

test('full journey with maximum histories and draft labels stays inside the existing storage bound', async () => {
  const {STEPS,MAX_BYTES}=require('../server/signupFormObservation'),store=memory();
  const service=createObservationService({store,authenticateAttempt:async()=>null}),access=await service.create();
  let verification=createVerificationObservation('turnstile+recaptcha'),sequence=0;
  for(let i=0;i<50;i++) for(const provider of ['turnstile','recaptcha']) verification=recordVerificationEvent(verification,
    event(provider,i%2?'error':'completed',i%2?'configuration_missing':'proof_received',provider==='turnstile'?'110200':''),1800000000000+i);
  for(const step of Object.keys(STEPS)) {
    const fields=STEPS[step].fields.map(id=>({id,presence:'present',visible:'visible',required:id!=='pricing_choices',interacted:true,validation:'valid',reason:'none'}));
    const draftNames=['business_details','final_review'].includes(step)?{draftNames:{businessName:'界'.repeat(120),ownerName:'界'.repeat(80)}}:{};
    await service.observe(access.id,access.token,{schemaVersion:1,sequence:++sequence,expectedRevision:sequence-1,currentStep:step,fields,attemptedAdvance:true,...draftNames,...(step==='final_review'?{verification}:{})});
  }
  assert.ok(Buffer.byteLength(JSON.stringify([...store.rows.values()][0]))<=MAX_BYTES);
});

test('background widget retries update diagnostics without postponing the ten-minute stall warning', async () => {
  let now=1800000000000;
  const service=createObservationService({store:memory(),now:()=>now,authenticateAttempt:async()=>null}),access=await service.create();
  let verification=add(createVerificationObservation('turnstile'),event('turnstile','ready','widget_ready'));
  await service.observe(access.id,access.token,snapshot(verification));
  const first=(await service.listAdmin()).rows[0]; now+=599000;
  verification=recordVerificationEvent(verification,event('turnstile','error','provider_error','110200'),now);
  await service.observe(access.id,access.token,{...snapshot(verification),sequence:2,expectedRevision:1});
  now+=1001;
  const row=(await service.listAdmin()).rows[0];assert.equal(row.stalled,true);assert.equal(row.lastProgressAt,first.lastProgressAt);
  assert.equal(row.verification.providers[0].state,'error');
});
