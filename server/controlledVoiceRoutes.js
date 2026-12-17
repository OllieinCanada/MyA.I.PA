'use strict';
const runtime = require('./controlledCallRuntime');
const {BASE_PATH} = require('./controlledConversationPolicy');
function registerControlledVoice({app, authenticate, prisma, readContext, suppressionChecker, env = process.env,
  send, captureExchange = require('./callConversationAudit').captureExchange,
  logFailure = record => console.warn('[voice:controlled-turn]', JSON.stringify(record))}) {
  app.post(BASE_PATH + '/chat/completions', authenticate, async (req, res) => {
    const receivedAt = Date.now();
    res.setHeader('Cache-Control', 'private, no-store');
    let submission = null;
    const dispatch = send || (input => require('./automaticCallNotifications').executeAutomaticCallNotifications({
      ...input, prisma, authenticated: true, readContext, suppressionChecker, env}));
    try {
      const result = await runtime.run({prisma, authenticated: req.vapiWebhookAuthenticated === true,
        body: req.body, readContext, env, send: async input => {
          submission = {...input}; submission.result = await dispatch(input); return submission.result;
        }});
      if (!result.duplicate) {
        const id = 'controlled-revision-' + result.row.revision;
        const tool = {id, name: 'manage_controlled_request', parameters: {action: 'update', expectedRevision: result.row.revision - 1, fields: result.row.fields}};
        await captureExchange({prisma, receivedAt, authenticated: true, context: result.context, businessId: result.context.businessId,
          message: {...result.message, controllerExchange: true, toolCallList: [tool, ...(submission ? [submission.toolCall] : [])]},
          results: [{toolCallId: id, name: tool.name, result: JSON.stringify({ok: true, revision: result.row.revision,
            fields: result.row.fields, nextField: result.row.pending?.field, nextQuestion: result.text,
            ready: Boolean(result.receipt?.complete), missingFields: [...new Set([...(result.row.disputedFields || []),result.row.unresolvedField].filter(Boolean))],
            callbackNumberConfirmed: result.row.callbackConfirmed === true,
            decisionReason: result.reason, ...(result.receipt ? {notificationResult: result.receipt} : {})})},
            ...(submission ? [{toolCallId: submission.toolCall.id, name: submission.toolCall.name, result: JSON.stringify(submission.result)}] : [])]}).catch(() => {});
      }
      const streaming = req.body?.stream === true;
      res.type(streaming ? 'text/event-stream' : 'application/json');
      return res.send(runtime.completion(result, streaming));
    } catch (error) {
      const code = /^controlled_|^notification_/.test(error.code || '') ? error.code : 'controlled_runtime_unavailable';
      const diagnosticCode = /^(?:controlled_[a-z_]{1,100}|notification_[a-z_]{1,100}|VAPI_BUSINESS_ROUTE_[A-Z_]{1,100})$/.test(error.code || '') ? error.code : 'controlled_runtime_unavailable';
      const callId = req.body?.call?.id;
      const trace=runtime.rejectionEvidence(error);
      const pendingFinal = code === 'controlled_final_transcript_pending' && trace && !submission;
      const questionRecovery = code === 'controlled_answer_question_mismatch' && trace && !submission
        && trace.rejection.expectedQuestionSource === 'runtime_guard'
        && typeof trace.rejection.expectedQuestion === 'string' && trace.rejection.expectedQuestion.length > 0;
      const guardedHelp = trace && !submission && ({
        controlled_turn_limit:'I cannot safely continue this intake. I have not submitted this request. Please contact the business directly. You can end the call when you are ready.',
        controlled_submission_requires_inspection:'An earlier submission needs checking. I cannot confirm its outcome and will not send it again. Please contact the business to check the request.'
      })[code];
      const responseStatus = pendingFinal || questionRecovery || guardedHelp ? 200 : code.includes('auth') || code.includes('route') ? 403 : 409;
      if(trace&&!submission){
        try{await captureExchange({prisma, receivedAt, authenticated:true,context:trace.context,businessId:trace.context.businessId,
          message:trace.message,results:[],failure:{code:trace.rejection.code},
          rejection:{...trace.rejection,httpStatus:responseStatus,dispatchInvoked:false}});}catch{/* Reporting never changes the rejection or retries a send. */}
      }
      try { logFailure({code:diagnosticCode,
        callReference:typeof callId === 'string' && callId.length <= 180 ? require('node:crypto').createHash('sha256').update(callId).digest('hex') : null,
        assistantIdPresent:typeof req.body?.call?.assistantId === 'string',
        phoneNumberIdPresent:typeof req.body?.call?.phoneNumberId === 'string',
        timestampKind:req.body?.timestamp == null ? 'absent' : typeof req.body.timestamp,
        responseStatus}); } catch { /* Diagnostic failure never changes the response or permits a retry. */ }
      if (submission) {
        try {
          const context = await readContext(submission.message.call);
          await captureExchange({prisma, receivedAt, authenticated: true, context, businessId: context.businessId,
            message: {...submission.message, controllerExchange: true, toolCallList: [submission.toolCall]}, results: [], failure: {code}});
        } catch { /* The durable sending claim still prevents a retry. */ }
      }
      if (pendingFinal || questionRecovery || guardedHelp) {
        const streaming = req.body?.stream === true;
        res.type(streaming ? 'text/event-stream' : 'application/json');
        return res.status(200).send(runtime.completion({text:questionRecovery ? (trace.rejection.recoveryText || trace.rejection.expectedQuestion) : guardedHelp || trace.rejection.recoveryText, endCall:false}, streaming));
      }
      return res.status(code.includes('auth') || code.includes('route') ? 403 : 409).json({error: {code, message: 'The call state needs verification. No fallback model response was generated.'}});
    }
  });
}
module.exports = {registerControlledVoice};
