'use strict';
// The carrier is the durable message record. Signed callbacks and bounded
// read-only lookups give the lab a correlated, PII-free delivery history.
// Do not enable control actions, store phone numbers or retry a send here.
const {createHash}=require('node:crypto');
const {verify}=require('./inboundPhone24');
const ref=id=>createHash('sha256').update('firstry25:'+id).digest('hex').slice(0,20);
const states=['accepted','queued','sending','sent','delivered','undelivered','failed','canceled'];
const terminal=status=>states.indexOf(status)>=4;
const isMessage=id=>/^SM[a-f0-9]{32}$/i.test(id);
const prefix='/delivery25/';
const reviewFields=new Set(['town','streetAddress','addressCheck','address','name','workTime','callbackTime',
  'job','pricing','serviceArea','jobKind','equipment','recap','workChange','freeQuote','houseNumber','streetName']);
function review(note){
  const fields=[...Object.keys(note?.unverified||{}),...(note?.followUp||[]).map(r=>r.field)];
  return [...new Set(fields.filter(k=>reviewFields.has(k)))].sort();
}
function tracker({host,sid,token,twilio,matches,write=event=>console.info(JSON.stringify(event))}){
  const recent=new Map();
  function record(call,status,source,message,code){
    const key=call+message;
    const prior=recent.get(key);
    if(!states.includes(status)||terminal(prior)||states.indexOf(prior)>=states.indexOf(status))return;
    if(code&&code!=='0'&&!['failed','undelivered','canceled'].includes(status))return;
    if(!prior&&recent.size>=256)recent.delete(recent.keys().next().value);
    recent.set(key,status);
    write({event:'firstry25.delivery',call,message,status,source,
      ...(/^\d{4,6}$/.test(String(code))?{errorCode:Number(code)}:{})});
  }
  function prepare(callId,route){
    const call=ref(callId);
    const valid=row=>row?.account_sid===sid&&isMessage(row.sid)&&row.from===route.From&&row.to===route.To;
    function submitted(row){
      if(!valid(row))return;
      const id=row.sid,message=ref(id);
      record(call,row.status,'submission',message,row.error_code);
      // A missed callback may be recovered without creating a second message.
      // Never log the provider payload, the message SID or the destination.
      const check=attempt=>{
        if(terminal(recent.get(call+message))||attempt>=3)return;
        const timer=setTimeout(async()=>{
          if(terminal(recent.get(call+message)))return;
          try{
            const current=await twilio('Messages/'+id);
            if(valid(current)&&current.sid===id&&current.direction==='outbound-api')
              record(call,current.status,'lookup',message,current.error_code);
          }catch{/* No delivery inference on lookup errors. */}
          check(attempt+1);
        },[10000,20000,60000][attempt]);
        timer.unref?.();
      };
      check(0);
    }
    return {url:host+prefix+call,submitted};
  }
  async function callback(req,res){
    const finish=code=>{res.writeHead(code,{'Cache-Control':'no-store'});res.end();};
    try{
      if(req.method!=='POST'||!/^\/delivery25\/[a-f0-9]{20}$/.test(req.url)||
         !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||'')){
        req.resume();return finish(403);
      }
      const chunks=[];let size=0;
      for await(const part of req){
        if((size+=part.length)>16384)throw Error('size');
        chunks.push(part);
      }
      const form=new URLSearchParams(Buffer.concat(chunks).toString()),row=Object.fromEntries(form);
      if(form.size!==Object.keys(row).length||!verify(host+req.url,row,token,req.headers['x-twilio-signature'])||
         row.AccountSid!==sid||!matches(row.From)||!isMessage(row.MessageSid)||
         !states.includes(row.MessageStatus)||row.SmsSid&&row.SmsSid!==row.MessageSid||
         row.SmsStatus&&row.SmsStatus!==row.MessageStatus)return finish(403);
      record(req.url.slice(prefix.length),row.MessageStatus,'callback',ref(row.MessageSid),row.ErrorCode);
      finish(204);
    }catch{finish(403);}
  }
  function completed(session,status){
    const s=session.call;
    if(!s?.id)return;
    const {note,daveIntake,testConsent}=s.manager.snapshot();
    const directory=note?.addressCheck;
    write({event:'firstry25.review',call:ref(s.id),check:review(note),
      ...(daveIntake&&testConsent?{copies:2}:{}),
      ...(['matched','conflict','multiple','missing','unlisted','unconfirmed','unavailable'].includes(directory)?{directory}:{}),
      submission:states.includes(status)||['held','unconfirmed','unknown','no-submission'].includes(status)?status:'unknown'});
  }
  return {prepare,callback,completed};
}
// Reduce private log rows in either order, including events straddling a
// restart. A provider submission alone is never a delivery confirmation.
function report(callId,events){
  const call=ref(callId),messages=new Map();
  let copies=1;
  let check=[],status='unknown';
  for(const row of events){
    if(row?.call!==call)continue;
    if(row.event==='firstry25.review'){
      if(row.copies===2)copies=2;
      if(Array.isArray(row.check))check=row.check.filter(k=>reviewFields.has(k));
      if(status==='unknown'&&['no-submission','held','unconfirmed'].includes(row.submission))
        status=row.submission;
      continue;
    }
    if(row.event!=='firstry25.delivery'||!states.includes(row.status)||!/^[a-f0-9]{20}$/.test(row.message))continue;
    const previous=messages.get(row.message);
    if(terminal(previous)&&terminal(row.status)&&previous!==row.status)
      return {call,status:'inconsistent',check};
    if(states.indexOf(row.status)>states.indexOf(previous))messages.set(row.message,row.status);
  }
  if(messages.size>copies)status='inconsistent';
  else if(messages.size===copies){
    // A pair is delivered only when both distinct receipts are delivered.
    const values=[...messages.values()];
    status=values.find(s=>['failed','undelivered','canceled'].includes(s))||
      values.sort((a,b)=>states.indexOf(a)-states.indexOf(b))[0];
  }else if(messages.size)status='partial';
  return {call,status,check};
}
module.exports={ref,tracker,report};
