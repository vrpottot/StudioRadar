import test from 'node:test';
import assert from 'node:assert/strict';
import { requestJson } from './api.js';

test('failed job metadata is a successful HTTP response, not a failed database request', async () => {
  const original = globalThis.fetch;
  const run = { id: 'job-1', status: 'failed', error: 'Groq returned invalid JSON', diagnostics: {} };
  try {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => run });
    assert.deepEqual(await requestJson('/api/ai/jobs/latest'), run);
  } finally { globalThis.fetch = original; }
});

test('HTTP failures and explicit failed operations still surface their error messages', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: 'Database unavailable' }) });
    await assert.rejects(requestJson('/api/leads'), /Database unavailable/);
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false, error: 'Operation failed' }) });
    await assert.rejects(requestJson('/api/scan'), /Operation failed/);
  } finally { globalThis.fetch = original; }
});
