'use strict';
// Only pending Testone intake requests retain speech; nothing is cached while idle.
// This cannot grant SMS permission or change recipients.
const crypto=require('node:crypto');
const {isTargetCall}=require('./testoneTextConsent');
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function identity(call){return isTargetCall(call)&&typeof call.id==='string'&&call.id.length>0&&call.id.length<=180&&/^\+[1-9]\d{7,14}$/.test(call.customer?.number||'')?hash([call.id,call.assistantId,call.phoneNumberId,call.customer.number]):null;}
function spoken(rows){if(!Array.isArray(rows)||rows.length>1000)return null;const out=[];let bytes=0;for(const r of rows){if(!['bot','assistant','user'].includes(r?.role))continue;const text=r.message??r.content;if(r.message!=null&&r.content!=null&&r.message!==r.content)return null;if(typeof text!=='string'||(bytes+=text.length)>128000)return null;out.push({role:r.role==='bot'?'assistant':r.role,text,time:r.time,endTime:r.endTime});}return out;}
function createTimingHistory({waitMs=5000,now=Date.now}={}){
 if(!Number.isInteger(waitMs)||waitMs<0||waitMs>5000)throw Error('Invalid wait');const pending=new Map();
 function observe({authenticated,message}){
  const key=authenticated===true&&identity(message?.call),listeners=key&&pending.get(key);if(!listeners)return false;
  if(!['conversation-update','transcript'].includes(message.type)||message.type==='transcript'&&message.transcriptType!=='final'||!Number.isSafeInteger(message.timestamp)||now()-message.timestamp>60000||message.timestamp-now()>5000)return false;
  const rows=message.artifact?.messages??message.messages,projection=spoken(rows);
  if(message.artifact?.messages&&message.messages&&hash(projection)!==hash(spoken(message.messages)))return false;
  const finalUserHash=message.type==='transcript'&&message.role==='user'&&message.transcriptType==='final'&&typeof message.transcript==='string'?hash(message.transcript):null;
  if(!projection&&!finalUserHash)return false;
  for(const listener of [...listeners])listener({rows,projection,finalUserHash,timestamp:message.timestamp});return true;
 }
 async function wait({authenticated,message}){
  const key=authenticated===true&&identity(message?.call),original=spoken(message?.artifact?.messages);
  if(!key||!original?.length||original.at(-1).role!=='assistant'||!Number.isSafeInteger(message.timestamp)||now()-message.timestamp>60000||message.timestamp-now()>5000||!pending.has(key)&&pending.size>=16)return message;
  const question=original.at(-1);if(![question.time,question.endTime].every(Number.isFinite)||question.time>=question.endTime||question.endTime>message.timestamp||message.timestamp-question.endTime>15000)return message;
  const prefix=hash(original),listeners=pending.get(key)||new Set();if(listeners.size>=2)return message;pending.set(key,listeners);
  const rows=await new Promise(resolve=>{let timer,candidate=null,finalUserHash=null,finalAt=0;const finish=value=>{clearTimeout(timer);listeners.delete(listener);if(!listeners.size)pending.delete(key);resolve(value);};const listener=c=>{
   if(c.timestamp<message.timestamp)return;
   if(c.finalUserHash){if(c.timestamp<finalAt)return;if(finalUserHash&&finalUserHash!==c.finalUserHash){finish(null);return;}finalAt=c.timestamp;finalUserHash=c.finalUserHash;if(candidate&&hash(candidate.projection.at(-1).text)===finalUserHash){finish(candidate.rows);return;}}
   if(!c.projection)return;
   if(hash(c.projection)===prefix)return;
   if(c.projection.length!==original.length+1||hash(c.projection.slice(0,-1))!==prefix||c.projection.at(-1).role!=='user'){finish(null);return;}
   const answer=c.projection.at(-1),question=original.at(-1);
   if(![question.time,question.endTime,answer.time,answer.endTime].every(Number.isFinite)||question.time>=question.endTime||question.endTime>answer.time||answer.time>=answer.endTime||answer.endTime>c.timestamp){finish(null);return;}
   candidate={projection:c.projection,rows:c.projection.map(r=>({role:r.role,message:r.text,time:r.time,endTime:r.endTime}))};if(finalUserHash===hash(answer.text))finish(candidate.rows);
  };listeners.add(listener);timer=setTimeout(()=>finish(null),waitMs);});
  return rows?{...message,artifact:{...message.artifact,messages:rows}}:message;
 }
 return{observe,wait};
}
const timingHistory=createTimingHistory();module.exports={createTimingHistory,timingHistory};
