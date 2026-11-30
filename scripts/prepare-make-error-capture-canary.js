'use strict';
// Offline blueprint preparation only. No keys, connections, customer data,
// webhook, activation, Make API, provider target or network transport exists.
const crypto=require('node:crypto'),assert=require('node:assert/strict');
function build(kind,runReference=crypto.randomUUID()){
 assert.ok(['json','http-validation'].includes(kind));
 assert.match(runReference,/^[a-f0-9-]{36}$/);
 const fixture={runReference,syntheticOnly:true,providerCallsAllowed:false,areaCode:'905',region:'ON',assistantId:'',invalidJson:'{"deliberate_invalid_json":',
  observation:{id:runReference,issuedAt:'1796068800000',token:'SYNTHETIC_NOT_A_CREDENTIAL'}};
 const names={runReference:'21.runReference',preparedAreaCode:'21.areaCode',preparedRegion:'21.region',preparedAssistantId:'21.assistantId',
  observedRunReference:'21.observation.id',errorType:'9.error.type',errorName:'9.error.name',errorMessage:'9.error.message',errorDetail:'9.error.detail',fullError:'9.error'};
 const failure={id:101,module:'util:SetVariables',version:1,parameters:{},mapper:{scope:'roundtrip',variables:[
  ...Object.entries(names).map(([name,value])=>({name,value:'{{'+value+'}}'})),
  {name:'capturedErrorText',value:require('../server/makeExecutionError').mapping(9)},
 ]},metadata:{designer:{x:600,y:180}}};
 const broken=kind==='json'?{id:9,module:'json:ParseJSON',version:1,parameters:{type:''},mapper:{json:'{{21.invalidJson}}'}}:
  {id:9,module:'http:ActionSendData',version:3,parameters:{handleErrors:true},mapper:{
   // The field does not exist in the literal fixture, so there is NO valid URL
   // to dispatch. A runtime missing-URL validation error is the intended result.
   url:'{{21.missingUrl}}',method:'post',bodyType:'raw',contentType:'application/json',data:'{}',
   headers:[],qs:[],timeout:'5',gzip:true,useQuerystring:false,serializeUrl:false,useMtls:false,
   shareCookies:false,followRedirect:false,followAllRedirects:false,rejectUnauthorized:true,parseResponse:true}};
 broken.onerror=[failure];broken.metadata={designer:{x:300,y:0}};
 return{name:'MyAIPA PROVIDER-DISABLED error capture '+kind+' '+runReference.slice(0,8),flow:[
  {id:21,module:'json:ParseJSON',version:1,parameters:{type:''},mapper:{json:JSON.stringify(fixture)},metadata:{designer:{x:0,y:0}}},broken],
  metadata:{instant:false,version:1,scenario:{roundtrips:1,maxErrors:1,autoCommit:true,autoCommitTriggerLast:true,sequential:true,confidential:false,dlq:false,dataloss:false,freshVariables:false}}};
}
function assertProviderDisabled(blueprint,kind){
 assert.equal(blueprint.flow.length,2);assert.equal(blueprint.flow[0].module,'json:ParseJSON');
 const fixture=JSON.parse(blueprint.flow[0].mapper.json);assert.equal(fixture.syntheticOnly,true);assert.equal(fixture.providerCallsAllowed,false);
 assert.equal(Object.hasOwn(fixture,'missingUrl'),false);
 assert.deepEqual(blueprint,build(kind,fixture.runReference),'Only an exact known no-provider fixture may be uploaded');
 assert.doesNotMatch(JSON.stringify(blueprint),/https?:\/\/|twilio|vapi|authorization/i);
 return{providerTargets:0,connections:0,customerData:false};
}
module.exports={build,assertProviderDisabled};
if(require.main===module){
 const fs=require('node:fs'),path=require('node:path'),out=path.resolve('diagnostics/make-error-capture-canary');fs.mkdirSync(out,{recursive:true});
 const kinds=process.argv[2]?[process.argv[2]]:['json','http-validation'];
 for(const kind of kinds){const blueprint=build(kind);assertProviderDisabled(blueprint,kind);const file=path.join(out,kind+'.json');fs.writeFileSync(file,JSON.stringify(blueprint,null,2));console.log(JSON.stringify({file,kind,...assertProviderDisabled(blueprint,kind)}));}
}
