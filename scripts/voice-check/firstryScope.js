'use strict';
// Only for the isolated Firstry plans. The saved assistant is a pinned
// identity check. Override its old service list on the transient call.
const {norm}=require('./copyPolicy');

// Use only explicit business exclusions. The signup supplies none.
function servicePolicy(exclusions){
  const phrases=exclusions.map(norm).filter(Boolean);
  return {
    excluded:text=>phrases.some(s=>(' '+text+' ').includes(' '+s+' ')),
    instructions:[
      'Service examples include panel upgrades, breaker issues, lighting installation, EV charger installation and emergency electrical service.',
      'Take requests for related electrical work, including ceiling fan repair, service and installation. Never promise service, acceptance, availability or a callback. If asked about availability, say “The team would need to confirm that. I can take your request.”',
      'The business has specified '+(phrases.length?'these service exclusions — '+phrases.join(', '):'no service exclusions')+'. Never invent an exclusion. Keep the town limits.',
    ].join(' ')
  };
}
const policy=servicePolicy([]);

// Recognize caller evidence, not a catalog of work the business agrees to do.
// Keep the specific fixture for an independent check against the spoken recap.
const subjects=[
  /\bceiling fans?\b/, /\bexhaust fans?\b/, /\bventilation fans?\b/,
  /\bwall fans?\b/, /\battic fans?\b/, /\bbathroom fans?\b/, /\bfans?\b/, /\b(?:circuit )?breakers?\b/,
  /\blight(?:ing|s)?\b/, /\bchargers?\b/, /\bpanels?\b/,
  /\b(?:outlets?|receptacles?)\b/, /\bswitch(?:es)?\b/, /\bfixtures?\b/,
  /\bdoorbells?\b/, /\bthermostats?\b/, /\bgfci\b/, /\bgenerators?\b/,
  /\b(?:dedicated )?circuits?\b/, /\brewir(?:e|ed|ing)\b/, /\bdisconnects?\b/,
  /\bsurge protect(?:ion|ors?)\b/, /\bfuse (?:box|panel)\b/, /\bpot lights?\b/
];
const repair=/\b(repair\w*|fix(?:ed|ing)?|broken|stopped working|not working|isnt working|wont (?:work|turn on)|doesnt work|tripping|flicker\w*|no power|dead)\b/;
const service=/\b(check|inspect\w*|diagnos\w*|service visit|troubleshoot\w*)\b/;
const install=/\b(install\w*|upgrade\w*|new|add|wire|wired|wiring|hardwir\w*|rewir\w*|hook up|put in)\b/;
function intent(text){
  if(service.test(text))return 'service';
  if(repair.test(text))return 'repair';
  if(install.test(text))return 'install';
  if(/\b(servic(?:e|ing|ed)|breaker (?:issues?|problems?))\b/.test(text))return 'service';
}
function subject(text){
  const fixture=subjects.find(re=>re.test(text));
  if(fixture)return fixture;
  // Other specific equipment can be supplied with an electrical request.
  // Only normalized words enter the matcher. Generic “I need wiring” and
  // “electrical work” must still prompt for the actual job.
  const target=text.match(/\b(?:wir(?:e|ing)(?: up| for)?|electric(?:al)?|hardwir(?:e|ing)) (?:my |the |a |an |new )?([a-z]+)\b/)?.[1];
  if(target&&!/^(work|job|repairs?|services?|installation|install|help|issues?|problems?|wiring|something|it|in|at|for|up|a|an|the|my|please|done|and|to|on)$/.test(target)){
    return new RegExp('\\b'+target+'\\b');
  }
}
function identify(text,question,previous){
  const fixture=subject(text)||previous?.fixture;
  // Never choose an intent from a list of options in the agent's question.
  const kind=intent(text)||previous?.kind||
    (/^what (?:specifically )?needs (?:wiring|to be installed)$/.test(question)?'install':undefined);
  return {fixture,kind};
}
function matches(job,recap){
  const detail=recap.split(' at ')[0];
  const kind=intent(detail);
  return job.fixture.test(detail)&&(!kind||kind===job.kind);
}
module.exports={policy,servicePolicy,identify,matches,subject};
