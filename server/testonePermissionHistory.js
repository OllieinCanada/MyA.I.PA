'use strict';
// Short-lived, process-local hashes of authenticated spoken history. No provider
// reads, generated model text, persisted transcripts or outbound side effects.
const crypto = require('node:crypto');
const sunday = require('./sundayReceptionist');
const {TARGET,MODE,QUESTIONS,isTargetCall,snapshotMode} = require('./testoneTextConsent');
const {assessConfirmationHistory} = require('./callConfirmation');
const {normalizeTextConsent} = require('./testoneTextConsent');
const {permissionParts,QUESTION_PREFIX,spokenDigits,matchesCombinedQuestion,normalizeCombinedConfirmation}=require('./combinedCallConfirmation');
const WAIT_MS = 1500, TTL_MS = 60000, QUESTION_MAX_AGE_MS = 15000, MAX_CALLS = 16;
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure = () => Object.assign(Error('Spoken permission history changed or unavailable.'), {code:'notification_permission_history_changed'});
function identity(call,combined=false) {
  return (combined || isTargetCall(call))
    && ['assistantId','phoneNumberId'].every(k=>typeof call?.[k]==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:_-]{1,179}$/.test(call[k])) && /^[a-zA-Z0-9][a-zA-Z0-9:_-]{1,179}$/.test(call.id||'')
    && /^\+[1-9]\d{7,14}$/.test(call.customer?.number||'') ? digest([call.id,call.assistantId,call.phoneNumberId,call.customer.number]) : null;
}
function stamp(value, now) {
  return Number.isSafeInteger(value) && value > 0 && now-value <= TTL_MS && value-now <= 5000;
}
// Keep any recap before the permission clause byte-bound. A delayed final
// clause may complete the question; it must never rewrite the confirmed job.
function combinedParts(text,callerNumber) {
  const parts = permissionParts(text);
  if (!parts) return null;
  const {lead, clause} = parts;
  // #407–408: Vapi may deliver only the first words at tool time.
  // This can start a wait, never grant permission. matches() still requires
  // the same timed turn, intact recap and independent completed question.
  const prefix = QUESTION_PREFIX.toLowerCase();
  if (prefix.startsWith(clause.toLowerCase())) return {full:lead+QUESTION_PREFIX+callerNumber+'?'};
  if (!clause.toLowerCase().startsWith(prefix)) return null;
  const numberPart=clause.slice(prefix.length).trim().replace(/\?$/,'').replace(/^the number you['’]re calling from,?\s+/i,'');
  const digits=spokenDigits(numberPart,{minDigits:0}),expected=callerNumber.slice(1);
  if(numberPart&&!digits||!expected.startsWith(digits)&&!(expected.length===11&&expected.startsWith('1')&&expected.slice(1).startsWith(digits)))return null;
  return {full:lead+QUESTION_PREFIX+callerNumber+'?'};
}
// Preserve a declarative recap byte-for-byte while completing only the known
// final permission clause. Never recover a generic or arbitrary partial turn.
function textQuestion(text,fragment=false){
 const value=text.trim();
 for(const question of QUESTIONS){
  const ending=fragment?question.slice(0,-' you a confirmation?'.length):question;
  if(!value.toLowerCase().endsWith(ending.toLowerCase()))continue;
  const lead=value.slice(0,-ending.length);
  if(!lead||/[.,?]\s+$/.test(lead))return lead+question;
 }
 return null;
}
// A fragment can only start a wait. A separate authenticated event must
// contain the entire question and match the original recap and caller reply.
function sundayQuestion(text,fragment=false) {
  const suffix=fragment ? sunday.PERMISSION.split(' to this number')[0] : sunday.PERMISSION;
  if (!text.endsWith(suffix)) return null;
  const lead=text.slice(0,-suffix.length);
  if (lead && (!/[.!]\s+$/.test(lead) || lead.includes('?'))) return null;
  return lead+sunday.PERMISSION;
}
function project(rows,call,combined=false) {
  if (!Array.isArray(rows) || !rows.length || rows.length>1000) return null;
  const spoken=[]; let bytes=0;
  for (const [index,row] of rows.entries()) {
    if (!row || !['bot','assistant','user','system','tool','tool_calls','tool_call_result'].includes(row.role)) return null;
    const text=row.message??row.content??'';
    if (typeof text!=='string' || text.length>20000 || row.message!=null&&row.content!=null&&row.message!==row.content) return null;
    bytes+=text.length;if(bytes>128000)return null;
    if (!['bot','assistant','user'].includes(row.role))continue;
    const role=row.role==='bot'?'assistant':row.role;
    spoken.push({index,role,hash:digest(text),time:row.time,endTime:row.endTime,
      question:role==='assistant' ? combined
        ? sunday.matchesLine(call) && (sundayQuestion(text) || sunday.splitQuestion(rows,index)) ? text
        : matchesCombinedQuestion(text,call?.customer?.number) ? combinedParts(text,call.customer.number)?.full||null : null
        : textQuestion(text) : null});
  }
  return spoken;
}
function plan(message,combined=false) {
  const rows=message?.artifact?.messages, spoken=project(rows,message?.call,combined);
  if(!spoken)return null;
  let q=spoken.length-1;while(q>=0&&spoken[q].role==='user')q--;
  const question=spoken[q],users=spoken.slice(q+1);
  if(question?.role!=='assistant'||!users.length||users.length>2)return null;
  const fragment=(rows[question.index].message??rows[question.index].content).trim();
  // Only the observed final-clause boundary, never a generic incomplete prefix.
  const split=combined && sunday.matchesLine(message.call) && sunday.splitQuestion(rows,question.index);
  const sundayFull=split ? question.question : combined && sunday.matchesLine(message.call) && sundayQuestion(fragment,true);
  const full=sundayFull || (combined
    ? !matchesCombinedQuestion(fragment,message.call.customer.number) ? combinedParts(fragment,message.call.customer.number)?.full : null
    : textQuestion(fragment,true));
  // A combined recap can itself take over 15 seconds (#404). Bound the
  // entire turn as well as the age of the last observed speech. Completion
  // still requires independent evidence ending before the caller answered.
  const stale = combined
    ? message.timestamp-question.endTime>QUESTION_MAX_AGE_MS || message.timestamp-question.time>30000
    : message.timestamp-question.time>QUESTION_MAX_AGE_MS;
  if(!full||stale||![question,...users].every(r=>Number.isFinite(r.time)&&Number.isFinite(r.endTime)&&r.time>0&&r.time<r.endTime&&r.endTime<=message.timestamp)
    || users.some(r=>r.time<question.endTime))return null;
  const patched=structuredClone(rows);const key=patched[question.index].message!=null?'message':'content';patched[question.index][key]=full;
  if(patched[question.index].message!=null&&patched[question.index].content!=null)patched[question.index].content=full;
  const normalized=patched.map(r=>({role:r.role==='bot'?'assistant':r.role,content:r.message??r.content??''}));
  if(sundayFull) {
    const candidate={...message,artifact:{...message.artifact,messages:patched}};
    if(!sunday.sundayDecision(normalized,candidate,{corroborated:split}).proof.allowed)return null;
  } else if(!assessConfirmationHistory(combined ? normalizeCombinedConfirmation(normalized,message.call.customer.number,patched)
    : normalizeTextConsent(normalized,message.call.customer.number,patched)).allowed)return null;
  return {spoken,q,question,users,full,sundayFull,split};
}
function same(a,b){return a.role===b.role&&a.hash===b.hash&&a.time===b.time&&a.endTime===b.endTime;}
function authorityKey(p){return digest(p.spoken.map(({index,question,...r},i)=>i===p.q?{role:r.role,hash:digest(p.full),time:r.time}:r));}
function completedPlan(spoken){
  if(!spoken)return null;
  let q=spoken.length-1;while(q>=0&&spoken[q].role==='user')q--;
  const question=spoken[q],users=spoken.slice(q+1),full=question?.question;
  if(!full||!users.length||users.length>2||![question,...users].every(r=>Number.isFinite(r.time)&&Number.isFinite(r.endTime)&&r.time>0&&r.time<r.endTime)
    ||users.some(r=>r.time<question.endTime))return null;
  return{spoken,q,question,users,full};
}
function matches(p, candidate) {
  if(!candidate||candidate.length!==p.spoken.length)return false;
  if(p.split)return candidate.every((row,i)=>same(row,p.spoken[i])&&(i!==p.q||row.question===p.full));
  return candidate.every((r,i)=>i===p.q
    ? r.role==='assistant'&&r.question===p.full&&r.time===p.question.time&&Number.isFinite(r.endTime)
      &&r.endTime>=p.question.endTime&&r.endTime<=p.users[0].time
    : same(r,p.spoken[i]));
}
function configureAssistant(assistant,gate) {
  if(gate?.businessId!==TARGET.businessId||snapshotMode(gate)!==MODE)return assistant;
  return {...assistant,modelOutputInMessagesEnabled:false,serverMessages:[...new Set([...(assistant.serverMessages||[]),'conversation-update','transcript'])]};
}
function createPermissionHistory({combined=false,now=Date.now,waitMs=combined?5000:WAIT_MS,maxCalls=MAX_CALLS}={}) {
  if(!Number.isInteger(waitMs)||waitMs<0||waitMs>(combined?5000:WAIT_MS)||!Number.isInteger(maxCalls)||maxCalls<1||maxCalls>MAX_CALLS)throw Error('Invalid permission wait bounds');
  const calls=new Map();
  const newState=()=>({listeners:new Set(),receivedAt:now(),snapshot:null,authorities:new Map(),facts:new Map()});
  // Split permission depends on the earlier acknowledgement as well as
  // the final answer. Reject conflicting history across that entire call.
  const compatibleSuffix=(state,p)=>!state.overflow&&[...state.facts.values()].every(({ordinal,row})=>
    (!p.split && ordinal<=p.q) || (p.spoken[ordinal] && same(row,p.spoken[ordinal])));
  function prune(){for(const [key,state] of calls)if(now()-state.receivedAt>TTL_MS&&!state.listeners.size)calls.delete(key);}
  function observe({authenticated,message}) {
    const terminal=message?.type==='end-of-call-report'||message?.type==='hang'
      ||message?.type==='status-update'&&['ended','failed'].includes(message.status);
    if(authenticated!==true||!terminal&&!['conversation-update','transcript'].includes(message?.type)
      ||message.type==='transcript'&&(!['assistant','user'].includes(message.role)||message.transcriptType!=='final')
      ||!stamp(message.timestamp,now()))return false;
    const key=identity(message.call,combined);if(!key)return false;
    const primary=message.artifact?.messages??message.messages;
    if(primary===undefined&&!terminal){
      // A final caller withdrawal may precede the full conversation artifact.
      // It can revoke a held send, but a bare Yes can never complete a question.
      if(message.type==='transcript'&&message.role==='user'
        &&!assessConfirmationHistory([{role:'assistant',content:'Should I send this request to the team now?'},
          {role:'user',content:message.transcript||''}]).allowed){
        prune();let state=calls.get(key);
        if(!state){if(calls.size>=maxCalls)return false;state=newState();calls.set(key,state);}
        state.unprojectedUserTimestamp=Math.max(state.unprojectedUserTimestamp||0,message.timestamp);
        state.receivedAt=now();for(const authority of state.authorities.values())authority.revoked=true;
        for(const listener of [...state.listeners])listener({timestamp:message.timestamp,rows:null});
        return true;
      }
      return false;
    }
    let rows=terminal?null:project(primary,message.call,combined);
    const alternate=message.artifact?.messages&&message.messages?project(message.messages,message.call,combined):rows;
    if(terminal||!rows||!alternate||digest(rows.map(({index,...r})=>r))!==digest(alternate.map(({index,...r})=>r)))rows=null;
    prune();let state=calls.get(key);
    if(!state){if(calls.size>=maxCalls)return false;state=newState();calls.set(key,state);}
    if(state.terminal&&!terminal)return false;
    // Keep bounded hashes of observed later speech, including reordered events.
    // A newer snapshot that omits a withdrawal must not revive an older Yes.
    for(const [ordinal,row] of (rows||[]).entries()){
      const fact=digest([ordinal,row.role,row.hash,row.time,row.endTime]);
      if(!state.facts.has(fact)){if(state.facts.size>=256){state.overflow=true;break;}state.facts.set(fact,{ordinal,row});}
    }
    const snapshot={timestamp:message.timestamp,rows,kind:message.type};
    // A delayed old snapshot cannot revive permission after a newer withdrawal.
    if(state.snapshot&&snapshot.timestamp<state.snapshot.timestamp)return false;
    if(state.snapshot&&snapshot.timestamp===state.snapshot.timestamp&&digest(snapshot.rows)!==digest(state.snapshot.rows))snapshot.rows=null;
    if(terminal)state.terminal=true;
    for(const authority of state.authorities.values())if(snapshot.timestamp>=authority.timestamp&&!matches(authority.plan,snapshot.rows))authority.revoked=true;
    // Remember revocation even if a complete update and then a withdrawal
    // arrive before the waiting invocation's promise continuation runs.
    const completed=completedPlan(rows),completedKey=completed&&authorityKey(completed);
    if(completed&&!state.authorities.has(completedKey)&&state.authorities.size<4)state.authorities.set(completedKey,{plan:completed,timestamp:snapshot.timestamp,revoked:false});
    state.receivedAt=now();state.snapshot=snapshot;
    for(const listener of [...state.listeners])listener(snapshot);
    return true;
  }
  async function wait({authenticated,message,context,signal}) {
    const unchanged={message,reconciled:false};
    if(authenticated!==true||(combined ? context?.automaticSignupEnrolled!==true
      || context.assistantId!==message?.call?.assistantId || context.phoneNumberId!==message?.call?.phoneNumberId
      : context?.businessId!==TARGET.businessId||context.textPermissionMode!==MODE)
      ||!stamp(message?.timestamp,now())||signal?.aborted)return unchanged;
    const key=identity(message.call,combined),p=key&&plan(message,combined);if(!p)return unchanged;
    if(Boolean(p.sundayFull)!==Boolean(context.sundayCallerId))return unchanged;
    prune();let state=calls.get(key);
    if(!state){if(calls.size>=maxCalls)return unchanged;state=newState();calls.set(key,state);}
    const binding=authorityKey(p);
    if(state.terminal||state.unprojectedUserTimestamp>=message.timestamp||!compatibleSuffix(state,p)||state.authorities.get(binding)?.revoked||!state.authorities.has(binding)&&state.authorities.size>=4)return unchanged;
    // Bound concurrent held invocations as well as retained call slots.
    if(state.listeners.size>=2)return unchanged;
    const eligible=s=>s&&s.timestamp>=message.timestamp&&stamp(s.timestamp,now())&&
      (!p.split||s.kind==='conversation-update');
    const snapshot=await new Promise(resolve=>{
      let timer,done=false;
      const finish=value=>{if(done)return;done=true;clearTimeout(timer);state.listeners.delete(update);signal?.removeEventListener('abort',abort);resolve(value);};
      const update=s=>{
        if(!eligible(s))return;
        if(matches(p,s.rows))finish(s);
        else if(!s.rows||s.rows.length!==p.spoken.length||s.rows.some((r,i)=>i===p.q
          ? r.role!==p.question.role||r.hash!==p.question.hash||r.time!==p.question.time||!Number.isFinite(r.endTime)||r.endTime<p.question.endTime||r.endTime>p.users[0].time
          : !same(r,p.spoken[i])))finish(null);
      };
      const abort=()=>finish(null);
      state.listeners.add(update);signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>finish(null),waitMs);
      if(signal?.aborted)abort();else if(eligible(state.snapshot))update(state.snapshot);
    });
    if(!snapshot||signal?.aborted)return unchanged;
    const authority=state.authorities.get(binding);if(!authority)return unchanged;
    const assertCurrent=()=>{
      if(authority.revoked||state.terminal||state.unprojectedUserTimestamp>=message.timestamp||!compatibleSuffix(state,p)||signal?.aborted||!stamp(message.timestamp,now())||!eligible(state.snapshot)||!matches(p,state.snapshot.rows))throw failure();
    };
    try{assertCurrent();}catch{return unchanged;}
    if(p.split)return {message,reconciled:true,corroboratedSplit:true,assertCurrent};
    const rows=structuredClone(message.artifact.messages),row=rows[p.question.index],textKey=row.message!=null?'message':'content';
    row[textKey]=p.full;if(row.message!=null&&row.content!=null)row.content=p.full;
    row.endTime=snapshot.rows[p.q].endTime;
    return {message:{...message,artifact:{...message.artifact,messages:rows}},reconciled:true,assertCurrent};
  }
  // Cheap, read-only preflight keeps ordinary consent refusals ahead of route
  // lookups. Only the narrow final-clause race can justify a held invocation.
  const canWait=({authenticated,message})=>authenticated===true&&combined&&stamp(message?.timestamp,now())
    &&Boolean(identity(message?.call,combined)&&plan(message,combined));
  // An already complete Sunday permission pair does not need to wait for
  // a second event. A subsequent authenticated withdrawal must still veto it.
  function guardSunday(message) {
    const key=identity(message.call,combined);
    if(!combined || !key || !(sunday.matchesLine(message.call) ||
        require('./automaticCallbackConfirmation').matchesMondayLine(message.call)))throw failure();
    const at=message.timestamp;
    const spoken=project(message.artifact?.messages,message.call,true);
    const last=spoken?.at(-1);
    if(last?.role!=='user')throw failure();
    return ()=>{
      const state=calls.get(key);
      if(!state)return;
      if(state.terminal || state.overflow || state.unprojectedUserTimestamp>=at)throw failure();
      for(const {ordinal,row} of state.facts.values()){
        if(row.role==='user' && (ordinal>=spoken.length || row.time>=last.time && !same(row,last))) throw failure();
      }
    };
  }
  return {observe,wait,canWait,guardSunday};
}
const permissionHistory=createPermissionHistory();
const signupPermissionHistory=createPermissionHistory({combined:true});
module.exports={createPermissionHistory,permissionHistory,signupPermissionHistory,configureAssistant,WAIT_MS};
