'use strict';
// Read-only, call-local check for Firstry's WebSocket lab. The function takes
// no model-supplied facts. Its only outputs are fixed codes, never speech.
const {isDeepStrictEqual} = require('node:util');
const {analyze,dateOnly} = require('./firstry');
const disputes = require('./firstryDisputes');
const consent = require('./firstryConsent');
const {norm} = require('./copyPolicy');
const name = 'check_firstry_intake';
const instruction = [
  'Immediately before any routine recap, silently call '+name+' alone and wait. Call the function with no spoken text before it. Never ask them to hold. Keep all checks, errors and internal steps private.',
  'READY means recap once using the caller’s latest answers. Use the exact town the caller gave (Fort Erie or Port Colborne), even after a clarification. For the recap use the caller’s original request, never the fee description. “Check a tripping circuit breaker” means “breaker service visit”. “I need my circuit breaker repaired” means “breaker repair”. READY never means permission to text.',
  'MISSING plus a field means ask just for that field, then check again after the caller answers. Keep all other details. Never restart. Work time and callback time are separate.',
  'For streetAddress ask “What’s the house number and street name?” For houseNumber ask only “What’s the house number?” For streetName ask only “What’s the street name?” Then wait for the answer and call the function again silently.',
  'If two names, work dates, or callback times are offered as alternatives, keep them both for this check. Never echo the options or address the caller by name. After an ambiguous name, say only “What’s the house number and street name?” if the address is missing. Let the check select the clarification.',
  'CLARIFY means one disputed detail. Ask only its exact question below, without suggesting answers. Never mention disagreement, checks or the transcript. Wait for the reply. Then silently check again before any recap. Do not restart, ask a second time, or treat a clarification as consent.',
  ...Object.entries(disputes.questions).map(([key,q])=>'CLARIFY '+key+' → “'+q+'”'),
  'On HOLD, a failed check or no result, skip the recap and texts. Respect refusals. For routine requests offer human follow-up without promising it. Never retry the same question.',
  'Danger or uncertainty about safety always overrides the check. Handle it immediately. Never check during an emergency or after a recap.'
].join(' ');
function tool(server){
  return {type:'function',async:false,server,function:{
    name,description:'Mandatory silent check before summarizing routine intake. Wait for READY before recapping.',
    parameters:{type:'object',properties:{},required:[]}
  },messages:[{type:'request-start',content:'',blocking:false}]};
}
const said = r => r.message ?? r.content;
const bot = r => r.role==='assistant'||r.role==='bot';
const terminal = /\b(is that correct|does that sound right|here s a recap|heres a recap|requested callback|texts?|sms|goodbye|have a great day|911|9 1 1)\b/;
const timing = /\b(today|tomorrow|tonight|week\w*|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|afternoon|evening|noon|midnight|any ?time|asap|soon|flexible|possible|quote first|\d{1,2}(?: \d\d)? [ap] ?m|(?:before|after|at|around) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\b/;
const location = /\b(\d{1,6}[a-z]?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen) (?:[a-z0-9]+ ){1,5}(?:street|road|avenue|drive|lane|boulevard|court|crescent|way|trail|place|parkway|st|rd|ave|dr|ln|blvd|ct|cres|pl)\b/;
const callbackCue = /\b(?:call (?:me )?back|callback|call me|reach me|contact me)\b/;
const workCue = /\b(?:start|begin|do the work|work done|come out)\b/;
const timeCues = new RegExp('('+callbackCue.source+'|'+workCue.source+')');
const noAnswer = /^(?:no|yes|maybe|yep|uh|um|hello|unknown|not sure|i dont know|i dont remember|skip|pass|none)$/;

// Supplement the strict evidence with volunteered details only to avoid
// re-asking them. This never supplies, rewrites or validates an SMS field.
function missingField(rows){
  const decision=assess(rows,new Map());
  return decision.code;
}
function assess(rows,resolved,lastInterrupt=0,requested=new Set()){
  const analysis=analyze(rows,{hybrid:true,resolved});
  const missing=presence(rows,analysis);
  if(missing==='HOLD')return {code:'HOLD'};
  const target=disputes.next(rows,analysis.conflicts,resolved);
  if(target==='HOLD')return {code:'HOLD'};
  if(target){
    // A proactive question already spoken by Vapi is the caller's one
    // attempt. Require the same exact, adjacent exchange as after a tool.
    const i=target.index,question=rows[i+1],reply=rows[i+2];
    if(question&&bot(question)&&norm(said(question))===norm(disputes.questions[target.field])){
      if(requested.has(target.field)||!reply||rows[i+3]?.role==='user'||
         !(lastInterrupt<rows[i].time&&rows[i].endTime>rows[i].time))return {code:'HOLD'};
      const prior=disputes.answer(target,[question,reply],rows[i].endTime);
      if(!prior)return {code:'HOLD'};
      requested.add(target.field);
      resolved.set(i,prior.value);
      return assess(rows,resolved,lastInterrupt,requested);
    }
    return {code:'CLARIFY '+target.field,target};
  }
  return {code:missing};
}
function presence(rows,{issues,fields,protectedConflict}){
  const flags = new Set(issues);
  if (protectedConflict||rows.some(r=>bot(r)&&terminal.test(norm(said(r)))) ||
      ['safety','safety-unresolved','hazard','unsupported','outside-area','refusal','price-declined',
       'city-change','unknown-town','wrong-price','before-safety','promise','number-readback'].some(k=>flags.has(k)))return 'HOLD';
  if(!fields.job)return 'MISSING job';
  if(!fields.town)return 'MISSING town';
  if(flags.has('pricing')||flags.has('before-scope'))return 'HOLD';

  let question='',house=false,street=false,work=false,callback=false,caller=false;
  for(const row of rows){
    const text=norm(said(row));
    if(bot(row)){question=text;continue;}
    if(!text||noAnswer.test(text)||said(row).includes('?'))continue;
    const first=text.split(callbackCue)[0].trim();
    if(/would you like to continue$/.test(question)&&dateOnly(said(row)))work=true;
    if((/\byour name\b|who.*speaking|name please/.test(question)&&/^[a-z]+(?: [a-z]+){0,3}$/.test(first)) ||
       /\bmy name is [a-z]+\b|^(?:hi )?(?:this is|im) (?!calling\b|looking\b|at\b|in\b|having\b|trying\b|not\b|a\b|the\b)[a-z]+(?: [a-z]+)?$/.test(text))caller=true;
    if(location.test(text))fields.address=true;
    if(/house number|street name|address/.test(question)){
      if(/^\d+[a-z]?$/.test(text))house=true;
      else if(/^[a-z]+(?: [a-z]+){0,4} (?:street|road|avenue|drive|lane|way|st|rd|ave|dr)$/.test(text))street=true;
    }
    // A volunteered second preference can appear in either order. Bind
    // each time to the cue that precedes it, never to both questions.
    let kind=/call (?:you )?back|callback|reach you|contact you/.test(question)?'callback':
      /\b(when|how soon|what day|what time|preferred)\b/.test(question)&&
      /\b(start|begin|work|installation|visit)\b/.test(question)?'work':null;
    for(const part of text.split(timeCues)){
      if(callbackCue.test(part))kind='callback';
      else if(workCue.test(part))kind='work';
      else if(timing.test(part)){
        if(kind==='callback')callback=true;
        if(kind==='work')work=true;
      }
    }
  }
  if(!caller)return 'MISSING name';
  if(!fields.address&&!(house&&street)){
    if(house)return 'MISSING streetName';
    if(street)return 'MISSING houseNumber';
    return 'MISSING streetAddress';
  }
  if(!work)return 'MISSING workTime';
  if(!callback)return 'MISSING callbackTime';
  // assess() still checks for disputed answers before returning READY.
  return 'READY';
}

const ensure=(ok,safe='intake-history')=>{if(!ok)throw Object.assign(Error('Invalid intake check'),{safe});};
function isCheck(t){
  if(t?.function?.name!==name||typeof t.id!=='string'||!t.id||t.id.length>200)return false;
  let args=t.function.arguments;
  if(typeof args==='string'){try{args=JSON.parse(args);}catch{return false;}}
  return isDeepStrictEqual(args,{});
}

// Intake rechecks and offline audits retain their exact history. The live
// permission exchange uses a separate record of protected decisions.
function create(){
  const checks=new Map(), requested=new Set();
  const resolved=new Map();
  let previous=[],last,latestId,pending,ready;
  function speech(rows,retryId){
    const out=[];
    let index=0;
    for(const [id,record] of checks){
      if(id===retryId)break;
      while(out.length<record.length&&index<rows.length)out.push(rows[index++]);
      const request=rows[index++],t=request?.toolCalls?.[0];
      // Vapi can interleave assistant audio with a synchronous tool result.
      // Keep this non-substantive announcement in the immutable history.
      // Never skip a user turn, another tool or a consent question.
      const voice=rows[index];
      if(record.result.startsWith('MISSING ')&&voice&&bot(voice)&&
         norm(said(voice))==='please hold for a moment while i check the intake'&&
         request?.time<=voice.time&&voice.time<=rows[index+1]?.time)out.push(rows[index++]);
      const response=rows[index++];
      // The signed operator needs to distinguish an incomplete tool pair
      // from a changed fact. Never include words or identifiers in a code.
      ensure(request?.role==='tool_calls','intake-request-missing');
      ensure(request.toolCalls?.length===1&&isCheck(t)&&t.id===id,'intake-request-mismatch');
      ensure(response?.role==='tool_call_result','intake-result-missing');
      ensure(response.toolCallId===id&&[record.result,JSON.stringify(record.result)].includes(response.result),
        'intake-result-mismatch');
    }
    out.push(...rows.slice(index));
    ensure(isDeepStrictEqual(out.slice(0,previous.length),previous),'intake-prefix-changed');
    return out;
  }
  function answer(t,history,now,lastInterrupt,lastSpeech,confirmDelayedTurn){
    ensure(isCheck(t)&&Array.isArray(history)&&history.length>0&&history.length<=150);
    const cached=checks.get(t.id);
    const rows=speech(history,t.id);
    if(rows.at(-1)?.role==='tool_calls'){
      const r=rows.pop();
      ensure(r.toolCalls?.length===1&&r.toolCalls[0].id===t.id&&isCheck(r.toolCalls[0]));
    }
    const end=rows.at(-1);
    ensure(rows.length>0&&rows.every((r,i)=>(bot(r)||r.role==='user')&&typeof said(r)==='string'&&
      (!r.content||!r.message||r.content===r.message)&&Number.isFinite(r.time)&&
      (!i||r.time>=rows[i-1].time)));
    const fresh=end.role==='user'&&end.endTime>end.time&&Number.isFinite(end.endTime)&&
      end.endTime<=now&&now-end.endTime<5000&&lastInterrupt<end.time&&
      (lastSpeech<end.endTime||(!cached&&pending&&rows.length===previous.length+2&&
        lastSpeech-end.endTime<=500&&confirmDelayedTurn?.(end,rows.at(-2).endTime)===true));
    if(cached){
      // Only an exact duplicate of the latest request may reuse a result.
      ensure(t.id===latestId&&rows.length===previous.length&&fresh);
      return cached.result;
    }
    let result='HOLD';
    if(last!=='HOLD'&&last!=='READY'&&fresh&&
       (!previous.length||rows.slice(previous.length).some(bot))){
      let valid=true;
      if(pending){
        const reply=disputes.answer(pending,rows.slice(previous.length),pending.checkedAt);
        valid=!!reply&&lastInterrupt<pending.checkedAt;
        if(valid){
          resolved.set(pending.index,reply.value);
          if(reply.overlappingPrefix)resolved.set(rows.length-2,reply.value);
        }
        pending=null;
      }
      if(valid){
        const {code,target}=assess(rows,resolved,lastInterrupt,requested);
        const field=code.split(' ')[1];
        result=field&&requested.has(field)?'HOLD':code;
        if(result!=='HOLD'&&field){
          requested.add(field);
          if(target)pending={...target,checkedAt:now};
        }
      }
    }
    ensure(checks.size<10);
    previous=structuredClone(rows);
    checks.set(t.id,{length:rows.length,result});
    last=result;
    latestId=t.id;
    return result;
  }
  function previewHistory(rows){
    ensure(last==='READY','intake-not-ready');
    return speech(rows);
  }
  // Return only a copy, and only for a history with the verified prefix.
  function resolutions(rows){
    ensure(last==='READY','intake-not-ready');
    ensure(isDeepStrictEqual(rows.slice(0,previous.length),previous),'intake-prefix-changed');
    return new Map(resolved);
  }
  function consentHistory(rows){
    ensure(last==='READY'&&checks.get(latestId)?.result==='READY','intake-not-ready');
    // Only prepare SMS evidence when requested, never during the intake.
    ready??=consent.checkpoint(previous,resolved);
    return consent.exchange(rows,{...ready,checks,isCheck});
  }
  const changedDecisions=(rows,ratesChanged)=>ready&&consent.changedDecisions(rows,ready,ratesChanged);
  return {answer,previewHistory,resolutions,consentHistory,changedDecisions};
}
module.exports={name,instruction,tool,missingField,create};
