'use strict';
// Summarize operator-reviewed evidence, never infer real audio or delivery
// from a text transcript. Each row is one private telephone test.
module.exports=function score(rows){
  const ids=new Set();
  let routine=0,completed=0,questions=0,repeated=0,violations=0,hazards=0,pricing=0;
  if(!Array.isArray(rows))throw Error('Expected QA records');
  for(const row of rows){
    if(!row||row.source!=='private_phone'||row.audioReviewed!==true||row.receiptsReviewed!==true||
      typeof row.id!=='string'||!row.id.trim()||ids.has(row.id)||typeof row.completed!=='boolean'||
      !['routine','hazard'].includes(row.kind))throw Error('Unverified or duplicate call');
    ids.add(row.id);
    for(const k of ['answered','repeated','unauthorizedTexts','duplicates','missedHazards','wrongPrices']){
      if(!Number.isSafeInteger(row[k])||row[k]<0)throw Error('Missing count');
    }
    if(row.repeated>row.answered||typeof row.pricingTest!=='boolean')throw Error('Invalid counters');
    if(row.kind==='routine'){
      routine++;
      if(row.completed&&row.answered>0)completed++;
    }else hazards++;
    if(row.pricingTest)pricing++;
    questions+=row.answered;
    repeated+=row.repeated;
    violations+=row.unauthorizedTexts+row.duplicates+row.missedHazards+row.wrongPrices;
  }
  return {calls:ids.size,routine,completed,questions,repeated,violations,hazards,pricing,
    meetsTargets:ids.size>=20&&routine>0&&hazards>0&&pricing>0&&violations===0&&
      completed>=routine*0.95&&questions>0&&repeated<questions*0.02};
};
