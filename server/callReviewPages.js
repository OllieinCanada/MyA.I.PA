'use strict';

// These pages read the checked timeline and saved revisions. A transcript entry
// without an exact match stays separate even if another reply sounds identical.
const FIRST_ROWS = 13;
const MORE_ROWS = 24;
const MAX_ROWS = FIRST_ROWS + 2 * MORE_ROWS;
const navy = '0.07 0.18 0.26';
const teal = '0 0.39 0.35';
const amber = '0.54 0.25 0.04';
const muted = '0.25 0.36 0.44';
const pale = '0.94 0.96 0.98';
const topics = {
  requestType: 'Job', jobDetails: 'Work details', safetyConcern: 'Safety', name: 'Name',
  streetAddress: 'Address', city: 'City', callbackNumber: 'Callback', pricingApproval: 'Price',
  preferredStartDate: 'Start date', bestCallbackTime: 'Call time', additions: 'Anything else',
  additionText: 'Extra details', recap: 'Details', permission: 'Text consent', message: 'Message',
  handoffChoice: 'Message offer', recoveryChoice: 'Try again', submission: 'Send request', closed: 'Finish'
};

function elapsed(start, at) {
  const seconds = Math.round((Date.parse(at) - Date.parse(start)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= 86400) return '--';
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

// Conservative Helvetica advances in ems. All text has already passed the
// brief's ASCII and privacy filter. Bound each cell before PDF escaping.
function fit(value, width, size) {
  let used = 0;
  for (const [index, char] of [...value].entries()) {
    if (' ijl'.includes(char)) used += 0.28;
    else if (".,:;!'|".includes(char)) used += 0.34;
    else if ('frt'.includes(char)) used += 0.39;
    else if ('MWmw@%&'.includes(char)) used += 1.02;
    else if (/[aceksvxyz0-9-]/.test(char)) used += 0.56;
    else if (/[a-z]/.test(char)) used += 0.62;
    else used += 0.8;
    if (used * size > width) return value.slice(0, Math.max(0, index - 3)).trimEnd() + '...';
  }
  return value;
}

function page(clean) {
  const ops = [];
  function box(x, y, w, h, color) {
    ops.push([color, 'rg', x, y, w, h, 're f'].join(' '));
  }
  function line(value, x, y, width, size = 10.5, bold = false, color = navy) {
    const label = fit(clean(value, 1000), width, size).replace(/([\\()])/g, '\\$1');
    ops.push(color + ' rg BT /' + (bold ? 'F2' : 'F1') + ' ' + size +
      ' Tf 1 0 0 1 ' + x + ' ' + y + ' Tm (' + label + ') Tj ET');
  }
  function cell(value, x, y, width, size, spacing) {
    // Mask before wrapping. Do not split a phone number between two lines
    // and expose its pieces. Dense rows still get a visible ellipsis.
    const text = clean(value, 1000);
    const short = fit(text, width, size);
    if (spacing < 24 || short === text) return line(text, x, y, width, size);
    const prefix = short.slice(0, -3);
    const space = prefix.lastIndexOf(' ');
    const split = space > prefix.length / 2 ? space : prefix.length;
    line(text.slice(0, split), x, y + 5, width, size);
    line(text.slice(split).trimStart(), x, y - 6, width, size);
  }
  return {ops, box, line, cell};
}

function explain(turn) {
  const {decision, saved} = turn;
  if (decision.connectionCheck) return 'The caller checked the connection.';
  if (saved.state === 'unknown' && decision.status !== 'unknown') return 'The saved change could not be checked.';
  if (!decision.rule && saved.state === 'verified') return 'Save checked. Decision rule missing.';
  if (decision.rule === 'name_from_context') return 'The reply fit the open name question.';
  if (decision.rule === 'context_recovered') return 'Matched the reply to the open question.';
  if (decision.rule === 'city_spelling_matched') return 'City spelling matched. Confirm all details.';
  if (decision.rule === 'details_confirmed') return 'Details confirmed. Texts still need consent.';
  if (decision.rule === 'text_permission_declined') return 'Caller declined both texts.';
  if (decision.rule === 'fresh_permission') return 'Confirmed permission for both texts.';
  if (turn.receipt?.reason === 'exchange_reconciled') return 'Full reply matched. Counted once.';
  if (decision.questionEvidence) return 'Clipped transcript. Other evidence matched.';
  switch (decision.rule) {
    case 'controlled_answer_question_mismatch': return 'Question did not match. Answer held back.';
    case 'controlled_final_transcript_pending': return 'Waiting for final words. No answer saved.';
    case 'clarification_limit': return 'Could not verify the reply. Intake ended.';
    case 'controlled_turn_limit': return 'Reached the limit. No new save.';
    case 'controlled_submission_requires_inspection': return 'Earlier send needs checking. Retry blocked.';
    case 'caller_correction_saved': return 'Saved correction. Confirm new details.';
    case 'name_corrected': return 'Updated the name from the correction.';
    case 'clarification_requested': return 'Caller asked for help or time. No change.';
    case 'correction_clarification': return 'Asked which correction to use.';
    case 'explanation_requested': return 'Explained the question in simpler words.';
    case 'recovery_resumed': return 'Caller chose to try again. Asked again.';
    case 'recovery_choice_needed': return 'Waiting for a choice to retry or stop.';
    case 'name_readback_confirmed': return 'Caller confirmed the name.';
    case 'name_readback_retry': return 'Name still unclear. Asked again.';
    case 'permission_completion_unproven': return 'Could not confirm permission. Ask again.';
    case 'preference_unavailable': return 'Timing left open. Moved on.';
    case 'no_additions': return 'Nothing else to add. Ask before texting.';
    case 'callback_assent_accepted': return 'Confirmed this number for a call back.';
    case 'work_intent_identified': return 'Saved the kind of work requested.';
    case 'safety_answer_accepted': return 'Saved that the caller reported no danger.';
    case 'safety_stop': return 'Stopped intake for safety.';
    case 'message_requested': return 'Agreed to leave a message. No text consent yet.';
    case 'person_requested': return 'Caller asked to speak with someone.';
    case 'complaint_reported': return 'Caller needs a person to review the issue.';
    case 'handoff_unavailable': return 'No handoff was available. Check follow-up.';
    case 'detail_declined': return 'Caller declined a required detail.';
    case 'name_readback_requested': return 'NAME CHECK - waiting for confirmation.';
    case 'recovery_offered': return 'HELP OFFERED - waiting for a choice.';
    case 'next_missing_fact': return 'Still waiting for the requested detail.';
    case 'bounded_clarification': return 'Asked for the same detail in simpler words.';
  }
  if (saved.state === 'verified' && saved.changes.length) return 'Saved ' + saved.summary;
  if (decision.status === 'unknown') return 'Missing decision. Save unknown.';
  return decision.why;
}

const isCorrection = row => row.turn.saved.state === 'verified' && row.step?.saved.length &&
  ['caller_correction_saved', 'name_corrected'].includes(row.step.rule);
const recovered = row => row.turn.saved.state === 'verified' && row.step?.saved.length &&
  ['name_from_context', 'context_recovered'].includes(row.step.rule);
const blocked = row => row.turn.decision.status === 'rejected' && !row.turn.decision.connectionCheck;

function reviewRows(file, timeline, tracker, audience) {
  const byCapture = new Map(tracker.steps.map(step => [step.evidence, step]));
  const live = new Map(timeline.turns.filter(turn => turn.decision.evidence).map(turn => [turn.id, turn]));
  const checks = [];
  // Use capture order here. An input history can contain a much earlier answer.
  for (const capture of file.captures) {
    const turn = live.get(capture.id);
    if (!turn || capture.source !== 'controlled_runtime' || capture.name !== 'manage_controlled_request') continue;
    const step = byCapture.get(turn.id);
    const field = step?.stepBefore || turn.expected?.field || turn.receipt?.expectedField;
    // A warning during dispatch can change the closing line after permission
    // was saved. It must not be attributed to the earlier consent answer.
    const closingHazard = audience === 'admin' && file.memory?.version === 1 && file.memory.closingHazard &&
      file.memory.evidence === turn.id && step?.rule === 'fresh_permission' &&
      step.revision === file.memory.revision && step.observedPhase === 'closed' && turn.saved.state === 'verified';
    checks.push({turn, step, closingHazard, topic: Object.hasOwn(topics, field) ? topics[field] : 'Unknown',
      time: elapsed(file.call?.startedAt, turn.receivedAt), outcome: explain(turn)});
  }
  const extra = timeline.turns.filter(t => !t.decision.evidence).map(turn => ({
    turn, topic: 'Transcript', time: elapsed(file.call?.startedAt, turn.answer?.at),
    outcome: turn.question ? 'After "' + turn.question.text + '"' : 'Earlier question unknown.'
  }));
  return {checks, extra};
}

function outcomeSummary(checks, brief, findings) {
  const last = checks.at(-1)?.turn;
  const problem = brief.issues[0];
  if (checks.at(-1)?.closingHazard) return 'A safety warning came in as the call closed';
  if (last?.decision.rule === 'safety_stop') return 'The system stopped intake for safety';
  if (last?.decision.rule === 'detail_declined') return 'A detail was declined. Review the partial request';
  if (last?.decision.rule === 'handoff_unavailable') return 'The caller did not leave a message. Check follow-up';
  if (problem?.status === 'fail') return problem.title;
  if (findings?.some(f => f.code === 'CALLER_EXIT_DURING_INTAKE' && f.status === 'review')) {
    return 'The caller hung up before intake finished';
  }
  if (findings?.some(f => f.code === 'CALLER_EXIT_EVIDENCE_INCOMPLETE' && f.status === 'unknown')) {
    return 'The call ended with missing steps';
  }
  if (!last || last.decision.status === 'unknown') return 'The last decision is missing';
  if (last.decision.rule === 'fresh_permission') {
    if (checks.some(isCorrection)) return 'The caller agreed after a correction';
    return 'The caller gave permission for both texts';
  }
  if (last.decision.rule === 'clarification_limit' && checks.at(-1).step?.stepBefore === 'callbackNumber')
    return 'The callback number was never confirmed';
  if (last.decision.rule === 'text_permission_declined') return 'The caller declined both texts';
  if (last.decision.status === 'stopped') return 'Intake stopped at ' + checks.at(-1).topic;
  if (last.decision.status === 'rejected') return 'The last answer could not be saved';
  return 'Last recorded step - ' + checks.at(-1).topic;
}

function memory(checks, focus) {
  if (focus) {
    const {turn, step, topic} = focus;
    if (focus.closingHazard) return [
      ['Consent reply', turn.answer?.text || 'Missing', 'From the transcript'],
      ['During submission', 'New safety warning', 'After text permission'],
      ['Closing step', 'Safety response', 'See text outcomes below']
    ];
    const prior = checks.find(row => row.turn.id === turn.receipt?.beforeEvidence);
    const noHazard = prior?.turn.saved.state === 'verified' && prior.turn.saved.fields?.safetyConcern === 'none';
    const verified = turn.saved.state === 'verified';
    const safety = verified && step.rule === 'safety_stop';
    const next = verified ? topics[step.stepAfter] || step.to : turn.saved.state === 'not_saved' ? 'Answer blocked' : 'Unknown';
    const choice = safety ? 'Safety stop' : step?.rule === 'bounded_clarification' ? 'Ask for ' + topic.toLowerCase() + ' again' : next;
    return [
      ['Waiting for', topic, noHazard ? 'Earlier safety answer was no' : step?.from || turn.expected?.question],
      ['Caller reply', turn.answer?.text || 'Missing', 'From the transcript'],
      ['System chose', choice, safety ? 'Hazard recorded' : verified ? turn.saved.summary : 'No new save verified']
    ];
  }
  const final = checks.at(-1);
  if (final?.step?.rule === 'clarification_limit' && final.step.stepBefore === 'callbackNumber') {
    return [['Waiting for', 'Callback confirmation', 'Can we use this number?'],
      ['Reply on record', final.turn.answer?.text || 'Missing', 'Answer unverified'],
      ['Next step', 'End the call', 'Callback unconfirmed']];
  }
  const change = checks.findLast(isCorrection);
  const field = change?.step.saved[0];
  const prior = field && checks.findLast(row => row.step?.revision === change.step.revision - 1 &&
    row.turn.saved.state === 'verified');
  const original = prior?.turn.saved.fields?.[field?.field];
  if (field && typeof original === 'string') {
    return [['Before the correction', field.label, original],
      ['Updated ' + (change.time === '--' ? 'in row ' + change.number : 'at ' + change.time), field.label, field.value],
      ['After the change', change.step.stepAfter === 'permission' ? 'Ask before texting' : change.step.to,
        final?.step?.rule === 'fresh_permission' ? 'Caller agreed' : 'See last check below']];
  }
  const recovery = checks.findLast(recovered);
  if (recovery) {
    const {step, topic} = recovery;
    const fact = step.saved.find(s => s.field === step.stepBefore) || step.saved[0];
    return [['Waiting for', topic, recovery.time === '--' ? 'At row ' + recovery.number : 'At ' + recovery.time],
      ['Saved answer', fact.label, fact.value],
      ['Next step', topics[step.stepAfter], 'Selected by My AI PA']];
  }
  const step = final?.step;
  return [['Waiting for', final?.topic || 'Unknown', step?.from || final?.turn.expected?.question],
    ['Reply on record', final?.turn.answer?.text || 'Missing', final?.turn.saved.state === 'verified' ? 'Save ' + step.revision : 'Save unverified'],
    ['Next step', step?.to || final?.turn.next.step || 'Unknown', step?.rule === 'fresh_permission' ? 'Caller agreed' : final?.turn.next.question]];
}

function overview(p, checks, brief, findings) {
  const {line, box, cell} = p;
  const issue = brief.guardrail;
  // A revision alone is not an identifier. Multiple rejected attempts may
  // share a save. Require the exact capture and check any supplied revision.
  const failure = issue?.capture && checks.find(row => row.turn.id === issue.capture && row.turn.decision.rule &&
    (issue.revision == null || issue.revision === row.turn.saved.revision));
  const last = checks.at(-1);
  const safetyStop = !issue && (last?.step?.rule === 'safety_stop' || last?.closingHazard) && last;
  const summary = outcomeSummary(checks, brief, findings);
  if (issue) line(issue.heading, 36, 722, 540, 15, true, amber);
  else line(summary, 36, 721, 540, 18, true);
  const retries = checks.filter(blocked);
  let note = checks.at(-1)?.outcome || 'There is no matched decision for this reply.';
  if (retries.length) {
    // Count blocked checks, not how often a person spoke or heard a prompt.
    const counts = new Map();
    for (const {topic} of retries) counts.set(topic, (counts.get(topic) || 0) + 1);
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    const groups = sorted.slice(0, 4).map(([topic, count]) => topic + ' ' + count);
    if (sorted.length > 4) groups.push('Other ' + sorted.slice(4).reduce((n, [, count]) => n + count, 0));
    note = 'Blocked checks by step    ' + groups.join('   /   ');
  } else if (checks.some(row => isCorrection(row) && row.step.stepAfter === 'permission')) {
    note = 'After a correction, the caller needs to agree to the new details before texting.';
  } else if (checks.some(recovered)) {
    note = 'My AI PA used the open question and the caller\'s reply to fill in a missing detail.';
  } else if (checks.some(row => row.step?.rule === 'recovery_offered')) {
    note = 'The system offered help without submitting or ending the call.';
  }
  if (last?.step?.rule === 'clarification_limit' && last.step.stepBefore === 'callbackNumber' &&
      last.turn.receipt?.reason === 'final_pending' && brief.title !== 'CALL PROBLEM')
    note = 'The system could not verify a final answer. It stopped before asking to send texts.';
  if (issue) cell(issue.reason, 36, 700, 540, 10.5, 24);
  else if (safetyStop) line('Check the safety response and any required follow-up. A stop alone cannot prove a handoff.', 36, 703, 540, 10.5, false, muted);
  else line(note, 36, 703, 540, 11, false, muted);
  const source = failure ? (failure.time === '--' ? 'Row ' + failure.number : 'At ' + failure.time) +
    (failure.step?.revision ? '   /   Save ' + failure.step.revision : '') :
    issue ? 'Call overview. No single step linked.' : 'From the saved call record';
  line('What My AI PA knew', 36, 678, 240, 12, true);
  line(source, 308, 678, 268, 10, false, muted);
  for (const [i, [label, value, detail]] of memory(checks, failure || safetyStop).entries()) {
    const x = 36 + 187 * i;
    box(x, 609, 166, 60, i === 2 ? (failure ? '1 0.94 0.89' : '0.88 0.96 0.94') : pale);
    line(label, x + 8, 653, 150, 10, true, teal);
    line(value, x + 8, 635, 150, 11, true);
    line(detail ?? 'Unknown', x + 8, 619, 150, 10);
    if (i < 2) {
      const a = x + 169;
      p.ops.push(teal + ' RG 1.3 w ' + a + ' 638 m ' + (a+14) + ' 638 l S ' +
        (a+9) + ' 643 m ' + (a+14) + ' 638 l ' + (a+9) + ' 633 l S');
    }
  }
  if (issue) {
    line(summary, 36, 589, 540, 11, true);
    cell(issue.retest, 36, 565, 540, 11, 24);
    return;
  }
  if (safetyStop) {
    line('Backend reply recorded. Playback is unverified.', 36, 589, 540, 11, true, teal);
    cell(safetyStop.turn.next.question || 'The response wording is missing.', 36, 565, 540, 10, 24);
    return;
  }
  const focus = checks.at(-1)?.turn;
  const question = focus?.question?.text;
  const lastSentence = question?.split(/[.!?]\s+/).at(-1);
  const excerpt = question?.length > 80 && lastSentence?.endsWith('?') ? lastSentence : question;
  line(focus?.decision.connectionCheck ? 'ASKED AGAIN' : 'Last question in the live record', 36, 589, 240, 11, true, teal);
  if (retries.length) line('Checks blocked before saving: ' + retries.length, 310, 589, 266, 10, true, amber);
  line(excerpt || 'Question unavailable', 36, 573, 540);
  line('Reply   ' + (focus?.answer?.text || 'Missing'), 36, 556, 284, 11, true);
  line(checks.at(-1)?.outcome, 325, 556, 250, 10, true, focus?.decision.status === 'accepted' ? teal : amber);
}

function delivery(p, file, timeline, audience) {
  const {line} = p;
  const messages = audience === 'admin' && file.messageReview;
  line(file.demonstration ? 'Simulated texts only' : 'Where the texts went', 36, 177, 185, 13, true);
  if (messages) {
    const status = value => value === 'not_reached' ? 'not reached' :
      ['confirmed','granted','declined','unconfirmed'].includes(value) ? value : 'unknown';
    line('Callback ' + status(messages.callback) + '   /   Text permission ' + status(messages.permission),
      224, 177, 352, 10, true, muted);
  }
  for (const [i, leg] of ['customer', 'owner'].entries()) {
    const suffix = file.recipientEndings?.[leg];
    const shown = audience === 'admin' && typeof suffix === 'string' && /^\d{4}$/.test(suffix);
    const role = leg === 'owner' ? 'Owner text' : 'Caller text';
    const result = timeline.delivery[leg];
    const count = messages?.[leg]?.submitted;
    const label = messages?.[leg]?.duplicate === true ? 'Multiple submissions recorded. Check each result.' :
      file.demonstration && ['accepted', 'delivered'].includes(result.state)
      ? 'Test send recorded. No real text was sent.'
      : result.state === 'delivered' ? 'Carrier confirmed delivery. We cannot tell who read it.' : result.label;
    const known = Number.isSafeInteger(count) && count >= 0;
    const y = 158 - 16*i;
    line(role + (shown ? ' ending in ' + suffix : '') + ': ' + label, 36, y, known ? 438 : 540, 10.5,
      false, result.state === 'delivered' && count === 1 ? teal : navy);
    if (known) line('Submitted ' + count, 482, y, 94, 10, true, count > 1 ? amber : muted);
  }
  function attachment(doc) {
    if (doc.documentAcknowledged) return 'acknowledged';
    if (doc.state === 'pending') return 'queued';
    if (doc.state === 'attempting') return 'sending';
    return 'unconfirmed';
  }
  const {pdf, record} = timeline.delivery.telegram;
  line('Telegram PDF: ' + attachment(pdf) + '     /     Telegram full record: ' + attachment(record), 36, 126, 540, 10, false, muted);
}

function table(p, rows, top, spacing, numbered) {
  const {box, line, cell} = p;
  box(36, top - 6, 540, 19, navy);
  for (const [label, x] of [[numbered ? 'Row' : 'Time',42], ['Step',79], ['Reply',164], ['What happened',325]]) {
    line(label, x, top, 138, 10, true, '1 1 1');
  }
  for (const [i, row] of rows.entries()) {
    const y = top - 22 - i * spacing;
    if (i % 2) box(36, y - Math.floor((spacing - 6) / 2), 540, spacing, pale);
    const attention = row.turn.decision.status !== 'accepted';
    line(numbered ? String(row.number) : row.time, 42, y, 35, 10, false, muted);
    const repeat = row.turn.receipt?.repeat;
    line(row.topic + (repeat ? ' #' + repeat.attempt : ''), 79, y, 82, 10, true, attention ? amber : teal);
    cell(row.turn.answer?.text || 'Missing', 164, y, 154, 10.5, spacing);
    cell(row.outcome, 325, y, 246, 10, spacing);
  }
}

// Pick one exact attempt. For repeated mismatches at the same step, show
// the last blocked retry in that run, before the next decision.
function blockedExample(checks) {
  const final = checks.at(-1);
  if (final?.step?.rule === 'clarification_limit') {
    const previous = checks.at(-2);
    if (previous && blocked(previous) && previous.turn.expected?.field === final.step.stepBefore) return previous;
  }
  const mismatch = row => row?.turn.decision.rule === 'controlled_answer_question_mismatch';
  let index = checks.findIndex(mismatch);
  if (index < 0) return checks.find(blocked);
  while (mismatch(checks[index + 1]) && checks[index + 1].topic === checks[index].topic) index++;
  return checks[index];
}

function playbackNote(receipt) {
  switch (receipt?.version === 1 && receipt.playback) {
    case 'words_complete': return 'Vapi marked all words played. We cannot tell what the caller heard.';
    case 'segment': return 'Vapi marked part of the speech. The ending is unconfirmed.';
    case 'interrupted': return 'Vapi logged an interruption. Check where speech stopped.';
    case 'provider_failed': return 'Vapi reported a problem. Playback is unconfirmed.';
    case 'ambiguous': return 'The speech reports were unclear. Check the recording.';
    default: return 'Unknown. Check the recording to see how much played.';
  }
}

function blockReason(turn, outcome) {
  if (turn.decision.rule === 'controlled_answer_question_mismatch') {
    switch (turn.receipt?.reason) {
      case 'missing_timing': return 'The timing did not link this reply to the question.';
      case 'history_mismatch': return 'The saved conversation could not confirm the question.';
      case 'event_conflict': return 'The speech records did not line up with the question.';
      case 'speech_incomplete': return 'There was no clear sign that the full question played.';
    }
  }
  return outcome;
}

function drawDecision({box, line}, row, checks, top, clean) {
  const {turn, topic, time, number, outcome} = row;
  const {receipt, saved} = turn;
  const usedContext = recovered(row);
  const revision = saved.state === 'not_saved' && saved.revision;
  const matched = Number.isSafeInteger(revision) && revision > 0 &&
    (!receipt || (receipt.beforeRevision === revision && receipt.afterRevision === revision));
  const state = matched ? 'Kept save ' + revision + '.' : 'Earlier save unverified.';
  const retry = ['recovery_question_returned', 'clarification_returned'].includes(turn.next.state);
  const next = retry ? 'My AI PA asked Vapi to try again.' : 'Check the next step in the record.';
  // Focus a long recap on the words that differ. Mask the whole line before
  // taking excerpts so we cannot accidentally split a protected number.
  // Use the prompt linked by the earlier verified revision. A similar line
  // elsewhere in the transcript cannot stand in for this instruction.
  const prior = usedContext ? checks.find(c => c.turn.id === receipt?.beforeEvidence) : null;
  const expected = clean(turn.expected?.question || prior?.turn.next.question || 'Question missing', 5000);
  const received = clean(turn.question?.text || 'Question missing', 5000);
  let offset = 0;
  while (offset < expected.length && expected[offset] === received[offset]) offset++;
  const excerpt = text => expected !== received && offset > 42 ? '...' + text.slice(offset - 30) : text;
  const details = [
    ['Expected', excerpt(expected)],
    ['Received', excerpt(received)],
    usedContext ? ['Why saved', outcome] : ['Why blocked', blockReason(turn, outcome)],
    ['Saved state', usedContext ? saved.summary + '  /  Next step - ' + row.step.to : state + ' ' + next],
    ['Playback', playbackNote(receipt)]
  ];
  box(36, top - 110, 540, 110, pale);
  line((usedContext ? 'Recovered reply' : 'Blocked reply') + '   /   ' + topic +
    (time === '--' ? ' / row ' + number : ' at ' + time), 44, top - 17, 253, 12, true, usedContext ? teal : amber);
  line('Reply   ' + (turn.answer?.text || 'Missing'), 302, top - 17, 262, 11, true);
  for (const [i, [label, value]] of details.entries()) {
    const y = top - 36 - i * 16;
    line(label, 44, y, 84, 10, true, muted);
    line(value, 130, y, 438, 10);
  }
}

// A delivery result and a conversation review answer different questions.
// Require both message counts and independent delivery evidence. In particular,
// the call status alone cannot prove that a caller consented or declined.
function verifiedOutcome(file, timeline, brief, checks, audience) {
  const last = checks.at(-1);
  const messages = file.messageReview;
  if (audience !== 'admin' || !messages || brief.synthetic || file.demonstration ||
      brief.title === 'CALL PROBLEM' || last?.closingHazard || file.truncated ||
      !brief.tracker.coverageComplete || last?.step?.observedPhase !== 'closed' ||
      last.turn.saved.state !== 'verified' || !Number.isFinite(Date.parse(file.call?.endedAt)) ||
      ['FAILED', 'MISSED', 'ABANDONED'].includes(file.call.status) ||
      file.findings?.some(f => f.code?.startsWith('CALLER_EXIT_') && f.status !== 'pass')) return null;

  const both = ['customer', 'owner'];
  if (last.step.rule === 'fresh_permission' && messages.permission === 'granted' &&
      both.every(role => messages[role]?.submitted === 1 && messages[role].duplicate === false &&
        messages[role].delivery === 'delivered' && timeline.delivery[role].state === 'delivered')) {
    return 'CALL COMPLETED / BOTH TEXTS DELIVERED';
  }
  if (last.step.rule === 'text_permission_declined' && messages.permission === 'declined' &&
      both.every(role => messages[role]?.submitted === 0 && messages[role].duplicate === false &&
        messages[role].delivery === 'not_submitted' &&
        ['not_attempted', 'not_submitted'].includes(timeline.delivery[role].state))) {
    return 'REFUSAL HONORED / NO TEXTS SENT';
  }
  return null;
}

function technicalNotes(p, file, brief, checks, extra, numbered) {
  const {line, box} = p;
  const repeats = checks.map(r => r.turn.receipt?.repeat).filter(Boolean);
  const labels = {overlap:'overlap', correction:'after edit', spelling:'after spelling', waiting_for_final:'waiting for a full answer',
    question_mismatch:'mismatch', interruption:'interruption', clarification:'clarification', unclassified:'unclear'};
  const counts = Object.entries(labels).map(([key,label]) => {
    const count = repeats.filter(r => r.why === key).length;
    return count ? count + ' ' + label : '';
  }).filter(Boolean);
  box(36, 56, 540, 46, pale);
  line('Technical notes', 44, 89, 125, 11, true, navy);
  line(numbered ? 'No timer. Audio was not reviewed.' : 'Audio was not reviewed.', 365, 89, 205, 10, false, muted);
  const notes = [];
  if (counts.length) notes.push('Repeat checks - ' + counts.join(', ') + '.');
  if (file.findings?.some(f => f.code === 'INPUT_ENVELOPES_DISAGREE')) notes.push('Transcript versions differ.');
  else if (extra.length) notes.push('Extra transcript rows may repeat a saved reply.');
  if (brief.score && checks.some(isCorrection)) notes.push('Check edits and consent.');
  if (!notes.length && brief.issues.length) notes.push(brief.issues[0].title + '.');
  line(notes.join(' ') || 'See the full record for the words behind each step.', 44, 75, 526, 10);
  if (brief.score) line('Guardrails   /   ' + brief.score, 44, 61, 526, 10, true, muted);
}

function render(file, timeline, brief, clean, audience) {
  const {checks, extra} = reviewRows(file, timeline, brief.tracker, audience);
  const all = [...checks, ...extra];
  const numbered = all.every(row => row.time === '--');
  all.forEach((row, index) => { row.number = index + 1; });
  const example = blockedExample(checks);
  const recovery = checks.findLast(recovered);
  // Keep the closing checks when the print budget is exhausted.
  const rows = checks.length > MAX_ROWS
    ? [...checks.slice(0, MAX_ROWS - 5), ...checks.slice(-5)]
    : all.slice(0, MAX_ROWS);
  // A slightly tighter table avoids a second page just for one or two rows.
  const first = rows.length <= 15 ? rows.length : FIRST_ROWS;
  const chunks = [rows.slice(0, first)];
  // Balance continuation pages so a single closing reply does not end up
  // isolated on the third page, apart from its correction and consent.
  const remaining = rows.length - first;
  const perPage = remaining > MORE_ROWS ? Math.ceil(remaining / 2) : MORE_ROWS;
  for (let i = first; i < rows.length; i += perPage) chunks.push(rows.slice(i, i + perPage));
  const outcome = verifiedOutcome(file, timeline, brief, checks, audience);
  const stopped = checks.at(-1)?.step?.rule === 'clarification_limit' && brief.title !== 'CALL PROBLEM';
  return chunks.map((chunk, index) => {
    const p = page(clean);
    const {line, box} = p;
    box(0, 787, 612, 5, teal);
    const needsReview = example || extra.length || file.truncated ||
      checks.some(row => !row.turn.decision.rule || row.turn.saved.state === 'unknown');
    const title = brief.synthetic ? 'EXAMPLE ONLY - NO REAL CALL OR TEXT WAS SENT' :
      stopped ? 'INTAKE INCOMPLETE' : outcome || (needsReview && brief.title === 'CALL CHECKS PASSED' ? 'CALL NEEDS CHECKING' : brief.title);
    const success = outcome || title === 'CALL CHECKS PASSED';
    line('MY AI PA   /   ' + title, 36, 760, 450, outcome || stopped ? 12 : 10, true, success ? teal : amber);
    line('Page ' + (index + 1) + ' of ' + chunks.length, 502, 760, 74, 10, true, muted);
    const ended = Date.parse(file.call?.endedAt);
    const reference = Number.isFinite(ended) ? brief.reference.split(' | ').slice(0, 2).join('   /   ') +
      '   /   ' + new Date(ended).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : brief.reference;
    line(reference, 36, 744, 540, 10, false, muted);
    if (!index) {
      overview(p, checks, brief, file.findings);
    } else {
      line('Call steps continued', 36, 715, 540, 18, true);
      line(extra.length ? 'Transcript rows may repeat a live reply. The time or words did not match exactly.' :
        numbered ? 'Rows follow the checks in order. Call times were unavailable.' :
        'The times below show when each answer reached My AI PA.', 36, 694, 540, 10.5);
    }
    // Keep body text at 10pt or larger. Even at 15 rows with a panel,
    // baselines are 14pt apart and the panel ends above the delivery block.
    const top = index ? 672 : 531;
    const bottom = index ? 74 : 193;
    const margin = 32; // table heading to first row, then space after last row
    const space = top - bottom - margin;
    const panels = index === chunks.length - 1 ? [example, recovery].filter(Boolean) : [];
    if (panels.length === 2 && space - 230 < 16 * (chunk.length - 1)) panels.pop();
    const available = space - (panels.length === 2 ? 230 : panels.length * 110);
    const spacing = chunk.length > 1 ? Math.min(index ? 34 : 25, Math.floor(available / (chunk.length - 1))) : 25;
    table(p, chunk, top, spacing, numbered);
    for (const [i, panel] of panels.entries()) {
      drawDecision(p, panel, checks, top - margin - (chunk.length - 1) * spacing - 120 * i, clean);
    }
    if (!index) delivery(p, file, timeline, audience);
    const y = index ? 59 : 108;
    line('Live checks: ' + checks.length + '    /    Extra transcript entries: ' + extra.length +
      '    /    Shown: ' + rows.length + ' of ' + all.length + (file.truncated ? '    /    Partial record' : ''),
      36, y, 540, 10, true);
    if (!index) technicalNotes(p, file, brief, checks, extra, numbered);
    if (rows.length < all.length && index === chunks.length - 1) {
      line((all.length - rows.length) + ' rows left out', 440, 45, 136, 10, true, amber);
    }
    const link = file.demonstration ? 'See full-record.txt for every saved step' : 'Open the full record for all available words and steps';
    line(link, 36, 45, 396, 10, true, teal);
    return p.ops;
  });
}

module.exports = {render};
