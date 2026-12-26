// ギャラリーのホバー演出: カーソル位置に応じてサムネをわずかにずらす。
// セルごとにカーソルの相対位置 (-1..1) を --px / --py として渡し、描画は CSS が行う。
const CELL_SELECTOR = '.gallery-cell, .gallery-cell--short';

let _activeCell = null;

function _reset(cell) {
  cell.style.removeProperty('--px');
  cell.style.removeProperty('--py');
}

document.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const cell = e.target instanceof Element ? e.target.closest(CELL_SELECTOR) : null;
  if (cell !== _activeCell) {
    if (_activeCell) _reset(_activeCell);
    _activeCell = cell;
  }
  if (!cell) return;
  const r = cell.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const px = ((e.clientX - r.left) / r.width) * 2 - 1;
  const py = ((e.clientY - r.top) / r.height) * 2 - 1;
  cell.style.setProperty('--px', px.toFixed(3));
  cell.style.setProperty('--py', py.toFixed(3));
}, { passive: true });

// ウィンドウ外へ出たとき (relatedTarget が無い) も元に戻す
document.addEventListener('pointerout', (e) => {
  if (e.relatedTarget || !_activeCell) return;
  _reset(_activeCell);
  _activeCell = null;
});
