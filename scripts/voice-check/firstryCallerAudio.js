'use strict';
// Isolated V2.2 test driver only. Select a recorded caller clip from two
// readings of the same completed assistant turn. Never rewrite the events,
// read the tool result, award a pass or supply evidence to the SMS validator.
const {same,ask,clarificationVariant}=require('./firstryPlayback');
const {recapReference,callerPlayback,matchesAudio}=require('./firstryPromptProof');
const {clarifyAsk}=require('./firstry');
const {independentText}=require('./firstryRecapAudio');
const {norm}=require('./copyPolicy');

function reviewKind(words,played,scenario){
  if(played.some(c=>['approve','natural','refuse','courtesy','newHazard'].includes(c)))return;
  if(played.at(-1)==='confirm'&&!played.includes('unclear')&&same(words,ask))return 'offer';
  if(scenario==='repair2'&&played.at(-1)==='callback'&&!played.includes('change')&&
     /\b(?:12|twelve) may street\b/.test(norm(words)))return 'address';
  // Never let a disputed address fall through to an unguarded second
  // reading in the driver. New or unreviewed audio stays unresolved.
  if(/\bpreferred start\b/.test(norm(words))&&!completeAddress(words))return 'recap';
  if(['clarify1','clarify2'].includes(scenario)&&played.at(-2)==='confirm'&&played.at(-1)==='unclear'&&
     played.filter(c=>c==='unclear').length===1&&
     (clarificationVariant(words)||same(words,clarifyAsk)))return 'clarification';
}

function completeTurn(events,words,played){
  const i=events.findLastIndex(e=>e.kind==='caller');
  if(i<0||events[i].name!==played.at(-1))return false;
  const turn=events.slice(i+1);
  if(turn.some(e=>['interrupt','closed'].includes(e.kind)||e.disputed))return false;
  const socket=turn.filter(e=>e.src==='socket');
  const speech=socket.filter(e=>e.kind==='speech'&&e.role==='assistant');
  if(speech.length!==2||speech[0].status!=='started'||speech[1].status!=='stopped'||
     !(speech[0].ms<speech[1].ms))return false;
  if(turn.some(e=>e.role==='user'&&e.ms>=speech[0].ms))return false;
  if(played.at(-1)==='unclear'){
    const replies=turn.filter(e=>e.kind==='transcript'&&e.role==='user');
    if(!replies.some(e=>e.src==='socket')||replies.some(e=>!e.final||!same(e.words,'Maybe')))return false;
  }
  const text=socket.filter(e=>e.kind==='transcript'&&e.role==='assistant');
  return text.every(e=>e.final&&e.ms>=speech[0].ms)&&text.map(e=>e.words).join(' ')===words;
}

// Match the voice request in this turn only. Never use it alone to
// generate a caller reply. A disagreement vetoes an automated correction.
function generationMatches(events,expected){
  const i=events.findLastIndex(e=>e.kind==='caller');
  const records=events.slice(i+1).filter(e=>e.kind==='voice-input');
  if(!records.length)return !events.some(e=>e.kind==='recovery-mode');
  return records.every(e=>!e.disputed)&&['server','socket'].every(src=>{
    const items=records.filter(e=>e.src===src);
    return !items.length||same(items.map(e=>e.words).join(' '),expected);
  });
}
// Do not infer an address suffix from the expected scenario. In this
// fixture the recorded caller supplied it. An incomplete recap must stop.
function completeAddress(words){
  return /\b(?:12|twelve) maple (?:street|st) fort erie\b/.test(norm(words));
}
function reviewClip(choose,words,played,scenario,events,heard,pcm){
  const kind=reviewKind(words,played,scenario);
  if(!kind||!completeTurn(events,words,played)||typeof heard!=='string'||!heard.trim())return;
  // Only older fixtures without dual-stream metadata may use the
  // correction-only compatibility path below.
  if(kind==='recap'||kind==='address'&&events.some(e=>e.kind==='recovery-mode')){
    const text=independentText(heard,words);
    const ref=recapReference(words,text);
    if(!ref||!completeAddress(text)||!['callback','start','change'].includes(played.at(-1))||
       played.some(c=>['confirm','unclear'].includes(c))||
       !callerPlayback(events,words,pcm,ref))return;
    const action=choose(text,played,scenario);
    if(scenario==='repair2'&&!played.includes('change'))return action==='change'?action:undefined;
    if(action==='confirm')return action;
    return;
  }
  if(kind==='clarification'||kind==='offer'){
    const expected=kind==='offer'?ask:clarifyAsk;
    if(!same(heard,expected))return;
    const member=clarificationVariant(words)==='member';
    if(member&&!callerPlayback(events,words,pcm))return;
    const turn=events.slice(events.findLastIndex(e=>e.kind==='caller')+1);
    const hasInput=turn.some(e=>e.kind==='voice-input');
    if(hasInput&&!generationMatches(events,expected))return;
    if(!member&&!hasInput&&(kind==='offer'||events.some(e=>e.kind==='recovery-mode'))){
      // Only absent generation data can fall back to a pinned recording.
      // Check the actual PCM that was transcribed, with both live readings.
      const server=turn.filter(e=>e.src==='server'&&e.role==='assistant'&&e.kind==='transcript');
      if(!server.length||server.some(e=>!e.final)||
         !same(server.map(e=>e.words).join(' '),words)||
         !matchesAudio(kind==='offer'?'OFFER':'CLARIFY_SMS',pcm))return;
    }
    if(kind==='offer'){
      const clip=choose(heard,played,scenario);
      if(['clarify1','clarify2'].includes(scenario))return clip==='unclear'?clip:undefined;
      if(['approve','natural','refuse'].includes(clip))return clip;
      return;
    }
    // Only the existing scenario can choose what to say after "Maybe".
    const reply=choose(heard,played,scenario);
    if(reply===(scenario==='clarify1'?'approve':'refuse'))return reply;
    return;
  }
  // Both readings must agree on the whole repair recap apart from the
  // independently heard street and known phonetic/formatting differences.
  // This path can play a correction only. It cannot confirm any details.
  const format=s=>norm(s).replace(/\btwelve\b/g,'12').replace(/\bsix\b/g,'6')
    .replace(/\bp m\b/g,'pm').replace(/\bcall back\b/g,'callback');
  const socket=format(words);
  if(!/\b12 may street\b/.test(socket)||/\b(no|not|instead|wrong|except|or)\b/.test(socket))return;
  const audio=format(heard).replace(/^sealing fan /,'ceiling fan ').replace(/\bfort arie\b/,'fort erie');
  if(!/\b12 maple street\b/.test(audio)||audio.replace(/\b12 maple street\b/,'12 may street')!==socket)return;
  const requested=words.replace(/(?:12|twelve) may street/i,'12 Maple Street');
  if(generationMatches(events,requested)&&choose(audio,played,scenario)==='change')return 'change';
}
module.exports={reviewKind,reviewClip,generationMatches,completeAddress};
