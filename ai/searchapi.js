import { canonicalUrl, hostMatches, isExcludedUrl } from './policy.js';
import { SEARCH_MAX_AGE_DAYS } from './sources.js';
import { requestSignal, throwIfAborted } from './abort.js';
import { safeErrorMessage } from './llm.js';

const cooldowns = new Map();

/** SearchApi.io uses its own endpoint and date parameters, independently of SerpApi. */
export async function searchWithSearchApi(query, maxResults = 5, options = {}, { request = fetch, now = Date.now } = {}) {
  throwIfAborted(options.signal);
  const key = process.env.SEARCHAPI_API_KEY?.trim();
  if (!key) throw new Error('Задайте SEARCHAPI_API_KEY в backend/.env');
  if ((cooldowns.get(key) || 0) > now()) throw new Error('SearchApi: запросы приостановлены после отказа API. Проверьте ключ и квоту.');
  const domains = options.includeDomains || [];
  const since = options.timeRange === null ? null : options.since || new Date(now() - SEARCH_MAX_AGE_DAYS * 86400000).toISOString();
  const url = new URL('https://www.searchapi.io/api/v1/search');
  url.searchParams.set('engine', 'google');
  url.searchParams.set('q', `${query}${domains.length ? ` (${domains.map(domain => `site:${domain}`).join(' OR ')})` : ''}`);
  url.searchParams.set('hl', 'en');
  if (since) {
    const date = new Date(since);
    if (!Number.isFinite(date.getTime())) throw new Error('SearchApi: некорректная дата поиска');
    const format = value => `${String(value.getUTCMonth() + 1).padStart(2, '0')}/${String(value.getUTCDate()).padStart(2, '0')}/${value.getUTCFullYear()}`;
    url.searchParams.set('time_period_min', format(date));
    url.searchParams.set('time_period_max', format(new Date(now())));
  }
  let response, data;
  try {
    response = await request(url, { signal: requestSignal(options.signal, 20000), headers: { Accept: 'application/json', Authorization: `Bearer ${key}` } });
    data = await response.json().catch(() => null);
  } catch (error) {
    throwIfAborted(options.signal);
    throw new Error(safeErrorMessage(`SearchApi: ${error.message}`));
  }
  throwIfAborted(options.signal);
  if (response.ok && /^Google (?:didn't|did not) return any results\.?$/i.test(String(data?.error || ''))) return [];
  if (!response.ok || data?.error || data?.search_metadata?.status === 'Error') {
    const detail = data?.error || 'Поисковый запрос не выполнен';
    if ([401, 403, 429].includes(response.status) || /quota|limit|credits|key/i.test(String(detail))) cooldowns.set(key, now() + 300000);
    throw Object.assign(new Error(safeErrorMessage(`SearchApi HTTP ${response.status}: ${detail}`)), { code: 'SEARCH_PROVIDER_ERROR', status: response.status });
  }
  if (!data || (!Array.isArray(data.organic_results) && data.search_metadata?.status !== 'Success')) throw new Error('SearchApi вернул некорректный ответ');
  const unique = new Map();
  for (const result of data.organic_results || []) {
    const link = canonicalUrl(result.link);
    if (!link || isExcludedUrl(link) || (domains.length && !domains.some(domain => hostMatches(new URL(link).hostname, domain)))) continue;
    const published = /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(result.date || '') ? result.date.slice(0, 10) : null;
    if (since && published && Date.parse(published) < Date.parse(since)) continue;
    const item = { title: result.title || '', url: link, snippet: [result.snippet, result.date ? `Дата в поисковой выдаче: ${result.date}` : ''].filter(Boolean).join('\n'), publishedDate: published, source: 'SearchApi' };
    const previous = unique.get(link);
    if (!previous || item.snippet.length > previous.snippet.length) unique.set(link, item);
  }
  return [...unique.values()].slice(0, maxResults);
}
