import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../public/js/state.js';
import { pickDominantCategory, sortVideos } from '../public/js/video-sort.js';

const vids = (...cats) => cats.map((category, i) => ({ id: 'v' + i, category }));

test('pickDominantCategory: 最多カテゴリを返す', () => {
  assert.equal(pickDominantCategory(vids('videos', 'videos', 'shorts')), 'videos');
  assert.equal(pickDominantCategory(vids('shorts', 'shorts', 'videos')), 'shorts');
  assert.equal(pickDominantCategory(vids('live', 'live', 'videos')), 'live');
});

test('pickDominantCategory: 同数は live > videos > shorts', () => {
  assert.equal(pickDominantCategory(vids('shorts', 'videos')), 'videos');
  assert.equal(pickDominantCategory(vids('live', 'videos', 'shorts')), 'live');
});

test('pickDominantCategory: 空配列と未知カテゴリ', () => {
  assert.equal(pickDominantCategory([]), 'live');
  assert.equal(pickDominantCategory(vids('videos', 'unknown', 'unknown')), 'videos');
});

test('sortVideos: 再生数の降順/昇順で、元の配列は変更しない', () => {
  const src = [{ id: 'a', viewCount: 5 }, { id: 'b', viewCount: 50 }, { id: 'c' }];
  assert.deepEqual(sortVideos(src, 'views').map(v => v.id), ['b', 'a', 'c']);
  assert.deepEqual(sortVideos(src, 'views', 'asc').map(v => v.id), ['c', 'a', 'b']);
  assert.deepEqual(src.map(v => v.id), ['a', 'b', 'c']);
});

test('sortVideos: 投稿日の新しい順/古い順', () => {
  const src = [
    { id: 'old', publishedAt: '2024-01-01T00:00:00Z' },
    { id: 'new', publishedAt: '2025-06-01T00:00:00Z' },
    { id: 'none' },
  ];
  assert.deepEqual(sortVideos(src, 'date').map(v => v.id), ['new', 'old', 'none']);
  assert.deepEqual(sortVideos(src, 'date', 'asc').map(v => v.id), ['none', 'old', 'new']);
});

test('sortVideos: レーティング順', () => {
  state.ratingData.hi = { rating: 1700 };
  state.ratingData.lo = { rating: 1300 };
  const src = [{ id: 'lo' }, { id: 'unrated' }, { id: 'hi' }];
  assert.deepEqual(sortVideos(src, 'rating').map(v => v.id), ['hi', 'unrated', 'lo']);
});

test('sortVideos: 未知のキーは並べ替えない', () => {
  const src = [{ id: 'b' }, { id: 'a' }];
  assert.deepEqual(sortVideos(src, 'random').map(v => v.id), ['b', 'a']);
});
