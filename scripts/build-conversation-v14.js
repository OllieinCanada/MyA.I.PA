'use strict';
// Offline export. Input is a managed system prompt or a locally approved
// profile with the typed pricing choices. Never send a full assistant object.
const fs=require('node:fs');
const {fromSnapshot,render}=require('../server/conversationV14');
function build(source){
  return render(typeof source==='string'?fromSnapshot(source):source);
}
if(require.main===module){
  const file=process.argv[2];
  const source=file?JSON.parse(fs.readFileSync(file,'utf8')):require('../tests/fixtures/sunday406.json').businessSections;
  const result=build(source);
  process.stdout.write(process.argv.includes('--json')?JSON.stringify(result,null,2):result.prompt+'\n');
}
module.exports={build};
