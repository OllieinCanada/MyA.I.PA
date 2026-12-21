'use strict';
// Offline regression. Only relative times and dialogue are needed. The public
// fixture substitutes a street, civic number and city, retaining the lost digit.
const assert = require('node:assert/strict');
const {build} = require('./build-conversation-v14');
const {timed, audit} = require('./check-v14');
const {decision} = require('./replay-sunday');
const {confirmationMessages} = require('../server/automaticCallNotifications');
const {normalizeCombinedConfirmation} = require('../server/combinedCallConfirmation');
const {assessConfirmationHistory} = require('../server/callConfirmation');
const source = require('../tests/fixtures/sunday406.json').businessSections;
const fixture = require('../tests/fixtures/sunday408.json');

function approvedTurns(rows) {
  return rows.flatMap((r,i) => r.role === 'user' && decision(rows.slice(0,i+1)) ? [i+1] : []);
}

// Case-specific assertions. Never infer a corrected name or address from #408.
function inspect(rows) {
  const flags = new Set(audit(rows.map(r=>[r.role,r.message])));
  const bots = rows.filter(r=>r.role==='bot').map(r=>r.message);
  const spoken = bots.join(' ');
  const work = bots.filter(s=>/when .*work (?:to )?(?:begin|start)/i.test(s));
  if (/service call or repair/i.test(spoken)) flags.add('asked for known repair type');
  if (!/safety concern/i.test(bots[0]) && !/safety concern/i.test(bots[1])) flags.add('missing early safety check');
  if (/assess|would you like to continue|dollars/i.test(spoken)) flags.add('unselected pricing or approval');
  if (work.length > 1) flags.add('work start repeated');
  if (!/when .*call you back/i.test(spoken)) flags.add('callback time missing');
  const unclear = rows.findIndex(r=>r.role==='user' && /^all over\b/i.test(r.message));
  if (unclear>=0 && !/spell.*name/i.test(rows[unclear+1]?.message||'')) flags.add('name unverified');
  const street = rows.find(r=>r.role==='user' && / (?:street|avenue)\b/i.test(r.message));
  const recap = bots.find(s=>/ceiling fan repair/i.test(s) && /next week/i.test(s))||'';
  if (street) {
    // The scripted caller clarifies the number one digit at a time.
    const idx = rows.findIndex(r=>r.role==='bot' && /just the house number/i.test(r.message));
    const digits = idx>=0 && rows[idx+1]?.role==='user' ? rows[idx+1].message : street.message;
    const number = digits.toLowerCase().replace(/\bone\b/g,'1').replace(/\btwo\b/g,'2').replace(/\D/g,'');
    const name = street.message.match(/([a-z]+(?: [a-z]+)?) (?:street|avenue)\b/i)?.[0];
    const city = rows.findIndex(r=>r.role==='bot' && /city is that in/i.test(r.message));
    const location = city>=0 ? rows[city+1]?.message.replace(/[.!]$/,'') : '';
    if (!number || !name || !location || recap.replace(/\D/g,'')!==number ||
        !recap.includes(name+' in '+location)) flags.add('location differs from intake');
  }
  const overlapMs = [];
  for (const [i,row] of rows.entries()) {
    if (row.role==='user' && /may i text/i.test(rows[i-1]?.message||'') &&
        row.time < rows[i-1].endTime) overlapMs.push(rows[i-1].endTime-row.time);
  }
  return {turns:rows.length,flags:[...flags],overlapMs,approvedTurns:approvedTurns(rows)};
}

function replay408(rows=fixture) {
  const generated = build(source);
  const original = inspect(rows);
  assert.equal(original.turns,22);
  assert.deepEqual(original.approvedTurns,[]);
  assert.deepEqual(original.overlapMs,[170,520]);
  const caller = '+19055550102'; // synthetic, no outbound client
  const legacy = messages=>assessConfirmationHistory(normalizeCombinedConfirmation(
    confirmationMessages({artifact:{messages}}),caller)).reason;
  const approvalTurn = rows.findLastIndex(r=>r.role==='user');
  const originalDecision = legacy(rows.slice(0,approvalTurn+1));
  assert.equal(originalDecision,'FRESH_SEND_CONFIRMATION_REQUIRED');
  const completeLegacy = legacy([{role:'bot',message:'May I text the team and send your confirmation to 9055550102?'},rows[approvalTurn]]);
  assert.equal(completeLegacy,'FRESH_SEND_CONFIRMATION_REQUIRED');

  // Extra answers are fictional. Exercise the renderer and the isolated guard,
  // never splice missing safety, address or callback evidence into the source.
  const example = timed(generated.examples[0].slice(0,-1));
  example[0].message = rows[1].message;
  const revised = inspect(example);
  assert.deepEqual(revised.flags,[]);
  assert.deepEqual(revised.approvedTurns,[example.length]);
  const intro = example.slice(0,-2);
  const first = {...example.at(-2),message:'May I text the team these details'};
  const early = {...example.at(-1),time:first.endTime-original.overlapMs[0],message:'Yeah.'};
  const retry = {...first,message:generated.permission,time:early.endTime+1000,endTime:early.endTime+7000};
  const reply = {...rows[approvalTurn],time:retry.endTime+300,endTime:retry.endTime+1200};
  const interrupted = [...intro,first,early,retry];
  const trace = {
    completeRetry: approvedTurns([...interrupted,reply]),
    secondOverlap: approvedTurns([...interrupted,{...reply,time:retry.endTime-original.overlapMs[1]}]),
    refusal: approvedTurns([...interrupted,{...reply,metadata:{},message:'No, please do not text.'}]),
    hazard: approvedTurns([...interrupted,{...reply,metadata:{},message:'Yes, but there are sparks.'}])
  };
  assert.deepEqual(trace,{completeRetry:[interrupted.length+1],secondOverlap:[],refusal:[],hazard:[]});
  return {mode:'Offline transcript and scripted examples only',revision:generated.revision,
    original,originalDecision,completeLegacy,scripted:revised,scriptedApprovalTurns:trace,
    providerCalls:0,textsSent:0};
}
if(require.main===module) console.log(JSON.stringify(replay408(),null,2));
module.exports={replay408,inspect,approvedTurns};
