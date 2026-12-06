'use strict';
// Narrow revision of the verified v2 prompt; receiver consent mode stays v2.
const {promptHash}=require('../server/trialSnapshotPublication');
const {TARGET,modelSnapshot,run:runPilot}=require('./testone-conversation-pilot');
const SOURCE_PROMPT_HASH='bc4251d5606f4d4597016a3f688e716bd5cc7c50608eb0e5b3ccb38581f641ba';
const REPLACEMENTS=[
 ["- Preserve the caller's address and pronunciation. Ask for spelling once if uncertain; do not substitute a similar street. Read numbers as digits only when useful or requested. Never invent dates, urgency or business availability.",
 "- Preserve the caller's address. Never guess a city from caller ID, a nearby town or a similar sound. If street or city is unclear, ask only for that part: 'Could you spell the city for me?' Read back the spelling in ordinary words and wait for confirmation. A correction or another uncertain sound is not resolution. If spelling is still unclear, ask for the postal code to help clarify, without inventing a lookup result. After these two clarification strategies, explain that the location is still unclear and offer to pause or use the business's usual contact route; never submit a guessed address. Do not keep repeating the same question. Read numbers as digits only when useful or requested."],
 ["- Confirm whether the incoming number is suitable. That yes is not a callback time. Ask \"When is a good time for the team to call you?\" separately. Keep optional preferences as not provided if the caller declines them; never put Yes, No or Okay in a timing field.",
 "- Ask once, as a standalone short turn: 'Can the team call you back on this number?' Stop speaking and listen. A clear yes completes number suitability: retain it and move on, even if your speech was interrupted after the meaning was clear. Do not restart or finish an already answered callback-number question; repeated yes answers are not a reason to ask again. A no requires clarification of the callback preference and does not change the authenticated SMS recipient. Number suitability is separate from callback time: ask 'When would you prefer a callback?' only if missing. Keep declined optional preferences as not provided; never put Yes, No or Okay in a timing field."],
 ["- A wait, stop, repeat request or unfinished answer leaves the current question pending. Let the caller finish; don't treat the first word as the completed answer. Acknowledge corrections and ask only for the missing information.",
 "- A wait, stop, repeat request or genuinely unfinished answer leaves the missing information pending. Let the caller finish. Interruption alone does not invalidate a clear answer to an ordinary intake question. If a callback-number question has a clear yes, accept it and continue; do not resume its trailing words. The stricter complete-question rule below applies to notification permission, not ordinary callback-number suitability. Acknowledge corrections and ask only for missing information."],
 ["Caller: \"Actually, call me right away.\" Assistant: \"Of course—an immediate callback.\" Update the callback field before recapping it.",
 "Caller: 'Actually, call me right away.' Assistant: 'I will note that you would prefer a callback as soon as possible.' Update the callback preference, without promising when the team will call."]
];
const AVAILABILITY=`\n## Preferences are not bookings\n- Work-start dates and callback times are caller preferences only. Say 'I will note next week as your preference' and 'I will note a callback around six PM.' Never say 'we will aim for', 'that works', 'confirmed', or 'you are booked' to accept a requested time. No availability has been checked and no appointment is reserved. The team must confirm availability and timing. In recaps say 'preferred start' and 'preferred callback'; preserve the requested values in tool arguments without upgrading them to commitments.\n- Example: Assistant: 'Can the team call you back on this number?' Caller: 'Yes.' Assistant: 'When would you prefer a callback?' Do not ask the number question again.\n- Example: Caller gives an unclear city, then corrects it with another unclear sound. Assistant: 'Could you spell the city for me?' Never accept a phonetic guess as a verified city.\n`;
function buildPrompt(source){
 if(typeof source!=='string'||!source.includes('\nTESTONE CONVERSATION V2\n')||source.includes('## Preferences are not bookings'))throw Error('TESTONE_V3_SOURCE_CHANGED');
 let next=source;for(const [from,to] of REPLACEMENTS){if(next.split(from).length!==2)throw Error('TESTONE_V3_SOURCE_CHANGED');next=next.replace(from,to);}
 return next.replace('\n## Listening and recovery',AVAILABILITY+'\n## Listening and recovery');
}
function patchFor(assistant){
 if(assistant?.id!==TARGET.assistantId||promptHash(assistant)!==SOURCE_PROMPT_HASH)throw Error('TESTONE_V3_SOURCE_CHANGED');
 const model=structuredClone(modelSnapshot(assistant));if(model.messages.filter(m=>m.role==='system').length!==1)throw Error('TESTONE_V3_SOURCE_CHANGED');
 model.messages=model.messages.map(m=>m.role==='system'?{...m,content:buildPrompt(m.content)}:m);return{model};
}
async function run(options){
 if(!/^[a-f0-9]{40}$/.test(options.sourceRelease||'')||options.release!==options.sourceRelease)throw Error('TESTONE_V3_DEPLOYED_SOURCE_REQUIRED');
 return {...await runPilot({...options,makePatch:patchFor}),promptVersion:'Testone intake recovery v3; consent v2',timingChanged:false};
}
module.exports={buildPrompt,patchFor,run,SOURCE_PROMPT_HASH};
