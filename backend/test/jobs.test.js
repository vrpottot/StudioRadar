import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobService } from '../src/services/jobService.js';
import { executeAiHunt } from '../src/services/hunterService.js';
import { pause } from '../../ai/abort.js';

test('background start responds before execution ends and cancellation reaches the worker', async () => {
  let finished = false, worker;
  const service = createJobService({ database: { requestSearchCancellation: async id => ({ id }) }, execute: async ({ onRunStarted, signal }) => {
    worker = signal; await onRunStarted('job-1');
    try { await pause(60000, signal); } finally { finished = true; }
  } });
  assert.deepEqual(await service.start(), { id: 'job-1', status: 'running' });
  assert.equal(finished, false);
  await service.cancel('job-1');
  assert.equal(worker.aborted, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, true);
});

test('cross-process lock denial starts no run and never marks another run interrupted', async () => {
  let touched = false;
  await assert.rejects(executeAiHunt({}, { database: {
    tryAcquireHuntLock: async () => null,
    interruptSearchRuns: async () => { touched = true; },
    startSearchRun: async () => { touched = true; }
  }, notify: () => {} }), { code: 'HUNT_RUNNING' });
  assert.equal(touched, false);
});

test('stopping during AI throttling persists a cancelled job and releases the database lock', async () => {
  const controller = new AbortController();
  let released = false, saved;
  await assert.rejects(executeAiHunt({ signal: controller.signal, onRunStarted: () => controller.abort() }, {
    notify: () => {}, check: async ({ signal }) => pause(60000, signal), database: {
      tryAcquireHuntLock: async () => ({ release: async () => { released = true; } }),
      startSearchRun: async () => 'run-1', getSettings: async () => ({}),
      finishSearchRun: async (id, result) => { saved = result; }
    }
  }), { code: 'HUNT_CANCELLED' });
  assert.equal(saved.status, 'failed');
  assert.equal(saved.diagnostics.job_state, 'cancelled');
  assert.equal(released, true);
});
