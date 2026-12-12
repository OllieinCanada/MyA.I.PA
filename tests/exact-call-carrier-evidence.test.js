'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {inspectCarrier, providerState, eventProjection} = require('../scripts/exact-call-carrier-evidence');
const sid = 'CA' + 'a'.repeat(32), account = 'AC' + 'b'.repeat(32), caller = '+15555550101', called = '+15555550102';
function fixture(options = {}) {
  const requests = [], env = {TWILIO_ACCOUNT_SID: account, TWILIO_AUTH_TOKEN: 'SECRET_AUTH'};
  const fetchImpl = async (url, init) => {
    requests.push(url); assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error');
    assert.ok(url.startsWith('https://api.twilio.com/2010-04-01/Accounts/' + account + '/Calls/' + sid)
      || url === 'https://api.twilio.com/2010-04-01/Accounts/' + account + '/Calls.json?ParentCallSid=' + sid + '&PageSize=100');
    if (options.offline || options.eventsUnavailable && url.includes('/Events')) throw Error('SECRET_FAILURE');
    let data;
    if (url.includes('/Calls.json?')) data = {calls: options.child ? [{sid:'CA'+'e'.repeat(32),account_sid:account,
      parent_call_sid: options.foreignChild ? 'CA'+'f'.repeat(32) : sid,status:'completed',direction:'outbound-dial',duration:'25',to:'+15555550109'}] : [],next_page_uri:options.more ? '/SECRET_NEXT_URL' : null};
    else if (url.endsWith('.json')) data = {sid: options.wrongSid ? 'CA' + 'c'.repeat(32) : sid,
      account_sid: options.wrongAccount ? 'AC' + 'c'.repeat(32) : account,
      from: options.wrongCaller ? '+15555550103' : caller, to: options.wrongCalled ? '+15555550104' : called,
      status: 'completed', direction: 'inbound', duration: '0', start_time: 'Sat, 12 Dec 2026 16:14:40 +0000',
      end_time: 'Sat, 12 Dec 2026 16:14:41 +0000', auth_token: 'SECRET_TOKEN'};
    else if (url.includes('/Events.json')) data = {events: [{request: {url: 'https://api.example.invalid/inbound?token=SECRET_URL', method: 'POST',
      parameters: {AccountSid: account, CallSid: options.foreignEvent ? 'CA' + 'c'.repeat(32) : sid, secret: 'SECRET_PARAMETER'}},
      response: {response_code: 200, request_duration: 197, date_created: '2026-12-12T16:14:41Z',
        response_body: '<Response><Connect><Stream url="wss://example.invalid?token=SECRET_STREAM" /></Connect><Hangup/></Response>'}}], next_page_uri: options.more ? '/SECRET_NEXT_URL' : null};
    else if (url.includes('/Notifications.json')) data = {notifications: [{account_sid: account, call_sid: sid, error_code: '11200', log: 'ERROR',
      message_text: 'SECRET_PROVIDER_MESSAGE', date_created: '2026-12-12T16:14:41Z'}], next_page_uri: null};
    else throw Error('Unexpected endpoint');
    return {ok: true, json: async () => data};
  };
  return {input: {savedSid: sid, providerSid: sid, providerAccountSid: account, caller, called, env, fetchImpl}, requests};
}
test('exact call/account/numbers are verified before reading events; zero duration is retained', async () => {
  const f = fixture(), r = await inspectCarrier(f.input);
  assert.equal(r.status, 'read'); assert.equal(r.identityVerified, true);
  assert.equal(r.call.status, 'completed'); assert.equal(r.call.durationSeconds, 0);
  assert.equal(r.call.endInitiator, 'unproven');
  assert.equal(r.call.endedAt, '2026-12-12T16:14:41.000Z');
  assert.deepEqual(r.events.rows[0].twimlVerbs, ['response','connect','stream','hangup']);
  assert.equal(r.events.rows[0].requestHost, 'api.example.invalid');
  assert.equal(r.notifications.rows[0].errorCode, 11200);
  assert.equal(f.requests.length, 4);
  assert.equal(JSON.stringify(r).includes('SECRET'), false);
  assert.equal(JSON.stringify(r).includes(caller), false);
  assert.equal(JSON.stringify(r).includes(called), false);
});
test('missing, malformed, conflicting carrier IDs or accounts perform no requests', async () => {
  for (const patch of [{savedSid: null},{providerSid: '../Calls'},{providerSid: 'CA'+'c'.repeat(32)},
    {providerAliasSid:'CA'+'c'.repeat(32)},{providerAccountSid:'AC'+'c'.repeat(32)},{caller:'not-a-phone'}]) {
    const f = fixture(), r = await inspectCarrier({...f.input, ...patch});
    assert.equal(r.status, 'unavailable'); assert.equal(f.requests.length, 0);
  }
});
test('foreign returned SID, account or endpoint numbers stop before event reads', async () => {
  for (const options of [{wrongSid:true},{wrongAccount:true},{wrongCaller:true},{wrongCalled:true}]) {
    const f = fixture(options), r = await inspectCarrier(f.input);
    assert.equal(r.reason, 'carrier_scope_mismatch'); assert.equal(r.call, null); assert.equal(f.requests.length, 1);
  }
});
test('unavailable carrier reads are unknown, not failed or completed calls', async () => {
  const f = fixture({offline:true}), r = await inspectCarrier(f.input);
  assert.equal(r.status, 'unavailable'); assert.equal(r.call, null); assert.equal(f.requests.length, 1);
});
test('event read failure preserves verified call metadata without claiming no carrier errors', async () => {
  const f = fixture({eventsUnavailable:true}), r = await inspectCarrier(f.input);
  assert.equal(r.status, 'read'); assert.equal(r.events.status, 'unavailable'); assert.equal(r.notifications.status, 'read');
});
test('foreign event identifiers exclude all event rows', async () => {
  const r = await inspectCarrier(fixture({foreignEvent:true}).input);
  assert.equal(r.events.status, 'unavailable'); assert.deepEqual(r.events.rows, []);
});
test('pagination is reported honestly and never follows an arbitrary next URL', async () => {
  const f = fixture({more:true}), r = await inspectCarrier(f.input);
  assert.equal(r.events.truncated, true); assert.equal(f.requests.length, 4);
  assert.equal(f.requests.some(u => u.includes('SECRET_NEXT_URL')), false);
});
test('direct child call legs retain separate durations after their exact parent/account match', async () => {
  const r=await inspectCarrier(fixture({child:true}).input);
  assert.equal(r.call.durationSeconds,0);assert.equal(r.relatedCalls.status,'read');
  assert.equal(r.relatedCalls.rows[0].durationSeconds,25);assert.equal(r.relatedCalls.rows[0].destinationLast4,'0109');
  assert.equal(r.relatedCalls.rows[0].parentIdentityVerified,true);
  const foreign=await inspectCarrier(fixture({child:true,foreignChild:true}).input);
  assert.equal(foreign.relatedCalls.status,'unavailable');assert.deepEqual(foreign.relatedCalls.rows,[]);
});
test('request URLs, raw parameters, XML attributes, XML text and provider messages stay omitted', () => {
  const r = eventProjection({request:{url:'https://user:SECRET@example.invalid/SECRET_PATH?token=SECRET_QUERY',method:'POST',parameters:{caller:'SECRET_NUMBER'}},
    response:{response_body:'<Response><Say>SECRET_WORDS</Say><Hangup/></Response>',response_code:200}});
  assert.deepEqual(r.twimlVerbs, ['response','say','hangup']);
  assert.equal(JSON.stringify(r).includes('SECRET'), false);
  assert.equal(r.bodyOmitted, true); assert.equal(r.parametersOmitted, true);
});
test('oversized or non-XML response is not treated as inspected TwiML', () => {
  for (const body of ['<html><Hangup/></html>', 'x'.repeat(1024*1024+1)]) {
    const r=eventProjection({response:{response_body:body}});assert.equal(r.twimlInspected,false);assert.deepEqual(r.twimlVerbs,[]);
  }
});
test('TwiML verb clipping is explicit', () => {
  const r=eventProjection({response:{response_body:'<Response>'+'<Pause/>'.repeat(80)+'</Response>'}});
  assert.equal(r.twimlVerbs.length,60);assert.equal(r.twimlVerbsTruncated,true);
});
test('provider timestamps and dotted ending reasons remain separate; update is not a call end', () => {
  const r=providerState({status:'ended',endedReason:'call.in-progress.twilio-completed-call',cost:0,
    createdAt:'2026-12-12T16:14:40Z',updatedAt:'2026-12-12T16:24:48Z',headers:'SECRET_HEADER',endedMessage:'SECRET_ERROR'});
  assert.equal(r.endedReason,'call.in-progress.twilio-completed-call');assert.equal(r.endedAt,null);
  assert.equal(r.updatedAtIsCallEndTime,false);assert.equal(r.cost,0);assert.equal(r.endedMessagePresent,true);
  assert.equal(JSON.stringify(r).includes('SECRET'),false);
});
