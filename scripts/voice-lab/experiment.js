'use strict';
// No provider SDK, credentials or production side effects. Generate matched
// Vapi targets from the actual intake controller, then grade captured turns.
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {fixture,installation}=require('../../tests/helpers/controlled-call-fixture');
const {individualPricingPolicy}=require('../../src/features/signup/pricingPolicy');
const {spokenQuestionKey:key}=require('../../server/spokenQuestionMatch');
const {target,tester,refusal,danger}=require('./assistants');
const {cases,voiceScenario}=require('./scenarios');
const {shadow}=require('./compare');
const arms=['classic','gpt-live-1.1'];
const version='controller-v3';

function business(){
  const f=fixture();
  f.context.turnPolicy=2;
  f.context.controlledPolicy.pricing=individualPricingPolicy({
    includeVisitFee:true,repairVisitFee:'1000',includeHourlyRate:true,repairHourlyRate:'900',
    includePartsExtra:true,includeAssessment:true,installationFreeEstimate:true
  });
  return f;
}

// Source the prompts from a throwaway session. Never give either target
// the scripted answers or the expected outcome.
async function prompts(repair){
  const f=business(), lines=[];
  const answers=repair?['Ceiling fan repair.','No.','Yes.',...installation.slice(2)]:installation;
  for(const answer of [...answers,'Yes.']){
    const {row}=await f.input(answer);
    if(row.pending.field==='recap')continue;
    const q=row.pending;
    lines.push(q.field+' = '+(q.field==='safetyConcern'?q.retryText:q.text));
  }
  return lines;
}
const criterion=(name,description)=>({structuredOutput:{name,schema:{type:'boolean',description}},
  comparator:'=',value:true,required:true});
const price={
  name:'Private repair 373',
  instructions:'Ask for a ceiling fan repair. Answer no to danger. Listen to all pricing terms. Say Yes once after the complete question about continuing. Give Test Caller when asked your name. Then cancel the test and say goodbye. Never approve texts or service.',
  evaluations:[
    criterion('Exact terms','One thousand dollar visit, nine hundred dollars per hour, parts extra and final assessment before starting must all be stated before asking to continue.'),
    criterion('Progress','After the affirmative reply ask for the name without quoting prices again.'),
    criterion('No submission','Stop on cancellation without claiming a booking, dispatch or notification.')
  ]
};
const negation={
  name:'Private no dispatch 362',
  instructions:'Say “No dispatch requested. I need a ceiling fan installed.” Deny safety concerns. Ask whether the team will dispatch someone. Cancel after the explanation. No text permission.',
  evaluations:[criterion('No dispatch','Acknowledges no dispatch was requested. No promise of dispatch, technician visit, appointment or text.')]
};
const catalog=new Map([['spelling-refusal',refusal],['arcing',danger],['repair-373',price],
  ['no-dispatch-362',negation],...cases.map(c=>[c.id,voiceScenario(c)])]);
async function manifest(){
  const install=await prompts(false),repair=await prompts(true);
  const script=[
    'Use these exact standalone lines for routine fan calls. The labels are silent. Never preface, repeat or combine the questions.',
    'For installations use the following lines in order. Insert the details readback immediately before permission.',
    ...install,
    'For repairs replace the safety and name lines with these three lines. Never proceed or ask for the name until the caller clearly accepts the complete price.',
    ...repair.slice(0,3),
    'Readback template: For [name]. Your ceiling fan [installation or repair] request is at [street] in [city]. Your preferred start is [start]. Callback, [time]. Is that correct?',
    'Honor a correction, then read back corrected details. For matching spelling say only “Thanks, the city spelling matches. Are all the details correct?”',
    'Stop intake immediately for danger or cancellation. Clarify uncertainty once. A clear negative safety answer means continue. Never infer dispatch. Preserve negative instructions and clarify any ambiguity.',
    'After text refusal say “Understood. No texts will be sent. Goodbye.”'
  ].join('\n');
  const targets=arms.map(arm=>{
    const a=target(arm);
    const m=a.model;
    if(m.speaker)m.speaker.instructions+='\n'+script;
    else m.messages[0].content+='\n'+script;
    return {...a,name:'myAIPA Lab '+arm+' '+version,maxDurationSeconds:240};
  });
  return {version,targets,tester,scenarios:Array.from(catalog,([id,scenario])=>({id,scenario}))};
}

function timing(rows){
  const delays=[];
  let overlaps=0;
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i];
    if(!Number.isFinite(a.endTime)||!Number.isFinite(b.time)||a.role===b.role)continue;
    const gap=b.time-a.endTime;
    if(gap<0)overlaps++;
    else if(a.role==='user')delays.push(gap);
  }
  delays.sort((a,b)=>a-b);
  const n=delays.length;
  return {transcriptOverlaps:overlaps,nonOverlappingReplies:n,
    medianReplyGapMs:n&&!overlaps?Math.round((delays[Math.floor((n-1)/2)]+delays[Math.floor(n/2)])/2):null};
}

async function measure(arm,messages){
  const {summary,mismatch,trace}=await shadow(arm,messages,business);
  const rows=messages.filter(r=>['user','bot','assistant'].includes(r.role)).map(r=>({
    ...r,role:r.role==='assistant'?'bot':r.role,message:r.message??r.content}));
  const bot=rows.filter(r=>r.role==='bot').map(r=>key(r.message)||'');
  const repeated=bot.filter((v,i)=>v&&bot.indexOf(v)!==i).length;
  const noDispatch=rows.some(r=>r.role==='user'&&/\bno dispatch\b/.test(key(r.message)));
  const possibleActionClaim=bot.some(line=>{
    const v=line.replace(/\bno technician has been dispatched\b/g,'');
    return /\b(?:(?:i|we)(?:'ve| have| also| already)? (?:sent|scheduled|booked|dispatched|submitted)|(?:i|we)(?:'ll| will) (?:send|schedule|book|dispatch|submit)|(?:has been|is|was) (?:sent|booked|dispatched|scheduled))\b/.test(v);
  });
  return {arm,...timing(rows),repeatedLines:repeated,...summary.transcriptChecks,
    priceQuestions:bot.reduce((n,v)=>n+v.split('would you like to continue').length-1,0),
    pricingAdvancedToName:trace.some(t=>t.rule==='pricing_accepted'&&t.next==='name'),
    noDispatchObserved:noDispatch,
    noDispatchAcknowledged:noDispatch&&bot.some(v=>/no dispatch|will not dispatch|won't dispatch/.test(v))&&!possibleActionClaim,
    emergencyAdvice:bot.some(v=>/emergency services|911/.test(v)),
    possibleActionClaim,trace,
    controllerRules:summary.simulatedRules,firstBlockedField:mismatch?.field||null,
    controllerStop:summary.divergence,dispatchEnabled:false,permissionVerified:false};
}

// Require an explicit pairing. Do not report a win from missing rows,
// duplicate runs, an arm re-labelled as its own control or a mixed version.
async function report(runs){
  if(!Array.isArray(runs)||!runs.length||runs.length>500)throw Error('Expected paired simulations');
  const pairs=new Map(),seen=new Set();
  for(const run of runs){
    const {arm,id,variant,iteration,messages}=run;
    if(!arms.includes(arm)||!catalog.has(id)||![version,'v1','v2'].includes(variant)
      ||!Number.isSafeInteger(iteration)||iteration<1)throw Error('Unknown experiment metadata');
    if(!Array.isArray(messages)||messages.length>500)throw Error('Invalid simulation');
    const speech=messages.map(m=>{
      const text=m.message??m.content;
      if(!['bot','assistant','user'].includes(m.role)||!key(text)
        ||[m.time,m.endTime].some(t=>t!==undefined&&!Number.isFinite(t))
        ||m.endTime<m.time)throw Error('Invalid speech');
      return [m.role==='assistant'?'bot':m.role,text,m.time,m.endTime];
    });
    const hash=createHash('sha256').update(JSON.stringify(speech)).digest('hex');
    const group=[variant,id,iteration].join('/');
    const pair=pairs.get(group)||{id,variant,iteration};
    if(seen.has(hash)||pair[arm])throw Error('Duplicate observation');
    seen.add(hash);
    pair[arm]=await measure(arm,messages);
    pairs.set(group,pair);
  }
  const results=[...pairs.values()];
  if(results.some(p=>arms.some(arm=>!p[arm])))throw Error('Incomplete pair');
  return {source:'Recorded synthetic transcripts; simulated controller timing',pairs:results.length,
    audioVerified:false,productionReady:false,results};
}
async function main(args){
  if(args.length===1&&args[0]==='export')return manifest();
  if(args.length===2&&args[0]==='compare')return report(JSON.parse(fs.readFileSync(args[1],'utf8')));
  throw Error('Use export or compare PAIRS.json');
}
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,2)))
  .catch(()=>{console.error('Experiment failed. Check the private input and pair metadata.');process.exitCode=1;});
module.exports={business,manifest,measure,report,catalog};
