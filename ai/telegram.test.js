import test from 'node:test';
import assert from 'node:assert/strict';
import { channelFeedUrl, configuredTelegramFeeds, readTelegramHistory, selectTelegramFeeds } from './telegram.js';

const now = new Date('2026-11-23T12:00:00Z');
const post = (id, date = '2026-11-20') => ({ url: `https://t.me/orders/${id}`, snippet: 'Заказ CGI, бюджет проекта 700000 RUB', publishedDate: date });

test('only public Telegram channels become feed sources', () => {
  assert.equal(channelFeedUrl('https://t.me/orders/123'), 'https://t.me/s/orders');
  assert.equal(channelFeedUrl('https://t.me/s/orders'), 'https://t.me/s/orders');
  assert.equal(channelFeedUrl('https://attacker.example/orders/123'), null);
  assert.equal(channelFeedUrl('https://t.me/+private'), null);
  assert.deepEqual(configuredTelegramFeeds('@orders,https://t.me/s/orders,https://attacker.example/a,@second'), ['https://t.me/s/orders', 'https://t.me/s/second']);
});

test('public Telegram history paginates, deduplicates and stops at the age boundary', async () => {
  const fetched = [];
  const result = await readTelegramHistory('https://t.me/s/orders', { now, fetchPage: async url => {
    fetched.push(url);
    if (fetched.length === 1) return { posts: [post(30), post(29)] };
    return { posts: [post(29), post(28, '2026-10-01'), post(27, '2025-01-01'), { ...post(26), url: 'https://t.me/unrelated/26' }] };
  } });
  assert.deepEqual(fetched, ['https://t.me/s/orders', 'https://t.me/s/orders?before=29']);
  assert.deepEqual(result.posts.map(item => item.url), [post(30).url, post(29).url, post(28).url]);
  assert.equal(result.stale, 1); assert.equal(result.pages, 2);
});

test('history reads are bounded and respect cancellation', async () => {
  let reads = 0;
  const result = await readTelegramHistory('https://t.me/s/orders', { now, maxPages: 2, fetchPage: async () => ({ posts: [post(100 - ++reads)] }) });
  assert.equal(reads, 2); assert.equal(result.posts.length, 2);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readTelegramHistory('https://t.me/s/orders', { now, signal: controller.signal, fetchPage: async () => assert.fail('cancelled') }), { code: 'HUNT_CANCELLED' });
});

test('configured sources are not truncated to eight and rotation covers the entire pool', () => {
  const pool=configuredTelegramFeeds(Array.from({length:20},(_,index)=>`source${index}`).join(','));
  assert.equal(pool.length,20);
  let offset=0;const seen=new Set();
  for(let round=0;round<3;round++){
    const batch=selectTelegramFeeds(pool,{offset});
    assert.equal(batch.feeds.length,8);assert.equal(new Set(batch.feeds).size,8);
    batch.feeds.forEach(url=>seen.add(url));offset=batch.nextOffset;
  }
  assert.equal(seen.size,20);assert.equal(offset,4);
});

test('newly discovered feeds get two slots without starving configured channels', () => {
  const pool=configuredTelegramFeeds(Array.from({length:20},(_,index)=>`source${index}`).join(','));
  const batch=selectTelegramFeeds(pool,{discovered:[pool[0],'https://t.me/s/new_channel','https://t.me/s/other_channel','https://t.me/s/third_channel']});
  assert.equal(batch.configuredCount,6);assert.equal(batch.nextOffset,6);
  assert.deepEqual(batch.feeds.slice(6),['https://t.me/s/new_channel','https://t.me/s/other_channel']);
  assert.equal(selectTelegramFeeds(pool,{offset:batch.nextOffset}).feeds[0],pool[6]);
  assert.deepEqual(configuredTelegramFeeds('MotionHunter,motionhunter,https://t.me/s/MOTIONHUNTER'),['https://t.me/s/motionhunter']);
});
