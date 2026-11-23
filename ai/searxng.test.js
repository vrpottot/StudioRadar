import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWithSearxng } from './searxng.js';
import { callGroq } from './llm.js';
import { createGroqLimiter } from './groqLimiter.js';

test('SearXNG restricts domains, excludes stale results and returns only sourced fields', async () => {
  const previous = process.env.SEARXNG_URL; process.env.SEARXNG_URL = 'https://fixture.example/';
  try {
    const results = await searchWithSearxng('looking for CGI', 5, { includeDomains: ['linkedin.com'], since: '2026-08-01' }, {
      sleep: async () => {}, request: async url => {
        assert.match(url.searchParams.get('q'), /site:linkedin.com/); assert.equal(url.searchParams.get('format'), 'json');
        return { ok: true, json: async () => ({ results: [
          { url: 'https://linkedin.com/posts/current', content: 'Current buyer request', publishedDate: '2026-11-20' },
          { url: 'https://linkedin.com/posts/old', publishedDate: '2025-01-01' },
          { url: 'https://linkedin.com.attacker.example/posts/x' }, { url: 'https://upwork.com/jobs/1' }
        ] }) };
      }
    });
    assert.equal(results.length, 1); assert.equal(results[0].source, 'SearXNG'); assert.equal(results[0].snippet, 'Current buyer request');
  } finally { if (previous === undefined) delete process.env.SEARXNG_URL; else process.env.SEARXNG_URL = previous; }
});

test('SearXNG remembers a public server refusal instead of hammering it', async () => {
  const previous = process.env.SEARXNG_URL; process.env.SEARXNG_URL = 'https://refused.example/';
  let calls = 0;
  const dependencies = { sleep: async () => {}, request: async () => { calls++; return { ok: false, status: 429 }; } };
  try {
    await assert.rejects(searchWithSearxng('CGI', 3, {}, dependencies), /429/);
    await assert.rejects(searchWithSearxng('CGI', 3, {}, dependencies), /временно недоступен/);
    assert.equal(calls, 1);
  } finally { if (previous === undefined) delete process.env.SEARXNG_URL; else process.env.SEARXNG_URL = previous; }
});

test('Groq token pacing can be stopped without spending another request', async () => {
  const previous = process.env.GROQ_API_KEY; process.env.GROQ_API_KEY = 'cancel-fixture';
  const limiter = createGroqLimiter(), controller = new AbortController();
  limiter.record(`cancel-fixture:${process.env.GROQ_MODEL || 'qwen/qwen3.8-27b'}`, 900, 1000);
  try {
    const result = callGroq('test', true, { limiter, signal: controller.signal, request: async () => assert.fail('cancelled before request') });
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(result, { code: 'HUNT_CANCELLED' });
  } finally { if (previous === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = previous; }
});
