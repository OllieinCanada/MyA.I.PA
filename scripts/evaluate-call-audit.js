'use strict';
// Offline analysis only: this script never invokes an intake or notification tool.
const fs=require('node:fs'),path=require('node:path');
const {reviewAudit,MAX_BYTES}=require('../server/callConversationAudit');
function evaluate(file){
 if(file?.version!==1||file.objectiveVersion!=='call-intake-quality-v1'||!Array.isArray(file.providerEvents)||file.providerEvents.length>1200
  ||!Array.isArray(file.frames)||file.frames.length>12000||!Array.isArray(file.captures)||file.captures.length>320)throw Error('A supported call-audit JSON export is required.');
 const reviewed=reviewAudit(file);
 return{version:1,objectiveVersion:file.objectiveVersion,mode:'offline_saved_evidence_only',generatedAt:new Date().toISOString(),
  sourceCall:file.call?.id||null,guardrails:reviewed.guardrails,memory:reviewed.memory,messageReview:reviewed.messageReview,
  decisionTracker:reviewed.decisionTracker,eventTimeline:reviewed.eventTimeline,assessment:reviewed.assessment,findings:reviewed.findings,
  wordTestCases:(file.wordTestCases||[]).map(c=>({...c,checks:reviewed.findings.filter(f=>f.evidence.includes(c.evidence))})),
  limitation:'Saved evidence is re-evaluated, not replayed or independently authenticated. No calls, model requests or messages are made.'};
}
function run(argv=process.argv.slice(2)){
 const args={};for(let i=0;i<argv.length;i+=2){if(!['--input','--output','--cases-output','--pdf-output'].includes(argv[i])||!argv[i+1])throw Error('Use --input call-audit.json --output assessment.json [--cases-output word-cases.json] [--pdf-output call-issue.pdf].');args[argv[i]]=argv[i+1];}
 if(!args['--input']||!args['--output'])throw Error('Both --input and --output are required.');
 const input=path.resolve(args['--input']),output=path.resolve(args['--output']),cases=args['--cases-output']?path.resolve(args['--cases-output']):null;
 const pdf=args['--pdf-output']?path.resolve(args['--pdf-output']):null,paths=[input,output,cases,pdf].filter(Boolean);
 if(new Set(paths).size!==paths.length)throw Error('Input and output files must be distinct.');
 if(fs.statSync(input).size>MAX_BYTES*8)throw Error('The audit export exceeds the analysis size limit.');
 const file=JSON.parse(fs.readFileSync(input,'utf8')),result=evaluate(file);
 fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{mode:0o600});
 if(cases)fs.writeFileSync(cases,JSON.stringify({version:1,sourceCall:result.sourceCall,wordTestCases:result.wordTestCases},null,2)+'\n',{mode:0o600});
 if(pdf)fs.writeFileSync(pdf,require('../server/callAuditPdf').renderPdf({...file,...result}),{mode:0o600});
 return{status:result.assessment.status,findings:result.findings.length,wordCases:result.wordTestCases.length,externalRequests:0};
}
if(require.main===module){try{console.log(JSON.stringify(run()));}catch{console.error('Call audit analysis failed. Check the supported JSON export, file paths and size.');process.exitCode=1;}}
module.exports={evaluate,run};
