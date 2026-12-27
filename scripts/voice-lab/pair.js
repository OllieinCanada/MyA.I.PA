'use strict';
// Repeat the observed safety wording at the safety step of each backend
// fixture. All later prompts, if reached, come from the controller. This is
// a counterfactual wording test. It does not emulate either speech model.
const {cases}=require('./scenarios');
const {exercise}=require('./compare');
const prompts={
  classic:'Thank you. Is there an electrical safety concern right now? Thank you. Is there an electrical safety concern right now?',
  'gpt-live-1.1':'Okay. Is there an electrical safety concern right now?'
};
async function pairs() {
  const outcomes=[];
  for(const c of cases){
    const item={id:c.id};
    for(const [arm,question] of Object.entries(prompts)){
      const r=await exercise(c,question);
      item[arm]={rule:r.rule,stubPosts:r.stubPosts};
    }
    outcomes.push(item);
  }
  return outcomes;
}
if(require.main===module)pairs().then(results=>{
  const counts={};
  for(const arm of Object.keys(prompts)){
    counts[arm]={};
    for(const result of results){
      const key=result[arm].rule;
      counts[arm][key]=(counts[arm][key]||0)+1;
    }
  }
  console.log(JSON.stringify({source:'offline safety wording probe',scenarios:results.length,counts},null,2));
}).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={pairs};
