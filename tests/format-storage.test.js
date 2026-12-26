import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, formatViews, formatRelTime, descToHtml } from '../public/js/format.js';
import { apiVideoToFrontend, updateRatingFromApi, filteredVideos } from '../public/js/storage.js';
import { state } from '../public/js/state.js';
import { t, _I18N_DICTS } from '../public/js/i18n.js';

test('formatDuration: 時間あり/なし/未設定', () => {
  assert.equal(formatDuration(0), '');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3661), '1:01:01');
});

test('formatViews: 0 は空文字、1000 未満はそのまま', () => {
  assert.equal(formatViews(0), '');
  assert.equal(formatViews(999), t('fmt-views-raw', { n: '999' }));
});

test('formatRelTime: 未設定は空文字、直前は「たった今」', () => {
  assert.equal(formatRelTime(''), '');
  assert.equal(formatRelTime(new Date().toISOString()), t('fmt-time-now'));
});

test('t: 空文字の翻訳はキーに戻さず、未定義キーはキーを返す', () => {
  _I18N_DICTS.ja['test-empty'] = '';
  assert.equal(t('test-empty'), '');
  assert.equal(t('test-missing'), 'test-missing');
});

test('t: プレースホルダーを展開する', () => {
  _I18N_DICTS.ja['test-greet'] = 'こんにちは {name} さん ({name})';
  assert.equal(t('test-greet', { name: 'A' }), 'こんにちは A さん (A)');
});

test('descToHtml: HTML をエスケープし、URL とハッシュタグをリンク化する', () => {
  const html = descToHtml('<b>x</b> https://example.com/a?b=1&c=2 #タグ');
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(html.includes('<a href="https://example.com/a?b=1&amp;c=2"'));
  assert.ok(html.includes('class="desc-hashtag"'));
  assert.ok(html.includes(encodeURIComponent('タグ')));
});

test('descToHtml: YouTube リダイレクト URL は実 URL に解決する', () => {
  const html = descToHtml('https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.com%2F&v=x');
  assert.ok(html.includes('href="https://example.com/"'));
});

test('apiVideoToFrontend: サーバー行をフロント形式に変換し、欠損値を補う', () => {
  const v = apiVideoToFrontend({ video_id: 'abc', title: 'T', thumbnail_url: 'u', category: 'shorts' });
  assert.equal(v.id, 'abc');
  assert.equal(v.url, 'https://www.youtube.com/watch?v=abc');
  assert.equal(v.viewCount, 0);
  assert.equal(v.publishedAt, '');
  assert.equal(v.scheduledAt, null);
});

test('updateRatingFromApi: state.ratingData を上書きする', () => {
  updateRatingFromApi([{ video_id: 'x', rating: 1600, rd: 120, volatility: 0.05, wins: 3, battles: 5 }]);
  assert.deepEqual(state.ratingData.x, { rating: 1600, rd: 120, volatility: 0.05, wins: 3, battles: 5 });
});

test('filteredVideos: 現在のカテゴリだけ返す', () => {
  state.allVideos = [{ id: 'a', category: 'videos' }, { id: 'b', category: 'shorts' }];
  state.currentCat = 'shorts';
  assert.deepEqual(filteredVideos().map(v => v.id), ['b']);
});
