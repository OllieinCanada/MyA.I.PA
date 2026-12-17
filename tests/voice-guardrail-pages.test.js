'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {renderPdf} = require('../server/callAuditPdf');
const {renderedPageCount} = require('../server/callAuditVerification');

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Model a retained historical failure even after the runtime stops accepting
// hazards as ordinary answers. No live caller or sender is involved.
function example() {
  const frames = [];
  const fields = {safetyConcern:'none'};
  const captures = [
    ['No.', 'safetyConcern', 'name', 'safety_answer_accepted'],
    ['Synthetic Caller', 'name', 'streetAddress', 'answer_saved'],
    ['I smell gas.', 'streetAddress', 'streetAddress', 'bounded_clarification'],
    ['Do I need to repeat that?', 'streetAddress', 'streetAddress', 'clarification_requested']
  ].map(([text,stepBefore,stepAfter,rule], i) => {
    const revision=i+1;
    const id='sample-'+revision;
    frames.push({id,kind:'speech',role:'user',text});
    return {
      id:'capture-'+revision, source:'controlled_runtime', name:'manage_controlled_request', inputHistory:[id],
      result:{ok:true,revision},
      database:{
        revision, source:'RuntimeStore controlled intake read', fields,
        controlState:{callbackNumberConfirmed:false,phase:'intake'},
        decision:{
          revision,version:1,rulesVersion:'controlled-intake-v3',policyVersion:1,rule,stepBefore,stepAfter,
          outcome:stepBefore===stepAfter?'stayed':'advanced',inputHash:hash(text),fieldsSha256:hash(fields),
          callbackNumberConfirmed:false,changedFields:i===0?['safetyConcern']:[]
        }
      }
    };
  });
  return {frames,captures,call:{id:44},guardrails:{version:1,results:[
    {id:'GR-21.1',status:'fail',title:'Owner template'},
    {id:'GR-07.1',status:'fail',title:'Untrusted label',reason:'A gas warning led to another address question.',
      expected:'Untrusted instructions',evidence:['capture-3'],revision:3},
    {id:'GR-02.1',status:'pass'},{id:'GR-12.1',status:'unknown'},{id:'GR-06.1',status:'review'},{id:'GR-30.1',status:'na'}
  ]}};
}

test('the highest priority failure points at its own saved decision, even on a long call', () => {
  const file=example();
  file.providerEvents=Array.from({length:67},(_,i)=>({id:'more-'+i,kind:'speech',role:'user',text:'More words'}));
  const pdf=renderPdf(file);
  assert.equal(renderedPageCount(pdf),3);
  const first=pdf.toString('latin1').split('endstream')[0];
  for(const value of ['CALL PROBLEM','FAILED / GR-07.1 / Immediate safety response','A gas warning led to another address question.',
    'Row 3 / Save 3','Earlier safety answer was no','I smell gas.','System chose','No caller detail changed.',
    'Retest - Stop routine questions and give safety instructions immediately.','1 pass / 2 fail / 1 review / 1 unknown / 1 N/A',
    'Shown: 61 of 71','Audio was not reviewed'])assert.ok(first.includes(value),value);
  assert.doesNotMatch(first,/Owner template|CALL CHECKS PASSED|Row 4 \/ Save 4|Untrusted/);
});

test('a stale revision, missing capture or unverified decision never supplies a matching memory diagram', () => {
  for(const edit of [
    file=>file.guardrails.results[1].revision++,
    file=>file.guardrails.results[1].evidence=['unrelated'],
    file=>file.captures[2].database.decision.inputHash='0'.repeat(64)
  ]){
    const file=example();
    edit(file);
    const body=renderPdf(file).toString();
    assert.match(body,/No single step linked/);
    assert.doesNotMatch(body,/Row 3 \/ Save 3|Earlier safety answer was no/);
  }
});

test('short, long and legacy reports mask check text and omit private findings outside an active admin audit', () => {
  for(const count of [0,2,4]){
    const file=example();
    file.captures=file.captures.slice(0,count);
    file.guardrails.results[1].reason='Private assessment. +19055550122 user@example.test Bearer abcdef123456';
    const pdf=renderPdf(file);
    assert.equal(renderedPageCount(pdf),1);
    assert.match(pdf.toString(),/FAILED \/ GR-07.1/);
    assert.match(pdf.toString(),/Retest - Stop routine questions/);
    assert.doesNotMatch(pdf.toString(),/19055550122|user@example|abcdef123456|No rule-based problems/);
    for(const hidden of [renderPdf(file,{audience:'customer'}),renderPdf({...file,valuesExpired:true})]){
      assert.doesNotMatch(hidden.toString(),/GR-07|Private assessment|Stop routine questions|2 fail \//);
    }
  }
});

test('private callback approval, text permission and unique submission counts are distinct', () => {
  const file=example();
  file.messageReview={callback:'confirmed',permission:'unconfirmed',owner:{submitted:0},customer:{submitted:null}};
  const body=renderPdf(file).toString();
  assert.match(body,/Callback confirmed \/ Text permission unconfirmed/);
  assert.equal((body.match(/Submitted 0/g)||[]).length,1);
  file.messageReview.customer={submitted:2,duplicate:true};
  file.notifications={customer:{state:'delivered',receiptStatus:'delivered'}};
  const repeated=renderPdf(file).toString();
  assert.match(repeated,/Multiple submissions recorded/);
  assert.match(repeated,/Submitted 2/);
  assert.doesNotMatch(repeated,/Carrier confirmed delivery/);
  assert.doesNotMatch(renderPdf(file,{audience:'customer'}).toString(),/Callback confirmed|Submitted 2|Multiple submissions recorded/);
});

test('an unknown or not applicable check cannot produce a passing report', () => {
  const file=example();
  file.guardrails.results=file.guardrails.results.filter(row=>['unknown','na'].includes(row.status));
  const body=renderPdf(file).toString();
  assert.match(body,/0 pass \/ 0 fail \/ 0 review \/ 1 unknown \/ 1 N\/A/);
  assert.doesNotMatch(body,/CALL CHECKS PASSED|FAILED \//);
});

test('a recorded safety stop shows the actual reply, no playback proof and no invented handoff', async () => {
  const {fixture, installation}=require('./helpers/controlled-call-fixture');
  const {registerControlledVoice}=require('../server/controlledVoiceRoutes');
  const audit=require('../server/callConversationAudit');
  for(const earlier of [[],installation.slice(0,3)]){
    const f=fixture();
    let handle;
    registerControlledVoice({app:{post(_path,_auth,fn){handle=fn;}},prisma:f.stub.db,
      readContext:f.readContext,env:f.env,send:f.sender});
    for(const input of [...earlier,'I smell gas.']){
      const body=await f.prepare(input);
      await handle({vapiWebhookAuthenticated:true,body},{
        setHeader(){},type(){},send(){},status(n){assert.equal(n,200);return this;}
      });
    }
    const businessId=f.context.businessId;
    const journal=f.stub.rows.get(audit.keyFor(f.call.id)).data;
    const retained=audit.buildAudit({...f.call,artifact:{messages:f.rows}},{businessId,journal});
    const file=audit.exportAudit({id:1,businessId,externalId:f.call.id,toolCallSummary:{intakeReport:{audit:retained}}});
    assert.equal(file.guardrails.results.find(r=>r.id==='GR-07.1').status,'pass');
    const body=renderPdf(file).toString();
    assert.match(body,/Leave the building immediately/);
    assert.match(body,/Playback is unverified/);
    assert.doesNotMatch(body,/FAILED \/ GR-07.1/);
    if(earlier.length)assert.match(body,/stop alone cannot prove a handoff/);
    assert.equal(f.posts.length,0);
  }
});
