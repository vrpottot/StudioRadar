import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { callGroq, callLlm, checkLlm, applyAiSettings, getAiProvider } from './llm.js';
import { createGroqLimiter } from './groqLimiter.js';

const keys = ['AI_PROVIDER', 'GROQ_API_KEY', 'GROQ_MODEL', 'GROQ_OUTPUT_TOKENS_PER_MINUTE'];
const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
afterEach(() => { for (const key of keys) {
  if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
} });
const setup = () => { process.env.AI_PROVIDER = 'groq'; process.env.GROQ_API_KEY = 'synthetic-groq-secret'; delete process.env.GROQ_MODEL; delete process.env.GROQ_OUTPUT_TOKENS_PER_MINUTE; };
const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const response = (status, data, retryAfter) => ({ ok: status >= 200 && status < 300, status, statusText: 'Test',
  headers: { get: name => name === 'retry-after' ? retryAfter : null }, json: async () => data });
const completed = (content = '{"ok":true}', finish = 'stop') => response(200, { choices: [{ finish_reason: finish, message: { content } }] });

test('Groq requests use Qwen, header authentication and strict JSON schema', async () => {
  setup();
  const result = await callLlm('source text', true, { responseSchema: schema, request: async (url, options) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-groq-secret');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'qwen/qwen3.8-27b');
    assert.equal(body.reasoning_effort, 'none');
    assert.equal(body.stream, false);
    assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'studioradar_response', strict: true, schema } });
    assert.equal(body.messages[1].content, 'source text');
    return completed();
  } });
  assert.deepEqual(result, { ok: true });
});

test('old database settings cannot override the server Groq provider', async () => {
  setup(); applyAiSettings({ ai_provider: 'gemini' });
  assert.equal(getAiProvider(), 'groq');
  const result = await checkLlm({ request: async () => completed() });
  assert.equal(result.provider, 'groq'); assert.equal(result.ok, true);
});

test('Groq missing credentials fail before a network request', async () => {
  setup(); delete process.env.GROQ_API_KEY;
  await assert.rejects(callGroq('test', true, { request: async () => assert.fail('must not call') }), /GROQ_API_KEY/);
});

test('invalid Groq credentials are redacted and never fall back to Gemini', async () => {
  setup(); let calls = 0;
  await assert.rejects(callLlm('test', true, { request: async url => {
    calls++; assert.ok(url.startsWith('https://api.groq.com/'));
    return response(401, { error: { message: 'Invalid synthetic-groq-secret' } });
  } }), error => error.code === 'AI_PROVIDER_ERROR' && error.status === 401 && !error.message.includes('synthetic-groq-secret'));
  assert.equal(calls, 1);
});

test('Groq honors Retry-After within its retry budget', async () => {
  setup(); let calls = 0; const waits = [];
  const result = await callGroq('test', true, { random: () => 0, sleep: async ms => waits.push(ms), request: async () =>
    ++calls === 1 ? response(429, { error: { message: 'Slow down' } }, '3') : completed() });
  assert.deepEqual(waits, [3000]); assert.equal(result.ok, true);
});

test('a daily quota delay does not cause early retries or an unbounded wait', async () => {
  setup(); let calls = 0;
  await assert.rejects(callGroq('test', true, { request: async () => {
    calls++; return response(429, { error: { message: 'Daily quota' } }, '86400');
  }, sleep: async () => assert.fail('must not wait') }), error => error.status === 429);
  assert.equal(calls, 1);
});

test('Groq output-token wait takes priority over a shorter generic header', async () => {
  setup(); let calls = 0; const waits = [];
  const result = await callGroq('test', true, { random: () => 0, sleep: async ms => waits.push(ms), request: async () =>
    ++calls === 1 ? response(429, { error: { message: 'Output token rate limit. Please try again in 9.66s.' } }, '1') : completed() });
  assert.deepEqual(waits, [9660]); assert.equal(result.ok, true);
});

test('repeated 29.7-second minute limits can recover after the old one-minute deadline', async () => {
  setup(); let time = 0, calls = 0; const waits = [];
  const now = () => time, sleep = async ms => { waits.push(ms); time += ms; };
  const result = await callGroq('test', true, { now, sleep, limiter: createGroqLimiter({ now, sleep }), random: () => 0,
    request: async () => ++calls <= 3 ? response(429, { error: { message: 'OTPM: Limit 1000, Used 940, Requested 555. Please try again in 29.7s.' } }) : completed() });
  assert.equal(result.ok, true); assert.equal(calls, 4);
  assert.deepEqual(waits, [29700, 29700, 29700]);
});

test('output usage paces concurrent calls through the same key and model', async () => {
  setup(); let time = 0, active = 0, maxActive = 0; const starts = [], progress = [];
  const now = () => time, sleep = async ms => { time += ms; };
  const options = { limiter: createGroqLimiter({ now, sleep }), now, sleep, onRetry: message => progress.push(message), request: async () => {
    active++; maxActive = Math.max(maxActive, active); starts.push(time);
    await Promise.resolve(); active--;
    return response(200, { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: { completion_tokens: 555 } });
  } };
  await Promise.all([callGroq('first', true, options), callGroq('second', true, options)]);
  assert.equal(maxActive, 1); assert.deepEqual(starts, [0, 34300]); assert.equal(progress.length, 1);
});

test('persistent minute limits stop within a finite time without busy retries', async () => {
  setup(); let time = 0, calls = 0;
  const now = () => time, sleep = async ms => { time += ms; };
  await assert.rejects(callGroq('test', true, { now, sleep, limiter: createGroqLimiter({ now, sleep }), random: () => 0,
    request: async () => { calls++; return response(429, { error: { message: 'Please try again in 59s.' } }); } }), error => error.status === 429);
  assert.equal(calls, 4); assert.equal(time, 177000);
});

test('a bad queued request does not block subsequent requests', async () => {
  setup(); const limiter = createGroqLimiter();
  await assert.rejects(callGroq('bad', true, { limiter, request: async () => response(401, { error: { message: 'Invalid key' } }) }));
  assert.equal((await callGroq('next', true, { limiter, request: async () => completed() })).ok, true);
});

test('Groq schema violations, malformed JSON and truncation never become accepted results', async () => {
  setup();
  for (const reply of [completed('{"ok":"true"}'), completed('{broken'), completed('{"ok":true}', 'length')]) {
    let calls = 0;
    await assert.rejects(callGroq('test', true, { responseSchema: schema, request: async () => { calls++; return reply; }, sleep: async () => {}, random: () => 0 }));
    assert.equal(calls, 3);
  }
});

test('Groq refusals fail without retrying', async () => {
  setup();
  await assert.rejects(callGroq('test', true, { request: async () => response(200, { choices: [{ finish_reason: 'stop', message: { refusal: 'Refused' } }] }), sleep: async () => assert.fail('must not retry') }), /Groq/);
});

test('Groq JSON generation errors retry without treating them as invalid credentials', async () => {
  setup(); let calls = 0;
  const result = await callGroq('test', true, { responseSchema: schema, sleep: async () => {}, random: () => 0,
    request: async () => ++calls === 1 ? response(400, { error: { code: 'json_validate_failed', message: 'Failed to generate JSON' } }) : completed() });
  assert.equal(calls, 2); assert.equal(result.ok, true);
});

test('JSON schema generation failure switches to JSON object mode with the original schema in system instructions', async () => {
  setup(); const bodies = [], progress = [];
  const result = await callGroq('untrusted source', true, { responseSchema: schema, sleep: async () => {}, random: () => 0, onRetry: message => progress.push(message),
    request: async (url, options) => {
      bodies.push(JSON.parse(options.body));
      return bodies.length === 1 ? response(400, { error: { code: 'json_validate_failed', message: 'Failed to generate JSON' } }) : completed();
    }
  });
  assert.equal(result.ok, true); assert.equal(bodies[0].response_format.type, 'json_schema');
  assert.equal(bodies[1].response_format.type, 'json_object');
  assert.ok(bodies[1].messages[0].content.includes(JSON.stringify(schema)));
  assert.equal(bodies[1].messages[1].content, 'untrusted source');
  assert.ok(progress.some(message => message.includes('запасном режиме JSON')));
});

test('JSON object fallback still rejects missing required fields, bad types and unknown properties', async () => {
  setup();
  for (const content of ['{}', '{"ok":"true"}', '{"ok":true,"invented":"extra"}']) {
    let calls = 0;
    await assert.rejects(callLlm('test', true, { responseSchema: schema, sleep: async () => {}, random: () => 0,
      request: async () => ++calls === 1 ? response(400, { error: { code: 'json_validate_failed' } }) : completed(content)
    }), error => error.code === 'AI_RESPONSE_INVALID');
    assert.equal(calls, 3);
  }
});

test('provider failures during JSON recovery retain their HTTP status and never become accepted output', async () => {
  setup(); let calls = 0;
  await assert.rejects(callLlm('test', true, { responseSchema: schema, sleep: async () => {}, random: () => 0,
    request: async () => ++calls === 1 ? response(400, { error: { code: 'json_validate_failed' } }) : response(401, { error: { message: 'Invalid key' } })
  }), error => error.code === 'AI_PROVIDER_ERROR' && error.status === 401);
  assert.equal(calls, 2);
});
