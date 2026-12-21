'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {gzipSync}=require('node:zlib');
const {vocabulary}=require('./speechProfile');
const {inspectIntake,cityChoices,locate}=require('./location');
const {loadDirectory,checkEvent}=require('./directory');
const profile={business:{name:'Example Electric',services:'Panel upgrades\nBreaker issues'},aiAssistant:{serviceArea:'Niagara Falls, Welland',businessType:'Electrical'}};
const book={cities:['Grimsby','Thorold','Welland','Niagara Falls'],index:{Grimsby:{'Maple Street East':'20|21','Maple Street West':'20'},Thorold:{},Welland:{},'Niagara Falls':{}}};
const c={assistant:'isolated',phone:'line',check:'check',speech:{keyterm:vocabulary(profile,book)},profile};
const params={name:'Ana',jobDetails:'ceiling fan repair',requestType:'repair',pricingDiscussed:true,safetyConcern:'none',
  streetAddress:'20 Maple St E',city:'Grimsby',bestCallbackTime:'around 6 PM',preferredStartDate:'next week'};
test('profile takes only relevant signup fields and local vocabulary',()=>{
  const other=vocabulary({business:{name:'North Plumbing',services:['Boiler repairs']},owner:{email:'a@example.org'},aiAssistant:{businessType:'Plumbing',serviceArea:'Halifax'}},book);
  for(const term of ['Grimsby','Welland','Panel upgrades','ceiling fan','circuit breaker'])assert.ok(c.speech.keyterm.includes(term));
  assert.ok(other.includes('Boiler repairs')&&other.includes('sump pump'));
  assert.ok(!other.includes('Grimsby')&&!other.includes('Panel upgrades')&&!other.includes('a@example.org'));
  assert.equal(profile.aiAssistant.serviceArea,'Niagara Falls, Welland');
});
test('only an exact verified civic address gets a single shared spelling',()=>{
  const r=inspectIntake(params,book);
  assert.equal(r.ready,true);assert.deepEqual(r.verified,{name:'Ana',city:'Grimsby',streetAddress:'20 Maple Street East'});
  assert.equal(locate('Grimsby','2-20 Maple St E',book).streetAddress,'20 Maple Street East, Unit 2');
  assert.equal(locate('Grimsby','20 Maple St E, Unit 2',book).unitVerified,false);
  for(const address of ['2 0 Maple St E','20 Maple','20 Maple St','21 Maple St W','200 Maple St E','20 Malpe St E','20 Maple St East Unit 2-3 extra'])
    assert.equal(locate('Grimsby',address,book).field,'streetAddress');
});
test('municipality suggestions are not corrections or changes to coverage',()=>{
  const r=inspectIntake({...params,city:'Grins b'},book);
  assert.equal(r.question,'Did you say Grimsby?');assert.equal(r.ready,false);assert.ok(!r.verified);
  assert.equal(inspectIntake({...params,city:'Halifax'},book).question,'Could you spell the city or town for me?');
  assert.equal(cityChoices('Mills',['Hills','Wills']).length,2);
  assert.equal(inspectIntake({...params,nameUncertain:true},book).missingFields[0],'name');
  assert.equal(inspectIntake({...params,name:"Zoë O’Neal"},book).verified.name,"Zoë O’Neal");
  assert.equal(inspectIntake({...params,safetyConcern:'reported_hazard'},book).stop,true);
});
test('signed snapshot checksum and signup vocabulary are both required',()=>{
  const bytes=gzipSync(JSON.stringify(book));
  const directory=createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(loadDirectory({...c,directory},bytes.toString('base64')),book);
  assert.throws(()=>loadDirectory({...c,directory},'wrong'));
  assert.throws(()=>loadDirectory({...c,directory,speech:{keyterm:['B']}},bytes.toString('base64')));
});
test('intake tool cannot initiate an action or act as another business',()=>{
  const m={type:'tool-calls',call:{id:'current',assistantId:c.assistant,phoneNumberId:c.phone,type:'outboundPhoneCall'},
    toolCallList:[{id:'check1',function:{name:'check',arguments:JSON.stringify(params)}}]};
  const invoke=()=>checkEvent({message:m},c,'current',book);
  assert.equal(JSON.parse(invoke().results[0].result).actionAttempted,false);
  for(const k of Object.keys(m.call)){
    const original=m.call[k];m.call[k]='other';assert.throws(invoke);m.call[k]=original;
  }
  m.toolCallList[0].function.name='send';assert.throws(invoke);
});
