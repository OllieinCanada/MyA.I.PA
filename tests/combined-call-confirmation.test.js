'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {QUESTION_PREFIX, matchesCombinedQuestion, normalizeCombinedConfirmation} = require('../server/combinedCallConfirmation');
const {assessConfirmationHistory} = require('../server/callConfirmation');
const number = '+19055550102';
const question = QUESTION_PREFIX + number + '?';
test('combined permission is confined to automatic normalization; legacy draft guard remains unchanged', () => {
 const rows = [{role:'assistant',content:question},{role:'user',content:'Yes.'}];
 const original = structuredClone(rows);
 assert.equal(assessConfirmationHistory(rows).allowed,false);
 assert.equal(assessConfirmationHistory(normalizeCombinedConfirmation(rows,number)).allowed,true);
 assert.deepEqual(rows,original);
});
for (const [text,target] of [
 [question,undefined],[question,'19055550102'],[question,'+19055550101'],
 [QUESTION_PREFIX+'[the full caller number]?',number],
 [QUESTION_PREFIX+'nineteen billion five hundred fifty-five million?',number],
 [QUESTION_PREFIX+number+'? Anything else?',number],
 ['May I text the team?',number],
 ['May I text the team and send your confirmation to 905 555 010.',number],
 ['May I text the team and send your confirmation to 905 555 0102? Anything else?',number],
 ['May I text the team and send your confirmation to',number],
]) test('ambiguous/incomplete question or caller identity stays unrecognized: '+text+' / '+target,()=>{
 assert.equal(matchesCombinedQuestion(text,target),false);
});
for(const clause of [
 'Is that right? And may I text the team and send your confirmation to 905 555 0102.',
 "May I text the team and send your confirmation to the number you're calling from, 905 555 0102?",
]) test('complete natural permission retains exact caller binding: '+clause,()=>{
 assert.equal(matchesCombinedQuestion(clause,number),true);
 assert.equal(matchesCombinedQuestion(clause,'+19055550103'),false);
});
test('only assistant turns can supply a question, even when other roles quote its exact text',()=>{
 for(const role of ['user','system','tool']){
  const rows=[{role,content:question}];assert.deepEqual(normalizeCombinedConfirmation(rows,number),rows);
 }
});

test('393 replay: correction plus permission in one reply requires a fresh recap',()=>{
 const rows=[{role:'assistant',content:question},{role:'user',content:'Actually, the address is 280 Maple Street, Grimsby. Yes. You may text the team and send my confirmation to that number.'}];
 const allowed=()=>assessConfirmationHistory(normalizeCombinedConfirmation(rows,number)).allowed;
 assert.equal(allowed(),false);
 rows.push({role:'assistant',content:'Ceiling fan repair at 280 Maple Street, Grimsby. '+question},{role:'user',content:'Yes.'});
 assert.equal(allowed(),true);
});

test('404 natural assent must stand alone immediately after full number-bound SMS permission',()=>{
 const check=(content,ask=question)=>assessConfirmationHistory(normalizeCombinedConfirmation([
  {role:'assistant',content:ask},{role:'user',content}],number)).allowed;
 assert.equal(check('You sure can.'),true);
 for(const reply of ['You sure can?', 'You sure can, but wait.', 'No, you sure can’t.', 'You sure can. Actually change the street.', 'You sure can, just the team.'])assert.equal(check(reply),false);
 for(const ask of ['Should I send this request to the team now?',QUESTION_PREFIX+'905',QUESTION_PREFIX+'9055550103?', 'Would you like to continue?'])assert.equal(check('You sure can.',ask),false);
});

test('repeated fragments cannot restart parsing or make an ambiguous turn authorize texts', () => {
  const {permissionParts} = require('../server/combinedCallConfirmation');
  const repeated = 'May I text ' + ',\tMay I text '.repeat(1200);
  assert.equal(permissionParts(repeated + '! Unclear.'), null);
  assert.equal(permissionParts(repeated + ', ' + question), null);
  assert.equal(matchesCombinedQuestion('Wiring, ' + question, number), true);
  assert.deepEqual(permissionParts('Wiring, May I text'), {lead:'Wiring, ', clause:'May I text'});
});
