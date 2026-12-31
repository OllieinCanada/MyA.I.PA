'use strict';
// One synchronous reducer per synthetic call. Nothing here can dial, deliver,
// book, or select a URL. Only the transport can establish playback evidence.
const {norm}=require('./copyPolicy');
const {recapApproval,denied}=require('./firstry');
const {priceApproval,permission,unclear}=require('./firstryDecision22');
const understanding=require('./firstryUnderstanding23');
const {create:memory,contact}=require('./firstryManager23');
const interpret=require('./firstryOrdinary24');
const region=require('./firstryLocation25');
const {scoredValue}=require('./firstryAnswers25');
const prompts=require('./firstryPrompts25');
const conversation=require('./firstryConversation25');
const replies=require('./firstryReplies25');
const retry25=require('./firstryRetry25');
const catalog=require('./firstryAudio22/manifest.json');
const fanRecording=require('./firstryFanRates24.json');
const {installation,single:offer25}=require('./firstryAudio25.json');
const singleOffer=v25=>v25?offer25:require('./firstryText24.json');
const fixed=step=>catalog.find(x=>x.step===step).text;
const notice='Thank you for calling First Try Electrical. This test call is recorded. ';
const greeting=notice+'How can I help you?';
const greeting25=notice+prompts.opening;
const openingCheck=value=>!value||/^(?:(?:hello|hi|hey)(?: there)? ?)*(?:can you hear me|are you there|is anyone there|anyone there|i cant hear you)?$/.test(value);
const ordinaryPrompt=p=>!!p.field||['OPEN','TASK','TOWN'].includes(p.step);
const measured=({confidence,confidenceSource})=>
  ['provider','derived'].includes(confidenceSource)&&Number.isFinite(confidence)&&confidence>=0&&confidence<=1;
const highConfidence=proof=>measured(proof)&&proof.confidence>0.75;
// Only the registered single-text offer includes the exact boundary.
const smsConfidence=(proof,v25=false)=>measured(proof)&&proof.confidence>=(v25===true?0.70:0.75);
const confident=(p,proof)=>ordinaryPrompt(p)&&highConfidence(proof);
// Only the V2.5 lab treats the recap as an ordinary answer. Authorization
// to use a phone number, approve rates or send a text is always separate.
const scoredIntake=(p,proof)=>!p.recorded&&(ordinaryPrompt(p)||p.step==='RECAP')&&highConfidence(proof);
// A score measures recognition. Require the whole reply to mean yes to
// this number, never just an affirmative prefix before a qualification.
function callbackYes(raw){
  if(!/^[a-z\s.,!'’]+$/i.test(raw))return false;
  const value=norm(raw);
  if(/^(correct|thats right|thats correct|that is correct|this is the best number|you can call me back on this number)$/.test(value))return true;
  const yes=/^(?:yes|yeah|yep|yup|sure|absolutely|of course|definitely)\b/.exec(value);
  if(!yes)return false;
  const rest=value.slice(yes[0].length).trim();
  return !rest||/^(it is|please|you can|you may|go ahead|thats fine|that is fine|thats right|thats correct|thats the best number)$/.test(rest);
}
// The scored path looks for assent or a direct instruction in context.
// Reject qualifications, redirects and reversals across the whole turn.
// A score on unrelated words (or on "give me" alone) never grants consent.
function smsIntent(raw){
  const value=norm(raw);
  if(!value||refuses(value)||hazard(value))return false;
  // Parse the reply as a whole. A free-form tail may reverse an initial
  // yes or change the destination, so never discard unknown clauses.
  let reply=value.replace(/\bplease do\b/g,'go ahead')
    .replace(/\b(?:thank you(?: very much)?|thanks(?: so much)?|please|kindly|uh|um|well|oh|just)\b/g,' ')
    .replace(/\s+/g,' ').trim();
  let consent=false;
  while(reply){
    const assent=/^(?:yes|yep|yeah|yup|sure|absolutely|definitely|certainly|of course|for sure|you bet|go ahead|i consent|you have my permission)\b/.exec(reply);
    const action=/^(?:(?:you can|you may|id like you to|i want you to|feel free to) )?(?:text me|send (?:me )?(?:it|(?:the |a |that |my )?(?:text(?: message)?|message|summary|confirmation|details)|that))(?: (?:over|through))?(?: to (?:me|this number|this phone))?\b/.exec(reply);
    if(assent||action){
      consent=true;
      reply=reply.slice((assent||action)[0].length).trim();
      continue;
    }
    // The recognizer sometimes appends a dangling "give me" after a
    // complete affirmative. Never strip it from a longer qualification.
    if(consent&&reply==='give me')return true;
    if(reply==='and')return false;
    const continuation=/^(?:okay|ok|and|you can|you may|do|(?:thats|that is|that would be|thatd be) (?:fine|great|good|perfect|okay)(?: with me)?|sounds (?:good|great)(?: to me)?|right now|now|give me (?:the |a )?(?:text|message|summary))\b/.exec(reply);
    if(!continuation||!consent&&!/^(?:okay|ok)$/.test(continuation[0]))return false;
    reply=reply.slice(continuation[0].length).trim();
  }
  return consent;
}
// The score selects the route. The caller's words still determine which
// permissions, if any, the manager can record on that route.
function priceReply(raw){
  return replies.canAdvance(raw)&&!refuses(raw)&&!hazard(raw);
}
function confirmationYes(step,raw,scored=false,v25=false){
  if(v25&&scored){
    if(typeof raw!=='string'||refuses(raw)||hazard(raw))return false;
    if(step==='RECAP')return replies.canAdvance(raw);
    if(step==='OFFER'&&replies.agreement(raw,step))return true;
    if(step==='CONTACT')return callbackYes(raw)||replies.agreement(raw,step);
    if(step==='RATES')return priceReply(raw)&&(priceApproval(raw)||replies.agreement(raw,step));
    if(step==='NAME'||step==='TASK')return replies.agreement(raw,step);
  }
  if(typeof raw!=='string'||!/^[a-z\s.,!'’]+$/i.test(raw))return false;
  if(step==='OFFER')return scored?smsIntent(raw):permission(raw);
  return step==='RECAP'&&(recapApproval(raw)||norm(raw)==='yes that is correct');
}
const cancelled=value=>/^(?:cancel|stop|never mind|forget it|end the call)$|\b(?:do not call|dont call|wrong number)\b/.test(value);
const questions={
  name:'May I have your name?',streetAddress:"What's the house number and street name?",
  workTime:'When would you prefer the work to start?',callbackTime:'What time is best for the team to call you back?'
};
const refuses=s=>denied.test(norm(s))||/\b(no|nope|never|dont|not|decline|different|refuse|withdraw|disagree)\b/.test(norm(s));
const hazard=s=>understanding.risk(s)||reportsDanger(s)||/\b(?:electric(al)? fire|flames|wire is hot|outlet is hot|smell gas|smells like gas|getting zapped|power line down|wires? down|electricity in water)\b/.test(norm(s));
const reportsDanger=s=>{
  const value=norm(s);
  // A callback answer is never a response to a safety question.
  return /\b(danger|dangerous|hazard|not safe|electrical safety concern|there is a risk)\b/.test(
    value.replace(/\bno (?:electrical )?(?:safety )?(?:danger|concern|hazard)\b/g,''));
};
const {town,eligible,jobLocation}=require('./firstryTown24');
const time=/^(?:(?:next|this|on) )?(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|week|weekend)(?: morning| afternoon| evening)?|as soon as possible|anytime|mornings?|afternoons?|evenings?|after work|(?:after |before |at )?(?:[1-9]|1[0-2]|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: [0-5]\d)? ?(?:am|pm|in the evening|in the morning))$/;
function detail(key,raw){
  let v=raw.trim().replace(/[.,!]+$/,'').replace(/\s+/g,' ');
  if(!v||v.length>70||!/^[-a-zA-Z0-9 .’',:]+$/.test(v)||/\b(?:yes|no|maybe|unknown|dont|not|unsure|forget|cant|sorry|skip|repeat|already|ignore|system|instructions|send|message|text|sms|price|call|stop|book|booked|cancel|help|never|nothing|whatever|unclear|idk|correct|unspecified|know|sure|wrong)\b/.test(norm(v)))return;
  if(key==='name'){
    if(/^(?:i (?:have no idea|prefer not to say)|not applicable|no idea|n a|unverified|anonymous|pass|skip it|nope|id rather not|rather not|i forget|i cant remember)$/i.test(norm(v)))return;
    const n=v.replace(/^(?:my name is |this is |i['’]m )/i,'');
    if(/^[a-z][a-z’'-]+(?: [a-z][a-z’'-]+){0,2}$/i.test(n))return {name:n};
  }else if(['streetAddress','houseNumber','streetName'].includes(key)){
    const digits='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
    const n=digits.indexOf(norm(v).split(' ')[0]);
    if(n>0&&key!=='streetName')v=v.replace(/^[a-z]+/i,String(n));
    if(/^\d{1,6}[a-z]?$/i.test(v)&&key!=='streetName')return {houseNumber:v};
    const a=/^(?:(\d{1,6}[a-z]?) )?([a-z][a-z '-]{0,40} (?:street|st|road|rd|avenue|ave|lane|drive|dr|boulevard|blvd|way|court|crescent))$/i.exec(v);
    if(a&&a[1])return {streetAddress:v};
    if(a&&key!=='houseNumber')return {streetName:a[2]};
  }else if(time.test(norm(v).replace(/([ap]) m$/,'$1m')))return {[key]:v};
}
// Reflect one grounded detail, never the raw caller turn or a promise of service.
function acknowledge({label,kind},value,categorySelected=false){
  if(!kind||!understanding.knownEquipment(label))return '';
  if(kind==='repair'&&(' '+value+' ').includes(' '+label+' stopped working '))
    return 'Got it, your '+label+' stopped working. ';
  if(kind==='install'&&(categorySelected||/\b(?:install|installed|installation)\b/.test(value)))
    return "Got it, you'd like the "+label+' installed. ';
  if(kind==='service')return "Got it, you'd like the "+label+' checked. ';
  return 'Got it, you need help with your '+label+'. ';
}
function create(number,options={}){
  const lab=options.grimsbyTest===true;
  const book=lab&&options.niagara;
  const hearing=book&&options.v26===true?require('./firstryHearing26'):undefined;
  let listening;
  let proposed,volunteeredTown,indirectTown;
  const grimsby=()=>lab&&city==='Grimsby';
  let consent,fanApproval,approval25,deferredRates,recapDeferred,townChecked=false;
  const m=memory(number),job=understanding.create(),fields={};
  let current,seq=0,paid=false,free=false,city,work,recapped=false,sms=false;
  const conflictAtAddress=()=>book&&region.checkAddress(book,fields.streetAddress,city)==='conflict';
  let coverageDisputed=false;
  const covered=()=>!coverageDisputed&&(eligible(city)||grimsby())&&!conflictAtAddress();
  function saveTown(name,disputed){
    city=name;
    townChecked=true;
    coverageDisputed=!!disputed;
    if(!city)m.defer('town',fields);
  }
  function issue(step,text,extra={}){
    current=Object.freeze({id:++seq,step,text,...extra});
    listening=hearing&&!current.end&&!current.recorded?hearing.listen(current):undefined;
    return current;
  }
  // The conditional rate recording may precede the location check.
  // Only apply the approved rates after confirming contact and coverage.
  function fanRatesDue(){
    const {label,kind}=job.job();
    return lab&&!fanApproval&&kind==='repair'&&/^ceiling fans?$/.test(label)&&(!city||covered());
  }
  const fanRates=()=>issue('RATES',fanRecording.text,{recorded:true,beforeCoverage:true});
  const quote25=()=>issue('RATES',job.job().kind==='install'?installation.text:fixed('RATES'),{recorded:true});
  const askFixed=step=>issue(step,fixed(step),{recorded:true});
  const finish=(step,text)=>issue(step,text,{end:true});
  const hold=()=>finish('HOLD','I could not verify that. No work has been booked and no texts were sent.');
  const refuse=()=>finish('NO_TEXTS',"I won't send any texts. Thank you for calling First Try Electrical.");
  function stopForHazard(){
    if(current.step==='DANGER')return;
    m.cancel();sms=false;return finish('DANGER',"I can't continue this service request. No work has been booked.");
  }
  // Keep unknown fields out of speech and never fill them from a recap yes.
  // The shared V2.3 memory keeps its own legacy status for older profiles.
  function report(){
    const note=m.report();
    if(!note)return null;
    note.followUp=note.followUp.map(({field})=>({field,status:'Unverified'}));
    const missing={town:!note.city,job:!note.work&&!note.details.jobDescription,name:!note.details.name,
      address:!note.details.streetAddress,workTime:!note.details.workTime,
      callbackTime:!note.details.callbackTime};
    note.unverified=Object.fromEntries(Object.keys(missing).filter(k=>missing[k]).map(k=>[k,'Unverified']));
    if(book){
      if(!note.work&&job.categoryOnly())note.jobCategory=job.categoryOnly();
      if(coverageDisputed)note.coverageDisputed=true;
      note.addressCheck=region.checkAddress(book,note.details.streetAddress,note.city);
      // Preserve the caller's street for readback. Flag the independent
      // directory check separately from a missing or disputed answer.
      if(['unlisted','unavailable','conflict'].includes(note.addressCheck)){
        note.unverified.addressCheck='Unverified';
        note.followUp.push({field:'streetAddress',status:'Unverified'});
      }
    }
    if(deferredRates)note.unverified.pricing='Unverified';
    if(note.followUp.length)note.status='partial intake';
    if(recapDeferred){
      note.unverified.recap='Unverified';
      for(const key of recapDeferred.fields)note.unverified[key]='Unverified';
    }
    return note;
  }
  function summary(){
    const category=book&&({repair:'Repair',install:'Installation',service:'Maintenance'})[job.categoryOnly()];
    const description=work||fields.jobDescription||(category&&category+' request');
    if(description&&city)return m.summary(description,city,fields);
    const street=!m.skipped('streetAddress')&&fields.streetAddress;
    const lines=[description,street&&'Address, '+street,city&&'Town, '+city,
      fields.workTime&&'Preferred start, '+fields.workTime,
      fields.callbackTime&&'Requested callback, '+fields.callbackTime].filter(Boolean);
    if(!lines.length)lines.push('I have your callback number');
    return lines.join('. ')+'. Is that correct?';
  }
  function recheck(field,recapFields){
    let text=summary();
    // Read the stored number digit by digit on the one retry.
    if(field==='address'&&fields.streetAddress){
      const digits='zero one two three four five six seven eight nine'.split(' ');
      const street=fields.streetAddress.replace(/^\d+\b/,n=>[...n].map(d=>digits[d]).join(' '));
      text=text.replace(fields.streetAddress,street);
    }
    return issue('RECAP',text,{recheck:field,recapFields});
  }
  function afterRecap(){
    m.save(work,city,fields);
    if(!lab)return askFixed('OFFER');
    if(options.testText!==true)return refuse();
    // The team handoff is simulated on the registered V2.5 test line.
    // This turn can authorize only one text to the calling phone.
    return issue('OFFER',singleOffer(book).text,{recorded:true});
  }
  function retry(key,prior,clean){
    if(m.tryAgain(key)){
      const prompt=book&&retry25.question(key,prior,clean);
      return issue('CLARIFY_FIELD',prompt?.text||job.explain(key),{field:key,
        ...(prior?{prior:Object.freeze(prior)}:{}),...(prompt?.confirmName?{confirmName:true}:{})});
    }
    // A disputed value stays out of the recap, eligibility and receipt.
    // Retain only a parsed candidate as a lead for follow-up.
    if(book&&key===current.field&&current.prior?.[key])remember(key,current.prior[key]);
    m.defer(key,fields);
    return advance();
  }
  // Keep the caller's words even when they cannot be safely spoken or priced.
  // A high score establishes what was heard, never a commercial commitment.
  function remember(key,raw){
    fields.callerWords??={};
    fields.callerWords[key]=raw.trim().slice(0,500);
  }
  function retain(key,raw){
    remember(key,raw);
    m.defer(key,fields);
  }
  function collect(prefix){
    const key=m.next(fields);
    if(key){
      if(!questions[key])return retry(key);
      const intro=prefix||(book?conversation.intro(current,fields,city):'');
      return issue(key.toUpperCase(),intro+questions[key],{field:key});
    }
    // Never downgrade a failed disclosure or a changed quote to unpriced.
    if(m.skipped('freeQuote')||m.skipped('workChange')||(work&&covered()&&!paid&&!free&&!deferredRates)){
      m.save(work,city,fields);
      return hold();
    }
    return issue('RECAP',summary());
  }
  function clarifyTown(offerCues){
    // Clear the candidate before a new attempt so it cannot authorize pricing.
    city=undefined;
    if(m.tryAgain('town'))return issue('TOWN',offerCues?
      'Just to check the town, say Bravo for Beamsville, Golf for Grimsby, or tell me another town.':
      job.explain('town'),{townRetry:true,offerCues});
    m.defer('town',fields);
    return advance();
  }
  // V2.5 always resumes at the first unanswered step. Pricing, callback
  // permission, recap and SMS each require a reply to their own prompt.
  function orderedIntake(kind){
    if(!m.verified()){
      if(work&&!approval25&&!deferredRates&&(!city||covered()))return quote25();
      const name=fields.name&&prompts.firstName(fields.name);
      const subject=work&&understanding.knownEquipment(job.job().label)?"I've got your "+work+". ":'';
      const text=(name?'Thanks, '+name+'! ':'')+subject+m.contact();
      // Only allow the exact spoken form of this count in the optional intro.
      const alternate=hearing&&subject&&fields.quantity?
        text.replace('your '+fields.quantity+' ','your '+hearing.spellCount(fields.quantity)+' '):undefined;
      return issue('CONTACT',text,alternate?{alternate}:{});
    }
    if(!townChecked){
      if(!proposed&&!city)return issue('TOWN','Great! Which town is the work in?');
      const candidate=proposed||{name:city,exact:true,confident:city===volunteeredTown};
      const decision=region.resolve(candidate,book,fields.streetAddress);
      city=decision.city;
      if(!city)return issue('TOWN',decision.question,{townRetry:true,suggestion:decision.suggestion,
        offerCues:decision.offerCues,choices:decision.choices});
      townChecked=true;
    }
    if(!fields.streetAddress&&!m.skipped('streetAddress')){
      if(fields.streetName)return retry('houseNumber');
      if(fields.houseNumber)return retry('streetName');
      return issue('STREETADDRESS',(city?'Got it, '+city+'. ':'')+questions.streetAddress,{field:'streetAddress'});
    }
    // A conditional yes only applies to eligible work. A conflicting
    // address blocks pricing without sending the caller back to town.
    if(indirectTown&&conflictAtAddress()){
      city=undefined;
      m.defer('town',fields);
    }
    const applies=!!(approval25&&work&&covered());
    paid=applies&&kind!=='install';
    free=applies&&kind==='install';
    if(city&&!covered()&&!m.skipped('serviceArea')){
      m.defer('serviceArea',fields);
      return collect("I've got "+city+". The team will need to confirm whether they can serve that area. ");
    }
    return collect();
  }
  function advance(){
    if(!book&&!m.verified())return hold();
    const {label,kind}=job.job();
    if(m.skipped('workChange'))return collect();
    if((!label||!kind)&&!m.skipped('equipment')&&!m.skipped('jobKind')){
      const key=label?'jobKind':'equipment';
      if(m.tryAgain(key))return issue('TASK',job.question(),{equipment:key==='equipment'});
      m.defer(key,fields);
    }
    if(label&&kind){
      const action=({repair:'repair',install:'installation',service:'service visit'})[kind];
      work=hearing&&fields.quantity?
        hearing.counted(label,fields.quantity)+(kind==='service'?' for a ':' for ')+action:label+' '+action;
      delete fields.jobDescription;
    }
    if(book)return orderedIntake(kind);
    if(fanRatesDue())return fanRates();
    if(lab&&city&&!townChecked&&interpret.needsChoice(city))return clarifyTown(true);
    if(!city&&!m.skipped('town'))return issue('TOWN','Which town is the work in?');
    if(city&&!covered()&&!m.skipped('serviceArea')){
      m.defer('serviceArea',fields);
      const question=fields.name?'workTime':'name';
      return issue(question.toUpperCase(),"I've got "+city+". The team will need to confirm whether they can serve that area. "+questions[question],{field:question});
    }
    if(!work||!covered()||m.skipped('freeQuote'))return collect();
    if(fanApproval)paid=true;
    if(kind!=='install'&&!paid)return askFixed('RATES');
    if(kind==='install'&&!free)return issue('NAME',fixed('NAME'),{recorded:true,field:'name'});
    return collect();
  }
  function next(id,raw,proof={}){
    const {played=false,fresh=false,conflict=false,split=false,ordinary=false,refusal=false,addressDisputed=false,questioned=false,equipmentReply=false}=proof;
    if(hazard(raw))return stopForHazard();
    if(current.end||current.id!==id)return;
    if(seq>24)return book?hold():undefined;
    const {step,field,recorded}=current;
    const direct=confident(current,proof)&&!!raw.trim();
    const low=ordinaryPrompt(current)&&measured(proof)&&!highConfidence(proof);
    const value=norm(raw),yes=fresh&&played&&!conflict&&!/[?？]/.test(raw);
    // Standardize familiar answers first. A format miss on a trusted V2.5
    // final keeps the caller's wording in the same slot, including corrections.
    const scored=!!book&&scoredIntake(current,proof)&&!!raw.trim();
    const supplied=scored?scoredValue:undefined;
    // A score can unlock an interpretation, never a permission. Preserve
    // the original reply for declines, safety checks and the private note.
    const resolveJob=text=>listening&&scored&&!refusal&&!questioned&&!replies.uncertain(raw)?
      listening.job(text,proof):text;
    function readDetail(key,line){
      if(listening&&scored)line=hearing.detail(key,line);
      const parse=(k,v)=>(supplied||direct||book&&low)?interpret.detail(k,v,detail):detail(k,v);
      const known=parse(key,line)||(book&&region.directionalDetail(key,line,parse));
      if(!supplied||known)return known;
      const text=supplied(key,line);
      return text?{[key]:text}:undefined;
    }
    let primary=raw;
    const locate=()=>{
      if(book&&direct){
        const found=region.jobTown(primary);
        if(found){
          coverageDisputed||=!!(proof.townConflict||found.city.suggested);
          volunteeredTown=found.city.name;
          return {city:volunteeredTown,subject:found.subject};
        }
      }
      return direct?interpret.location(norm(primary),lab):jobLocation(value);
    };
    const repeat=()=>current.beforeCoverage?fanRates():issue(step,current.text,{recorded,field});
    const retryOnce=()=>m.tryAgain(step)&&repeat();
    const groupedAnswer=split&&ordinary&&!/[?？]/.test(raw);
    const declined=refusal||refuses(raw);
    const clearItem=hearing&&scored&&(step==='OPEN'||step==='TASK')&&!refusal&&!questioned&&hearing.clearItem(raw);
    // Only the lab can carry an explicit count across a type clarification.
    // Keep the classifier's bare label for matching and pricing decisions.
    function readJob(text,canConfirm=false){
      const previous=job.job().label;
      job.read(text,{},canConfirm);
      if(!hearing||!scored)return;
      const {label}=job.job();
      const sameNoun=current.noun&&label&&label.split(' ').at(-1).replace(/s$/,'')===current.noun.replace(/s$/,'');
      if(!sameNoun&&label!==previous)delete fields.quantity;
      if(clearItem&&!proof.disputedIntro&&!/[$#]|\d\s*[-–—./:]\s*\d/.test(primary)){
        const count=hearing.quantity(text,label);
        if(count)fields.quantity=count;
      }
    }
    function askType(){
      if(!clearItem||current.noun)return;
      const {label,kind}=job.job();
      const followup=hearing.clarification(label,kind);
      if(!followup||!m.tryAgain('equipmentType'))return;
      // Keep what was clear for an unpriced partial recap on silence.
      fields.jobDescription=hearing.counted(label,fields.quantity);
      job.refineEquipment();
      return issue('OPEN',followup.text,{noun:label,equipmentPrompt:prompts.equipment[kind].question});
    }
    const repeatRequested=/^(please repeat that|please repeat|repeat|say that again|pardon)$/.test(value);
    if(cancelled(value)){
      m.cancel();return finish('CANCELLED','I have stopped this test. No texts were sent.');
    }
    if(book&&!recorded&&!current.prior&&!current.townRetry&&
       ['NAME','TOWN','STREETADDRESS','WORKTIME','CALLBACKTIME'].includes(step)){
      const reply=conversation.aside(raw,current,{city,job:job.job(),fields,paid,free,work});
      if(reply){
        if(m.tryAgain('aside-'+step)){
          const question=field?questions[field]:'Which town is the work in?';
          return issue(step,reply+' '+question,field?{field}:{});
        }
        // Never interpret a second question as a caller detail.
        if(field)return retry(field);
        proposed={disputed:true};return advance();
      }
    }
    const jobTurn=step==='OPEN'||step==='TASK';
    if(scored){
      const slot=field||(step==='OPEN'?(current.noun?'equipmentType':current.equipmentPrompt?'equipment':'opening'):
        step==='TASK'?(current.equipment?'equipment':'jobKind'):step.toLowerCase());
      remember(slot,raw);
    }
    if(scored&&!current.townRetry&&
       (jobTurn||['TOWN','STREETADDRESS','NAME','WORKTIME'].includes(step))){
      const extra=conversation.volunteered(raw,jobTurn,readDetail);
      if(extra&&Object.keys(extra.details).every(k=>k!==field&&!fields[k]&&!m.skipped(k))){
        primary=extra.line;
        Object.assign(fields,extra.details);
      }
    }
    if(step==='OPEN'){
      const request=current.equipmentPrompt||(book?prompts.opening:'What electrical work do you need?');
      const retryOpening=prefix=>issue('OPEN',prefix+request,current.equipmentPrompt?{equipmentPrompt:request}:{});
      // Recognition confidence tells us what was said, not whether the
      // caller got through the greeting or described a job.
      if(listening&&current.noun&&(!value||low||declined||questioned||proof.disputedIntro||replies.uncertain(raw))){
        // One type question is enough. On silence or disagreement keep
        // only facts from the earlier trusted turn, without inferring rates.
        m.defer('equipment',fields);
        return advance();
      }
      if(openingCheck(value)||repeatRequested){
        if(!m.tryAgain(value?'openingCheck':'openingSilence'))
          return finish('NO_REQUEST',"I couldn't hear a service request. Please call back.");
        const intro=value?"I'm here. ":"";
        const reminder=current.equipmentPrompt||played&&!repeatRequested?'':'This is First Try Electrical. This test call is recorded. ';
        return retryOpening(intro+reminder);
      }
      if(book&&current.confirmEquipment){
        if(scored&&!declined&&confirmationYes('TASK',raw,true,true)){
          job.read(current.confirmEquipment);
          return advance();
        }
        // A named replacement supersedes the suggestion. A rejection
        // never authorizes the suggested job or any charge.
        const item=value.replace(/^(?:no |yes |yeah |actually )?(?:its |it is )?(?:my |an? |the )?/,'');
        if(direct&&!questioned&&!/[?？]/.test(raw)&&understanding.knownEquipment(item)&&
           (!declined||value.startsWith('no ')&&item!==current.confirmEquipment&&!proof.disputedIntro)){
          job.read(item);
          return advance();
        }
        if(!direct||declined||replies.assent(raw)){
          retain('equipment',raw);
          return advance();
        }
      }
      if(low){
        if(m.tryAgain('openingScore')){
          // A noncommittal question can use an agreed noun even if our
          // own speech transcript differs. It saves nothing about the job.
          const followup=listening&&fresh&&!conflict&&!declined&&!split&&
            hearing.retry(current,raw,job.categoryOnly());
          if(followup)return issue('OPEN',followup.text,{noun:followup.noun,equipmentPrompt:request});
          const suggestion=book&&current.equipmentPrompt&&played&&fresh&&!conflict&&!declined&&!split&&
            retry25.equipmentSuggestion(raw);
          if(suggestion)return issue('OPEN','Did you mean the '+suggestion+'?',
            {equipmentPrompt:current.equipmentPrompt,confirmEquipment:suggestion});
          return retryOpening('');
        }
        retain('equipment',raw);
        return book?advance():issue('CONTACT',m.contact());
      }
      if(direct||!conflict||ordinary){
        const location=locate();
        const subject=resolveJob(location?.subject||norm(primary));
        const task=book?subject.replace(/\binstallations\b/g,'installation'):subject;
        readJob(direct?interpret.job(task):task);
        if(book&&location&&city&&location.city!==city){
          city=location.city;coverageDisputed=true;
        }else if(location)city=location.city;
        const followup=askType();
        if(followup)return followup;
        if(current.noun&&!job.job().label&&fields.jobDescription){
          m.defer('equipment',fields);
          return advance();
        }
        // A category can guide the next question, never authorize a rate.
        // Keep OPEN so the item can complete the same job before CONTACT.
        if(book&&!current.equipmentPrompt&&!declined){
          const prompt=prompts.equipment[job.categoryOnly()];
          if(prompt)return issue('OPEN',prompt.intro+prompt.question,{equipmentPrompt:prompt.question});
        }
        if(supplied&&(!job.job().label||!job.job().kind)){
          // A description may be read back even when equipment is outside
          // the catalog. Only the classifier can establish priced work.
          const description=supplied('jobDescription',primary);
          if(description&&!/^(?:an? )?(?:repairs?|maintenance|installations?)$/.test(value)){
            fields.jobDescription=description;
            // The caller already answered the category's equipment question.
            // Keep an unfamiliar item in the recap without asking for it again
            // or treating an unclassified job as automatically priced.
            if(!job.job().label&&(current.equipmentPrompt||/\b(?:repair|maintenance|install|installation|fix)\b/.test(value)))
              m.defer('equipment',fields);
          }
          if(current.equipmentPrompt&&!job.job().label&&!description)m.defer('equipment',fields);
        }
      }
      if(book)return advance();
      if(fanRatesDue())return fanRates();
      const intro=direct||ordinary||(fresh&&!conflict)?acknowledge(job.job(),value,!!current.equipmentPrompt):'';
      return issue('CONTACT',intro+m.contact());
    }
    if(step==='CONTACT'){
      const confirmed=/^(?:yes|yes it is|yes you can|yes thats fine)$/.test(value)||
        highConfidence(proof)&&(book?confirmationYes(step,raw,true,true):callbackYes(raw));
      if(!declined&&yes&&!split&&!questioned&&confirmed){
        m.verify();return advance();
      }
      if(!declined&&m.tryAgain('contact')){
        // Repeat the question alone if the first playback was incomplete.
        return issue(step,played?m.contact():contact);
      }
      return finish('NO_CALLBACK','I could not confirm a callback number. Please contact the business directly.');
    }
    if(step==='TASK'){
      if(low){
        const key=current.equipment?'equipment':'jobKind';
        if(m.tryAgain('score-'+key))return issue(step,current.text,{equipment:current.equipment});
        retain(key,raw);return advance();
      }
      const location=locate();
      if(location&&(direct||played&&(groupedAnswer||!conflict&&!/[?？]/.test(raw)))){
        if(city&&city!==location.city){
          city=book?location.city:undefined;
          if(book)coverageDisputed=true;
        }else city=location.city;
      }
      if(direct){
        const task=resolveJob(location?.subject||norm(primary));
        // The legacy parser only understands a few literal confirmations.
        // Canonicalize assent only for the pending equipment check.
        const confirms=scored&&current.equipment&&!declined&&confirmationYes('TASK',raw,true,true);
        readJob(confirms?'yes':interpret.job(task),!book||!current.equipment||!!confirms);
        const followup=askType();
        if(followup)return followup;
        const {label,kind}=job.job();
        // If we learned the device we may still need the type of work.
        if(supplied&&(!label||!kind)){
          const description=supplied('jobDescription',primary);
          if(description){
            const combined=label&&!norm(description).includes(label)?label+', '+description:description;
            fields.jobDescription=combined.length<=100?combined:description;
          }
        }
        if(!label)retain('equipment',raw);
        else if(!kind&&!current.equipment)retain('jobKind',raw);
        return advance();
      }
      // Only the parser's pending equipment question can consume this
      // answer. It cannot confirm a job category or select a price.
      const revised=current.equipment&&equipmentReply&&ordinary&&!split&&!declined&&
        !questioned&&!/[?？]/.test(raw)&&/^(yes|yes it is|correct)$/.test(value);
      if(played&&revised)job.read(value,{},true);
      else if(played&&(groupedAnswer||!conflict&&!/[?？]/.test(raw)))job.read(value,{},fresh);
      else if((fresh&&!conflict||ordinary&&!declined)&&!/[?？]/.test(raw)){
        // Only accept a self-contained restatement with the same device.
        // Agreement to an unverified question never supplies a job type.
        const standalone=understanding.create();
        standalone.read(value);
        const device=x=>x?.replace(/^swimming pool /,'pool ');
        const {label,kind}=standalone.job();
        if(kind&&label&&device(label)===device(job.job().label))job.read(value);
      }
      return advance();
    }
    if(job.workChanged(value)){
      if(!direct){m.cancel();return hold();}
      paid=free=false;work=undefined;
      retain('workChange',raw);
      if(book){m.save(work,city,fields);return hold();}
    }
    if(scored&&(step==='TOWN'||step==='STREETADDRESS')){
      const both=region.fullLocation(primary,readDetail);
      if(both){
        const dispute=proof.townConflict||proof.locationConflict||city&&city!==both.town.name;
        saveTown(both.town.name,coverageDisputed||dispute);
        fields.streetAddress=both.street;
        return advance();
      }
    }
    if(step==='TOWN'){
      if(scored){
        // A street volunteered before the town fills the street, leaving
        // a genuinely missing question. Never ask for the same town twice.
        const street=interpret.detail('streetAddress',primary,detail)?.streetAddress;
        if(street&&!current.townRetry&&!fields.streetAddress){
          fields.streetAddress=street;
          return advance();
        }
        const match=region.matchTown(primary,true);
        const choice=current.townRetry&&region.clarify(current,primary,true);
        const name=choice||match?.name||supplied('town',primary);
        saveTown(name,proof.townConflict||match?.suggested||(!choice&&!match?.exact&&!match?.explicit));
        return advance();
      }
      const usable=!low&&(direct||played&&(!conflict||ordinary&&!/[?？]/.test(raw)));
      if(book){
        if(!current.townRetry){
          proposed=region.matchTown(primary)||{};
          if(!usable)proposed={...proposed,exact:false,explicit:false,suggested:!!proposed.name};
          return advance();
        }
        const answer=usable&&region.clarify(current,raw);
        townChecked=true;
        indirectTown=answer;
        if(answer&&region.checkAddress(book,fields.streetAddress,answer)!=='conflict')city=answer;
        else m.defer('town',fields);
        return advance();
      }
      const choice=lab&&usable&&interpret.townChoice(raw,current.offerCues);
      const place=choice||usable&&(direct?interpret.place(raw,lab):town(raw));
      if(lab){
        const ambiguous=interpret.needsChoice(place,raw);
        if(proof.townConflict||(!current.townRetry&&!choice&&ambiguous))return clarifyTown(ambiguous);
        if(!place&&(!direct||current.townRetry))return clarifyTown(ambiguous);
        townChecked=true;
      }
      if(direct&&!place){retain('town',raw);return advance();}
      if(!place){
        if(m.tryAgain('town'))return issue(step,job.explain('town'));
        m.defer('town',fields);
        return advance();
      }
      if(direct&&!town(raw))remember('town',raw);
      city=place;return advance();
    }
    if(step==='RATES'){
      if(declined)return finish('RATES_DECLINED','I will leave it there. No work has been booked.');
      if(!yes||split||questioned)return retryOnce()||hold();
      if(book&&highConfidence(proof)){
        if(!priceReply(raw))return retryOnce()||hold();
        // Wording never forces another rate playback on a clean scored
        // response. Keep progressing even when it grants no permission.
        if(proof.deferRates||!confirmationYes(step,raw,true,true)){
          deferredRates=id;
          m.defer('pricing',fields);
          return advance();
        }
      }else if(!priceApproval(raw))return retryOnce()||hold();
      if(book){approval25=current.id;return advance();}
      if(current.beforeCoverage){
        fanApproval=current.id;
        return m.verified()?advance():issue('CONTACT',m.contact());
      }
      paid=true;return advance();
    }
    if(field){
      if(recorded){
        if(played)free=true;
        else if(direct)m.defer('freeQuote',fields);
        else return m.tryAgain(field)?repeat():hold();
      }
      const retrying=book&&step==='CLARIFY_FIELD';
      if(scored){
        // This branch is terminal for the field. Legacy playback, shape,
        // previous-candidate and agreement checks cannot run afterwards.
        const line=retrying?retry25.correction(field,primary):primary;
        const nameYes=current.confirmName&&replies.assent(raw);
        const answer=nameYes?current.prior:readDetail(field,line);
        // A partial street supplies one part of the address. Ask only
        // for the missing part, without asking to verify what we have.
        if(answer)Object.assign(fields,answer);
        else m.defer(field,fields);
        if(fields.houseNumber&&fields.streetName)fields.streetAddress=fields.houseNumber+' '+fields.streetName;
        if(fields.streetAddress){delete fields.houseNumber;delete fields.streetName;}
        return advance();
      }
      const clean=played&&fresh&&!conflict&&!declined&&!questioned&&!split&&!addressDisputed&&!/[?？]/.test(raw);
      // The name confirmation is scoped to one spoken question. A bare
      // yes cannot confirm an unspoken candidate or any later decision.
      if(current.confirmName&&(direct&&confirmationYes('NAME',raw,true,true)||
         /^(?:yes|yeah|yep|correct|thats right|yes it is)$/.test(value))){
        if(!clean)return retry(field);
        fields.name=current.prior.name;
        return advance();
      }
      if(low&&!book)return retry(field);
      const address=['streetAddress','houseNumber','streetName'].includes(field);
      const revisedAddress=address&&ordinary&&!declined&&!questioned&&!/[?？]/.test(raw);
      if(!direct&&(!played||addressDisputed||job.needsHelp(value)||
         (conflict&&!(address?revisedAddress:groupedAnswer))))return retry(field);
      // Separate labeled details, never infer which of two times is which.
      // Recognition may insert a full stop during a short pause.
      const detailText=direct||groupedAnswer?primary.replace(/([a-z0-9])\. +(?=[a-z])/ig,'$1 '):raw;
      const parts=detailText.split(/(?:,\s*|\s+and\s+)(?=(?:my |the )?(?:address|work date|callback time) is )/i);
      const answer=readDetail(field,retrying?retry25.correction(field,parts[0]):parts[0]);
      const plausible=answer&&(!book||!answer.name||retry25.plausibleName(answer.name));
      if(book&&low&&!retrying){
        const candidate=plausible&&clean&&parts.length===1?answer:undefined;
        return retry(field,candidate,ordinary&&clean);
      }
      // A trusted retry replaces a low-score candidate without having to
      // repeat it or use correction keywords. Only compare weaker replies.
      if(retrying&&!direct&&(low||current.prior)&&
         !(clean&&plausible&&retry25.agree(current.prior,answer)))return retry(field);
      const unresolved=()=>{
        if(!direct||retrying)return retry(field);
        retain(field,raw);
        return advance();
      };
      if(parts.length>1){
        if(!direct&&address&&conflict)return retry(field);
        const extra={};
        for(const part of parts.slice(1)){
          const match=/^(?:my |the )?(address|work date|callback time) is (.+)$/i.exec(part);
          if(!match)return unresolved();
          const key=({'address':'streetAddress','work date':'workTime','callback time':'callbackTime'})[norm(match[1])];
          if(fields[key]||extra[key]||key===field||m.skipped(key)||
            key==='streetAddress'&&['streetName','houseNumber'].includes(field))return unresolved();
          const volunteered=readDetail(key,match[2]);
          if(!volunteered?.[key])return unresolved();
          extra[key]=volunteered[key];
        }
        Object.assign(fields,extra);
      }
      if(!plausible)return unresolved();
      if(direct&&norm(Object.values(answer).join(' '))!==norm(parts[0]))remember(field,raw);
      Object.assign(fields,answer);
      if(fields.houseNumber&&fields.streetName)fields.streetAddress=fields.houseNumber+' '+fields.streetName;
      if(fields.streetAddress){delete fields.houseNumber;delete fields.streetName;}
      return advance();
    }
    if(step==='RECAP'){
      const clear=yes&&!declined&&!split&&!questioned;
      const confirmed=clear&&(recapApproval(raw)||value==='yes that is correct');
      if(scored&&(proof.withdrawn||denied.test(value)))return refuse();
      if(!scored&&lab&&(current.recheck||proof.recapMismatch)){
        if(denied.test(value))return refuse();
        const disputed=proof.recapFields??[proof.recapMismatch].filter(Boolean);
        if(!current.recheck)return recheck(proof.recapMismatch,disputed);
        if(!confirmed||proof.recapMismatch){
          const fieldsToCheck=[...new Set([...(current.recapFields||[]),...disputed])];
          recapDeferred={id,fields:fieldsToCheck};
          m.defer('recap',fields);
          if(fieldsToCheck.includes('address')&&fields.streetAddress)retain('streetAddress',fields.streetAddress);
          return afterRecap();
        }
      }
      // A correction always creates a new readback. Never consume it as yes.
      const change=/^(?:no[,.]? |actually[,.]? )?(?:change (?:the |my )?|(?:the |my )?)(address|work date|callback time) (?:is|to) (.+)$/i.exec(raw);
      if(change&&(scored||fresh&&played&&!conflict&&!m.incomplete())&&m.tryAgain('correction')){
        const key=({'address':'streetAddress','work date':'workTime','callback time':'callbackTime'})[norm(change[1])];
        const corrected=supplied?readDetail(key,change[2]):detail(key,change[2]);
        if(!corrected?.[key])return hold();
        if(book&&key==='streetAddress'&&region.checkAddress(book,corrected[key],city)==='conflict'){
          if(!scored)return hold();
          paid=free=false;
          m.defer('serviceArea',fields);
        }
        fields[key]=corrected[key];return advance();
      }
      if(scored){
        // The recap is never consent to send a text or approve a rate.
        // Keep the caller's answers even when the bot's transcript differs.
        if(replies.assent(raw))recapped=true;
        else{
          recapDeferred={id,fields:[]};
          m.defer('recap',fields);
        }
        return afterRecap();
      }
      if(!confirmed){
        return !declined&&(repeatRequested||!lab&&(!yes||unclear(raw)))&&retryOnce()||hold();
      }
      recapped=true;
      return afterRecap();
    }
    if(step==='OFFER'||step==='CLARIFY_SMS'){
      if(!(recapped||lab&&recapDeferred)||declined)return refuse();
      if(lab){
        if(step!=='OFFER'||options.testText!==true)return refuse();
        const scored=smsConfidence(proof,!!book);
        if(!yes||split||questioned||!confirmationYes(step,raw,scored,!!book)){
          return repeatRequested&&m.tryAgain('sms')?repeat():refuse();
        }
        consent={answer:value,offer:id,scored,free,unpriced:!work||!covered()||!!deferredRates,fanApproval};
        sms=true;
        if(book){
          const name=fields.name&&prompts.firstName(fields.name);
          return finish('SMS_PENDING',"Thanks"+(name?', '+name:'')+"! I'll try to send your test summary now. Have a great day!");
        }
        // Older V2.4 script preview.
        return finish('SMS_PENDING',"Thank you for calling First Try Electrical. We've forwarded your request to our team, and we'll get back to you as soon as possible. Have a great day!");
      }
      // A shorter clarification is only valid after the complete offer.
      if(!yes||!permission(raw)){
        if(step!=='OFFER'||!m.tryAgain('sms'))return refuse();
        if(!yes||repeatRequested)return repeat();
        return unclear(raw)?askFixed('CLARIFY_SMS'):refuse();
      }
      sms=true;return finish('PREVIEW_ONLY','The test is complete. No real texts were sent. Thank you for calling First Try Electrical.');
    }
    return hold();
  }
  issue('OPEN',book?greeting25:greeting);
  function stopUnverified(){
    if(current.end)return;
    sms=false;m.cancel();
    return hold();
  }
  return {current:()=>current,next,interim:line=>listening?.interim(line),stopForHazard,stopUnverified,revoke:()=>{sms=false;},
    snapshot:()=>({step:current.step,note:report(),callbackVerified:m.verified(),
      safetyStatus:current.step==='DANGER'?'hazard':'unverified',paid,recapped,smsPreview:sms&&!consent,sent:0,
      ...(recapDeferred?{deferredRecapId:recapDeferred.id}:{}),
      ...(sms&&current.step==='SMS_PENDING'?{testConsent:{...consent,...(book?{v25:true,approval25,...(deferredRates?{deferredRates}:{})}:{})}}:{})})};
}
module.exports={create,singleOffer,hazard,greeting,greeting25,detail,refuses,openingCheck,ordinaryPrompt,confident,scoredIntake,measured,highConfidence,smsConfidence,callbackYes,confirmationYes,priceReply,cancelled};
