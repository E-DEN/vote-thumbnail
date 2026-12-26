import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSearchText, matchesTitle, filterByTitle } from '../public/js/title-search.js';

test('normalizeSearchText: 全角半角・大文字小文字・カタカナを揃える', () => {
  assert.equal(normalizeSearchText('ＡＢＣ１２３'), 'abc123');
  assert.equal(normalizeSearchText('Hello'), 'hello');
  assert.equal(normalizeSearchText('カタカナ'), 'かたかな');
  assert.equal(normalizeSearchText('ｶﾀｶﾅ'), 'かたかな');
});

test('matchesTitle: 空の検索語はすべて一致', () => {
  assert.equal(matchesTitle('何でも', ''), true);
  assert.equal(matchesTitle('何でも', '   '), true);
});

test('matchesTitle: 表記ゆれを無視して部分一致', () => {
  assert.equal(matchesTitle('【ASMR】耳かき', 'asmr'), true);
  assert.equal(matchesTitle('歌枠 カラオケ', 'からおけ'), true);
  assert.equal(matchesTitle('Ｍｅｒｒｙ Xmas', 'merry'), true);
  assert.equal(matchesTitle('歌枠', '雑談'), false);
});

test('matchesTitle: スペース区切りは AND 条件', () => {
  assert.equal(matchesTitle('ASMR 耳かき 睡眠', 'asmr 睡眠'), true);
  assert.equal(matchesTitle('ASMR 耳かき', 'asmr 睡眠'), false);
  assert.equal(matchesTitle('ASMR 耳かき', 'asmr　耳かき'), true);
});

test('matchesTitle: | と OR は OR 条件', () => {
  assert.equal(matchesTitle('歌枠', '歌枠 | 雑談'), true);
  assert.equal(matchesTitle('雑談', '歌枠|雑談'), true);
  assert.equal(matchesTitle('雑談', '歌枠 OR 雑談'), true);
  assert.equal(matchesTitle('ゲーム', '歌枠 | 雑談'), false);
  assert.equal(matchesTitle('歌枠 ゲーム', '歌枠 ゲーム | 雑談'), true);
});

test('matchesTitle: 先頭の - は除外', () => {
  assert.equal(matchesTitle('ASMR 耳かき', 'asmr -睡眠'), true);
  assert.equal(matchesTitle('ASMR 睡眠', 'asmr -睡眠'), false);
  assert.equal(matchesTitle('歌枠', '-asmr'), true);
  assert.equal(matchesTitle('ASMR', '-asmr'), false);
  // 語の途中の - や単独の - は除外にならない
  assert.equal(matchesTitle('Re-Start', 're-start'), true);
  assert.equal(matchesTitle('a - b', '-'), true);
});

test('matchesTitle: "..." はスペースを含む 1 語', () => {
  assert.equal(matchesTitle('Merry Xmas', '"merry xmas"'), true);
  assert.equal(matchesTitle('Merry and Xmas', '"merry xmas"'), false);
  assert.equal(matchesTitle('Merry and Xmas', 'merry xmas'), true);
});

test('filterByTitle: 一致した動画だけを順序を保って返し、空の検索語は全件', () => {
  const videos = [
    { id: 'a', title: '歌枠' },
    { id: 'b', title: 'ASMR 耳かき' },
    { id: 'c', title: '耳かき ASMR 睡眠' },
    { id: 'd' },
  ];
  assert.deepEqual(filterByTitle(videos, 'asmr').map(v => v.id), ['b', 'c']);
  assert.deepEqual(filterByTitle(videos, 'asmr 睡眠').map(v => v.id), ['c']);
  assert.deepEqual(filterByTitle(videos, 'asmr -睡眠').map(v => v.id), ['b']);
  assert.deepEqual(filterByTitle(videos, '歌枠 | 睡眠').map(v => v.id), ['a', 'c']);
  assert.equal(filterByTitle(videos, ''), videos);
});
