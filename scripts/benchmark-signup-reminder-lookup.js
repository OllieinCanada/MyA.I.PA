'use strict';
// Fixed synthetic data, pure projections only. No app startup, DB or provider.
const {performance}=require('node:perf_hooks'),{execFileSync}=require('node:child_process'),vm=require('node:vm');
const current=require('../server/signupDashboardIdentity');
function run(){
 const source=execFileSync('git',['show','ab5d61a7d7403205a93eb34e146cd74e49635fbe:server/signupDashboardIdentity.js'],{encoding:'utf8',windowsHide:true});
 const module={exports:{}};vm.runInNewContext(source,{module,exports:module.exports,require:name=>{if(name!=='./signupBusinessIdentity')throw Error('Unexpected legacy dependency');return require('../server/signupBusinessIdentity');}});
 const store=Object.fromEntries(Array.from({length:130},(_,i)=>['r'+i,{signupAttemptId:'signup_'+i.toString(16).padStart(32,'0'),subscriptionId:'sub_'+i,businessName:'Synthetic '+i,ownerEmail:'owner'+i+'@example.test',ownerPhone:'+12895550123'}]));
 const reminders=Array.from({length:46},(_,i)=>({subscriptionId:'sub_'+i}));
 function measure(fn){const t=performance.now(),c=process.cpuUsage(),result=fn(),d=process.cpuUsage(c);return{elapsedMs:performance.now()-t,cpuMs:(d.user+d.system)/1000,result};}
 const before=measure(()=>{const canonical=module.exports.withoutBillingAliases(store);return reminders.map(r=>module.exports.findSignupReminderKey(canonical,r));});
 const after=measure(()=>{const lookup=current.createSignupReminderLookup(store);return reminders.map(r=>lookup.findKey(r));});
 if(JSON.stringify(before.result)!==JSON.stringify(after.result))throw Error('IDENTITY_RESULT_CHANGED');
 delete before.result;delete after.result;
 return{mode:'synthetic-only',records:130,reminders:46,before,after,cpuReductionPercent:after.cpuMs>0?100*(1-after.cpuMs/before.cpuMs):null,cpuTimingBelowResolution:after.cpuMs===0,resultsEqual:true,providerActions:0,messages:0};
}
if(require.main===module)console.log(JSON.stringify(run(),null,2));
module.exports={run};
