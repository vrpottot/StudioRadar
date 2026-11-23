import { executeAiHunt } from './hunterService.js';
import { db } from '../db/index.js';

export function createJobService({ execute = executeAiHunt, database = db } = {}) {
  const controllers = new Map();
  return {
    start(options = {}) {
      return new Promise((resolve, reject) => {
        const controller = new AbortController();
        let id;
        Promise.resolve().then(() => execute({ ...options, signal: controller.signal,
          onRunStarted(runId) { id = runId; controllers.set(id, controller); resolve({ id, status: 'running' }); }
        })).catch(reject).finally(() => controllers.delete(id));
      });
    },
    async cancel(id) {
      const run = await database.requestSearchCancellation(id);
      if (run) controllers.get(id)?.abort();
      return run;
    },
    async recover() {
      const lock = await database.tryAcquireHuntLock();
      if (!lock) return;
      try { await database.interruptSearchRuns(); } finally { await lock.release(); }
    },
    stop() { for (const controller of controllers.values()) controller.abort(); }
  };
}
export const jobs = createJobService();
