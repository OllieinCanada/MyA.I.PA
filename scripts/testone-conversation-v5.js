'use strict';
const {promptHash}=require('../server/trialSnapshotPublication');
const {TARGET,modelSnapshot,run:runPilot}=require('./testone-conversation-pilot');
const {TIMING_MARKER,TIMING_QUESTIONS,quietToolDefinition}=require('../server/testoneRequestRecord');
const SOURCE_PROMPT_HASH='1fb34992f4084e325a726c42c189f158c355af9aa482961d6307bcca2d0e7f5b';
const OLD_TIMING="- Work-start preference and callback-time preference are separate optional fields. Ask each once if absent and appropriate. A caller can decline either; save 'Not provided'. The record defaults absent optional timing to 'Not provided', which is accepted by the same validator used at submission. Never infer callback timing from a work date or a yes to number suitability. Only save bestCallbackTime after a separate callback-time answer or an explicit unprompted callback request. A work-start ASAP remains only a work-start preference.";
function buildPrompt(source){
 if(typeof source!=='string'||source.includes(TIMING_MARKER)||source.split(OLD_TIMING).length!==2||!source.endsWith('## END MYAIPA AUTOMATIC CONFIRMATION'))throw Error('TESTONE_V5_SOURCE_CHANGED');
 return source.replace(OLD_TIMING,`${TIMING_MARKER}
- Work-start preference and callback-time preference are optional answers, but asking for each missing applicable preference is required. For jobs ask '${TIMING_QUESTIONS.preferredStartDate}' once, then '${TIMING_QUESTIONS.bestCallbackTime}' once as a separate turn. For a general message ask only callback timing, never a work date. If already supplied, save it and do not ask again. A number-confirmation yes never supplies either timing preference.
- Use the record's timing state and nextQuestion. not_asked means ask the returned question once. asked means the question has already been asked: save the answer, allow the caller to finish, or clarify an incomplete answer once without restarting the question. answered and declined mean move on. If the caller declines, says no preference or does not know, save 'Not provided' for that preference only. Never manufacture a decline, silently default an unasked preference, infer callback timing from work timing, or prepare while a required preference question is unresolved. After a correction update only that field and do not re-ask the other preference.
- Run intake updates and prepare silently. Do not say 'one moment', 'hang on a sec', 'hold on', 'just a sec', or describe saving/checking the record. The tool configuration suppresses automatic start messages. After a routine result go straight to the next appropriate question. For an actual error give one truthful, specific explanation; do not repeat waiting phrases.`)
 .replace("Ask 'When would you prefer a callback?' if appropriate; never assume the same timing.","Ask 'When would you prefer a callback?' once if not already answered or declined; never assume the same timing.");
}
function patchFor(assistant){
 if(assistant?.id!==TARGET.assistantId||promptHash(assistant)!==SOURCE_PROMPT_HASH)throw Error('TESTONE_V5_SOURCE_CHANGED');
 const model=structuredClone(modelSnapshot(assistant));if(model.tools.length!==2||model.messages.filter(m=>m.role==='system').length!==1)throw Error('TESTONE_V5_SOURCE_CHANGED');
 model.messages=model.messages.map(m=>m.role==='system'?{...m,content:buildPrompt(m.content)}:m);
 model.tools[0].messages=[...(model.tools[0].messages||[]).filter(m=>m.type!=='request-start'),{type:'request-start',content:''}];
 model.tools[1]=quietToolDefinition();return{model};
}
async function run(options){if(!/^[a-f0-9]{40}$/.test(options.sourceRelease||'')||options.release!==options.sourceRelease)throw Error('TESTONE_V5_DEPLOYED_SOURCE_REQUIRED');return{...await runPilot({...options,makePatch:patchFor}),promptVersion:TIMING_MARKER,timingChanged:false};}
module.exports={SOURCE_PROMPT_HASH,buildPrompt,patchFor,run};
