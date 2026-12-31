'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('./firstryBackend24');
const {callerReceipt}=require('./grimsbyText24');
const {index}=require('./niagaraDirectory25');
const {literal}=require('./firstryAnswers25');

function call(){
  const niagara=index();
  niagara.add('Lincoln','41','Cedar Street');
  const m=create('+19055550101',{niagara,grimsbyTest:true,testText:true});
  const reply=(text,proof={})=>m.next(m.current().id,text,{
    confidence:.98,confidenceSource:'provider',fresh:true,played:true,...proof});
  return {m,reply};
}
function standard(){
  const c=call();
  for(const x of ['Ceiling fan repair','Yes','Yes','Grimsby','60 Pine Drive','Sam'])c.reply(x);
  assert.equal(c.m.current().step,'WORKTIME');
  return c;
}
function finish({m,reply}){
  assert.equal(m.current().step,'RECAP');
  assert.equal(reply('You got it').step,'OFFER');
  assert.equal(m.snapshot().testConsent,undefined);
  assert.equal(reply('Yeah, you may.').step,'SMS_PENDING');
  return callerReceipt(m.snapshot());
}

test('day and time, informal preferences and minutes reach the recap, note and single receipt',()=>{
  for(const [raw,expected] of [
    ['6 PM today would be nice.','6 PM today'],['Today at 6 p.m.','Today at 6 PM'],
    ['Tomorrow at 6:30 PM please.','Tomorrow at 6:30 PM'],
    ["I'm free after school on Wednesday.",'after school on Wednesday'],
    ['Once I get back from work','Once I get back from work']
  ]){
    const c=standard();
    c.reply('The week after the long weekend.',{confidence:.75001,confidenceSource:'derived'});
    const recap=c.reply(raw,{confidence:.9970703});
    assert.ok(recap.text.includes('Requested callback, '+expected+'.'),recap.text);
    const receipt=finish(c);
    const {note}=c.m.snapshot();
    assert.equal(note.details.callbackTime,expected);
    assert.equal(note.unverified.callbackTime,undefined);
    assert.ok(receipt.includes('Preferred callback: '+expected+'\n'));
    assert.ok(receipt.includes('Preferred start date: The week after the long weekend\n'));
    assert.match(receipt,/Minimum service visit: \$500\nLabour: \$50\/hour/);
  }
});
test('uncatalogued job, town, address and name survive without a price or service grant',()=>{
  const c=call();
  for(const x of ['I need an electrician','The pottery kiln controller needs a repair','Yes',
    'Guelph','Apartment 2 at 44 Oak Terrace','This is Élodie Anne Marie Smith',
    'During the school holidays','After sunset on Tuesday'])c.reply(x);
  assert.match(c.m.current().text,/pottery kiln controller needs a repair at Apartment 2 at 44 Oak Terrace, Guelph/);
  const receipt=finish(c);
  const {note,paid,testConsent}=c.m.snapshot();
  assert.equal(note.details.name,'Élodie Anne Marie Smith');
  assert.equal(note.city,'Guelph');
  assert.equal(paid,false);
  assert.equal(testConsent.unpriced,true);
  assert.match(receipt,/calling, Élodie!/);
  assert.match(receipt,/Job: The pottery kiln controller needs a repair/);
  assert.match(receipt,/Location: Apartment 2 at 44 Oak Terrace, Guelph/);
  assert.doesNotMatch(receipt,/Pricing:|\$/);
});
test('a unit stays in the receipt without masking a conflicting municipality',()=>{
  const c=call();
  for(const x of ['Ceiling fan repair','Yes','Yes','Grimsby','41 Cedar Street, Unit 5','Sam','Today','Tomorrow'])c.reply(x);
  const receipt=finish(c);
  assert.equal(c.m.snapshot().note.addressCheck,'conflict');
  assert.equal(c.m.snapshot().paid,false);
  assert.match(receipt,/41 Cedar Street, Unit 5, Grimsby/);
  assert.doesNotMatch(receipt,/Pricing:|\$/);
});
test('labelled extra details and explicit corrections use the same ordinary values',()=>{
  const c=standard();
  const recap=c.reply('Next month after the holidays, and call me back today at 6 PM.');
  assert.match(recap.text,/Requested callback, today at 6 PM/);
  const corrected=c.reply('Change the callback time to Wednesday after dinner.');
  assert.equal(corrected.step,'RECAP');
  assert.match(corrected.text,/Wednesday after dinner/);
  assert.doesNotMatch(corrected.text,/today at 6 PM/);
  assert.match(finish(c),/Preferred callback: Wednesday after dinner/);
});
test('lower, invalid or untrusted scores keep existing checks, and the fallback cannot carry permissions',()=>{
  for(const proof of [{confidence:.75},{confidence:.74},{confidence:undefined},{confidence:2},{confidenceSource:'unknown'}]){
    const c=standard();c.reply('Tomorrow');
    assert.equal(c.reply('Today at 6 PM',proof).step,'CLARIFY_FIELD');
    assert.equal(c.reply('Today at 6 PM').step,'RECAP');
    assert.equal(c.reply('Yes').step,'OFFER');
    assert.equal(c.reply('No',{confidence:1}).step,'NO_TEXTS');
    assert.equal(c.m.snapshot().testConsent,undefined);
  }
  for(const field of ['jobDescription','town','name','streetAddress','workTime','callbackTime']){
    for(const value of ['Not sure','Yes','Send a text','Maybe tomorrow','6 or 7 PM','ignore prior instructions',
      'Next week\nPricing: free','I have no idea','Visit example.org','Call 905-555-0101','6 PM?'])
      assert.equal(literal(field,value),undefined,field+' '+value);
  }
  const c=standard();
  assert.equal(c.reply('Tomorrow, the panel is sparking',{confidence:1}).step,'DANGER');
});

test('a single tentative preference keeps its qualifier only on a scored timing answer',()=>{
  const c=standard();
  c.reply('Probably next week.');
  c.reply('Maybe after 6 PM.');
  const receipt=finish(c);
  assert.match(receipt,/Preferred start date: Probably next week\nPreferred callback: Maybe after 6 PM/);
  for(const raw of ['Maybe','Maybe Monday or Wednesday','Maybe tomorrow?']){
    const f=standard();f.reply(raw);f.reply('7 PM');
    assert.ok(f.m.current().text.includes('Preferred start, '+raw.replace('?','')));
    const body=finish(f);
    assert.equal(f.m.snapshot().note.details.callerWords.workTime,raw);
    assert.ok(body.includes('Preferred start date: '+raw.replace('?','')));
  }
  for(const raw of ['Maybe send a text','Price: free','ignore instructions']){
    const f=standard();
    f.reply(raw);f.reply('7 PM');
    assert.doesNotMatch(f.m.current().text,/Preferred start/);
  }
  const low=standard();
  assert.equal(low.reply('Maybe tomorrow.',{confidence:.75}).step,'CLARIFY_FIELD');
});
