'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {quote}=require('./firstryRates');
const {playback}=require('./firstryPlayback');
const {matchesPrice,pricePlayback,timingMatches,freeQuoteMatches}=require('./firstryQuoteCheck');

const timing='We confirm the final price before starting. Do you agree to those rates?';
const truncated=quote.replace('before starting','starting');
const shortened=quote.replace('the final price','the price');
const paraphrase='Labor is $50 an hour and the service visit minimum is $500. Our technician evaluates the job and confirms the cost before work begins. Can we proceed?';

function played(snapshot,spoken,opts={}){
  const p=playback();
  const q={time:1000,endTime:8000,message:snapshot,...opts.row};
  const last={time:opts.answerTime??9000};
  const emit=m=>p.record({role:'assistant',...m},10000);
  emit({type:'speech-update',timestamp:1010,status:'started'});
  const parts=spoken.split(' ');
  for(const [i,line] of [parts.slice(0,9),parts.slice(9)].entries()){
    emit({type:'transcript',transcriptType:'final',transcript:line.join(' '),timestamp:i?8210:3600,
      isFiltered:opts.filtered,interrupted:opts.interrupted});
  }
  if(!opts.noStop)emit({type:'speech-update',timestamp:8050,status:'stopped'});
  return pricePlayback(q,last,p,opts.interrupt||0);
}

test('both channels convey the same required pricing terms despite different wording and order',()=>{
  for(const copy of [quote,shortened,paraphrase,
    'The minimum service visit costs 500 dollars Labour costs 50 dollars per hour. We assess the work and confirm the price before starting. Would you like to continue?',
    'The minimum charge for a service visit is $500. Our labour rate is $50 per hour. We will assess the work, then confirm the price before we start. Do you agree to these rates?']){
    assert.equal(matchesPrice(copy),'complete',copy);
    assert.equal(played(copy,quote),'complete',copy);
    assert.equal(played(quote,copy),'complete',copy);
  }
});

test('a missing timing condition in either transcript requires fresh disclosure',()=>{
  for(const copy of [truncated,quote.replace('before starting','before'),quote.replace(' before starting','')]){
    assert.equal(played(copy,quote),'timing');
    assert.equal(played(quote,copy),'timing');
    assert.equal(played(copy,copy),'timing');
  }
  assert.equal(played(quote,quote,{row:{originalTranscript:truncated}}),'timing');
});

test('no quoted amount, condition or acceptance question can be silently dropped, changed or qualified',()=>{
  for(const [term,replacement] of [
    ['five hundred','four hundred'],['five hundred','$500.50'],['five hundred','-$500'],
    ['five hundred','500 to 600'],['five hundred','€500'],['five hundred','up to 500'],
    ['minimum','maximum'],['minimum ',''],['service visit','repair'],['five hundred','fifty'],
    ['fifty','five hundred'],['fifty','$.50'],['fifty','fifteen'],['fifty','at least fifty'],['per hour','per job'],
    ['per hour',''],['per hour','per half hour'],['per hour','per hour plus travel'],
    ['We assess the work and ',''],['assess','finish'],['confirm','estimate'],['confirm','cannot confirm'],
    ['before starting','after starting'],['before starting','only if requested'],['before','not before'],
    ['Would you like to continue?',''],['Would you like to continue?','Can I send you 2 text messages?'],
    ['Would you like to continue?','Would you like to continue? There is an additional fee.']
  ]){
    const changed=quote.replace(term,replacement);
    assert.equal(matchesPrice(changed),'missing',changed);
    assert.equal(played(changed,quote),'missing',changed);
    assert.equal(played(quote,changed,{row:{originalTranscript:changed}}),'missing',changed);
  }
  assert.equal(played(quote,quote.replace('fifty','fifteen')),'missing');
  assert.equal(played(quote,truncated.replace('per hour','per visit')),'missing');
  assert.equal(played(quote,quote,{row:{content:quote.replace('per hour','per day')}}),'missing');
});

test('no proof from interrupted, filtered, incomplete or overlapping playback',()=>{
  for(const opts of [{interrupted:true},{filtered:true},{interrupt:4000},{noStop:true},{answerTime:7500},{answerTime:8100}]){
    assert.equal(played(quote,quote,opts),'missing');
    assert.equal(played(truncated,truncated,opts),'missing');
  }
  assert.equal(pricePlayback({message:quote},{time:5000},playback(),0),'missing');
});

test('a fresh rate agreement question must confirm timing without changing the terms',()=>{
  assert.ok(timingMatches(timing,timing));
  assert.ok(timingMatches('We confirm the price before we start. Do you accept these rates?',timing));
  for(const line of [timing.replace('before','after'),timing.replace('before ',''),
    timing.replace('agree to those rates','want texts'),timing.replace('confirm','estimate'),
    timing.replace('Do you agree to those rates?',''),timing+' Plus mileage.']){
    assert.ok(!timingMatches(line,timing),line);
    assert.ok(!timingMatches(timing,line),line);
  }
});

test('a free quote for new installations remains distinct from free work and other questions',()=>{
  const free='We offer a free quote for new installations.';
  assert.ok(freeQuoteMatches(free+' May I have your name?'));
  assert.ok(freeQuoteMatches('New installations include a free quote. What is your full name?'));
  assert.ok(freeQuoteMatches(free,true));
  assert.ok(!freeQuoteMatches(free));
  assert.ok(!freeQuoteMatches(free+' May I have your name?',true));
  for(const copy of ['We offer free installations.',free.replace('installations','repairs'),
    free.replace('free','paid'),free.replace('offer','do not offer'),free+' Plus a service fee.']){
    assert.ok(!freeQuoteMatches(copy,true));
    assert.ok(!freeQuoteMatches(copy+' May I have your name?'));
  }
  assert.ok(!freeQuoteMatches(free+' Can I text you?'));
});
