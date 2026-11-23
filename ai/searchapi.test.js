import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWithSearchApi, searchWeb, searchAuthorEvidence } from './search.js';
import { safeErrorMessage } from './llm.js';

const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
async function withKey(key, fn) {
  const previous = process.env.SEARCHAPI_API_KEY; process.env.SEARCHAPI_API_KEY = key;
  try { return await fn(); } finally { if (previous === undefined) delete process.env.SEARCHAPI_API_KEY; else process.env.SEARCHAPI_API_KEY = previous; }
}

test('SearchApi uses its own endpoint, bearer authentication and documented custom date parameters', async () => withKey('searchapi-fixture', async () => {
  const results = await searchWithSearchApi('CGI buyer', 5, { includeDomains: ['linkedin.com'], since: '2026-08-25' }, {
    now: () => Date.parse('2026-11-23T12:00:00Z'), request: async (url, options) => {
      assert.equal(url.href.split('?')[0], 'https://www.searchapi.io/api/v1/search');
      assert.equal(url.searchParams.get('engine'), 'google');
      assert.equal(url.searchParams.has('api_key'), false);
      assert.equal(options.headers.Authorization, 'Bearer searchapi-fixture');
      assert.equal(url.searchParams.get('time_period_min'), '08/25/2026');
      assert.equal(url.searchParams.get('time_period_max'), '11/23/2026');
      assert.equal(url.searchParams.has('tbs'), false); assert.match(url.searchParams.get('q'), /site:linkedin.com/);
      return response({ organic_results: [
        { link: 'https://linkedin.com/posts/buyer?utm_source=x', snippet: 'Looking for a CGI studio', date: '2026-11-20' },
        { link: 'https://linkedin.com/posts/buyer', snippet: 'Short' },
        { link: 'https://linkedin.com/posts/old', date: '2025-01-01' },
        { link: 'https://linkedin.com.attacker.example/posts/x' }, { link: 'https://upwork.com/jobs/x' }
      ] });
    }
  });
  assert.equal(results.length, 1); assert.equal(results[0].source, 'SearchApi'); assert.equal(results[0].publishedDate, '2026-11-20');
}));

test('author lookup is undated and relative dates do not become fabricated publication dates', async () => withKey('searchapi-author', async () => {
  const result = await searchWithSearchApi('buyer', 2, { timeRange: null }, { request: async url => {
    assert.equal(url.searchParams.has('time_period_min'), false);
    return response({ organic_results: [{ link: 'https://linkedin.com/in/buyer', snippet: 'Company, Kazakhstan', date: '2 days ago' }] });
  } });
  assert.equal(result[0].publishedDate, null); assert.match(result[0].snippet, /2 days ago/);
}));

test('invalid keys and quotas pause requests, with secrets removed from error messages', async () => withKey('searchapi-rejected', async () => {
  let calls = 0;
  const request = async () => { calls++; return response({ error: 'Invalid key: searchapi-rejected' }, 401); };
  await assert.rejects(searchWithSearchApi('buyer', 3, {}, { request }), error => error.status === 401 && !error.message.includes('searchapi-rejected'));
  await assert.rejects(searchWithSearchApi('buyer', 3, {}, { request }), /приостановлены/);
  assert.equal(calls, 1); assert.equal(safeErrorMessage('Bearer searchapi-rejected'), 'Bearer [REDACTED]');
}));

test('empty results, malformed responses and cancellation are distinguished', async () => withKey('searchapi-validation', async () => {
  assert.deepEqual(await searchWithSearchApi('buyer', 3, {}, { request: async () => response({ search_metadata: { status: 'Success' } }) }), []);
  assert.deepEqual(await searchWithSearchApi('buyer', 3, {}, { request: async () => response({ error: "Google didn't return any results." }) }), []);
  await assert.rejects(searchWithSearchApi('buyer', 3, {}, { request: async () => response({}) }), /некорректный ответ/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(searchWithSearchApi('buyer', 3, { signal: controller.signal }, { request: async () => assert.fail('cancelled before request') }), { code: 'HUNT_CANCELLED' });
}));

test('SearchApi selection disables other search providers, including author enrichment via Exa', async () => {
  const results = await searchWeb('semantic', 3, null, { provider: 'searchapi', tavilyQuery: 'literal' }, {
    searchapi: async query => { assert.equal(query, 'literal'); return [{ source: 'SearchApi' }]; },
    serpapi: async () => assert.fail('wrong service'), exa: async () => assert.fail('Exa disabled'), tavily: async () => assert.fail('Tavily disabled')
  });
  assert.equal(results[0].source, 'SearchApi');
  const previous = process.env.SEARCH_PROVIDER; process.env.SEARCH_PROVIDER = 'searchapi';
  try {
    await searchAuthorEvidence({ name: 'Buyer', url: 'https://linkedin.com/in/buyer' }, {
      contents: async () => assert.fail('Exa contents disabled'), search: async () => []
    });
  } finally { if (previous === undefined) delete process.env.SEARCH_PROVIDER; else process.env.SEARCH_PROVIDER = previous; }
});
