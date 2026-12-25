'use strict';
// Ordered Firstry lab. Match whole clauses, never a bag of words or a model
// verdict. Any extra term, changed unit or condition invalidates the quote.
const {norm}=require('./copyPolicy');
const {quote}=require('./firstryRates');

function words(actual){
  if(typeof actual!=='string'||actual.length>800||/[^a-z0-9\s.,?!$’'":;]/i.test(actual))return '';
  // Normalization removes punctuation. Do not let $.50 become $50.
  if(/[.,]\d/.test(actual))return '';
  return norm(actual).replace(/\bfive hundred\b/g,'500').replace(/\bfifty\b/g,'50')
    .replace(/\blabor\b/g,'labour');
}

const visit=/^(?:the |our )?(?:minimum (?:charge for (?:a |the )?)?service visit|service visit minimum)(?: costs?| is| of)? 500(?: dollars)? /;
const labour=/^(?:the |our )?labour(?: rate)?(?: costs| is| of)? 50(?: dollars)? (?:per hour|an hour|hourly) /;
const assessment=/^(?:we|we will|well|the technician|our technician) (?:assess|assesses|evaluate|evaluates) the (?:job|work) (?:and |then )?/;
const confirmation=/^(?:(?:we|we will|well|the technician|our technician) )?confirms? the (?:final )?(?:price|cost) /;
const timing=/^before (?:starting(?: (?:the )?work)?|(?:we|they) (?:start|begin)|(?:the )?work (?:starts|begins)) /;
const agree=/^(?:do you agree to (?:these|those|the) rates|do you accept (?:these|those|the) rates)$/;
const proceed=/^(?:would you like to|do you want to|shall we|can we) (?:continue|proceed|go ahead|move forward)$/;

function matchesPrice(actual,combined=false,memory22=false){
  let rest=words(actual);
  // V2.1 assistant transcription can drop the final s on "costs".
  if(combined===true)rest=rest.replace(/\blabour cost 50 /,'labour costs 50 ');
  const [first,second]=visit.test(rest)?[visit,labour]:[labour,visit];
  if(!first.test(rest))return 'missing';
  rest=rest.replace(first,'').replace(/^and /,'');
  if(!second.test(rest))return 'missing';
  rest=rest.replace(second,'');
  if(!assessment.test(rest))return 'missing';
  rest=rest.replace(assessment,'');
  // The lab heard “confirm the final [price] before starting”. If the
  // transcript dropped that noun, repeat the complete condition and
  // require fresh agreement. Never accept an incomplete quote directly.
  if(memory22&&combined&&rest==='confirm the final before starting would you like to continue')return 'timing';
  if(!confirmation.test(rest))return 'missing';
  rest=rest.replace(confirmation,'');
  const verified=timing.test(rest);
  // Unclear timing alone is recoverable. Explicit alternatives such as
  // "after starting" are contradictory and must never take this route.
  rest=verified?rest.replace(timing,''):rest.replace(/^(?:before|starting|we start|work starts) /,'');
  if(!proceed.test(rest)&&!agree.test(rest))return 'missing';
  return verified?'complete':'timing';
}

function pricePlayback(q,last,spoken,interrupt,combined=false,memory22=false){
  let result='complete';
  function verify(text){
    const term=matchesPrice(text,combined,memory22);
    if(term==='timing')result='timing';
    return term!=='missing';
  }
  // Any uncertainty in either the completed conversation turn or the
  // independently timed playback requires another disclosure and approval.
  if(!q||!last||!spoken?.complete||![q.content,q.originalTranscript,q.metadata?.llmConsumedTranscript]
    .filter(x=>x!=null).every(verify))return 'missing';
  return spoken.complete(q,last,quote,interrupt,verify)?result:'missing';
}

function timingMatches(actual,expected){
  function disclosed(line){
    let rest=words(line);
    if(!/^(?:we|we will|well|the technician|our technician) /.test(rest)||!confirmation.test(rest))return false;
    rest=rest.replace(confirmation,'');
    return timing.test(rest)&&agree.test(rest.replace(timing,''));
  }
  return disclosed(actual)&&disclosed(expected);
}

function freeQuoteMatches(actual,standalone=false){
  const text=words(actual);
  const offer=/^(?:(?:we (?:offer|provide)|you (?:get|receive)) a free quote for new installations|new installations (?:include|come with) a free quote)(?: |$)/;
  if(!offer.test(text))return false;
  const next=text.replace(offer,'');
  return standalone===true?next==='':/^(?:(?:may|can|could) i (?:have|get)|whats|what is) your (?:full )?name$/.test(next);
}
module.exports={matchesPrice,pricePlayback,timingMatches,freeQuoteMatches};
