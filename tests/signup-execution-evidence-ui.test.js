'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const guard=require('../scripts/local-staging-egress').install();
const React=Module.createRequire(require.resolve('react-dom/package.json'))('react'),{renderToStaticMarkup}=require('react-dom/server');
const loaded=new Map();
function load(file){const full=path.resolve(__dirname,'../src',file);if(loaded.has(full))return loaded.get(full).exports;
 const code=require('@babel/core').transformFileSync(full,{configFile:false,babelrc:false,presets:[require.resolve('@babel/preset-react')],plugins:[require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 const mod=new Module(full,module);loaded.set(full,mod);mod.filename=full;mod.paths=Module._nodeModulePaths(path.dirname(full));const native=mod.require.bind(mod);
 mod.require=name=>name==='react'?React:name.endsWith('.css')?{}:name.startsWith('.')?load(path.resolve(path.dirname(full),name.endsWith('.js')?name:name+'.js')):native(name);
 mod._compile(code,full);return mod.exports;
}
test.after(()=>assert.equal(guard.status().unexpectedOutboundAttempts,0));
test('tracker renders linked synthetic error, named missing field, hidden values and honest provider unknowns',async()=>{
 const evidence=await require('./helpers/signup-execution-fixture').examples(),Component=load('SignupExecutionTimeline.js').default;
 const html=renderToStaticMarkup(React.createElement(Component,{evidence}));
 assert.match(html,/assistantId is missing/);assert.match(html,/Missing required input|Missing/);
 assert.match(html,/Provider did not echo this field/);assert.match(html,/not independent proof of sending/);
 assert.match(html,/execution-check-pass/);assert.match(html,/execution-check-fail/);assert.match(html,/execution-check-unknown/);
 assert.doesNotMatch(html,/SYNTHETIC_EXECUTION|19055550123|12895550123|PRIVATE BUSINESS|PRIVATE PROMPT|<button/);
});
test('empty evidence is unknown, not a false missing-field diagnosis',()=>{
 const Component=load('SignupExecutionTimeline.js').default,html=renderToStaticMarkup(React.createElement(Component,{evidence:{events:[]}}));
 assert.match(html,/unknown/);assert.doesNotMatch(html,/execution-check-pass/);
});
test('expanded report identifies the provider, variables and signature without exposing credential values',async()=>{
 const evidence=await require('./helpers/signup-execution-fixture').examples(),Component=load('SignupExecutionTimeline.js').default;
 const html=renderToStaticMarkup(React.createElement(Component,{evidence,exportBase:'/synthetic/execution-evidence'}));
 assert.match(html,/Expanded signup error report/);assert.match(html,/another Vapi organization/);assert.match(html,/spf1_/);assert.match(html,/Evidence ID/);assert.match(html,/twilioAuthToken/);assert.match(html,/provider accepted a value/);
 assert.match(html,/Download one-page PDF/);assert.match(html,/Download full safe error record/);assert.doesNotMatch(html,/12895550123|ACa{32}|b{32}|SYNTHETIC_EXECUTION/);
});

test('tracker renders the actual observed Make parameter detail with its validation classification',async()=>{
 const f=require('./helpers/signup-execution-fixture').fixture(),{createReportHandler}=require('../server/signupExecutionCapture');
 const body=require('./fixtures/make-error-capture-canary-20261130.json').correctedHttp.capturedErrorText;
 const req={...f.req,query:{...f.query,evidenceStage:'purchase',evidencePoint:'make_error'},body};
 const res={set(){return this;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};
 await createReportHandler(f.deps)(req,res);assert.equal(res.statusCode,202);await f.evidence.flush();
 const evidence=await f.evidence.read(f.attemptId,f.proof.idempotencyKey),Component=load('SignupExecutionTimeline.js').default;
 const html=renderToStaticMarkup(React.createElement(Component,{evidence}));
 assert.match(html,/MAKE_MODULE_INPUT_INVALID/);assert.match(html,/Missing value of required parameter &#x27;url&#x27;/);
 assert.match(html,/Validation failed for 1 parameter/);assert.doesNotMatch(html,/SYNTHETIC_EXECUTION|19055550123/);
});
