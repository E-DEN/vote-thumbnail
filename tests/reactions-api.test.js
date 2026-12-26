import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSessionId, fetchMyPins, fetchPinSeeds, postPin } from '../public/js/reactions-api.js';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const jsonResponse = (body, ok = true) => ({ ok, json: async () => body });

test('getSessionId: UUID 形式で生成し、同じ値を返し続ける', () => {
  const id = getSessionId();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(getSessionId(), id);
  assert.equal(localStorage.getItem('thumb-session-id'), id);
});

test('fetchMyPins: セッション ID 付きで取得し、pins を返す', async () => {
  let url;
  globalThis.fetch = async u => { url = u; return jsonResponse({ pins: [{ video_id: 'a', x: 0.1, y: 0.2 }] }); };
  assert.deepEqual(await fetchMyPins(), [{ video_id: 'a', x: 0.1, y: 0.2 }]);
  assert.equal(url, '/api/pins/my?session=' + encodeURIComponent(getSessionId()));
});

test('fetchMyPins: 失敗・例外は空配列', async () => {
  globalThis.fetch = async () => jsonResponse({}, false);
  assert.deepEqual(await fetchMyPins(), []);
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.deepEqual(await fetchMyPins(), []);
});

test('fetchPinSeeds: 成功時は本文、失敗時は null', async () => {
  globalThis.fetch = async () => jsonResponse({ pins: [], seeds: [] });
  assert.deepEqual(await fetchPinSeeds('vid'), { pins: [], seeds: [] });
  globalThis.fetch = async () => jsonResponse({}, false);
  assert.equal(await fetchPinSeeds('vid'), null);
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.equal(await fetchPinSeeds('vid'), null);
});

test('postPin: 動画・セッション・座標を JSON で POST し、失敗しても例外にしない', async () => {
  let req;
  globalThis.fetch = async (u, init) => { req = { u, init }; return jsonResponse({}); };
  await postPin('vid', 0.3, 0.4);
  assert.equal(req.u, '/api/pins');
  assert.equal(req.init.method, 'POST');
  assert.deepEqual(JSON.parse(req.init.body), { video_id: 'vid', session_id: getSessionId(), x: 0.3, y: 0.4 });

  globalThis.fetch = async () => { throw new Error('offline'); };
  await postPin('vid', 0.3, 0.4);
});
