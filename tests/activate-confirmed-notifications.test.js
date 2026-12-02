'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {run}=require('../scripts/activate-confirmed-notifications');
const target={businessId:7,signupAttemptId:'signup_'+'a'.repeat(32)},digest='b'.repeat(64),release='c'.repeat(40);
test('operator defaults to preview and never publishes without a reviewed digest',async()=>{
 const calls=[],admin=async(path,o)=>{calls.push([path,o]);return{planDigest:digest,runtimeReady:true};};
 await run({...target,admin});assert.equal(calls.length,1);assert.equal(calls[0][1].body.action,'preview');
 await assert.rejects(run({...target,admin,action:'apply'}));assert.equal(calls.length,1);
});
test('operator applies only fresh matching preview on exact deployed release',async()=>{
 const calls=[],admin=async(path,o)=>{calls.push([path,o]);return o?{planDigest:digest,runtimeReady:true}:{ok:true,releaseCommit:release};};
 await run({...target,admin,action:'apply',planDigest:digest,release});assert.deepEqual(calls.map(c=>c[1]?.body.action||'health'),['health','preview','apply']);
 for(const response of [{planDigest:'d'.repeat(64),runtimeReady:true},{planDigest:digest,runtimeReady:false}]){
  const actions=[],mock=async(_path,o)=>{if(!o)return{ok:true,releaseCommit:release};actions.push(o.body.action);return response;};
  await assert.rejects(run({...target,admin:mock,action:'apply',planDigest:digest,release}));assert.deepEqual(actions,['preview']);
 }
});
test('unknown response is not retried and inspect never prepares or publishes',async()=>{
 let n=0;const admin=async()=>{n++;throw Error('uncertain');};await assert.rejects(run({...target,admin}));assert.equal(n,1);
 const actions=[];await run({...target,action:'inspect',admin:async(_p,o)=>actions.push(o.body.action)});assert.deepEqual(actions,['inspect']);
});
