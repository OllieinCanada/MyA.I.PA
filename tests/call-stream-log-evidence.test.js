'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {streamLogEvidence}=require('../scripts/call-stream-log-evidence');
test('projects permission fragments and event shape without raw credentials or configuration',()=>{
 const p=streamLogEvidence([{time:123,msg:'Assistant transcript updated.',data:{text:'May I text the business these details and send',headers:{authorization:'SECRET'},server:{url:'SECRET'},token:'SECRET'}},
 {time:124,msg:'Assistant transcript updated.',data:{text:'May I text the business these details and send you a confirmation?'}},
 {message:JSON.stringify({role:'system',content:'May I text the business SECRET'}),headers:{cookie:'SECRET'}}]);
 assert.equal(p.permissionMatches.length,2);assert.equal(p.permissionMatches[0].timestamp,123);assert.equal(p.titles['Assistant transcript updated.'],2);
 assert.equal(JSON.stringify(p).includes('SECRET'),false);assert.equal(JSON.stringify(p).includes('authorization'),false);
});
test('a raw unstructured credential log is not exported',()=>{
 const p=streamLogEvidence([{message:'Bearer SECRET https://example.com?token=SECRET May I text the business?'}]);
 assert.equal(JSON.stringify(p).includes('SECRET'),false);assert.deepEqual(p.titles,{});
});
