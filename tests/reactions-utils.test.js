import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PIN_PALETTES, pinColorFromDensity, pinComputeKde, pinComputeClusters, pinBuildPlaced,
} from '../public/js/reactions-utils.js';

test('pinColorFromDensity: 低密度は light 色、高密度は dark 色', () => {
  const palette = PIN_PALETTES['#ec4899'];
  assert.equal(pinColorFromDensity(0, palette), 'rgb(244,114,182)');
  assert.equal(pinColorFromDensity(1, palette), 'rgb(219,39,119)');
});

test('pinComputeKde: 2 本未満は null', () => {
  assert.equal(pinComputeKde([]), null);
  assert.equal(pinComputeKde([{ x: 0.5, y: 0.5 }]), null);
});

test('pinComputeKde: 累積分布は単調増加で total と一致する', () => {
  const pins = [{ x: 0.1, y: 0.1 }, { x: 0.12, y: 0.1 }, { x: 0.9, y: 0.9 }];
  const kde = pinComputeKde(pins);
  assert.equal(kde.cum.length, pins.length);
  for (let i = 1; i < kde.cum.length; i++) assert.ok(kde.cum[i] > kde.cum[i - 1]);
  assert.equal(kde.cum[kde.cum.length - 1], kde.total);
});

test('pinComputeClusters: 同じセルのピンをまとめ、件数の多い順に並べる', () => {
  const pins = [
    { x: 0.01, y: 0.01 }, { x: 0.02, y: 0.03 }, { x: 0.04, y: 0.02 },
    { x: 0.95, y: 0.95 },
  ];
  const clusters = pinComputeClusters(pins);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].count, 3);
  assert.equal(clusters[1].count, 1);
});

test('pinComputeClusters: x/y が 1.0 でもグリッド範囲内に収まる', () => {
  assert.equal(pinComputeClusters([{ x: 1, y: 1 }]).length, 1);
});

test('pinBuildPlaced: ピンが無ければ空配列', () => {
  assert.deepEqual(pinBuildPlaced([], 5), []);
});

test('pinBuildPlaced: 最大 count 本まで返し、density は 0〜1', () => {
  const pins = Array.from({ length: 40 }, (_, i) => ({ x: (i % 10) / 10 + 0.05, y: Math.floor(i / 10) / 10 + 0.05 }));
  const placed = pinBuildPlaced(pins, 12);
  assert.equal(placed.length, 12);
  for (const p of placed) assert.ok(p.density >= 0 && p.density <= 1);
  assert.equal(Math.max(...placed.map(p => p.density)), 1);
});

test('pinBuildPlaced: count がピン数より多くてもピン数まで', () => {
  const pins = [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }];
  assert.equal(pinBuildPlaced(pins, 10).length, 2);
});
