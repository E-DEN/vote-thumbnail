import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../public/_worker.js';

const CH = 'UC' + 'a'.repeat(22);
const VID = 'v'.repeat(11);

// D1 の最小モック: 発行された SQL を記録し、refresh が参照する SELECT にだけ応答する
function createDb({ videoRows }) {
  const calls = [];
  const respond = (sql, args) => {
    calls.push({ sql, args });
    if (sql.startsWith('SELECT channel_id FROM channels')) return { channel_id: CH };
    if (sql.includes('FROM videos WHERE video_id IN')) return { results: videoRows.map(video_id => ({ video_id })) };
    if (sql.includes('FROM videos WHERE channel_id = ? AND (duration = 0')) return { results: videoRows.map(video_id => ({ video_id })) };
    if (sql.startsWith('SELECT video_id FROM videos WHERE channel_id')) return { results: videoRows.map(video_id => ({ video_id })) };
    if (sql.startsWith('SELECT COUNT(*)')) return { cnt: videoRows.length };
    if (sql.startsWith('SELECT channel_id, handle')) return { channel_id: CH, handle: '@h', title: 't', icon_url: '' };
    return { results: [], meta: { changes: 0 } };
  };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => respond(sql, args),
    run: async () => respond(sql, args),
    first: async () => respond(sql, args),
    _exec: () => respond(sql, args),
  });
  return { calls, db: { prepare: sql => stmt(sql), batch: async s => s.map(x => x._exec()) } };
}

const rssXml = `<feed><entry><yt:videoId>${VID}</yt:videoId><title>T</title><published>2026-12-25T18:02:27+00:00</published></entry></feed>`;

function mockFetch({ liveInUULV }) {
  globalThis.fetch = async url => {
    url = String(url);
    const ok = body => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
    if (url.includes('/feeds/videos.xml')) return { ok: true, status: 200, text: async () => rssXml };
    if (url.includes('playlistItems')) {
      const isUploads = url.includes('playlistId=UU' + 'a'.repeat(22));
      const isLive = url.includes('playlistId=UULV');
      if (isUploads || (isLive && liveInUULV)) {
        return ok({ items: [{ snippet: { resourceId: { videoId: VID } } }] });
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (url.includes('/youtube/v3/videos')) {
      return ok({
        items: [{
          id: VID,
          snippet: { title: 'T', publishedAt: '2026-12-25T11:00:00Z', liveBroadcastContent: 'none' },
          contentDetails: { duration: 'PT1H' },
          statistics: { viewCount: '5' },
          liveStreamingDetails: { actualStartTime: '2026-12-25T11:01:50Z' },
        }],
      });
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
}

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

async function refresh(db) {
  const pending = [];
  const request = new Request('http://localhost/api/channels/' + CH + '/refresh', {
    method: 'POST',
    headers: { 'X-YouTube-Api-Key': 'test-key' },
  });
  const res = await worker.fetch(request, { DB: db, ALLOWED_ORIGIN: '*' }, { waitUntil: p => pending.push(p) });
  await Promise.all(pending);
  return res;
}

test('refresh: UULV の反映が遅れても、判定済みの live を videos に戻さない', async () => {
  const { db, calls } = createDb({ videoRows: [VID] });
  mockFetch({ liveInUULV: false });
  const res = await refresh(db);
  assert.equal(res.status, 200);
  const downgrade = calls.find(c => c.sql.startsWith('UPDATE videos SET category = ? WHERE video_id = ?') && c.args[0] === 'videos');
  assert.equal(downgrade, undefined);
});

test('refresh: videos.list の liveStreamingDetails で live と判定する', async () => {
  const { db, calls } = createDb({ videoRows: [VID] });
  mockFetch({ liveInUULV: false });
  await refresh(db);
  const detail = calls.find(c => c.sql.includes("category = CASE WHEN ? THEN 'live'"));
  assert.ok(detail, '詳細更新で live 判定が行われる');
  assert.equal(detail.args[detail.args.length - 2], 1);
});

test('refresh: UULV に載っている動画は live として保存する', async () => {
  const { db, calls } = createDb({ videoRows: [VID] });
  mockFetch({ liveInUULV: true });
  await refresh(db);
  const up = calls.find(c => c.sql.startsWith('UPDATE videos SET category = ? WHERE video_id = ?') && c.args[0] === 'live');
  assert.ok(up);
});

test('refresh: API エラーは理由付きでログに残し、キーは出さない', async () => {
  const { db } = createDb({ videoRows: [VID] });
  globalThis.fetch = async url => {
    url = String(url);
    if (url.includes('/feeds/videos.xml')) return { ok: true, status: 200, text: async () => rssXml };
    return {
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'API key not valid.', errors: [{ reason: 'keyInvalid' }] } }),
    };
  };
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const res = await refresh(db);
    const body = await res.json();
    assert.equal(body.apiKeyError, true);
  } finally {
    console.error = origError;
  }
  const text = logged.join('\n');
  assert.match(text, /HTTP 403 keyInvalid/);
  assert.ok(!text.includes('test-key'));
});
