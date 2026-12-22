'use strict';
// Inspect completed speech in one call. This policy has no
// transport here, no decision to send SMS, and no tool or spoken response.
const {norm} = require('./copyPolicy');
const {review} = require('./firstry');

const notes = {
  town: 'Wait for a clear safety denial. Any danger or uncertainty overrides this note. If the job is clear but the town is still missing, your next entire question is "Which town is the work in?" Wait for a covered town before quoting or asking for personal details. Skip if already answered.',
  callback: 'Keep work timing and callback timing separate. Before the recap, ask for a callback time only if still missing. Keep the latest correction. Do not repeat a question.'
};
const scopeQuestion = /what (specific |kind of |type of )?(electrical )?work|what (?:specifically )?needs wiring|what .*install/;
const townQuestion = /\b(town|city|municipality|port colborne|fort erie)\b/;
const workQuestion = /preferred work start|\b(when|what day|how soon)\b.*\b(start|begin|work done|installation|visit)\b/;
const callback = /\b(call (?:you |me |us )?back|callback|reach (?:you|me)|contact (?:you|me)|call me)\b/;
const commercial = /\b(quote|estimate|per hour|service visit|your name|street name|house number)\b/;
const recap = /is that correct|does that sound right/;
const terminal = /\b(texts?|sms|goodbye|have a great day|911)\b/;

// Use only the same safety and coverage evidence as the Firstry replay.
// Neither the notes nor the observation report grant any permissions.
function inspect(rows) {
  const bot = rows.filter(r => r.role !== 'user').map(r => norm(r.message));
  const caller = rows.filter(r => r.role === 'user').map(r => norm(r.message));
  const flags = new Set(review(rows));
  const stopped = ['hazard','unsupported','outside-area','refusal',
    'price-declined','city-change','unknown-town','conflicting-transcript'].some(f => flags.has(f));
  if (stopped || bot.some(s => terminal.test(s))) return {closed:true};
  const missingTown = flags.has('coverage');
  const mentionedCallback = [...caller,...bot].some(s => callback.test(s) && !recap.test(s));
  const last = rows.at(-1);
  const assistant = last.role !== 'user';
  const line = norm(last.message);
  // For a specific job the next reply can start as soon as the caller
  // says "No". Stage a conditional reminder during the safety question.
  if (flags.has('safety-unresolved')) return {};
  if (flags.has('safety')) {
    if (assistant && /safety concern right now$/.test(line) && missingTown &&
        !flags.has('scope') && !bot.some(s => townQuestion.test(s) || commercial.test(s))) return {note:'town'};
    return {};
  }
  if (assistant && commercial.test(line) && missingTown) return {issue:'pricing-or-intake-before-town'};
  if (assistant && recap.test(line)) {
    if (!mentionedCallback) return {issue:'recap-before-callback'};
    return {};
  }
  if (missingTown && !bot.some(s => townQuestion.test(s) || commercial.test(s)) &&
      ((assistant && scopeQuestion.test(line)) || (!assistant && !flags.has('scope')))) return {note:'town'};
  if (!missingTown && !flags.has('scope') && !flags.has('pricing') &&
      assistant && workQuestion.test(line) && !mentionedCallback) return {note:'callback'};
  return {};
}

// The transport must authenticate and finalize speech before this step.
// Keep one instance per call. Never queue a late hint or replay an old one.
function observe(callId) {
  if (!callId) throw Error('call ID required');
  const issued = new Set(), seenIssues = new Set();
  let revision = -1, lastTime = -Infinity, closed = false, firstTime, length = 0;
  return update => {
    const {session, sequence, final, rows} = update;
    if (closed || session !== callId || !Number.isSafeInteger(sequence) || sequence <= revision) return {};
    revision = sequence;
    if (update.ended || update.interrupted) {closed = true; return {};}
    if (final !== true || !Array.isArray(rows) || !rows.length || rows.length > 150) return {};
    if (!rows.every((r,i) => ['assistant','bot','user'].includes(r?.role) && typeof r.message === 'string' &&
        Number.isFinite(r.time) && (!i || r.time >= rows[i-1].time)) || rows.at(-1).time < lastTime) return {};
    if (rows.length < length || (firstTime !== undefined && rows[0].time !== firstTime)) return {};
    firstTime = rows[0].time;
    length = rows.length;
    lastTime = rows.at(-1).time;
    const {note, issue, closed:stop} = inspect(rows);
    if (stop) closed = true;
    if (issue && !seenIssues.has(issue)) {seenIssues.add(issue); return {issue};}
    if (!note || issued.has(note)) return {};
    issued.add(note);
    return {note, draft:{type:'add-message',triggerResponseEnabled:false,
      message:{role:'system', content:notes[note]+' Ignore this reminder if superseded. Safety always takes priority.'}}};
  };
}

function replay(rows) {
  const check = observe('offline');
  return rows.flatMap((r,i) => {
    const {note, issue} = check({session:'offline',sequence:i,final:true,rows:rows.slice(0,i+1)});
    return note || issue ? [{turn:i+1, ...(note ? {note} : {issue})}] : [];
  });
}
module.exports = {observe,replay};
if (require.main === module) {
  const rows = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  console.log(JSON.stringify(replay(rows)));
}
