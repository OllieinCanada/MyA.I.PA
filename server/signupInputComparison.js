'use strict';
// Never serialize a request. Only fixed field names, statuses and allowlisted
// displays leave this module. Tokens, keys, hashes, IDs and URLs stay hidden.
const ROUTES=Object.freeze({
 '/api/integrations/twilio/purchase-number':'purchase',
 '/api/integrations/vapi/create-signup-assistant':'assistant-create',
 '/api/integrations/vapi/import-twilio-number':'assistant-import',
});
const LABELS=Object.freeze({connectionKey:'Connection key',authorizationToken:'Signed request token',idempotencyKey:'Duplicate-protection key',
 contextHash:'Signup context hash',areaCode:'Area code',region:'Province',voiceUrl:'Voice callback URL',voiceMethod:'Voice callback method',
 assignedPhone:'Assigned number',twilioPhoneNumber:'Existing number to connect',assistantId:'Assistant ID'});
const COMMON=['connectionKey','authorizationToken','idempotencyKey','contextHash'];
const CONNECTION_HEADERS=['x-myaipa-integration-key','x-vapi-secret','x-api-key','x-make-apikey','x-make-webhook-token','authorization'];
const FIELDS={purchase:[...COMMON,'areaCode','region','voiceUrl','voiceMethod'],'assistant-create':[...COMMON,'assignedPhone'],
 'assistant-import':[...COMMON,'twilioPhoneNumber','assistantId']};
const SOURCES=['missing','query','body','body.provisioning','header','multiple_headers'];
const TYPES=['missing','null','string','number','boolean','array','object','other'];
const FORMATS=['missing','empty','valid','invalid','unresolved'];
const COMPARES=['not_checked','match','mismatch','accepted','rejected','unconfigured'];
const EXPECTED=['unavailable','signed_signup','purchase_receipt','assistant_receipt','backend_policy','authentication'];
const PROVINCES=new Set(['ON','QC','BC','AB','MB','SK','NS','NB','NL','PE','NT','NU','YT']);
const own=(o,k)=>o&&Object.hasOwn(o,k);
const type=v=>v===undefined?'missing':v===null?'null':Array.isArray(v)?'array':['string','number','boolean','object'].includes(typeof v)?typeof v:'other';
const text=v=>typeof v==='string'?v.trim():'';
function phone(v){const s=text(v);if(!/^[+\d\s().-]{10,30}$/.test(s))return '';const d=s.replace(/\D/g,'');return /^1\d{10}$/.test(d)?'+'+d:/^\d{10}$/.test(d)?'+1'+d:'';}
function format(key,v){
 if(v===undefined)return 'missing';
 if(v===null||typeof v==='string'&&!v.trim())return 'empty';
 if(typeof v!=='string'||v.length>2048)return 'invalid';
 if(/\{\{|\}\}/.test(v))return 'unresolved';
 const s=v.trim();
 if(['idempotencyKey','contextHash','authorizationToken'].includes(key))return /^[a-f0-9]{64}$/i.test(s)?'valid':'invalid';
 if(key==='areaCode')return /^[2-9]\d{2}$/.test(s)?'valid':'invalid';
 if(key==='region')return PROVINCES.has(s.toUpperCase())?'valid':'invalid';
 if(key==='voiceMethod')return ['GET','POST'].includes(s.toUpperCase())?'valid':'invalid';
 if(['assignedPhone','twilioPhoneNumber'].includes(key))return phone(v)?'valid':'invalid';
 if(key==='assistantId')return /^[a-z0-9-]{1,160}$/i.test(s)?'valid':'invalid';
 if(key==='voiceUrl'){try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?'valid':'invalid';}catch{return 'invalid';}}
 return 'valid'; // A credential's shape is not proof of validity: use the real auth decision.
}
function display(key,v){
 if(v===undefined)return 'Missing';if(v===null||typeof v==='string'&&!v.trim())return 'Empty';
 const f=format(key,v);if(f==='unresolved')return 'Unresolved mapping (value hidden)';if(f!=='valid')return 'Invalid value (hidden)';
 if(key==='areaCode')return text(v);
 if(key==='region')return text(v);
 if(key==='voiceMethod')return text(v).toUpperCase();
 if(key==='voiceUrl')return text(v).toLowerCase().startsWith('https:')?'HTTPS URL (hidden)':'HTTP URL (hidden)';
 if(['assignedPhone','twilioPhoneNumber'].includes(key))return '•••• '+phone(v).slice(-4);
 return 'Hidden';
}
function comparable(key,v){
 if(typeof v!=='string'||v.length>2048)return null;
 if(['assignedPhone','twilioPhoneNumber'].includes(key))return phone(v)||null;
 return ['idempotencyKey','contextHash','authorizationToken'].includes(key)?v.trim().toLowerCase():v.trim();
}
function candidates(req,key){
 const body=req.body&&typeof req.body==='object'?req.body:{},query=req.query&&typeof req.query==='object'?req.query:{},h=req.headers||{};
 const nested=body.provisioning&&typeof body.provisioning==='object'?body.provisioning:{};
 const item=(o,name,source)=>own(o,name)?[{value:o[name],source,location:source+'.'+name}]:[];
 if(key==='connectionKey')return CONNECTION_HEADERS.flatMap(k=>item(h,k,'header'));
 if(key==='authorizationToken')return [...item(h,'x-provisioning-token','header'),...item(nested,key,'body.provisioning'),...item(body,key,'body'),...item(query,key,'query')];
 if(['idempotencyKey','contextHash'].includes(key))return [...item(nested,key,'body.provisioning'),...item(body,key,'body'),...item(query,key,'query')];
 const names=key==='twilioPhoneNumber'?['twilioPhoneNumber','phoneNumber','number']:[key];
 return names.flatMap(name=>[...item(body,name,'body'),...item(query,name,'query')]);
}
function selected(req,key,all){
 if(COMMON.includes(key))return all.find(c=>c.value)||all[0];
 // Body properties override query properties even when empty. Import's aliases
 // then use the existing route's first-truthy selection. Do not alter that route.
 if(key!=='twilioPhoneNumber')return all[0];
 const body=req.body||{},query=req.query||{};
 for(const name of ['twilioPhoneNumber','phoneNumber','number']){
  const source=own(body,name)?'body':own(query,name)?'query':'missing',value=source==='body'?body[name]:query[name];
  if(value)return {source,value,location:source+'.'+name};
 }
 return all[0];
}
function compare(row,key,actual,expected,source){
 const expectedValue=source==='purchase_receipt'&&['assignedPhone','twilioPhoneNumber'].includes(key)?text(expected):comparable(key,expected);
 return {...row,expectedSource:source,expected:display(key,expected),comparison:expected===undefined?'not_checked':
  comparable(key,actual)!==null&&comparable(key,actual)===expectedValue?'match':'mismatch'};
}
function buildInputComparison(req,{stage=ROUTES[req.path?.toLowerCase().replace(/\/$/,'')],context}={}){
 if(typeof stage!=='string'||!Object.hasOwn(FIELDS,stage))return null;
 const rows=FIELDS[stage].map(key=>{
  const all=candidates(req,key),chosen=selected(req,key,all),value=chosen?.value;
  const row={key,label:LABELS[key],source:key==='connectionKey'&&all.length>1?'multiple_headers':chosen?.source||'missing',type:type(value),
   format:format(key,value),received:display(key,value),expected:'Not checked',expectedSource:'unavailable',comparison:'not_checked',
   locations:all.map(c=>c.location),selectedLocation:key==='connectionKey'&&all.length>1?null:chosen?.location||null,
   otherSourcesPresent:all.length>1,conflictingSources:key!=='connectionKey'&&all.length>1&&all.some(c=>comparable(key,c.value)!==comparable(key,value)||type(c.value)!==type(value))};
  const p=context?.provisioning;
  if(p&&['idempotencyKey','contextHash','areaCode','region'].includes(key))return compare(row,key,value,p[({areaCode:'preferredAreaCode',region:'preferredRegion'})[key]||key],'signed_signup');
  return row;
 });
 const ct=text(req.headers?.['content-type']).split(';')[0].toLowerCase();
 return readInputComparison({version:1,stage,source:'backend_parsed_request',makeRuntimeEvidence:'not_captured',
  encoding:({'application/json':'json','multipart/form-data':'multipart','application/x-www-form-urlencoded':'form'})[ct]||(!ct?'missing':'other'),rows});
}
function withAuthentication(value,key,result){
 const v=readInputComparison(value);if(!v||!['connectionKey','authorizationToken'].includes(key)||!['accepted','rejected','unconfigured'].includes(result))return v;
 return readInputComparison({...v,rows:v.rows.map(r=>r.key===key?{...r,expected:'Hidden',expectedSource:'authentication',comparison:result}:r)});
}
function withExpectedReceipt(value,req,kind,state,contextHash){
 const v=readInputComparison(value);if(!v||!['twilio-number','vapi-assistant'].includes(kind))return v;
 const valid=state?.data?.status==='completed'&&state.data.contextHash===contextHash;
 const key=kind==='vapi-assistant'?'assistantId':v.stage==='assistant-create'?'assignedPhone':'twilioPhoneNumber';
 const expected=valid?state.data.result?.[kind==='vapi-assistant'?'assistantId':'twilioPhoneNumber']:undefined;
 return readInputComparison({...v,rows:v.rows.map(r=>r.key===key?compare(r,key,selected(req,key,candidates(req,key))?.value,expected,expected===undefined?'unavailable':kind==='twilio-number'?'purchase_receipt':'assistant_receipt'):r)});
}
function allowedDisplay(key,v){
 if(['Missing','Empty','Hidden','Not checked','Invalid value (hidden)','Unresolved mapping (value hidden)'].includes(v))return v;
 if(key==='areaCode'&&typeof v==='string'&&/^[2-9]\d{2}$/.test(v))return v;
 if(key==='region'&&typeof v==='string'&&v.length===2&&PROVINCES.has(v.toUpperCase()))return v;
 if(key==='voiceMethod'&&['GET','POST'].includes(v))return v;
 if(key==='voiceUrl'&&['HTTP URL (hidden)','HTTPS URL (hidden)'].includes(v))return v;
 if(['assignedPhone','twilioPhoneNumber'].includes(key)&&typeof v==='string'&&/^•••• \d{4}$/.test(v))return v;
 return 'Hidden';
}
function readInputComparison(v){
 if(!v||v.version!==1||typeof v.stage!=='string'||!Object.hasOwn(FIELDS,v.stage)||v.source!=='backend_parsed_request'||v.makeRuntimeEvidence!=='not_captured'||!Array.isArray(v.rows)||v.rows.length!==FIELDS[v.stage].length)return null;
 const rows=[];
 for(const key of FIELDS[v.stage]){
  const matches=v.rows.filter(r=>r?.key===key);if(matches.length!==1)return null;const r=matches[0];
  if(!SOURCES.includes(r.source)||!TYPES.includes(r.type)||!FORMATS.includes(r.format)||!EXPECTED.includes(r.expectedSource)||!COMPARES.includes(r.comparison)
   ||typeof r.otherSourcesPresent!=='boolean'||typeof r.conflictingSources!=='boolean')return null;
  const allowed=key==='connectionKey'?CONNECTION_HEADERS.map(k=>'header.'+k):
   key==='authorizationToken'?['header.x-provisioning-token','body.provisioning.authorizationToken','body.authorizationToken','query.authorizationToken']:
   ['idempotencyKey','contextHash'].includes(key)?['body.provisioning.'+key,'body.'+key,'query.'+key]:
   (key==='twilioPhoneNumber'?['twilioPhoneNumber','phoneNumber','number']:[key]).flatMap(k=>['body.'+k,'query.'+k]);
  const locations=Array.isArray(r.locations)?[...new Set(r.locations.filter(location=>allowed.includes(location)))].slice(0,10):[];
  rows.push({key,label:LABELS[key],source:r.source,type:r.type,format:r.format,received:allowedDisplay(key,r.received),expected:allowedDisplay(key,r.expected),
   expectedSource:r.expectedSource,comparison:r.comparison,locations,selectedLocation:locations.includes(r.selectedLocation)?r.selectedLocation:null,
   otherSourcesPresent:r.otherSourcesPresent,conflictingSources:r.conflictingSources});
 }
 return {version:1,stage:v.stage,source:v.source,makeRuntimeEvidence:'not_captured',encoding:['json','multipart','form','missing','other'].includes(v.encoding)?v.encoding:'other',rows};
}
module.exports={buildInputComparison,readInputComparison,withAuthentication,withExpectedReceipt};
