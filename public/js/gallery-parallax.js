// ギャラリーのホバー演出: カーソル位置に応じてサムネをわずかにずらす。
// カーソルの相対位置 (-1..1) を目標値とし、現在値を時間減衰で追従させて --px / --py として渡す。
// 端から入ってもいきなり大きく動かず、中心 (0) から滑らかに目標へ寄る。描画は CSS が行う。
const CELL_SELECTOR = '.gallery-cell, .gallery-cell--short';
const TAU_MS = 280;   // 追従の時定数。大きいほどゆっくり
const EPSILON = 0.002;

// cell -> { x, y, tx, ty } (現在値と目標値)
const _states = new Map();
let _activeCell = null;
let _raf = 0;
let _last = 0;

function _tick(now) {
  const k = 1 - Math.exp(-Math.min(now - _last, 50) / TAU_MS);
  _last = now;
  _states.forEach((s, cell) => {
    s.x += (s.tx - s.x) * k;
    s.y += (s.ty - s.y) * k;
    const settled = Math.abs(s.tx - s.x) < EPSILON && Math.abs(s.ty - s.y) < EPSILON;
    if (settled && s.tx === 0 && s.ty === 0) {
      cell.style.removeProperty('--px');
      cell.style.removeProperty('--py');
      _states.delete(cell);
      return;
    }
    cell.style.setProperty('--px', s.x.toFixed(4));
    cell.style.setProperty('--py', s.y.toFixed(4));
  });
  _raf = _states.size ? requestAnimationFrame(_tick) : 0;
}

function _start() {
  if (_raf) return;
  _last = performance.now();
  _raf = requestAnimationFrame(_tick);
}

function _release(cell) {
  const s = _states.get(cell);
  if (s) { s.tx = 0; s.ty = 0; }
}

document.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const cell = e.target instanceof Element ? e.target.closest(CELL_SELECTOR) : null;
  if (cell !== _activeCell) {
    if (_activeCell) _release(_activeCell);
    _activeCell = cell;
  }
  if (!cell) return;
  const r = cell.getBoundingClientRect();
  if (!r.width || !r.height) return;
  let s = _states.get(cell);
  if (!s) {
    s = { x: 0, y: 0, tx: 0, ty: 0 };
    _states.set(cell, s);
  }
  s.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
  s.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
  _start();
}, { passive: true });

// ウィンドウ外へ出たとき (relatedTarget が無い) も元に戻す
document.addEventListener('pointerout', (e) => {
  if (e.relatedTarget || !_activeCell) return;
  _release(_activeCell);
  _activeCell = null;
  _start();
});
