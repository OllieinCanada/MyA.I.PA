'use strict';

const {setTimeout: delay} = require('node:timers/promises');
const {PrismaClient} = require('@prisma/client');
const {processLocalDraft} = require('../server/callRepairReview');

async function main() {
  const prisma = new PrismaClient();
  const shutdown = new AbortController();
  process.once('SIGTERM', () => shutdown.abort());
  process.once('SIGINT', () => shutdown.abort());
  try {
    await prisma.$connect();
    while (!shutdown.signal.aborted) {
      const health = await fetch('http://127.0.0.1:48164/health', {
        signal: AbortSignal.timeout(2000),
      }).catch(() => null);
      if (!health?.ok) {
        await delay(2000, undefined, {signal: shutdown.signal}).catch(() => {});
        continue;
      }
      let worked = false;
      try {
        worked = await processLocalDraft(prisma);
      } catch {
        console.error('[call-review-worker] Database operation failed.');
      }
      if (!worked) await delay(2000, undefined, {signal: shutdown.signal}).catch(() => {});
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error('[call-review-worker] Startup failed.');
  process.exitCode = 1;
});
