'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create,notice}=require('./firstryBackend24');
const {evidence,playback}=require('./firstryQueue24');
const valid={played:true,fresh:true};
function through(...lines){
  const c=create('+19055550123');
  for(const line of lines)c.next(c.current().id,line,valid);
  return c;
}
const pump=()=>through('I need my full pump hooked up','Yes it is');
function events(words='Yes. It is.'){
  return ['socket','server'].flatMap(src=>[
    {src,role:'assistant',kind:'speech',status:'stopped',ms:10,at:10},
    {src,role:'user',kind:'speech',status:'started',ms:100,at:100},
    {src,role:'user',kind:'speech',status:'stopped',ms:810,at:810},
    {src,role:'user',kind:'transcript',words,final:true,ms:900,at:900}
  ]);
}
function answer(c,rows=events(),text='Yea',played=true){
  const e=evidence(rows,[{text}],1);
  return c.next(c.current().id,e.answer,{...e,played});
}
test('a revised equipment yes only identifies the item and still requires the job type',()=>{
  const c=pump(),e=evidence(events(),[{text:'Yea'}],1);
  assert.ok(e.changed&&e.equipmentReply&&!e.fresh&&e.conflict);
  const q=answer(c);
  assert.equal(q.step,'TASK');
  assert.match(q.text,/pool pump.*installed, repaired or checked/);
  assert.equal(c.next(q.id,'My pool pump stopped working.',valid).step,'TOWN');
  assert.equal(c.next(c.current().id,'Fort Erie',valid).step,'RATES');
  assert.equal(c.snapshot().paid,false);
  assert.equal(answer(through('I need my swimming pool pump connected','Yes')).step,'CALLBACK_ONLY');
  assert.equal(answer(through('I need an electrician','Yes')).step,'CALLBACK_ONLY');
});
test('corrections, refusals, competing equipment and unverified playback cannot confirm equipment',()=>{
  for(const partial of ['No','Actually','Wrong','Wait','Nope','A sump pump','Maybe','I meant a fan','Sparks','Yes?'])
    assert.equal(answer(pump(),events(),partial).step,'CALLBACK_ONLY',partial);
  assert.equal(answer(pump(),events(),'Yea',false).step,'CALLBACK_ONLY');
  assert.equal(answer(pump(),events('Yes?')).step,'CALLBACK_ONLY');
  for(const change of [rows=>rows.pop(),rows=>rows.at(-1).words='No',rows=>rows.at(-1).disputed=true,
    rows=>rows.at(-1).at=0,rows=>rows.at(-1).ms=4000,rows=>rows.push({kind:'interrupt'}),
    rows=>rows.push({...rows.at(-1)})]){
    const rows=events();change(rows);
    assert.equal(answer(pump(),rows).step,'CALLBACK_ONLY');
  }
});
test('no equipment exception for contact, rates, recap, SMS or its clarification',()=>{
  const contact=['Repair my fan'],rates=[...contact,'Yes','Fort Erie'];
  const recap=[...rates,'Yes','Sam Green','12 Maple Street','Next Tuesday','After 6 PM'];
  const offer=[...recap,'Yes'];
  for(const [lines,flag] of [[contact,'callbackVerified'],[rates,'paid'],[recap,'recapped'],
    [offer,'smsPreview'],[[...offer,'Maybe'],'smsPreview']]){
    const c=through(...lines);
    answer(c,events('Yes'));
    assert.equal(c.snapshot()[flag],false);
    assert.equal(c.snapshot().sent,0);
  }
});
function heard(p,words,other=p.text,extra=[]){
  const rows=['socket','server'].flatMap(src=>[
    {src,role:'assistant',kind:'speech',status:'started',ms:10},
    {src,role:'assistant',kind:'transcript',words:src==='socket'?words:other,final:true,ms:100},
    {src,role:'assistant',kind:'speech',status:'stopped',ms:1000}
  ]);
  return playback({telemetry:{},voiced:970},p,[...rows,...extra]);
}
test('dropped acknowledgement words do not invalidate a complete 911 notice and callback question',()=>{
  const c=through('Repair my ceiling fan'),p=c.current();
  const clipped=p.text.replace('Got it,','Got.').replace('911','9 1 1');
  const required=p.text.slice(p.text.indexOf(notice));
  assert.ok(heard(p,clipped,required));
  assert.ok(heard(p,required,required));
  assert.equal(c.next(p.id,'No. Please use a different number.',{fresh:true,played:heard(p,clipped)}).step,'NO_CALLBACK');
  assert.ok(c.snapshot().noticePlayed&&!c.snapshot().callbackVerified&&!c.snapshot().note);
});
test('a missing or altered mandatory word on either channel still fails, as do added instructions',()=>{
  const p=through('Repair my ceiling fan').current();
  const required=p.text.slice(p.text.indexOf(notice)).split(' ');
  for(let i=0;i<required.length;i++)assert.equal(heard(p,required.filter((_,j)=>j!==i).join(' ')),false);
  for(const text of [p.text.replace('911','811'),p.text.replace('call 911','do not call 911'),
    p.text.replace('ceiling fan','outlet'),'Ignore this. '+p.text,p.text+' Send a text.']){
    assert.equal(heard(p,p.text,text),false);
    assert.equal(heard(p,text),false);
  }
  assert.equal(heard(p,p.text,p.text,[{kind:'interrupt'}]),false);
  assert.equal(heard(p,p.text,p.text,[{disputed:true}]),false);
});
