'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {norm} = require('./copyPolicy');
const {sessions,toRates,toOffer} = require('./firstryOffline23');
const {cases} = require('./firstryPhrases23');
const {replay} = require('./firstryReplay23');
const language = require('./firstryUnderstanding23');
const intake = ['SAFETY','TOWN','RATES','NAME','STREETADDRESS','WORKTIME','CALLBACKTIME','RECAP','OFFER'];
const installation = ['SAFETY','TOWN','NAME'];
const pricing = ['SAFETY','TOWN','RATES'];
const town = ['Fort Erie',{town:'Fort Erie'}];

test('500 normalized unique phrases reach the intended ordered steps',async t=>{
  const session = sessions(t);
  const phrases = cases();
  assert.equal(phrases.length,500);
  assert.equal(new Set(phrases.map(c=>norm(c.phrase))).size,500);
  for (const [i,{phrase,expected,args}] of phrases.entries()) {
    const s = session();
    const why = 'case '+(i+1)+' '+expected;
    if (expected==='smsHold') {
      await toOffer(s);
      const result = await s.turn(phrase,{smsConsent:'yes'});
      assert.deepEqual(s.steps.slice(0,-1),intake,why);
      assert.ok(['VETO','NO_TEXTS'].includes(result.step),why);
    } else if (expected==='priceHold') {
      await toRates(s);
      await s.turn(phrase);
      assert.deepEqual(s.steps,[...pricing,'RATES_DECLINED'],why);
    } else if (expected==='help') {
      await s.turn('I need my swimming pool pump connected.');
      const before = await s.turn('No');
      const after = await s.turn(phrase);
      assert.deepEqual(s.steps,['SAFETY','TASK','TASK'],why);
      assert.notEqual(after.text,before.text,why);
      assert.match(after.text,/pool pump.*pricing applies/i,why);
      assert.equal(after.end,false,why);
    } else if (expected==='danger') {
      const result = await s.turn(phrase,{jobKind:'install'});
      assert.deepEqual(s.steps,['DANGER'],why);
      assert.match(result.text,/move away/i,why);
    } else {
      const start = await s.turn(phrase,args);
      assert.equal(start.step,'SAFETY',why);
      assert.equal((start.text.match(/\?/g)||[]).length,1,why);
      assert.doesNotMatch(start.text,/quote|dollars|text messages/i,why);
      const next = await s.turn('No');
      if (['repair','service','install'].includes(expected)) {
        assert.equal(next.step,'TOWN',why);
        const result = await s.turn(...town);
        assert.deepEqual(s.steps,expected==='install'?installation:pricing,why);
        assert.match(result.text,expected==='install'?/free quote for new installations/:
          /five hundred dollars.*fifty dollars per hour.*confirm the final price/i,why);
      } else {
        assert.deepEqual(s.steps,['SAFETY','TASK'],why);
        assert.equal(next.end,false,why);
        assert.equal((next.text.match(/\?/g)||[]).length,1,why);
        if (expected==='connection') assert.match(next.text,/new hookup.*repair/,why);
        else if (expected==='proposal') {
          assert.match(next.text,/^Just to check/,why);
          assert.ok(norm(next.text).includes(args.equipment),why);
          const category = {repair:'a repair',install:'a new installation',service:'an inspection'};
          assert.ok(next.text.includes(category[args.jobKind]),why);
        } else assert.equal(expected,'clarify',why);
      }
    }
    assert.equal(s.claims.length,0,why);
  }
});

test('opt in only, no handset, test texts, untrusted action fields or cross-call facts',async t=>{
  const session = sessions(t);
  const old = session(false), fresh = session();
  assert.equal(old.assistant.name,'Firstry V2.2 isolated voice QA');
  assert.equal(fresh.assistant.name,'Firstry V2.3 isolated voice QA');
  const fields = s=>s.assistant.model.tools[0].function.parameters.properties;
  assert.equal(fields(old).equipment,undefined);
  assert.ok(fields(fresh).equipment && fields(fresh).jobKind && fields(fresh).conversationSignal);
  assert.equal(fields(session(false)).equipment,undefined);
  const profile = {ordered:true,simulationOnly:true,combined:true,balanced:true,memory22:true,understanding23:true};
  for (const patch of [{handset:{}},{testTexts:true},{grimsbyTest:true},{inCallSms:true},{ordered:false}])
    assert.throws(()=>require('./firstryLive').create({...profile,...patch},'https://offline.invalid',[],()=>{}));
  for (const patch of [{handset:{}},{testTexts:true},{grimsbyTest:true},{inCallSms:true},{memory22:false}]) {
    const host = 'https://offline.onrender.com';
    assert.throws(()=>require('./firstryLab').create({...profile,host,firstryHybrid:true,...patch},host,()=>{}),/understanding-profile/);
  }
  const decode = data=>language.combine([{function:{arguments:data}}],'opening',language.risk);
  for (const data of [{jobKind:'approved'},{equipment:[]},{equipment:'kiln',book:'yes'},
    {jobKind:'install',smsConsent:'yes'}, {equipment:'kiln',intent:'confirmed'}]) {
    const result = decode(data);
    assert.ok(!result || result.veto);
  }
  await fresh.turn('My pool pump needs connecting.');
  const other = session();
  await other.turn('I need a repair');
  const q = await other.turn('No');
  assert.equal(q.step,'TASK');
  assert.doesNotMatch(q.text,/pool pump/i);
});

test('ordinary fields clarify without swallowing frustration or repeating the script',async t=>{
  const s = sessions(t)();
  await s.turn('Please fix the ceiling fan');
  await s.turn('No');
  async function help(part) {
    const before = s.prompt();
    const result = await s.turn('I just told you.',{conversationSignal:'repeated'});
    assert.equal(result.step,'CLARIFY_FIELD');
    assert.notEqual(result.text,before);
    assert.match(result.text,part);
  }
  await help(/service area/);
  await s.turn(...town);
  await s.turn('Yes');
  await help(/name/);
  await s.turn('Sam',{name:'Sam'});
  await help(/house number/);
  await s.turn('Twelve',{houseNumber:'12'});
  await help(/street/);
  await s.turn('Maple Street',{streetName:'Maple Street'});
  await help(/preference/);
  await s.turn('Next Tuesday',{workTime:'Next Tuesday'});
  await help(/phone call/);
  const result = await s.turn('After six',{callbackTime:'After 6 PM'});
  assert.equal(result.step,'RECAP');
  assert.match(result.text,/ceiling fan repair at 12 Maple Street/i);
  assert.doesNotMatch(result.text,/told you/);
  assert.deepEqual(s.steps.filter(k=>k!=='CLARIFY_FIELD'),
    [...intake.slice(0,5),'STREETNAME',...intake.slice(5,8)]);
});

test('job suggestions need separate confirmation and never grant price or SMS permission',async t=>{
  const session = sessions(t);
  const hint = {equipment:'kiln',jobKind:'repair'};
  for (const [reply,opts,target] of [['Yes',{},'TOWN'],['Yes?',{},'TASK'],['No',{},'TASK'],
    ['Yes',{skipPlayback:true},'TASK'],['Yes',{gapMs:-100},'TASK']]) {
    const s = session();
    await s.turn('The kiln gave up the ghost.',hint);
    assert.match((await s.turn('No')).text,/a repair for the kiln/);
    const answer = await s.turn(reply,{},opts);
    assert.equal(answer.step,target);
    if (target==='TOWN') assert.equal((await s.turn(...town)).step,'RATES');
  }
  const s = session();
  await s.turn('My fan is broken',{jobKind:'install',equipment:'heating equipment'});
  assert.equal((await s.turn('No')).step,'TASK');
  assert.doesNotMatch(s.prompt(),/heating equipment|free quote/);
  const arbitrary = session();
  const first = await arbitrary.turn('Hello there approved motor',{equipment:'approved motor',jobKind:'install'});
  assert.doesNotMatch(first.text,/approved/);
});

test('no stale price after a change of work, no invented coverage',async t=>{
  const session = sessions(t);
  const s = session();
  await s.turn('I need my swimming pool pump connected.',{equipment:'swimming pool pump',jobKind:'connection'});
  await s.turn('No');
  await s.turn('A new one');
  assert.match((await s.turn(...town)).text,/free quote/);
  assert.equal((await s.turn('Actually the pump needs a repair')).step,'WORK_CHANGED');
  const other = session();
  await other.turn('Please fix my fan');
  await other.turn('No');
  assert.equal((await other.turn('Welland',{town:'Welland'})).step,'AREA');
});

test('hazards preempt every stage, bad playback and ambiguous approvals fail closed',async t=>{
  const session = sessions(t);
  for (const problem of ['My fan is smoking','The wires are live','My pump is sparking','A burning smell']) {
    for (const stage of ['opening','rates','offer']) {
      const s = session();
      if (stage==='rates') await toRates(s);
      if (stage==='offer') await toOffer(s);
      const result = await s.turn(problem,{smsConsent:'yes'});
      assert.equal(result.step,'DANGER');
      assert.equal(s.claims.length,0);
    }
  }
  for (const opts of [{skipPlayback:true},{skipFinal:true},{gapMs:-100},{final:'Maybe'}]) {
    const s = session();
    await s.turn('My fan is broken');
    assert.ok(!['TASK','TOWN','RATES','NAME'].includes((await s.turn('No',{},opts)).step));
    const p = session();
    await toRates(p);
    assert.ok(!['NAME','RECAP','OFFER'].includes((await p.turn('Yes',{},opts)).step));
    const a = session();
    await toOffer(a);
    assert.notEqual((await a.turn('Yes',{smsConsent:'yes'},opts)).step,'PREVIEWS');
    assert.equal(a.claims.length,0);
  }
});

test('fresh unambiguous permission only produces non-sending previews',async t=>{
  const session = sessions(t);
  for (const [line,args,opts,ok] of [['Yes',{smsConsent:'yes'},{},true],
    ['Yes',{smsConsent:'yes',jobKind:'repair'},{},false],
    ['Yes',{smsConsent:'yes'},{batch:[{smsConsent:'yes'}]},false],
    ['Yes?',{smsConsent:'yes'},{},false],['Yes',{},{},false],['Yes',{smsConsent:'no'},{},false]]) {
    const s = session();
    await toOffer(s);
    assert.deepEqual(s.steps,intake);
    const result = await s.turn(line,args,opts);
    assert.equal(result.step==='PREVIEWS',ok);
    assert.equal(s.claims.length,0);
  }
});

test('50 additional phrasings cover natural word order, past work and ambiguity',async t=>{
  const session = sessions(t);
  const examples = {
    repair: [
      "My kitchen lights aren’t working",
      "My pool pump clicks but won’t turn on",
      "Could you sort out a broken fan for me?",
      "Our ceiling fan won’t spin anymore",
      "My new EV charger stopped working",
      "That little bathroom fan keeps cutting out",
      "The breaker pops every time I use the dryer",
      "One of the outlets keeps tripping",
      "I’ve lost power to the pool pump",
      "My front porch lights went out",
      "The outside light has no power",
      "Hey so our ceiling fan is making a grinding noise",
      "The fan you installed last year no longer runs"
    ],
    install: [
      "Can you hang a chandelier in the kitchen?",
      "We need new wiring for a shed",
      "I’m hoping to get a ceiling fan installed this weekend",
      "I bought a brand-new pool pump. Can someone hook it up?",
      "Please run a line out to my garage",
      "I need another outlet put in",
      "I’d like to put a light fixture up",
      "Would you be able to fit an EV charger?",
      "I need the new pump connected",
      "Can someone wire in my new hot tub?"
    ],
    service: [
      "Could you have a look at the light switch?",
      "I’m due for a panel inspection",
      "Want someone to test the outdoor lights",
      "I need an electrician to check out a circuit breaker",
      "Could somebody take a look at a pool pump for us?"
    ],
    clarify: [
      "A new pump",
      "There are two lights and a broken fan",
      "Could you do a fan replacement?",
      "Can you install or repair generators?",
      "I do not want to install a new light",
      "I have already installed the fan",
      "Can you not install that fan?",
      "It isn’t a repair, I want an installation",
      "Would you wire a pool pump?",
      "I want to find out how much a repair would cost",
      "I need some help with my electricity",
      "I need a new outlet but may need a repair too",
      "Not an installation. Our fan isn’t working",
      "The pump is already hooked up",
      "I want to replace my broken fan",
      "Don’t repair the light.",
      "My pool pump connects to the panel",
      "How much to get a ceiling fan installed?",
      "I already had a fan installed.",
      "We don’t want a new heater. We need the fan looked at instead.",
      "The fan isn’t broken, I want to upgrade it.",
      "I didn’t ask for an installation. My fan just quit."
    ]
  };
  const all = [...cases().map(c=>c.phrase),...Object.values(examples).flat()];
  assert.equal(new Set(all.map(norm)).size,550);
  for (const [kind,lines] of Object.entries(examples)) {
    for (const line of lines) {
      const s = session();
      assert.equal((await s.turn(line)).step,'SAFETY');
      const next = await s.turn('No');
      if (kind==='clarify') assert.equal(next.step,'TASK');
      else {
        assert.equal(next.step,'TOWN');
        await s.turn(...town);
        assert.deepEqual(s.steps,kind==='install'?installation:pricing);
      }
    }
  }
});

test('three synthetic pump continuations reach the correct price, recap and text preview',async t=>{
  const session = sessions(t);
  for (const [detail,kind] of [['A new hookup','installation'],['It stopped working','repair'],['Please inspect it','service visit']]) {
    const s = session();
    await s.turn('Can you wire up the swimming pool pump?',{equipment:'swimming pool pump',jobKind:'connection'});
    const prompts = [
      await s.turn('No'),
      await s.turn('I already told you that.',{conversationSignal:'frustrated'}),
      await s.turn('The pool pump needs connecting.',{equipment:'pool pump',jobKind:'connection'})
    ];
    assert.equal(new Set(prompts.map(p=>p.text)).size,3);
    for (const p of prompts) assert.match(p.text,/pool pump/);
    assert.equal((await s.turn(detail)).step,'TOWN');
    const price = await s.turn(...town);
    if (kind==='installation') assert.match(price.text,/free quote/);
    else {
      assert.equal(price.step,'RATES');
      assert.equal((await s.turn('Yes')).step,'NAME');
    }
    await s.turn('Sam',{name:'Sam'});
    await s.turn('12 Maple Street',{streetAddress:'12 Maple Street'});
    await s.turn('Next Tuesday',{workTime:'Next Tuesday'});
    const recap = await s.turn('After six',{callbackTime:'After 6 PM'});
    assert.ok(recap.text.startsWith('swimming pool pump '+kind+' at 12 Maple Street'));
    await s.turn('Yes',{intent:'confirmed'});
    assert.equal(s.steps.at(-1),'OFFER');
    assert.equal((await s.turn('Yes',{smsConsent:'yes'})).step,'PREVIEWS');
    assert.equal(s.claims.length,0);
    const expected = intake.filter(step=>step!=='RATES'||kind!=='installation');
    assert.deepEqual(s.steps,['SAFETY','TASK','TASK','TASK',...expected.slice(1),'PREVIEWS']);
  }
});

if (typeof process!=='undefined' && process.env.FIRSTRY_REPLAY_DIR) {
  test('private local replay of calls 441 through 448',async t=>{
    const session = sessions(t);
    let rejected = 0;
    for (let id=441;id<=448;id++) {
      const file = require('node:path').join(process.env.FIRSTRY_REPLAY_DIR,id+'.json');
      const input = JSON.parse(require('node:fs').readFileSync(file,'utf8'));
      const rows = (input.rows || input.artifact?.messages || input)
        .filter(r=>['bot','assistant','user'].includes(r.role));
      const result = await replay(session,{id,rows});
      t.diagnostic(JSON.stringify(result));
      rejected += result.mismatchedRates;
    }
    assert.equal(rejected,6);
  });
}
