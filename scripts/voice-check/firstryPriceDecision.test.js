'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {playback}=require('./firstryPlayback');
const {name,create}=require('./firstryOrder');
const {quote}=require('./firstryRates');
const {priceFollowup}=require('./firstry');

// Synthetic partials. The previous live recording retained final text and the
// interim character count only. These are possible inputs, not recovered words.
function scenario(){
  const spoken=playback(),router=create(spoken),rows=[],transcripts=[];
  let prompt='How can I help you?',at=10000;
  function turn(value,opts={}){
    const q={role:'bot',message:opts.override??prompt,time:at,endTime:at+3000};
    const a={role:'user',message:value,time:at+4100,endTime:at+4900,metadata:{llmConsumedTranscript:opts.heard}};
    const now=at+6000;
    if(!opts.skipPlayback){
      const emit=m=>spoken.record({role:'assistant',...m},now);
      emit({type:'speech-update',timestamp:at,status:'started'});
      emit({type:'transcript',transcriptType:'final',transcript:q.message,timestamp:at+2800});
      emit({type:'speech-update',timestamp:q.endTime,status:'stopped'});
    }
    if(opts.partial)transcripts.push({time:a.time-141,final:false,text:opts.partial});
    if(!opts.skipFinal)transcripts.push({time:at+(opts.finalAt??5200),final:true,text:opts.final??value});
    if(opts.extra)transcripts.push({time:at+5350,final:opts.extraFinal===true,text:opts.extra});
    rows.push(q,a);
    const out=router.step({id:'t'+at,function:{name,arguments:{}}},rows,now,opts.interrupt?at+2200:0,transcripts,false);
    at+=7500;
    prompt=out.message.content;
    return out;
  }
  assert.equal(turn('I need a service visit to check a tripping circuit breaker in Fort Erie.').result,'SAFETY');
  assert.equal(turn('No.').result,'RATES');
  return {turn,rows};
}

test('a positive interim revision asks only for agreement and requires a fresh yes',()=>{
  for(const partial of ['Yeah','Yep.','Yes?','Yes, p']){
    const f=scenario();
    const request=f.turn('Yes, please.',{partial});
    assert.equal(request.result,'PRICEAGREEMENT');
    assert.equal(request.message.content,priceFollowup);
    assert.equal(f.turn('Yes').result,'NAME');
    assert.equal(f.turn('Sam').result,'STREETADDRESS');
    assert.equal(f.rows.filter(r=>r.message===quote).length,1);
    assert.equal(f.rows.filter(r=>r.message===priceFollowup).length,1);
  }
  for(const partial of [undefined,'Yes.','Yes, please.']){
    assert.equal(scenario().turn('Yes, please.',{partial}).result,'NAME');
  }
});

test('refusals, uncertain replies, stale approvals and missing playback cannot trigger a retry',()=>{
  for(const partial of ['No','Nope','Not yet','Wait','Stop','Maybe','Not sure','Other words','Please do not text me']){
    assert.ok(['VETO','RATES_DECLINED'].includes(scenario().turn('Yes, please.',{partial}).result),partial);
  }
  for(const opts of [{final:'Yes?'},{heard:'No'},{final:'No'},{final:'Yep.'},{skipFinal:true},
    {skipPlayback:true},{interrupt:true},{finalAt:3800},{finalAt:6500},{extra:'Yep.'},{extra:'Yes, please.',extraFinal:true}]){
    const response=scenario().turn('Yes, please.',{partial:'Yeah',...opts});
    assert.ok(['RATES_DECLINED','INCOMPLETE','UNVERIFIED_RATES'].includes(response.result),JSON.stringify(opts));
  }
  assert.equal(scenario().turn('Yes',{partial:'I see sparks'}).result,'DANGER');
});

test('no second retry on ambiguous or missing evidence for the follow-up',()=>{
  for(const [reply,opts,expected] of [
    ['No',{},'RATES_DECLINED'],['Maybe',{},'RATES_DECLINED'],['Yes?',{},'RATES_DECLINED'],
    ['Yes',{skipFinal:true},'INCOMPLETE'],['Yes',{partial:'Yeah'},'RATES_DECLINED'],
    ['Yes',{skipPlayback:true},'UNVERIFIED_RATES'],['Yes',{override:'May I text you?'},'UNVERIFIED_RATES'],
    ['Yes',{finalAt:3800},'RATES_DECLINED'],['Yes',{heard:'No'},'RATES_DECLINED'],
    ['No, there is smoke',{},'DANGER']
  ]){
    const f=scenario();
    assert.equal(f.turn('Yes, please.',{partial:'Yeah'}).result,'PRICEAGREEMENT');
    assert.equal(f.turn(reply,opts).result,expected);
    assert.equal(f.rows.filter(r=>r.message===priceFollowup).length,opts.override?0:1);
  }
});

test('missing timing and a revised partial share a single follow-up',()=>{
  for(const [opts,expected] of [[{},'NAME'],[{partial:'Yeah'},'RATES_DECLINED'],[{skipPlayback:true},'UNVERIFIED_RATES']]){
    const f=scenario();
    assert.equal(f.turn('Yes, please.',{partial:'Yeah',override:quote.replace('before starting','starting')}).result,'PRICETIMING');
    assert.equal(f.turn('Yes',opts).result,expected);
  }
});

test('later revisions to either question or response invalidate agreement',()=>{
  for(const [index,replacement] of [[4,quote.replace('fifty','sixty')],[5,'No.'],[6,'Would you like a text?'],[7,'No.']]){
    const f=scenario();
    assert.equal(f.turn('Yes, please.',{partial:'Yeah'}).result,'PRICEAGREEMENT');
    assert.equal(f.turn('Yes').result,'NAME');
    f.rows[index].message=replacement;
    assert.equal(f.turn('Sam').result,'CHANGED_DECISION');
  }
});
