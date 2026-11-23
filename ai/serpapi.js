import { canonicalUrl, hostMatches, isExcludedUrl } from './policy.js';
import { SEARCH_MAX_AGE_DAYS } from './sources.js';
import { requestSignal, throwIfAborted } from './abort.js';
import { safeErrorMessage } from './llm.js';

const cooldowns = new Map();

/** Read organic results only; model qualification still verifies the original publication. */
export async function searchWithSerpApi(query, maxResults = 5, options = {}, { request = fetch, now = Date.now } = {}) {
  throwIfAborted(options.signal);
  const key = process.env.SERPAPI_API_KEY?.trim();
  if (!key) throw new Error('Задайте SERPAPI_API_KEY в backend/.env');
  if ((cooldowns.get(key) || 0) > now()) throw new Error('SerpApi: запросы приостановлены после отказа API. Проверьте ключ и квоту.');
  const domains = options.includeDomains || [];
  const since = options.timeRange === null ? null : options.since || new Date(now() - SEARCH_MAX_AGE_DAYS * 86400000).toISOString();
  const url = new URL('https://serpapi.com/search.json');
  url.searchParams.set('engine', 'google');
  url.searchParams.set('api_key', key);
  url.searchParams.set('q', `${query}${domains.length ? ` (${domains.map(domain => `site:${domain}`).join(' OR ')})` : ''}`);
  url.searchParams.set('hl', 'en');
  if (since) {
    const date = new Date(since);
    if (!Number.isFinite(date.getTime())) throw new Error('SerpApi: некорректная дата поиска');
    const format = value => `${value.getUTCMonth() + 1}/${value.getUTCDate()}/${value.getUTCFullYear()}`;
    url.searchParams.set('tbs', `cdr:1,cd_min:${format(date)},cd_max:${format(new Date(now()))}`);
  }
  let response, data;
  try {
    response = await request(url, { signal: requestSignal(options.signal, 20000), headers: { Accept: 'application/json' } });
    data = await response.json().catch(() => null);
  } catch (error) {
    throwIfAborted(options.signal);
    throw new Error(safeErrorMessage(`SerpApi: ${error.message}`));
  }
  throwIfAborted(options.signal);
  if (response.ok && data?.search_metadata?.status === 'Success' && data?.error === "Google hasn't returned any results for this query.") return [];
  if (!response.ok || data?.error || data?.search_metadata?.status === 'Error') {
    if ([401, 403, 429].includes(response.status) || /quota|limit|credits|key/i.test(String(data?.error || ''))) cooldowns.set(key, now() + 300000);
    const detail = response.status === 401 ? 'Ключ отклонён. Скопируйте API Key из https://serpapi.com/manage-api-key.' : data?.error || 'Поисковый запрос не выполнен';
    throw Object.assign(new Error(safeErrorMessage(`SerpApi HTTP ${response.status}: ${detail}`)), { code: 'SEARCH_PROVIDER_ERROR', status: response.status });
  }
  if (!data || (!Array.isArray(data.organic_results) && data.search_metadata?.status !== 'Success')) throw new Error('SerpApi вернул некорректный ответ');
  const unique = new Map();
  for (const result of data.organic_results || []) {
    const link = canonicalUrl(result.link);
    if (!link || isExcludedUrl(link) || (domains.length && !domains.some(domain => hostMatches(new URL(link).hostname, domain)))) continue;
    // Relative dates are evidence only; never fabricate an exact publication date.
    const published = /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(result.date || '') ? result.date.slice(0, 10) : null;
    if (since && published && Date.parse(published) < Date.parse(since)) continue;
    const item = { title: result.title || '', url: link, snippet: [result.snippet, result.date ? `Дата в поисковой выдаче: ${result.date}` : ''].filter(Boolean).join('\n'), publishedDate: published, source: 'SerpApi' };
    const previous = unique.get(link);
    if (!previous || item.snippet.length > previous.snippet.length) unique.set(link, item);
  }
  return [...unique.values()].slice(0, maxResults);
}
