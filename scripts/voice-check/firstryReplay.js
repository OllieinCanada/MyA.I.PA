'use strict';
// Supply a private directory containing unmodified Vapi speech rows.
// The output deliberately omits caller data.
const {review}=require('./firstry'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const report=[];
for(let id=419;id<=424;id++){
 const rows=JSON.parse(fs.readFileSync(path.join(process.argv[2],id+'.json'),'utf8'));
 const checks=[];
 rows.forEach((r,i)=>{
  if(!['bot','assistant'].includes(r.role)||!/(may i|they) text the team/i.test(r.message))return;
  let end=i+1;while(rows[end]?.role==='user')end++;
  const reasons=review(rows.slice(0,end));
  assert(reasons.includes('permission')&&reasons.includes('incomplete-permission'));
  checks.push({index:i,held:true,reasons});
 });
 assert.equal(checks.length,[1,2,2,3,2,1][id-419]);
 if([419,420,421,423].includes(id))assert(checks.every(x=>x.reasons.includes('safety')));
 if(id===423)assert(checks.every(x=>x.reasons.includes('unknown-town')&&x.reasons.includes('coverage')));
 if(id===422||id===424)assert(checks.every(x=>x.reasons.includes('outside-area')));
 if([422,423].includes(id))assert(checks.every(x=>x.reasons.includes('separate-timing')));
 report.push({id,turns:rows.length,checks,fullConversation:review(rows)});
}
console.log(JSON.stringify(report,null,2));
