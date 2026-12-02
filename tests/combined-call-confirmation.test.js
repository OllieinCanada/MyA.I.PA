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
]) test('ambiguous/incomplete question or caller identity stays unrecognized: '+text+' / '+target,()=>{
 assert.equal(matchesCombinedQuestion(text,target),false);
});
test('only assistant turns can supply a question, even when other roles quote its exact text',()=>{
 for(const role of ['user','system','tool']){
  const rows=[{role,content:question}];assert.deepEqual(normalizeCombinedConfirmation(rows,number),rows);
 }
});
