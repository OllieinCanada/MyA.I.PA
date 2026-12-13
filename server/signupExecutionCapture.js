'use strict';
// A reporting-only endpoint. It may READ the exact signed context/receipts and
// append diagnostic events. It cannot lock context, claim work or call providers.
const {contextStoreKey,registeredSignupEventKey}=require('./signupProvisioningContext');
const {verifyProvisioningContextToken,verifySignupProvisioningAuthorization}=require('./signupProvisioning');
const {buildInputComparison,withExpectedReceipt,withAuthentication}=require('./signupInputComparison');
const {sessionHeaders,ROUTES,STAGES}=require('./signupExecutionEvidence');
const {privateStrings}=require('./signupAssistantError');
const {provisioningStateKey}=require('./provisioningState');
const REPORT_ROUTE='/api/integrations/diagnostics/provisioning-evidence';
function createReportHandler({evidence,prisma,connectionValid,getSigningSecret,parseAuthorization}) {
 return async (req,res)=>{
  res.set('Cache-Control','no-store');
  const reply=(status,code,extra={})=>res.status(status).json({reportOnly:true,code,providerCallsAllowed:false,retryAllowed:false,...extra});
  if(!evidence.active())return reply(404,'EVIDENCE_CAPTURE_DISABLED');
  try {
   if(!connectionValid(req))return reply(401,'PROVISIONING_AUTH_INVALID');
   const auth=parseAuthorization(req),secret=getSigningSecret();
   if(!secret || !verifyProvisioningContextToken(auth.contextHash,auth.idempotencyKey,auth.authorizationToken,secret))return reply(401,'PROVISIONING_AUTHORIZATION_INVALID');
   const stage=req.query?.evidenceStage,point=req.query?.evidencePoint;
   if(!STAGES.includes(stage) || !['make_prepared','make_error'].includes(point))return reply(400,'EVIDENCE_REPORT_SHAPE_INVALID');
   // No loadSignupProvisioningContextForAttempt(): even lock:false takes a lock.
   const saved=(await prisma.runtimeStore.findUnique({where:{key:contextStoreKey(auth.idempotencyKey)}}))?.data;
   if(!saved?.payload || saved.contextHash!==auth.contextHash || saved.payload.provisioning?.idempotencyKey!==auth.idempotencyKey
    || !verifySignupProvisioningAuthorization(saved.payload,secret))return reply(409,'EVIDENCE_CONTEXT_UNVERIFIED');
   const attemptId=registeredSignupEventKey(saved),ctx=evidence.context({attemptId,proof:auth,observation:sessionHeaders(req),stage,
    privateValues:[...privateStrings(saved.payload),...privateStrings(req.headers),...Object.entries(process.env).filter(([k])=>/secret|token|password|key|url/i.test(k)).map(([,v])=>v)]});
   if(!ctx)return reply(401,'EVIDENCE_SESSION_UNVERIFIED');
   const query={...req.query};for(const key of ['evidenceStage','evidencePoint','makeExecutionId'])delete query[key];
   const captured={headers:req.headers,query,body:{},path:ROUTES[stage]};
   let comparison=buildInputComparison(captured,{context:saved.payload});
   comparison=withAuthentication(withAuthentication(comparison,'connectionKey','accepted'),'authorizationToken','accepted');
   for(const kind of stage==='assistant-import'?['twilio-number','vapi-assistant']:stage==='assistant-create'?['twilio-number']:[]){
    const row=await prisma.runtimeStore.findUnique({where:{key:provisioningStateKey(kind,auth.idempotencyKey)}});
    comparison=withExpectedReceipt(comparison,captured,kind,row,auth.contextHash);
   }
   const error=point==='make_error'?require('./makeExecutionError').parse(req.body):undefined;
   const id=evidence.recordInputs(ctx,comparison,{point,makeExecutionId:req.query.makeExecutionId,error});
   return reply(202,'EVIDENCE_REPORT_ACCEPTED',{eventId:id,persisted:false,
    limitation:'Accepted for observation. Durable save is checked separately. This does not authorize a provider request or prove delivery.'});
  }catch{return reply(503,'EVIDENCE_REPORT_UNAVAILABLE');}
 };
}
function registerRoutes({app,express,rateLimit,requireAdmin,readRecords,evidence,...deps}) {
 const limiter=rateLimit({windowMs:60000,limit:60,standardHeaders:true,legacyHeaders:false,message:{reportOnly:true,code:'EVIDENCE_REPORT_RATE_LIMITED'}});
 app.post(REPORT_ROUTE,limiter,express.text({type:'text/plain',limit:'8kb'}),createReportHandler({evidence,...deps}));
 const readHandler=format=>async(req,res)=>{
  res.set('Cache-Control','no-store');
  const id=req.params.attemptId;if(!/^signup_[a-f0-9]{32}$/.test(id || ''))return res.status(400).json({error:'Exact signup required.'});
  try{const records=readRecords().filter(r=>r?.signupAttemptId===id);
   if(records.length!==1)return res.status(404).json({error:'Exact signup unavailable or ambiguous.'});
   const key=require('./signupBusinessIdentity').signupBusinessKey(records[0]);
   const result={readOnly:true,...await evidence.read(id,key)};
   if(format==='pdf'){
    res.set('Content-Type','application/pdf');res.set('Content-Disposition',`attachment; filename="${id}-errors.pdf"`);
    return res.send(require('./signupProviderFailurePdf').render(result.failureReport));
   }
   if(format==='json'){
    res.set('Content-Disposition',`attachment; filename="${id}-errors.json"`);
    return res.json(result.failureReport);
   }
   return res.json(format==='workbook'?{readOnly:true,...require('./signupExecutionWorkbook').workbookRows(result)}:result);
  }catch{return res.status(503).json({readOnly:true,error:'Execution evidence unavailable. No all-clear is implied.'});}
 };
 app.get('/api/admin/signup-tracker/:attemptId/execution-evidence',requireAdmin,readHandler('events'));
 app.get('/api/admin/signup-tracker/:attemptId/execution-evidence/workbook',requireAdmin,readHandler('workbook'));
 app.get('/api/admin/signup-tracker/:attemptId/execution-evidence/errors.json',requireAdmin,readHandler('json'));
 app.get('/api/admin/signup-tracker/:attemptId/execution-evidence/errors.pdf',requireAdmin,readHandler('pdf'));
}
module.exports={REPORT_ROUTE,createReportHandler,registerRoutes};
