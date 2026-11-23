import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWithSerpApi, searchWeb, searchAuthorEvidence } from './search.js';
import { safeErrorMessage } from './llm.js';

const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
async function withKey(key, fn) {
  const previous = process.env.SERPAPI_API_KEY; process.env.SERPAPI_API_KEY = key;
  try { return await fn(); } finally { if (previous === undefined) delete process.env.SERPAPI_API_KEY; else process.env.SERPAPI_API_KEY = previous; }
}

test('SerpApi applies trusted domains and date range, rejects other hosts and preserves source evidence', async () => withKey('fixture-mapping', async () => {
  const results = await searchWithSerpApi('CGI buyer', 5, { includeDomains: ['linkedin.com'], since: '2026-08-25' }, {
    now: () => Date.parse('2026-11-23T12:00:00Z'), request: async url => {
      assert.equal(url.origin, 'https://serpapi.com'); assert.equal(url.searchParams.get('engine'), 'google');
      assert.equal(url.searchParams.get('api_key'), 'fixture-mapping');
      assert.match(url.searchParams.get('q'), /site:linkedin.com/);
      assert.equal(url.searchParams.get('tbs'), 'cdr:1,cd_min:8/25/2026,cd_max:11/23/2026');
      return response({ organic_results: [
        { link: 'https://linkedin.com/posts/buyer?utm_source=test', title: 'Buyer', snippet: 'Need a CGI studio', date: '2026-11-20' },
        { link: 'https://linkedin.com/posts/buyer', snippet: 'Short' },
        { link: 'https://linkedin.com/posts/stale', date: '2025-01-01' },
        { link: 'https://linkedin.com.attacker.example/posts/x' }, { link: 'https://upwork.com/jobs/123' }
      ] });
    }
  });
  assert.equal(results.length, 1); assert.equal(results[0].url, 'https://linkedin.com/posts/buyer');
  assert.equal(results[0].publishedDate, '2026-11-20'); assert.equal(results[0].source, 'SerpApi');
}));

test('relative search dates are preserved as evidence without inventing an exact date', async () => withKey('fixture-relative', async () => {
  const results = await searchWithSerpApi('buyer', 3, { timeRange: null }, { request: async url => {
    assert.equal(url.searchParams.has('tbs'), false);
    return response({ organic_results: [{ link: 'https://linkedin.com/posts/x', date: '2 days ago', snippet: 'Request' }] });
  } });
  assert.equal(results[0].publishedDate, null); assert.match(results[0].snippet, /2 days ago/);
}));

test('a rejected key pauses further requests and is redacted from errors', async () => withKey('fixture-rejected', async () => {
  let calls = 0;
  const request = async () => { calls++; return response({ error: 'Invalid API key: fixture-rejected' }, 401); };
  await assert.rejects(searchWithSerpApi('buyer', 3, {}, { request }), error => error.status === 401 && !error.message.includes('fixture-rejected'));
  await assert.rejects(searchWithSerpApi('buyer', 3, {}, { request }), /приостановлены/);
  assert.equal(calls, 1); assert.equal(safeErrorMessage('token=fixture-rejected'), 'token=[REDACTED]');
}));

test('malformed responses fail, valid empty results succeed, cancelled calls never access the network', async () => withKey('fixture-validation', async () => {
  await assert.rejects(searchWithSerpApi('buyer', 3, {}, { request: async () => response({}) }), /некорректный ответ/);
  assert.deepEqual(await searchWithSerpApi('buyer', 3, {}, { request: async () => response({ search_metadata: { status: 'Success' } }) }), []);
  assert.deepEqual(await searchWithSerpApi('buyer', 3, {}, { request: async () => response({ search_metadata: { status: 'Success' }, error: "Google hasn't returned any results for this query." }) }), []);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(searchWithSerpApi('buyer', 3, { signal: controller.signal }, { request: async () => assert.fail('cancelled') }), { code: 'HUNT_CANCELLED' });
}));

test('SerpApi routing uses the literal search query and does not call other providers', async () => {
  const results = await searchWeb('semantic', 3, null, { provider: 'serpapi', tavilyQuery: 'literal' }, {
    serpapi: async query => { assert.equal(query, 'literal'); return [{ source: 'SerpApi' }]; },
    exa: async () => assert.fail('Exa disabled'), tavily: async () => assert.fail('Tavily disabled')
  });
  assert.equal(results[0].source, 'SerpApi');
  const previous = process.env.SEARCH_PROVIDER; process.env.SEARCH_PROVIDER = 'serpapi';
  try {
    const evidence = await searchAuthorEvidence({ name: 'Buyer', url: 'https://linkedin.com/in/buyer' }, {
      contents: async () => assert.fail('Exa contents disabled'),
      search: async () => [{ url: 'https://linkedin.com/in/buyer', snippet: 'Buyer company, Kazakhstan' }]
    });
    assert.match(evidence.text, /Kazakhstan/);
  } finally { if (previous === undefined) delete process.env.SEARCH_PROVIDER; else process.env.SEARCH_PROVIDER = previous; }
});
