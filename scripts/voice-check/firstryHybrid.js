'use strict';
// Shared by isolated tests only. Observer reminders remain silent.
const recap = require('./firstryRecap');
const rates = require('./firstryRates');
const {observe} = require('./firstryGuide');
const {norm} = require('./copyPolicy');
const {ask,stage} = require('./firstryLive');
const {clarifyAsk} = require('./firstry');

// Avoid safety directions whose meaning reverses if a short negation is
// clipped by speech synthesis or transcription. Use the same script for repeats.
const emergency='Move away immediately. Keep others away. Keep your hands off all equipment and wires. Please call emergency services now from a safe place. Dial nine, one, one.';
function configure(plan,{phone=false}={}) {
  const system = plan.model.messages[0];
  system.content = system.content

    .replace('Never retry a tool.', 'Never retry a failed tool. A new intake check requires a new caller answer.')
    .replace('acknowledge it, tell them to move away, keep others away, touch nothing and call 911 from safety now.',
      'acknowledge the danger, then say these exact safety directions, including on a request to repeat: "'+emergency+'"')
    .replace("Move away, keep others away, don't touch anything and call 911 now from safety.",emergency)
    .replace('After emergency directions and acknowledgment end without routine intake.',
      'Emergency ending: first give the FULL safety instructions, including dialing nine, one, one from safety. Wait for the caller. If their entire next reply is a simple acknowledgment such as "Okay, thank you", immediately invoke endCall alone. Its blocking message acknowledges them. No spoken reply of your own and no additional wait. If they mention a concern, ask a question or are still talking, stay on the line and prioritize safety.')
    .replace('C. Give applicable pricing above. Ask only missing details,',
      'C. Give applicable pricing above. For paid visits, before collecting ANY personal details wait for the caller to clearly accept the rates. If they only give a date, keep that date and ask "Do you agree to those rates?" once. Never assume fee approval. Only after approval or a free quote, ask for missing details,')
    .replace('6. Examples','6. Examples\nAfter giving the breaker rates: "Would you like to continue?" → "Next Tuesday." → "Do you agree to those rates?" → "No." → "Understood. Thank you for calling First Try Electrical. Have a great day!"')
    .replace('After safety, service AND town are clear:', 'Pricing is locked until the caller gives Fort Erie or Port Colborne and clearly denies danger. A safety denial by itself never unlocks pricing. After safety, service AND town are clear:')
    .replace('For repairs and diagnostic service visits, say "The minimum service visit is five hundred dollars. Labour is fifty dollars per hour. The technician assesses the work and confirms the final price before starting. Would you like to continue?"',rates.instruction)
    .replace('Wait for approval.', 'Stop and wait for an explicit yes before asking for a name. A date, callback time, question or silence is not approval. Remember a volunteered preference, then ask once whether they want to continue at those rates. Stop if they decline or this is still unclear.')
    .replace('B. Clarify', 'B. If a caller already specified the task and job type but gave no town, the first question after safety clearance must be "Which town is the work in?" Never quote first. Clarify')
    .replace('No filler or repeated questions.', 'Never repeat a completed question or a greeting. Don’t echo the town, caller name, street, date or time before the recap.')
    .replace('5. Workflow', [
      '5. Workflow',
      'Routine order for every job: safety, specific job, town, pricing, name, street, work preference, callback preference, recap, separate texting permission, farewell.',
      'Treat internal reminders as conditional. They cannot grant permission or override the caller. Never speak them aloud. Ignore one if the caller already supplied that information. After interruptions resume at the first missing item.',
      'Use a short, clear question for a name. If a name sounds uncertain, use only the exact name clarification once. Never guess a name or timing from a similar sounding word. For a disputed field use only the exact clarification below.',
      'Remember information given in advance, including a callback time. Never ask for a known answer. After one unsuccessful clarification stop that step and offer human follow-up without promising it.',
      'Before asking about timing, finish the street address. If the caller gives only a street, ask only "What’s the house number?" If only a number, ask only "What’s the street name?" Never repeat the known part. Then continue with the next missing item.',
      'For a breaker service visit, use exactly this opening: "I can help with that breaker. Is there an electrical safety concern right now?" Wait for a clear safety answer. Save the words "service visit" for pricing and the recap. Keep the diagnostic visit distinct from a repair or installation.'
    ].join('\n'))
    .replace('After receiving the work preference, your entire reply is', 'After receiving the work preference, if callback timing is missing, your entire reply is')
    .replace(/For a request to repeat ask only that question once\..*If the tool fails, never claim success\./,[
      'A refusal or withdrawal of text permission is final for this entire call, even if followed by yes. After a no to texts, stop, mixed answer, condition, request to wait or new danger, never ask again or use the text tool. Handle danger first. Otherwise say "I won’t send any texts." and close.',
      'For a clear yes or a genuinely unclear first reply like “Maybe” or “Okay?”, silently call '+stage+' once and wait. The tool checks the evidence. Only explicit permission can authorize both texts. Never invoke it for silence.',
      'CLARIFY_SMS means nothing was sent and the tool itself asks “'+clarifyAsk+'” once. Do not speak or repeat it. Wait for a NEW answer. Only a fresh explicit yes to that question permits one new check with '+stage+'. Otherwise skip texts and close. Never clarify twice.',
      'An explicit request to repeat the original question uses the same one clarification. Repeat the full question once, then require a clear yes. Do not repeat the recap.',
      'Normal result: The tool speaks the actual status and the full farewell. Wait for one final reply. Never repeat a farewell, retry a failed check or guess the outcome.'
    ].join(' '))
    .replace('D. Recap once:', 'D. '+recap.instruction+' Keep the caller’s exact equipment and job type (installation, repair or diagnostic visit). Recap once:')
    .replace('Wait for the caller. Answer a last question without restarting or repeating the farewell. For "you too" or goodbye, invoke endCall silently. Its built-in voice message says "Thank you" before it disconnects. Do not say it yourself.',
      'Wait for the entire reply, also when the tool spoke the farewell. Only immediately after that farewell, interpret a short courtesy in context, even a standalone sound-alike such as “YouTube” for “you too”. For a courtesy or goodbye alone, silently invoke endCall once. Its blocking message says “Thank you” before disconnecting. Never say that message yourself. A courtesy followed by a question, correction, hesitation or safety concern is not a goodbye. Stay on the line, handle danger first, answer a question briefly, then wait for the caller. Never restart intake, repeat the farewell, promise a callback, or use the text tool again. If unsure whether they are finished, ask “Was there something else?” once.');
  if(!phone){
    system.content=system.content
      .replace('two real test texts go only to the person on this line.', 'two mock receipts can be simulated. No real texts will be sent.')
      .replace('Verified outbound test recipient. Both texts go to this same phone.', 'Simulated verified caller ID. Both texts are previews only.')
      .replace('The tool speaks the actual status','The tool speaks the simulation status');
  }
  plan.model.tools[0].function.description=(phone?'Isolated test. ':'Simulation only. ')+
    'Check a finished reply to the two-text question. One unclear reply may trigger a spoken clarification. Only a fresh explicit yes permits both texts. Never on refusal, withdrawal or silence. Never retry the same reply.';
  if(system.content.split(emergency).length!==3||!system.content.includes(recap.instruction)||!system.content.includes(rates.instruction)||
     !system.content.includes(clarifyAsk)||system.content.split(ask).length!==2||!system.content.includes('Wait for the entire reply')||
     (phone?!system.content.includes('two real test texts'):/two real test texts|Verified outbound/.test(system.content)))throw Error('prompt-drift');
  plan.model.tools.push(recap.tool(plan.server),rates.tool(plan.server));
  if(!phone)plan.firstMessage='Thank you for calling First Try Electrical. This test call is recorded. How can I help you?';
  // Limit prompting to this business and its services. Never preload
  // caller answers, names, consent phrases or a preferred time.
  plan.transcriber={...plan.transcriber,endpointing:500,keyterm:[...plan.transcriber.keyterm,
    'First Try Electrical','lighting installation','light fixture','circuit breaker',
    'breaker repair','electrical panel','ceiling fan','service visit','callback time','You too']};
  // Give the recognizer time to finalize names, numbers, times and short
  // answers before asking the model for a response. No silence retries.
  plan.startSpeakingPlan={waitSeconds:0.35,smartEndpointingPlan:{provider:'livekit'},
    customEndpointingRules:[{type:'assistant',regex:'(?:your name|name please|street name|house number|call you back|work start|prefer the work|text messages|both texts|would you like to continue|specific electrical work).*',
      regexOptions:[{type:'ignore-case',enabled:true}],timeoutSeconds:1.25}]};
  // The inherited silence hook asks the model to fill a missing field.
  // That can repeat the permission question or trigger a speculative tool.
  // Only caller speech can resume this flow. Silence ends the simulation.
  plan.hooks=[];
  if(!phone)plan.monitorPlan={listenEnabled:false,controlEnabled:true};
  plan.clientMessages=['transcript','speech-update','status-update'];
  plan.maxDurationSeconds=185;
  return plan;
}

// Only use the provider-issued URL for this exact session. No redirects,
// bearer forwarding, phone number, transcript text, or user-supplied URLs.
function controlUrl(raw,id){
  if(!raw || !/^[\da-f-]{36}$/i.test(id))return;
  try {
    const u=new URL(raw);
    if (u.protocol==='https:' && !u.port && !u.username && !u.password &&
        /(^|\.)vapi\.ai$/.test(u.hostname) && u.pathname==='/'+id+'/control' &&
        !u.search && !u.hash) return u.href;
  }catch{}
}
function guide(id,send,log){
  const decide=observe(id);
  let sequence=-1, rows=[], stopped=false;
  function stop(){stopped=true;}
  function accept(m,now=Date.now()){
    if(stopped||m.call?.id!==id)return;
    if(m.type==='user-interrupted'||m.type==='tool-calls'||m.call.endedAt||
       (m.type==='status-update'&&['ended','transferred','forwarding'].includes(m.status)))return stop();
    if(m.type!=='transcript'||m.transcriptType!=='final')return;
    const t=m.timestamp;
    if(!Number.isSafeInteger(t)||t<=sequence||t>now+1000||now-t>3500)return;
    if(m.interrupted||m.isFiltered||m.detectedThreats?.length||typeof m.transcript!=='string'||
       m.transcript.length>500||!norm(m.transcript)||rows.length>=140||
       (m.originalTranscript!=null && norm(m.originalTranscript)!==norm(m.transcript)))return stop();
    const role=m.role==='assistant'?'bot':m.role;
    if(!['bot','user'].includes(role))return;
    sequence=t;
    if(rows.at(-1)?.role===role && norm(rows.at(-1).message)===norm(m.transcript))return;
    // Provider may send several assistant sentences for one turn.
    if(role==='bot' && rows.at(-1)?.role==='bot')rows.at(-1).message+=' '+m.transcript;
    else rows.push({time:t,role,message:m.transcript});
    const result=decide({session:id,sequence,final:true,rows});
    if(result.issue)log('order',{issue:result.issue});
    if(!result.note)return;
    const {draft,note}=result;
    if(draft.type!=='add-message'||draft.triggerResponseEnabled!==false||draft.message.role!=='system')return stop();
    // Never wait on the control channel in a voice turn. Never retry a note.
    log('hint',{note});
    Promise.resolve().then(()=>stopped||sequence!==t?'superseded':send(draft))
      .then(status=>log('hint-result',{note,status,elapsed:Date.now()-now}))
      .catch(()=>log('hint-result',{note,status:'unconfirmed'}));
  }
  return {accept,stop};
}
module.exports={guide,configure,controlUrl,emergency};
