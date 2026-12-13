'use strict';
// Testone's verified v5 inline assistant only. No provider client or send authority.
const crypto = require('node:crypto');
const {TARGET, MODE, snapshotMode, isTargetCall} = require('./testoneTextConsent');
const MARKER = 'TESTONE NATURAL LOCATION AND FIXTURE RECOVERY V6';
const RECORD = 'TESTONE REQUEST RECORD V4', TIMING = 'TESTONE TIMING QUESTIONS V5';
const OLD_LOCATION = "- Preserve the caller's address. Never guess a city from caller ID, a nearby town or a similar sound. If street or city is unclear, ask only for that part: 'Could you spell the city for me?' Read back the spelling in ordinary words and wait for confirmation. A correction or another uncertain sound is not resolution. If spelling is still unclear, ask for the postal code to help clarify, without inventing a lookup result. After these two clarification strategies, explain that the location is still unclear and offer to pause or use the business's usual contact route; never submit a guessed address. Do not keep repeating the same question. Read numbers as digits only when useful or requested.";
const OLD_RECORD = "For a city/street use spelling, read back for confirmation, then postal-code clarification if needed; unresolved required location means pause, not a guessed submission.";
const OLD_RECAP="- Successful preparation returns submissionArguments. Recap ONLY those prepared facts in normal language and ask 'Is that right?' Wait for a clear answer. If corrected, update only the changed facts, prepare again, and confirm the revised recap. No old prepared record survives a correction.";
const OLD_PERMISSION="- After the prepared recap is confirmed, ask 'May I text the business these details and send you a confirmation?' as one complete standalone question. Stop and wait. If interrupted before completing this notification-permission question, finish a fresh short question using 'Can I text the business these details and send you a confirmation?' and get a new clear answer. This stricter rule applies to notification permission, not ordinary intake questions. Never reuse an earlier yes, treat no as yes, or ask the same permission again after clear approval.";
const LOCATION = "Preserve the caller's street and city wording. Missing is different from unclear: after a street-only answer, ask 'Which city is that in?' normally. Never start by demanding spelling, infer a city from caller ID or a nearby town, or replace an unfamiliar city with a familiar one. Save a clearly supplied city and confirm the full location in the recap. If uncertain, read back the candidate city once for confirmation before treating it as a fact. Use spelling only after normal clarification failed, at most once; then offer postal-code clarification once. A postal code is a clue, not a verified city or permission to invent a lookup. If still unresolved, pause without submitting. Read numbers as digits only when useful or requested.";
const OLD_CALLBACK = "- The server returns callbackNumberConfirmed, missingFields and nextField. Ask only the next missing fact. Reuse facts supplied early. If callbackNumberConfirmed is true, never ask the number question again. If it is missing, ask exactly 'Can the team call you back on this number?' as a separate short turn and wait. Save other fields only if changed; an update with empty fields can refresh the record after an answer to that number question. A clear yes to this ordinary question is sufficient even if its last words were interrupted; do not replay the question or its trailing words.";
const CALLBACK = `TESTONE CALLBACK RECORD CONTRACT V7
- The record is the intake authority: preserve its saved fields, revision and nextField. callbackNumberConfirmed is server-derived, not writable. missingFields and nextField can name server checks, not writable properties. callbackNumber and rawPhoneNumber are not schema fields. Use any returned nextUpdate exactly: it is the validated save request, not a list of field names to reconstruct. For ordinary number approval its update has fields {} and the current revision; for a completed timing answer it preserves the caller wording. For callback-number suitability, ask 'Can the team call you back on this number?' once only when returned as nextQuestion. A null nextQuestion for that check means it was already asked: wait for the completed answer, not another number question. If that answer remains unclear, clarify once then pause. A clear 'of course' or 'use this number' confirms ordinary callback suitability, never SMS permission. If the record confirms it, move on. Never change the authenticated incoming SMS recipient.
- A schema error is an assistant tool-argument problem, not evidence of a bad caller number. Correct the arguments silently and inspect once if needed. Never request a different number to fix an invalid field. A timing-evidence error concerns only that timing preference: keep saved facts, inspect once after speech history settles, then clarify only an unfinished or unclear answer at most once. Never repeat a clearly answered question. If still unresolved, pause truthfully without promising a callback or restarting number collection.
- pricingDiscussed is assistant bookkeeping, never a caller question. Save false after a free installation quote. If the caller corrects the request to repair, apply the preserved safety and repair-price policy and record whether those rates were actually explained.`;
function buildPrompt(source) {
  if (typeof source !== 'string' || !source.split('\n').includes(RECORD) || !source.split('\n').includes(TIMING)
    || source.split(OLD_CALLBACK).length !== 2 || source.includes(MARKER) || source.split(OLD_LOCATION).length !== 2 || source.split(OLD_RECORD).length !== 2
    || source.split('## Selected pricing — one explanation').length !== 2 || source.split('## Prepare, recap, permission, submit').length !== 2
    || source.split(OLD_RECAP).length!==2 || source.split(OLD_PERMISSION).length!==2
    || !source.endsWith('## END MYAIPA AUTOMATIC CONFIRMATION')) return null;
  return source.replace('For an actual error give one truthful, specific explanation; do not repeat waiting phrases.', 'Follow the returned recovery instruction. Correct tool-argument mistakes silently. If unresolved after the allowed recovery, give one truthful specific limitation without promising a callback or restarting collection.').replace(OLD_CALLBACK, CALLBACK).replace(OLD_LOCATION, '- ' + LOCATION).replace(OLD_RECORD, LOCATION)
    .replace(OLD_RECAP,"- Successful preparation returns submissionArguments. Recap ONLY those prepared facts in normal language. End that same turn with exactly 'May I text the business these details and send you a confirmation?' Ask this one question, then stop and wait. Do not ask 'Is that right?' or a separate caller-text question. One fresh clear approval permits both texts. If corrected, update only the changed facts, prepare again, and recap the revised facts with that same single permission question. No old prepared record survives a correction.")
    .replace(OLD_PERMISSION,"- Finish the entire two-text question before waiting for the answer. An unfinished question, refusal, correction or incomplete answer is not approval. Let the caller finish; never reuse an earlier yes or ask again after a complete clear approval.")
    .replace('using the prepared submissionArguments and workDetailsConfirmed true','with empty arguments {}. The server uses the frozen prepared submissionArguments and workDetailsConfirmed true')
    .replace('prepare and confirm the revised recap, then obtain fresh two-text permission','prepare again, then recap the revised facts ending with the single two-text permission question')
    .replace('prepare again and confirm the corrected recap before fresh notification permission','prepare again and recap the corrected facts ending with the single two-text permission question')
    .replace('## Selected pricing — one explanation', `${MARKER}
## Understand the electrical work before pricing
- For a completed ceiling-fan statement, silently update the intake record before speaking. fixtureAction and fixture are read-only server outputs, never writable intake fields; for these statements an update with fields {} lets the server save the proven work. When the result contains fixtureAction, use its acknowledgement verbatim once, or its one question verbatim if work is unknown. These are mutually exclusive. Then follow its advance step. Never reclassify already saved fixture/work details, add a fixture explanation or repeat the acknowledgement on inspect/replay. Existing safety and pricing checks still apply. Examples: "My ceiling fan isn't working." -> "Got it, a ceiling fan repair."; "I need a ceiling fan installed." -> "Got it, a ceiling fan installation."; "Ceiling fan." -> "What would you like done to the ceiling fan?".
- Reuse a clear request type: 'fixed', 'fix', 'repair', 'not working' or a caller's repair answer already establishes repair. Do not ask installation versus repair again. A clearly stated ceiling-fan repair goes straight to the electrical safety check, then the saved repair pricing once; ask what is wrong with the fan only if that detail is missing.
- Keep the object of the work. Never turn 'ceiling fan' into ceiling, drywall, plaster or patching. If transcription retains only 'ceiling fixed', or produces 'ceiling pan' or an uncertain 'batch', clarify once: 'Do you mean a ceiling fan or light fitting, or the ceiling itself?' Do this before routine pricing. Never fill in 'fan' or 'patch' by guessing. A vague yes to a multi-choice question does not identify the object.
- If the caller explicitly wants drywall, plaster or ceiling patching without electrical work, explain that this assistant handles residential electrical requests. Do not quote electrical repair rates or submit it as an electrical repair. Offer a general message for the team if the caller wants one; it still needs the existing recap and explicit permission before any texts.
## Selected pricing — one explanation`)
    .replace('## Prepare, recap, permission, submit', `## Bounded clarification record
- After every completed address or fixture clarification answer, including an unclear answer, silently update manage_testone_request with only proven fields, or empty fields if unresolved. Use its nextQuestion and intakeRecovery state instead of restarting a question from transcript memory. A partial transcript or delayed transcript update is not a new answer. Never repeat an issued spelling question. If nextQuestion is null, do not invent another clarification; let the caller finish, move to the next missing field, or explain the returned pause. Keep all previously collected facts.
- For normal missing information ask the ordinary question first. A successful city answer completes city collection; do not require spelling of every city. If the caller supplies street and city together, save both and do not ask for the city again. Resolve corrections to only the changed field.
## Prepare, recap, permission, submit`);
}
const FAN_QUESTION='What would you like done to the ceiling fan?';
const FAN_ACK=Object.freeze({repair:'Got it, a ceiling fan repair.',installation:'Got it, a ceiling fan installation.',maintenance:'Got it, ceiling fan maintenance.',service:'Got it, a ceiling fan service.'});
function fixtureTurn(row,previous,history){
 if(previous.fields.requestType==='message')return{row};
 if(row.fields.safetyConcern==='reported_hazard'||previous.fields.safetyConcern==='reported_hazard')return{row};
 const last=history.at(-1);if(last?.role!=='user')return{row};
 const count=history.filter(r=>r.role==='user').length,prior=previous.fixtureFlow;
 const preserveJob=()=>{const fields={...row.fields};for(const key of ['requestType','jobDetails']){
  if(Object.hasOwn(previous.fields,key))fields[key]=previous.fields[key];else delete fields[key];
 }return{...row,fields};};
 // An unrelated answer (name, address or timing) cannot reclassify a proven
 // fixture job. Preserve its values even if a later model patch drifts.
 const workAnswer=/\b(ceiling fan|porch light|light fitting|install(?:ation|ed)?|repair|fix(?:ed)?|maintenance|service[ds]?|replace[ds]?|broken|not working|isn['’]t working|balance|lubricate|message)\b|\b(?:actually|instead|correction|change)\b/i.test(last.content);
 if(prior&&!workAnswer)row=preserveJob();
 if(prior&&count<prior.userCount)return{row:preserveJob()};
 const text=last.content.trim(),normal=text.toLowerCase().replace(/[’]/g,"'").replace(/[.!?]+$/,'').trim();
 const hash=crypto.createHash('sha256').update(text).digest('hex');
 if(prior&&count===prior.userCount&&hash!==prior.answerHash)return{row:preserveJob()};
 let intent=null,symptom=null,bare=/^(?:(?:a|my|the) )?ceiling fan$/.test(normal);
 if(/^(?:my|the) ceiling fan (?:isn't|is not) working$/.test(normal)){intent='repair';symptom='not working';}
 else if(/^i need (?:a|my|the) ceiling fan installed$/.test(normal))intent='installation';
 else if(/^i need maintenance on (?:my|the) ceiling fan$/.test(normal))intent='maintenance';
 else if(/^i need (?:my|the) ceiling fan serviced$/.test(normal))intent='service';
 else if(prior?.awaitingWork&&count>prior.userCount){
  const answer=normal.replace(/^(?:i need|i want|it needs) /,'');
  const answers={repair:'repair',installation:'installation',maintenance:'maintenance',service:'service',"it isn't working":'repair','it is not working':'repair'};intent=Object.hasOwn(answers,answer)?answers[answer]:null;
  if(/not working|isn't working/.test(answer))symptom='not working';
 }
 if(!intent&&!bare){
  if(prior&&row.fields.jobDetails!==previous.fields.jobDetails&&!/ceiling fan/i.test(row.fields.jobDetails||'')){const {fixtureFlow,...rest}=row;return{row:rest};}
  if(prior?.awaitingWork&&count>prior.userCount&&Object.hasOwn(FAN_ACK,row.fields.requestType||'')&&row.fields.jobDetails!=='Ceiling fan')return{row:{...row,fixtureFlow:{...prior,intent:row.fields.requestType,jobDuty:row.fields.requestType,awaitingWork:false,userCount:count}}};
  return{row};
 }
 const fresh=!prior||count>prior.userCount;
 const fields={...row.fields};
 if(bare&&Object.hasOwn(FAN_ACK,previous.fields.requestType||'')&&previous.fields.jobDetails){
  intent=previous.fields.requestType;
  if(prior?.intent===intent)symptom=prior.symptom;
  fields.jobDetails=/ceiling fan/i.test(previous.fields.jobDetails)?previous.fields.jobDetails:'Ceiling fan: '+previous.fields.jobDetails;
 }else fields.jobDetails=bare?'Ceiling fan':/ceiling fan/i.test(text)?text:'Ceiling fan: '+text;
 if(intent)fields.requestType=intent;else delete fields.requestType;
 const flow={fixture:'ceiling fan',intent,symptom,jobDuty:intent,awaitingWork:!intent,userCount:count,answerHash:hash};
 const updated={...row,fields,fixtureFlow:flow};
 const emit=fresh&&(!prior||prior.intent!==intent||prior.symptom!==symptom);
 return{row:updated,...(emit?{action:{fixture:'ceiling fan',intent,symptom,jobDuty:intent,
  acknowledgement:intent?FAN_ACK[intent]:null,question:intent?null:FAN_QUESTION,
  advance:intent?'next_missing_step':'clarify_work'}}:{})};
}
function fixtureInstruction(action){return action.acknowledgement
 ?'Say the acknowledgement exactly once as one short sentence, then continue with the existing safety/pricing checks and next missing intake step. The fixture and work type are already saved. Do not ask installation versus repair again or ask what is wrong when the symptom was supplied. Do not add a fixture explanation or extra confirmation.'
 :'Ask the returned question exactly once. Only the fixture is known; do not guess a work type, symptom or job duty. Save the next completed answer and advance without repeating this question.';}
function enabledGate(gate) {
  if (gate?.businessId !== TARGET.businessId || !isTargetCall(gate) || snapshotMode(gate) !== MODE) return false;
  const messages = gate.assistantSnapshot?.model?.messages;
  const system = messages?.filter(m => m.role === 'system');
  return system?.length === 1 && buildPrompt(system[0].content) !== null;
}
function configureAssistant(assistant, gate) {
  if (!enabledGate(gate)) return assistant;
  const systems = assistant?.model?.messages?.filter(m => m.role === 'system');
  if (systems?.length !== 1) return assistant;
  const content = buildPrompt(systems[0].content);
  if (!content) return assistant;
  const tools=recordSubmissionTools(assistant.model.tools);
  if(tools===null)return assistant;
  return {...assistant, model: {...assistant.model, ...(tools?{tools}:{}),messages: assistant.model.messages.map(m => m.role === 'system' ? {...m, content} : m)}};
}
function recordSubmissionTools(tools){
 if(!Array.isArray(tools))return tools;
 const {isDeepStrictEqual:same}=require('node:util');
 const {SUMMARY_TOOL,automaticSummaryToolDefinition}=require('./automaticCallNotifications');
 const legacy=require('./compositeCallNotifications').getVapiCompositeToolDefinition().function.parameters;
 const empty={type:'object',properties:{},additionalProperties:false};
 for(const t of tools)if(SUMMARY_TOOL.test(t.function?.name||'')&&!same(t.function.parameters,legacy)
  &&!same(t.function.parameters,automaticSummaryToolDefinition(t.function.name).function.parameters)&&!same(t.function.parameters,empty))return null;
 if(!tools.some(t=>SUMMARY_TOOL.test(t.function?.name||'')))return tools;
 return tools.map(t=>SUMMARY_TOOL.test(t.function?.name||'')?{...t,function:{...t.function,parameters:empty,
  description:'Submit the frozen prepared Testone request once with empty arguments {} after its recap and complete two-text permission question receive fresh clear approval. The server reads the saved fields; do not copy or reconstruct them. Never retry an uncertain or completed send.'}}:t);
}
function jobScope(fields, history) {
  if (fields.requestType === 'message' || !/\bceiling\b/i.test(fields.jobDetails || '')) return 'clear';
  const callers = history.filter(r => r.role === 'user');
  // A generated "fan" or "patch" is not caller evidence. Keep ambiguous work pending.
  const electrical = /\b(fans?|lights?|fixtures?|fittings?|wiring|wires?|electrical|outlets?|sockets?|switch(?:es)?)\b/i;
  // "No power to the fan" and "not working, the fan" describe symptoms.
  // Remove only an explicitly negated object, not everything after a negation.
  const negatedObject = /\b(?:not|isn['’]?t|no)\s+(?:(?:a|an|the)\s+)?(?:ceiling\s+)?(?:fans?|lights?|fixtures?|fittings?)\b|\bwithout\s+(?:any\s+)?electrical\s+work\b/ig;
  const explicitElectrical = callers.some(r => electrical.test(r.content.replace(negatedObject, ' ')));
  const nonElectrical = /\b(patch|plaster|drywall|paint|roof|hole)\b/i;
  if (nonElectrical.test(fields.jobDetails) && !electrical.test(fields.jobDetails)) return 'clarify';
  return electrical.test(fields.jobDetails) && explicitElectrical ? 'clear' : 'clarify';
}
const jobHash = fields => crypto.createHash('sha256').update(fields.jobDetails || '').digest('hex');
function scopeFor(row, history) {
  const count = history.filter(r => r.role === 'user').length;
  if (row.verifiedJob?.hash === jobHash(row.fields) && count < row.verifiedJob.userCount) return 'clear';
  return jobScope(row.fields, history);
}
function rememberJob(row, history) {
  if (scopeFor(row, history) !== 'clear') return {...row, verifiedJob: null};
  if (!/\bceiling\b/i.test(row.fields.jobDetails || '') || row.fields.requestType === 'message') return row;
  return {...row, verifiedJob: {hash: jobHash(row.fields), userCount: Math.max(row.verifiedJob?.userCount || 0, history.filter(r => r.role === 'user').length)}};
}
function status(row, history, pending) {
  if (!row.intakeRecoveryMode) return null;
  const scope = scopeFor(row, history);
  const field = scope !== 'clear' ? 'jobDetails' : pending[0];
  const state = row.intakeRecovery?.[field];
  return {field, jobScope: scope, attempts: state?.attempts || 0, paused: Boolean(state?.paused)};
}
const CITY_QUESTIONS = ['Which city is that in?', 'Could you spell the city for me?', 'Could you give the postal code to help clarify the city?'];
const FIXTURE_QUESTION = 'Do you mean a ceiling fan or light fitting, or the ceiling itself?';
function advance(row, history, pending) {
  const current = status(row, history, pending);
  if (!current || !['city', 'jobDetails'].includes(current.field) || current.field === 'jobDetails' && current.jobScope === 'clear') return {row};
  const users = history.filter(r => r.role === 'user'), last = history.at(-1);
  if (!users.length || last?.role !== 'user' || /^(?:wait|hold on|one moment|um|uh)[.!?\s]*$/i.test(last.content.trim())) return {row};
  const previous = row.intakeRecovery?.[current.field];
  // Durable ordinals survive delayed/shortened assistant history and repeated tool IDs.
  const seenCount = Math.max(0, ...Object.values(row.intakeRecovery || {}).map(v => v.userCount));
  if (users.length <= seenCount) return {row};
  const questions = current.field === 'city' ? CITY_QUESTIONS : [FIXTURE_QUESTION];
  const attempts = previous?.attempts || 0, paused = attempts >= questions.length;
  const state = {attempts: Math.min(attempts + 1, questions.length), userCount: users.length, paused,
    lastAnswerHash: crypto.createHash('sha256').update(last.content).digest('hex')};
  return {row: {...row, intakeRecovery: {...row.intakeRecovery, [current.field]: state}},
    nextQuestion: paused ? null : questions[attempts]};
}
function instruction(state) {
  if (state.paused) return 'Required work or city remains unclear. Pause and explain that the request cannot yet be submitted. Do not repeat the question, guess a value, prepare, or send texts. The caller may choose to provide a clear correction or leave a general message.';
  return 'Use nextQuestion only when non-null. This clarification is bounded and retained in the record. Do not restart or repeat an issued question, including when earlier assistant transcript text is missing. Save a clear answer; otherwise wait for the caller or use the returned next clarification. A postal code alone is not a city.';
}
module.exports = {fixtureTurn,fixtureInstruction,FAN_QUESTION,FAN_ACK,MARKER, buildPrompt, enabledGate, configureAssistant, jobScope, scopeFor, rememberJob, status, advance, instruction, CITY_QUESTIONS, FIXTURE_QUESTION};
