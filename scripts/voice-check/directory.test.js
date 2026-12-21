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
  assert.equal(r.ready,true);assert.equal(r.addressReview.city,'Grins b');assert.ok(!r.verified.city);
  assert.equal(inspectIntake({...params,city:'Halifax'},book).addressReview.city,'Halifax');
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
test('unlisted, ambiguous and out-of-index addresses are suggestions for review only',()=>{
  for(const streetAddress of ['20 Maple Street','20 Mapel Street','270 Mud Street','Newtown Road, Lot A']){
    const result=inspectIntake({...params,streetAddress},book);
    assert.equal(result.ready,true);
    assert.equal(result.actionAttempted,false);
    assert.deepEqual(result.addressReview,{status:'needs_review',streetAddress,city:'Grimsby'});
    assert.deepEqual(result.verified,{name:params.name});
  }
  for(const field of ['city','streetAddress'])for(const v of ['','unknown','?','not provided','123']){
    assert.equal(inspectIntake({...params,[field]:v},book).ready,false);
  }
  for(const safetyConcern of [null,'reported_hazard','unknown']){
    assert.equal(inspectIntake({...params,streetAddress:'270 Mud Street',safetyConcern},book).stop,true);
  }
  assert.equal(inspectIntake(params,book).addressReview,undefined);
});

test('local spelling preserves explicit direction, unit and address uncertainty',()=>{
  const {streetSpelling}=require('./location');
  const b={cities:['Grimsby','Welland'],index:{Grimsby:{'Mud Street East':'15','Mud Street West':'23'},Welland:{'Mudd Street':'21'}}};
  for(const s of ['270 Mudd St','270 Mudge Street','270 Mud Street']){
    const checked=inspectIntake({...params,streetAddress:s},b);
    assert.equal(checked.addressReview.streetAddress,'270 Mud Street');assert.equal(checked.ready,true);
  }
  assert.equal(streetSpelling('Grimsby','2 70 Mudd Street',b),'2 70 Mud Street');
  assert.equal(streetSpelling('Grimsby','1-22 Mudd Street West',b),'1-22 Mud Street West');
  assert.equal(streetSpelling('Welland','21 Mudd Street',b),'21 Mudd Street');
  for(const s of ['270 M U D D Street','270 Mudd Road','270 Muddle Street','270 Muddy Street'])
    assert.equal(streetSpelling('Grimsby',s,b),s);
  assert.ok(vocabulary(profile,b).includes('Mud Street'));
  assert.ok(!vocabulary({business:{name:'Other'},aiAssistant:{serviceArea:'Montreal'}},b).includes('Mud Street'));
  b.index.Grimsby['Mudge Street East']='123';
  assert.equal(streetSpelling('Grimsby','270 Mudge Street',b),'270 Mudge Street');
});
test('the final check on a bound call is read-only and requires work confirmation and safety',()=>{
  const f={name:'stage',arguments:{...params,workDetailsConfirmed:true}};
  const evt={message:{type:'tool-calls',call:{id:'c',assistantId:c.assistant,phoneNumberId:c.phone,type:'outboundPhoneCall'},toolCallList:[{id:'t',function:f}]}};
  const run=()=>JSON.parse(checkEvent(evt,{...c,fastClose:true,stage:'stage'},'c',book).results[0].result);
  assert.deepEqual(run(),{ready:true,actionAttempted:false});
  f.arguments={...params,workDetailsConfirmed:true,city:''};
  assert.deepEqual(run(),{ready:true,actionAttempted:false,reviewFields:['city']});
  for(const patch of [{workDetailsConfirmed:false},{safetyConcern:'reported_hazard'},{callbackNumber:'555'}]){
    f.arguments={...params,workDetailsConfirmed:true,...patch};assert.equal(run().ready,false);
  }
  assert.throws(()=>checkEvent(evt,c,'c',book));
});
test('the call-bound directory resolves only a demonstrable overlapping street prefix',()=>{
  const args={...params,streetAddress:'282 80 Elm Street'};
  const rows=[{role:'bot',message:'What street address?'},{role:'user',time:10,endTime:610,message:'2 8'},{role:'user',time:150,endTime:1610,message:'2 80 Elm Street.'}];
  const m={type:'tool-calls',call:{id:'current',assistantId:c.assistant,phoneNumberId:c.phone,type:'outboundPhoneCall'},
    artifact:{messages:rows},toolCallList:[{id:'check',function:{name:'check',arguments:args}}]};
  const run=()=>JSON.parse(checkEvent({message:m},c,'current',book).results[0].result);
  assert.equal(run().addressReview.streetAddress,'280 Elm Street');
  assert.equal(args.streetAddress,'282 80 Elm Street');
  rows[1].endTime=100;assert.equal(run().ready,false);
  rows[1].endTime=610;rows[0].message='May I send these texts?';assert.equal(run().addressReview.streetAddress,args.streetAddress);
  rows[0].message='What street address?';rows[2].message='2 80 Other Street.';assert.equal(run().addressReview.streetAddress,args.streetAddress);
});
test('private tools agree on free-form callback timing, placeholders and the separate final confirmation',()=>{
  const {stagedIntake}=require('./location');
  const input={...params,bestCallbackTime:'After my shift',workDetailsConfirmed:true};
  assert.equal(stagedIntake(input).ready,true);
  assert.equal(stagedIntake({...input,workDetailsConfirmed:false}).ready,false);
  for(const f of ['bestCallbackTime','preferredStartDate']){
    for(const v of ['not asked','unknown','yep','TBD','']){
      const a={...input,[f]:v};
      assert.deepEqual(stagedIntake(a),{ready:true,actionAttempted:false,reviewFields:[f]});
      assert.deepEqual(inspectIntake(a,book).missingFields,[f]);
    }
  }
});

test('private lookup guidance never instructs the assistant to announce staff notes',()=>{
  const place=inspectIntake({...params,streetAddress:'270 Mud Street'},book);
  assert.equal(place.addressReview.status,'needs_review');
  assert.match(place.receptionistGuidance,/single recap/);
  for(const input of [place,inspectIntake(params,book),inspectIntake({...params,nameUncertain:true},book),inspectIntake({...params,city:''},book)]){
    assert.doesNotMatch(input.receptionistGuidance,/\b(?:flag|flagged|review|withheld|unverified)\b/i);
  }
});

test('a full number repeated in overlapping Vapi rows does not double the house number',()=>{
  const args={...params,streetAddress:'1212 Maple Street',city:'Welland'};
  const fragment={role:'user',message:'12',time:1000,endTime:1320};
  const full={role:'user',message:'12 Maple Street.',time:1060,endTime:2340};
  const rows=[{role:'bot',message:'What is the street address?'},fragment,full];
  const m={type:'tool-calls',call:{id:'current',assistantId:c.assistant,phoneNumberId:c.phone,type:'outboundPhoneCall'},
    artifact:{messages:rows},toolCallList:[{id:'lookup',function:{name:'check',arguments:args}}]};
  const run=()=>JSON.parse(checkEvent({message:m},c,'current',book).results[0].result);
  assert.equal(run().addressReview.streetAddress,'12 Maple Street');
  assert.equal(args.streetAddress,'1212 Maple Street');
  fragment.endTime=1050;
  assert.equal(run().ready,false);
  rows.splice(1,1);
  for(const number of ['1212','12 12']){
    full.message=number+' Maple Street.';
    assert.equal(run().addressReview.streetAddress,'1212 Maple Street');
  }
});
