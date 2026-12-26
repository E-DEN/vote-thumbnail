import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import cron from '../server/cron.js';

// D1 の最小モック: cron.js が発行する SQL だけを解釈する
function createDb(channels, existingVideoIds = []) {
  const log = { checked: [], inserted: [], viewUpdates: [] };
  const existing = new Set(existingVideoIds);
  const run = (sql, args) => {
    if (sql.includes('FROM channels WHERE inactive = 0')) return { results: channels };
    if (sql.includes('SELECT video_id FROM videos')) {
      return { results: args.filter(id => existing.has(id)).map(video_id => ({ video_id })) };
    }
    if (sql.startsWith('UPDATE channels SET last_checked')) log.checked.push(args[0]);
    else if (sql.includes('INSERT INTO videos')) { log.inserted.push(args[0]); existing.add(args[0]); }
    else if (sql.startsWith('UPDATE videos SET view_count')) log.viewUpdates.push(args[1]);
    return { results: [], meta: { changes: 1 } };
  };
  const prepare = sql => ({
    all: async () => run(sql, []),
    bind: (...args) => ({
      all: async () => run(sql, args),
      run: async () => run(sql, args),
      first: async () => (run(sql, args).results ?? [])[0] ?? null,
      _exec: () => run(sql, args),
    }),
  });
  return { log, db: { prepare, batch: async stmts => stmts.map(s => s._exec()) } };
}

const entryXml = (id, views = 0) =>
  `<entry><yt:videoId>${id}</yt:videoId><title>T ${id}</title><published>2026-01-01T00:00:00+00:00</published>` +
  `<media:statistics views="${views}"/></entry>`;

function mockFetch({ rssStatus = 200, rssBody = '', apiItems = null } = {}) {
  globalThis.fetch = async url => {
    url = String(url);
    if (url.includes('/feeds/videos.xml')) {
      return { ok: rssStatus === 200, status: rssStatus, text: async () => rssBody };
    }
    if (url.includes('googleapis.com/youtube/v3/playlistItems')) {
      if (!apiItems) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ items: apiItems.map(id => ({ snippet: { title: 'API ' + id, publishedAt: '2026-02-02T00:00:00Z', resourceId: { videoId: id } } })) }) };
    }
    if (url.includes('/shorts/')) return { url: 'https://www.youtube.com/watch?v=x', text: async () => '' };
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
}

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const CH = 'UC' + 'a'.repeat(22);
const run = (db, extraEnv = {}) => cron.scheduled({}, { DB: db, CRON_BATCH_SIZE: '10', ...extraEnv });

test('cron: RSS が 404 でも last_checked を更新し、バッチ枠を占有し続けない', async () => {
  const { db, log } = createDb([{ channel_id: CH, banner_url: 'x' }]);
  mockFetch({ rssStatus: 404 });
  await run(db);
  assert.deepEqual(log.checked, [CH]);
  assert.equal(log.inserted.length, 0);
});

test('cron: 動画が 0 件のチャンネルも last_checked を更新する', async () => {
  const { db, log } = createDb([{ channel_id: CH, banner_url: 'x' }]);
  mockFetch({ rssBody: '<feed></feed>' });
  await run(db);
  assert.deepEqual(log.checked, [CH]);
});

test('cron: RSS が 404 のとき API キーがあれば uploads の先頭で動画を補う', async () => {
  const { db, log } = createDb([{ channel_id: CH, banner_url: 'x' }]);
  mockFetch({ rssStatus: 404, apiItems: ['a'.repeat(11), 'b'.repeat(11)] });
  await run(db, { YOUTUBE_API_KEY: 'k' });
  assert.deepEqual(log.inserted, ['a'.repeat(11), 'b'.repeat(11)]);
  assert.deepEqual(log.checked, [CH]);
});

test('cron: RSS 成功時は新規動画を登録し、既存動画の再生数を更新する', async () => {
  const oldId = 'o'.repeat(11);
  const newId = 'n'.repeat(11);
  const { db, log } = createDb([{ channel_id: CH, banner_url: 'x' }], [oldId]);
  mockFetch({ rssBody: '<feed>' + entryXml(newId) + entryXml(oldId, 500) + '</feed>' });
  await run(db);
  assert.deepEqual(log.inserted, [newId]);
  assert.deepEqual(log.viewUpdates, [oldId]);
  assert.deepEqual(log.checked, [CH]);
});
