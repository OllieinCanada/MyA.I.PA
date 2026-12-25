'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reviewClip}=require('./firstryCallerAudio');
const {clarifyAsk}=require('./firstry');
const {same}=require('./firstryPlayback');
const repair='Ceiling fan repair at 12 May Street, Fort Erie. Preferred start next Tuesday. Requested callback after 6 PM. Is that correct?';
const heard='Sealing fan repair at 12 Maple Street, Fort Arie, preferred start next Tuesday, requested call back after 6 p.m. Is that correct?';
const clarification='May I send both text to this number?';
const history=['repair','clear','city','price','name','address','start','callback'];
const unsure=['service','clear','price','name','address','start','callback','confirm','unclear'];
function events(words,played){
  return [{kind:'caller',name:played.at(-1),ms:10},
    {kind:'transcript',role:'user',src:'socket',words:played===unsure?'Maybe.':'After 6 PM.',final:true,ms:20},
    {kind:'speech',role:'assistant',src:'socket',status:'started',ms:50},
    {kind:'speech',role:'assistant',src:'socket',status:'stopped',ms:3000},
    {kind:'transcript',role:'assistant',src:'socket',words,final:true,ms:3100}];
}
test('the caller can correct a callback after an independent address check, never confirm it',()=>{
  const log=events(repair,history),original=structuredClone(log);
  const check=(clip,text)=>reviewClip(()=>clip,repair,history,'repair2',log,text);
  assert.equal(check('change',heard),'change');
  assert.equal(check('confirm',heard),undefined);
  for(const reading of [repair,'',null,heard.replace('12','21'),heard.replace('Street','Road'),
    heard.replace('Tuesday','Wednesday'),heard.replace('6','7'),heard.replace('Fort Arie','Welland')])
    assert.equal(check('change',reading),undefined);
  assert.deepEqual(log,original);
});
test('only an independently heard complete clarification can resume the scripted reply',()=>{
  const log=events(clarification,unsure);
  const check=(clip,text,scenario='clarify1')=>reviewClip(()=>clip,clarification,unsure,scenario,log,text);
  assert.equal(check('approve',clarifyAsk),'approve');
  assert.equal(check('approve',clarifyAsk,'clarify2'),undefined);
  assert.equal(check('refuse',clarifyAsk,'clarify2'),'refuse');
  for(const text of [null,'',clarification,'May I send both texts?','May I send both texts to another number?',clarifyAsk+' Yes.'])
    assert.equal(check('approve',text),undefined);
  assert.equal(same(clarification,clarifyAsk),false);
});
test('no replay, refusal reversal, or overlap during a disputed turn',()=>{
  for(const edit of [
    e=>e.push({kind:'interrupt'}),e=>e.push({kind:'closed'}),
    e=>e.splice(3,1),e=>e.push({...e[2]}),e=>{e[4].final=false;},e=>{e[4].disputed=true;},
    e=>{e[1].words='Stop.';},e=>e.push({...e[1],src:'server',words:'No.'}),
    e=>e.push({kind:'speech',src:'socket',role:'user',status:'started',ms:3101}),
    e=>e.push({kind:'caller',name:'approve'})
  ]){
    const log=events(clarification,unsure);
    edit(log);
    assert.equal(reviewClip(()=>'approve',clarification,unsure,'clarify1',log,clarifyAsk),undefined);
  }
  for(const extra of ['unclear','approve','natural','refuse','courtesy','newHazard']){
    const played=[extra,...unsure];
    assert.equal(reviewClip(()=>'approve',clarification,played,'clarify1',events(clarification,unsure),clarifyAsk),undefined);
  }
});

test('live synthetic approval needs the current matching generation and audible wording',()=>{
  const rows=[{kind:'recovery-mode'},...events(clarification,unsure)];
  const voice=words=>({kind:'voice-input',src:'server',words});
  const pick=ev=>reviewClip(()=>'approve',clarification,unsure,'clarify1',ev,clarifyAsk);
  assert.equal(pick(rows),undefined);
  assert.equal(pick([voice(clarifyAsk),...rows]),undefined);
  assert.equal(pick([...rows,voice(clarification)]),undefined);
  assert.equal(pick([...rows,voice(clarifyAsk)]),'approve');
  assert.equal(pick([...rows,voice(clarifyAsk),voice('another number')]),undefined);
});
