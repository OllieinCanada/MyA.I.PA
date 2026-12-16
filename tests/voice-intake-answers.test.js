'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {nameFromAnswer, nameCorrection, requiresNameReadback, cityFromAnswer, intakeDetails} = require('../server/voiceIntakeAnswers');

test('the name field gets only the caller’s answer, including names outside an English dictionary', () => {
  for (const [answer, expected] of [
    ['Michael.', 'Michael'], ['My name is Michael.', 'Michael'], ['My name’s Jo.', 'Jo'], ['Don', 'Don'],
    ["This is Anne-Marie O'Connor.", "Anne-Marie O'Connor"], ['I’m Élodie O’Neill!', 'Élodie O’Neill'],
    ['It’s José María de la Cruz', 'José María de la Cruz'], ['I am 李明', '李明'],
    ['you can call me Priya', 'Priya'], ['M-I-C-H-A-E-L.', 'Michael'], ['J O R D A N', 'Jordan'],
    ['Hello, my name is Sam. I need a ceiling fan installed.', 'Sam']
  ]) assert.equal(nameFromAnswer(answer), expected, answer);
});

test('a disputed transcription asks for confirmation and cannot silently supply a name', () => {
  assert.equal(requiresNameReadback(nameFromAnswer('All over.')), true);
  assert.equal(requiresNameReadback(nameFromAnswer('Oliver.')), false);
  assert.deepEqual(intakeDetails('My name is All over.'), {});
});

test('a correction needs a new value', () => {
  assert.equal(nameCorrection('No, my name is Mitchell.'), 'Mitchell');
  assert.equal(nameCorrection('Actually, it’s Zoë.'), 'Zoë');
  assert.equal(nameCorrection('Change the name to Sam.'), 'Sam');
  for (const text of ['No.', 'Michael.', 'Actually, it’s not Zoe.', 'Actually, city is Toronto.', 'Try again.'])
    assert.equal(nameCorrection(text), null, text);
});

test('conversation, approvals and work instructions are neither names nor cities', () => {
  for (const text of [
    'I already told you.', 'I said no.', 'Can you repeat the question.', 'Can you repeat that please.',
    'I am still here.', 'One moment.', 'One second.', 'No.', 'Yes.', 'Yes, you may.', 'Sounds good.',
    'Yeah.', 'Go ahead.', 'Please send it.', 'No problem.', 'What?', 'Hello?', 'Never mind.', 'Wait.',
    'I’m confused.', 'I don’t know.', 'Unknown.', 'I forgot.', 'Can you hear me.', 'Is anyone there?',
    'No safety concerns.', 'There are sparks.', 'Smoke.', 'I need a new panel.', 'Call me after lunch.',
    'Michael or Oliver.', 'Maybe,', '123 Second Street', 'Yes. You may.', 'Call me Friday.', 'This is a test.',
    'My name is Alex and my name is Bob.', null, {}, 'x'.repeat(1700)
  ]) {
    assert.equal(nameFromAnswer(text), null, text);
    assert.equal(cityFromAnswer(text), null, text);
  }
});

test('one labeled turn may supply personal and address details without supplying authority', () => {
  assert.deepEqual(intakeDetails('My name is Michael and I live at 123 Main Street in Welland.'), {
    name:'Michael', streetAddress:'123 Main Street', city:'Welland'
  });
  assert.deepEqual(intakeDetails('My name is Sam. I need a ceiling fan installed.'), {name:'Sam'});
  assert.deepEqual(intakeDetails('My address is 123 Second Street, city is St. Catharines.'), {
    streetAddress:'123 Second Street', city:'St. Catharines'
  });
  assert.deepEqual(intakeDetails('456 First Ave in Niagara-on-the-Lake.'), {
    streetAddress:'456 First Ave', city:'Niagara-on-the-Lake'
  });
  assert.deepEqual(intakeDetails('I need a fan installed at 12 King Street in Welland.'), {
    streetAddress:'12 King Street', city:'Welland'
  });
  assert.deepEqual(intakeDetails('It’s 12 King Street, unit 2 in Welland.'), {
    streetAddress:'12 King Street, unit 2', city:'Welland'
  });
  assert.deepEqual(intakeDetails('It’s 12 noon.'), {});
  assert.deepEqual(intakeDetails('My name is Alex and my name is Bob.'), {});
  assert.deepEqual(intakeDetails('I work in Welland.'), {});
  assert.deepEqual(intakeDetails('At 5 Test Road in Welland call me tomorrow.'), {streetAddress:'5 Test Road'});
  assert.deepEqual(intakeDetails('Yes. Call me back. Please send it.'), {});
});

test('city answers respect transcript punctuation and names containing spaces, periods and hyphens', () => {
  for (const [text, expected] of [
    ['Welland,', 'Welland'], ["It's Welland.", 'Welland'], ['St. Catharines.', 'St. Catharines'],
    ['Niagara-on-the-Lake', 'Niagara-on-the-Lake'], ['The city is Thorold.', 'Thorold'],
    ['In Montréal.', 'Montréal'], ['Welland, Thorold,', null], ['Thorold or Toronto.', null]
  ]) assert.equal(cityFromAnswer(text), expected, text);
});
