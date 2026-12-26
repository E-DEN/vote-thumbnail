import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../public/js/state.js';
import {
  g2Init, g2Update, getRating, getRd, applyVoteLocal, loadRating, _pairKey, _playedPairs, pickPair,
} from '../public/js/rating.js';

function resetRatings() {
  Object.keys(state.ratingData).forEach(k => delete state.ratingData[k]);
  state.voteTotal = 0;
}

test('g2Update: 勝者のレーティングは上がり、敗者は下がる', () => {
  const a = g2Init();
  const b = g2Init();
  assert.ok(g2Update(a, b, 1).rating > 1500);
  assert.ok(g2Update(b, a, 0).rating < 1500);
});

test('g2Update: 対戦すると RD が小さくなる', () => {
  const a = g2Init();
  const b = g2Init();
  assert.ok(g2Update(a, b, 1).rd < a.rd);
});

test('g2Update: 同条件の勝者と敗者は 1500 を挟んで対称', () => {
  const a = g2Init();
  const b = g2Init();
  const win = g2Update(a, b, 1);
  const lose = g2Update(b, a, 0);
  assert.ok(Math.abs((win.rating - 1500) + (lose.rating - 1500)) < 1e-6);
});

test('g2Update: 格上に勝つほど上がり幅が大きい', () => {
  const player = g2Init();
  const strong = { ...g2Init(), rating: 1900, rd: 80 };
  const weak = { ...g2Init(), rating: 1100, rd: 80 };
  assert.ok(g2Update(player, strong, 1).rating > g2Update(player, weak, 1).rating);
});

test('getRating / getRd: 未登録の動画は初期値', () => {
  resetRatings();
  assert.equal(getRating('unknown'), 1500);
  assert.equal(getRd('unknown'), 350);
});

test('applyVoteLocal: 勝敗数が加算され、保存した値を読み戻せる', () => {
  resetRatings();
  applyVoteLocal('w', 'l');
  assert.equal(state.ratingData.w.wins, 1);
  assert.equal(state.ratingData.w.battles, 1);
  assert.equal(state.ratingData.l.wins, 0);
  assert.equal(state.ratingData.l.battles, 1);
  const saved = state.ratingData.w.rating;

  resetRatings();
  loadRating();
  assert.equal(state.ratingData.w.rating, saved);
});

test('_pairKey: 順序に依存しない', () => {
  assert.equal(_pairKey('a', 'b'), _pairKey('b', 'a'));
});

test('pickPair: 2 本未満なら null', () => {
  assert.equal(pickPair(() => []), null);
  assert.equal(pickPair(() => [{ id: 'a' }]), null);
});

test('pickPair: 相異なる 2 本を返し、対戦済みペアは避ける', () => {
  resetRatings();
  _playedPairs.clear();
  const pool = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  _playedPairs.add(_pairKey('a', 'b'));
  for (let i = 0; i < 30; i++) {
    const pair = pickPair(() => pool);
    assert.notEqual(pair[0].id, pair[1].id);
    assert.notEqual(_pairKey(pair[0].id, pair[1].id), _pairKey('a', 'b'));
  }
});

test('pickPair: 全ペア対戦済みなら履歴を消して再抽選する', () => {
  resetRatings();
  _playedPairs.clear();
  const pool = [{ id: 'a' }, { id: 'b' }];
  _playedPairs.add(_pairKey('a', 'b'));
  assert.ok(pickPair(() => pool));
  assert.equal(_playedPairs.size, 0);
});
