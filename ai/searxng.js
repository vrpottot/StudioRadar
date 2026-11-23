import { pause, throwIfAborted, requestSignal } from './abort.js';
import { canonicalUrl, hostMatches, isExcludedUrl } from './policy.js';

let queue = Promise.resolve(), nextAt = 0;
const blocked = new Map();

/** Serialize requests to shared public instances and respect their rate limits. */
export async function searchWithSearxng(query, maxResults = 5, options = {}, { request = fetch, sleep = pause, now = Date.now } = {}) {
  const base = process.env.SEARXNG_URL?.trim();
  if (!base) throw new Error('Задайте облачный SEARXNG_URL в backend/.env');
  const endpoint = new URL('search', base.endsWith('/') ? base : `${base}/`);
  if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error('Некорректный SEARXNG_URL');
  const previous = queue;
  let release;
  queue = new Promise(resolve => { release = resolve; });
  await previous;
  try {
    throwIfAborted(options.signal);
    if ((blocked.get(base) || 0) > now()) throw new Error('SearXNG временно недоступен. Повторите через несколько минут.');
    await sleep(Math.max(0, nextAt - now()), options.signal);
    const domains = options.includeDomains || [];
    endpoint.searchParams.set('q', `${query}${domains.length ? ` (${domains.map(domain => `site:${domain}`).join(' OR ')})` : ''}`);
    endpoint.searchParams.set('format', 'json');
    endpoint.searchParams.set('categories', 'general');
    let response;
    try { response = await request(endpoint, { signal: requestSignal(options.signal, 20000), headers: { Accept: 'application/json' } }); }
    catch (error) { throwIfAborted(options.signal); blocked.set(base, now() + 60000); throw error; }
    const interval = Number(process.env.SEARXNG_INTERVAL_MS || 10000);
    nextAt = now() + (Number.isFinite(interval) ? Math.max(2500, interval) : 10000);
    if (!response.ok) {
      blocked.set(base, now() + 300000);
      throw new Error(`SearXNG HTTP ${response.status}. Публичный сервер ограничил доступ.`);
    }
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.results)) {
      blocked.set(base, now() + 300000);
      throw new Error('SearXNG не вернул JSON API; выберите другой облачный адрес.');
    }
    const cutoff = options.timeRange === null ? 0 : Date.parse(options.since || new Date(now() - 90 * 86400000).toISOString());
    return data.results.filter(result => {
      const url = canonicalUrl(result.url);
      if (!url || isExcludedUrl(url) || (domains.length && !domains.some(domain => hostMatches(new URL(url).hostname, domain)))) return false;
      const published = Date.parse(result.publishedDate || '');
      return !Number.isFinite(published) || published >= cutoff;
    }).slice(0, maxResults).map(result => ({
      title: result.title || '', url: canonicalUrl(result.url), snippet: result.content || '', publishedDate: result.publishedDate || null, source: 'SearXNG'
    }));
  } finally { release(); }
}
