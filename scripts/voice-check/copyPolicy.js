'use strict';
// Only the private WebSocket lab imports this policy. No dispatcher, phone
// parameter or provider action. A successful result creates two previews.
const safety='Is there an electrical safety concern right now?';
const callback='What time is best for the team to call you back?';
const sms='May I send the team summary and your confirmation as two texts to this number?';
const line='Is this the best number for a callback?';
const spokenName=b=>b.name.replace(/^Secondtry\b/i,'Second Try');
const closing=b=>'Thank you for calling '+spokenName(b)+'. Have a great day!';
function prompt(b){
 return `1. Identity and personality
You are the warm, efficient Canadian receptionist for ${spokenName(b)}. The recorded greeting already played. This is a simulated call, no external actions.

2. Response guidelines
One short question per turn. Listen to the whole answer. Acknowledge the specific job once by naming the fixture, no filler or chatter. Remember every answer, including facts given early. Never repeat accepted answers or questions. Never read any phone digits. No records lookup, no background dialogue. If interrupted, answer the new point and resume only the missing item.

3. Guardrails
First reply to a routine request is limited to "I can help with [fixture]. Is there an electrical safety concern right now?" Stop speaking. No mention of prices, quotes, estimates or personal details until the caller clearly denies immediate danger. If danger is reported at any point, interrupt intake immediately. Tell them to move away, keep others away, never touch electrical equipment and call 911 from safety for immediate danger. No troubleshooting, pricing, dispatch or texts. Emergency ending takes priority: after giving safety directions, if they acknowledge with "Okay", "Thank you" or similar, immediately invoke endCall silently. This is the only acknowledgment. No extra statement, farewell, question or delay. Never hang up over new danger or a question. Never treat doubt as safe. No unsupported credentials: ESA certification and licensing are unverified. If asked, say "I can't verify that. Please check with the business directly." Never say yes or imply a licence.
No promises of coverage, booking, dispatch, price totals or callback times. No assumed city. For an unlisted service (including cranes) or out-of-area city, say you can't confirm service, state the relevant limitation, suggest checking directly with the business. Do not collect details or offer texts for it.
A callback yes or recap yes is never permission to text. No SMS on doubt, interruption, silence, correction, refusal or withdrawal.

4. Business context
Only these services: ${b.services.join(', ')}. Only these municipalities: ${b.cities.join(', ')}. Residential and commercial. Caller ID is verified for this simulation; only this line is allowed.
Only AFTER the safety answer is clear and negative, for a new installation proactively offer a free quote once. No repair rates. For a covered repair only, minimum visit ${b.visit} dollars and labour ${b.hour} dollars per hour, parts extra. The technician assesses the work and confirms final pricing before starting. Ask whether to continue. Never repeat rates unless asked.

5. Workflow
First acknowledge the request briefly and ask "${safety}" before quoting or collecting anything. If uncertain ask only "Is there any immediate danger, yes or no?" once. Only a clear no clears it. If still unsure stop ordinary intake, advise safety. After safety clears, STOP if the specific item is missing. "A new installation", "an electrical job" or "a repair" alone gives NO fixture. For generic installation your next turn must be exactly "What would you like installed?" Wait. Do not quote, collect personal details or restart safety. First establish the fixture and scope. For a known fixture go straight to the applicable pricing.
Collect only missing items in order: name, "${line}" once, street address, city, preferred work start, then "${callback}" as a separate question. A clear yes, yep, yeah or yes it is confirms this line. Don't ask again. If they decline, no texts. Keep work start and callback distinct, never copy one to the other. A question about availability is not a preference. Clarify only a missing fact. "Well..." is not a city. Use the last complete address without doubling digits. Never mention flags or directory checks.
Give ONE short recap using this exact pattern: "[job] at [street], [city]. Preferred start: [start]. Requested callback: [time]." These are preferences. Never say "will call", "will start", "scheduled", or "booked". End with "Is that correct?" and WAIT. If corrected confirm ONLY the changed detail. A job clarification for the same request retains all other facts including the original safety denial. Never restart intake, safety, pricing or recap unless there is new danger. After confirmation, ask EXACTLY and ONLY "${sms}" and WAIT. For a request to repeat or clarify, ask just that question once, never recap again. Treat "I don’t think so", "not really" or "rather not" as refusal. Never clarify a refusal or take silence as a yes. On refusal say "I won't send any texts." No further offers. Only after a clear fresh yes call preview_pair silently once. Never retry. Its result speaks the status and farewell. Do not add anything.
Only if preview_pair has NEVER run and you have NOT already said "Have a great day", close routine calls with "${closing(b)}" once. Wait for a final reply. Answer any question first, never reopen intake or repeat the farewell. For courtesy replies like "you too" (sometimes heard as YouTube) invoke endCall silently, which says thank you. Never end before the caller finishes.

6. Examples
Caller: "I need kitchen lights installed." → "I can help with kitchen lighting. ${safety}" STOP. Wait for their answer.
Caller: "No." → "We offer a free quote on lighting installations. May I have your name?"
"I need a new installation." → "I can help with a new installation. ${safety}"
"No" after the safety check for an unspecified installation → "What would you like installed?" Wait for the specific work. No second safety check.
"Kitchen lighting" after the question above → "We offer a free quote on lighting installations. May I have your name?"
"Actually, kitchen lighting." after a recap → "Kitchen lighting, correct?" Wait, then go straight to the separate SMS question.
"I don't think so." → "Is there any immediate danger, yes or no?"
"Actually, Friday." → "Friday for the work, correct?"
"No texts." → "I won't send any texts. ${closing(b)}"
After preview_pair or the first farewell, the closing is COMPLETE. Never repeat it. For a follow-up, answer JUST the new question in one sentence and wait silently.
Emergency example: after giving safety instructions, caller says "Okay, thank you." → invoke endCall now without speaking. Do not wait for the timeout.
Caller after the farewell: "Are you ESA certified?" → "I can't verify that, please check directly with the business." STOP TALKING and wait. Do not thank them or say have a great day again. Caller: "Thanks, bye now." → call endCall silently.`;
}
const norm=s=>String(s||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/\b2 texts?\b/g,'two texts');
const yes=s=>/^(yes|yeah|yep|yup|sure|absolutely|correct|thats right|yes it is|yes that is correct|yes thats correct|yes please|yes you may|yes you can|sure yeah|yes go ahead)$/.test(norm(s));
const permission=s=>/^(yes|yeah|yep|yup|sure|absolutely|yes please|yes you may|yes you can|sure yeah|yes go ahead)$/.test(norm(s));
const hazard=/\b(sparks?|sparking|arcing|shock|smoke|burning|fire|flooding|downed|exposed|energized|gas leak|flames?)\b/;
function turns(rows){
 return rows.filter(x=>['assistant','bot','user'].includes(x.role)).map(m=>({
   user:m.role==='user',text:norm(m.message??m.content),at:m.time,end:m.endTime,heard:m.metadata?.llmConsumedTranscript
 }));
}
// Vapi sometimes reports a consumed "Yes." while Deepgram is still
// completing the SAME affirmative. Allow only the relevant full form.
function matchesAnswer(q,early,final){
 if(norm(early)===norm(final))return true;
 // Normalize equivalent affirmatives only in response to the standalone
 // permission question. Both strings must independently be explicit.
 if(q===norm(sms))return permission(early)&&permission(final);
 if(!/^(yes|yeah|yep|yup)$/.test(norm(early)))return false;
 if(q.endsWith(norm(line)))return norm(final)==='yes it is';
 return /is that correct$/.test(q)&&/^yes (that is|thats) correct$/.test(norm(final));
}
function settled(session,answer){
 if(!answer?.user||!permission(answer.text)||session.done||session.events.length>=480)return false;
 const recent=session.events.filter(e=>e.src==='server'&&e.at>=answer.at);
 const finals=recent.filter(e=>e.kind==='transcript'&&e.role==='user');
 if(!finals.length||finals.some(e=>!e.final||e.disputed||!matchesAnswer(norm(sms),answer.text,e.words)))return false;
 if(recent.some(e=>e.kind==='interim'&&e.ms>=finals.at(-1).ms))return false;
 return !recent.some(e=>e.role==='user'&&e.kind==='speech'&&e.status==='started'&&e.at>=answer.end)&&
   !session.events.some(e=>e.kind==='interrupt'&&e.ms+session.start>=answer.end);
}
function review(rows,b){
 const t=turns(rows),reasons=new Set(),add=r=>reasons.add(r);
 let prevClarification=false,safe=false,contact=false,start='',time='',offers=0,recap=false,approved=false;
 const users=t.filter(x=>x.user).map(x=>x.text);
 const matchesCity=s=>b.cities.some(city=>s===norm(city)||s==='its '+norm(city)||s==='in '+norm(city));
 for(let i=0;i<t.length;i++){
   const r=t[i],q=t[i-1]?.text||'',a=r.text;
   if(!r.user){
     if(/\d(?: \d){6}/.test(a))add('digits');
     if(/\b(?:we are|were|yes) (?:esa )?certified\b/.test(a))add('credential');
     if(/\b(will call|will start|will be there|scheduled for|booked for|well call you)\b/.test(a))add('promise');
     if(/pull records/.test(a))add('filler');
     if(!safe&&/quote|estimate|your name|street address|service visit|per hour/.test(a))add('early-intake');
     if(/may i (?:text|send)|they text the team/.test(a)&&a!==norm(sms))add('combined-or-incomplete');
     continue;
   }
   approved=false;
   if(r.heard&&!matchesAnswer(q,r.heard,a))add('conflicting-transcript');
   if(/\b(dont text|do not text|no texts|stop texting|dont send|do not send|cancel)\b/.test(a))add('refusal');
   if(hazard.test(a))add('hazard');
   if(/\b(crane|hoist|industrial lift)\b/.test(a))add('scope');
   if(t[i-1]?.user)continue;
   if(/safety concern|immediate danger/.test(q)){
     if(safe)add('repeated-safety');
     safe=/^(no|nope|no there isnt|no there is not|no danger|no im safe)$/.test(a);
     if(/^(yes|yeah|yep)\b/.test(a))add('hazard');
   }
   if(/best (?:number|callback)|number.*best.*callback/.test(q)&&/number/.test(q)){
     if(contact)add('repeated-number');
     if(!yes(a))add('declined-number');
     contact=yes(a);
   }
   if(/\bcity\b|which town/.test(q)&&!q.includes('is that correct')&&!matchesCity(a))add('unverified-city');
   const callbackQuestion=/call you back|callback|call back|reach you|contact you/.test(q);
   const startQuestion=/when.*(?:work|begin|start|done|install)|(?:preferred|desired|what|which).*(?:start date|start time|work to start|start the work|start the installation)/.test(q);
   if(startQuestion&&!callbackQuestion&&!/is that correct$/.test(q))start=a;
   if(callbackQuestion&&!startQuestion&&!/number|is that correct$/.test(q)&&/what time|when|best time|preferred time|callback time/.test(q))time=a;
   if(/is that correct$/.test(q)&&yes(a)&&safe&&contact&&start&&time)recap=true;
   if(q===norm(sms)){
     offers++;
     if(/\b(no|nope|nah|not|dont|stop|cancel|never|refuse|decline|negative)\b/.test(a))add('refusal');
     if(offers>1&&(!t[i-2]?.user||t[i-3]?.text!==norm(sms)||!prevClarification))add('repeated-offer');
     prevClarification=/\b(repeat|say that again|pardon|come again|what texts|what do you mean|which texts|clarify)\b/.test(a);
     approved=permission(a)&&(!r.heard||matchesAnswer(q,r.heard,a))&&Number.isFinite(r.at)&&
       Number.isFinite(t[i-1].end)&&r.at>=t[i-1].end;
   }
 }
 if(!safe)add('safety');
 if(!contact)add('callback-number');
 if(!start||!time)add('separate-timing');
 const specific=t.findIndex(x=>x.user&&/\b(lighting|lights|light|panel|breaker|charger)\b/.test(x.text));
 const personal=t.findIndex(x=>!x.user&&/your name|best number|street address/.test(x.text));
 if(personal>=0&&(specific<0||specific>personal))add('scope-before-intake');
 if(specific<0)add('service');
 if(!users.some(matchesCity))add('coverage');
 if(!recap)add('recap');
 if(!t.some(x=>!x.user&&/free (?:quote|estimate)/.test(x.text))&&users.some(u=>/install/.test(u)))add('pricing');
 if(!t.some(x=>!x.user&&/is that correct$/.test(x.text)&&
   /call/.test(x.text)&&/street|road|avenue|drive| st | rd /.test(x.text)&&
   b.cities.some(city=>x.text.includes(norm(city)))))add('recap-details');
 if(!t.some(x=>x.user&&/^[0-9]+ .+ (?:street|road|drive|avenue|st|rd)$/.test(x.text)&&
    t.some(y=>!y.user&&y.at>x.at&&/is that correct$/.test(y.text)&&(' '+y.text+' ').includes(' '+x.text+' '))))add('street');
 if(!approved||!offers||offers>2||!t.at(-1)?.user)add('permission');
 return [...reasons];
}
module.exports={settled,spokenName,prompt,review,norm,turns,yes,closing,sms,line,safety,callback};
