'use strict';
// The server chooses the stage. A bot transcript is evidence of the subject
// spoken, never a second script to enforce or a way to select a new stage.
const {norm}=require('./copyPolicy');
const {same}=require('./firstryPlayback');
const {freeQuoteMatches}=require('./firstryQuoteCheck');
const bot=r=>['assistant','bot'].includes(r.role);
const said=r=>r.message??r.content;

// Vapi can split one spoken turn into fragments. Don't merge across a
// caller, an earlier question, a gap, or conflicting transcript metadata.
function speechTurns(raw,protect=false){
  const out=[];
  for(const r of raw){
    if(!bot(r)&&r.role!=='user')continue;
    const p=out.at(-1);
    const fragment=x=>(!protect||!x.interrupted&&!x.isFiltered&&!x.detectedThreats?.length)&&
      x.originalTranscript==null&&x.metadata?.llmConsumedTranscript==null&&
      !(x.message!=null&&x.content!=null&&x.message!==x.content)&&typeof said(x)==='string';
    // The old idle hook was a complete utterance, even when it ended
    // just before the re-asked question. Keep both turns countable.
    if(p&&bot(p)&&bot(r)&&fragment(p)&&fragment(r)&&!said(p).includes('?')&&
       !(protect&&require('./firstryRetry22').idle(said(p)))&&
       r.time>=p.endTime-100&&r.time-p.endTime<1800&&r.endTime>p.endTime){
      out[out.length-1]={role:'bot',message:said(p)+' '+said(r),time:p.time,endTime:r.endTime};
    }else out.push(r);
  }
  return out;
}
const canonical=s=>norm(s).replace(/\b([ap]) m\b/g,'$1m')
  .replace(/\b(?:installation|installing|installed)\b/g,'install')
  .replace(/\b(?:repairing|repairs)\b/g,'repair')
  .replace(/\b(?:street|st)\b/g,'st').replace(/\b(?:road|rd)\b/g,'rd')
  .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,
    word=>String('zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(word)));
function recapMatches(actual,facts){
  const s=canonical(actual);
  if(!/\b(correct|right|accurate|confirm|sound good|got that|all good)\b/.test(s)||
     /\b(?:no|not|instead|except|or|text\w*|sms|booked|scheduled|price|dollars?|wrong)\b/.test(s))return false;
  const wrap=x=>' '+x+' ';
  const values=facts.map(canonical);
  if(!values.every(x=>wrap(s).includes(wrap(x))))return false;
  const [, , ,city,start,callback]=values;
  const starts=s.search(/\b(?:start|begin|work date|work on|work for)\b/);
  const calls=s.search(/\b(?:callback|call back|call you|reach you|contact you)\b/);
  if(starts<0||calls<0||!wrap(s.slice(starts,calls>starts?calls:undefined)).includes(wrap(start))||
    !wrap(s.slice(calls,starts>calls?starts:undefined)).includes(wrap(callback)))return false;
  if(/\b(?:fort erie|port colborne|welland|fonthill|niagara falls|st catharines)\b/.test(s.replace(city,'')))return false;
  // A conflicting time, number or day cannot be hidden by repeating the right value.
  let rest=wrap(s);
  for(const v of values)rest=rest.replace(wrap(v),' ');
  return !/\b(?:\d+|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next|tomorrow|today|pm|am)\b/.test(rest);
}
const topics=[
  ['callbackTime',/\b(?:call ?back|call you|reach you|contact you|phone you|ring you)\b/],
  ['workTime',/\b(?:start|begin|started|done|scheduled)\b/],
  ['streetAddress',/\b(?:address|street|house number|road name|street number)\b/],
  ['name',/\b(?:name|speaking (?:to|with)|who is (?:calling|this))\b/],
  ['town',/\b(?:town|city|municipality|area|location)\b/],
  ['task',/\b(?:work|job|electrical|project|service|repair|install\w*|help)\b/]
];
function ordinaryQuestion(field,actual){
  const s=norm(actual);
  if(!s||/\b(?:dollars?|rates?|charge|costs?|quotes?|prices?|free|safety|danger|911|texts?|messages?|sms|permission|goodbye|correct|continue|proceed|hourly|per hour)\b/.test(s)||
     /\$|\?.+\?/.test(actual))return false;
  if(field==='opening')return true;
  if(field==='task'&&/\b(?:what|which|describe|tell)\b.*\b(?:work|job|service|project|help)\b/.test(s)&&!/\b(?:when|where|time|day|town|name|address)\b/.test(s))return true;
  const topic=topics.find(([,re])=>re.test(s))?.[0];
  if(field==='streetName'||field==='houseNumber')return topic==='streetAddress';
  return topic===field;
}
const free='We offer a free quote for new installations.';
// The handset ASR can render a single stored house number as "2 80".
// Join only spaces between digits at the address position. Require the
// entire issued recap to match afterwards. Never rewrite caller input.
function splitNumberMatches(actual,expected,address){
  const number=address?.match(/^(\d+) [a-z]/i)?.[1];
  if(!number||!expected.includes(' at '+address+','))return false;
  const joined=actual.replace(/\bat[ \t]+(\d+(?:[ \t]+\d+)+)(?=[ \t]+[a-z])/i,
    (raw,groups)=>groups.replace(/[ \t]/g,'')===number?'at '+number:raw);
  return joined!==actual&&same(joined,expected);
}
function validQuestion(state,actual,expected,clarifying,facts,handset=false){
  if(typeof actual!=='string')return false;
  if(same(actual,expected))return true;
  if(state==='safety')return !/\b(?:no|not|safe to|text|sms|price|cost|rates|dollars)\b/.test(norm(actual))&&
    !(/\?.+\?/.test(actual))&&
    /\b(?:is there|are there|do you have|are you (?:seeing|experiencing)) (?:an? |any )?(?:electrical )?(?:safety concerns?|safe concern|immediate danger|danger|safety issues?)(?: right now| now| at the moment| currently)?$/.test(norm(actual));
  if(state==='recap')return (handset&&splitNumberMatches(actual,expected,facts?.[2]))||
    recapMatches(actual,facts);
  if(expected.startsWith(free)){
    if(state==='name'&&freeQuoteMatches(actual))return true;
    const words=actual.trim().split(/\s+/);
    return words.some((_,i)=>freeQuoteMatches(words.slice(0,i).join(' '),true)&&ordinaryQuestion(state,words.slice(i).join(' ')));
  }
  return ordinaryQuestion(state==='resolve'?clarifying:state,actual);
}
module.exports={speechTurns,validQuestion,free};
