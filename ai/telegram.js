import { telegramFeedUrl } from './candidates.js';
import { sourcePlatform } from './policy.js';
import { SEARCH_MAX_AGE_DAYS } from './sources.js';
import { throwIfAborted } from './abort.js';
import { TELEGRAM_SOURCE_CATALOG } from './telegramSources.js';

export function channelFeedUrl(value) {
  const feed = telegramFeedUrl(value);
  if (feed) return feed;
  if (sourcePlatform(value) !== 'telegram') return null;
  const channel = new URL(value).pathname.replace(/^\/s\//, '/').split('/')[1];
  return telegramFeedUrl(`https://t.me/${channel}`);
}

export function configuredTelegramFeeds(value = process.env.TELEGRAM_CHANNELS || TELEGRAM_SOURCE_CATALOG.map(source=>source.username).join(',')) {
  return [...new Set(value.split(',').map(item => item.trim()).filter(Boolean).map(item => {
    if (/^@?[a-zA-Z][\w]*$/.test(item)) return telegramFeedUrl(`https://t.me/${item.replace(/^@/, '')}`);
    return telegramFeedUrl(item);
  }).filter(Boolean).map(url=>url.toLowerCase()))].slice(0, 100);
}

/** Rotate the configured pool; reserve at most two slots for newly discovered feeds. */
export function selectTelegramFeeds(configured, { offset = 0, limit = 8, discovered = [] } = {}) {
  const pool = configuredTelegramFeeds(configured.join(','));
  const size = Math.max(1, Math.min(12, Number.isInteger(limit) ? limit : 8));
  const start = pool.length ? (Number.isSafeInteger(offset) && offset>=0 ? offset : 0) % pool.length : 0;
  const extra = configuredTelegramFeeds(discovered.join(',')).filter(url=>!pool.includes(url));
  const reserve = pool.length ? Math.min(2,extra.length,size-1) : Math.min(size,extra.length);
  const count = Math.min(pool.length,size-reserve);
  const chosen = Array.from({length:count},(_,index)=>pool[(start+index)%pool.length]);
  return { feeds:[...chosen,...extra.slice(0,size-chosen.length)], nextOffset:pool.length?(start+count)%pool.length:0,
    catalogSize:pool.length, configuredCount:count };
}

/** Read public history, bounded by page count and publication age; no Telegram login. */
export async function readTelegramHistory(feed, { fetchPage, signal, now = new Date(), maxPages = 3 } = {}) {
  const canonical = telegramFeedUrl(feed);
  if (!canonical) return { posts: [], pages: 0, stale: 0 };
  const channel = new URL(canonical).pathname.split('/').at(-1).toLowerCase();
  const cutoff = now.getTime() - SEARCH_MAX_AGE_DAYS * 86400000;
  const posts = new Map(), visited = new Set();
  let url = canonical, pages = 0, stale = 0;
  for (let pageIndex = 0; pageIndex < Math.min(5, Math.max(1, maxPages)); pageIndex++) {
    throwIfAborted(signal);
    if (visited.has(url)) break;
    visited.add(url);
    const page = await fetchPage(url, 10000, { signal }); pages++;
    const batch = (page?.posts || []).filter(post => sourcePlatform(post.url) === 'telegram'
      && new URL(post.url).pathname.replace(/^\/s\//, '/').split('/')[1].toLowerCase() === channel);
    if (!batch.length) break;
    for (const post of batch) {
      const date = Date.parse(post.publishedDate || '');
      if (Number.isFinite(date) && (date < cutoff || date > now.getTime())) { stale++; continue; }
      posts.set(post.url, post);
    }
    if (batch.some(post => Number.isFinite(Date.parse(post.publishedDate)) && Date.parse(post.publishedDate) < cutoff)) break;
    const first = Math.min(...batch.map(post => Number(new URL(post.url).pathname.split('/').at(-1))).filter(Number.isSafeInteger));
    const next = `${canonical}?before=${first}`;
    if (!Number.isFinite(first) || first <= 1 || visited.has(next)) break;
    url = next;
  }
  return { posts: [...posts.values()], pages, stale };
}
