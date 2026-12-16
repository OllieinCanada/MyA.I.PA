'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const audit = require('../server/callConversationAudit');
const reviewer = require('../server/callRepairReview');
const {renderPdf} = require('../server/callAuditPdf');
const {registerControlledVoice} = require('../server/controlledVoiceRoutes');
const {fixture, installation} = require('./helpers/controlled-call-fixture');

// An early exit can follow several correct saves, without any rejected answers.
test('QA-11 a customer disconnect during intake cannot pass the audit or printed checks', async () => {
  const f = fixture();
  let route;
  registerControlledVoice({app:{post(_path,_auth,r){route=r;}}, prisma:f.stub.db,
    readContext:f.readContext, env:f.env, send:f.sender, logFailure:()=>{}});
  async function say(text) {
    const body = await f.prepare(text, {after:f.rows.at(-1)?.endTime || 0});
    await route({vapiWebhookAuthenticated:true,body}, {
      setHeader(){}, type(){}, send(){}, status(n){assert.equal(n,200);return this;}
    });
  }
  function report({late=false, endedReason='customer-ended-call'} = {}) {
    const businessId = f.context.businessId;
    const journal = structuredClone(f.stub.rows.get(audit.keyFor(f.call.id)).data);
    const messages = [...f.rows];
    if (late) messages.push({role:'user',message:'Hang on.',time:messages.at(-1).endTime+10});
    const evidence = audit.buildAudit({...f.call,endedReason,artifact:{messages}}, {businessId,journal});
    return audit.exportAudit({id:1,businessId,endedReason,toolCallSummary:{intakeReport:{audit:evidence}}});
  }
  for (const text of installation.slice(0,4)) {
    await say(text);
    const file = report();
    assert.equal(file.assessment.status,'needs_review');
    assert.equal(file.findings.filter(flag=>flag.code==='CALLER_EXIT_DURING_INTAKE').length,1);
    assert.ok(reviewer.inspect(file).signals.includes('caller_exit_during_intake'));
    assert.match(renderPdf(file).toString('latin1'),/CALL NEEDS CHECKING/);
  }
  const incomplete = report({late:true});
  assert.equal(incomplete.assessment.status,'evidence_incomplete');
  assert.ok(reviewer.inspect(incomplete).signals.includes('incomplete'));
  assert.ok(!incomplete.findings.some(flag=>flag.code==='CALLER_EXIT_DURING_INTAKE'));
  assert.ok(!report({endedReason:'assistant-ended-call'}).findings.some(flag=>flag.code.startsWith('CALLER_EXIT_')));
  await say('Cancel.');
  assert.ok(!report().findings.some(flag=>flag.code.startsWith('CALLER_EXIT_')));
  assert.equal(f.posts.length,0);
});
