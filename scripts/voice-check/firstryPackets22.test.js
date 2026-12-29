'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {capture,playback}=require('./firstryPackets22');
const {corroborates,fixedCaller}=require('./firstryPromptProof');
const {reference,independent}=require('./firstryFixed22');
const catalog=require('./firstryAudio22/manifest.json');
const raw=item=>readFileSync(require.resolve('./firstryAudio22/'+item.file)).subarray(44);

function packets(data,lead=0,gaps=[]){
  const prompt={frames:[]};
  const blocks=[];
  let ms=1000,end=(ms+lead)*32;
  for(let i=0;i<data.length;i+=640){
    const gap=gaps[i/640-45]||0;
    const block=data.subarray(i,i+640);
    ms+=gap;
    const offset=Math.max(ms*32,end);
    blocks.push(Buffer.alloc(offset-end),block);
    capture(prompt,offset,ms,block.length);
    end=offset+block.length;
    ms+=20;
  }
  return {track:Buffer.concat(blocks),frames:prompt.frames};
}

test('multiple known recorder gaps are removed only from a verification copy',()=>{
  const data=raw(catalog.find(x=>x.file==='safety-ceiling-fan.wav'));
  for(const gaps of [[2,2,1,5,53,16],[2,1,1,2],[120]]){
    const {track,frames}=packets(data,0,gaps);
    const before=Buffer.from(track);
    const result=playback(track,1000,frames);
    assert.equal(result.paddingMs,gaps.reduce((n,x)=>n+x,0));
    assert(result.pcm.equals(data));
    assert(before.equals(track));
    // A gap marked by the clock never authorizes removing any nonzero sample.
    track.writeInt16LE(1,45*640);
    assert.equal(playback(track,1000,frames),undefined);
  }
  const excessive=packets(data,0,[79,42]);
  assert(!playback(excessive.track,1000,excessive.frames));
  const silent=Buffer.from(data);silent.fill(0,32000,38000);
  const c=packets(silent);
  assert(playback(c.track,1000,c.frames).pcm.equals(silent));
});

test('packet proof cannot stack a second gap allowance for zeros inside received packets',()=>{
  const item=catalog.find(x=>x.file==='safety-ceiling-fan.wav');
  const bytes=raw(item);
  const extra=Buffer.concat([bytes.subarray(0,64000),Buffer.alloc(80*32),bytes.subarray(64000)]);
  const {track,frames}=packets(extra,0,[90]);
  const result=playback(track,1000,frames);
  assert.equal(result.paddingMs,90);
  assert(result.pcm.equals(extra));
  const {matches}=require('./firstryFixed22');
  assert(matches(item.step,item.text,bytes,item.sha256,true));
  assert(!matches(item.step,item.text,result.pcm,item.sha256,true));
});

test('packet clock rejects malformed, displaced, incomplete and excessive evidence',()=>{
  const {track,frames}=packets(raw(catalog[0]));
  for(const alter of [a=>a.pop(),a=>a.shift(),a=>a.reverse(),a=>a.splice(70,1),
    a=>a[0][0]++,a=>a[90][1]+=2,a=>a[90][2]--,a=>a[90][2]=NaN,
    a=>a[90][1]=-1,a=>a.push(...Array(3001).fill([0,0,2]))]){
    const f=structuredClone(frames);alter(f);
    assert(!playback(track,1000,f),String(alter));
  }
  assert(!playback(track,1001,frames));
  assert(!playback(track,1000,[]));
  const p={frames:[]};
  for(let i=0;i<4000;i++)capture(p,0,0,2);
  assert.equal(p.frames.length,3001);
});

function fixture(item,parts,lead=850){
  const bytes=raw(item),{track,frames}=packets(bytes,lead);
  const offset=(1000+lead)*32;
  const events=[{kind:'recovery-mode'},{kind:'caller',name:'clear',ms:100}];
  const start=1000,end=start+bytes.length/32;
  for(const src of ['socket','server']){
    const common={src,role:'assistant'};
    events.push({...common,kind:'speech',status:'started',ms:start,at:start+50000},
      {...common,kind:'speech',status:'stopped',ms:end,at:end+50000});
    for(const words of parts)events.push({...common,kind:'transcript',final:true,ms:end+50,words});
  }
  const audio=Buffer.concat([Buffer.alloc(offset),track]);
  const prompt={...reference(item.step,item.text),offset,index:2,frames};
  const s={prompt,audio,end:audio.length,events,telemetry:{parseErrors:0}};
  const q={message:parts.join(' '),time:start+50000,endTime:end+50000};
  return {s,q,lab:()=>corroborates(s,item.step,q),caller:(heard=item.text)=>
    fixedCaller(events,item.step,q.message,heard,audio.subarray(100*32),prompt.frames)};
}
for(const step of ['NAME','RATES']){
  const item=catalog.find(x=>x.step===step);
  const parts=step==='NAME'?['We offer',item.text.slice(3)]:item.text.split(' assess ');
  test(step+' requires an exact split on both streams, full independent reading and intact audio',()=>{
    const f=fixture(item,parts);
    assert(f.lab());assert.equal(f.caller(),item.text);
    assert(!independent(step,parts.join(' ')));
    assert(!f.caller(parts.join(' ')));
    for(const mutate of [
      ({s})=>s.events.splice(4,2,{...s.events[4],words:parts.join(' ')}),
      ({s})=>s.events.splice(8,2,{...s.events[8],words:parts.join(' ')}),
      ({s})=>s.events[4].final=false,
      ({s})=>s.events[5].words+=' and a deposit',
      ({s})=>s.events[2].ms+=600,
      ({s})=>s.events.push({kind:'interrupt'}),
      ({s})=>s.events.push({kind:'voice-input',src:'server',words:parts.join(' ')}),
      ({s})=>s.audio.fill(0,s.prompt.offset+32000,s.prompt.offset+40000),
      ({s})=>s.prompt.frames=[],
      ({s})=>s.prompt.frames.forEach(row=>row[1]+=850)
    ]){
      const g=fixture(item,parts);
      mutate(g);
      assert(!g.lab(),String(mutate));
      assert(!g.caller(),String(mutate));
    }
    const stale=fixture(item,parts);stale.q.endTime-=1500;
    assert(!stale.lab());
    const altered=fixture(item,parts);altered.q.message+=' with tax';
    assert(!altered.lab());
  });
}
test('payment or consent language cannot be changed using a fragment boundary',()=>{
  for(const step of ['RATES','OFFER','CLARIFY_SMS']){
    const item=catalog.find(r=>r.step===step);
    const parts=step==='RATES'?item.text.replace('fifty','fifteen').split(' assess '):
      ['Can I','send you one text message?'];
    const f=fixture(item,parts);
    assert(!f.caller());assert(!f.lab());
  }
});

test('a shortened installation noun is allowed only in the free quote transcript',()=>{
  const item=catalog.find(x=>x.step==='NAME');
  for(const noun of ['install','installs','installation']){
    const raw=item.text.replace('installations',noun);
    const f=fixture(item,[raw]);
    assert(f.lab());assert.equal(f.caller(),item.text);assert(!f.caller(raw));
    f.s.audio.fill(0);assert(!f.lab());assert(!f.caller());
    for(const value of [raw.replace('free','paid'),raw.replace('new','used'),raw.replace(noun,'repairs'),raw+' plus tax']){
      const bad=fixture(item,[value]);assert(!bad.lab());assert(!bad.caller());
    }
  }
});

test('the caller cannot trim an earlier nonzero sample to get an offer match',()=>{
  const item=catalog.find(x=>x.step==='OFFER');
  const f=fixture(item,[item.text]);
  assert(f.lab());assert.equal(f.caller(),item.text);
  f.s.audio.writeInt16LE(1,100*32+16);
  assert(!f.caller());
  f.s.audio.writeInt16LE(0,100*32+16);
  f.s.audio.fill(0,f.s.prompt.offset+5000,f.s.prompt.offset+20000);
  assert(!f.lab());assert(!f.caller());
});

test('V2.3 uses complete offer audio to anchor only the question, never to approve an answer',()=>{
  const {alignedPair}=require('./firstryClock22');
  const item=catalog.find(x=>x.step==='OFFER');
  const {s,q}=fixture(item,[item.text]);
  const end=q.endTime;
  const a={time:end+1350,endTime:end+2250,message:'Yes, you may.'};
  q.time-=510;q.endTime-=1113;
  for(const e of s.events)if(e.kind==='transcript')e.at=end+50;
  s.events.push({kind:'caller',ms:end-50000+1450});
  for(const src of ['server','socket']){
    const common={src,role:'user'};
    s.events.push({...common,kind:'speech',status:'started',at:a.time+1600,ms:a.time+1600-50000},
      {...common,kind:'speech',status:'stopped',at:a.endTime+1600,ms:a.endTime+1600-50000},
      {...common,kind:'transcript',final:true,words:a.message,ms:a.endTime+1700-50000});
  }
  assert(!alignedPair(s,q,a,'OFFER'));
  const result=alignedPair(s,q,a,'OFFER',true);
  assert.equal(result.answer,a);
  assert.equal(result.shift,811.5);
  for(const mutate of [
    x=>x.audio.fill(0), x=>x.prompt.frames.pop(), x=>x.events.push({kind:'interrupt'}),
    x=>x.events.at(-1).words='No', x=>x.events[4].words='May I send more messages?',
    x=>x.events[7].at=a.time, x=>x.events[7].disputed=true,
    x=>x.events[8].ms=1000, x=>x.events.push({kind:'caller',ms:9999})
  ]){
    const copy={...structuredClone(s),audio:Buffer.from(s.audio)};
    mutate(copy);
    assert(!alignedPair(copy,q,a,'OFFER',true),String(mutate));
  }
});
