'use strict';
const {gunzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');
const {inspectIntake,streetAnswer}=require('./location');
const {vocabulary}=require('./speechProfile');
const digest=x=>createHash('sha256').update(x).digest('hex');
function loadDirectory(c,compressed) {
  if(!c.directory)return null;
  const bytes=Buffer.from(compressed||'','base64');
  if(!bytes.length||bytes.length>400000||digest(bytes)!==c.directory)throw Error('directory mismatch');
  const book=JSON.parse(gunzipSync(bytes,{maxOutputLength:2e6}));
  if(!Array.isArray(book.cities)||!book.cities.length||book.cities.some(n=>!Object.hasOwn(book.index,n)))throw Error('missing places');
  const keyterm=vocabulary(c.profile,book);
  if(!keyterm.length||JSON.stringify(keyterm)!==JSON.stringify(c.speech.keyterm))throw Error('profile mismatch');
  return book;
}
// A tool event is allowed only to check the submitted details for the
// active private call. It cannot access the operator's SMS or control path.
function checkEvent(event,c,id,book){
  const m=event?.message,call=m?.call;
  if(!book||!id||m?.type!=='tool-calls'||call?.id!==id||call.assistantId!==c.assistant||
    call.phoneNumberId!==c.phone||call.type!=='outboundPhoneCall')throw Error('unbound intake');
  const tools=m.toolCallList||m.toolCalls;
  if(!Array.isArray(tools)||tools.length!==1)throw Error('unexpected count');
  const tool=tools[0],fn=tool?.function;
  const final=c.fastClose===true && !!c.stage && fn?.name===c.stage;
  if(!/^[\w-]{1,150}$/.test(tool?.id||'')||(!final&&fn?.name!==c.check))throw Error('wrong tool');
  const args=typeof fn.arguments==='string'?JSON.parse(fn.arguments):fn.arguments;
  if(!args||typeof args!=='object'||Array.isArray(args))throw Error('wrong arguments');
  const check=inspectIntake(final?args:streetAnswer(args,m.artifact?.messages),book);
  // No provider actions here. The signed post-call operator independently
  // verifies review, safety, consent, corrections, expiry and suppression.
  const result=final?{ready:check.ready===true && (args.requestType==='message'||args.workDetailsConfirmed===true)
    && !('rawPhoneNumber' in args || 'callbackNumber' in args),actionAttempted:false}:check;
  return {results:[{toolCallId:tool.id,result:JSON.stringify(result)}]};
}
module.exports={loadDirectory,checkEvent};
