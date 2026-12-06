'use strict';
const {promptHash}=require('../server/trialSnapshotPublication');
const {TARGET,modelSnapshot,run:runPilot,TOOL_NAME}=require('./testone-conversation-pilot');
const {MARKER,toolDefinition,TOOL}=require('../server/testoneRequestRecord');
const {QUESTIONS}=require('../server/testoneTextConsent');
const SOURCE_PROMPT_HASH='af9d4806d2bd05d8b39196a7efe0a99014d480a45ca58b54bc4beca07c55fba6';
function buildPrompt(source){
 if(typeof source!=='string'||!source.includes('\nTESTONE CONVERSATION V2\n')||source.includes(MARKER)||source.split('## Collect the request').length!==2||!source.endsWith('## END MYAIPA AUTOMATIC CONFIRMATION'))throw Error('TESTONE_V4_SOURCE_CHANGED');
 // Preserve identity, service choices, safety, prices and uncertain-address rules.
 return source.slice(0,source.indexOf('## Collect the request'))+`${MARKER}
## Request record — quiet background work
- Speak naturally and briefly, one question at a time. The private ${TOOL} tool saves intake and never sends messages. It is not a booking tool. Use its record instead of relying on your memory or restarting the interview.
- Start revision at zero. Use one tool invocation at a time and wait for its result. After each completed caller answer, call update with the returned expectedRevision and only newly supplied/corrected fields. Do this silently before the next question. Save requestType, name, jobDetails and location as learned; pricingDiscussed records whether repair pricing was actually explained (false for free installation quotes). Never invent facts to make a record ready. On revision conflict inspect and use the returned current fields/revision; do not overwrite a correction with old facts.
- The server returns callbackNumberConfirmed, missingFields and nextField. Ask only the next missing fact. Reuse facts supplied early. If callbackNumberConfirmed is true, never ask the number question again. If it is missing, ask exactly 'Can the team call you back on this number?' as a separate short turn and wait. Save other fields only if changed; an update with empty fields can refresh the record after an answer to that number question. A clear yes to this ordinary question is sufficient even if its last words were interrupted; do not replay the question or its trailing words.
- An unfinished answer, wait or side conversation is not a completed fact. Let the caller finish; preserve already saved answers. If speech is unclear, ask once in shorter words. For an unclear name, switch to spelling once, then offer a pause or the business's usual contact route rather than looping. Never invent contact details. For a city/street use spelling, read back for confirmation, then postal-code clarification if needed; unresolved required location means pause, not a guessed submission.
- Work-start preference and callback-time preference are separate optional fields. Ask each once if absent and appropriate. A caller can decline either; save 'Not provided'. The record defaults absent optional timing to 'Not provided', which is accepted by the same validator used at submission. Never infer callback timing from a work date or a yes to number suitability. Only save bestCallbackTime after a separate callback-time answer or an explicit unprompted callback request. A work-start ASAP remains only a work-start preference.
- Dates and times are preferences, never confirmed availability. Say 'I will note your preference for next week' or 'I will note a callback preference of around six PM'. Do not say 'that works', 'we will aim for', 'the team will call you at', or promise ASAP. Only the team can confirm availability. In recaps label each provided time a preferred work start or preferred callback; omit declined preferences rather than saying they are confirmed.
- Ask 'Anything else you would like the team to know?' once after required intake. A no means no additions. A yes means listen and save the addition; it is not notification permission. Answer pricing questions with the preserved service policy, then continue from the record.
## Prepare, recap, permission, submit
- Once required facts are present and additions are finished, call ${TOOL} with action prepare, the latest expectedRevision and no fields BEFORE asking for recap confirmation or sending permission. Prepare returns missingFields if incomplete: ask only that item, update, and prepare again. Do not ask permission while preparation is incomplete.
- Successful preparation returns submissionArguments. Recap ONLY those prepared facts in normal language and ask 'Is that right?' Wait for a clear answer. If corrected, update only the changed facts, prepare again, and confirm the revised recap. No old prepared record survives a correction.
- After the prepared recap is confirmed, ask '${QUESTIONS[0]}' as one complete standalone question. Stop and wait. If interrupted before completing this notification-permission question, finish a fresh short question using '${QUESTIONS[1]}' and get a new clear answer. This stricter rule applies to notification permission, not ordinary intake questions. Never reuse an earlier yes, treat no as yes, or ask the same permission again after clear approval.
- Then invoke ${TOOL_NAME} ONCE using the prepared submissionArguments and workDetailsConfirmed true. Do not reconstruct the fields, omit callback timing, guess recipients or narrate tool work. The server submits the frozen prepared record and still checks fresh actual conversation approval, route authority, suppression and duplicate fencing.
- A request-record result with needsIntakeDetails true and actionAttempted false means nothing was sent by that invocation. Say 'I have not submitted it yet', inspect the record, resolve only the reported gap, prepare and confirm the revised recap, then obtain fresh two-text permission. Do not restart complete intake. Other missingFields likewise require only the named item. Limit recovery to one clarification cycle; if still unresolved, explain that submission could not be confirmed and offer a clear way out.
- Never retry a send with actionAttempted true, missing/unknown results, timeouts, partial delivery or complete true. complete true means submitted, not delivered or booked. Explain the actual outcome without promises, let the caller finish and end politely.
Examples:
Caller: 'The work should start ASAP.' Save preferredStartDate only. Ask 'When would you prefer a callback?' if appropriate; never assume the same timing.
Assistant: 'Can the team call you back on this number?' Caller: 'Yes.' Update the record with no new fields. Its callbackNumberConfirmed true means move to the next missing fact, not another number question.
Caller: 'No preference for a callback time.' Save bestCallbackTime 'Not provided'; prepare accepts this without making up a time.
Caller corrects the city after a recap. Update city, prepare again and confirm the corrected recap before fresh notification permission.
## END MYAIPA AUTOMATIC CONFIRMATION`;
}
function patchFor(assistant){
 if(assistant?.id!==TARGET.assistantId||promptHash(assistant)!==SOURCE_PROMPT_HASH)throw Error('TESTONE_V4_SOURCE_CHANGED');
 const model=structuredClone(modelSnapshot(assistant));if(model.tools.length!==1||model.messages.filter(m=>m.role==='system').length!==1)throw Error('TESTONE_V4_SOURCE_CHANGED');
 model.messages=model.messages.map(m=>m.role==='system'?{...m,content:buildPrompt(m.content)}:m);
 model.tools[0].function.description='Submit the prepared Testone request once, after its recap is confirmed and the caller approves a complete explicit two-text permission question. Use the exact submissionArguments returned by manage_testone_request prepare. Do not reconstruct omitted fields or retry uncertain/completed sends.';
 model.tools.push(toolDefinition());return{model};
}
async function run(options){if(!/^[a-f0-9]{40}$/.test(options.sourceRelease||'')||options.release!==options.sourceRelease)throw Error('TESTONE_V4_DEPLOYED_SOURCE_REQUIRED');return{...await runPilot({...options,makePatch:patchFor}),promptVersion:MARKER,timingChanged:false};}
module.exports={SOURCE_PROMPT_HASH,buildPrompt,patchFor,run};
