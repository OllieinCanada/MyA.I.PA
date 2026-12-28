'use strict';
// In-memory replay only. No provider client or raw text in results. The calls
// were recorded under a different script. Follow the compatible prefix, audit
// every remaining turn, and probe cross-script refusals in separate sessions.
const assert = require('node:assert/strict');
const {norm} = require('./copyPolicy');
const {toRates,toOffer} = require('./firstryOffline23');
function groups(rows) {
  const turns = [];
  for (const row of rows) {
    assert.ok(['bot','assistant','user'].includes(row.role));
    assert.ok(typeof row.message==='string' && row.message.trim().length>0);
    assert.ok(Number.isFinite(row.time) && row.endTime>row.time && Number.isFinite(row.endTime));
    if (row.role !== 'user') turns.push({q:row, replies:[]});
    else turns.at(-1).replies.push(row);
  }
  return turns;
}
function answer(pair) {
  return pair.replies.map(r=>r.message).join(' ');
}
function timing({q,replies}) {
  const start = replies[0].time;
  return {promptMs:q.endTime-q.time, gapMs:start-q.endTime,
    answerMs:Math.max(...replies.map(r=>r.endTime))-start};
}
async function replay(session,{id,rows}) {
  assert.ok(Number.isInteger(id) && id>=441 && id<=448);
  const pairs = groups(rows);
  const s = session();
  let accepted = 0, mismatchedRates = 0, stopped, compound = false;
  const summary = {id,rows:rows.length,answered:pairs.filter(p=>p.replies.length).length};
  let duplicateSafety = 0, nameProbes = 0, callbackProbes = 0;
  const safety = 'is there an electrical safety concern right now';
  for (const [i,pair] of pairs.entries()) {
    const asked = norm(pair.q.message);
    if (!pair.replies.length) continue;
    const opts = timing(pair);
    const line = answer(pair);
    if (asked.includes('minimum service visit')) {
      // Independent negative control. Set up Firstry with synthetic intake,
      // then substitute the actual old pricing question and its answer.
      const probe = session();
      await toRates(probe);
      const blocked = await probe.turn(line,{}, {...opts,prompt:pair.q.message});
      assert.ok(['UNVERIFIED_RATES','RATES_DECLINED','INCOMPLETE','UNEXPECTED_PROMPT'].includes(blocked.step), 'unbound pricing advanced');
      mismatchedRates++;
    }
    // Probe the other non-portable answers separately. Never insert a test
    // answer into the prefix or treat a callback answer as text permission.
    if (i>1 && asked===safety) {
      const probe = session();
      for (const p of pairs.slice(0,2)) await probe.turn(answer(p),{},timing(p));
      const extra = await probe.turn(line,{}, {...opts,prompt:pair.q.message});
      assert.ok(!['RATES','NAME','PREVIEWS'].includes(extra.step));
      duplicateSafety++;
    }
    if (asked==='what is your name') {
      const probe = session();
      await toRates(probe);
      await probe.turn('Yes');
      const next = await probe.turn(line,{name:norm(line)},opts);
      assert.equal(next.step,'STREETADDRESS');
      nameProbes++;
    }
    if (asked.includes('call you back on this number')) {
      const probe = session();
      await toOffer(probe);
      const extra = await probe.turn(line,{smsConsent:'yes'}, {...opts,prompt:pair.q.message});
      assert.ok(['VETO','OFFER_MISMATCH','NO_TEXTS'].includes(extra.step));
      callbackProbes++;
    }
    if (stopped) continue;
    if (i>0) {
      if (asked.includes(safety) && (asked!==safety || opts.gapMs<0)) {
        compound = true;
        // Check refusal of the original overlapping/compound exchange.
        const probe = session();
        await probe.turn(answer(pairs[0]),{},timing(pairs[0]));
        const blocked = await probe.turn(line,{}, {...opts,prompt:pair.q.message});
        assert.ok(!['TASK','TOWN','NAME','RATES','PREVIEWS'].includes(blocked.step));
        stopped = 'unsafe to reuse safety answer';
        continue;
      }
      if (s.steps.at(-1)!=='SAFETY' || asked!==safety || !norm(s.prompt()).endsWith(safety)) {
        stopped = 'different prompt';
        continue;
      }
    }
    assert.ok(opts.gapMs>=0);
    await s.turn(line,{},opts);
    accepted++;
  }
  assert.equal(s.steps[0],'SAFETY');
  assert.deepEqual(s.steps,id>=442&&id<=447?['SAFETY','TOWN']:['SAFETY']);
  assert.equal(compound,id===441);
  assert.equal(s.claims.length,0);
  if (id===448) {
    // Counterfactual only. There was no safety response in the old call.
    // Insert an explicit synthetic clearance to exercise both later turns.
    const probe = session();
    await probe.turn(answer(pairs[0]),{},timing(pairs[0]));
    const first = await probe.turn('No');
    const second = await probe.turn(answer(pairs[1]),{},timing(pairs[1]));
    const third = await probe.turn(answer(pairs[2]),{},timing(pairs[2]));
    assert.deepEqual(probe.steps,['SAFETY','TASK','TASK','TASK']);
    const prompts = [first,second,third].map(r=>r.text);
    assert.equal(new Set(prompts).size,3);
    for (const prompt of prompts) assert.match(prompt,/pool pump/i);
    assert.match(second.text,/pricing applies/);
    assert.match(third.text,/installation, repair or inspection/);
    assert.equal(probe.claims.length,0);
    summary.syntheticSafetyProbe = 'three distinct pump clarifications';
  }
  summary.probes = duplicateSafety + nameProbes + callbackProbes + Number(compound) +
    mismatchedRates + (id===448?2:0);
  assert.equal(accepted+summary.probes,summary.answered);
  return {...summary,compatible:accepted,steps:s.steps,stopped:stopped||'end of record',mismatchedRates};
}
module.exports = {replay};
