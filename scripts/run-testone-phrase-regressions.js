'use strict';
// Offline only: production clients are replaced by synthetic test transports.
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const result=spawnSync(process.execPath,['--test','tests/testone-timing-history.test.js','tests/testone-intake-recovery.test.js','tests/testone-call-phrases.test.js','tests/testone-latest-confirmation.test.js','tests/testone-overlapping-approval.test.js','tests/testone-permission-history.test.js','tests/testone-permission-dispatch.test.js','tests/testone-request-record.test.js','tests/testone-conversation-v5.test.js','tests/confirmation-decision-diagnostics.test.js','tests/automatic-call-notifications.test.js'],{cwd:path.resolve(__dirname,'..'),stdio:'inherit'});
process.exitCode=result.error?1:result.status??1;
