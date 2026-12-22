'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {operator}=require('./service');
const {ask,proof,label,stage,bodies}=require('./firstryLive');
const cfg=require('./firstry.json');
const id=crypto.randomUUID;
function fixture(reply='Sure, go ahead.'){
 const now=Date.now()-22000;
 return ['How can I help?', 'I need some wiring','Is there an electrical safety concern right now?', "I don't think so.", 'Is there any immediate danger, yes or no?', 'No.', 'What needs wiring?', 'New kitchen lights installed.', 'Which town?', 'Fort Erie', 'We offer a free quote. May I have your name?', 'Dave','What is the house number and street name?', '12 Maple Street','When should the work start?', 'Next Tuesday', 'What time is best for the team to call you back?', 'Between 3 and 4 PM','Kitchen lights at 12 Maple Street in Fort Erie. Preferred start next Tuesday. Requested callback between 3 and 4 PM. Is that correct?', 'Yep.',ask,reply]
 .map((message,i)=>({role:i%2?'user':'bot',message,time:now+1000*i,endTime:now+1000*i+750}));
}
test('full permission and separate callback are mandatory',()=>{
 assert.ok(proof(fixture()));
 for(const s of ['No','Sure, go ahead but wait','Maybe','Yes?','Yes, actually no','No thanks','Sure go ahead only one'])assert.throws(()=>proof(fixture(s)));
 for(const [idx,s] of [[5,'Maybe'],[7,'sparks'],[9,'Fonthill'],[19,'Not sure'],[20,'Is it okay?'],[20,'Details. '+ask]]){
  const r=fixture();r[idx].message=s;assert.throws(()=>proof(r));
 }
});
async function setup(){
 const c={firstry:true,inCallSms:true,prior:id(),assistant:id(),phone:id(),toolIds:[id()],
  from:'+14165550121',to:'+14165550122',stage,permission:ask,qaLabel:label,
  name:cfg.name,first:cfg.firstMessage,prompt:crypto.createHash('sha256').update(cfg.instructions).digest('hex')};
 const call={type:'outboundPhoneCall',id:id(),assistantId:c.assistant,phoneNumberId:c.phone,customer:{number:c.to},status:'in-progress'};
 const sent=[];let plan;
 const sid='test';
 async function vapi(path,method,body){
  if(path==='call'){plan=body;return call;}
  if(path==='call/'+c.prior)return {...call,id:c.prior,status:'ended'};
  if(path==='call/'+call.id)return call;
  if(path==='phone-number/'+c.phone)return {id:c.phone,number:c.from,status:'active',provider:'twilio'};
  if(path==='assistant/'+c.assistant)return {id:c.assistant,name:cfg.name,voice:cfg.voice,firstMessage:cfg.firstMessage,
    model:{provider:'openai',model:'gpt-4o',toolIds:c.toolIds,messages:[{content:cfg.instructions}]}};
  if(path==='tool/'+c.toolIds[0])return {...cfg.llm.tools[1],id:c.toolIds[0]};
  throw Error('unsafe route');
 }
 async function twilio(path,params,send){
  if(path==='IncomingPhoneNumbers')return {incoming_phone_numbers:[{account_sid:sid,phone_number:c.from,capabilities:{sms:true,voice:true}}]};
  if(path==='Messages'&&!send)return {messages:[]};
  if(send){
   assert.equal(params.To,c.to);assert.equal(params.From,c.from);assert.equal(params.Body,bodies[sent.length]);
   sent.push(params);return {account_sid:sid,sid:'SM'+String(sent.length).padStart(32,'0'),from:c.from,to:c.to,status:'queued'};
  }
  return {account_sid:sid,sid:path.split('/')[1],from:c.from,to:c.to,status:'delivered'};
 }
 const run=operator(c,'https://example.onrender.com',{sid,vapi,twilio});
 const auth={appEnabled:true,checkedAt:Date.now()};
 await run({action:'preflight',...auth});await run({action:'dial',...auth});
 await assert.rejects(run({action:'dial',...auth}));
 const opts=plan.assistantOverrides;
 assert(!opts.model.messages[0].content.includes('preview_pair'));
 assert(opts.model.messages[0].content.includes(ask));
 assert.equal(opts.model.tools.length,1);
 const key=opts.server.headers['x-private-call'];
 const live=m=>run.live({message:{call,timestamp:Date.now(),...m}},key);
 const rows=fixture(),tool={id:id(),function:{name:stage,arguments:{}}};
 const request={type:'tool-calls',artifact:{messages:rows},toolCallList:[tool]};
 const transcript={type:'transcript',role:'user',transcriptType:'final',transcript:rows.at(-1).message};
 return {run,live,request,transcript,auth,sent,call};
}
test('signed control gates both test copies and verifies independent receipts',async()=>{
 const {run,live,request,transcript,auth,sent}=await setup();
 live(transcript);const response=live(request);
 assert(!((await run({action:'watch'})).ready));
 await new Promise(r=>setTimeout(r,550));assert((await run({action:'watch'})).ready);
 assert.equal(sent.length,0);await run({action:'pair',...auth});
 assert.equal(sent.length,2);
 assert((await response).results[0].message.content.includes('First Try Electrical'));
 assert((await run({action:'receipts'})).every(r=>r.status==='delivered'&&r.deliveredBy));
 await assert.rejects(run({action:'pair',...auth}));
});
test('withdrawal or missing final never enables either leg',async()=>{
 const {run,live,request,transcript,auth,sent}=await setup();
 const response=live(request);await assert.rejects(run({action:'pair',...auth}));
 live({...transcript,transcript:'No'});await response;
 await assert.rejects(run({action:'pair',...auth}));assert.equal(sent.length,0);
});
